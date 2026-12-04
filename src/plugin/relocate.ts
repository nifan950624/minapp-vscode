/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as path from 'path'
import { extractSpecifiers } from '../commands/reference/extractSpecifiers'
import { FsLike } from '../commands/reference/fsLike'
import { filesForSpecifier, isInsideOrSame } from '../commands/reference/resolveSpecifier'
import { GroupMove } from './groupFiles'

type PathKind = 'file' | 'stem' | 'dir'

export function rewriteText(
  content: string,
  filePath: string,
  newFilePath: string,
  roots: string[],
  fsLike: FsLike,
  moves: GroupMove[]
): string {
  if (!moves.length) return content
  const specs = extractSpecifiers(content, filePath)
  const edits: { start: number; end: number; text: string }[] = []
  for (const item of specs) {
    const raw = content.slice(item.offset, item.offset + item.length)
    const next = relocatedSpecifier(raw, item.spec, item.fromRoot, filePath, newFilePath, roots, fsLike, moves)
    if (next && next !== raw) edits.push({ start: item.offset, end: item.offset + item.length, text: next })
  }
  edits.sort((a, b) => b.start - a.start)
  let text = content
  for (const edit of edits) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end)
  return text
}

export function relocatedSpecifier(
  raw: string,
  spec: string,
  fromRoot: boolean,
  filePath: string,
  newFilePath: string,
  roots: string[],
  fsLike: FsLike,
  moves: GroupMove[]
): string | undefined {
  const lookup = fromRoot ? spec : raw
  if (!lookup || lookup.includes('{{') || /^[\w+-]+:\/\//.test(lookup)) return undefined
  const resolved = filesForSpecifier(lookup, filePath, roots, fsLike, fromRoot)
  const hit = matchingMove(resolved, moves, lookup)
  if (!hit) return undefined
  const kind = detectKind(lookup, hit.from, path.dirname(filePath), roots)
  const target = targetAbs(hit.to, kind)
  const root = owningRoot(hit.from, roots) || owningRoot(hit.to, roots)
  let next = ''
  if (fromRoot) {
    if (!root) return undefined
    next = toPosix(path.relative(root, target))
    if (spec !== raw && spec.endsWith(raw)) {
      const prefix = spec.slice(0, spec.length - raw.length)
      if (!next.startsWith(prefix)) return undefined
      next = next.slice(prefix.length)
    }
  } else {
    next = formatLike(raw, path.dirname(newFilePath), target, root)
  }
  if (!next || next === raw) return undefined
  return next
}

function matchingMove(resolved: string[], moves: GroupMove[], raw: string): GroupMove | undefined {
  const normalized = new Set(resolved.map(file => path.normalize(file)))
  const hits = moves.filter(move => normalized.has(path.normalize(move.from)))
  if (!hits.length) return undefined
  const ext = path.extname(raw).toLowerCase()
  if (ext) {
    const exact = hits.find(move => path.extname(move.from).toLowerCase() === ext)
    if (exact) return exact
  }
  return hits[0]
}

function detectKind(raw: string, oldFile: string, fromDir: string, roots: string[]): PathKind {
  const candidates = new Set(resolveRaw(raw, fromDir, roots))
  const file = path.normalize(oldFile)
  const stem = stripExt(file)
  const dir = path.dirname(stem)
  if (candidates.has(file)) return 'file'
  if (candidates.has(stem)) return 'stem'
  if (path.basename(stem) === 'index' && candidates.has(dir)) return 'dir'
  return path.extname(raw) ? 'file' : 'stem'
}

function resolveRaw(raw: string, fromDir: string, roots: string[]): string[] {
  const posix = raw.replace(/\\/g, '/')
  if (posix.startsWith('.')) return [path.normalize(path.resolve(fromDir, raw))]
  if (posix.startsWith('/')) return roots.map(root => path.normalize(path.join(root, posix.slice(1))))
  return [path.normalize(path.resolve(fromDir, raw)), ...roots.map(root => path.normalize(path.join(root, raw)))]
}

function targetAbs(file: string, kind: PathKind): string {
  const stem = stripExt(file)
  if (kind === 'file') return path.normalize(file)
  if (kind === 'dir') return path.dirname(stem)
  return stem
}

function formatLike(raw: string, fromDir: string, target: string, root: string | undefined): string {
  const posix = raw.replace(/\\/g, '/')
  if (posix.startsWith('/')) {
    if (!root) return posix
    return '/' + toPosix(path.relative(root, target))
  }
  if (posix.startsWith('.')) return relativeSpec(fromDir, target)
  if (root && isInsideOrSame(target, root)) return toPosix(path.relative(root, target))
  return relativeSpec(fromDir, target)
}

function relativeSpec(fromDir: string, target: string): string {
  let rel = toPosix(path.relative(fromDir, target))
  if (!rel || rel === '') return '.'
  if (!rel.startsWith('.')) rel = './' + rel
  return rel
}

function owningRoot(file: string, roots: string[]): string | undefined {
  const normalized = path.normalize(file)
  const matches = roots
    .map(root => path.normalize(root))
    .filter(root => normalized === root || isInsideOrSame(normalized, root))
  matches.sort((a, b) => b.length - a.length)
  return matches[0]
}

function stripExt(file: string): string {
  return path.normalize(file.slice(0, file.length - path.extname(file).length))
}

function toPosix(value: string): string {
  return value.split(path.sep).join('/')
}
