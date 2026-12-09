/******************************************************************
MIT License http://www.opensource.org/licenses/mit-license.php
Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { ExtensionContext, commands, languages, workspace } from 'vscode'

import LinkProvider from './plugin/LinkProvider'
import HoverProvider from './plugin/HoverProvider'
import WxmlFormatter from './plugin/WxmlFormatter'
import { PropDefinitionProvider } from './plugin/PropDefinitionProvider'
import { JsonDefinitionProvider } from './plugin/JsonDefinitionProvider'
import { NavigationReferenceProvider } from './plugin/NavigationReferenceProvider'
import WxmlAutoCompletion from './plugin/WxmlAutoCompletion'
import PugAutoCompletion from './plugin/PugAutoCompletion'
import VueAutoCompletion from './plugin/VueAutoCompletion'
import WxmlDocumentHighlight from './plugin/WxmlDocumentHighlight'
import ActiveTextEditorListener from './plugin/ActiveTextEditorListener'
import { config, configActivate, configDeactivate } from './plugin/lib/config'
import { createMiniprogramComponent } from './commands/createMiniprogramComponent'
import { createMiniprogramPage } from './commands/createMiniprogramPage'
import { extractComponent, renameComponentGroup } from './commands/groupActions'
import { findReferences } from './commands/findReferences'
import { bundledRipgrepPath } from './commands/reference/bundledSearch'
import { COMMANDS, CONTEXT_KEYS } from './commands/constants'
import { registerMiniprogramFeatures } from './plugin/miniprogramDiagnostics'

export function activate(context: ExtensionContext): void {
  configActivate()

  if (!config.disableAutoConfig) {
    autoConfig()
  }

  const formatter = new WxmlFormatter(config)
  const autoCompletionWxml = new WxmlAutoCompletion(config)
  const hoverProvider = new HoverProvider(config)
  const linkProvider = new LinkProvider(config)
  const autoCompletionPug = new PugAutoCompletion(config)
  const autoCompletionVue = new VueAutoCompletion(autoCompletionPug, autoCompletionWxml)
  const documentHighlight = new WxmlDocumentHighlight(config)
  const propDefinitionProvider = new PropDefinitionProvider(config)
  const jsonDefinitionProvider = new JsonDefinitionProvider(config)
  const navigationReferenceProvider = new NavigationReferenceProvider(config)

  const markup = unique([...config.documentSelector, 'wxml']).map(language => schemes(language))
  const pug = schemes('wxml-pug')
  const vue = schemes('vue')
  const enter = config.showSuggestionOnEnter ? ['\n'] : []

  context.subscriptions.push(
    // 注册命令
    commands.registerCommand(COMMANDS.createComponent, createMiniprogramComponent),
    commands.registerCommand(COMMANDS.createPage, createMiniprogramPage),
    commands.registerCommand(COMMANDS.findReferences, findReferences.bind(undefined, bundledRipgrepPath(context.extensionPath))),
    commands.registerCommand(COMMANDS.extractComponent, extractComponent),
    commands.registerCommand(COMMANDS.renameGroup, renameComponentGroup),

    // 给模板中的 脚本 添加特殊颜色
    new ActiveTextEditorListener(config),

    // hover 效果
    languages.registerHoverProvider([pug, vue].concat(markup), hoverProvider),

    // 添加 link
    languages.registerDocumentLinkProvider([pug].concat(markup), linkProvider),

    // 高亮匹配的标签
    languages.registerDocumentHighlightProvider(markup, documentHighlight),

    // 格式化
    languages.registerDocumentFormattingEditProvider(markup, formatter),
    languages.registerDocumentRangeFormattingEditProvider(markup, formatter),

    // DefinitionProvider
    languages.registerDefinitionProvider([pug].concat(markup), propDefinitionProvider),
    languages.registerDefinitionProvider([schemes('json'), schemes('jsonc')], jsonDefinitionProvider),
    languages.registerReferenceProvider(
      [vue].concat(markup).concat([schemes('json'), schemes('jsonc'), schemes('javascript'), schemes('typescript')]),
      navigationReferenceProvider
    ),

    // 自动补全
    languages.registerCompletionItemProvider(
      markup,
      autoCompletionWxml,
      '<',
      ' ',
      ':',
      '@',
      '.',
      '-',
      '[',
      '{',
      '"',
      "'",
      '/',
      ...enter
    ),
    languages.registerCompletionItemProvider(pug, autoCompletionPug, '\n', ' ', '(', ':', '@', '.', '-', '"', "'"),
    // trigger 需要是上两者的和
    languages.registerCompletionItemProvider(vue, autoCompletionVue, '<', ' ', ':', '@', '.', '-', '(', '"', "'")
  )

  registerMiniprogramFeatures(context)

  // 标记插件激活状态
  commands.executeCommand('setContext', CONTEXT_KEYS.init, true);
}

export function deactivate(): void {
  configDeactivate()
}

function autoConfig() {
  const c = workspace.getConfiguration()
  const updates: { key: string; map: any }[] = [
    {
      key: 'files.associations',
      map: {
        '*.cjson': 'jsonc',
        '*.wxss': 'css',
        '*.wxs': 'javascript',
      },
    },
    {
      key: 'emmet.includeLanguages',
      map: {
        wxml: 'html',
      },
    },
  ]

  updates.forEach(({ key, map }) => {
    const oldMap = c.get(key, {}) as any
    const appendMap: any = {}
    Object.keys(map).forEach(k => {
      if (!oldMap.hasOwnProperty(k)) appendMap[k] = map[k]
    })
    if (Object.keys(appendMap).length) {
      c.update(key, { ...oldMap, ...appendMap }, true)
    }
  })

  c.update('minapp-vscode.disableAutoConfig', true, true)
}

export function schemes(key: string): any {
  return { scheme: 'file', language: key }
}

function unique(items: string[]): string[] {
  return [...new Set(items)]
}
