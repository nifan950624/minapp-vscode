/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { CancellationToken, Location, Position, ReferenceContext, ReferenceProvider, TextDocument } from 'vscode'
import { Config } from './lib/config'
import { createNavigationFs, toLocation, workspaceRoots } from './lib/navigationFs'
import { collectReferences } from './navigationReferences'

export class NavigationReferenceProvider implements ReferenceProvider {
  constructor(public config: Config) {}

  public provideReferences(document: TextDocument, position: Position, context: ReferenceContext, token: CancellationToken): Location[] {
    if (token.isCancellationRequested) return []
    const spans = collectReferences(
      document.fileName,
      document.getText(),
      document.offsetAt(position),
      this.config.getResolveRoots(document),
      createNavigationFs(),
      workspaceRoots()
    )
    const kept = context.includeDeclaration ? spans : spans.filter(span => !span.declaration)
    return kept.map(span => toLocation(span))
  }
}
