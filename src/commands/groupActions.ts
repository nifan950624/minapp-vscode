/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as fs from 'fs'
import * as path from 'path'
import { Uri, window, workspace, WorkspaceEdit, Range } from 'vscode'
import { enabledExcludePatterns, isExcluded } from './reference/excludePaths'
import { createNodeFs, FsLike } from './reference/fsLike'
import { navigationRoots } from '../plugin/componentNavigation'
import {
  componentName,
  GroupMove,
  isComponentName,
  jsonSibling,
  planRename,
} from '../plugin/groupFiles'
import { insertUsingComponent } from '../plugin/jsonText'
import { config } from '../plugin/lib/config'
import { rewriteText } from '../plugin/relocate'

const IGNORE_DIRS = new Set(['node_modules', 'miniprogram_npm', 'dist', '.git', 'coverage'])
const SOURCE_EXT = new Set([
  '.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs', '.wxs', '.coffee',
  '.json', '.jsonc', '.cjson',
  '.wxml', '.vue', '.wpy', '.html',
  '.wxss', '.css', '.less', '.scss', '.sass',
])

export async function extractComponent(): Promise<void> {
  const editor = window.activeTextEditor
  if (!editor) return
  const selected = editor.document.getText(editor.selection).trim()
  if (!selected) {
    window.showInformationMessage('先选中要提取的 wxml')
    return
  }
  const name = await window.showInputBox({
    title: '提取为自定义组件',
    prompt: '组件名',
    placeHolder: '例如 card-item',
    ignoreFocusOut: true,
    validateInput: value => isComponentName((value || '').trim()) ? undefined : '使用小写字母、数字、下划线或连字符',
  })
  const component = name?.trim()
  if (!component) return
  const source = editor.document.uri.fsPath
  const dir = path.dirname(source)
  const disk = createNodeFs()
  const markupExt = path.extname(source).replace(/^\./, '') || 'wxml'
  const styleExt = config.cssExtname
  const scriptExt = config.jsExtname
  const targets = [markupExt, scriptExt, 'json', styleExt].map(ext => path.join(dir, `${component}.${ext}`))
  if (targets.some(target => disk.isFile(target))) {
    window.showErrorMessage(`${component} 的文件已存在`)
    return
  }
  const scriptBody = scriptExt === 'coffee' ? '' : 'Component({\n    properties: {\n\n    },\n    data: {\n\n    },\n    methods: {\n\n    }\n});\n'
  await fs.promises.writeFile(path.join(dir, `${component}.${markupExt}`), selected.endsWith('\n') ? selected : selected + '\n')
  await fs.promises.writeFile(path.join(dir, `${component}.${scriptExt}`), scriptBody)
  await fs.promises.writeFile(path.join(dir, `${component}.json`), '{\n    "component": true,\n    "usingComponents": {\n\n    }\n}\n')
  await fs.promises.writeFile(path.join(dir, `${component}.${styleExt}`), '')
  const edit = new WorkspaceEdit()
  edit.replace(editor.document.uri, editor.selection, `<${component}></${component}>`)
  const jsonPath = jsonSibling(source, disk)
  if (jsonPath) {
    const current = readText(jsonPath)
    const next = insertUsingComponent(current, component, `./${component}`)
    if (next !== current) replaceWholeFile(edit, jsonPath, current, next)
  }
  await workspace.applyEdit(edit)
  if (jsonPath) {
    const jsonDoc = openDocument(jsonPath)
    if (jsonDoc?.isDirty) await jsonDoc.save()
  }
}

export async function renameComponentGroup(resource?: Uri): Promise<void> {
  const file = await anchorFile(resource)
  if (!file) return
  const disk = createNodeFs()
  const current = componentName(file)
  const input = await window.showInputBox({
    title: '重命名小程序组件或页面',
    value: current,
    prompt: '会同时改同组文件，并更新引用',
    ignoreFocusOut: true,
  })
  const next = input?.trim()
  if (!next || next === current) return
  const moves = planRename(file, next, disk, listFiles)
  if (!moves) {
    window.showErrorMessage('不能重命名这个文件，或目标已存在')
    return
  }
  if (!moves.length) return
  await commitMoves(moves, disk)
}

async function commitMoves(moves: GroupMove[], disk: FsLike): Promise<void> {
  const roots = workspaceRoots(path.dirname(moves[0].from))
  const exclude = enabledExcludePatterns(workspace.getConfiguration('minapp-vscode').get('exclude'))
  const moveMap = new Map(moves.map(move => [path.normalize(move.from), path.normalize(move.to)]))
  const files = new Set<string>(listProjectFiles(roots, exclude))
  for (const from of moveMap.keys()) files.add(from)
  const pending = new Map<string, string>()
  for (const file of files) {
    const content = readProjectText(file, disk)
    if (content === undefined || content.includes('\0')) continue
    const target = moveMap.get(path.normalize(file)) || path.normalize(file)
    const baseRoots = navigationRoots(file, roots, disk, roots)
    const next = rewriteText(content, file, target, baseRoots, disk, moves)
    if (next !== content) pending.set(path.normalize(file), next)
  }
  const edit = new WorkspaceEdit()
  const closed: string[] = []
  for (const [source, content] of pending) {
    const open = openDocument(source)
    if (open) {
      edit.replace(open.uri, new Range(open.positionAt(0), open.positionAt(open.getText().length)), content)
    } else {
      closed.push(source)
    }
  }
  if (edit.entries().length && !await workspace.applyEdit(edit)) return
  for (const source of pending.keys()) {
    const open = openDocument(source)
    if (open?.isDirty) await open.save()
  }
  for (const source of closed) await fs.promises.writeFile(source, pending.get(source) as string)
  const sorted = [...moves].sort((a, b) => b.from.length - a.from.length)
  for (const move of sorted) {
    try {
      await workspace.fs.createDirectory(Uri.file(path.dirname(move.to)))
      await workspace.fs.rename(Uri.file(move.from), Uri.file(move.to), { overwrite: false })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      window.showErrorMessage(`移动失败：${message}`)
      return
    }
  }
  await removeEmptyDirs(moves.map(move => path.dirname(move.from)))
  window.showInformationMessage(`已更新 ${moves.length} 个文件`)
}

async function anchorFile(resource?: Uri): Promise<string | undefined> {
  const candidate = resource?.scheme === 'file'
    ? resource.fsPath
    : window.activeTextEditor?.document.uri.scheme === 'file'
      ? window.activeTextEditor.document.uri.fsPath
      : ''
  if (!candidate) return undefined
  const disk = createNodeFs()
  if (disk.isDirectory(candidate)) {
    for (const ext of ['.wxml', '.vue', '.js', '.ts', '.json']) {
      const index = path.join(candidate, 'index' + ext)
      if (disk.isFile(index)) return path.normalize(index)
    }
    return undefined
  }
  if (disk.isFile(candidate)) return path.normalize(candidate)
  return undefined
}

function listFiles(dir: string): string[] {
  const found: string[] = []
  walk(dir, found, 0)
  return found
}

function walk(dir: string, found: string[], depth: number): void {
  if (depth > 12) return
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || IGNORE_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, found, depth + 1)
    else if (entry.isFile()) found.push(path.normalize(full))
  }
}

function listProjectFiles(roots: string[], exclude: string[]): string[] {
  const found: string[] = []
  for (const root of roots) {
    const files: string[] = []
    walk(root, files, 0)
    for (const file of files) {
      if (!SOURCE_EXT.has(path.extname(file).toLowerCase())) continue
      if (isExcluded(file, roots, exclude)) continue
      found.push(file)
    }
  }
  return found
}

function workspaceRoots(dir: string): string[] {
  const folders = workspace.workspaceFolders?.map(folder => folder.uri.fsPath) || []
  return folders.length ? folders : [dir]
}

function openDocument(file: string) {
  const target = path.normalize(file)
  return workspace.textDocuments.find(doc => doc.uri.scheme === 'file' && path.normalize(doc.uri.fsPath) === target)
}

function readProjectText(file: string, disk: FsLike): string | undefined {
  const open = openDocument(file)
  if (open) return open.getText()
  if (!disk.isFile(file)) return undefined
  return disk.readFile(file)
}

function readText(file: string): string {
  const open = openDocument(file)
  if (open) return open.getText()
  return fs.readFileSync(file, 'utf8')
}

function replaceWholeFile(edit: WorkspaceEdit, file: string, current: string, next: string): void {
  const uri = Uri.file(file)
  const open = workspace.textDocuments.find(doc => path.normalize(doc.uri.fsPath) === path.normalize(file))
  if (open) {
    edit.replace(uri, new Range(open.positionAt(0), open.positionAt(current.length)), next)
    return
  }
  fs.writeFileSync(file, next)
}

async function removeEmptyDirs(dirs: string[]): Promise<void> {
  const unique = [...new Set(dirs.map(dir => path.normalize(dir)))]
  unique.sort((a, b) => b.length - a.length)
  for (const dir of unique) {
    try {
      const entries = await fs.promises.readdir(dir)
      if (!entries.length) await fs.promises.rmdir(dir)
    } catch {
      continue
    }
  }
}
