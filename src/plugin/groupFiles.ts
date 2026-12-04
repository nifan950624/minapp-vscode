/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as path from 'path'
import { FsLike } from '../commands/reference/fsLike'
import { isInside } from '../commands/reference/resolveSpecifier'

const GROUP_EXTS = [
  '.wxml', '.vue', '.wpy',
  '.js', '.ts', '.coffee',
  '.json',
  '.wxss', '.css', '.less', '.scss', '.sass', '.styl',
]

const SCRIPT_EXTS = ['.ts', '.js', '.coffee']
const STYLE_EXTS = ['.wxss', '.less', '.scss', '.sass', '.css', '.styl']

export interface GroupMove {
  from: string
  to: string
}

export function sameStemFiles(file: string, fsLike: FsLike): string[] {
  const dir = path.dirname(file)
  const stem = path.basename(file, path.extname(file))
  const found: string[] = []
  for (const ext of GROUP_EXTS) {
    const candidate = path.join(dir, stem + ext)
    if (fsLike.isFile(candidate)) found.push(path.normalize(candidate))
  }
  if (!found.length && fsLike.isFile(file)) found.push(path.normalize(file))
  return found
}

export function componentName(file: string): string {
  const stem = path.basename(file, path.extname(file))
  return stem === 'index' ? path.basename(path.dirname(file)) : stem
}

export function scriptFile(file: string, fsLike: FsLike): string | undefined {
  return firstExt(sameStemFiles(file, fsLike), SCRIPT_EXTS)
}

export function styleFile(file: string, fsLike: FsLike): string | undefined {
  return firstExt(sameStemFiles(file, fsLike), STYLE_EXTS)
}

export function jsonSibling(file: string, fsLike: FsLike): string | undefined {
  return sameStemFiles(file, fsLike).find(item => item.toLowerCase().endsWith('.json'))
}

export function appStyleFile(rootDir: string, fsLike: FsLike): string | undefined {
  for (const ext of ['.wxss', '.less', '.scss', '.css']) {
    const candidate = path.join(rootDir, 'app' + ext)
    if (fsLike.isFile(candidate)) return path.normalize(candidate)
  }
  return undefined
}

export function isCreateName(name: string): boolean {
  const trimmed = name.trim()
  return Boolean(trimmed) && !/[\\/]/.test(trimmed) && !trimmed.includes('..') && trimmed !== '.'
}

export function isComponentName(name: string): boolean {
  return /^[a-z][a-z0-9_-]*$/.test(name)
}

export function isSafeName(name: string): boolean {
  return /^[\p{L}_][\p{L}\p{N}_-]*$/u.test(name)
}

export function planRename(file: string, newName: string, fsLike: FsLike, listFiles: (dir: string) => string[]): GroupMove[] | undefined {
  if (!isSafeName(newName) || isAppGroup(file, fsLike)) return undefined
  const stem = path.basename(file, path.extname(file))
  if (stem === 'index') return renameDirectory(path.dirname(file), newName, fsLike, listFiles)
  if (stem === newName) return []
  const files = sameStemFiles(file, fsLike)
  const dests = files.map(from => path.join(path.dirname(from), newName + path.extname(from)))
  if (dests.some(dest => fsLike.isFile(dest))) return undefined
  return files.map((from, index) => ({ from: path.normalize(from), to: path.normalize(dests[index]) }))
}

export function planMove(file: string, targetDir: string, fsLike: FsLike, listFiles: (dir: string) => string[]): GroupMove[] | undefined {
  const target = path.normalize(targetDir)
  if (!fsLike.isDirectory(target) || isAppGroup(file, fsLike)) return undefined
  const stem = path.basename(file, path.extname(file))
  if (stem === 'index') {
    const dir = path.normalize(path.dirname(file))
    if (dir === target) return []
    if (isInside(target, dir) || target === dir) return undefined
    const dest = path.join(target, path.basename(dir))
    if (fsLike.isFile(dest) || fsLike.isDirectory(dest)) return undefined
    return listFiles(dir).map(from => ({
      from: path.normalize(from),
      to: path.normalize(path.join(dest, path.relative(dir, from))),
    }))
  }
  const files = sameStemFiles(file, fsLike)
  if (files.every(from => path.normalize(path.dirname(from)) === target)) return []
  const dests = files.map(from => path.join(target, path.basename(from)))
  if (dests.some(dest => fsLike.isFile(dest))) return undefined
  return files.map((from, index) => ({ from: path.normalize(from), to: path.normalize(dests[index]) }))
}

export function scriptTemplate(api: 'Page' | 'Component'): string {
  if (api === 'Page') {
    return 'Page({\n    data: {\n\n    },\n    onLoad: function (options) {\n\n    }\n});\n'
  }
  return 'Component({\n    properties: {\n\n    },\n    data: {\n\n    },\n    methods: {\n\n    }\n});\n'
}

export function jsonTemplate(api: 'Page' | 'Component'): string {
  if (api === 'Page') return '{\n    "usingComponents": {\n\n    }\n}\n'
  return '{\n    "component": true,\n    "usingComponents": {\n\n    }\n}\n'
}

function renameDirectory(dir: string, newName: string, fsLike: FsLike, listFiles: (directory: string) => string[]): GroupMove[] | undefined {
  if (path.basename(dir) === newName) return []
  const dest = path.join(path.dirname(dir), newName)
  if (fsLike.isFile(dest) || fsLike.isDirectory(dest)) return undefined
  return listFiles(dir).map(from => ({
    from: path.normalize(from),
    to: path.normalize(path.join(dest, path.relative(dir, from))),
  }))
}

function isAppGroup(file: string, fsLike: FsLike): boolean {
  if (path.basename(file, path.extname(file)) !== 'app') return false
  const dir = path.dirname(file)
  return fsLike.isFile(path.join(dir, 'app.json')) || fsLike.isFile(path.join(dir, 'app.wxss'))
}

function firstExt(files: string[], exts: string[]): string | undefined {
  for (const ext of exts) {
    const found = files.find(file => file.toLowerCase().endsWith(ext))
    if (found) return found
  }
  return undefined
}
