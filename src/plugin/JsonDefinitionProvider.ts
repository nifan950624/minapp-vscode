/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { CancellationToken, DefinitionProvider, LocationLink, Position, Range, TextDocument, Uri } from 'vscode'
import { findComponentWxml, SourceSpan } from './componentNavigation'
import { findComponentTagSpans } from './componentTagUsage'
import { Config } from './lib/config'
import { createNavigationFs, toLocationLink, workspaceRoots } from './lib/navigationFs'
import { quotedInnerRange } from './pathRange'

export class JsonDefinitionProvider implements DefinitionProvider {
  constructor(public config: Config) {}

  public provideDefinition(document: TextDocument, position: Position, token: CancellationToken): LocationLink[] | undefined {
    void token
    const text = document.getText()
    const offset = document.offsetAt(position)
    const roots = this.config.getResolveRoots(document)
    const disk = createNavigationFs()
    const limits = workspaceRoots()
    const usages = findComponentTagSpans(document.fileName, text, offset, roots, disk, limits)
    if (usages.length) return locationLinks(document, text, offset, usages)
    const target = findComponentWxml(document.fileName, text, offset, roots, disk, limits)
    if (!target) return undefined
    const span = { file: target, line: 0, character: 0, endLine: 0, endCharacter: 0 }
    return locationLinks(document, text, offset, [span])
  }
}

function locationLinks(document: TextDocument, text: string, offset: number, spans: SourceSpan[]): LocationLink[] {
  const origin = quotedInnerRange(text, offset)
  return spans.map(span => {
    if (origin) return toLocationLink(document, origin.start, origin.end, span)
    const range = new Range(new Position(span.line, span.character), new Position(span.endLine, span.endCharacter))
    return { targetUri: Uri.file(span.file), targetRange: range, targetSelectionRange: range }
  })
}
