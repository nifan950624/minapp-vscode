/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as assert from 'assert'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { createNodeFs, FsLike } from '../commands/reference/fsLike'
import { SourceSpan } from '../plugin/componentNavigation'
import { findWxsDefinition } from '../plugin/wxsNavigation'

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

describe('wxs navigation', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'minapp-wxs-'))
  const mini = path.join(root, 'mini')
  const page = path.join(mini, 'pages/order/index.wxml')
  const util = path.join(mini, 'pages/order/util.wxs')
  const absolute = path.join(mini, 'utils/util.wxs')
  const decoy = path.join(root, 'utils/util.wxs')
  let disk: FsLike

  before(() => {
    write(path.join(root, 'project.config.json'), '{ "miniprogramRoot": "mini/" }\n')
    write(decoy, 'function showCouponSell() { return false }\n')
    write(util, [
      'function showCouponSell(orderInfo) {',
      '  return true',
      '}',
      'module.exports = {',
      '  showCouponSell: showCouponSell',
      '}',
      '',
    ].join('\n'))
    write(absolute, [
      'module.exports = {',
      '  showCouponSell: function (orderInfo) {',
      '    return true',
      '  }',
      '}',
      '',
    ].join('\n'))
    write(page, [
      '<wxs module="util" src="./util.wxs"/>',
      '<wxs module="abs" src="/utils/util.wxs"/>',
      '<!-- <wxs module="util" src="./missing.wxs"/> -->',
      '<view wx:if="{{util.showCouponSell(orderInfo)}}" />',
      '<view>{{abs.showCouponSell(orderInfo)}}</view>',
      '<view>{{orderInfo.orderState}}</view>',
      '',
    ].join('\n'))
    disk = createNodeFs()
  })

  function at(needle: string, from = 0): number {
    const content = fs.readFileSync(page, 'utf8')
    const offset = content.indexOf(needle, from)
    assert.ok(offset >= 0, needle)
    return offset
  }

  function locate(offset: number, file = page): SourceSpan | null | undefined {
    const content = fs.readFileSync(file, 'utf8')
    return findWxsDefinition(file, content, offset, [root], disk, [root])
  }

  it('src opens the relative wxs file', () => {
    const value = locate(at('./util.wxs') + 2)
    const name = locate(at('src="./util.wxs"'))
    assert.ok(value && name)
    assert.strictEqual(value && value.file, path.normalize(util))
    assert.strictEqual(name && name.file, path.normalize(util))
  })

  it('absolute src stays inside miniprogramRoot', () => {
    const span = locate(at('/utils/util.wxs') + 1)
    assert.ok(span)
    assert.strictEqual(span && span.file, path.normalize(absolute))
  })

  it('module.member jumps to the function, not the export alias', () => {
    const span = locate(at('util.showCouponSell') + 'util.'.length)
    assert.ok(span)
    assert.strictEqual(span && span.file, path.normalize(util))
    assert.strictEqual(spanText(span as SourceSpan, disk), 'showCouponSell')
    assert.strictEqual(span && span.line, 0)
  })

  it('object function jumps to the key', () => {
    const span = locate(at('abs.showCouponSell') + 'abs.'.length)
    assert.ok(span)
    assert.strictEqual(span && span.file, path.normalize(absolute))
    assert.strictEqual(spanText(span as SourceSpan, disk), 'showCouponSell')
    assert.ok((disk.readFile(absolute) || '').split(/\r?\n/)[span ? span.line : -1].includes('function'))
  })

  it('inline wxs jumps inside the same wxml', () => {
    const inline = path.join(mini, 'pages/order/inline.wxml')
    write(inline, [
      '<wxs module="util">',
      'var showCouponSell = function (orderInfo) { return true }',
      'module.exports.showCouponSell = showCouponSell',
      '</wxs>',
      '<view wx:if="{{util.showCouponSell(orderInfo)}}" />',
      '',
    ].join('\n'))
    const content = fs.readFileSync(inline, 'utf8')
    const span = findWxsDefinition(inline, content, content.indexOf('util.showCouponSell') + 5, [root], disk, [root])
    assert.ok(span)
    assert.strictEqual(span && span.file, path.normalize(inline))
    assert.strictEqual(spanText(span as SourceSpan, disk), 'showCouponSell')
    assert.ok((content.split(/\r?\n/)[span ? span.line : -1] || '').includes('var showCouponSell'))
  })

  it('data paths and commented modules are left alone', () => {
    assert.strictEqual(locate(at('orderInfo.orderState') + 1), undefined)
    assert.strictEqual(locate(at('missing.wxs')), undefined)
  })

  it('jumps to a wxs call used as an argument', () => {
    const content = [
      '<wxs module="util" src="./util.wxs"/>',
      '<wxs module="abs" src="/utils/util.wxs"/>',
      '<view>{{util.showCouponSell(abs.showCouponSell(orderInfo.name))}}</view>',
      '',
    ].join('\n')
    const offset = content.lastIndexOf('showCouponSell')
    const span = findWxsDefinition(page, content, offset, [root], disk, [root])
    assert.ok(span)
    assert.strictEqual(span && span.file, path.normalize(absolute))
    assert.strictEqual(spanText(span as SourceSpan, disk), 'showCouponSell')
  })

  it('a known module with no such member is claimed', () => {
    const content = fs.readFileSync(page, 'utf8').replace('orderInfo.orderState', 'util.missing')
    const offset = content.indexOf('util.missing') + 5
    assert.strictEqual(findWxsDefinition(page, content, offset, [root], disk, [root]), null)
  })

  it('a missing member used as an argument does not block the argument', () => {
    const content = [
      '<wxs module="util" src="./util.wxs"/>',
      '<view>{{util.showCouponSell(util.missing)}}</view>',
      '',
    ].join('\n')
    const offset = content.indexOf('util.missing') + 5
    assert.strictEqual(findWxsDefinition(page, content, offset, [root], disk, [root]), undefined)
    const call = content.indexOf('showCouponSell')
    const span = findWxsDefinition(page, content, call, [root], disk, [root])
    assert.ok(span)
    assert.strictEqual(spanText(span as SourceSpan, disk), 'showCouponSell')
  })
})
