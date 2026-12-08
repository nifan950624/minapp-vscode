/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

interface Obj {
  open: number
  close: number
  props: Prop[]
}

interface Prop {
  name: string
  nameStart: number
  nameEnd: number
  valueStart: number
  valueEnd: number
  object?: Obj
}

export interface DataField {
  name: string
  start: number
  end: number
  kind: 'object' | 'array' | 'value'
  from: 'data' | 'properties'
  fields: DataField[]
}

export interface ScriptEdit {
  text: string
  offset: number
}

export function scriptDataFields(source: string): DataField[] {
  const call = findApi(source)
  if (!call) return []
  const options = readObject(source, call.open)
  if (!options) return []
  const fields: DataField[] = []
  for (const prop of options.props) {
    if (prop.name === 'data') fields.push(...dataFields(source, prop))
    if (prop.name === 'properties' && prop.object) fields.push(...fieldsOf(source, prop.object, 'properties', true))
  }
  return fields
}

const STRUCTURAL_KEYS = new Set(['data', 'properties', 'methods', 'behaviors', 'observers', 'relations', 'options', 'externalClasses', 'lifetimes', 'pageLifetimes', 'definitionFilter'])

export function scriptMethods(source: string): { name: string; start: number; end: number }[] {
  const call = findApi(source)
  if (!call) return []
  const options = readObject(source, call.open)
  if (!options) return []
  const found: { name: string; start: number; end: number }[] = []
  const add = (prop: Prop) => {
    if (!isMethodProp(source, prop) || found.some(item => item.name === prop.name)) return
    found.push({ name: prop.name, start: prop.nameStart, end: prop.nameEnd })
  }
  const block = options.props.find(prop => prop.name === 'methods')
  if (block?.object) block.object.props.forEach(add)
  options.props.forEach(add)
  return found
}

function isMethodProp(source: string, prop: Prop): boolean {
  if (STRUCTURAL_KEYS.has(prop.name) || prop.object || prop.valueStart >= prop.valueEnd) return false
  return /^(?:\(|async\b|function\b)/.test(source.slice(prop.valueStart, prop.valueStart + 24))
}

function dataFields(source: string, prop: Prop): DataField[] {
  if (prop.object) return fieldsOf(source, prop.object, 'data', false)
  const bodyStart = source.indexOf('{', prop.valueStart)
  if (bodyStart < 0 || bodyStart >= prop.valueEnd) return []
  const found = /\breturn\b/.exec(source.slice(bodyStart, prop.valueEnd))
  if (!found) return []
  const at = skipJsTrivia(source, bodyStart + found.index + found[0].length)
  if (source[at] !== '{') return []
  const object = readObject(source, at)
  return object ? fieldsOf(source, object, 'data', false) : []
}

function fieldsOf(source: string, object: Obj, from: DataField['from'], descriptor: boolean): DataField[] {
  return object.props.map(prop => toField(source, prop, from, descriptor))
}

function toField(source: string, prop: Prop, from: DataField['from'], descriptor: boolean): DataField {
  const base = { name: prop.name, start: prop.nameStart, end: prop.nameEnd, from }
  if (descriptor && prop.object && isDescriptor(prop.object)) {
    const value = prop.object.props.find(item => item.name === 'value')
    if (value?.object) return { ...base, kind: 'object', fields: fieldsOf(source, value.object, from, false) }
    if (value && source[value.valueStart] === '[') return { ...base, kind: 'array', fields: arrayFields(source, value.valueStart, from) }
    return { ...base, kind: 'value', fields: [] }
  }
  if (prop.object) return { ...base, kind: 'object', fields: fieldsOf(source, prop.object, from, false) }
  if (source[prop.valueStart] === '[') return { ...base, kind: 'array', fields: arrayFields(source, prop.valueStart, from) }
  return { ...base, kind: 'value', fields: [] }
}

function isDescriptor(object: Obj): boolean {
  return object.props.some(prop => prop.name === 'type' || prop.name === 'value' || prop.name === 'observer' || prop.name === 'optionalTypes')
}

function arrayFields(source: string, open: number, from: DataField['from']): DataField[] {
  const merged = new Map<string, DataField>()
  for (const element of readArrayElements(source, open)) {
    if (!element.object) continue
    for (const field of fieldsOf(source, element.object, from, false)) {
      if (!merged.has(field.name)) merged.set(field.name, field)
    }
  }
  return [...merged.values()]
}

function readArrayElements(source: string, open: number): { object?: Obj }[] {
  if (source[open] !== '[') return []
  const elements: { object?: Obj }[] = []
  let index = open + 1
  while (index < source.length) {
    index = skipJsTrivia(source, index)
    if (source[index] === ']') return elements
    const value = skipJsValue(source, index)
    if (!value) return elements
    elements.push({ object: source[value.start] === '{' ? readObject(source, value.start) : undefined })
    index = skipJsTrivia(source, value.end)
    if (source[index] === ',') index++
  }
  return elements
}

export function insertEventHandler(source: string, name: string): ScriptEdit | undefined {
  if (!isIdent(name)) return undefined
  const call = findApi(source)
  if (!call) return undefined
  const options = readObject(source, call.open)
  if (!options) return undefined
  if (call.kind === 'Page') {
    if (options.props.some(prop => prop.name === name)) return undefined
    return insertMethod(source, options, name)
  }
  const methods = options.props.find(prop => prop.name === 'methods')
  if (methods?.object) {
    if (methods.object.props.some(prop => prop.name === name)) return undefined
    return insertMethod(source, methods.object, name)
  }
  if (methods) return undefined
  return insertMethodsBlock(source, options, name)
}

function insertMethod(source: string, object: Obj, name: string): ScriptEdit {
  const indent = propertyIndent(source, object)
  const snippet = `${name}() {\n${deeper(indent)}\n${indent}}`
  return insertAt(source, object.close, snippet, indent, needsComma(source, object))
}

function insertMethodsBlock(source: string, object: Obj, name: string): ScriptEdit {
  const indent = propertyIndent(source, object)
  const inner = deeper(indent)
  const body = deeper(inner)
  const snippet = `methods: {\n${inner}${name}() {\n${body}\n${inner}}\n${indent}}`
  const edit = insertAt(source, object.close, snippet, indent, needsComma(source, object))
  const at = edit.text.indexOf(`${name}()`, edit.offset)
  return { text: edit.text, offset: at >= 0 ? at : edit.offset }
}

function insertAt(source: string, close: number, snippet: string, indent: string, comma: boolean): ScriptEdit {
  const closeIndent = indentAt(source, close)
  const prefix = comma ? ',' : ''
  const insertion = `${prefix}\n${indent}${snippet}\n${closeIndent}`
  const offset = close + prefix.length + 1 + indent.length
  return { text: source.slice(0, close) + insertion + source.slice(close), offset }
}

function needsComma(source: string, object: Obj): boolean {
  if (!object.props.length) return false
  return !hasComma(source.slice(object.props[object.props.length - 1].valueEnd, object.close))
}

function hasComma(text: string): boolean {
  let index = 0
  let block = false
  let line = false
  while (index < text.length) {
    if (line) {
      if (text[index] === '\n') line = false
      index++
      continue
    }
    if (block) {
      if (text[index] === '*' && text[index + 1] === '/') {
        block = false
        index += 2
        continue
      }
      index++
      continue
    }
    if (text[index] === '/' && text[index + 1] === '/') {
      line = true
      index += 2
      continue
    }
    if (text[index] === '/' && text[index + 1] === '*') {
      block = true
      index += 2
      continue
    }
    if (text[index] === ',') return true
    index++
  }
  return false
}

function findApi(source: string): { kind: 'Component' | 'Page'; open: number } | undefined {
  let index = 0
  let quote = ''
  let line = false
  let block = false
  while (index < source.length) {
    const ch = source[index]
    if (line) {
      if (ch === '\n') line = false
      index++
      continue
    }
    if (block) {
      if (ch === '*' && source[index + 1] === '/') {
        block = false
        index += 2
        continue
      }
      index++
      continue
    }
    if (quote) {
      if (ch === '\\') {
        index += 2
        continue
      }
      if (ch === quote) quote = ''
      index++
      continue
    }
    if (ch === '/' && source[index + 1] === '/') {
      line = true
      index += 2
      continue
    }
    if (ch === '/' && source[index + 1] === '*') {
      block = true
      index += 2
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      index++
      continue
    }
    const kind = wordAt(source, index)
    if (kind) {
      let cursor = skipSpace(source, index + kind.length)
      if (source[cursor] === '<') {
        const typeEnd = skipTypeArgs(source, cursor)
        if (typeEnd < 0) {
          index++
          continue
        }
        cursor = skipSpace(source, typeEnd + 1)
      }
      if (source[cursor] === '(') {
        cursor = skipSpace(source, cursor + 1)
        if (source[cursor] === '{') return { kind, open: cursor }
      }
    }
    index++
  }
  return undefined
}

function wordAt(source: string, index: number): 'Component' | 'Page' | undefined {
  if (!isBoundary(source[index - 1])) return undefined
  if (source.startsWith('Component', index) && isBoundary(source[index + 9])) return 'Component'
  if (source.startsWith('Page', index) && isBoundary(source[index + 4])) return 'Page'
  return undefined
}

function readObject(source: string, open: number): Obj | undefined {
  if (source[open] !== '{') return undefined
  const props: Prop[] = []
  let index = open + 1
  while (index < source.length) {
    index = skipJsTrivia(source, index)
    if (source[index] === '}') return { open, close: index, props }
    if (source.startsWith('...', index)) {
      index = skipJsTrivia(source, index + 3)
      const value = skipJsValue(source, index)
      if (!value) return undefined
      index = skipJsTrivia(source, value.end)
      if (source[index] === ',') index++
      continue
    }
    if (source[index] === '[') {
      const end = matchPair(source, index, '[', ']')
      if (end < 0) return undefined
      index = skipJsTrivia(source, end + 1)
      if (source[index] === ':') {
        index = skipJsTrivia(source, index + 1)
        const value = skipJsValue(source, index)
        if (!value) return undefined
        index = skipJsTrivia(source, value.end)
      }
      if (source[index] === ',') index++
      continue
    }
    let cursor = index
    if (isKeyword(source, cursor, 'async')) {
      const next = skipJsTrivia(source, cursor + 'async'.length)
      if (isIdentStart(source[next]) || source[next] === '*') cursor = next
    }
    if (source[cursor] === '*') cursor = skipJsTrivia(source, cursor + 1)
    const name = readPropName(source, cursor)
    if (!name) return undefined
    index = skipJsTrivia(source, name.tokenEnd)
    if (source[index] === '(') {
      const end = skipMethod(source, index)
      if (end < 0) return undefined
      props.push({ name: name.value, nameStart: name.start, nameEnd: name.end, valueStart: index, valueEnd: end })
      index = skipJsTrivia(source, end)
    } else if (source[index] === ':') {
      index = skipJsTrivia(source, index + 1)
      const value = skipJsValue(source, index)
      if (!value) return undefined
      const object = source[value.start] === '{' ? readObject(source, value.start) : undefined
      props.push({ name: name.value, nameStart: name.start, nameEnd: name.end, valueStart: value.start, valueEnd: value.end, object })
      index = skipJsTrivia(source, value.end)
    } else if (source[index] === ',' || source[index] === '}') {
      props.push({ name: name.value, nameStart: name.start, nameEnd: name.end, valueStart: name.start, valueEnd: name.end })
    } else {
      return undefined
    }
    if (source[index] === ',') index++
  }
  return undefined
}

function skipMethod(source: string, paren: number): number {
  const params = matchPair(source, paren, '(', ')')
  if (params < 0) return -1
  let bodyAt = skipJsTrivia(source, params + 1)
  if (source[bodyAt] === ':') bodyAt = skipReturnType(source, bodyAt)
  if (bodyAt < 0 || source[bodyAt] !== '{') return -1
  const body = matchPair(source, bodyAt, '{', '}')
  return body < 0 ? -1 : body + 1
}

function skipReturnType(source: string, colon: number): number {
  let index = skipJsTrivia(source, colon + 1)
  let angle = 0
  let paren = 0
  let bracket = 0
  let quote = ''
  let line = false
  let block = false
  while (index < source.length) {
    const ch = source[index]
    if (line) {
      if (ch === '\n') line = false
      index++
      continue
    }
    if (block) {
      if (ch === '*' && source[index + 1] === '/') {
        block = false
        index += 2
        continue
      }
      index++
      continue
    }
    if (quote) {
      if (ch === '\\') {
        index += 2
        continue
      }
      if (ch === quote) quote = ''
      index++
      continue
    }
    if (ch === '/' && source[index + 1] === '/') {
      line = true
      index += 2
      continue
    }
    if (ch === '/' && source[index + 1] === '*') {
      block = true
      index += 2
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      index++
      continue
    }
    if (ch === '<') {
      angle++
      index++
      continue
    }
    if (ch === '>' && angle > 0 && source[index - 1] !== '=') {
      angle--
      index++
      continue
    }
    if (ch === '(') {
      paren++
      index++
      continue
    }
    if (ch === ')' && paren > 0) {
      paren--
      index++
      continue
    }
    if (ch === '[') {
      bracket++
      index++
      continue
    }
    if (ch === ']' && bracket > 0) {
      bracket--
      index++
      continue
    }
    if (ch === '{' && angle === 0 && paren === 0 && bracket === 0) {
      const end = matchPair(source, index, '{', '}')
      if (end < 0) return -1
      const after = skipJsTrivia(source, end + 1)
      return source[after] === '{' ? after : index
    }
    index++
  }
  return index
}

function skipTypeArgs(source: string, open: number): number {
  if (source[open] !== '<') return -1
  let depth = 0
  let quote = ''
  let line = false
  let block = false
  for (let index = open; index < source.length; index++) {
    const ch = source[index]
    if (line) {
      if (ch === '\n') line = false
      continue
    }
    if (block) {
      if (ch === '*' && source[index + 1] === '/') {
        block = false
        index++
      }
      continue
    }
    if (quote) {
      if (ch === '\\') {
        index++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '/' && source[index + 1] === '/') {
      line = true
      index++
      continue
    }
    if (ch === '/' && source[index + 1] === '*') {
      block = true
      index++
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '<') depth++
    else if (ch === '>') {
      if (source[index - 1] === '=') continue
      depth--
      if (depth === 0) return index
    }
  }
  return -1
}

function isKeyword(source: string, index: number, word: string): boolean {
  return source.startsWith(word, index) && isBoundary(source[index - 1]) && isBoundary(source[index + word.length])
}

function isIdentStart(ch: string | undefined): boolean {
  return Boolean(ch && /[$A-Za-z_]/.test(ch))
}

function skipJsValue(source: string, start: number): { start: number; end: number } | undefined {
  let index = start
  let depth = 0
  let quote = ''
  let line = false
  let block = false
  let started = false
  while (index < source.length) {
    const ch = source[index]
    if (line) {
      if (ch === '\n') line = false
      index++
      continue
    }
    if (block) {
      if (ch === '*' && source[index + 1] === '/') {
        block = false
        index += 2
        continue
      }
      index++
      continue
    }
    if (quote) {
      if (ch === '\\') {
        index += 2
        continue
      }
      if (ch === quote) quote = ''
      index++
      started = true
      continue
    }
    if (ch === '/' && source[index + 1] === '/') {
      line = true
      index += 2
      continue
    }
    if (ch === '/' && source[index + 1] === '*') {
      block = true
      index += 2
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      started = true
      index++
      continue
    }
    if (ch === '{' || ch === '[' || ch === '(') {
      depth++
      started = true
      index++
      continue
    }
    if (ch === '}' || ch === ']' || ch === ')') {
      if (depth === 0) return started ? { start, end: index } : undefined
      depth--
      index++
      if (depth === 0 && ch !== ')') return { start, end: index }
      continue
    }
    if (depth === 0 && ch === ',') return started ? { start, end: index } : undefined
    if (!started && (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t')) return undefined
    started = true
    index++
  }
  return started ? { start, end: index } : undefined
}

function readPropName(source: string, start: number): { value: string; start: number; end: number; tokenEnd: number } | undefined {
  if (source[start] === '"' || source[start] === "'") {
    const quote = source[start]
    let value = ''
    let index = start + 1
    while (index < source.length) {
      if (source[index] === '\\') {
        value += source[index + 1] || ''
        index += 2
        continue
      }
      if (source[index] === quote) return { value, start: start + 1, end: index, tokenEnd: index + 1 }
      value += source[index]
      index++
    }
    return undefined
  }
  const matched = /^[$A-Za-z_][$0-9A-Za-z_]*/.exec(source.slice(start))
  if (!matched) return undefined
  const end = start + matched[0].length
  return { value: matched[0], start, end, tokenEnd: end }
}

function matchPair(source: string, open: number, left: string, right: string): number {
  if (source[open] !== left) return -1
  let depth = 0
  let quote = ''
  let line = false
  let block = false
  for (let index = open; index < source.length; index++) {
    const ch = source[index]
    if (line) {
      if (ch === '\n') line = false
      continue
    }
    if (block) {
      if (ch === '*' && source[index + 1] === '/') {
        block = false
        index++
      }
      continue
    }
    if (quote) {
      if (ch === '\\') {
        index++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '/' && source[index + 1] === '/') {
      line = true
      index++
      continue
    }
    if (ch === '/' && source[index + 1] === '*') {
      block = true
      index++
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      continue
    }
    if (ch === left) depth++
    else if (ch === right) {
      depth--
      if (depth === 0) return index
    }
  }
  return -1
}

function skipJsTrivia(source: string, start: number): number {
  let index = start
  while (index < source.length) {
    const ch = source[index]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      index++
      continue
    }
    if (ch === '/' && source[index + 1] === '/') {
      index += 2
      while (index < source.length && source[index] !== '\n') index++
      continue
    }
    if (ch === '/' && source[index + 1] === '*') {
      index += 2
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index++
      index = Math.min(source.length, index + 2)
      continue
    }
    break
  }
  return index
}

function skipSpace(source: string, start: number): number {
  let index = start
  while (source[index] === ' ' || source[index] === '\t' || source[index] === '\n' || source[index] === '\r') index++
  return index
}

function propertyIndent(source: string, object: Obj): string {
  const base = indentAt(source, object.close)
  const lines = source.slice(object.open + 1, object.close).split('\n')
  for (const line of lines) {
    const indent = /^[ \t]+/.exec(line)?.[0]
    if (indent && indent.length > base.length && line.trim()) return indent
  }
  return base + (base.includes('\t') ? '\t' : '    ')
}

function deeper(indent: string): string {
  return indent + (indent.includes('\t') ? '\t' : '    ')
}

function indentAt(source: string, offset: number): string {
  const lineStart = source.lastIndexOf('\n', Math.max(0, offset - 1)) + 1
  return /^[ \t]*/.exec(source.slice(lineStart))?.[0] || ''
}

function isIdent(name: string): boolean {
  return /^[$A-Za-z_][$0-9A-Za-z_]*$/.test(name)
}

function isBoundary(ch: string | undefined): boolean {
  return ch === undefined || !/[$0-9A-Za-z_]/.test(ch)
}
