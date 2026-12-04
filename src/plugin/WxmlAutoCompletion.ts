/******************************************************************
MIT License http://www.opensource.org/licenses/mit-license.php
Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import {
  Position,
  CancellationToken,
  CompletionItemProvider,
  TextDocument,
  CompletionItem,
  CompletionContext,
  CompletionItemKind,
  Range,
} from 'vscode'

import AutoCompletion from './AutoCompletion'

import { getLanguage, getLastChar } from './lib/helper'
import { scriptFile } from './groupFiles'
import { createNavigationFs, workspaceRoots } from './lib/navigationFs'
import { navigationRoots } from './componentNavigation'
import { filesForSpecifier } from '../commands/reference/resolveSpecifier'
import { FsLike } from '../commands/reference/fsLike'
import { listWxsTags } from './wxsNavigation'
import { completeBindingExpression, completeWxmlExpression, eventHandlerPrefix } from './wxmlExpression'

export default class extends AutoCompletion implements CompletionItemProvider {
  id = 'wxml' as const

  provideCompletionItems(
    document: TextDocument,
    position: Position,
    token: CancellationToken,
    context: CompletionContext
  ): CompletionItem[] | Promise<CompletionItem[]> {
    if (token.isCancellationRequested) {
      return Promise.resolve([])
    }
    const language = getLanguage(document, position)
    if (!language) return [] as any

    const bindingItems = this.completeBinding(document, position)
    if (bindingItems) return bindingItems

    const expressionItems = this.completeExpression(document, position)
    if (expressionItems) return expressionItems

    const char = context.triggerCharacter || getLastChar(document, position)

    switch (char) {
      case '<':
        return this.createComponentSnippetItems(language, document, position)
      case '\n': // 换行
      case ' ': // 空格
        // 如果后面紧跟字母数字或_不触发自动提示
        // (常用于手动调整缩进位置)
        if (/[\w\d$_]/.test(getLastChar(document, new Position(position.line, position.character + 1)))) {
          return Promise.resolve([])
        }
        return [] as any
      case '"':
      case "'":
        return this.createComponentAttributeSnippetItems(language, document, position)
      case ':': // 绑定变量 （也可以是原生小程序的控制语句或事件，如 wx:for, bind:tap）
      case '@': // 绑定事件
      case '-': // v-if
      case '.': // 变量或事件的修饰符
        return this.createSpecialAttributeSnippetItems(language, document, position)
      case '/': // 闭合标签
        return this.createCloseTagCompletionItem(document, position)
      default:
        if (char >= 'a' && char <= 'z') {
          // 输入属性时自动提示
          return this.createComponentAttributeSnippetItems(language, document, position)
        }
        return [] as any
    }
  }

  private completeBinding(document: TextDocument, position: Position): CompletionItem[] | undefined {
    const disk = createNavigationFs()
    const scriptPath = scriptFile(document.uri.fsPath, disk)
    const script = scriptPath ? disk.readFile(scriptPath) || '' : ''
    const text = document.getText()
    const offset = document.offsetAt(position)
    const hits = completeBindingExpression(text, offset, script)
    if (hits && hits.length) return hits.map(hit => completionItem(document, hit))
    const prefix = eventHandlerPrefix(text, offset)
    if (prefix !== undefined) return this.autoCompleteMethods(document, prefix)
    if (hits) return []
    return undefined
  }

  private completeExpression(document: TextDocument, position: Position): CompletionItem[] | undefined {
    const disk = createNavigationFs()
    const file = document.uri.fsPath
    const scriptPath = scriptFile(file, disk)
    const script = scriptPath ? disk.readFile(scriptPath) || '' : ''
    const hits = completeWxmlExpression(document.getText(), document.offsetAt(position), script, wxsModules(file, document.getText(), disk))
    if (!hits) return undefined
    return hits.map(hit => completionItem(document, hit))
  }
}

function completionItem(document: TextDocument, hit: { label: string; detail: string; kind: 'field' | 'function'; start: number; end: number }): CompletionItem {
  const item = new CompletionItem(hit.label, hit.kind === 'function' ? CompletionItemKind.Function : CompletionItemKind.Field)
  item.detail = hit.detail
  item.range = new Range(document.positionAt(hit.start), document.positionAt(hit.end))
  return item
}

function wxsModules(file: string, content: string, disk: FsLike): { name: string; text: string }[] {
  const roots = workspaceRoots()
  const baseRoots = navigationRoots(file, roots.length ? roots : [file], disk, roots)
  return listWxsTags(content).filter(tag => tag.name).map(tag => {
    if (tag.inline) return { name: tag.name, text: tag.inline }
    const resolved = tag.src ? filesForSpecifier(tag.src, file, baseRoots, disk, false).find(item => item.toLowerCase().endsWith('.wxs')) : undefined
    return { name: tag.name, text: resolved ? disk.readFile(resolved) || '' : '' }
  })
}
