/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { spawn } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import { isExcluded, rgExcludeGlobs } from './excludePaths'
import { extractSpecifiers } from './extractSpecifiers'
import { createNodeFs, FsLike } from './fsLike'
import { isInsideOrSame, specifierRefersTo } from './resolveSpecifier'
import { resolveRgPath } from './rgPath'

const SOURCE_EXT = new Set([
  '.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs', '.wxs', '.coffee',
  '.json', '.jsonc', '.cjson',
  '.wxml', '.vue', '.wpy', '.html',
  '.wxss', '.css', '.less', '.scss', '.sass',
])

const IGNORE_DIRS = new Set(['node_modules', 'miniprogram_npm', 'dist', '.git', 'coverage'])

export interface ReferenceHit {
  file: string
  spec: string
  preview: string
  line: number
  character: number
  endLine: number
  endCharacter: number
}

export async function searchReferences(
  targetPath: string,
  targetIsDir: boolean,
  workspaceRoots: string[],
  isCancelled?: () => boolean,
  excludePatterns: string[] = []
): Promise<ReferenceHit[]> {
  const fsLike = createNodeFs()
  const target = path.normalize(targetPath)
  const roots = discoverRoots(target, targetIsDir, workspaceRoots, fsLike)
  const needles = searchNeedles(target, targetIsDir)
  const candidates = await collectCandidates(workspaceRoots, needles, excludePatterns, targetIsDir ? undefined : path.dirname(target))
  const hits: ReferenceHit[] = []
  const seen = new Set<string>()

  for (const file of candidates) {
    if (isCancelled?.()) break
    const normalized = path.normalize(file)
    if (!targetIsDir && normalized === target) continue
    if (targetIsDir && isInsideOrSame(normalized, target)) continue
    if (isExcluded(normalized, workspaceRoots, excludePatterns)) continue
    const content = fsLike.readFile(normalized)
    if (!content || content.includes('\0')) continue

    for (const spec of extractSpecifiers(content, normalized)) {
      if (!specifierRefersTo(spec.spec, normalized, target, targetIsDir, roots, fsLike, spec.fromRoot)) continue
      const key = `${normalized}:${spec.offset}`
      if (seen.has(key)) continue
      seen.add(key)
      const start = positionAt(content, spec.offset)
      const end = positionAt(content, spec.offset + spec.length)
      hits.push({
        file: normalized,
        spec: spec.spec,
        preview: lineAt(content, spec.offset),
        line: start.line,
        character: start.character,
        endLine: end.line,
        endCharacter: end.character,
      })
    }
  }

  hits.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.character - b.character)
  return hits.slice(0, 2000)
}

export function searchNeedles(targetPath: string, isDir: boolean): string[] {
  const normalized = path.normalize(targetPath)
  const parent = path.basename(path.dirname(normalized))
  const base = path.basename(normalized)
  const name = isDir ? base : path.basename(base, path.extname(base))
  const needles = new Set<string>()
  if (parent && parent !== '.' && parent !== path.sep) {
    needles.add(`${parent}/${name}`)
    if (!isDir && base !== name) needles.add(`${parent}/${base}`)
  }
  if (isDir || name !== 'index') needles.add(`/${name}`)
  return [...needles].filter(item => item.length >= 4)
}

function discoverRoots(target: string, targetIsDir: boolean, workspaceRoots: string[], fsLike: FsLike): string[] {
  const roots = new Set(workspaceRoots.map(root => path.normalize(root)))
  const limits = [...roots]
  let dir = targetIsDir ? target : path.dirname(target)
  for (let i = 0; i < 30; i++) {
    if (!limits.some(root => dir === root || dir.startsWith(root + path.sep))) break
    if (fsLike.isFile(path.join(dir, 'app.json')) || fsLike.isFile(path.join(dir, 'project.config.json'))) roots.add(dir)
    if (fsLike.isDirectory(path.join(dir, 'modules')) && fsLike.isDirectory(path.join(dir, 'programs'))) roots.add(dir)
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return [...roots]
}

async function collectCandidates(workspaceRoots: string[], needles: string[], excludePatterns: string[], localDir?: string): Promise<string[]> {
  const files = new Set<string>()
  for (const root of workspaceRoots) {
    const matched = needles.length ? await rgContent(root, needles, excludePatterns) : []
    const configs = await rgNames(root, excludePatterns)
    if (matched) matched.forEach(file => files.add(path.normalize(file)))
    else (await walkSource(root, workspaceRoots, excludePatterns)).forEach(file => files.add(file))
    if (configs) configs.forEach(file => files.add(path.normalize(file)))
  }
  if (localDir) (await walkSource(localDir, workspaceRoots, excludePatterns)).forEach(file => files.add(file))
  return [...files].filter(file => !isExcluded(file, workspaceRoots, excludePatterns))
}

function rgContent(cwd: string, needles: string[], excludePatterns: string[]): Promise<string[] | undefined> {
  const args = ['-l', '-F', '--no-messages', ...ignoreGlobs(excludePatterns), ...sourceGlobs()]
  for (const needle of needles) args.push('-e', needle)
  return runRg(cwd, args)
}

function rgNames(cwd: string, excludePatterns: string[]): Promise<string[] | undefined> {
  return runRg(cwd, ['--files', '--hidden', '--iglob', '**/app.json', '--iglob', '**/module.config.json', ...ignoreGlobs(excludePatterns)])
}

function ignoreGlobs(excludePatterns: string[]): string[] {
  const args = ['--glob', '!**/node_modules/**', '--glob', '!**/miniprogram_npm/**', '--glob', '!**/dist/**', '--glob', '!**/.git/**']
  for (const glob of rgExcludeGlobs(excludePatterns)) args.push('--glob', `!${glob}`)
  return args
}

function sourceGlobs(): string[] {
  const globs: string[] = []
  for (const ext of SOURCE_EXT) globs.push('--glob', `*${ext}`)
  return globs
}

function runRg(cwd: string, args: string[]): Promise<string[] | undefined> {
  return new Promise(resolve => {
    let out = ''
    let settled = false
    const child = spawn(resolveRgPath(), args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
    const finish = (value: string[] | undefined) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    child.stdout.on('data', chunk => {
      out += String(chunk)
    })
    child.on('error', () => finish(undefined))
    child.on('close', code => {
      if (code !== 0 && code !== 1) {
        finish(undefined)
        return
      }
      finish(out.split('\n').map(line => line.trim()).filter(Boolean).map(file => path.resolve(cwd, file)))
    })
  })
}

async function walkSource(dir: string, workspaceRoots: string[], excludePatterns: string[], acc: string[] = [], depth = 0): Promise<string[]> {
  if (depth > 12 || acc.length > 4000) return acc
  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true })
  } catch {
    return acc
  }
  for (const entry of entries) {
    if (acc.length > 4000) break
    if (entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (isExcluded(full, workspaceRoots, excludePatterns)) continue
    if (entry.isDirectory()) {
      if (IGNORE_DIRS.has(entry.name)) continue
      await walkSource(full, workspaceRoots, excludePatterns, acc, depth + 1)
    } else if (SOURCE_EXT.has(path.extname(entry.name).toLowerCase())) {
      acc.push(path.normalize(full))
    }
  }
  return acc
}

function positionAt(content: string, offset: number): { line: number; character: number } {
  let line = 0
  let character = 0
  const end = Math.min(offset, content.length)
  for (let i = 0; i < end; i++) {
    if (content[i] === '\n') {
      line += 1
      character = 0
    } else if (content[i] !== '\r') {
      character += 1
    }
  }
  return { line, character }
}

function lineAt(content: string, offset: number): string {
  const start = content.lastIndexOf('\n', Math.max(0, offset - 1)) + 1
  const end = content.indexOf('\n', offset)
  const line = content.slice(start, end === -1 ? content.length : end)
  return line.trim().slice(0, 160)
}
