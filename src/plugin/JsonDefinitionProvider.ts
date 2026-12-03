/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { CancellationToken, DefinitionProvider, Location, Position, TextDocument, Uri } from 'vscode'
import { findComponentWxml } from './componentNavigation'
import { Config } from './lib/config'
import { createNavigationFs, workspaceRoots } from './lib/navigationFs'

export class JsonDefinitionProvider implements DefinitionProvider {
  constructor(public config: Config) {}

  public provideDefinition(document: TextDocument, position: Position, token: CancellationToken): Location[] | undefined {
    void token
    const target = findComponentWxml(
      document.fileName,
      document.getText(),
      document.offsetAt(position),
      this.config.getResolveRoots(document),
      createNavigationFs(),
      workspaceRoots()
    )
    if (!target) return undefined
    return [new Location(Uri.file(target), new Position(0, 0))]
  }
}
