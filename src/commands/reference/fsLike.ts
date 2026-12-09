/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as fs from 'fs'
import * as path from 'path'

export interface FsLike {
  isFile(filePath: string): boolean
  isDirectory(filePath: string): boolean
  readFile(filePath: string): string | undefined
}

export const MAX_FILE_SIZE = 1_500_000

export function createNodeFs(): FsLike {
  const kindCache = new Map<string, 'file' | 'dir' | 'missing'>()
  const textCache = new Map<string, string | undefined>()

  function kind(filePath: string): 'file' | 'dir' | 'missing' {
    const key = path.normalize(filePath)
    const cached = kindCache.get(key)
    if (cached) return cached
    let result: 'file' | 'dir' | 'missing' = 'missing'
    try {
      const stat = fs.statSync(key)
      if (stat.isDirectory()) result = 'dir'
      else if (stat.isFile()) result = 'file'
    } catch {
      result = 'missing'
    }
    kindCache.set(key, result)
    return result
  }

  return {
    isFile: filePath => kind(filePath) === 'file',
    isDirectory: filePath => kind(filePath) === 'dir',
    readFile(filePath) {
      const key = path.normalize(filePath)
      if (textCache.has(key)) return textCache.get(key)
      let text: string | undefined
      try {
        const stat = fs.statSync(key)
        if (stat.isFile() && stat.size <= MAX_FILE_SIZE) text = fs.readFileSync(key, 'utf8')
      } catch {
        text = undefined
      }
      textCache.set(key, text)
      return text
    },
  }
}
