/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as JSON5 from 'json5'
import * as path from 'path'

export interface Specifier {
  spec: string
  offset: number
  length: number
  /** app.json / module.config.json 里的页面路径，相对小程序根目录解析 */
  fromRoot: boolean
}

export function extractSpecifiers(content: string, filePath: string): Specifier[] {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.json' || ext === '.jsonc' || ext === '.cjson') return extractJson(content)
  const found: Specifier[] = []
  if (ext === '.wxml' || ext === '.vue' || ext === '.wpy' || ext === '.html') pushUnique(found, extractAttributes(content))
  if (ext === '.wxss' || ext === '.css' || ext === '.less' || ext === '.scss' || ext === '.sass' || ext === '.vue' || ext === '.wpy') {
    pushUnique(found, extractImports(content))
  }
  if (ext === '.js' || ext === '.ts' || ext === '.jsx' || ext === '.tsx' || ext === '.mjs' || ext === '.cjs' || ext === '.wxs' || ext === '.vue' || ext === '.wpy' || ext === '.coffee') {
    pushUnique(found, extractScripts(content))
  }
  return found
}

function extractJson(content: string): Specifier[] {
  let data: unknown
  try {
    data = JSON5.parse(content)
  } catch {
    return []
  }
  const found: Specifier[] = []
  const cursor = { index: 0 }
  walkJson(data, undefined, undefined, content, cursor, found)
  return found
}

function walkJson(
  value: unknown,
  key: string | undefined,
  parent: Record<string, unknown> | undefined,
  content: string,
  cursor: { index: number },
  found: Specifier[]
): void {
  if (key === 'usingComponents' && isRecord(value)) {
    for (const spec of Object.values(value)) {
      if (typeof spec === 'string') emit(content, spec, false, cursor, found)
    }
    return
  }

  if (key === 'pages' && Array.isArray(value)) {
    const root = parent && typeof parent.root === 'string' ? parent.root : ''
    for (const item of value) {
      if (typeof item !== 'string' || !item.trim()) continue
      emit(content, joinRoot(root, item.trim()), true, cursor, found, item.trim())
    }
    return
  }

  if ((key === 'pagePath' || key === 'entryPagePath') && typeof value === 'string') {
    emit(content, value, true, cursor, found)
    return
  }

  if (Array.isArray(value)) {
    for (const item of value) walkJson(item, key, parent, content, cursor, found)
    return
  }

  if (isRecord(value)) {
    for (const [childKey, child] of Object.entries(value)) {
      walkJson(child, childKey, value, content, cursor, found)
    }
  }
}

function emit(
  content: string,
  spec: string,
  fromRoot: boolean,
  cursor: { index: number },
  found: Specifier[],
  locateText?: string
): void {
  const text = locateText ?? spec
  if (!text || text.length > 260) return
  const located = locateQuoted(content, text, cursor.index)
  if (!located) return
  cursor.index = located.next
  if (!fromRoot && !looksLikePath(spec)) return
  found.push({ spec, offset: located.start, length: text.length, fromRoot })
}

function locateQuoted(content: string, value: string, from: number): { start: number; next: number } | undefined {
  const doubleQuoted = content.indexOf(`"${value}"`, from)
  const singleQuoted = content.indexOf(`'${value}'`, from)
  const indexes = [doubleQuoted, singleQuoted].filter(index => index >= 0)
  if (!indexes.length) return undefined
  const quoteAt = Math.min(...indexes)
  const start = quoteAt + 1
  return { start, next: start + value.length + 1 }
}

function joinRoot(root: string, page: string): string {
  const trimmedRoot = root.trim().replace(/^\/+|\/+$/g, '')
  const trimmedPage = page.trim().replace(/^\/+/, '')
  return trimmedRoot ? `${trimmedRoot}/${trimmedPage}` : trimmedPage
}

function looksLikePath(spec: string): boolean {
  if (!spec || /\s/.test(spec) || /^[\w+-]+:\/\//.test(spec)) return false
  return spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('@') || spec.includes('/')
}

function extractAttributes(content: string): Specifier[] {
  const found: Specifier[] = []
  const regexp = /\b(?:src|href)\s*=\s*(['"])([^'"]+)\1/g
  let match: RegExpExecArray | null
  while ((match = regexp.exec(content))) {
    const spec = match[2]
    if (!looksLikePath(spec)) continue
    const local = match[0].lastIndexOf(spec)
    found.push({ spec, offset: match.index + local, length: spec.length, fromRoot: false })
  }
  return found
}

function extractImports(content: string): Specifier[] {
  const found: Specifier[] = []
  const regexp = /@import\s+(?:url\(\s*)?(['"])([^'"]+)\1/g
  let match: RegExpExecArray | null
  while ((match = regexp.exec(content))) {
    const spec = match[2]
    if (!looksLikePath(spec)) continue
    const local = match[0].lastIndexOf(spec)
    found.push({ spec, offset: match.index + local, length: spec.length, fromRoot: false })
  }
  return found
}

function extractScripts(content: string): Specifier[] {
  const found: Specifier[] = []
  const regexp = /(?:^|[^\w$])(?:import|export)\s+(?:[^'"\n]*?\sfrom\s+)?['"]([^'"]+)['"]|(?:^|[^\w$])require\(\s*['"]([^'"]+)['"]\s*\)|(?:^|[^\w$])import\(\s*['"]([^'"]+)['"]\s*\)/g
  let match: RegExpExecArray | null
  while ((match = regexp.exec(content))) {
    const spec = match[1] || match[2] || match[3]
    if (!spec || !looksLikePath(spec)) continue
    const local = match[0].lastIndexOf(spec)
    found.push({ spec, offset: match.index + local, length: spec.length, fromRoot: false })
  }
  return found
}

function pushUnique(target: Specifier[], extra: Specifier[]): void {
  const seen = new Set(target.map(item => `${item.offset}:${item.spec}`))
  for (const item of extra) {
    const key = `${item.offset}:${item.spec}`
    if (seen.has(key)) continue
    seen.add(key)
    target.push(item)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
