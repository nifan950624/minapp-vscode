/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as assert from 'assert'
import { completeWxmlExpression, completeBindingExpression, bindingMethodAt, eventHandlerPrefix, expressionFieldAt } from '../plugin/wxmlExpression'
import { scriptDataFields, scriptMethods } from '../plugin/scriptEdit'

const script = [
  'Page({',
  '  data: {',
  '    orderInfo: {',
  '      orderState: 1,',
  '      items: [{ name: "a", id: 1 }]',
  '    },',
  '    flag: true',
  '  },',
  '  properties: {',
  '    title: String',
  '  }',
  '})',
  '',
].join('\n')

function at(content: string, needle: string, from = 0): number {
  const offset = content.indexOf(needle, from)
  assert.ok(offset >= 0, needle)
  return offset + needle.length
}

describe('wxml expression index', () => {
  it('reads nested data, array elements and property names', () => {
    const fields = scriptDataFields(script)
    const orderInfo = fields.find(field => field.name === 'orderInfo')
    assert.strictEqual(orderInfo && orderInfo.kind, 'object')
    assert.deepStrictEqual((orderInfo ? orderInfo.fields : []).map(field => field.name), ['orderState', 'items'])
    const items = orderInfo && orderInfo.fields.find(field => field.name === 'items')
    assert.strictEqual(items && items.kind, 'array')
    assert.deepStrictEqual((items ? items.fields : []).map(field => field.name), ['name', 'id'])
    assert.ok(fields.some(field => field.name === 'title' && field.from === 'properties'))
  })

  it('reads property values and data functions', () => {
    const source = [
      'Component({',
      '  properties: {',
      '    user: { type: Object, value: { name: "" } },',
      '    list: { type: Array, value: [{ id: 1 }] }',
      '  },',
      '  data() {',
      '    return { count: 0 }',
      '  }',
      '})',
      '',
    ].join('\n')
    const fields = scriptDataFields(source)
    const user = fields.find(field => field.name === 'user')
    assert.deepStrictEqual((user ? user.fields : []).map(field => field.name), ['name'])
    const list = fields.find(field => field.name === 'list')
    assert.strictEqual(list && list.kind, 'array')
    assert.deepStrictEqual((list ? list.fields : []).map(field => field.name), ['id'])
    assert.ok(fields.some(field => field.name === 'count' && field.from === 'data'))
  })

  it('completes object members, index expressions and loop aliases', () => {
    const dotted = '<view>{{orderInfo.}}</view>'
    const members = completeWxmlExpression(dotted, at(dotted, 'orderInfo.'), script, [])
    assert.deepStrictEqual((members || []).map(item => item.label), ['orderState', 'items'])

    const indexed = '<view>{{orderInfo.items[0].}}</view>'
    const elements = completeWxmlExpression(indexed, at(indexed, 'items[0].'), script, [])
    assert.deepStrictEqual((elements || []).map(item => item.label), ['name', 'id'])

    const looped = '<view wx:for="{{orderInfo.items}}" wx:for-item="row">{{row.}}</view>'
    const alias = completeWxmlExpression(looped, at(looped, 'row.'), script, [])
    assert.deepStrictEqual((alias || []).map(item => item.label), ['name', 'id'])

    const choice = '<view>{{flag ? }}</view>'
    const roots = completeWxmlExpression(choice, at(choice, 'flag ? '), script, [])
    assert.ok((roots || []).some(item => item.label === 'orderInfo'))
    assert.ok(!(roots || []).some(item => item.label === 'row'))
  })

  it('jumps to the nested field and the loop source', () => {
    const page = '<view>{{orderInfo.orderState}}</view><view wx:for="{{orderInfo.items}}" wx:for-item="row" wx:for-index="idx">{{row.name}}{{idx}}</view>'
    const state = expressionFieldAt(page, page.indexOf('orderState'), script)
    assert.strictEqual(script.slice(state ? state.start : 0, state ? state.end : 0), 'orderState')
    const row = expressionFieldAt(page, page.indexOf('row.name'), script)
    assert.strictEqual(script.slice(row ? row.start : 0, row ? row.end : 0), 'items')
    const name = expressionFieldAt(page, page.indexOf('name'), script)
    assert.strictEqual(script.slice(name ? name.start : 0, name ? name.end : 0), 'name')
    assert.strictEqual(expressionFieldAt(page, page.indexOf('{{idx}}') + 2, script), null)
  })

  it('completes a wxs member after the module dot', () => {
    const wxml = '<wxs module="util">function show() {}\nmodule.exports = { show: show }</wxs><view>{{util.}}</view>'
    const hits = completeWxmlExpression(wxml, at(wxml, 'util.'), '', [{ name: 'util', text: 'function show() {}\nmodule.exports = { show: show }\n' }])
    assert.ok((hits || []).some(item => item.label === 'show' && item.detail === 'wxs'))
  })

  it('completes and jumps to a bound handler, including expressions', () => {
    const source = [
      'Component({',
      '  methods: {',
      '    onTap() {},',
      '    onCancel: function () {}',
      '  },',
      '  onShow() {}',
      '})',
      '',
    ].join('\n')
    assert.deepStrictEqual(scriptMethods(source).map(method => method.name), ['onTap', 'onCancel', 'onShow'])
    const plain = '<view bindtap="on" capture-bind:tap="on"></view>'
    const typed = completeBindingExpression(plain, at(plain, 'bindtap="on'), source)
    assert.ok((typed || []).some(item => item.label === 'onTap' && item.detail === 'methods'))
    const capture = completeBindingExpression(plain, at(plain, 'capture-bind:tap="'), source)
    assert.ok((capture || []).some(item => item.label === 'onCancel'))
    const expr = '<view catch:tap="{{flag ? onTap : onCancel}}"></view>'
    const choices = completeBindingExpression(expr, at(expr, 'onTap : '), source)
    assert.ok((choices || []).some(item => item.label === 'onShow'))
    const target = bindingMethodAt(expr, expr.indexOf('onCancel'), source)
    assert.strictEqual(source.slice(target ? target.start : 0, target ? target.end : 0), 'onCancel')
    const nested = '<view bindtap="{{orderInfo.}}"></view>'
    assert.strictEqual(completeBindingExpression(nested, at(nested, 'orderInfo.'), script), undefined)
    const typing = '<view bindtap="on'
    const partial = completeBindingExpression(typing, typing.length, source)
    assert.ok((partial || []).some(item => item.label === 'onTap'))
    assert.strictEqual(eventHandlerPrefix(typing, typing.length), 'on')
    const opened = '<view catch:tap="'
    assert.ok((completeBindingExpression(opened, opened.length, source) || []).some(item => item.label === 'onCancel'))
    assert.strictEqual(eventHandlerPrefix(opened, opened.length), '')
    const members = completeWxmlExpression(nested, at(nested, 'orderInfo.'), script, [])
    assert.ok((members || []).some(item => item.label === 'orderState'))
  })

  it('indexes arguments that are themselves expressions or wxs calls', () => {
    const util = { name: 'util', text: 'module.exports = { show: function () {} }' }
    const tools = { name: 'tools', text: 'module.exports = { pick: function () {} }' }
    const dotted = '<view>{{util.show(orderInfo.)}}</view>'
    assert.deepStrictEqual((completeWxmlExpression(dotted, at(dotted, 'orderInfo.'), script, [util]) || []).map(item => item.label), ['orderState', 'items'])

    const open = '<view>{{util.show(}}</view>'
    const roots = completeWxmlExpression(open, at(open, 'util.show('), script, [util]) || []
    assert.ok(roots.some(item => item.label === 'orderInfo'))
    assert.ok(roots.some(item => item.label === 'util'))

    const inner = '<view>{{util.show(tools.)}}</view>'
    assert.deepStrictEqual((completeWxmlExpression(inner, at(inner, 'tools.'), '', [util, tools]) || []).map(item => item.label), ['pick'])

    const called = '<view>{{util.show(tools.pick(orderInfo.orderState), flag)}}</view>'
    const state = expressionFieldAt(called, called.indexOf('orderState'), script)
    assert.strictEqual(script.slice(state ? state.start : 0, state ? state.end : 0), 'orderState')
    const flag = expressionFieldAt(called, called.indexOf(', flag') + 2, script)
    assert.strictEqual(script.slice(flag ? flag.start : 0, flag ? flag.end : 0), 'flag')

    const result = '<view>{{util.show(orderInfo).title}}</view>'
    assert.strictEqual(expressionFieldAt(result, result.indexOf('.title') + 1, script), null)
    const after = '<view>{{tools.pick(orderInfo).}}</view>'
    assert.deepStrictEqual(completeWxmlExpression(after, at(after, 'orderInfo).'), script, [tools]), [])

    const grouped = '<view>{{(orderInfo.)}}</view>'
    assert.deepStrictEqual((completeWxmlExpression(grouped, at(grouped, 'orderInfo.'), script, []) || []).map(item => item.label), ['orderState', 'items'])

    const choice = '<view>{{flag ? util.show(orderInfo.orderState) : title}}</view>'
    const title = expressionFieldAt(choice, choice.indexOf('title'), script)
    assert.strictEqual(script.slice(title ? title.start : 0, title ? title.end : 0), 'title')
    const picked = expressionFieldAt(choice, choice.indexOf('orderState'), script)
    assert.strictEqual(script.slice(picked ? picked.start : 0, picked ? picked.end : 0), 'orderState')

    const looped = '<view wx:for="{{orderInfo.items}}" wx:for-item="row" wx:for-index="idx">{{util.show(row.name, idx)}}</view>'
    const name = expressionFieldAt(looped, looped.indexOf('row.name') + 4, script)
    assert.strictEqual(script.slice(name ? name.start : 0, name ? name.end : 0), 'name')
    assert.strictEqual(expressionFieldAt(looped, looped.indexOf(', idx') + 2, script), null)

    const bound = '<view bindtap="{{util.show(orderInfo.)}}"></view>'
    assert.strictEqual(completeBindingExpression(bound, at(bound, 'orderInfo.'), script), undefined)
    assert.ok((completeWxmlExpression(bound, at(bound, 'orderInfo.'), script, [util]) || []).some(item => item.label === 'orderState'))

    const missing = '<view>{{util.show(notInData)}}</view>'
    assert.strictEqual(expressionFieldAt(missing, missing.indexOf('notInData'), script), undefined)
    const known = '<view>{{util.show(flag)}}</view>'
    const flagHit = expressionFieldAt(known, known.indexOf('flag'), script)
    assert.strictEqual(script.slice(flagHit ? flagHit.start : 0, flagHit ? flagHit.end : 0), 'flag')
  })

  it('reads flat page handlers, including async methods and return types', () => {
    const source = [
      'const initData = () => ({ extra: 1 })',
      'Page<IData, ICustom>({',
      '  data: {',
      '    flag: true,',
      '    ...initData(),',
      '  },',
      '  isReady: false,',
      '  async onLoad(options): Promise<void> {},',
      '  onTap(e: Event): void {},',
      '  handleTap({ detail }) {},',
      '  onShow() {}',
      '})',
      '',
    ].join('\n')
    assert.deepStrictEqual(scriptMethods(source).map(method => method.name), ['onLoad', 'onTap', 'handleTap', 'onShow'])
    assert.ok(scriptDataFields(source).some(field => field.name === 'flag'))
    const wxml = '<view bindtap="onTap" bind:tap="handleTap"></view>'
    const hits = completeBindingExpression(wxml, wxml.indexOf('bindtap="') + 'bindtap="'.length, source) || []
    assert.ok(hits.some(item => item.label === 'onTap'))
    assert.ok(hits.some(item => item.label === 'onShow'))
    const jump = bindingMethodAt(wxml, wxml.indexOf('handleTap'), source)
    assert.strictEqual(source.slice(jump ? jump.start : 0, jump ? jump.end : 0), 'handleTap')
    const wrapped = [
      'Component({',
      '  methods: {',
      '    onTap() {},',
      '    async init(): Promise<void> {},',
      '    handleTap() {}',
      '  }',
      '})',
      '',
    ].join('\n')
    assert.deepStrictEqual(scriptMethods(wrapped).map(method => method.name), ['onTap', 'init', 'handleTap'])
  })
})
