/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { DataField, scriptDataFields, scriptMethods } from './scriptEdit'
import { listWxsTags } from './wxsNavigation'

export interface ExprSuggestion {
  label: string
  detail: string
  kind: 'field' | 'function'
  start: number
  end: number
}

interface Step {
  kind: 'prop' | 'index'
  name: string
}

interface Loop {
  item: string
  indexName: string
  steps: Step[]
  exprStart: number
  exprEnd: number
  start: number
  end: number
}

interface WxsModule {
  name: string
  text: string
}

export function completeBindingExpression(wxml: string, offset: number, script: string): ExprSuggestion[] | undefined {
  const place = bindingExpr(wxml, offset)
  if (!place || place.steps.length) return undefined
  if (!place.open) return []
  return scriptMethods(script).map(method => ({
    label: method.name,
    detail: 'methods',
    kind: 'function' as const,
    start: place.start,
    end: place.end,
  }))
}

export function bindingMethodAt(wxml: string, offset: number, script: string): { start: number; end: number } | undefined {
  const place = bindingExpr(wxml, offset)
  if (!place || place.steps.length || !place.name) return undefined
  const method = scriptMethods(script).find(item => item.name === place.name)
  if (!method) return undefined
  return { start: method.start, end: method.end }
}

function bindingExpr(content: string, offset: number): { name: string; start: number; end: number; steps: Step[]; open: boolean } | undefined {
  const attr = eventAttrAt(content, offset)
  if (!attr) return undefined
  const local = offset - attr.valueStart
  const region = mustacheAt(attr.value, local)
  const expr = region ? attr.value.slice(region.start, region.end) : attr.value
  const origin = attr.valueStart + (region ? region.start : 0)
  const cursor = local - (region ? region.start : 0)
  if (inString(expr, cursor)) return { name: '', start: offset, end: offset, steps: [], open: false }
  const token = activeToken(expr, cursor)
  if (!token) return { name: '', start: offset, end: offset, steps: [], open: false }
  const read = readPath(expr, token.start)
  if (read.steps === null) return { name: '', start: offset, end: offset, steps: [], open: false }
  return {
    name: expr.slice(token.start, token.end),
    start: origin + token.start,
    end: origin + token.end,
    steps: read.inCall ? [{ kind: 'prop', name: '' }] : read.steps,
    open: true,
  }
}

export function eventHandlerPrefix(content: string, offset: number): string | undefined {
  const attr = eventAttrAt(content, offset)
  if (!attr) return undefined
  const local = offset - attr.valueStart
  if (local < 0) return undefined
  const head = attr.value.slice(0, Math.min(local, attr.value.length))
  if (/[{}()[\].,?:]/.test(head)) return undefined
  if (head.trim() === '') return ''
  const matched = /[$A-Za-z_][$0-9A-Za-z_]*$/.exec(head)
  if (!matched || head.slice(0, matched.index).trim()) return undefined
  return matched[0]
}

function eventAttrAt(content: string, offset: number): { value: string; valueStart: number } | undefined {
  for (const tag of matchTags(content)) {
    if (tag.closing || offset < tag.start || offset > tag.end) continue
    const hit = eventValueAt(tag.raw, tag.start, offset)
    if (hit) return hit
  }
  return undefined
}

function eventValueAt(raw: string, tagStart: number, offset: number): { value: string; valueStart: number } | undefined {
  if (raw.startsWith('</')) return undefined
  const name = /^<[A-Za-z_][\w:.-]*/.exec(raw)
  if (!name) return undefined
  let index = name[0].length
  while (index < raw.length) {
    while (index < raw.length && /\s/.test(raw[index])) index++
    if (index >= raw.length || raw[index] === '>' || (raw[index] === '/' && raw[index + 1] === '>')) break
    const nameStart = index
    while (index < raw.length && /[^\s=/>]/.test(raw[index])) index++
    const attrName = raw.slice(nameStart, index)
    while (index < raw.length && /\s/.test(raw[index])) index++
    if (raw[index] !== '=') continue
    index++
    while (index < raw.length && /\s/.test(raw[index])) index++
    const quote = raw[index]
    if (quote === '"' || quote === "'") {
      const valueStart = index + 1
      let end = valueStart
      while (end < raw.length && raw[end] !== quote) end++
      const value = raw.slice(valueStart, end)
      const abs = tagStart + valueStart
      if (isEventAttr(attrName) && offset >= abs && offset <= abs + value.length) return { value, valueStart: abs }
      if (end >= raw.length) return undefined
      index = end + 1
      continue
    }
    const valueStart = index
    while (index < raw.length && !/[\s/>]/.test(raw[index])) index++
    const value = raw.slice(valueStart, index)
    const abs = tagStart + valueStart
    if (isEventAttr(attrName) && value && offset >= abs && offset <= abs + value.length) return { value, valueStart: abs }
  }
  return undefined
}

function isEventAttr(name: string): boolean {
  return /^(?:capture-bind|capture-catch|mut-bind|bind|catch)(?::|[A-Za-z]|$)/.test(name) || name.startsWith('@') || name.startsWith('v-on:')
}

export function completeWxmlExpression(wxml: string, offset: number, script: string, modules: WxsModule[]): ExprSuggestion[] | undefined {
  const place = expressionAt(wxml, offset)
  if (!place || inString(place.expr, place.local)) return place ? [] : undefined
  const token = activeToken(place.expr, place.local)
  if (!token) return []
  const steps = pathBefore(place.expr, token.start)
  if (steps === null) return []
  const fields = scriptDataFields(script)
  const loops = loopsAt(wxml, offset)
  return suggest(fields, steps, loops, modules).map(item => ({
    label: item.label,
    detail: item.detail,
    kind: item.kind,
    start: place.inner + token.start,
    end: place.inner + token.end,
  }))
}

export function expressionFieldAt(wxml: string, offset: number, script: string): { start: number; end: number } | null | undefined {
  const place = expressionAt(wxml, offset)
  if (!place || inString(place.expr, place.local)) return undefined
  const token = activeToken(place.expr, place.local)
  if (!token || token.start === token.end) return undefined
  const name = place.expr.slice(token.start, token.end)
  const read = readPath(place.expr, token.start)
  const steps = read.steps
  if (steps === null) return null
  const loops = loopsAt(wxml, offset)
  if (!steps.length && loops.some(loop => loop.indexName === name && loop.item !== name)) return null
  const field = resolveName(scriptDataFields(script), steps, name, loops)
  // 调用名上的点不属于实参。util.fn(flag) 里的 flag 仍按根字段处理，找不到就交给后面的全文搜索。
  const prefix = place.expr.slice(0, token.start)
  const complex = steps.length > 0 || (!(read.inCall && steps.length === 0) && (prefix.includes('.') || prefix.includes('[')))
  if (!field || field.end <= field.start) return complex ? null : undefined
  return { start: field.start, end: field.end }
}

function suggest(fields: DataField[], steps: Step[], loops: Loop[], modules: WxsModule[]): { label: string; detail: string; kind: 'field' | 'function' }[] {
  const moduleName = steps[0]?.kind === 'prop' ? steps[0].name : ''
  const mod = moduleName ? modules.find(item => item.name === moduleName) : undefined
  if (mod) {
    if (steps.length !== 1) return []
    return memberNames(mod.text).map(label => ({ label, detail: 'wxs', kind: 'function' as const }))
  }
  if (!steps.length) {
    const seen = new Set<string>()
    const items: { label: string; detail: string; kind: 'field' | 'function' }[] = []
    const push = (label: string, detail: string, kind: 'field' | 'function') => {
      if (!label || seen.has(label)) return
      seen.add(label)
      items.push({ label, detail, kind })
    }
    for (const field of fields) push(field.name, field.from, 'field')
    for (const loop of loops) {
      push(loop.item, 'wx:for', 'field')
      push(loop.indexName, 'wx:for', 'field')
    }
    for (const item of modules) push(item.name, 'wxs', 'function')
    return items
  }
  const parent = lookup(fields, steps, loops)
  if (!parent || parent.kind === 'array') return []
  return parent.fields.map(field => ({ label: field.name, detail: field.from, kind: 'field' as const }))
}

function resolveName(fields: DataField[], steps: Step[], name: string, loops: Loop[]): DataField | undefined {
  if (!steps.length) return loopBinding(name, loops, fields) || fields.find(field => field.name === name)
  const parent = lookup(fields, steps, loops)
  if (!parent || parent.kind === 'array') return undefined
  return parent.fields.find(field => field.name === name)
}

function lookup(fields: DataField[], steps: Step[], loops: Loop[]): DataField | undefined {
  let current: DataField | undefined
  let scope = fields
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index]
    if (step.kind === 'index') {
      if (!current || current.kind !== 'array') return undefined
      current = { name: current.name, start: current.start, end: current.end, kind: 'object', from: current.from, fields: current.fields }
      scope = current.fields
      continue
    }
    const next = index === 0 ? loopBinding(step.name, loops, fields) || scope.find(field => field.name === step.name) : scope.find(field => field.name === step.name)
    if (!next) return undefined
    current = next
    scope = next.fields
  }
  return current
}

function loopBinding(name: string, loops: Loop[], fields: DataField[]): DataField | undefined {
  for (let index = loops.length - 1; index >= 0; index--) {
    const loop = loops[index]
    if (name !== loop.item && name !== loop.indexName) continue
    const source = lookup(fields, loop.steps, loops.slice(0, index))
    if (name === loop.indexName) return { name, start: 0, end: 0, kind: 'value', from: 'data', fields: [] }
    return {
      name,
      start: source?.start || 0,
      end: source?.end || 0,
      kind: 'object',
      from: source?.from || 'data',
      fields: source?.kind === 'array' ? source.fields : [],
    }
  }
  return undefined
}

function expressionAt(content: string, offset: number): { expr: string; local: number; inner: number } | undefined {
  if (listWxsTags(content).some(tag => offset >= tag.start && offset < tag.end)) return undefined
  const region = mustacheAt(content, offset)
  if (!region) return undefined
  return { expr: content.slice(region.start, region.end), local: offset - region.start, inner: region.start }
}

function mustacheAt(content: string, offset: number): { start: number; end: number } | undefined {
  let index = 0
  let open = -1
  let comment = false
  while (index < offset) {
    if (comment) {
      if (content.startsWith('-->', index)) {
        comment = false
        index += 3
        continue
      }
      index++
      continue
    }
    if (content.startsWith('<!--', index)) {
      comment = true
      index += 4
      continue
    }
    if (content.startsWith('{{', index)) {
      open = index
      index += 2
      continue
    }
    if (content.startsWith('}}', index)) {
      open = -1
      index += 2
      continue
    }
    index++
  }
  if (open < 0 || offset < open + 2) return undefined
  const close = content.indexOf('}}', offset)
  return { start: open + 2, end: close < 0 ? content.length : close }
}

function activeToken(expr: string, local: number): { start: number; end: number } | undefined {
  const bracket = enclosingBracket(expr, local)
  if (bracket) {
    const inner = activeToken(expr.slice(bracket.start, bracket.end), local - bracket.start)
    return inner ? { start: bracket.start + inner.start, end: bracket.start + inner.end } : undefined
  }
  let start = local
  while (start > 0 && isIdentChar(expr[start - 1])) start--
  let end = local
  while (end < expr.length && isIdentChar(expr[end])) end++
  if (start < end && isIdentStart(expr[start])) return { start, end }
  const prev = previousCode(expr, local)
  if (prev === '.' || prev === undefined || prev === '[' || prev === '(' || prev === ',' || prev === '?' || prev === ':' || isOperator(prev)) {
    return { start: local, end }
  }
  return undefined
}

function pathBefore(expr: string, end: number): Step[] | null {
  return readPath(expr, end).steps
}

// 插值是一段 JS 表达式。调用、括号、运算符各自切开；调用结果没有 data 路径，所以返回 null。
function readPath(expr: string, end: number): { steps: Step[] | null; inCall: boolean } {
  const bracket = enclosingBracket(expr, end)
  if (bracket && end >= bracket.start && end <= bracket.end) return readPath(expr.slice(bracket.start, bracket.end), end - bracket.start)
  let steps: Step[] | null = []
  let index = 0
  let mode: 'value' | 'dot' | 'done' = 'value'
  const stack: { kind: 'call' | 'group' }[] = []
  while (index < end) {
    index = skipSpace(expr, index)
    if (index >= end) break
    const ch = expr[index]
    if (ch === '"' || ch === "'" || ch === '`') {
      index = skipLiteral(expr, index, end)
      if (mode === 'value' || mode === 'dot') {
        steps = null
        mode = 'done'
      }
      continue
    }
    if (ch === '.') {
      index++
      mode = 'dot'
      continue
    }
    if (ch === '[') {
      const close = bracketEnd(expr, index)
      if (close < 0 || close >= end) break
      if (steps) steps = steps.concat([{ kind: 'index', name: '' }])
      index = close + 1
      mode = 'done'
      continue
    }
    if (ch === '(') {
      stack.push({ kind: mode === 'value' ? 'group' : 'call' })
      steps = []
      mode = 'value'
      index++
      continue
    }
    if (ch === ')') {
      const frame = stack.pop()
      steps = frame && frame.kind === 'group' ? steps : null
      mode = 'done'
      index++
      continue
    }
    if ((mode === 'value' || mode === 'dot') && isIdentStart(ch)) {
      const name = identAt(expr, index)
      if (index + name.length > end) break
      if (mode === 'dot') {
        if (steps) steps = steps.concat([{ kind: 'prop', name }])
      } else {
        steps = [{ kind: 'prop', name }]
      }
      index += name.length
      mode = 'done'
      continue
    }
    if (mode === 'value' && /[0-9]/.test(ch)) {
      index = skipLiteral(expr, index, end)
      steps = null
      mode = 'done'
      continue
    }
    if (isOperator(ch) || ch === ']' || ch === '}') {
      steps = []
      mode = 'value'
      index++
      continue
    }
    index++
  }
  const inCall = stack.some(frame => frame.kind === 'call')
  if (mode === 'value') return { steps: [], inCall }
  return { steps, inCall }
}

function enclosingBracket(expr: string, local: number): { start: number; end: number } | undefined {
  let quote = ''
  let depth = 0
  let open = -1
  for (let index = 0; index <= local && index < expr.length; index++) {
    const ch = expr[index]
    if (quote) {
      if (ch === '\\') {
        index++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '[') {
      if (depth === 0) open = index
      depth++
      continue
    }
    if (ch === ']') {
      depth = Math.max(0, depth - 1)
      if (depth === 0) open = -1
    }
  }
  if (open < 0 || local <= open) return undefined
  const close = bracketEnd(expr, open)
  return { start: open + 1, end: close < 0 ? expr.length : close }
}

function bracketEnd(expr: string, open: number): number {
  let depth = 0
  let quote = ''
  for (let index = open; index < expr.length; index++) {
    const ch = expr[index]
    if (quote) {
      if (ch === '\\') {
        index++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '[') depth++
    else if (ch === ']') {
      depth--
      if (depth === 0) return index
    }
  }
  return -1
}

function loopsAt(content: string, offset: number): Loop[] {
  const stack: { name: string; loop?: Loop }[] = []
  const loops: Loop[] = []
  for (const tag of matchTags(content)) {
    if (tag.closing) {
      for (let index = stack.length - 1; index >= 0; index--) {
        const open = stack.pop()
        if (open?.loop) open.loop.end = tag.end
        if (open?.name === tag.name) break
      }
      continue
    }
    const loop = loopOf(tag)
    if (loop) loops.push(loop)
    if (tag.self) {
      if (loop) loop.end = tag.end
    } else {
      stack.push({ name: tag.name, loop })
    }
  }
  for (const open of stack) {
    if (open.loop && !open.loop.end) open.loop.end = content.length
  }
  return loops.filter(loop => offset >= loop.start && offset < loop.end && (offset < loop.exprStart || offset >= loop.exprEnd))
}

interface Tag {
  name: string
  start: number
  end: number
  closing: boolean
  self: boolean
  raw: string
}

function loopOf(tag: Tag): Loop | undefined {
  const source = attrOf(tag, 'wx:for')
  if (!source) return undefined
  const innerStart = source.value.startsWith('{{') ? 2 : 0
  const innerEnd = source.value.endsWith('}}') ? source.value.length - 2 : source.value.length
  const inner = source.value.slice(innerStart, innerEnd)
  return {
    item: attrOf(tag, 'wx:for-item')?.value || 'item',
    indexName: attrOf(tag, 'wx:for-index')?.value || 'index',
    steps: pathBefore(inner, inner.length) || [],
    exprStart: source.start + innerStart,
    exprEnd: source.start + innerEnd,
    start: tag.start,
    end: 0,
  }
}

function attrOf(tag: Tag, name: string): { value: string; start: number } | undefined {
  const matched = new RegExp('(?:^|\\s)' + name + '\\s*=\\s*([\'"])([\\s\\S]*?)\\1').exec(tag.raw)
  if (!matched) return undefined
  const value = matched[2]
  const start = tag.start + matched.index + matched[0].lastIndexOf(value)
  return { value, start }
}

function matchTags(content: string): Tag[] {
  const tags: Tag[] = []
  let index = 0
  while (index < content.length) {
    if (content.startsWith('<!--', index)) {
      const end = content.indexOf('-->', index + 4)
      index = end < 0 ? content.length : end + 3
      continue
    }
    if (content.startsWith('{{', index)) {
      const end = content.indexOf('}}', index + 2)
      index = end < 0 ? content.length : end + 2
      continue
    }
    if (content[index] !== '<') {
      index++
      continue
    }
    if (content[index + 1] === '/') {
      const matched = /^<\/\s*([A-Za-z][\w-]*)\s*>/.exec(content.slice(index))
      if (!matched) {
        index++
        continue
      }
      tags.push({ name: matched[1], start: index, end: index + matched[0].length, closing: true, self: false, raw: matched[0] })
      index += matched[0].length
      continue
    }
    const name = /^<([A-Za-z_][\w:.-]*)/.exec(content.slice(index))
    if (!name) {
      index++
      continue
    }
    let cursor = index + name[0].length
    let quote = ''
    let self = false
    while (cursor < content.length) {
      const ch = content[cursor]
      if (quote) {
        if (ch === quote) quote = ''
        cursor++
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
        cursor++
        continue
      }
      if (ch === '/' && content[cursor + 1] === '>') {
        self = true
        cursor += 2
        break
      }
      if (ch === '>') {
        cursor++
        break
      }
      cursor++
    }
    tags.push({ name: name[1], start: index, end: cursor, closing: false, self, raw: content.slice(index, cursor) })
    index = cursor
  }
  return tags
}

function memberNames(text: string): string[] {
  const names = new Set<string>()
  const collect = (pattern: RegExp) => {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text))) if (match[1]) names.add(match[1])
  }
  collect(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)
  collect(/\b(?:module\.)?exports\s*\.\s*([A-Za-z_$][\w$]*)/g)
  const block = /\bmodule\.exports\s*=\s*\{([\s\S]*?)\}/g
  let match: RegExpExecArray | null
  while ((match = block.exec(text))) {
    collectKeys(match[1], names)
  }
  return [...names]
}

function collectKeys(text: string, names: Set<string>): void {
  const pattern = /([A-Za-z_$][\w$]*)\s*:/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) names.add(match[1])
}

function inString(expr: string, local: number): boolean {
  let quote = ''
  for (let index = 0; index < local && index < expr.length; index++) {
    const ch = expr[index]
    if (quote) {
      if (ch === '\\') {
        index++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
  }
  return Boolean(quote)
}

function identAt(expr: string, index: number): string {
  const matched = /^[A-Za-z_$][\w$]*/.exec(expr.slice(index))
  return matched ? matched[0] : ''
}

function previousCode(expr: string, local: number): string | undefined {
  let index = local - 1
  while (index >= 0 && /\s/.test(expr[index])) index--
  return index >= 0 ? expr[index] : undefined
}

function skipSpace(expr: string, index: number): number {
  while (index < expr.length && /\s/.test(expr[index])) index++
  return index
}

function skipLiteral(expr: string, index: number, end: number): number {
  const quote = expr[index] === '"' || expr[index] === "'" || expr[index] === '`' ? expr[index] : ''
  if (quote) {
    index++
    while (index < end && expr[index] !== quote) index += expr[index] === '\\' ? 2 : 1
    return Math.min(end, index + 1)
  }
  while (index < end && /[0-9.]/.test(expr[index])) index++
  return index
}

function isIdentStart(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z_$]/.test(ch))
}

function isIdentChar(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9_$]/.test(ch))
}

function isOperator(ch: string | undefined): boolean {
  return Boolean(ch && '+-*/%<>=!&|,?:'.includes(ch))
}
