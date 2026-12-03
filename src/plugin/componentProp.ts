/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as path from 'path'
import { FsLike } from '../commands/reference/fsLike'
import { filesForSpecifier } from '../commands/reference/resolveSpecifier'
import { findComponentSpec, navigationRoots, SourceSpan } from './componentNavigation'

const SCRIPT_EXTS = ['.ts', '.js']

/**
 * 自定义组件属性名 → 组件 js/ts 里 properties 的键。
 * wxml 的 is-trip 对应 properties 的 isTrip。
 */
export function findComponentProp(
  wxmlFile: string,
  tagName: string,
  attrName: string,
  configuredRoots: string[],
  fsLike: FsLike,
  limitRoots: string[]
): SourceSpan | undefined {
  const names = propCandidates(attrName)
  if (!names.length) return undefined
  const located = findComponentSpec(wxmlFile, tagName, configuredRoots, fsLike, limitRoots)
  if (!located) return undefined
  const roots = navigationRoots(located.fromFile, configuredRoots, fsLike, limitRoots)
  const script = pickScript(located.spec, filesForSpecifier(located.spec, located.fromFile, roots, fsLike, false))
  if (!script) return undefined
  const content = fsLike.readFile(script)
  if (!content) return undefined
  for (const name of names) {
    const key = findPropKey(content, name)
    if (key) return toSpan(script, content, key.start, key.end)
  }
  return undefined
}

function propCandidates(attrName: string): string[] {
  const name = attrName.split('.')[0]
  if (!name || name.includes(':')) return []
  const camel = name.replace(/-+([A-Za-z])/g, (_, ch: string) => ch.toUpperCase())
  const kebab = name.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase()).replace(/^-/, '')
  return [...new Set([name, camel, kebab])].filter(item => item.length > 0)
}

function pickScript(spec: string, files: string[]): string | undefined {
  const base = spec.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || ''
  const stem = base.replace(/\.(js|ts|jsx|tsx|mjs|cjs|wxs|wxml|vue|wpy|json|wxss|css|less|scss|sass)$/i, '')
  for (const ext of SCRIPT_EXTS) {
    const wanted = (stem + ext).toLowerCase()
    const exact = files.find(file => path.basename(file).toLowerCase() === wanted)
    if (exact) return path.normalize(exact)
  }
  for (const ext of SCRIPT_EXTS) {
    const any = files.find(file => file.toLowerCase().endsWith(ext))
    if (any) return path.normalize(any)
  }
  return undefined
}

function scanProperties(content: string, wanted: string | number): { name: string; start: number; end: number } | undefined {
  let index = 0
  while (index < content.length) {
    const ch = content[index]
    if (isSpace(ch)) {
      index++
      continue
    }
    if (ch === '/' && content[index + 1] === '/') {
      index = skipLine(content, index)
      continue
    }
    if (ch === '/' && content[index + 1] === '*') {
      index = skipBlock(content, index)
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      index = skipString(content, index)
      continue
    }
    if (isIdentStart(ch) && !isMember(content, index)) {
      const ident = readIdent(content, index)
      if (ident.value === 'properties') {
        const block = propertiesBlock(content, ident.end, wanted)
        if (block) return block
        index = ident.end
        continue
      }
      index = ident.end
      continue
    }
    index++
  }
  return undefined
}

function findPropKey(content: string, name: string): { start: number; end: number } | undefined {
  const hit = scanProperties(content, name)
  return hit ? { start: hit.start, end: hit.end } : undefined
}

export function propKeyAt(content: string, offset: number): { name: string; start: number; end: number } | undefined {
  return scanProperties(content, offset)
}

export function propDefinition(content: string, attrName: string): { name: string; start: number; end: number } | undefined {
  for (const name of propCandidates(attrName)) {
    const hit = scanProperties(content, name)
    if (hit) return hit
  }
  return undefined
}

function propertiesBlock(content: string, start: number, wanted: string | number): { name: string; start: number; end: number } | undefined {
  let index = skipTrivia(content, start)
  if (content[index] !== ':' && content[index] !== '=') return undefined
  index = skipTrivia(content, index + 1)
  if (content[index] !== '{') return undefined
  return objectKey(content, index, wanted)
}

function objectKey(content: string, openBrace: number, wanted: string | number): { name: string; start: number; end: number } | undefined {
  let index = openBrace + 1
  while (index < content.length) {
    index = skipTrivia(content, index)
    if (content[index] === '}') return undefined
    if (content.startsWith('...', index)) {
      index = skipValue(content, index + 3)
      index = skipComma(content, index)
      continue
    }
    const key = readKey(content, index)
    if (!key) return undefined
    index = skipTrivia(content, key.tokenEnd)
    if (content[index] === '(') {
      index = skipValue(content, index)
      index = skipComma(content, index)
      continue
    }
    if (content[index] !== ':') return undefined
    const hit = typeof wanted === 'number'
      ? wanted >= key.valueStart && wanted < key.valueEnd
      : key.value === wanted
    if (hit) return { name: key.value, start: key.valueStart, end: key.valueEnd }
    index = skipValue(content, skipTrivia(content, index + 1))
    index = skipComma(content, index)
  }
  return undefined
}

function skipValue(content: string, start: number): number {
  let index = start
  let braces = 0
  let brackets = 0
  let parens = 0
  while (index < content.length) {
    index = skipTrivia(content, index)
    const ch = content[index]
    if (!ch) return index
    if (braces === 0 && brackets === 0 && parens === 0 && (ch === ',' || ch === '}')) return index
    if (ch === '"' || ch === "'" || ch === '`') {
      index = skipString(content, index)
      continue
    }
    if (ch === '{') braces++
    else if (ch === '}') {
      if (braces === 0) return index
      braces--
    } else if (ch === '[') brackets++
    else if (ch === ']') {
      if (brackets === 0) return index
      brackets--
    } else if (ch === '(') parens++
    else if (ch === ')') {
      if (parens === 0) return index
      parens--
    }
    index++
  }
  return index
}

function skipComma(content: string, start: number): number {
  const index = skipTrivia(content, start)
  return content[index] === ',' ? index + 1 : index
}

function readKey(content: string, start: number): { value: string; tokenEnd: number; valueStart: number; valueEnd: number } | undefined {
  const ch = content[start]
  if (ch === '"' || ch === "'") {
    const text = readQuoted(content, start)
    return text
  }
  if (!isIdentStart(ch)) return undefined
  const ident = readIdent(content, start)
  return { value: ident.value, tokenEnd: ident.end, valueStart: start, valueEnd: ident.end }
}

function readQuoted(content: string, start: number): { value: string; tokenEnd: number; valueStart: number; valueEnd: number } | undefined {
  const quote = content[start]
  let value = ''
  let index = start + 1
  while (index < content.length) {
    const ch = content[index]
    if (ch === '\\') {
      if (index + 1 >= content.length) return undefined
      value += content[index + 1] === 'n' ? '\n' : content[index + 1]
      index += 2
      continue
    }
    if (ch === quote) {
      return { value, tokenEnd: index + 1, valueStart: start + 1, valueEnd: index }
    }
    if (ch === '\n' || ch === '\r') return undefined
    value += ch
    index++
  }
  return undefined
}

function readIdent(content: string, start: number): { value: string; end: number } {
  let index = start + 1
  while (index < content.length && /[\w$]/.test(content[index])) index++
  return { value: content.slice(start, index), end: index }
}

function skipTrivia(content: string, start: number): number {
  let index = start
  while (index < content.length) {
    const ch = content[index]
    if (isSpace(ch)) {
      index++
      continue
    }
    if (ch === '/' && content[index + 1] === '/') {
      index = skipLine(content, index)
      continue
    }
    if (ch === '/' && content[index + 1] === '*') {
      index = skipBlock(content, index)
      continue
    }
    break
  }
  return index
}

function skipLine(content: string, start: number): number {
  let index = start
  while (index < content.length && content[index] !== '\n') index++
  return index
}

function skipBlock(content: string, start: number): number {
  let index = start + 2
  while (index < content.length && !(content[index] === '*' && content[index + 1] === '/')) index++
  return Math.min(content.length, index + 2)
}

function skipString(content: string, start: number): number {
  const quote = content[start]
  let index = start + 1
  while (index < content.length) {
    if (content[index] === '\\') {
      index += 2
      continue
    }
    if (quote === '`' && content[index] === '$' && content[index + 1] === '{') {
      index = skipTemplateExpr(content, index + 1)
      continue
    }
    if (content[index] === quote) return index + 1
    index++
  }
  return content.length
}

function skipTemplateExpr(content: string, openBrace: number): number {
  let index = openBrace + 1
  let depth = 1
  while (index < content.length && depth > 0) {
    const ch = content[index]
    if (ch === '"' || ch === "'" || ch === '`') {
      index = skipString(content, index)
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') depth--
    index++
  }
  return index
}

function isIdentStart(ch: string | undefined): boolean {
  return !!ch && /[A-Za-z_$]/.test(ch)
}

function isMember(content: string, index: number): boolean {
  return index > 0 && content[index - 1] === '.'
}

function isSpace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'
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
