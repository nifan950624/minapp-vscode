/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { spawn } from 'child_process'
import * as path from 'path'

export function bundledRipgrepPath(extensionPath: string): string {
  const executable = process.platform === 'win32' ? 'rg.exe' : 'rg'
  return path.join(extensionPath, 'node_modules', '@vscode', 'ripgrep-universal', 'bin', `${process.platform}-${process.arch}`, executable)
}

export async function searchWithBundledRipgrep(
  rgPath: string,
  root: string,
  args: string[],
  isCancelled?: () => boolean
): Promise<string[]> {
  if (isCancelled?.()) return []

  return new Promise((resolve, reject) => {
    const child = spawn(rgPath, ['--no-config', '--no-ignore', '--null', ...args, '--', '.'], {
      cwd: root,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const chunks: Buffer[] = []
    let diagnostic = ''
    const timer = isCancelled && setInterval(() => {
      if (isCancelled()) child.kill()
    }, 30)

    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      if (diagnostic.length < 1000) diagnostic += chunk.slice(0, 1000 - diagnostic.length)
    })
    child.once('error', error => {
      if (timer) clearInterval(timer)
      reject(new Error(`无法启动扩展自带的 ripgrep：${error.message}`))
    })
    child.once('close', (code, signal) => {
      if (timer) clearInterval(timer)
      if (isCancelled?.()) return resolve([])
      if (code !== 0 && code !== 1) return reject(new Error(`ripgrep 搜索失败 (${code ?? signal})：${diagnostic.trim() || root}`))
      resolve(Buffer.concat(chunks).toString('utf8').split('\0').filter(Boolean).map(file => path.resolve(root, file)))
    })
  })
}
