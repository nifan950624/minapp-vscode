import { Config } from './lib/config'
import { DefinitionProvider, TextDocument, Position, CancellationToken, Location, LocationLink, Uri, Range } from 'vscode'
import { getTagAtPosition } from './getTagAtPosition'
import { getClass } from './lib/StyleFile'
import { getProp } from './lib/ScriptFile'
import { closingTagName, findTagJsonSpan } from './componentNavigation'
import { createNavigationFs, toLocation, toLocationLink, workspaceRoots } from './lib/navigationFs'
import { findComponentProp } from './componentProp'
import { findWxsDefinition, wxsSrcValueRange } from './wxsNavigation'

const reserveWords = ['true', 'false']

export class PropDefinitionProvider implements DefinitionProvider {
  constructor(public config: Config) {}
  public async provideDefinition(document: TextDocument, position: Position, token: CancellationToken): Promise<Location[] | LocationLink[]> {
    const text = document.getText()
    const offset = document.offsetAt(position)
    const wxs = findWxsDefinition(
      document.fileName,
      text,
      offset,
      this.config.getResolveRoots(document),
      createNavigationFs(),
      workspaceRoots()
    )
    if (wxs) {
      const origin = wxsSrcValueRange(text, offset)
      if (origin) return [toLocationLink(document, origin.start, origin.end, wxs)]
      return [toLocation(wxs)]
    }
    if (wxs === null) return []

    const tag = getTagAtPosition(document, position)
    const locs: Location[] = []

    if (tag) {
      if (tag.isOnTagName) return this.componentJsonLocations(document, tag.name)
      if (tag.isOnAttrName) return this.componentPropLocations(document, tag.name, tag.posWord)
      const { attrs, attrName, posWord } = tag
      const rawAttrValue = ((attrs['__' + attrName] || '') as string).replace(/^['"]|['"]$/g, '') // 去除引号

      // 不在属性上
      if (!tag.isOnAttrValue) return locs

      // 忽略特殊字符或者以数字开头的单词
      if (reserveWords.includes(posWord) || /^\d/.test(posWord)) return locs

      if (attrName.endsWith('class')) {
        return this.searchStyle(posWord, document, position)
      } else if (attrName.endsWith('.sync') || (rawAttrValue.startsWith('{{') && rawAttrValue.endsWith('}}'))) {
        return this.searchScript('prop', posWord, document)
      } else if (/^(mut-bind|capture-catch|capture-bind|bind|catch)/.test(attrName) || /\.(user|stop|default)$/.test(attrName)) {
        return this.searchScript('method', posWord, document)
      } else if (document.getWordRangeAtPosition(position, /\{\{[\s\w]+\}\}/)) {
        /**
         * fix case like:
         * ```wxml
         * style="height: {{bottom}}rpx"
         * ```
         */
        return this.searchScript('method', posWord, document)
      }
    } else {
      const closing = closingTagName(document.lineAt(position.line).text, position.character)
      if (closing) return this.componentJsonLocations(document, closing)
      // 判断是否是在 {{ }} 中
      const range = document.getWordRangeAtPosition(position, /\{\{[\s\w]+\}\}/)
      if (!range) return locs
      const text = document.getText(range).replace(/^\{\{\s*|\s*\}\}$/g, '')
      return this.searchScript('prop', text, document)
    }
    return locs
  }

  private componentPropLocations(document: TextDocument, tagName: string, attrName: string): Location[] {
    const span = findComponentProp(
      document.fileName,
      tagName,
      attrName,
      this.config.getResolveRoots(document),
      createNavigationFs(),
      workspaceRoots()
    )
    return span ? [toLocation(span)] : []
  }

  private componentJsonLocations(document: TextDocument, tagName: string): Location[] {
    const span = findTagJsonSpan(
      document.fileName,
      tagName,
      this.config.getResolveRoots(document),
      createNavigationFs(),
      workspaceRoots()
    )
    return span ? [toLocation(span)] : []
  }

  searchScript(type: 'prop' | 'method', word: string, doc: TextDocument): Location[] {
    return getProp(doc.fileName, type, word).map(p => p.loc)
  }

  searchStyle(className: string, document: TextDocument, position: Position): Location[] {
    const locs: Location[] = []

    getClass(document, this.config).forEach(styfile => {
      styfile.styles.forEach(sty => {
        if (sty.name === className) {
          const start = sty.pos
          const end = new Position(start.line, 1 + start.character + className.length)
          locs.push(new Location(Uri.file(styfile.file), new Range(start, end)))
        }
      })
    })

    return locs
  }
}
