/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as path from 'path'
import { isInside, isInsideOrSame } from './resolveSpecifier'

export function enabledExcludePatterns(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value as { [key: string]: unknown })
    .filter((entry): entry is [string, true] => entry[1] === true && entry[0].trim().length > 0)
    .map(([pattern]) => pattern)
}

export function isExcluded(filePath: string, workspaceRoots: string[], patterns: string[]): boolean {
  if (!patterns.length) return false
  const normalized = path.normalize(filePath)
  for (const raw of patterns) {
    const pattern = normalizePattern(raw)
    if (!pattern) continue
    if (path.isAbsolute(raw.trim())) {
      const abs = path.normalize(raw.trim())
      if (normalized === abs || isInside(normalized, abs)) return true
      continue
    }
    const root = workspaceRoots.map(item => path.normalize(item)).find(item => isInsideOrSame(normalized, item))
    const rel = root ? toPosix(path.relative(root, normalized)) : toPosix(normalized)
    if (!rel || rel.startsWith('..')) continue
    if (matchesPath(rel, pattern)) return true
  }
  return false
}

export function rgExcludeGlobs(patterns: string[]): string[] {
  const globs: string[] = []
  for (const raw of patterns) {
    const pattern = normalizePattern(raw)
    if (!pattern || path.isAbsolute(raw.trim())) continue
    globs.push(pattern)
    if (!pattern.includes('*')) globs.push(`${pattern}/**`)
  }
  return globs
}

function matchesPath(rel: string, pattern: string): boolean {
  if (globMatch(rel, pattern)) return true
  const parts = rel.split('/')
  if (!pattern.includes('/')) {
    if (parts.some(segment => globMatch(segment, pattern))) return true
  }
  for (let i = 1; i < parts.length; i++) {
    if (globMatch(parts.slice(0, i).join('/'), pattern)) return true
  }
  return false
}

function globMatch(pathValue: string, pattern: string): boolean {
  const pathParts = pathValue.split('/').filter(part => part && part !== '.')
  const patternParts = pattern.split('/').filter(part => part && part !== '.')
  return matchParts(pathParts, patternParts, 0, 0, new Map())
}

function matchParts(
  pathParts: string[],
  patternParts: string[],
  pathIndex: number,
  patternIndex: number,
  memo: Map<string, boolean>
): boolean {
  const key = `${pathIndex}:${patternIndex}`
  const cached = memo.get(key)
  if (cached !== undefined) return cached
  let matched = false
  if (patternIndex === patternParts.length) {
    matched = pathIndex === pathParts.length
  } else if (patternParts[patternIndex] === '**') {
    for (let index = pathIndex; index <= pathParts.length; index++) {
      if (matchParts(pathParts, patternParts, index, patternIndex + 1, memo)) {
        matched = true
        break
      }
    }
  } else if (pathIndex < pathParts.length && segmentMatch(pathParts[pathIndex], patternParts[patternIndex])) {
    matched = matchParts(pathParts, patternParts, pathIndex + 1, patternIndex + 1, memo)
  }
  memo.set(key, matched)
  return matched
}

function segmentMatch(segment: string, pattern: string): boolean {
  let source = ''
  for (const ch of pattern) {
    if (ch === '*') source += '[^/]*'
    else if (ch === '?') source += '[^/]'
    else source += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${source}$`).test(segment)
}

function normalizePattern(pattern: string): string {
  const normalized = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
  if (!normalized || normalized === '*' || normalized === '**') return ''
  return normalized
}

function toPosix(value: string): string {
  return value.split(path.sep).join('/')
}
