/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as JSON5 from 'json5'
import * as path from 'path'
import { FsLike } from '../commands/reference/fsLike'
import { filesForSpecifier, isInsideOrSame } from '../commands/reference/resolveSpecifier'

/**
 * 自定义组件跳转：
 * wxml 标签名 → 页面 json / app.json 的 usingComponents 键
 * json 里的组件名 → 使用这个名字的 wxml 标签
 * json 里的组件路径 → 组件自己的 wxml
 */

const JSON_EXTS = ['.json', '.jsonc', '.cjson']
const MARKUP_EXTS = ['.wxml']

export interface SourceSpan {
  file: string
  line: number
  character: number
  endLine: number
  endCharacter: number
}

interface TextToken {
  value: string
  tokenStart: number
  tokenEnd: number
  valueStart: number
  valueEnd: number
}

export interface Registration {
  name: string
  keyStart: number
  keyEnd: number
  keyTokenStart: number
  keyTokenEnd: number
  spec: string
  specTokenStart: number
  specTokenEnd: number
}

export function findTagJsonSpan(
  wxmlFile: string,
  tagName: string,
  configuredRoots: string[],
  fsLike: FsLike,
  limitRoots: string[]
): SourceSpan | undefined {
  const found = locateTagRegistration(wxmlFile, tagName, configuredRoots, fsLike, limitRoots)
  if (!found) return undefined
  const content = fsLike.readFile(found.file)
  if (!content) return undefined
  return toSpan(found.file, content, found.registration.keyStart, found.registration.keyEnd)
}

export function findComponentSpec(
  wxmlFile: string,
  tagName: string,
  configuredRoots: string[],
  fsLike: FsLike,
  limitRoots: string[]
): { fromFile: string; spec: string } | undefined {
  const found = locateTagRegistration(wxmlFile, tagName, configuredRoots, fsLike, limitRoots)
  if (!found || !found.registration.spec.trim()) return undefined
  return { fromFile: found.file, spec: found.registration.spec }
}

export function findComponentWxml(
  jsonFile: string,
  content: string,
  offset: number,
  configuredRoots: string[],
  fsLike: FsLike,
  limitRoots: string[]
): string | undefined {
  const registration = registrationAt(content, offset)
  if (!registration || !registration.spec.trim()) return undefined
  if (offset < registration.specTokenStart || offset >= registration.specTokenEnd) return undefined
  const roots = navigationRoots(jsonFile, configuredRoots, fsLike, limitRoots)
  const files = filesForSpecifier(registration.spec, jsonFile, roots, fsLike, false)
  return pickMarkup(registration.spec, files)
}

export function closingTagName(line: string, character: number): string | undefined {
  if (!line || character < 0 || character > line.length) return undefined
  let start = Math.min(character, Math.max(0, line.length - 1))
  if (!isTagChar(line[start] || '')) {
    if (start > 0 && isTagChar(line[start - 1])) start--
    else return undefined
  }
  while (start > 0 && isTagChar(line[start - 1])) start--
  let end = start
  while (end < line.length && isTagChar(line[end])) end++
  if (start < 2 || line[start - 1] !== '/' || line[start - 2] !== '<') return undefined
  const name = line.slice(start, end)
  if (!/^[A-Za-z_]/.test(name)) return undefined
  return name
}

export function locateTagRegistration(
  wxmlFile: string,
  tagName: string,
  configuredRoots: string[],
  fsLike: FsLike,
  limitRoots: string[]
): { file: string; registration: Registration } | undefined {
  if (!tagName) return undefined
  const sibling = relatedJson(wxmlFile, fsLike)
  const app = appJsonFile(wxmlFile, configuredRoots, fsLike, limitRoots)
  const sameApp = !!(sibling && app && path.normalize(sibling) === path.normalize(app))
  for (const file of [sibling, sameApp ? undefined : app]) {
    if (!file) continue
    const content = fsLike.readFile(file)
    const registration = content ? extractUsingComponents(content).find(item => item.name === tagName) : undefined
    if (registration) return { file, registration }
  }
  return undefined
}

function relatedJson(filePath: string, fsLike: FsLike): string | undefined {
  const dir = path.dirname(filePath)
  const base = path.basename(filePath, path.extname(filePath))
  for (const ext of JSON_EXTS) {
    const candidate = path.join(dir, base + ext)
    if (fsLike.isFile(candidate)) return candidate
  }
  return undefined
}

function appJsonFile(filePath: string, configuredRoots: string[], fsLike: FsLike, limitRoots: string[]): string | undefined {
  const root = findMiniProgramRoot(filePath, configuredRoots, fsLike, limitRoots)
  if (!root) return undefined
  const app = path.join(root, 'app.json')
  return fsLike.isFile(app) ? app : undefined
}

export function navigationRoots(filePath: string, configuredRoots: string[], fsLike: FsLike, limitRoots: string[]): string[] {
  const mini = findMiniProgramRoot(filePath, configuredRoots, fsLike, limitRoots)
  if (mini) return [path.normalize(mini)]
  return configuredRoots.map(root => path.normalize(root))
}

export function findMiniProgramRoot(startFile: string, configuredRoots: string[], fsLike: FsLike, limitRoots: string[]): string | undefined {
  const limits = limitRoots.length ? limitRoots : configuredRoots
  let dir = path.dirname(path.normalize(startFile))
  for (let i = 0; i < 30; i++) {
    if (limits.length && !insideAny(dir, limits)) break
    if (fsLike.isFile(path.join(dir, 'project.config.json'))) {
      const configured = readMiniprogramRoot(dir, fsLike)
      if (configured && fsLike.isDirectory(configured) && insideAny(configured, limits.length ? limits : [configured])) {
        return configured
      }
      return dir
    }
    if (fsLike.isFile(path.join(dir, 'app.json'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

function readMiniprogramRoot(projectDir: string, fsLike: FsLike): string | undefined {
  const text = fsLike.readFile(path.join(projectDir, 'project.config.json'))
  if (!text) return undefined
  try {
    const data = JSON5.parse(text) as { miniprogramRoot?: unknown }
    if (!data || typeof data !== 'object' || typeof data.miniprogramRoot !== 'string') return undefined
    const raw = data.miniprogramRoot.trim()
    if (!raw) return undefined
    return path.resolve(projectDir, raw)
  } catch {
    return undefined
  }
}

function insideAny(dir: string, roots: string[]): boolean {
  return roots.some(root => isInsideOrSame(dir, root))
}

function pickMarkup(spec: string, files: string[]): string | undefined {
  const base = spec.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || ''
  const stem = base.replace(/\.(wxml|js|ts|json|wxss)$/i, '')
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

export function registrationAt(content: string, offset: number): Registration | undefined {
  return extractUsingComponents(content).find(item =>
    (offset >= item.keyTokenStart && offset < item.keyTokenEnd) ||
    (offset >= item.specTokenStart && offset < item.specTokenEnd)
  )
}

export function extractUsingComponents(content: string): Registration[] {
  let index = content.charCodeAt(0) === 0xfeff ? 1 : 0
  index = skipTrivia(content, index)
  if (content[index] !== '{') return []
  index++
  while (index < content.length) {
    index = skipTrivia(content, index)
    if (content[index] === '}') return []
    const key = readKey(content, index)
    if (!key) return []
    index = skipTrivia(content, key.tokenEnd)
    if (content[index] !== ':') return []
    index = skipTrivia(content, index + 1)
    if (key.value === 'usingComponents' && content[index] === '{') return parseStringMap(content, index)
    const next = skipValue(content, index)
    if (next <= index) return []
    index = skipTrivia(content, next)
    if (content[index] === ',') index++
  }
  return []
}

function parseStringMap(content: string, openBrace: number): Registration[] {
  const found: Registration[] = []
  let index = openBrace + 1
  while (index < content.length) {
    index = skipTrivia(content, index)
    if (content[index] === '}') return found
    const key = readKey(content, index)
    if (!key) return found
    index = skipTrivia(content, key.tokenEnd)
    if (content[index] !== ':') return found
    index = skipTrivia(content, index + 1)
    const spec = readString(content, index)
    if (!spec) {
      const next = skipValue(content, index)
      if (next <= index) return found
      index = skipTrivia(content, next)
      if (content[index] === ',') index++
      continue
    }
    found.push({
      name: key.value,
      keyStart: key.valueStart,
      keyEnd: key.valueEnd,
      keyTokenStart: key.tokenStart,
      keyTokenEnd: key.tokenEnd,
      spec: spec.value,
      specTokenStart: spec.tokenStart,
      specTokenEnd: spec.tokenEnd,
    })
    index = skipTrivia(content, spec.tokenEnd)
    if (content[index] === ',') index++
  }
  return found
}

function readKey(content: string, start: number): TextToken | undefined {
  if (content[start] === '"' || content[start] === "'") return readString(content, start)
  const matched = /^[A-Za-z_$][\w$]*/.exec(content.slice(start))
  if (!matched) return undefined
  const text = matched[0]
  return { value: text, tokenStart: start, tokenEnd: start + text.length, valueStart: start, valueEnd: start + text.length }
}

function readString(content: string, start: number): TextToken | undefined {
  const quote = content[start]
  if (quote !== '"' && quote !== "'") return undefined
  let value = ''
  let index = start + 1
  while (index < content.length) {
    const ch = content[index]
    if (ch === '\\') {
      if (index + 1 >= content.length) return undefined
      const escaped = content[index + 1]
      if (escaped === 'u' && /^[0-9a-fA-F]{4}/.test(content.slice(index + 2, index + 6))) {
        value += String.fromCharCode(parseInt(content.slice(index + 2, index + 6), 16))
        index += 6
        continue
      }
      value += unescapeChar(escaped)
      index += 2
      continue
    }
    if (ch === quote) {
      return { value, tokenStart: start, tokenEnd: index + 1, valueStart: start + 1, valueEnd: index }
    }
    if (ch === '\n' || ch === '\r') return undefined
    value += ch
    index++
  }
  return undefined
}

function unescapeChar(ch: string): string {
  const simple: { [key: string]: string } = {
    n: '\n',
    r: '\r',
    t: '\t',
    b: '\b',
    f: '\f',
    '\\': '\\',
    '"': '"',
    "'": "'",
    '/': '/',
  }
  return simple[ch] !== undefined ? simple[ch] : ch
}

function skipValue(content: string, start: number): number {
  const ch = content[start]
  if (ch === '"' || ch === "'") {
    const text = readString(content, start)
    return text ? text.tokenEnd : start
  }
  if (ch === '{' || ch === '[') return matchBracket(content, start)
  const matched = /^[^\s,\]}]+/.exec(content.slice(start))
  return matched ? start + matched[0].length : start
}

function matchBracket(content: string, start: number): number {
  const pairs: { [key: string]: string } = { '{': '}', '[': ']' }
  const stack = [pairs[content[start]]]
  let index = start + 1
  while (index < content.length && stack.length) {
    index = skipTrivia(content, index)
    const ch = content[index]
    if (!ch) return start
    if (ch === '"' || ch === "'") {
      const text = readString(content, index)
      if (!text) return start
      index = text.tokenEnd
      continue
    }
    if (ch === '{' || ch === '[') {
      stack.push(pairs[ch])
      index++
      continue
    }
    if (ch === '}' || ch === ']') {
      if (ch !== stack[stack.length - 1]) return start
      stack.pop()
      index++
      continue
    }
    index++
  }
  return stack.length ? start : index
}

function skipTrivia(content: string, start: number): number {
  let index = start
  while (index < content.length) {
    const ch = content[index]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      index++
      continue
    }
    if (ch === '/' && content[index + 1] === '/') {
      index += 2
      while (index < content.length && content[index] !== '\n') index++
      continue
    }
    if (ch === '/' && content[index + 1] === '*') {
      index += 2
      while (index < content.length && !(content[index] === '*' && content[index + 1] === '/')) index++
      index = Math.min(content.length, index + 2)
      continue
    }
    break
  }
  return index
}

function isTagChar(ch: string): boolean {
  return /[\w.:-]/.test(ch)
}

export function toSpan(file: string, content: string, start: number, end: number): SourceSpan {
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
