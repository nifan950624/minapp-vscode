/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as path from 'path'
import { FsLike } from '../commands/reference/fsLike'
import { filesForSpecifier } from '../commands/reference/resolveSpecifier'
import { navigationRoots, SourceSpan } from './componentNavigation'

/**
 * wxs 跳转：
 * <wxs src="..."> 的 src → 那个 wxs 文件
 * {{module.member(...)}} → wxs 里 member 的定义
 * 返回 null 表示这里就是 wxs，但目标不存在，调用方不要再按普通属性去猜。
 */

interface WxsModule {
  name: string
  start: number
  end: number
  src?: string
  srcNameStart?: number
  srcNameEnd?: number
  srcStart?: number
  srcEnd?: number
  inline?: string
  inlineStart?: number
}

export interface WxsTagInfo {
  name: string
  src?: string
  srcNameStart?: number
  srcNameEnd?: number
  srcStart?: number
  srcEnd?: number
  inline?: string
  start: number
  end: number
}

export function listWxsTags(content: string): WxsTagInfo[] {
  return scanWxs(content).map(tag => ({
    name: tag.name,
    src: tag.src,
    srcNameStart: tag.srcNameStart,
    srcNameEnd: tag.srcNameEnd,
    srcStart: tag.srcStart,
    srcEnd: tag.srcEnd,
    inline: tag.inline,
    start: tag.start,
    end: tag.end,
  }))
}

export function wxsCallAt(content: string, offset: number): { module: string; member: string } | undefined {
  if (insideComment(content, offset)) return undefined
  if (scanWxs(content).some(tag => offset >= tag.start && offset < tag.end)) return undefined
  return dottedAt(content, offset)
}

export function wxsMemberSpan(content: string, name: string): { start: number; end: number } | undefined {
  return findMember(content, name)
}

export function wxsMemberAt(content: string, offset: number): { name: string; start: number; end: number } | undefined {
  const masked = maskJs(content)
  const pattern = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(|\b(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*function\b|\b([A-Za-z_$][\w$]*)\s*:\s*function\b|\bmodule\.exports\s*\.\s*([A-Za-z_$][\w$]*)\b|\bexports\s*\.\s*([A-Za-z_$][\w$]*)\b/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(masked))) {
    const name = match.slice(1).find((item): item is string => !!item)
    if (!name) continue
    const start = match.index + match[0].indexOf(name)
    if (offset >= start && offset < start + name.length) return { name, start, end: start + name.length }
  }
  return undefined
}

export function wxsSrcValueRange(content: string, offset: number): { start: number; end: number } | undefined {
  const tag = scanWxs(content).find(item => inRange(offset, item.srcStart, item.srcEnd))
  if (!tag || tag.srcStart === undefined || tag.srcEnd === undefined) return undefined
  return { start: tag.srcStart, end: tag.srcEnd }
}

export function findWxsDefinition(
  wxmlFile: string,
  content: string,
  offset: number,
  configuredRoots: string[],
  fsLike: FsLike,
  limitRoots: string[]
): SourceSpan | null | undefined {
  const tags = scanWxs(content)
  const srcHit = tags.find(tag => inRange(offset, tag.srcStart, tag.srcEnd) || inRange(offset, tag.srcNameStart, tag.srcNameEnd))
  if (srcHit) {
    const file = srcHit.src && resolveWxs(srcHit.src, wxmlFile, configuredRoots, fsLike, limitRoots)
    return file ? fileStart(file) : null
  }

  if (tags.some(tag => offset >= tag.start && offset < tag.end)) return undefined
  const call = dottedAt(content, offset)
  if (!call || insideComment(content, offset)) return undefined
  const mod = [...tags].reverse().find(tag => tag.name === call.module)
  if (!mod) return undefined

  if (mod.src) {
    const file = resolveWxs(mod.src, wxmlFile, configuredRoots, fsLike, limitRoots)
    if (!file) return claimOrRelease(content, offset)
    const text = fsLike.readFile(file)
    if (text === undefined) return claimOrRelease(content, offset)
    const member = findMember(text, call.member)
    return member ? toSpan(file, text, member.start, member.end) : claimOrRelease(content, offset)
  }
  if (mod.inline !== undefined && mod.inlineStart !== undefined) {
    const member = findMember(mod.inline, call.member)
    if (!member) return claimOrRelease(content, offset)
    return toSpan(wxmlFile, content, mod.inlineStart + member.start, mod.inlineStart + member.end)
  }
  return claimOrRelease(content, offset)
}

// 实参里的 module.member 如果不是 wxs 导出，不要拦住后面的 data 跳转。
function claimOrRelease(content: string, offset: number): null | undefined {
  return insideCall(content, offset) ? undefined : null
}

function insideCall(content: string, offset: number): boolean {
  let start = offset
  while (start >= 2) {
    if (content[start - 2] === '{' && content[start - 1] === '{') break
    if (content[start - 2] === '}' && content[start - 1] === '}') return false
    start--
    if (offset - start > 4000) break
  }
  let depth = 0
  let quote = ''
  for (let index = start; index < offset; index++) {
    const ch = content[index]
    if (quote) {
      if (ch === '\\') {
        index++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
  }
  return depth > 0
}

function resolveWxs(spec: string, fromFile: string, configuredRoots: string[], fsLike: FsLike, limitRoots: string[]): string | undefined {
  if (!spec || spec.includes('{{')) return undefined
  const roots = navigationRoots(fromFile, configuredRoots, fsLike, limitRoots)
  return filesForSpecifier(spec, fromFile, roots, fsLike, false).find(file => {
    const ext = path.extname(file).toLowerCase()
    return ext === '.wxs'
  })
}

function fileStart(file: string): SourceSpan {
  return { file: path.normalize(file), line: 0, character: 0, endLine: 0, endCharacter: 0 }
}

function scanWxs(content: string): WxsModule[] {
  const found: WxsModule[] = []
  let index = 0
  while (index < content.length) {
    if (content.startsWith('<!--', index)) {
      const end = content.indexOf('-->', index + 4)
      index = end < 0 ? content.length : end + 3
      continue
    }
    if (content.startsWith('<wxs', index) && isBoundary(content[index + 4])) {
      const tag = readWxs(content, index)
      if (tag) {
        found.push(tag.module)
        index = tag.next
        continue
      }
    }
    index++
  }
  return found
}

function readWxs(content: string, start: number): { module: WxsModule; next: number } | undefined {
  const mod: WxsModule = { name: '', start, end: start }
  let index = start + 4
  while (index < content.length) {
    index = skipSpace(content, index)
    if (content.startsWith('/>', index)) {
      mod.end = index + 2
      return mod.name || mod.src ? { module: mod, next: mod.end } : undefined
    }
    if (content[index] === '>') {
      const closeAt = content.indexOf('</wxs>', index + 1)
      const close = closeAt < 0 ? content.length : closeAt
      if (!mod.src && mod.name) {
        mod.inlineStart = index + 1
        mod.inline = content.slice(index + 1, close)
      }
      mod.end = closeAt < 0 ? content.length : closeAt + '</wxs>'.length
      return mod.name || mod.src ? { module: mod, next: mod.end } : undefined
    }
    const attr = readAttr(content, index)
    if (!attr) return undefined
    if (attr.name === 'module') mod.name = attr.value
    if (attr.name === 'src') {
      mod.src = attr.value
      mod.srcNameStart = attr.nameStart
      mod.srcNameEnd = attr.nameEnd
      mod.srcStart = attr.valueStart
      mod.srcEnd = attr.valueEnd
    }
    index = attr.next
  }
  return undefined
}

function readAttr(content: string, start: number): {
  name: string
  value: string
  nameStart: number
  nameEnd: number
  valueStart: number
  valueEnd: number
  next: number
} | undefined {
  const name = /^[:@\w.-]+/.exec(content.slice(start))
  if (!name) return undefined
  let index = start + name[0].length
  const nameStart = start
  const nameEnd = index
  index = skipSpace(content, index)
  if (content[index] !== '=') {
    return { name: name[0], value: '', nameStart, nameEnd, valueStart: index, valueEnd: index, next: index }
  }
  index = skipSpace(content, index + 1)
  const quote = content[index]
  if (quote !== '"' && quote !== "'") return undefined
  const valueStart = index + 1
  let cursor = valueStart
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
  return { name: name[0], value, nameStart, nameEnd, valueStart, valueEnd: cursor, next: cursor + 1 }
}

function dottedAt(content: string, offset: number): { module: string; member: string } | undefined {
  if (offset < 0 || offset >= content.length) return undefined
  let index = offset
  if (!/[\w$.]/.test(content[index]) && index > 0 && /[\w$.]/.test(content[index - 1])) index--
  if (!/[\w$.]/.test(content[index])) return undefined
  let start = index
  let end = index + 1
  while (start > 0 && /[\w$.]/.test(content[start - 1])) start--
  while (end < content.length && /[\w$.]/.test(content[end])) end++
  const text = content.slice(start, end)
  const local = index - start
  const parts: { text: string; start: number; end: number }[] = []
  let cursor = 0
  while (cursor < text.length) {
    if (text[cursor] === '.') {
      cursor++
      continue
    }
    const ident = /^[A-Za-z_$][\w$]*/.exec(text.slice(cursor))
    if (!ident) return undefined
    parts.push({ text: ident[0], start: cursor, end: cursor + ident[0].length })
    cursor += ident[0].length
  }
  if (parts.length < 2) return undefined
  let at = parts.findIndex(part => local >= part.start && local < part.end)
  if (at < 0) {
    at = parts.findIndex(part => part.start > local)
    at = at < 0 ? parts.length - 1 : at
  }
  const modulePart = parts[at === 0 ? 0 : at - 1]
  const memberPart = parts[at === 0 ? 1 : at]
  if (!modulePart || !memberPart) return undefined
  return { module: modulePart.text, member: memberPart.text }
}

function findMember(source: string, name: string): { start: number; end: number } | undefined {
  const masked = maskJs(source)
  const ident = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patterns = [
    new RegExp(`\\bfunction\\s+(${ident})\\s*\\(`),
    new RegExp(`\\b(?:var|let|const)\\s+(${ident})\\s*=\\s*function\\b`),
    new RegExp(`\\b(${ident})\\s*:\\s*function\\b`),
    new RegExp(`\\b(?:module\\.)?exports\\s*\\.\\s*(${ident})\\b`),
    new RegExp(`\\b(${ident})\\s*:`),
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(masked)
    if (!match || match.index === undefined || !match[1]) continue
    const start = match.index + match[0].indexOf(match[1])
    return { start, end: start + match[1].length }
  }
  return undefined
}

export function maskJs(source: string): string {
  let out = ''
  let index = 0
  while (index < source.length) {
    const ch = source[index]
    const next = source[index + 1]
    if (ch === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') {
        out += ' '
        index++
      }
      continue
    }
    if (ch === '/' && next === '*') {
      out += '  '
      index += 2
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        out += source[index] === '\n' ? '\n' : ' '
        index++
      }
      if (index < source.length) {
        out += '  '
        index += 2
      }
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch
      out += ' '
      index++
      while (index < source.length) {
        if (source[index] === '\\') {
          out += '  '
          index += 2
          continue
        }
        if (source[index] === quote) {
          out += ' '
          index++
          break
        }
        out += source[index] === '\n' ? '\n' : ' '
        index++
      }
      continue
    }
    out += ch
    index++
  }
  return out
}

function insideComment(content: string, offset: number): boolean {
  const regexp = /<!--[\s\S]*?-->/g
  let match: RegExpExecArray | null
  while ((match = regexp.exec(content))) {
    if (offset >= match.index && offset < match.index + match[0].length) return true
  }
  return false
}

function inRange(offset: number, start?: number, end?: number): boolean {
  return start !== undefined && end !== undefined && offset >= start && offset < end
}

function isBoundary(ch: string | undefined): boolean {
  return ch === undefined || /[\s>/]/.test(ch)
}

function skipSpace(content: string, start: number): number {
  let index = start
  while (index < content.length && /[\s]/.test(content[index])) index++
  return index
}

function toSpan(file: string, content: string, start: number, end: number): SourceSpan {
  const startPos = positionAt(content, start)
  const endPos = positionAt(content, end)
  return {
    file: path.normalize(file),
    line: startPos.line,
    character: startPos.character,
    endLine: endPos.line,
    endCharacter: endPos.character,
  }
}

function positionAt(content: string, offset: number): { line: number; character: number } {
  const lines = content.slice(0, Math.max(0, offset)).split(/\r?\n/)
  return { line: lines.length - 1, character: lines[lines.length - 1].length }
}
