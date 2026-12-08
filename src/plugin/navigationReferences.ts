/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as path from 'path'
import { FsLike } from '../commands/reference/fsLike'
import { filesForSpecifier } from '../commands/reference/resolveSpecifier'
import {
  extractUsingComponents,
  findComponentSpec,
  navigationRoots,
  registrationAt,
  SourceSpan,
} from './componentNavigation'
import { propDefinition, propKeyAt } from './componentProp'
import { scriptMethods } from './scriptEdit'
import { listWxsTags, wxsCallAt, wxsMemberAt, wxsMemberSpan, WxsTagInfo } from './wxsNavigation'
import {
  attrsOf,
  callSpans,
  dedupe,
  eventHandlerAt,
  eventHandlerSpans,
  eventValueRange,
  extOf,
  inRange,
  isJson,
  isMarkup,
  isScript,
  listSourceFiles,
  nameForms,
  openTags,
  sameFile,
  spanAt,
  specInner,
  tagAt,
  tagsOf,
} from './navigationReferenceScan'

/**
 * 定义跳转的反向：组件标签 / json 注册、属性名、事件处理函数、wxs 路径和函数，找出所有用法。
 * declaration 为定义处（注册键、properties 键、函数名、目标文件开头）。
 */

const MARKUP_EXTS = ['.wxml', '.vue', '.wpy']
const SCRIPT_EXTS = ['.ts', '.js']

export interface ReferenceSpan extends SourceSpan {
  declaration: boolean
}

interface Context {
  filePath: string
  content: string
  configuredRoots: string[]
  fs: FsLike
  limitRoots: string[]
  files: string[]
  textCache: Map<string, string | undefined>
  markupCache: Map<string, string | undefined>
  componentCache: Map<string, string | undefined>
  wxsCache: Map<string, string | undefined>
}

type SymbolHit =
  | { kind: 'component'; file: string }
  | { kind: 'prop'; file: string; names: string[] }
  | { kind: 'wxs'; file: string }
  | { kind: 'member'; file: string; member: string; inlineModule?: string }
  | { kind: 'handler'; script: string; markup: string; name: string }

export function collectReferences(
  filePath: string,
  content: string,
  offset: number,
  configuredRoots: string[],
  fsLike: FsLike,
  limitRoots: string[]
): ReferenceSpan[] {
  const ctx = createContext(filePath, content, configuredRoots, fsLike, limitRoots)
  const symbol = symbolAt(ctx, filePath, content, offset)
  if (!symbol) return []
  if (symbol.kind === 'component') return componentRefs(ctx, symbol.file)
  if (symbol.kind === 'prop') return propRefs(ctx, symbol.file, symbol.names)
  if (symbol.kind === 'wxs') return wxsRefs(ctx, symbol.file)
  if (symbol.kind === 'handler') return handlerRefs(ctx, symbol)
  return memberRefs(ctx, symbol)
}

function createContext(filePath: string, content: string, configuredRoots: string[], fsLike: FsLike, limitRoots: string[]): Context {
  const roots = limitRoots.length ? limitRoots : configuredRoots
  const files = listSourceFiles(roots)
  const origin = path.normalize(filePath)
  const ext = extOf(origin)
  if (!files.includes(origin) && (isMarkup(ext) || isJson(ext))) files.push(origin)
  return {
    filePath: origin,
    content,
    configuredRoots,
    fs: fsLike,
    limitRoots,
    files,
    textCache: new Map(),
    markupCache: new Map(),
    componentCache: new Map(),
    wxsCache: new Map(),
  }
}

function symbolAt(ctx: Context, filePath: string, content: string, offset: number): SymbolHit | undefined {
  const ext = extOf(filePath)
  if (isJson(ext)) return jsonSymbol(ctx, filePath, content, offset)
  if (ext === '.wxs') return wxsSymbol(filePath, content, offset)
  if (isScript(ext)) return scriptSymbol(ctx, filePath, content, offset)
  if (isMarkup(ext)) return markupSymbol(ctx, filePath, content, offset)
  return undefined
}

function jsonSymbol(ctx: Context, filePath: string, content: string, offset: number): SymbolHit | undefined {
  const reg = registrationAt(content, offset)
  if (!reg || !reg.spec.trim()) return undefined
  const markup = resolveMarkup(ctx, reg.spec, filePath)
  return markup ? { kind: 'component', file: markup } : undefined
}

function wxsSymbol(filePath: string, content: string, offset: number): SymbolHit {
  const member = wxsMemberAt(content, offset)
  if (member) return { kind: 'member', file: path.normalize(filePath), member: member.name }
  return { kind: 'wxs', file: path.normalize(filePath) }
}

function scriptSymbol(ctx: Context, filePath: string, content: string, offset: number): SymbolHit | undefined {
  const method = scriptMethods(content).find(item => offset >= item.start && offset < item.end)
  if (method) {
    const markup = sibling(filePath, MARKUP_EXTS, ctx.fs)
    return markup ? { kind: 'handler', script: path.normalize(filePath), markup, name: method.name } : undefined
  }
  const key = propKeyAt(content, offset)
  if (!key) return undefined
  const markup = sibling(filePath, MARKUP_EXTS, ctx.fs)
  const names = nameForms(key.name)
  if (!markup || !names.length) return undefined
  return { kind: 'prop', file: markup, names }
}

function markupSymbol(ctx: Context, filePath: string, content: string, offset: number): SymbolHit | undefined {
  const src = wxsFileAt(ctx, filePath, content, offset)
  if (src) return src
  const call = callSymbol(ctx, filePath, content, offset)
  if (call) return call
  if (insideWxs(content, offset)) return inlineMember(filePath, content, offset)
  if (eventValueRange(content, offset)) return handlerSymbol(ctx, filePath, content, offset)
  const tag = tagAt(content, offset)
  if (tag && tag.kind === 'attr') return propSymbol(ctx, filePath, tag.name, tag.attr)
  if (tag && tag.kind === 'name') {
    const comp = componentOf(ctx, filePath, tag.name)
    if (comp) return { kind: 'component', file: comp }
  }
  return { kind: 'component', file: path.normalize(filePath) }
}

function wxsFileAt(ctx: Context, filePath: string, content: string, offset: number): SymbolHit | undefined {
  const tag = listWxsTags(content).find(item => inRange(offset, item.srcStart, item.srcEnd) || inRange(offset, item.srcNameStart, item.srcNameEnd))
  if (!tag) return undefined
  const file = tag.src && resolveWxs(ctx, tag.src, filePath)
  return file ? { kind: 'wxs', file } : undefined
}

function callSymbol(ctx: Context, filePath: string, content: string, offset: number): SymbolHit | undefined {
  const call = wxsCallAt(content, offset)
  if (!call) return undefined
  const tags = listWxsTags(content)
  const mod = [...tags].reverse().find(tag => tag.name === call.module)
  if (!mod) return undefined
  if (mod.src) {
    const file = resolveWxs(ctx, mod.src, filePath)
    return file ? { kind: 'member', file, member: call.member } : undefined
  }
  return { kind: 'member', file: path.normalize(filePath), member: call.member, inlineModule: mod.name }
}

function insideWxs(content: string, offset: number): boolean {
  return listWxsTags(content).some(tag => offset >= tag.start && offset < tag.end)
}

function inlineMember(filePath: string, content: string, offset: number): SymbolHit | undefined {
  const host = listWxsTags(content).find(tag => offset >= tag.start && offset < tag.end)
  const member = wxsMemberAt(content, offset)
  if (!host || host.src || !member) return undefined
  return { kind: 'member', file: path.normalize(filePath), member: member.name, inlineModule: host.name }
}

function handlerSymbol(ctx: Context, filePath: string, content: string, offset: number): SymbolHit | undefined {
  const hit = eventHandlerAt(content, offset)
  if (!hit) return undefined
  const script = sibling(filePath, SCRIPT_EXTS, ctx.fs)
  const text = script ? readText(ctx, script) : undefined
  if (!script || !text || !scriptMethods(text).some(item => item.name === hit.name)) return undefined
  return { kind: 'handler', script, markup: path.normalize(filePath), name: hit.name }
}

function handlerRefs(ctx: Context, symbol: { script: string; markup: string; name: string }): ReferenceSpan[] {
  const hits: ReferenceSpan[] = []
  const scriptText = readText(ctx, symbol.script)
  const method = scriptText ? scriptMethods(scriptText).find(item => item.name === symbol.name) : undefined
  if (scriptText && method) hits.push(spanAt(symbol.script, scriptText, method.start, method.end, true))
  const markupText = readText(ctx, symbol.markup)
  if (markupText) {
    for (const use of eventHandlerSpans(markupText, symbol.name)) hits.push(spanAt(symbol.markup, markupText, use.start, use.end, false))
  }
  return dedupe(hits)
}

function propSymbol(ctx: Context, wxmlFile: string, tagName: string, attrName: string): SymbolHit | undefined {
  if (!nameForms(attrName).length) return undefined
  const markup = componentOf(ctx, wxmlFile, tagName)
  if (!markup) return undefined
  const script = sibling(markup, SCRIPT_EXTS, ctx.fs)
  const text = script ? readText(ctx, script) : undefined
  const def = text ? propDefinition(text, attrName) : undefined
  if (!def) return undefined
  return { kind: 'prop', file: markup, names: nameForms(def.name) }
}

function componentRefs(ctx: Context, target: string): ReferenceSpan[] {
  const hits: ReferenceSpan[] = []
  for (const file of ctx.files) {
    const text = readText(ctx, file)
    if (text === undefined) continue
    const ext = extOf(file)
    if (isJson(ext)) {
      pushRegistrations(ctx, hits, file, text, target)
      continue
    }
    if (!isMarkup(ext)) continue
    const tags = tagsOf(text)
    const matched = new Set(tags.map(tag => tag.name).filter(name => sameFile(componentOf(ctx, file, name), target)))
    for (const tag of tags) {
      if (matched.has(tag.name)) hits.push(spanAt(file, text, tag.start, tag.end, false))
    }
  }
  if (!hits.length) return []
  const own = readText(ctx, target)
  if (own !== undefined) hits.unshift(spanAt(target, own, 0, 0, true))
  return dedupe(hits)
}

function pushRegistrations(ctx: Context, hits: ReferenceSpan[], file: string, text: string, target: string): void {
  for (const reg of extractUsingComponents(text)) {
    if (!reg.spec.trim() || !sameFile(resolveMarkup(ctx, reg.spec, file), target)) continue
    hits.push(spanAt(file, text, reg.keyStart, reg.keyEnd, true))
    const inner = specInner(text, reg)
    if (inner) hits.push(spanAt(file, text, inner.start, inner.end, false))
  }
}

function propRefs(ctx: Context, markupFile: string, names: string[]): ReferenceSpan[] {
  const wanted = new Set(names)
  const hits: ReferenceSpan[] = []
  const script = sibling(markupFile, SCRIPT_EXTS, ctx.fs)
  const scriptText = script ? readText(ctx, script) : undefined
  const def = script && scriptText ? propDefinition(scriptText, names[0] || '') : undefined
  if (script && scriptText && def) hits.push(spanAt(script, scriptText, def.start, def.end, true))
  for (const file of ctx.files) {
    if (!isMarkup(extOf(file))) continue
    const text = readText(ctx, file)
    if (text === undefined) continue
    const opens = openTags(text)
    const matched = new Set(opens.map(tag => tag.name).filter(name => sameFile(componentOf(ctx, file, name), markupFile)))
    for (const tag of opens) {
      if (!matched.has(tag.name)) continue
      for (const attr of attrsOf(text, tag.nameEnd, tag.tagEnd)) {
        if (attr.name.includes(':') || !nameForms(attr.name).some(name => wanted.has(name))) continue
        hits.push(spanAt(file, text, attr.start, attr.end, false))
      }
    }
  }
  return dedupe(hits)
}

function wxsRefs(ctx: Context, target: string): ReferenceSpan[] {
  const hits: ReferenceSpan[] = []
  const own = readText(ctx, target)
  if (own !== undefined) hits.push(spanAt(target, own, 0, 0, true))
  for (const file of ctx.files) {
    if (!isMarkup(extOf(file))) continue
    const text = readText(ctx, file)
    if (!text) continue
    for (const tag of listWxsTags(text)) {
      if (!tag.src || tag.srcStart === undefined || tag.srcEnd === undefined) continue
      if (!sameFile(resolveWxs(ctx, tag.src, file), target)) continue
      hits.push(spanAt(file, text, tag.srcStart, tag.srcEnd, false))
    }
  }
  return dedupe(hits)
}

function memberRefs(ctx: Context, symbol: { file: string; member: string; inlineModule?: string }): ReferenceSpan[] {
  const hits: ReferenceSpan[] = []
  const own = readText(ctx, symbol.file)
  const def = own ? wxsMemberSpan(own, symbol.member) : undefined
  if (own && def) hits.push(spanAt(symbol.file, own, def.start, def.end, true))
  for (const file of ctx.files) {
    if (!isMarkup(extOf(file))) continue
    const text = readText(ctx, file)
    if (!text) continue
    const tags = listWxsTags(text)
    const names = moduleNames(ctx, tags, file, symbol)
    const blocked = tags.map(tag => [tag.start, tag.end] as [number, number])
    for (const name of names) {
      for (const call of callSpans(text, name, symbol.member, blocked)) hits.push(spanAt(file, text, call.start, call.end, false))
    }
  }
  return dedupe(hits)
}

function moduleNames(ctx: Context, tags: WxsTagInfo[], file: string, symbol: { file: string; member: string; inlineModule?: string }): string[] {
  const names: string[] = []
  for (const tag of tags) {
    if (!pointsAt(ctx, tag, file, symbol)) continue
    const effective = [...tags].reverse().find(item => item.name === tag.name)
    if (effective === tag) names.push(tag.name)
  }
  return names
}

function pointsAt(ctx: Context, tag: WxsTagInfo, wxmlFile: string, symbol: { file: string; inlineModule?: string }): boolean {
  if (tag.src) return !symbol.inlineModule && sameFile(resolveWxs(ctx, tag.src, wxmlFile), symbol.file)
  return !!symbol.inlineModule && tag.name === symbol.inlineModule && sameFile(wxmlFile, symbol.file)
}

function componentOf(ctx: Context, wxmlFile: string, tagName: string): string | undefined {
  const key = path.normalize(wxmlFile) + '\n' + tagName
  return cached(ctx.componentCache, key, () => {
    const located = findComponentSpec(wxmlFile, tagName, ctx.configuredRoots, ctx.fs, ctx.limitRoots)
    return located ? resolveMarkup(ctx, located.spec, located.fromFile) : undefined
  })
}

function resolveMarkup(ctx: Context, spec: string, fromFile: string): string | undefined {
  const key = path.normalize(fromFile) + '\n' + spec
  return cached(ctx.markupCache, key, () => {
    const roots = navigationRoots(fromFile, ctx.configuredRoots, ctx.fs, ctx.limitRoots)
    return pickMarkup(spec, filesForSpecifier(spec, fromFile, roots, ctx.fs, false))
  })
}

function resolveWxs(ctx: Context, spec: string, fromFile: string): string | undefined {
  const key = path.normalize(fromFile) + '\n' + spec
  return cached(ctx.wxsCache, key, () => {
    if (!spec || spec.includes('{{')) return undefined
    const roots = navigationRoots(fromFile, ctx.configuredRoots, ctx.fs, ctx.limitRoots)
    const file = filesForSpecifier(spec, fromFile, roots, ctx.fs, false).find(item => {
      const ext = path.extname(item).toLowerCase()
      return ext === '.wxs'
    })
    return file ? path.normalize(file) : undefined
  })
}

function readText(ctx: Context, file: string): string | undefined {
  const key = path.normalize(file)
  if (key === ctx.filePath) return ctx.content
  return cached(ctx.textCache, key, () => ctx.fs.readFile(key))
}

function cached(map: Map<string, string | undefined>, key: string, load: () => string | undefined): string | undefined {
  if (map.has(key)) return map.get(key)
  const value = load()
  map.set(key, value)
  return value
}

function sibling(file: string, exts: string[], fsLike: FsLike): string | undefined {
  const dir = path.dirname(file)
  const base = path.basename(file, path.extname(file))
  for (const ext of exts) {
    const candidate = path.join(dir, base + ext)
    if (fsLike.isFile(candidate)) return path.normalize(candidate)
  }
  return undefined
}

function pickMarkup(spec: string, files: string[]): string | undefined {
  const base = spec.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || ''
  const stem = base.replace(/\.(wxml|vue|wpy|js|ts|json|wxss)$/i, '')
  for (const ext of MARKUP_EXTS) {
    const wanted = (stem + ext).toLowerCase()
    const exact = files.find(file => path.basename(file).toLowerCase() === wanted)
    if (exact) return path.normalize(exact)
  }
  for (const ext of MARKUP_EXTS) {
    const any = files.find(file => file.toLowerCase().endsWith(ext))
    if (any) return path.normalize(any)
  }
  return undefined
}
