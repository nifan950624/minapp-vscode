/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { CancellationToken, DefinitionProvider, LocationLink, Position, Range, TextDocument, Uri } from 'vscode'
import { findComponentWxml } from './componentNavigation'
import { Config } from './lib/config'
import { createNavigationFs, toLocationLink, workspaceRoots } from './lib/navigationFs'
import { quotedInnerRange } from './pathRange'

export class JsonDefinitionProvider implements DefinitionProvider {
  constructor(public config: Config) {}

  public provideDefinition(document: TextDocument, position: Position, token: CancellationToken): LocationLink[] | undefined {
    void token
    const text = document.getText()
    const offset = document.offsetAt(position)
    const target = findComponentWxml(
      document.fileName,
      text,
      offset,
      this.config.getResolveRoots(document),
      createNavigationFs(),
      workspaceRoots()
    )
    if (!target) return undefined
    const origin = quotedInnerRange(text, offset)
    const span = { file: target, line: 0, character: 0, endLine: 0, endCharacter: 0 }
    if (!origin) {
      return [{ targetUri: Uri.file(target), targetRange: new Range(new Position(0, 0), new Position(0, 0)) }]
    }
    return [toLocationLink(document, origin.start, origin.end, span)]
  }
}
