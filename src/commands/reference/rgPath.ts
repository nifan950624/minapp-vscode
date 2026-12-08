/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as fs from 'fs'
import * as path from 'path'

let cached: string | undefined

/**
 * 解析 ripgrep 可执行文件。扩展宿主进程（尤其是 macOS 从 GUI 启动时）的 PATH
 * 往往不包含 rg，所以优先使用 VS Code / Cursor 自带的 ripgrep，拿不到再回退到 PATH 上的 `rg`。
 */
export function resolveRgPath(): string {
  if (cached) return cached
  cached = locateBundledRg() || 'rg'
  return cached
}

function locateBundledRg(): string | undefined {
  const appRoot = getAppRoot()
  if (!appRoot) return undefined
  const exe = process.platform === 'win32' ? 'rg.exe' : 'rg'
  const candidates = [
    path.join(appRoot, 'node_modules', '@vscode', 'ripgrep', 'bin', exe),
    path.join(appRoot, 'node_modules.asar.unpacked', '@vscode', 'ripgrep', 'bin', exe),
    path.join(appRoot, 'node_modules', 'vscode-ripgrep', 'bin', exe),
    path.join(appRoot, 'node_modules.asar.unpacked', 'vscode-ripgrep', 'bin', exe),
  ]
  return candidates.find(candidate => safeIsFile(candidate))
}

function getAppRoot(): string | undefined {
  try {
    // 延迟 require，保证在非扩展宿主环境（如单测）下也能安全回退
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const vscode = require('vscode') as { env?: { appRoot?: string } }
    return vscode?.env?.appRoot
  } catch {
    return undefined
  }
}

function safeIsFile(target: string): boolean {
  try {
    return fs.statSync(target).isFile()
  } catch {
    return false
  }
}
