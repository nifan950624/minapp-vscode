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
import { findComponentProp } from '../plugin/componentProp'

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

describe('component prop navigation', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'minapp-prop-'))
  const mini = path.join(root, 'mini')
  const page = path.join(mini, 'pages/order/index.wxml')
  const pageJson = path.join(mini, 'pages/order/index.json')
  const coupon = path.join(mini, 'components/coupon/index.js')
  const couponTs = path.join(mini, 'components/typed/index.ts')
  const couponJs = path.join(mini, 'components/typed/index.js')
  const decoy = path.join(root, 'components/coupon/index.js')
  let disk: FsLike

  const couponSource = [
    'const text = "properties: { isTrip: Boolean }"',
    'Component({',
    '  properties: {',
    '    from: String,',
    '    isTrip: {',
    '      type: Boolean,',
    '      value: false,',
    '      observer(newVal) {',
    '        if (newVal) { this.foo() }',
    '      },',
    '    },',
    '    "orderId": String,',
    '  },',
    '  methods: {',
    '    isTrip() { return false },',
    '  },',
    '})',
    '',
  ].join('\n')

  before(() => {
    write(path.join(root, 'project.config.json'), '{ "miniprogramRoot": "mini/" }\n')
    write(path.join(mini, 'app.json'), '{ "usingComponents": { "cmp-coupon-sell": "/components/coupon/index" } }\n')
    write(decoy, 'Component({ properties: { isTrip: { type: String, value: "decoy" } } })\n')
    write(coupon, couponSource)
    write(couponJs, 'Component({ properties: { from: String } })\n')
    write(couponTs, 'Component({\n  properties: {\n    isTrip: Boolean,\n  },\n})\n')
    write(page, '<cmp-coupon-sell isTrip="{{true}}" />\n')
    write(pageJson, '{ "usingComponents": { "cmp-coupon-sell": "/components/coupon/index", "cmp-typed": "/components/typed/index" } }\n')
    disk = createNodeFs()
  })

  function locate(tag: string, attr: string, file = page): SourceSpan | undefined {
    return findComponentProp(file, tag, attr, [root], disk, [root])
  }

  it('jumps to the properties key, not a method with the same name', () => {
    const span = locate('cmp-coupon-sell', 'isTrip')
    assert.ok(span)
    assert.strictEqual(span && span.file, path.normalize(coupon))
    assert.strictEqual(spanText(span as SourceSpan, disk), 'isTrip')
    const line = couponSource.split(/\r?\n/)[span ? span.line : -1]
    assert.ok(line.includes('isTrip:'))
  })

  it('keeps scanning after a property value that contains functions', () => {
    const span = locate('cmp-coupon-sell', 'orderId')
    assert.ok(span)
    assert.strictEqual(spanText(span as SourceSpan, disk), 'orderId')
  })

  it('maps kebab-case attribute names onto camelCase properties', () => {
    const span = locate('cmp-coupon-sell', 'is-trip')
    assert.ok(span)
    assert.strictEqual(span && span.line, locate('cmp-coupon-sell', 'isTrip')?.line)
  })

  it('prefers the page registration and the ts source', () => {
    const span = locate('cmp-typed', 'isTrip')
    assert.ok(span)
    assert.strictEqual(span && span.file, path.normalize(couponTs))
  })

  it('resolves absolute component paths inside miniprogramRoot', () => {
    const outside = path.join(root, 'outside/index.wxml')
    write(outside, '<cmp-coupon-sell />\n')
    write(path.join(root, 'outside/index.json'), '{ "usingComponents": { "cmp-coupon-sell": "/components/coupon/index" } }\n')
    write(path.join(root, 'app.json'), '{ "usingComponents": { "cmp-coupon-sell": "/components/coupon/index" } }\n')
    const span = locate('cmp-coupon-sell', 'isTrip', outside)
    assert.ok(span)
    assert.strictEqual(span && span.file, path.normalize(coupon))
  })

  it('ignores directives and unknown properties', () => {
    assert.strictEqual(locate('cmp-coupon-sell', 'wx:if'), undefined)
    assert.strictEqual(locate('cmp-coupon-sell', 'bind:heightChange'), undefined)
    assert.strictEqual(locate('view', 'isTrip'), undefined)
    assert.strictEqual(locate('cmp-coupon-sell', 'missing'), undefined)
  })
})
