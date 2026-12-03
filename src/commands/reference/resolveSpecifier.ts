/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as path from 'path'
import { FsLike } from './fsLike'

const COMPONENT_EXTS = [
  '.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs', '.wxs',
  '.wxml', '.vue', '.wpy', '.json',
  '.wxss', '.css', '.less', '.scss', '.sass',
]

const INDEX_FILES = ['index.js', 'index.ts', 'index.wxml', 'index.json', 'index.wxss', 'index.less', 'index.vue', 'index.wxs']

export function filesForSpecifier(
  spec: string,
  fromFile: string,
  roots: string[],
  fsLike: FsLike,
  fromRoot: boolean
): string[] {
  const cleaned = normalizeSpec(spec)
  if (!cleaned) return []

  const found = new Set<string>()
  if (fromRoot) {
    for (const root of roots) absorb(path.join(root, stripLeadingSlash(cleaned)), found, fsLike)
    return [...found]
  }

  if (cleaned.startsWith('.')) {
    absorb(path.resolve(path.dirname(fromFile), cleaned), found, fsLike)
  } else if (cleaned.startsWith('/')) {
    for (const root of roots) absorb(path.join(root, cleaned.slice(1)), found, fsLike)
  } else {
    absorb(path.resolve(path.dirname(fromFile), cleaned), found, fsLike)
    for (const root of roots) absorb(path.join(root, cleaned), found, fsLike)
    absorbNodeModules(cleaned, fromFile, found, fsLike)
  }
  return [...found]
}

export function specifierRefersTo(
  spec: string,
  fromFile: string,
  targetPath: string,
  targetIsDir: boolean,
  roots: string[],
  fsLike: FsLike,
  fromRoot: boolean
): boolean {
  const target = path.normalize(targetPath)
  const files = filesForSpecifier(spec, fromFile, roots, fsLike, fromRoot)
  if (targetIsDir) {
    if (files.some(file => isInside(file, target))) return true
    return !fromRoot && packagePointsInside(spec, target, fsLike)
  }
  if (files.some(file => path.normalize(file) === target)) return true
  return !fromRoot && packageTailMatches(spec, target, fsLike)
}

export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(path.normalize(parent), path.normalize(child))
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

export function isInsideOrSame(child: string, parent: string): boolean {
  const rel = path.relative(path.normalize(parent), path.normalize(child))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function normalizeSpec(spec: string): string {
  const cleaned = spec.trim().replace(/^~/, '')
  if (!cleaned || cleaned.length > 260 || /\s/.test(cleaned) || cleaned.includes('${') || cleaned.includes('*')) return ''
  if (/^[\w+-]+:\/\//.test(cleaned)) return ''
  return cleaned
}

function stripLeadingSlash(spec: string): string {
  return spec.replace(/^\/+/, '')
}

function absorb(absPath: string, found: Set<string>, fsLike: FsLike): void {
  const normalized = path.normalize(absPath)
  if (fsLike.isFile(normalized)) {
    addFileAndSiblings(normalized, found, fsLike)
    return
  }
  for (const ext of COMPONENT_EXTS) {
    const withExt = normalized + ext
    if (fsLike.isFile(withExt)) addFileAndSiblings(withExt, found, fsLike)
  }
  if (fsLike.isDirectory(normalized)) {
    for (const name of INDEX_FILES) {
      const indexPath = path.join(normalized, name)
      if (fsLike.isFile(indexPath)) addFileAndSiblings(indexPath, found, fsLike)
    }
  }
}

function addFileAndSiblings(file: string, found: Set<string>, fsLike: FsLike): void {
  const normalized = path.normalize(file)
  found.add(normalized)
  const dir = path.dirname(normalized)
  const name = path.basename(normalized, path.extname(normalized))
  for (const ext of COMPONENT_EXTS) {
    const sibling = path.join(dir, name + ext)
    if (sibling !== normalized && fsLike.isFile(sibling)) found.add(path.normalize(sibling))
  }
}

function absorbNodeModules(spec: string, fromFile: string, found: Set<string>, fsLike: FsLike): void {
  let dir = path.dirname(fromFile)
  for (let i = 0; i < 20; i++) {
    for (const folder of ['node_modules', 'miniprogram_npm']) {
      absorb(path.join(dir, folder, spec), found, fsLike)
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
}

function packageTailMatches(spec: string, targetFile: string, fsLike: FsLike): boolean {
  const parsed = parsePackageSpec(spec)
  if (!parsed) return false
  const targetNoExt = targetFile.replace(/\.(js|ts|jsx|tsx|mjs|cjs|wxs|wxml|vue|wpy|json|wxss|css|less|scss|sass)$/, '')
  const suffix = parsed.rest.split('/').join(path.sep)
  if (!targetNoExt.endsWith(path.sep + suffix)) return false
  return Boolean(findPackageDir(path.dirname(targetFile), parsed.name, fsLike))
}

function packagePointsInside(spec: string, dir: string, fsLike: FsLike): boolean {
  const parsed = parsePackageSpec(spec)
  if (!parsed) return false
  const packageDir = findPackageDir(dir, parsed.name, fsLike)
  if (!packageDir) return false
  const candidates = [
    path.join(packageDir, parsed.rest),
    path.join(packageDir, 'src', parsed.rest),
    path.join(packageDir, 'src', 'components', parsed.rest),
    path.join(packageDir, 'miniprogram', parsed.rest),
    path.join(packageDir, 'dist', parsed.rest),
  ]
  return candidates.some(candidate => candidateInside(candidate, dir, fsLike))
}

function parsePackageSpec(spec: string): { name: string; rest: string } | undefined {
  const match = spec.trim().match(/^(@[^/]+\/[^/]+|[^@./][^/]*)\/(.+)$/)
  if (!match || match[0].startsWith('.') || match[0].startsWith('/')) return undefined
  const rest = match[2].replace(/\.(js|ts|jsx|tsx|mjs|cjs|wxs|wxml|vue|wpy|json|wxss|css|less|scss|sass)$/, '')
  if (!rest.includes('/')) return undefined
  return { name: match[1], rest }
}

function findPackageDir(start: string, packageName: string, fsLike: FsLike): string | undefined {
  let dir = path.normalize(start)
  for (let i = 0; i < 12; i++) {
    const packageFile = path.join(dir, 'package.json')
    if (fsLike.isFile(packageFile)) {
      const text = fsLike.readFile(packageFile)
      if (!text) return undefined
      try {
        const json = JSON.parse(text) as { name?: string }
        return json.name === packageName ? dir : undefined
      } catch {
        return undefined
      }
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

function candidateInside(candidate: string, dir: string, fsLike: FsLike): boolean {
  if (fsLike.isFile(candidate) && isInside(candidate, dir)) return true
  for (const ext of COMPONENT_EXTS) {
    const file = candidate + ext
    if (fsLike.isFile(file) && isInside(file, dir)) return true
  }
  if (!fsLike.isDirectory(candidate)) return false
  return INDEX_FILES.some(name => {
    const file = path.join(candidate, name)
    return fsLike.isFile(file) && isInside(file, dir)
  })
}
