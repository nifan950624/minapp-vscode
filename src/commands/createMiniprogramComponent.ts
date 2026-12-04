/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { Uri } from 'vscode'
import { askCreateDir, askName, createMiniprogramFiles } from './createFiles'

export async function createMiniprogramComponent(folderPath?: Uri): Promise<void> {
  const dir = await askCreateDir(folderPath)
  if (!dir) return
  const name = await askName('组件名称', '例如 avatar，会创建同名文件夹和四件套')
  if (!name) return
  await createMiniprogramFiles(dir, name, 'component', 'Component')
}
