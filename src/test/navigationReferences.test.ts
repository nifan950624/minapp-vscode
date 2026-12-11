/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as assert from 'assert'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { createNodeFs, FsLike } from '../commands/reference/fsLike'
import { collectReferences, ReferenceSpan } from '../plugin/navigationReferences'

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

describe('navigation references', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'minapp-refs-'))
  const mini = path.join(root, 'mini')
  let disk: FsLike

  const couponWxml = path.join(mini, 'components/coupon/index.wxml')
  const couponJs = path.join(mini, 'components/coupon/index.js')
  const couponWxs = path.join(mini, 'components/coupon/util.wxs')
  const decoyWxml = path.join(mini, 'components/decoy/index.wxml')
  const pageAWxml = path.join(mini, 'pages/a/index.wxml')
  const pageAJson = path.join(mini, 'pages/a/index.json')
  const pageBWxml = path.join(mini, 'pages/b/index.wxml')
  const pageBJson = path.join(mini, 'pages/b/index.json')
  const pageCWxml = path.join(mini, 'pages/c/index.wxml')
  const pageDWxml = path.join(mini, 'pages/d/index.wxml')
  const pageDTs = path.join(mini, 'pages/d/index.ts')
  const pageEWxml = path.join(mini, 'pages/e/index.wxml')
  const priceWxs = path.join(mini, 'wxs/price.wxs')
  const pagePWxs = path.join(mini, 'pages/p/index.wxs')
  const pagePWxml = path.join(mini, 'pages/p/index.wxml')
  const pageQWxml = path.join(mini, 'pages/q/index.wxml')
  const pageRWxs = path.join(mini, 'pages/r/index.wxs')
  const pageRWxml = path.join(mini, 'pages/r/index.wxml')

  before(() => {
    write(path.join(root, 'project.config.json'), '{ "miniprogramRoot": "mini/" }\n')
    write(path.join(mini, 'app.json'), '{ "usingComponents": { "cmp-coupon": "/components/decoy/index" } }\n')
    write(couponWxml, '<view>coupon</view>\n')
    write(decoyWxml, '<view>decoy</view>\n')
    write(couponJs, `Component({
      properties: {
        isTrip: Boolean,
        from: String,
      },
      methods: {
        isTrip() {}
      }
    })\n`)
    write(couponWxs, `function showCouponSell(orderInfo) {
      return orderInfo
    }
    function other() {}
    module.exports = { showCouponSell }
    `)
    write(pageAJson, '{ "usingComponents": { "cmp-coupon": "/components/coupon/index" } }\n')
    write(pageAWxml, `<wxs module="util" src="../../components/coupon/util.wxs"/>
<cmp-coupon class="box" isTrip="{{true}}" from="a"></cmp-coupon>
<cmp-coupon-tips />
<view>{{util.showCouponSell(orderInfo)}}</view>
<!-- <cmp-coupon /> -->
`)
    write(pageBJson, '{ "usingComponents": { "coupon": "../../components/coupon/index" } }\n')
    write(pageBWxml, `<wxs module="util" src="/components/coupon/util.wxs"/>
<coupon is-trip="{{false}}" />
<text>{{util.showCouponSell(1)}}</text>
`)
    write(pageCWxml, `<view></view>
<cmp-coupon />
<wxs module="local">
function showLocal(n) { return n }
</wxs>
<view>{{local.showLocal(1)}}</view>
<text>{{local.showLocal(2)}}</text>
`)
    write(pageDTs, `Page({
      data: { flag: true, onTap: 1 },
      async onTap(): Promise<void> {},
      onCancel() {},
    })\n`)
    write(pageDWxml, `<view bindtap="onTap" catch:tap="{{flag ? onTap : onCancel}}" data-id="{{onTap}}"></view>
<view bindtap="onCancel"></view>
<!-- <view bindtap="onTap"></view> -->
`)
    write(pageEWxml, '<view bindtap="onTap"></view>\n')
    write(priceWxs, [
      'function getPrice(n) {',
      '  return n',
      '}',
      'module.exports = {',
      '  price: getPrice',
      '}',
      '',
    ].join('\n'))
    write(pagePWxs, [
      "var lib = require('../../wxs/price.wxs')",
      'module.exports = {',
      '  text: lib.price',
      '}',
      '',
    ].join('\n'))
    write(pagePWxml, '<wxs module="fmt" src="./index.wxs" />\n<view>{{fmt.text(item)}}</view>\n')
    write(pageQWxml, '<wxs module="fmt" src="/wxs/price.wxs" />\n<view>{{fmt.price(item)}}</view>\n<view>{{fmt.getPrice(item)}}</view>\n')
    write(pageRWxs, [
      "var lib = require('../../wxs/price.wxs')",
      'module.exports = lib',
      '',
    ].join('\n'))
    write(pageRWxml, '<wxs module="fmt" src="./index.wxs" />\n<view>{{fmt.price(item)}}</view>\n')
    disk = createNodeFs()
  })

  function refsAt(file: string, needle: string, bias = 0): ReferenceSpan[] {
    const content = fs.readFileSync(file, 'utf8')
    const offset = content.indexOf(needle)
    assert.ok(offset >= 0, needle)
    return collectReferences(file, content, offset + bias, [root], disk, [root])
  }

  function brief(spans: ReferenceSpan[]): string[] {
    return spans.map(span => {
      const rel = path.relative(mini, span.file).split(path.sep).join('/')
      const text = spanText(span)
      return `${span.declaration ? 'D' : 'U'} ${rel} ${JSON.stringify(text)}`
    }).sort()
  }

  function spanText(span: ReferenceSpan): string {
    const content = disk.readFile(span.file) || ''
    const lines = content.split(/\r?\n/)
    if (span.line !== span.endLine) return ''
    return (lines[span.line] || '').slice(span.character, span.endCharacter)
  }

  const couponUses = [
    'D components/coupon/index.wxml ""',
    'D pages/a/index.json "cmp-coupon"',
    'D pages/b/index.json "coupon"',
    'U pages/a/index.json "/components/coupon/index"',
    'U pages/a/index.wxml "cmp-coupon"',
    'U pages/a/index.wxml "cmp-coupon"',
    'U pages/b/index.json "../../components/coupon/index"',
    'U pages/b/index.wxml "coupon"',
  ]

  it('finds component tags, keys and paths from a tag', () => {
    assert.deepStrictEqual(brief(refsAt(pageAWxml, 'cmp-coupon', 1)), couponUses)
  })

  it('finds the same component from its json path and from the component file', () => {
    assert.deepStrictEqual(brief(refsAt(pageAJson, '/components/coupon/index', 1)), couponUses)
    assert.deepStrictEqual(brief(refsAt(couponWxml, '<view', 1)), couponUses)
  })

  it('keeps a page override off the app.json component', () => {
    assert.deepStrictEqual(brief(refsAt(pageCWxml, 'cmp-coupon', 1)), [
      'D app.json "cmp-coupon"',
      'D components/decoy/index.wxml ""',
      'U app.json "/components/decoy/index"',
      'U pages/c/index.wxml "cmp-coupon"',
    ])
  })

  it('finds camel and kebab prop names, not a method with the same name', () => {
    const expected = [
      'D components/coupon/index.js "isTrip"',
      'U pages/a/index.wxml "isTrip"',
      'U pages/b/index.wxml "is-trip"',
    ]
    assert.deepStrictEqual(brief(refsAt(pageAWxml, 'isTrip', 1)), expected)
    const fromJs = refsAt(couponJs, 'isTrip', 1)
    assert.deepStrictEqual(brief(fromJs), expected)
    const decl = fromJs.find(span => span.declaration)
    assert.ok(decl)
    assert.ok(decl.line < (disk.readFile(couponJs) || '').split(/\r?\n/).findIndex(line => line.includes('methods')))
  })

  it('does not treat class or a plain tag as a reference', () => {
    assert.deepStrictEqual(refsAt(pageAWxml, 'class="box"', 1), [])
    assert.deepStrictEqual(refsAt(pageCWxml, '<view', 1), [])
  })

  it('finds wxs src paths', () => {
    const expected = [
      'D components/coupon/util.wxs ""',
      'U pages/a/index.wxml "../../components/coupon/util.wxs"',
      'U pages/b/index.wxml "/components/coupon/util.wxs"',
    ]
    assert.deepStrictEqual(brief(refsAt(pageAWxml, 'src="../../components/coupon/util.wxs"', 1)), expected)
    assert.deepStrictEqual(brief(refsAt(pageBWxml, '/components/coupon/util.wxs', 1)), expected)
    assert.deepStrictEqual(brief(refsAt(couponWxs, 'return orderInfo', 0)), expected)
  })

  it('finds wxs member calls and the function', () => {
    const expected = [
      'D components/coupon/util.wxs "showCouponSell"',
      'U pages/a/index.wxml "util.showCouponSell"',
      'U pages/b/index.wxml "util.showCouponSell"',
    ]
    assert.deepStrictEqual(brief(refsAt(pageAWxml, 'util.showCouponSell', 6)), expected)
    assert.deepStrictEqual(brief(refsAt(couponWxs, 'showCouponSell', 1)), expected)
    assert.deepStrictEqual(brief(refsAt(couponWxs, 'function showCouponSell', 0)), expected)
  })

  it('finds wxml calls through export aliases and require', () => {
    const expected = [
      'D wxs/price.wxs "getPrice"',
      'U pages/p/index.wxml "fmt.text"',
      'U pages/q/index.wxml "fmt.price"',
      'U pages/r/index.wxml "fmt.price"',
    ]
    assert.deepStrictEqual(brief(refsAt(priceWxs, 'function getPrice', 0)), expected)
    assert.deepStrictEqual(brief(refsAt(priceWxs, 'function getPrice', 'function '.length)), expected)
    const content = fs.readFileSync(priceWxs, 'utf8')
    const valueAt = content.lastIndexOf('getPrice')
    assert.ok(valueAt > content.indexOf('function getPrice'))
    assert.deepStrictEqual(brief(collectReferences(priceWxs, content, valueAt, [root], disk, [root])), expected)
    assert.deepStrictEqual(brief(refsAt(pageQWxml, 'fmt.price', 'fmt.'.length)), expected)
  })

  it('finds event handler bindings from the method and from wxml', () => {
    const expected = [
      'D pages/d/index.ts "onTap"',
      'U pages/d/index.wxml "onTap"',
      'U pages/d/index.wxml "onTap"',
    ]
    assert.deepStrictEqual(brief(refsAt(pageDTs, 'async onTap', 'async '.length)), expected)
    assert.deepStrictEqual(brief(refsAt(pageDWxml, 'bindtap="onTap"', 'bindtap="'.length)), expected)
    assert.deepStrictEqual(brief(refsAt(pageDWxml, 'onCancel', 1)), [
      'D pages/d/index.ts "onCancel"',
      'U pages/d/index.wxml "onCancel"',
      'U pages/d/index.wxml "onCancel"',
    ])
    assert.deepStrictEqual(refsAt(pageDTs, 'onTap: 1', 1), [])
    assert.deepStrictEqual(refsAt(pageEWxml, 'bindtap="onTap"', 'bindtap="'.length), [])
  })

  it('finds inline wxs members in the same page', () => {
    const expected = [
      'D pages/c/index.wxml "showLocal"',
      'U pages/c/index.wxml "local.showLocal"',
      'U pages/c/index.wxml "local.showLocal"',
    ]
    assert.deepStrictEqual(brief(refsAt(pageCWxml, 'local.showLocal', 6)), expected)
    assert.deepStrictEqual(brief(refsAt(pageCWxml, 'function showLocal', 'function '.length)), expected)
  })
})
