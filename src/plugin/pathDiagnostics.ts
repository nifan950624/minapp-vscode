/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as path from 'path'
import { FsLike } from '../commands/reference/fsLike'
import { filesForSpecifier } from '../commands/reference/resolveSpecifier'

export interface PathIssue {
  start: number
  end: number
  message: string
  code: 'empty-path' | 'invalid-path' | 'wrong-file-type' | 'redundant-app-style'
  statementStart: number
  statementEnd: number
}

const MARKUP: { [tag: string]: string[] } = {
  import: ['.wxml'],
  include: ['.wxml'],
  wxs: ['.wxs', '.js', '.ts'],
}

const STYLE_EXTS = ['.wxss', '.css', '.less', '.scss', '.sass', '.styl']
const APP_STYLES = ['app.wxss', 'app.css', 'app.less', 'app.scss']

export function collectPathIssues(file: string, content: string, roots: string[], fsLike: FsLike): PathIssue[] {
  const ext = path.extname(file).toLowerCase()
  if (ext === '.wxml') return markupIssues(file, content, roots, fsLike)
  if (shouldCheckStyle(file, ext, fsLike)) return styleIssues(file, content, roots, fsLike)
  return []
}

function markupIssues(file: string, content: string, roots: string[], fsLike: FsLike): PathIssue[] {
  const issues: PathIssue[] = []
  for (const tag of scanTags(content)) {
    const allowed = MARKUP[tag.name]
    if (!allowed) continue
    const src = tag.attrs.find(attr => attr.name === 'src')
    if (!src) continue
    const label = tag.name === 'wxs' ? 'wxs' : 'wxml'
    issues.push(...checkPath(file, content, src.value, src.valueStart, src.valueEnd, roots, fsLike, allowed, label, '.wxml'))
  }
  return issues
}

function styleIssues(file: string, content: string, roots: string[], fsLike: FsLike): PathIssue[] {
  const issues: PathIssue[] = []
  const regexp = /@import\s+(?:url\(\s*)?(['"])([^'"]*)\1/g
  const ext = path.extname(file).toLowerCase()
  let match: RegExpExecArray | null
  while ((match = regexp.exec(content))) {
    const spec = match[2]
    const local = match[0].lastIndexOf(spec)
    const start = match.index + local
    if (spec && !spec.startsWith('.') && !spec.startsWith('/') && ext !== '.wxss') continue
    issues.push(...checkPath(file, content, spec, start, start + spec.length, roots, fsLike, STYLE_EXTS, 'wxss', ext))
  }
  return issues
}

function checkPath(
  file: string,
  content: string,
  spec: string,
  start: number,
  end: number,
  roots: string[],
  fsLike: FsLike,
  allowed: string[],
  label: string,
  ext: string
): PathIssue[] {
  const statement = lineSpan(content, start)
  if (!spec.trim()) {
    return [issue(start, end, '路径不能为空', 'empty-path', statement)]
  }
  if (spec.includes('{{') || /^[\w+-]+:\/\//.test(spec) || /\s/.test(spec)) return []
  if (!spec.startsWith('.') && !spec.startsWith('/') && !spec.startsWith('@') && !spec.includes('/') && ext !== '.wxss' && ext !== '.wxml') {
    return []
  }
  const resolved = filesForSpecifier(spec, file, roots, fsLike, false)
  if (!resolved.length) return [issue(start, end, '路径无效', 'invalid-path', statement)]
  const matched = resolved.filter(item => allowed.includes(path.extname(item).toLowerCase()))
  if (!matched.length) return [issue(start, end, `仅能导入${label}文件`, 'wrong-file-type', statement)]
  const app = matched.find(item => isAppStyle(item, roots))
  if (app) return [issue(start, end, `${path.basename(app)} 是全局样式，无需导入`, 'redundant-app-style', statement)]
  return []
}

function shouldCheckStyle(file: string, ext: string, fsLike: FsLike): boolean {
  if (ext === '.wxss') return true
  if (!STYLE_EXTS.includes(ext)) return false
  const dir = path.dirname(file)
  const stem = path.basename(file, ext)
  return ['.wxml', '.vue', '.wpy'].some(markup => fsLike.isFile(path.join(dir, stem + markup)))
}

function isAppStyle(file: string, roots: string[]): boolean {
  if (!APP_STYLES.includes(path.basename(file).toLowerCase())) return false
  const dir = path.normalize(path.dirname(file))
  return roots.some(root => path.normalize(root) === dir)
}

function issue(
  start: number,
  end: number,
  message: string,
  code: PathIssue['code'],
  statement: { start: number; end: number }
): PathIssue {
  return { start, end, message, code, statementStart: statement.start, statementEnd: statement.end }
}

interface Attr {
  name: string
  value: string
  valueStart: number
  valueEnd: number
}

function scanTags(content: string): { name: string; attrs: Attr[] }[] {
  const tags: { name: string; attrs: Attr[] }[] = []
  let index = 0
  while (index < content.length) {
    if (content.startsWith('<!--', index)) {
      const end = content.indexOf('-->', index + 4)
      index = end < 0 ? content.length : end + 3
      continue
    }
    if (content[index] !== '<') {
      index++
      continue
    }
    const name = /^<([A-Za-z_][\w:.-]*)/.exec(content.slice(index))
    if (!name || content[index + 1] === '/') {
      index++
      continue
    }
    const tagName = name[1]
    let cursor = index + 1 + tagName.length
    const attrs: Attr[] = []
    while (cursor < content.length && !content.startsWith('/>', cursor) && content[cursor] !== '>') {
      while (content[cursor] === ' ' || content[cursor] === '\t' || content[cursor] === '\n' || content[cursor] === '\r') cursor++
      if (cursor >= content.length || content.startsWith('/>', cursor) || content[cursor] === '>') break
      const attr = /^([^\s=\/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/.exec(content.slice(cursor))
      if (!attr) break
      const raw = attr[0]
      const value = attr[2] ?? attr[3] ?? attr[4] ?? ''
      const quoted = attr[2] !== undefined || attr[3] !== undefined
      let valueStart = cursor
      let valueEnd = cursor
      const eq = raw.indexOf('=')
      if (eq >= 0) {
        const local = raw.slice(eq + 1)
        const pad = local.length - local.trimStart().length
        const tokenStart = cursor + eq + 1 + pad
        valueStart = quoted ? tokenStart + 1 : tokenStart
        valueEnd = valueStart + value.length
      }
      attrs.push({ name: attr[1], value, valueStart, valueEnd })
      cursor += raw.length
    }
    tags.push({ name: tagName, attrs })
    index = Math.max(cursor + 1, index + 1)
  }
  return tags
}

function lineSpan(content: string, offset: number): { start: number; end: number } {
  const start = content.lastIndexOf('\n', Math.max(0, offset - 1)) + 1
  let end = content.indexOf('\n', offset)
  if (end < 0) end = content.length
  else end += 1
  return { start, end }
}
