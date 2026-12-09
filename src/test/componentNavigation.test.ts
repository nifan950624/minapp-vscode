/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as assert from 'assert'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { createNodeFs, FsLike } from '../commands/reference/fsLike'
import { closingTagName, findComponentWxml, findTagJsonSpan, SourceSpan } from '../plugin/componentNavigation'
import { findComponentTagSpans } from '../plugin/componentTagUsage'

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

function spanText(span: SourceSpan, disk: FsLike): string {
  const content = disk.readFile(span.file) || ''
  const lines = content.split(/\r?\n/)
  const line = lines[span.line] || ''
  return span.line === span.endLine ? line.slice(span.character, span.endCharacter) : line.slice(span.character)
}

function at(file: string, needle: string): number {
  const content = fs.readFileSync(file, 'utf8')
  const offset = content.indexOf(needle)
  assert.ok(offset >= 0, needle)
  return offset
}

describe('component navigation', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'minapp-navigation-'))
  const mini = path.join(root, 'mini')
  let disk: FsLike

  const entryJson = path.join(mini, 'pages/entry/index.json')
  const entryWxml = path.join(mini, 'pages/entry/index.wxml')
  const plainWxml = path.join(mini, 'pages/plain/index.wxml')
  const plainJson = path.join(mini, 'pages/plain/index.json')
  const otherJson = path.join(mini, 'pages/other/index.json')
  const otherWxml = path.join(mini, 'pages/other/index.wxml')
  const outsideWxml = path.join(root, 'outside/index.wxml')
  const appJson = path.join(mini, 'app.json')
  const cellWxml = path.join(mini, 'pages/entry/components/cell/index.wxml')
  const localWxml = path.join(mini, 'pages/entry/local/index.wxml')
  const navWxml = path.join(mini, 'pages/entry/nav/index.wxml')
  const realBtn = path.join(mini, 'components/btn/index.wxml')
  const npmWxml = path.join(mini, 'miniprogram_npm/@demo/ui/button/index.wxml')

  before(() => {
    write(path.join(root, 'project.config.json'), '{ "miniprogramRoot": "mini/" }\n')
    write(path.join(root, 'app.json'), '{ "usingComponents": { "stray": "/stray/index" } }\n')
    write(path.join(root, 'components/btn/index.wxml'), '<view>decoy</view>\n')
    write(appJson, `{
      "pages": ["pages/entry/index"],
      "usingComponents": {
        "btn": "/components/btn/index",
        "ui-btn": "@demo/ui/button/index"
      }
    }\n`)
    write(realBtn, '<view>real-btn</view>\n')
    write(npmWxml, '<view>npm</view>\n')
    write(entryWxml, '<cell /><ui-btn /><nav-bar /><btn />\n')
    write(entryJson, `{
      // keep
      "desc": "usingComponents }: \\"fake\\"",
      "other": { "usingComponents": { "nested": "./nope/index" } },
      "usingComponents": {
        /* name */ "cell": "./components/cell/index",
        "ui-btn": "./local/index",
        "nav-bar": "./nav/index",
      },
    }\n`)
    write(cellWxml, '<view>cell</view>\n')
    write(localWxml, '<view>local</view>\n')
    write(navWxml, '<view>nav</view>\n')
    write(plainWxml, '<ui-btn /><btn />\n')
    write(plainJson, '{ "navigationBarTitleText": "Hi" }\n')
    write(otherWxml, '<cell />\n')
    write(otherJson, '{ "usingComponents": { "cell": "../entry/components/cell/index" } }\n')
    write(outsideWxml, '<btn /><stray />\n')
    disk = createNodeFs()
  })

  after(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('opens the usingComponents key from a wxml tag', () => {
    const span = findTagJsonSpan(entryWxml, 'cell', [], disk, [root])
    assert.ok(span)
    assert.strictEqual(span && span.file, path.normalize(entryJson))
    assert.strictEqual(span && spanText(span, disk), 'cell')
  })

  it('page registration wins over app.json', () => {
    const span = findTagJsonSpan(entryWxml, 'ui-btn', [], disk, [root])
    assert.ok(span)
    assert.strictEqual(span && span.file, path.normalize(entryJson))
  })

  it('falls through to app.json inside miniprogramRoot', () => {
    const span = findTagJsonSpan(outsideWxml, 'btn', [], disk, [root])
    assert.ok(span)
    assert.strictEqual(span && span.file, path.normalize(appJson))
    assert.strictEqual(span && spanText(span, disk), 'btn')
    assert.strictEqual(findTagJsonSpan(outsideWxml, 'stray', [], disk, [root]), undefined)
    assert.strictEqual(findTagJsonSpan(entryWxml, 'Cell', [], disk, [root]), undefined)
    assert.strictEqual(findTagJsonSpan(entryWxml, 'view', [], disk, [root]), undefined)
    assert.strictEqual(findTagJsonSpan(entryWxml, 'nested', [], disk, [root]), undefined)
  })

  it('opens wxml tags from the json key and the component wxml from the path', () => {
    const content = fs.readFileSync(entryJson, 'utf8')
    const keyAt = at(entryJson, '"cell"')
    const fromKey = findComponentTagSpans(entryJson, content, keyAt, [], disk, [root])
    const fromQuote = findComponentTagSpans(entryJson, content, keyAt + '"cell"'.length - 1, [], disk, [root])
    assert.strictEqual(fromKey.length, 1)
    assert.strictEqual(fromKey[0] && fromKey[0].file, path.normalize(entryWxml))
    assert.strictEqual(fromKey[0] && spanText(fromKey[0], disk), 'cell')
    assert.deepStrictEqual(fromQuote, fromKey)
    assert.strictEqual(findComponentWxml(entryJson, content, keyAt, [], disk, [root]), undefined)
    assert.strictEqual(
      findComponentWxml(entryJson, content, at(entryJson, './components/cell/index'), [], disk, [root]),
      path.normalize(cellWxml)
    )
    assert.strictEqual(
      findComponentWxml(entryJson, content, at(entryJson, './local/index'), [], disk, [root]),
      path.normalize(localWxml)
    )
    assert.strictEqual(
      findComponentWxml(entryJson, content, at(entryJson, './nav/index'), [], disk, [root]),
      path.normalize(navWxml)
    )
  })

  it('opens each opening tag and skips comments, closing tags and unused keys', () => {
    const dir = path.join(mini, 'pages/pair')
    const json = path.join(dir, 'index.json')
    const wxml = path.join(dir, 'index.wxml')
    write(json, '{ "usingComponents": { "card": "./card/index", "ghost": "./card/index" } }\n')
    write(wxml, '<card /><!-- <card /> --><card></card>\n')
    write(path.join(dir, 'card/index.wxml'), '<view />\n')
    const content = fs.readFileSync(json, 'utf8')
    const spans = findComponentTagSpans(json, content, at(json, '"card"'), [], disk, [root])
    assert.deepStrictEqual(spans.map(span => spanText(span, disk)), ['card', 'card'])
    assert.ok(spans.every(span => span.file === path.normalize(wxml)))
    assert.ok(spans[0] && spans[1] && spans[0].character < spans[1].character)
    assert.deepStrictEqual(findComponentTagSpans(json, content, at(json, '"ghost"'), [], disk, [root]), [])
    assert.strictEqual(
      findComponentWxml(json, content, at(json, './card/index'), [], disk, [root]),
      path.normalize(path.join(dir, 'card/index.wxml'))
    )
  })

  it('opens global component tags and skips a page override', () => {
    const content = fs.readFileSync(appJson, 'utf8')
    const btn = findComponentTagSpans(appJson, content, at(appJson, '"btn"'), [], disk, [root])
    assert.deepStrictEqual(btn.map(span => span.file), [
      path.normalize(outsideWxml),
      path.normalize(entryWxml),
      path.normalize(plainWxml),
    ].sort())
    assert.ok(btn.every(span => spanText(span, disk) === 'btn'))
    const ui = findComponentTagSpans(appJson, content, at(appJson, '"ui-btn"'), [], disk, [root])
    assert.deepStrictEqual(ui.map(span => span.file), [path.normalize(plainWxml)])
    assert.strictEqual(ui[0] && spanText(ui[0], disk), 'ui-btn')
  })

  it('resolves absolute paths from miniprogramRoot and npm from app.json', () => {
    const content = fs.readFileSync(appJson, 'utf8')
    assert.strictEqual(
      findComponentWxml(appJson, content, at(appJson, '/components/btn/index'), [], disk, [root]),
      path.normalize(realBtn)
    )
    assert.strictEqual(
      findComponentWxml(appJson, content, at(appJson, '@demo/ui/button/index'), [], disk, [root]),
      path.normalize(npmWxml)
    )
    assert.strictEqual(findComponentWxml(appJson, content, at(appJson, 'pages/entry/index'), [], disk, [root]), undefined)
    const pluginJson = '{ "usingComponents": { "p": "plugin://chat/comp" } }'
    assert.strictEqual(
      findComponentWxml(appJson, pluginJson, pluginJson.indexOf('plugin://'), [], disk, [root]),
      undefined
    )
  })

  it('resolves a relative component path and ignores unrelated json strings', () => {
    const content = fs.readFileSync(otherJson, 'utf8')
    assert.strictEqual(
      findComponentWxml(otherJson, content, at(otherJson, '../entry/components/cell/index'), [], disk, [root]),
      path.normalize(cellWxml)
    )
    const plain = fs.readFileSync(plainJson, 'utf8')
    assert.strictEqual(findComponentWxml(plainJson, plain, at(plainJson, 'Hi'), [], disk, [root]), undefined)
    const globalBtn = findTagJsonSpan(plainWxml, 'btn', [], disk, [root])
    assert.ok(globalBtn)
    assert.strictEqual(globalBtn && globalBtn.file, path.normalize(appJson))
  })

  it('does not walk outside the workspace for app.json', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'minapp-navigation-parent-'))
    const proj = path.join(parent, 'proj')
    const page = path.join(proj, 'pages/index.wxml')
    write(path.join(parent, 'app.json'), '{ "usingComponents": { "outside": "./out/index" } }\n')
    write(path.join(parent, 'out/index.wxml'), '<view />\n')
    write(path.join(proj, 'app.json'), '{ "usingComponents": { "inside": "./in/index" } }\n')
    write(path.join(proj, 'in/index.wxml'), '<view />\n')
    write(page, '<outside /><inside />\n')
    write(path.join(proj, 'pages/index.json'), '{}\n')
    const localDisk = createNodeFs()
    assert.strictEqual(findTagJsonSpan(page, 'outside', [], localDisk, [proj]), undefined)
    const inside = findTagJsonSpan(page, 'inside', [], localDisk, [proj])
    assert.ok(inside)
    assert.strictEqual(inside && inside.file, path.normalize(path.join(proj, 'app.json')))
    fs.rmSync(parent, { recursive: true, force: true })
  })

  it('reads closing tag names', () => {
    assert.strictEqual(closingTagName('</nav-bar>', 3), 'nav-bar')
    assert.strictEqual(closingTagName('</nav-bar>', 10), 'nav-bar')
    assert.strictEqual(closingTagName('<nav-bar>', 2), undefined)
    assert.strictEqual(closingTagName('</1bad>', 3), undefined)
    assert.strictEqual(closingTagName('  </cell> ', 6), 'cell')
  })
})
