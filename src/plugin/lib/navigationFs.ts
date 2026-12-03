/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as path from 'path'
import { Location, LocationLink, Position, Range, TextDocument, Uri, workspace } from 'vscode'
import { createNodeFs, FsLike } from '../../commands/reference/fsLike'
import { SourceSpan } from '../componentNavigation'

export function createNavigationFs(): FsLike {
  const disk = createNodeFs()
  return {
    isFile: filePath => disk.isFile(filePath),
    isDirectory: filePath => disk.isDirectory(filePath),
    readFile(filePath: string) {
      const normalized = path.normalize(filePath)
      const open = workspace.textDocuments.find(doc => path.normalize(doc.uri.fsPath) === normalized || path.normalize(doc.fileName) === normalized)
      return open ? open.getText() : disk.readFile(normalized)
    },
  }
}

export function workspaceRoots(): string[] {
  return (workspace.workspaceFolders || []).map(folder => folder.uri.fsPath)
}

export function toLocation(span: SourceSpan): Location {
  return new Location(Uri.file(span.file), targetRange(span))
}

export function toLocationLink(document: TextDocument, originStart: number, originEnd: number, target: SourceSpan): LocationLink {
  const range = targetRange(target)
  return {
    originSelectionRange: new Range(document.positionAt(originStart), document.positionAt(originEnd)),
    targetUri: Uri.file(target.file),
    targetRange: range,
    targetSelectionRange: range,
  }
}

function targetRange(span: SourceSpan): Range {
  return new Range(new Position(span.line, span.character), new Position(span.endLine, span.endCharacter))
}
