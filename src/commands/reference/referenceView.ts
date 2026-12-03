/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as path from 'path'
import { commands, extensions, Location, Position, Range, TreeDataProvider, TreeItem, TreeItemCollapsibleState, Uri, workspace } from 'vscode'
import { ReferenceHit } from './searchReferences'

interface SymbolTreeApi {
  setInput(input: SymbolTreeInput): void
}

interface SymbolTreeInput {
  contextValue: string
  title: string
  location: Location
  resolve(): Promise<SymbolTreeModel | undefined>
  with(location: Location): SymbolTreeInput
}

interface SymbolTreeModel {
  provider: TreeDataProvider<ReferenceNode>
  message?: string
  navigation?: {
    nearest(uri: Uri, position: Position): ReferenceNode | undefined
    next(from: ReferenceNode): ReferenceNode
    previous(from: ReferenceNode): ReferenceNode
    location(item: ReferenceNode): Location | undefined
  }
  highlights?: {
    getEditorHighlights(item: ReferenceNode, uri: Uri): Range[] | undefined
  }
}

type ReferenceNode = FileNode | ItemNode

interface FileNode {
  kind: 'file'
  uri: Uri
  children: ItemNode[]
}

interface ItemNode {
  kind: 'item'
  uri: Uri
  range: Range
  preview: string
}

export async function showReferenceHits(targetPath: string, hits: ReferenceHit[]): Promise<void> {
  const anchor = hits[0]
  const location = new Location(Uri.file(anchor.file), new Position(anchor.line, anchor.character))
  const input = new MiniappReferenceInput(targetPath, location, hits)
  const api = await activateReferencesView()
  if (api) {
    api.setInput(input)
    await commands.executeCommand('references-view.tree.focus')
    return
  }
  await commands.executeCommand(
    'editor.action.showReferences',
    location.uri,
    location.range.start,
    hits.map(hit => new Location(Uri.file(hit.file), new Range(hit.line, hit.character, hit.endLine, hit.endCharacter)))
  )
}

async function activateReferencesView(): Promise<SymbolTreeApi | undefined> {
  for (const id of ['vscode.references-view', 'ms-vscode.references-view']) {
    const extension = extensions.getExtension<SymbolTreeApi>(id)
    if (!extension) continue
    return extension.isActive ? extension.exports : extension.activate()
  }
  return undefined
}

class MiniappReferenceInput implements SymbolTreeInput {
  readonly contextValue = 'minappFileReferences'
  readonly title: string

  constructor(private readonly targetPath: string, readonly location: Location, private readonly hits: ReferenceHit[]) {
    this.title = `引用 ${path.basename(targetPath)}`
  }

  async resolve(): Promise<SymbolTreeModel | undefined> {
    const files = groupHits(this.hits)
    if (!files.length) return undefined
    const items = files.reduce((acc, file) => acc.concat(file.children), [] as ItemNode[])
    return {
      provider: new ReferenceProvider(files),
      message: `${items.length} 个引用，${files.length} 个文件`,
      navigation: {
        nearest: (uri, position) => nearest(items, uri, position),
        next: from => move(items, from, 1),
        previous: from => move(items, from, -1),
        location: item => item.kind === 'item' ? new Location(item.uri, item.range) : new Location(item.uri, item.children[0].range),
      },
      highlights: {
        getEditorHighlights: (item, uri) => {
          if (item.kind === 'item') return item.uri.toString() === uri.toString() ? [item.range] : undefined
          return item.children.filter(child => child.uri.toString() === uri.toString()).map(child => child.range)
        },
      },
    }
  }

  with(location: Location): SymbolTreeInput {
    return new MiniappReferenceInput(this.targetPath, location, this.hits)
  }
}

class ReferenceProvider implements TreeDataProvider<ReferenceNode> {
  constructor(private readonly files: FileNode[]) {}

  getTreeItem(element: ReferenceNode): TreeItem {
    if (element.kind === 'file') {
      const item = new TreeItem(workspace.asRelativePath(element.uri), TreeItemCollapsibleState.Expanded)
      item.description = String(element.children.length)
      item.resourceUri = element.uri
      item.id = element.uri.toString()
      return item
    }
    const item = new TreeItem(element.preview || String(element.range.start.line + 1))
    item.description = `:${element.range.start.line + 1}`
    item.command = {
      command: 'vscode.open',
      title: '打开',
      arguments: [element.uri, { selection: element.range }],
    }
    item.id = `${element.uri.toString()}#${element.range.start.line}:${element.range.start.character}`
    return item
  }

  getChildren(element?: ReferenceNode): ReferenceNode[] {
    if (!element) return this.files
    return element.kind === 'file' ? element.children : []
  }
}

function groupHits(hits: ReferenceHit[]): FileNode[] {
  const groups = new Map<string, FileNode>()
  for (const hit of hits) {
    const uri = Uri.file(hit.file)
    const key = uri.toString()
    let group = groups.get(key)
    if (!group) {
      group = { kind: 'file', uri, children: [] }
      groups.set(key, group)
    }
    group.children.push({
      kind: 'item',
      uri,
      range: new Range(hit.line, hit.character, hit.endLine, hit.endCharacter),
      preview: hit.preview,
    })
  }
  return [...groups.values()]
}

function nearest(items: ItemNode[], uri: Uri, position: Position): ItemNode | undefined {
  const sameFile = items.filter(item => item.uri.toString() === uri.toString())
  return sameFile.find(item => item.range.contains(position)) || sameFile[0] || items[0]
}

function move(items: ItemNode[], from: ReferenceNode, delta: number): ReferenceNode {
  const current = from.kind === 'item' ? from : from.children[0]
  const index = items.indexOf(current)
  if (index < 0) return current
  return items[(index + delta + items.length) % items.length]
}
