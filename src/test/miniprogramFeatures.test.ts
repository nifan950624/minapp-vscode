/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as assert from 'assert'
import * as path from 'path'
import { FsLike } from '../commands/reference/fsLike'
import { planMove, planRename, scriptTemplate } from '../plugin/groupFiles'
import { insertPagePath, insertUsingComponent } from '../plugin/jsonText'
import { collectPathIssues } from '../plugin/pathDiagnostics'
import { rewriteText } from '../plugin/relocate'
import { insertEventHandler } from '../plugin/scriptEdit'
import { appendSelector, hasSelector } from '../plugin/styleEdit'

function memory(files: { [file: string]: string }): FsLike {
  const map = new Map(Object.entries(files).map(([file, text]) => [path.normalize(file), text]))
  return {
    isFile: file => map.has(path.normalize(file)),
    isDirectory(file) {
      const dir = path.normalize(file)
      if (map.has(dir)) return false
      const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep
      for (const key of map.keys()) if (key.startsWith(prefix)) return true
      return false
    },
    readFile: file => map.get(path.normalize(file)),
  }
}

describe('miniprogram scaffold', () => {
  it('registers a page once and keeps comments', () => {
    const source = '{\n  // keep\n  "pages": [\n    "pages/a/index"\n  ]\n}\n'
    const once = insertPagePath(source, 'pages/b/index')
    assert.ok(once.includes('pages/b/index'))
    assert.ok(once.includes('// keep'))
    assert.strictEqual(insertPagePath(once, 'pages/b/index'), once)
    const created = insertPagePath('{\n  "window": {}\n}\n', 'pages/a/index')
    assert.ok(created.includes('"pages"'))
    assert.ok(created.includes('pages/a/index'))
  })

  it('registers a component path', () => {
    const source = '{\n  "component": true\n}\n'
    const next = insertUsingComponent(source, 'card', './card')
    assert.ok(next.includes('"usingComponents"'))
    assert.ok(next.includes('"./card"'))
    const again = insertUsingComponent(next, 'card', './card')
    assert.strictEqual(again, next)
    const appended = insertUsingComponent('{\n  "usingComponents": {\n    "a": "./a"\n  }\n}\n', 'b', './b')
    assert.ok(appended.includes('"./a"'))
    assert.ok(appended.includes('"./b"'))
    JSON.parse(appended)
    JSON.parse(next)
  })
})

describe('script and style edits', () => {
  it('creates a component event handler once', () => {
    const source = scriptTemplate('Component')
    const next = insertEventHandler(source, 'onTap')
    assert.ok(next)
    assert.ok(next.text.includes('onTap()'))
    assert.strictEqual(insertEventHandler(next.text, 'onTap'), undefined)
    assert.strictEqual(next.text.slice(next.offset, next.offset + 5), 'onTap')
  })

  it('creates a page event handler beside onLoad', () => {
    const next = insertEventHandler(scriptTemplate('Page'), 'onShare')
    assert.ok(next)
    assert.ok(next.text.includes('onLoad'))
    assert.ok(next.text.includes('onShare()'))
    assert.doesNotThrow(() => Function(next.text))
  })

  it('appends a missing class selector', () => {
    assert.strictEqual(hasSelector('.card {}\n', '.card'), true)
    const next = appendSelector('.old {}\n', '.card')
    assert.ok(next && next.includes('.card {'))
    assert.strictEqual(appendSelector(next || '', '.card'), undefined)
  })
})

describe('component rename and move', () => {
  const root = path.join('/repo', 'mini')
  const card = path.join(root, 'components/card/index.wxml')
  const cardJs = path.join(root, 'components/card/index.js')
  const page = path.join(root, 'pages/entry/index.json')
  const app = path.join(root, 'app.json')

  function disk(): FsLike {
    return memory({
      [path.join(root, 'app.json')]: '{ "pages": ["pages/entry/index"] }\n',
      [card]: '<view class="card" />\n',
      [cardJs]: 'Component({ methods: {} })\n',
      [path.join(root, 'components/card/index.json')]: '{ "component": true }\n',
      [path.join(root, 'components/card/index.wxss')]: '.card {}\n',
      [page]: '{ "usingComponents": { "card": "/components/card/index", "rel": "./../../components/card/index" } }\n',
      [path.join(root, 'pages/entry/index.wxml')]: '<import src="../../components/card/index.wxml" />\n',
    })
  }

  it('rewrites absolute, relative and page paths after a directory rename', () => {
    const fsLike = disk()
    const moves = planRename(card, 'panel', fsLike, () => [
      card, cardJs,
      path.join(root, 'components/card/index.json'),
      path.join(root, 'components/card/index.wxss'),
    ])
    assert.ok(moves && moves.length === 4)
    assert.ok(moves.some(move => move.to.endsWith(path.join('components', 'panel', 'index.wxml'))))
    const json = rewriteText(fsLike.readFile(page) || '', page, page, [root], fsLike, moves)
    assert.ok(json.includes('"/components/panel/index"'))
    assert.ok(json.includes('"../../components/panel/index"'))
    const wxml = rewriteText(fsLike.readFile(path.join(root, 'pages/entry/index.wxml')) || '', path.join(root, 'pages/entry/index.wxml'), path.join(root, 'pages/entry/index.wxml'), [root], fsLike, moves)
    assert.ok(wxml.includes('../../components/panel/index.wxml'))
    const pages = rewriteText('{ "pages": ["pages/entry/index"] }\n', app, app, [root], fsLike, planRename(path.join(root, 'pages/entry/index.wxml'), 'home', memory({
      [path.join(root, 'pages/entry/index.wxml')]: '<view />\n',
      [path.join(root, 'pages/entry/index.js')]: '',
      [path.join(root, 'pages/entry/index.json')]: '{}',
    }), () => [
      path.join(root, 'pages/entry/index.wxml'),
      path.join(root, 'pages/entry/index.js'),
      path.join(root, 'pages/entry/index.json'),
    ]) || [])
    assert.ok(pages.includes('pages/home/index'))
  })

  it('plans a folder move and refuses to move into itself', () => {
    const widgets = path.join(root, 'widgets/keep.txt')
    const fsLike = memory({
      [card]: '<view />\n',
      [cardJs]: '',
      [widgets]: '',
      [path.join(root, 'components/card/inner/keep.txt')]: '',
    })
    const moves = planMove(card, path.join(root, 'widgets'), fsLike, () => [card, cardJs])
    assert.ok(moves && moves[0].to.includes(path.join('widgets', 'card', 'index.wxml')))
    assert.strictEqual(planMove(card, path.join(root, 'components/card/inner'), fsLike, () => [card]), undefined)
  })
})

describe('path diagnostics', () => {
  const root = path.join('/repo', 'mini')

  it('flags a missing import and a redundant app style', () => {
    const page = path.join(root, 'pages/a/index.wxml')
    const style = path.join(root, 'pages/a/index.wxss')
    const fsLike = memory({
      [path.join(root, 'app.wxss')]: '.g {}\n',
      [page]: '<import src="./missing.wxml" />\n<include src="" />\n<import src="./ok.js" />\n',
      [path.join(root, 'pages/a/ok.js')]: 'module.exports = {}\n',
      [style]: '@import "../../app.wxss";\n@import "./missing.wxss";\n',
    })
    const markup = collectPathIssues(page, fsLike.readFile(page) || '', [root], fsLike)
    assert.ok(markup.some(issue => issue.code === 'invalid-path' && issue.message === '路径无效'))
    assert.ok(markup.some(issue => issue.code === 'empty-path'))
    assert.ok(markup.some(issue => issue.code === 'wrong-file-type'))
    const styles = collectPathIssues(style, fsLike.readFile(style) || '', [root], fsLike)
    assert.ok(styles.some(issue => issue.code === 'redundant-app-style'))
    assert.ok(styles.some(issue => issue.code === 'invalid-path'))
  })
})
