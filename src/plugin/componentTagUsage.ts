/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as path from 'path'
import { FsLike } from '../commands/reference/fsLike'
import { locateTagRegistration, registrationAt, SourceSpan, toSpan } from './componentNavigation'
import { extOf, isMarkup, listSourceFiles, tagsOf } from './navigationReferenceScan'

const MARKUP_EXTS = ['.wxml']

/**
 * usingComponents 的组件名 → 实际写了这个标签的 wxml。
 * 页面 json 只看同名模板；app.json 看会落到这条全局注册上的模板。
 */
export function findComponentTagSpans(
  jsonFile: string,
  content: string,
  offset: number,
  configuredRoots: string[],
  fsLike: FsLike,
  limitRoots: string[]
): SourceSpan[] {
  const registration = registrationAt(content, offset)
  if (!registration) return []
  if (offset < registration.keyTokenStart || offset >= registration.keyTokenEnd) return []
  const jsonPath = path.normalize(jsonFile)
  const hits: SourceSpan[] = []
  for (const file of markupCandidates(jsonFile, configuredRoots, fsLike, limitRoots)) {
    const text = fsLike.readFile(file)
    if (!text || text.indexOf(registration.name) < 0) continue
    const located = locateTagRegistration(file, registration.name, configuredRoots, fsLike, limitRoots)
    if (!located || path.normalize(located.file) !== jsonPath || located.registration.name !== registration.name) continue
    for (const tag of tagsOf(text)) {
      if (tag.name !== registration.name || text[tag.start - 1] === '/') continue
      hits.push(toSpan(file, text, tag.start, tag.end))
    }
  }
  hits.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.character - b.character)
  return hits
}

function markupCandidates(jsonFile: string, configuredRoots: string[], fsLike: FsLike, limitRoots: string[]): string[] {
  if (path.basename(jsonFile, path.extname(jsonFile)).toLowerCase() !== 'app') return siblingMarkup(jsonFile, fsLike)
  const roots = limitRoots.length ? limitRoots : configuredRoots
  const scan = roots.length ? roots : [path.dirname(jsonFile)]
  return listSourceFiles(scan).filter(file => isMarkup(extOf(file)))
}

function siblingMarkup(jsonFile: string, fsLike: FsLike): string[] {
  const dir = path.dirname(jsonFile)
  const stem = path.basename(jsonFile, path.extname(jsonFile))
  const found: string[] = []
  for (const ext of MARKUP_EXTS) {
    const candidate = path.join(dir, stem + ext)
    if (fsLike.isFile(candidate)) found.push(path.normalize(candidate))
  }
  return found
}
