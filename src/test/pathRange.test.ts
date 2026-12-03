/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as assert from 'assert'
import { quotedInnerRange } from '../plugin/pathRange'
import { wxsSrcValueRange } from '../plugin/wxsNavigation'

function slice(content: string, range: { start: number; end: number } | undefined): string {
  assert.ok(range)
  return content.slice(range.start, range.end)
}

describe('path hover range', () => {
  const json = [
    '"usingComponents": {',
    '  "cmp-undone-order": "../../../undone-orders/components/order-list/index",',
    '  "cmp-takecar-full-screen": "../async-takecar-full-screen/index"',
    '}',
  ].join('\n')

  it('covers a whole component path, including hyphens and slashes', () => {
    const path = '../../../undone-orders/components/order-list/index'
    const hyphen = json.indexOf('order-list') + 'order'.length
    assert.strictEqual(slice(json, quotedInnerRange(json, hyphen)), path)
    assert.strictEqual(slice(json, quotedInnerRange(json, json.indexOf('../async'))), '../async-takecar-full-screen/index')
  })

  it('keeps a hyphenated component name as one token', () => {
    const nameAt = json.indexOf('cmp-undone-order') + 4
    assert.strictEqual(slice(json, quotedInnerRange(json, nameAt)), 'cmp-undone-order')
  })

  it('covers a wxs src path as one range', () => {
    const wxml = '<wxs module="Const" src="../../actions/order/const.wxs"/>'
    const atSlash = wxml.indexOf('actions')
    const atDot = wxml.indexOf('.wxs')
    assert.strictEqual(slice(wxml, wxsSrcValueRange(wxml, atSlash)), '../../actions/order/const.wxs')
    assert.strictEqual(slice(wxml, wxsSrcValueRange(wxml, atDot)), '../../actions/order/const.wxs')
    assert.strictEqual(wxsSrcValueRange(wxml, wxml.indexOf('Const')), undefined)
  })

  it('covers a hyphenated relative src', () => {
    const wxml = '<wxs module="Const" src="../async-takecar-full-screen/index"/>'
    const hyphen = wxml.indexOf('takecar-full') + 'takecar'.length
    assert.strictEqual(slice(wxml, wxsSrcValueRange(wxml, hyphen)), '../async-takecar-full-screen/index')
  })
})
