/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { callSpans, sameFile } from './navigationReferenceScan'
import { listWxsTags, maskJs, WxsTagInfo } from './wxsNavigation'

// 导出别名和 require 再导出后，wxml 里的名字不一定是 function 后面的名字。

export interface WxsBinding {
  local: string
  exports: string[]
}

interface FnRec { name: string; nameStart: number; nameEnd: number; keywordStart: number; keywordEnd: number }
interface ExpRec {
  name: string
  nameStart: number
  nameEnd: number
  local?: string
  localStart?: number
  localEnd?: number
  member?: string
  spec?: string
  whole?: boolean
}
interface ReqRec { alias: string; spec: string }
interface Parsed { functions: FnRec[]; exports: ExpRec[]; requires: ReqRec[] }
interface ValueRec {
  functionExpr?: boolean
  keywordStart?: number
  keywordEnd?: number
  local?: string
  localStart?: number
  localEnd?: number
  member?: string
  spec?: string
  next: number
}
interface Walk {
  targetFile: string
  wanted: string[]
  inlineModule?: string
  resolve: (spec: string, fromFile: string) => string | undefined
  read: (file: string) => string | undefined
  cache: Map<string, string[]>
}

export function bindingAt(content: string, offset: number): WxsBinding | undefined {
  const parsed = parseWxsModule(content)
  const fn = parsed.functions.find(item => inSpan(offset, item.nameStart, item.nameEnd) || inSpan(offset, item.keywordStart, item.keywordEnd))
  if (fn) return { local: fn.name, exports: exportNamesOf(parsed, fn.name) }
  const exp = parsed.exports.find(item => inSpan(offset, item.nameStart, item.nameEnd) || inSpan(offset, item.localStart, item.localEnd))
  if (!exp || exp.whole) return undefined
  if (exp.local && !exp.member && !exp.spec && parsed.functions.some(item => item.name === exp.local)) {
    return { local: exp.local, exports: exportNamesOf(parsed, exp.local) }
  }
  if (inSpan(offset, exp.nameStart, exp.nameEnd)) return { local: exp.name, exports: [exp.name] }
  return undefined
}

export function bindingByExportName(content: string, exportName: string): WxsBinding | undefined {
  const parsed = parseWxsModule(content)
  const exp = parsed.exports.find(item => item.name === exportName && !!item.local && !item.member && !item.spec && !item.whole)
  if (!exp || !exp.local || !parsed.functions.some(item => item.name === exp.local)) return undefined
  return { local: exp.local, exports: exportNamesOf(parsed, exp.local) }
}

export function wxsCallSites(
  files: string[],
  read: (file: string) => string | undefined,
  resolve: (spec: string, fromFile: string) => string | undefined,
  targetFile: string,
  inlineModule: string | undefined,
  wanted: string[]
): { file: string; start: number; end: number }[] {
  const names = wanted.filter(name => name.length > 0)
  const found: { file: string; start: number; end: number }[] = []
  const cache = new Map<string, string[]>()
  for (const file of files) {
    const text = read(file)
    if (!text) continue
    const tags = listWxsTags(text)
    const blocked = tags.map(tag => [tag.start, tag.end] as [number, number])
    for (const tag of tags) {
      if (!tag.name) continue
      const effective = [...tags].reverse().find(item => item.name === tag.name)
      if (effective !== tag) continue
      const walk = { targetFile, wanted: names, inlineModule, resolve, read, cache }
      const members = membersFromTag(tag, file, walk)
      for (const member of members) {
        for (const call of callSpans(text, tag.name, member, blocked)) found.push({ file, start: call.start, end: call.end })
      }
    }
  }
  return found
}

function membersFromTag(tag: WxsTagInfo, wxmlFile: string, walk: Walk): string[] {
  if (tag.src) {
    const resolved = walk.resolve(tag.src, wxmlFile)
    if (!resolved) return []
    if (sameFile(resolved, walk.targetFile)) return walk.inlineModule ? [] : walk.wanted.slice()
    const body = walk.read(resolved)
    return body ? reexportNames(body, resolved, resolved, walk, 0) : []
  }
  if (walk.inlineModule && tag.name === walk.inlineModule && sameFile(wxmlFile, walk.targetFile)) return walk.wanted.slice()
  if (!tag.inline) return []
  return reexportNames(tag.inline, wxmlFile, wxmlFile + '\0' + String(tag.start), walk, 0)
}

function reexportNames(content: string, fromFile: string, cacheKey: string, walk: Walk, depth: number): string[] {
  if (cacheKey === fromFile && sameFile(fromFile, walk.targetFile)) return walk.wanted.slice()
  if (depth > 6) return []
  const cached = walk.cache.get(cacheKey)
  if (cached) return cached
  walk.cache.set(cacheKey, [])
  const parsed = parseWxsModule(content)
  const out = new Set<string>()
  for (const item of parsed.exports) {
    const spec = item.whole
      ? item.spec || (item.local ? parsed.requires.find(req => req.alias === item.local)?.spec : undefined)
      : item.member && item.local ? parsed.requires.find(req => req.alias === item.local)?.spec : undefined
    if (!spec) continue
    const inner = namesFromSpec(spec, fromFile, walk, depth)
    if (item.whole) for (const name of inner) out.add(name)
    else if (item.member && inner.includes(item.member)) out.add(item.name)
  }
  const result = [...out]
  walk.cache.set(cacheKey, result)
  return result
}

function namesFromSpec(spec: string, fromFile: string, walk: Walk, depth: number): string[] {
  const file = walk.resolve(spec, fromFile)
  if (!file) return []
  if (sameFile(file, walk.targetFile)) return walk.wanted.slice()
  const body = walk.read(file)
  return body ? reexportNames(body, file, file, walk, depth + 1) : []
}

function exportNamesOf(parsed: Parsed, local: string): string[] {
  const names = parsed.exports
    .filter(item => item.local === local && !item.member && !item.spec && !item.whole)
    .map(item => item.name)
  const unique = [...new Set(names)]
  return unique.length ? unique : [local]
}

function parseWxsModule(content: string): Parsed {
  const masked = maskJs(content)
  const functions = collectFunctions(masked)
  const exports: ExpRec[] = []
  const requires: ReqRec[] = []
  const objects: { alias: string; keys: ExpRec[] }[] = []
  collectRequires(content, masked, requires)
  collectAssigns(content, masked, exports, functions)
  collectBlocks(content, masked, exports)
  collectWhole(content, masked, exports)
  collectVarObjects(content, masked, objects)
  const extra: ExpRec[] = []
  for (const item of exports) {
    if (!item.whole || !item.local || item.spec) continue
    const obj = objects.find(entry => entry.alias === item.local)
    if (obj) extra.push(...obj.keys)
  }
  return { functions, exports: exports.concat(extra), requires }
}

function collectFunctions(masked: string): FnRec[] {
  const found: FnRec[] = []
  const patterns: RegExp[] = [
    /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g,
    /\b(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*function\b/g,
    /\b([A-Za-z_$][\w$]*)\s*:\s*function\b/g,
  ]
  for (const pattern of patterns) {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(masked))) {
      const name = match[1]
      if (!name) continue
      const nameAt = wordAt(match[0], name)
      const keywordAt = match[0].search(/\bfunction\b/)
      if (nameAt < 0 || keywordAt < 0) continue
      found.push({
        name,
        nameStart: match.index + nameAt,
        nameEnd: match.index + nameAt + name.length,
        keywordStart: match.index + keywordAt,
        keywordEnd: match.index + keywordAt + 'function'.length,
      })
    }
  }
  return found
}

function collectRequires(content: string, masked: string, requires: ReqRec[]): void {
  const pattern = /\b(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*require\s*\(/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(masked))) {
    const spec = readJsString(content, skipSpace(content, match.index + match[0].length))
    if (!spec || !match[1]) continue
    requires.push({ alias: match[1], spec: spec.value })
  }
}

function collectAssigns(content: string, masked: string, exports: ExpRec[], functions: FnRec[]): void {
  const pattern = /\b(?:module\.)?exports\s*\.\s*([A-Za-z_$][\w$]*)\s*=/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(masked))) {
    const name = match[1]
    const nameAt = wordAt(match[0], name)
    if (!name || nameAt < 0) continue
    const nameStart = match.index + nameAt
    const value = readValue(content, masked, skipSpace(masked, match.index + match[0].length))
    exports.push(exportFrom(name, nameStart, value))
    if (value.functionExpr && value.keywordStart !== undefined && value.keywordEnd !== undefined) {
      functions.push({ name, nameStart, nameEnd: nameStart + name.length, keywordStart: value.keywordStart, keywordEnd: value.keywordEnd })
    }
  }
}

function collectBlocks(content: string, masked: string, exports: ExpRec[]): void {
  const pattern = /\bmodule\.exports\s*=\s*\{/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(masked))) parseObject(content, masked, match.index + match[0].length, exports)
}

function collectWhole(content: string, masked: string, exports: ExpRec[]): void {
  const ident = /\bmodule\.exports\s*=\s*(?!\{|function\b|require\b)([A-Za-z_$][\w$]*)\b/g
  let match: RegExpExecArray | null
  while ((match = ident.exec(masked))) {
    const name = match[1]
    const at = wordAt(match[0], name)
    if (!name || at < 0) continue
    exports.push({ name: '*', nameStart: match.index + at, nameEnd: match.index + at + name.length, local: name, localStart: match.index + at, localEnd: match.index + at + name.length, whole: true })
  }
  const required = /\bmodule\.exports\s*=\s*require\s*\(/g
  while ((match = required.exec(masked))) {
    const spec = readJsString(content, skipSpace(content, match.index + match[0].length))
    if (!spec) continue
    exports.push({ name: '*', nameStart: match.index, nameEnd: match.index, spec: spec.value, whole: true })
  }
}

function collectVarObjects(content: string, masked: string, objects: { alias: string; keys: ExpRec[] }[]): void {
  const pattern = /\b(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*\{/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(masked))) {
    const keys: ExpRec[] = []
    parseObject(content, masked, match.index + match[0].length, keys)
    if (match[1]) objects.push({ alias: match[1], keys })
  }
}

function parseObject(content: string, masked: string, start: number, items: ExpRec[]): void {
  let index = start
  let depth = 1
  while (index < masked.length && depth > 0) {
    const ch = masked[index]
    if (ch === '{') { depth++; index++; continue }
    if (ch === '}') { depth--; index++; continue }
    if (depth !== 1) { index++; continue }
    const ident = /^[A-Za-z_$][\w$]*/.exec(masked.slice(index))
    if (!ident) { index++; continue }
    const key = ident[0]
    const keyEnd = index + key.length
    const colon = skipSpace(masked, keyEnd)
    if (masked[colon] === ':') {
      const value = readValue(content, masked, skipSpace(masked, colon + 1))
      items.push(exportFrom(key, index, value))
      index = value.next > index ? value.next : keyEnd
      continue
    }
    items.push({ name: key, nameStart: index, nameEnd: keyEnd, local: key, localStart: index, localEnd: keyEnd })
    index = keyEnd
  }
}

function exportFrom(name: string, nameStart: number, value: ValueRec): ExpRec {
  const nameEnd = nameStart + name.length
  if (value.functionExpr) return { name, nameStart, nameEnd, local: name, localStart: nameStart, localEnd: nameEnd }
  return {
    name,
    nameStart,
    nameEnd,
    local: value.local,
    localStart: value.localStart,
    localEnd: value.localEnd,
    member: value.member,
    spec: value.spec,
  }
}

function readValue(content: string, masked: string, index: number): ValueRec {
  if (masked.startsWith('function', index) && isBoundary(masked[index + 8])) {
    return { functionExpr: true, keywordStart: index, keywordEnd: index + 8, next: skipFunction(masked, index) }
  }
  if (masked.startsWith('require', index) && isBoundary(masked[index + 7])) {
    const open = masked.indexOf('(', index + 7)
    const spec = open >= 0 ? readJsString(content, skipSpace(content, open + 1)) : undefined
    return { spec: spec?.value, next: spec ? spec.next : index + 7 }
  }
  const ident = /^[A-Za-z_$][\w$]*/.exec(masked.slice(index))
  if (!ident) return { next: skipAtom(masked, index) }
  let cursor = index + ident[0].length
  if (masked[cursor] === '.') {
    const member = /^[A-Za-z_$][\w$]*/.exec(masked.slice(cursor + 1))
    if (member) {
      return { local: ident[0], localStart: index, localEnd: cursor, member: member[0], next: cursor + 1 + member[0].length }
    }
  }
  return { local: ident[0], localStart: index, localEnd: cursor, next: cursor }
}

function skipFunction(masked: string, start: number): number {
  const brace = masked.indexOf('{', start + 8)
  if (brace < 0) return Math.min(masked.length, start + 8)
  let depth = 0
  for (let index = brace; index < masked.length; index++) {
    if (masked[index] === '{') depth++
    else if (masked[index] === '}') {
      depth--
      if (depth === 0) return index + 1
    }
  }
  return masked.length
}

function skipAtom(masked: string, start: number): number {
  const open = masked[start]
  const close = open === '{' ? '}' : open === '(' ? ')' : open === '[' ? ']' : ''
  if (!close) {
    if (/\d/.test(open || '')) {
      let index = start + 1
      while (index < masked.length && /[\d.]/.test(masked[index])) index++
      return index
    }
    return Math.min(masked.length, start + 1)
  }
  let depth = 0
  for (let index = start; index < masked.length; index++) {
    if (masked[index] === open) depth++
    else if (masked[index] === close) {
      depth--
      if (depth === 0) return index + 1
    }
  }
  return masked.length
}

function readJsString(content: string, index: number): { value: string; next: number } | undefined {
  const quote = content[index]
  if (quote !== '"' && quote !== "'") return undefined
  let cursor = index + 1
  let value = ''
  while (cursor < content.length && content[cursor] !== quote) {
    if (content[cursor] === '\\' && cursor + 1 < content.length) {
      value += content[cursor + 1]
      cursor += 2
      continue
    }
    value += content[cursor]
    cursor++
  }
  if (content[cursor] !== quote) return undefined
  return { value, next: cursor + 1 }
}

function wordAt(text: string, name: string): number {
  return text.search(new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`))
}

function inSpan(offset: number, start?: number, end?: number): boolean {
  return start !== undefined && end !== undefined && offset >= start && offset < end
}

function isBoundary(ch: string | undefined): boolean {
  return ch === undefined || !/[\w$]/.test(ch)
}

function skipSpace(text: string, index: number): number {
  let cursor = index
  while (cursor < text.length && /\s/.test(text[cursor])) cursor++
  return cursor
}
