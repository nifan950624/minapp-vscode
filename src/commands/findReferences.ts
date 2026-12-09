/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as fs from 'fs'
import * as path from 'path'
import { ProgressLocation, Uri, window, workspace } from 'vscode'
import { enabledExcludePatterns } from './reference/excludePaths'
import { showReferenceHits } from './reference/referenceView'
import { searchReferences } from './reference/searchReferences'

export async function findReferences(rgPath: string, resource?: Uri | string): Promise<void> {
  const uri = coerceUri(resource) || window.activeTextEditor?.document.uri
  if (!uri || uri.scheme !== 'file') {
    window.showWarningMessage('请在资源管理器中选择一个文件或目录')
    return
  }

  let targetIsDir = false
  try {
    targetIsDir = fs.statSync(uri.fsPath).isDirectory()
  } catch {
    window.showWarningMessage('找不到该文件或目录')
    return
  }

  const folders = workspace.workspaceFolders?.map(folder => folder.uri.fsPath) || []
  if (!folders.length) folders.push(path.dirname(uri.fsPath))
  const exclude = configuredExcludes()
  try {
    const hits = await window.withProgress({ location: ProgressLocation.Window, title: '正在查找用法' }, (_progress, token) => {
      return searchReferences(rgPath, uri.fsPath, targetIsDir, folders, () => token.isCancellationRequested, exclude)
    })
    if (!hits.length) {
      window.showInformationMessage(`没有找到 ${path.basename(uri.fsPath)} 的用法`)
      return
    }
    await showReferenceHits(uri.fsPath, hits)
  } catch (error) {
    window.showErrorMessage(`查找用法失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

function configuredExcludes(): string[] {
  return enabledExcludePatterns(workspace.getConfiguration('search').get('exclude'))
}

function coerceUri(resource?: Uri | string): Uri | undefined {
  if (!resource) return undefined
  if (typeof resource === 'string') return Uri.file(resource)
  return resource.fsPath ? resource : undefined
}
