/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { Uri, window } from 'vscode'
import { askCreateDir, askName, createMiniprogramFiles } from './createFiles'

export async function createMiniprogramPage(folderPath?: Uri): Promise<void> {
  const dir = await askCreateDir(folderPath)
  if (!dir) return
  const name = await askName('页面名称', '例如 detail，会创建页面并注册到 app.json')
  if (!name) return
  const picked = await window.showQuickPick(
    [
      { label: 'Page API', description: 'Page({...})', api: 'Page' as const },
      { label: 'Component API', description: 'Component({...})', api: 'Component' as const },
    ],
    { placeHolder: '选择页面写法', ignoreFocusOut: true }
  )
  if (!picked) return
  await createMiniprogramFiles(dir, name, 'page', picked.api)
}
