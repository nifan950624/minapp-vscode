/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as fs from 'fs'
import * as path from 'path'
import { searchWithBundledRipgrep } from './bundledSearch'
import { isExcluded } from './excludePaths'
import { extractSpecifiers } from './extractSpecifiers'
import { createNodeFs, FsLike, MAX_FILE_SIZE } from './fsLike'
import { isInsideOrSame, specifierRefersTo } from './resolveSpecifier'

const SOURCE_EXT = new Set([
  '.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs', '.wxs', '.coffee',
  '.json', '.jsonc', '.cjson',
  '.wxml', '.vue', '.wpy', '.html',
  '.wxss', '.css', '.less', '.scss', '.sass',
])

const IGNORE_DIRS = new Set(['node_modules', 'miniprogram_npm', 'dist', '.git', 'coverage'])
const CONFIG_NAMES = new Set(['app.json', 'module.config.json'])
const READ_CONCURRENCY = 16
const MAX_CACHE_FILES = 8000
const MAX_CACHE_CHARS = 32 * 1024 * 1024

const sourceCache = new Map<string, { stamp: string; text: string }>()
let cachedChars = 0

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
  rgPath: string,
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
  const candidates = await collectCandidates(rgPath, workspaceRoots, target, targetIsDir, needles, excludePatterns, isCancelled)
  const hits: ReferenceHit[] = []
  const seen = new Set<string>()

  let cursor = 0
  const workers = Array.from({ length: Math.min(READ_CONCURRENCY, candidates.length) }, async () => {
    while (cursor < candidates.length && !isCancelled?.()) {
      const file = candidates[cursor++]
      const content = await readSource(file)
      if (!content || isCancelled?.()) continue

      for (const spec of extractSpecifiers(content, file)) {
        if (!specifierRefersTo(spec.spec, file, target, targetIsDir, roots, fsLike, spec.fromRoot)) continue
        const key = `${file}:${spec.offset}`
        if (seen.has(key)) continue
        seen.add(key)
        const start = positionAt(content, spec.offset)
        const end = positionAt(content, spec.offset + spec.length)
        hits.push({
          file,
          spec: spec.spec,
          preview: lineAt(content, spec.offset),
          line: start.line,
          character: start.character,
          endLine: end.line,
          endCharacter: end.character,
        })
      }
    }
  })
  await Promise.all(workers)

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
    if (!isDir && name === 'index') needles.add(parent)
  }
  if (isDir || name !== 'index') needles.add(`/${name}`)
  return [...needles]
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

async function collectCandidates(
  rgPath: string,
  workspaceRoots: string[],
  target: string,
  targetIsDir: boolean,
  needles: string[],
  excludePatterns: string[],
  isCancelled?: () => boolean
): Promise<string[]> {
  const localDir = path.dirname(target)
  const scanRoots = [...new Set(workspaceRoots.map(root => path.normalize(root)))]
  const containingRoots = scanRoots.filter(root => isInsideOrSame(localDir, root))
  const scanLocalDir = !targetIsDir && (!containingRoots.length || containingRoots.some(root => isVisibleFrom(root, localDir)))
  const sourcePattern = `*.{${[...SOURCE_EXT].map(ext => ext.slice(1)).join(',')}}`
  const configPattern = `{${[...CONFIG_NAMES].join(',')}}`
  const excludes = [...IGNORE_DIRS].map(dir => `!**/${dir}/**`)
  const builtInExcludes = excludes.flatMap(glob => ['--glob', glob])
  // Only push patterns whose ripgrep meaning matches the extension's filter.
  for (const raw of excludePatterns) {
    const pattern = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
    if (/^\*\*\/[\w.-]+\/\*\*$/.test(pattern)) excludes.push(`!${pattern}`)
    if (scanRoots.length === 1 && /^[\w.-]+(?:\/[\w.-]+)*$/.test(pattern) &&
        !pattern.split('/').some(part => part === '.' || part === '..')) {
      const glob = pattern.includes('/') ? `/${pattern}` : `**/${pattern}`
      excludes.push(`!${glob}`, `!${glob}/**`)
    }
  }
  const excludeArgs = excludes.flatMap(glob => ['--glob', glob])
  // On macOS, fewer workers reduce contention when scanning many small source files.
  const workerArgs = process.platform === 'darwin' ? ['--threads', '4'] : []
  const contentArgs = ['--files-with-matches', '--fixed-strings', '--max-filesize', String(MAX_FILE_SIZE),
    '--iglob', sourcePattern, ...workerArgs, ...excludeArgs, ...needles.flatMap(needle => ['-e', needle])]
  const configArgs = ['--files', '--glob', configPattern, ...excludeArgs]
  const listSources = ['--files', '--iglob', sourcePattern]
  const jobs: Promise<string[]>[] = []
  for (const root of scanRoots) {
    if (!needles.length || (scanLocalDir && root === localDir)) {
      jobs.push(run(root, [...listSources, ...excludeArgs]))
    } else {
      jobs.push(run(root, contentArgs), run(root, configArgs))
    }
  }
  // A relative "../index" may not contain the parent directory's name.
  if (scanLocalDir && !scanRoots.includes(localDir)) jobs.push(run(localDir, [...listSources, ...builtInExcludes]))
  const results = await Promise.all(jobs)
  return [...new Set(results.flat())].filter(file =>
    file !== target &&
    !(targetIsDir && isInsideOrSame(file, target)) &&
    !isExcluded(file, workspaceRoots, excludePatterns)
  )

  async function run(root: string, args: string[]): Promise<string[]> {
    const files = await searchWithBundledRipgrep(rgPath, root, args, isCancelled)
    return files.filter(file => isVisibleFrom(root, file))
  }
}

function isVisibleFrom(root: string, file: string): boolean {
  return !path.relative(root, file).split(path.sep).some(name => name.startsWith('.') || IGNORE_DIRS.has(name))
}

async function readSource(file: string): Promise<string | undefined> {
  try {
    const stat = await fs.promises.stat(file)
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_FILE_SIZE) return undefined
    const stamp = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`
    const cached = sourceCache.get(file)
    if (cached?.stamp === stamp) return cached.text

    const text = await fs.promises.readFile(file, 'utf8')
    if (text.includes('\0')) return undefined
    dropCachedSource(file)
    sourceCache.set(file, { stamp, text })
    cachedChars += text.length
    while (sourceCache.size > MAX_CACHE_FILES || cachedChars > MAX_CACHE_CHARS) {
      const oldest = sourceCache.keys().next()
      if (oldest.done) break
      dropCachedSource(oldest.value)
    }
    return text
  } catch {
    return undefined
  }
}

function dropCachedSource(file: string): void {
  const cached = sourceCache.get(file)
  if (!cached) return
  cachedChars -= cached.text.length
  sourceCache.delete(file)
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
