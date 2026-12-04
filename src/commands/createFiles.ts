/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as fs from 'fs/promises'
import * as path from 'path'
import { Range, Uri, window, workspace, WorkspaceEdit } from 'vscode'
import { createNodeFs } from '../commands/reference/fsLike'
import { findMiniProgramRoot } from '../plugin/componentNavigation'
import { isCreateName, jsonTemplate, scriptTemplate } from '../plugin/groupFiles'
import { insertPagePath } from '../plugin/jsonText'
import { config } from '../plugin/lib/config'

export async function createMiniprogramFiles(dir: string, name: string, group: 'component' | 'page', api: 'Page' | 'Component'): Promise<boolean> {
  const trimmed = name.trim()
  if (!isCreateName(trimmed)) {
    window.showErrorMessage('名称不能为空，也不能包含路径分隔符')
    return false
  }
  const folder = path.join(dir, trimmed)
  const disk = createNodeFs()
  if (disk.isDirectory(folder) || disk.isFile(folder)) {
    window.showErrorMessage(`${trimmed} 已存在`)
    return false
  }
  const roots = workspaceRoots(dir)
  const anchor = path.join(folder, trimmed + '.json')
  const mini = findMiniProgramRoot(anchor, roots, disk, roots) || dir
  const scriptExt = config.jsExtname
  const markupExt = config.wxmlExtname
  const styleExt = config.cssExtname
  const script = path.join(folder, `${trimmed}.${scriptExt}`)
  const markup = path.join(folder, `${trimmed}.${markupExt}`)
  const style = path.join(folder, `${trimmed}.${styleExt}`)
  const json = path.join(folder, `${trimmed}.json`)
  const scriptBody = scriptExt === 'coffee' ? '' : scriptTemplate(api)
  const jsonBody = jsonTemplate(api)
  await fs.mkdir(folder)
  await Promise.all([
    fs.writeFile(script, scriptBody),
    fs.writeFile(markup, ''),
    fs.writeFile(style, ''),
    fs.writeFile(json, jsonBody),
  ])
  if (group === 'page') await registerPage(mini, folder, trimmed, disk)
  const doc = await workspace.openTextDocument(Uri.file(script))
  await window.showTextDocument(doc)
  return true
}

async function registerPage(mini: string, folder: string, name: string, disk: ReturnType<typeof createNodeFs>): Promise<void> {
  const appJson = path.join(mini, 'app.json')
  const open = workspace.textDocuments.find(doc => doc.uri.scheme === 'file' && path.normalize(doc.uri.fsPath) === path.normalize(appJson))
  const current = open ? open.getText() : disk.isFile(appJson) ? disk.readFile(appJson) || '' : ''
  if (!open && !disk.isFile(appJson)) {
    window.showWarningMessage('已创建页面，但没有找到 app.json，需要手动注册')
    return
  }
  const pagePath = toPosix(path.relative(mini, path.join(folder, name)))
  const next = insertPagePath(current, pagePath)
  if (next === current) return
  if (open) {
    const edit = new WorkspaceEdit()
    edit.replace(open.uri, new Range(open.positionAt(0), open.positionAt(current.length)), next)
    if (!await workspace.applyEdit(edit)) return
    if (open.isDirty) await open.save()
    return
  }
  await fs.writeFile(appJson, next)
}

export async function askCreateDir(input: Uri | undefined): Promise<string | undefined> {
  if (input?.scheme === 'file') {
    try {
      const stat = await fs.stat(input.fsPath)
      return stat.isDirectory() ? input.fsPath : path.dirname(input.fsPath)
    } catch {
      return undefined
    }
  }
  const active = window.activeTextEditor?.document.uri
  if (active?.scheme === 'file') return path.dirname(active.fsPath)
  return workspace.workspaceFolders?.[0]?.uri.fsPath
}

export async function askName(title: string, placeHolder: string): Promise<string | undefined> {
  const input = await window.showInputBox({
    title,
    prompt: title,
    placeHolder,
    ignoreFocusOut: true,
    validateInput: value => isCreateName(value || '') ? undefined : '名称不能为空，也不能包含路径分隔符',
  })
  const name = input?.trim()
  return name || undefined
}

function workspaceRoots(dir: string): string[] {
  const folders = workspace.workspaceFolders?.map(folder => folder.uri.fsPath) || []
  return folders.length ? folders : [dir]
}

function toPosix(value: string): string {
  return value.split(path.sep).join('/')
}
