/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as fs from 'fs'
import * as path from 'path'
import {
  CodeAction,
  CodeActionContext,
  CodeActionKind,
  CodeActionProvider,
  Diagnostic,
  DiagnosticCollection,
  DiagnosticSeverity,
  ExtensionContext,
  languages,
  Position,
  Range,
  TextDocument,
  Uri,
  workspace,
  WorkspaceEdit,
} from 'vscode'
import { COMMANDS } from '../commands/constants'
import { createNodeFs } from '../commands/reference/fsLike'
import { findMiniProgramRoot, navigationRoots } from './componentNavigation'
import { appStyleFile, scriptFile, styleFile } from './groupFiles'
import { collectPathIssues, PathIssue } from './pathDiagnostics'
import { insertEventHandler } from './scriptEdit'
import { appendSelector, hasSelector } from './styleEdit'
import { classTokenAt, eventAt } from './wxmlCursor'

const SELECTOR = [
  { language: 'wxml', scheme: 'file' },
  { language: 'css', scheme: 'file' },
  { language: 'less', scheme: 'file' },
  { language: 'scss', scheme: 'file' },
]

export function registerMiniprogramFeatures(context: ExtensionContext): void {
  const diagnostics = languages.createDiagnosticCollection('minapp-vscode')
  const timers = new Map<string, NodeJS.Timeout>()
  const refresh = (document: TextDocument) => schedule(document, diagnostics, timers)
  context.subscriptions.push(
    diagnostics,
    languages.registerCodeActionsProvider(SELECTOR, new MiniprogramCodeActions(), {
      providedCodeActionKinds: MiniprogramCodeActions.providedCodeActionKinds,
    }),
    workspace.onDidOpenTextDocument(refresh),
    workspace.onDidChangeTextDocument(event => refresh(event.document)),
    workspace.onDidCloseTextDocument(document => {
      diagnostics.delete(document.uri)
      const timer = timers.get(document.uri.toString())
      if (timer) clearTimeout(timer)
    })
  )
  for (const document of workspace.textDocuments) refresh(document)
}

function schedule(document: TextDocument, diagnostics: DiagnosticCollection, timers: Map<string, NodeJS.Timeout>): void {
  if (!supported(document) || document.getText().length > 500_000) return
  const key = document.uri.toString()
  const previous = timers.get(key)
  if (previous) clearTimeout(previous)
  const version = document.version
  timers.set(key, setTimeout(() => {
    timers.delete(key)
    const current = workspace.textDocuments.find(item => item.uri.toString() === key)
    if (!current || current.version !== version) return
    publish(current, diagnostics)
  }, 200))
}

function publish(document: TextDocument, diagnostics: DiagnosticCollection): void {
  const disk = createNodeFs()
  const file = document.uri.fsPath
  const roots = workspaceRoots(file)
  const mini = findMiniProgramRoot(file, roots, disk, roots)
  const resolveRoots = navigationRoots(file, roots, disk, roots)
  const issues = collectPathIssues(file, document.getText(), mini ? [mini] : resolveRoots, disk)
  diagnostics.set(document.uri, issues.map(issue => toDiagnostic(document, issue)))
}

class MiniprogramCodeActions implements CodeActionProvider {
  public static readonly providedCodeActionKinds = [CodeActionKind.QuickFix, CodeActionKind.RefactorExtract]

  provideCodeActions(document: TextDocument, range: Range, context: CodeActionContext): CodeAction[] {
    const actions: CodeAction[] = []
    for (const diagnostic of context.diagnostics) {
      if (diagnostic.source !== 'minapp-vscode') continue
      if (diagnostic.code === 'redundant-app-style') actions.push(deleteImport(document, diagnostic))
    }
    if (document.languageId === 'wxml' || isMarkup(document.uri.fsPath)) {
      actions.push(...editActions(document, range))
      if (!range.isEmpty && document.getText(range).trim()) actions.push(extractAction())
    }
    return actions
  }
}

function editActions(document: TextDocument, range: Range): CodeAction[] {
  const content = document.getText()
  const offset = document.offsetAt(range.start)
  const actions: CodeAction[] = []
  const event = eventAt(content, offset)
  if (event) {
    const disk = createNodeFs()
    const script = scriptFile(document.uri.fsPath, disk)
    if (script) {
      const source = textOf(script)
      const edit = insertEventHandler(source, event.name)
      if (edit) actions.push(scriptAction(event, script, source, edit.text, edit.offset))
    }
  }
  const token = classTokenAt(content, offset)
  if (token) {
    const disk = createNodeFs()
    const style = styleFile(document.uri.fsPath, disk)
    if (style) actions.push(...selectorActions('在组件样式中创建选择器', style, token.selector))
    const roots = workspaceRoots(document.uri.fsPath)
    const mini = findMiniProgramRoot(document.uri.fsPath, roots, disk, roots)
    if (mini) {
      const app = appStyleFile(mini, disk)
      if (app) actions.push(...selectorActions('在全局样式中创建选择器', app, token.selector))
    }
  }
  return actions.filter((item): item is CodeAction => Boolean(item))
}

function selectorActions(title: string, file: string, selector: string): CodeAction[] {
  const source = textOf(file)
  if (hasSelector(source, selector)) return []
  const next = appendSelector(source, selector)
  if (!next) return []
  const action = new CodeAction(title, CodeActionKind.QuickFix)
  action.edit = wholeFileEdit(file, source, next)
  return [action]
}

function scriptAction(event: { name: string; start: number; end: number }, file: string, source: string, next: string, offset: number): CodeAction {
  const action = new CodeAction(`创建事件处理函数 ${event.name}`, CodeActionKind.QuickFix)
  action.edit = wholeFileEdit(file, source, next)
  action.isPreferred = true
  const position = positionAt(next, offset)
  action.command = {
    command: 'vscode.open',
    title: '打开脚本',
    arguments: [Uri.file(file), { selection: new Range(position, position) }],
  }
  return action
}

function deleteImport(document: TextDocument, diagnostic: Diagnostic): CodeAction {
  const action = new CodeAction('删除全局样式导入', CodeActionKind.QuickFix)
  action.diagnostics = [diagnostic]
  action.isPreferred = true
  action.edit = new WorkspaceEdit()
  const statement = diagnostic.relatedInformation?.[0]?.location.range || diagnostic.range
  action.edit.delete(document.uri, statement)
  return action
}

function toDiagnostic(document: TextDocument, issue: PathIssue): Diagnostic {
  const diagnostic = new Diagnostic(new Range(document.positionAt(issue.start), document.positionAt(issue.end)), issue.message, issue.code === 'redundant-app-style' ? DiagnosticSeverity.Warning : DiagnosticSeverity.Error)
  diagnostic.source = 'minapp-vscode'
  diagnostic.code = issue.code
  if (issue.code === 'redundant-app-style') {
    diagnostic.relatedInformation = [{
      location: { uri: document.uri, range: new Range(document.positionAt(issue.statementStart), document.positionAt(issue.statementEnd)) },
      message: '删除这一行导入',
    }]
  }
  return diagnostic
}

function extractAction(): CodeAction {
  const action = new CodeAction('提取为自定义组件', CodeActionKind.RefactorExtract)
  action.command = { command: COMMANDS.extractComponent, title: '提取为自定义组件' }
  return action
}

function wholeFileEdit(file: string, current: string, next: string): WorkspaceEdit {
  const edit = new WorkspaceEdit()
  const uri = Uri.file(file)
  const open = workspace.textDocuments.find(doc => path.normalize(doc.uri.fsPath) === path.normalize(file))
  const range = open
    ? new Range(open.positionAt(0), open.positionAt(current.length))
    : new Range(new Position(0, 0), positionAt(current, current.length))
  edit.replace(uri, range, next)
  return edit
}

function textOf(file: string): string {
  const open = workspace.textDocuments.find(doc => path.normalize(doc.uri.fsPath) === path.normalize(file))
  if (open) return open.getText()
  return fs.readFileSync(file, 'utf8')
}

function positionAt(content: string, offset: number): Position {
  let line = 0
  let character = 0
  const end = Math.min(offset, content.length)
  for (let index = 0; index < end; index++) {
    if (content[index] === '\n') {
      line += 1
      character = 0
    } else if (content[index] !== '\r') character += 1
  }
  return new Position(line, character)
}

function supported(document: TextDocument): boolean {
  if (document.uri.scheme !== 'file') return false
  if (document.languageId === 'wxml') return true
  return isMarkup(document.uri.fsPath) || isStyle(document.uri.fsPath)
}

function isMarkup(file: string): boolean {
  const ext = path.extname(file).toLowerCase()
  return ext === '.wxml'
}

function isStyle(file: string): boolean {
  const ext = path.extname(file).toLowerCase()
  return ext === '.wxss' || ext === '.less' || ext === '.scss' || ext === '.css'
}

function workspaceRoots(file: string): string[] {
  const folder = workspace.getWorkspaceFolder(Uri.file(file))
  if (folder) return [folder.uri.fsPath]
  const folders = workspace.workspaceFolders?.map(item => item.uri.fsPath) || []
  return folders.length ? folders : [path.dirname(file)]
}
