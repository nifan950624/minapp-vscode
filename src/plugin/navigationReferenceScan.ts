/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as fs from 'fs'
import * as path from 'path'
import { Registration } from './componentNavigation'
import type { ReferenceSpan } from './navigationReferences'

const MARKUP_EXTS = ['.wxml']
const IGNORE_DIRS = new Set(['node_modules', 'miniprogram_npm', 'dist', '.git', 'coverage'])

export function listSourceFiles(roots: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const walk = (dir: string, depth: number) => {
    if (depth > 12 || out.length >= 4000) return
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = path.normalize(path.join(dir, entry.name))
      if (entry.isDirectory()) {
        if (!IGNORE_DIRS.has(entry.name)) walk(full, depth + 1)
        continue
      }
      const ext = extOf(full)
      if ((!isMarkup(ext) && !isJson(ext)) || seen.has(full)) continue
      seen.add(full)
      out.push(full)
    }
  }
  for (const root of roots) {
    try {
      if (fs.statSync(root).isDirectory()) walk(path.normalize(root), 0)
    } catch {
      continue
    }
  }
  return out
}

export function tagsOf(content: string): { name: string; start: number; end: number }[] {
  const masked = maskHtmlComments(content)
  const pattern = /<(\/?)([A-Za-z_][\w:.-]*)/g
  const found: { name: string; start: number; end: number }[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(masked))) {
    const start = match.index + 1 + match[1].length
    found.push({ name: match[2], start, end: start + match[2].length })
  }
  return found
}

export function openTags(content: string): { name: string; nameEnd: number; tagEnd: number }[] {
  const masked = maskHtmlComments(content)
  const pattern = /<([A-Za-z_][\w:.-]*)/g
  const found: { name: string; nameEnd: number; tagEnd: number }[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(masked))) {
    const nameEnd = match.index + 1 + match[1].length
    found.push({ name: match[1], nameEnd, tagEnd: tagEndAt(content, nameEnd) })
  }
  return found
}

export function tagAt(content: string, offset: number): { kind: 'name'; name: string } | { kind: 'attr'; name: string; attr: string } | undefined {
  const masked = maskHtmlComments(content)
  const pattern = /<(\/?)([A-Za-z_][\w:.-]*)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(masked))) {
    const nameStart = match.index + 1 + match[1].length
    const nameEnd = nameStart + match[2].length
    if (offset >= nameStart && offset < nameEnd) return { kind: 'name', name: match[2] }
    if (match[1] || offset < nameEnd) continue
    const tagEnd = tagEndAt(content, nameEnd)
    if (offset >= tagEnd) continue
    const attr = attrsOf(content, nameEnd, tagEnd).find(item => offset >= item.start && offset < item.end)
    if (attr) return { kind: 'attr', name: match[2], attr: attr.name }
  }
  return undefined
}

export function attrsOf(content: string, from: number, to: number): { name: string; start: number; end: number }[] {
  const found: { name: string; start: number; end: number }[] = []
  let index = from
  while (index < to) {
    const ch = content[index]
    if (ch === '"' || ch === "'") {
      index = Math.min(to, quoteEnd(content, index))
      continue
    }
    if (/[A-Za-z_:]/.test(ch)) {
      let end = index + 1
      while (end < to && /[\w:.-]/.test(content[end])) end++
      found.push({ name: content.slice(index, end), start: index, end })
      index = end
      continue
    }
    index++
  }
  return found
}

export function eventValueRange(content: string, offset: number): { start: number; end: number } | undefined {
  return eventValues(content).find(value => offset >= value.start && offset < value.end)
}

export function eventHandlerAt(content: string, offset: number): { name: string; start: number; end: number } | undefined {
  const value = eventValueRange(content, offset)
  if (!value) return undefined
  return identAround(content, value.start, value.end, offset)
}

export function eventHandlerSpans(content: string, name: string): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = []
  for (const value of eventValues(content)) pushIdents(content, value.start, value.end, name, found)
  return found
}

function eventValues(content: string): { start: number; end: number }[] {
  const values: { start: number; end: number }[] = []
  for (const tag of openTags(content)) {
    let index = tag.nameEnd
    while (index < tag.tagEnd) {
      while (index < tag.tagEnd && /\s/.test(content[index])) index++
      if (index >= tag.tagEnd || content[index] === '>' || content[index] === '/') break
      const nameStart = index
      while (index < tag.tagEnd && /[^\s=/>]/.test(content[index])) index++
      const attrName = content.slice(nameStart, index)
      while (index < tag.tagEnd && /\s/.test(content[index])) index++
      if (content[index] !== '=') continue
      index++
      while (index < tag.tagEnd && /\s/.test(content[index])) index++
      const quote = content[index]
      if (quote !== '"' && quote !== "'") continue
      const start = index + 1
      let end = start
      while (end < tag.tagEnd && content[end] !== quote) end++
      if (isEventAttr(attrName)) values.push({ start, end })
      index = end + 1
    }
  }
  return values
}

function pushIdents(content: string, start: number, end: number, name: string, found: { start: number; end: number }[]): void {
  let index = start
  let quote = ''
  while (index < end) {
    const ch = content[index]
    if (quote) {
      if (ch === '\\') {
        index += 2
        continue
      }
      if (ch === quote) quote = ''
      index++
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      index++
      continue
    }
    if (isIdentStart(ch)) {
      const stop = identEnd(content, index, end)
      if (content.slice(index, stop) === name) found.push({ start: index, end: stop })
      index = stop
      continue
    }
    index++
  }
}

function identAround(content: string, start: number, end: number, offset: number): { name: string; start: number; end: number } | undefined {
  let index = start
  let quote = ''
  while (index < end) {
    const ch = content[index]
    if (quote) {
      if (ch === '\\') {
        index += 2
        continue
      }
      if (ch === quote) quote = ''
      index++
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      index++
      continue
    }
    if (isIdentStart(ch)) {
      const stop = identEnd(content, index, end)
      if (offset >= index && offset < stop) return { name: content.slice(index, stop), start: index, end: stop }
      index = stop
      continue
    }
    index++
  }
  return undefined
}

function identEnd(content: string, start: number, end: number): number {
  let index = start + 1
  while (index < end && /[\w$]/.test(content[index])) index++
  return index
}

function isIdentStart(ch: string | undefined): boolean {
  return Boolean(ch && /[$A-Za-z_]/.test(ch))
}

function isEventAttr(name: string): boolean {
  return /^(?:capture-bind|capture-catch|mut-bind|bind|catch)(?::|[A-Za-z]|$)/.test(name) || name.startsWith('@') || name.startsWith('v-on:')
}

export function callSpans(content: string, moduleName: string, member: string, blocked: [number, number][]): { start: number; end: number }[] {
  const masked = maskHtmlComments(content)
  const pattern = new RegExp(`\\b${escapeReg(moduleName)}\\s*\\.\\s*${escapeReg(member)}\\b`, 'g')
  const found: { start: number; end: number }[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(masked))) {
    const index = match.index
    if (blocked.some(([start, end]) => index >= start && index < end)) continue
    if (!inMustache(content, index)) continue
    found.push({ start: index, end: index + match[0].length })
  }
  return found
}

export function specInner(content: string, reg: Registration): { start: number; end: number } | undefined {
  let start = reg.specTokenStart
  let end = reg.specTokenEnd
  const open = content[start]
  const close = content[end - 1]
  if ((open === '"' || open === "'") && open === close && end - start >= 2) {
    start += 1
    end -= 1
  }
  return end > start ? { start, end } : undefined
}

export function spanAt(file: string, content: string, start: number, end: number, declaration: boolean): ReferenceSpan {
  const startPos = positionAt(content, start)
  const endPos = positionAt(content, end)
  return {
    file: path.normalize(file),
    line: startPos.line,
    character: startPos.character,
    endLine: endPos.line,
    endCharacter: endPos.character,
    declaration,
  }
}

export function dedupe(spans: ReferenceSpan[]): ReferenceSpan[] {
  const seen = new Set<string>()
  const out: ReferenceSpan[] = []
  for (const span of spans) {
    const key = [span.file, span.line, span.character, span.endLine, span.endCharacter, span.declaration ? 1 : 0].join(':')
    if (seen.has(key)) continue
    seen.add(key)
    out.push(span)
  }
  return out
}

export function nameForms(attrName: string): string[] {
  const name = attrName.split('.')[0]
  if (!name || name.includes(':')) return []
  const camel = name.replace(/-+([A-Za-z])/g, (_, ch: string) => ch.toUpperCase())
  const kebab = name.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase()).replace(/^-/, '')
  return [...new Set([name, camel, kebab])].filter(item => item.length > 0)
}

export function inRange(offset: number, start?: number, end?: number): boolean {
  return start !== undefined && end !== undefined && offset >= start && offset < end
}

const realPaths = new Map<string, string>()

function canonical(file: string): string {
  const key = path.normalize(file)
  const cached = realPaths.get(key)
  if (cached) return cached
  let result = key
  try {
    result = fs.realpathSync(key)
  } catch {
    result = key
  }
  realPaths.set(key, result)
  return result
}

export function sameFile(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) return false
  const a = path.normalize(left)
  const b = path.normalize(right)
  return a === b || canonical(a) === canonical(b)
}

export function extOf(file: string): string {
  return path.extname(file).toLowerCase()
}

export function isMarkup(ext: string): boolean {
  return MARKUP_EXTS.includes(ext)
}

export function isJson(ext: string): boolean {
  return ext === '.json' || ext === '.jsonc' || ext === '.cjson'
}

export function isScript(ext: string): boolean {
  return ext === '.js' || ext === '.ts' || ext === '.jsx' || ext === '.tsx' || ext === '.mjs' || ext === '.cjs'
}

function maskHtmlComments(content: string): string {
  return content.replace(/<!--[\s\S]*?-->/g, match => match.replace(/[^\n]/g, ' '))
}

function tagEndAt(content: string, start: number): number {
  let index = start
  while (index < content.length) {
    const ch = content[index]
    if (ch === '"' || ch === "'") {
      index = quoteEnd(content, index)
      continue
    }
    if (ch === '>') return index
    index++
  }
  return content.length
}

function quoteEnd(content: string, start: number): number {
  const quote = content[start]
  let index = start + 1
  while (index < content.length) {
    if (content[index] === '\\') {
      index += 2
      continue
    }
    if (content[index] === quote || content[index] === '\n') return index + 1
    index++
  }
  return content.length
}

function inMustache(content: string, offset: number): boolean {
  const open = content.lastIndexOf('{{', offset)
  if (open < 0) return false
  return content.indexOf('}}', open + 2) >= offset
}

function positionAt(content: string, offset: number): { line: number; character: number } {
  const lines = content.slice(0, Math.max(0, offset)).split(/\r?\n/)
  return { line: lines.length - 1, character: lines[lines.length - 1].length }
}

function escapeReg(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
