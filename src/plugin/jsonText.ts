/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

interface KeyToken {
  value: string
  tokenEnd: number
}

interface PropertySpan {
  name: string
  valueStart: number
  valueEnd: number
}

interface RootSpan {
  open: number
  close: number
}

export function insertPagePath(content: string, pagePath: string): string {
  const root = rootObject(content)
  if (!root || !pagePath.trim()) return content
  const props = properties(content, root.open, root.close)
  const pages = props.find(item => item.name === 'pages')
  const literal = JSON.stringify(pagePath)
  if (!pages) return insertProperty(content, root, props, 'pages', `[${literal}]`)
  if (content[pages.valueStart] !== '[') return content
  const arrayClose = matchClose(content, pages.valueStart)
  if (arrayClose < 0) return content
  const items = arrayStrings(content, pages.valueStart, arrayClose)
  if (items.some(item => item === pagePath)) return content
  return insertBeforeClose(content, pages.valueStart, arrayClose, literal, lastValueEnd(content, pages.valueStart, arrayClose))
}

export function insertUsingComponent(content: string, name: string, spec: string): string {
  const root = rootObject(content)
  if (!root || !name.trim()) return content
  const props = properties(content, root.open, root.close)
  const using = props.find(item => item.name === 'usingComponents')
  const entry = `${JSON.stringify(name)}: ${JSON.stringify(spec)}`
  if (!using) return insertProperty(content, root, props, 'usingComponents', `{\n${entry}\n}`)
  if (content[using.valueStart] !== '{') return content
  const objectClose = matchClose(content, using.valueStart)
  if (objectClose < 0) return content
  const fields = properties(content, using.valueStart, objectClose)
  if (fields.some(item => item.name === name)) return content
  return insertBeforeClose(content, using.valueStart, objectClose, entry, fields.length ? fields[fields.length - 1].valueEnd : undefined)
}

function insertProperty(content: string, root: RootSpan, props: PropertySpan[], name: string, rawValue: string): string {
  const indent = childIndent(content, root.open)
  const closeIndent = indentAt(content, root.close)
  const block = `\n${indent}${JSON.stringify(name)}: ${rawValue}`
  if (!props.length) return content.slice(0, root.close) + block + `\n${closeIndent}` + content.slice(root.close)
  const comma = hasCommaBetween(content, props[props.length - 1].valueEnd, root.close) ? '' : ','
  return content.slice(0, root.close) + comma + block + `\n${closeIndent}` + content.slice(root.close)
}

function insertBeforeClose(content: string, open: number, close: number, literal: string, after: number | undefined): string {
  const indent = childIndent(content, open)
  const closeIndent = indentAt(content, close)
  const comma = after !== undefined && !hasCommaBetween(content, after, close) ? ',' : ''
  return content.slice(0, close) + `${comma}\n${indent}${literal}` + `\n${closeIndent}` + content.slice(close)
}

function lastValueEnd(content: string, open: number, close: number): number | undefined {
  let index = open + 1
  let last: number | undefined
  while (index < close) {
    index = skipTrivia(content, index)
    if (index >= close || content[index] === ']' || content[index] === '}') break
    const next = skipValue(content, index)
    if (next <= index) break
    last = next
    index = skipTrivia(content, next)
    if (content[index] === ',') index++
  }
  return last
}

function rootObject(content: string): RootSpan | undefined {
  let index = content.charCodeAt(0) === 0xfeff ? 1 : 0
  index = skipTrivia(content, index)
  if (content[index] !== '{') return undefined
  const close = matchClose(content, index)
  if (close < 0) return undefined
  return { open: index, close }
}

function properties(content: string, open: number, close: number): PropertySpan[] {
  const found: PropertySpan[] = []
  let index = open + 1
  while (index < close) {
    index = skipTrivia(content, index)
    if (index >= close || content[index] === '}') break
    const key = readKey(content, index)
    if (!key) break
    index = skipTrivia(content, key.tokenEnd)
    if (content[index] !== ':') break
    index = skipTrivia(content, index + 1)
    const valueEnd = skipValue(content, index)
    if (valueEnd <= index) break
    found.push({ name: key.value, valueStart: index, valueEnd })
    index = skipTrivia(content, valueEnd)
    if (content[index] === ',') index++
  }
  return found
}

function arrayStrings(content: string, open: number, close: number): string[] {
  const found: string[] = []
  let index = open + 1
  while (index < close) {
    index = skipTrivia(content, index)
    if (index >= close || content[index] === ']') break
    if (content[index] === '"' || content[index] === "'") {
      const token = readString(content, index)
      if (!token) break
      found.push(token.value)
      index = skipTrivia(content, token.tokenEnd)
      if (content[index] === ',') index++
      continue
    }
    const next = skipValue(content, index)
    if (next <= index) break
    index = skipTrivia(content, next)
    if (content[index] === ',') index++
  }
  return found
}

function hasCommaBetween(content: string, start: number, end: number): boolean {
  let index = start
  while (index < end) {
    index = skipTrivia(content, index)
    if (index >= end) return false
    return content[index] === ','
  }
  return false
}

function childIndent(content: string, open: number): string {
  const lineEnd = content.indexOf('\n', open)
  if (lineEnd >= 0) {
    const matched = /^[ \t]+/.exec(content.slice(lineEnd + 1))
    if (matched) return matched[0]
  }
  return indentAt(content, open) + '    '
}

function indentAt(content: string, offset: number): string {
  const lineStart = content.lastIndexOf('\n', Math.max(0, offset - 1)) + 1
  const matched = /^[ \t]*/.exec(content.slice(lineStart))
  return matched ? matched[0] : ''
}

function readKey(content: string, start: number): KeyToken | undefined {
  if (content[start] === '"' || content[start] === "'") {
    const token = readString(content, start)
    return token ? { value: token.value, tokenEnd: token.tokenEnd } : undefined
  }
  const matched = /^[A-Za-z_$][\w$]*/.exec(content.slice(start))
  if (!matched) return undefined
  return { value: matched[0], tokenEnd: start + matched[0].length }
}

function readString(content: string, start: number): { value: string; tokenEnd: number } | undefined {
  const quote = content[start]
  if (quote !== '"' && quote !== "'") return undefined
  let value = ''
  let index = start + 1
  while (index < content.length) {
    const ch = content[index]
    if (ch === '\\') {
      if (index + 1 >= content.length) return undefined
      value += content[index + 1] === 'n' ? '\n' : content[index + 1]
      index += 2
      continue
    }
    if (ch === quote) return { value, tokenEnd: index + 1 }
    if (ch === '\n' || ch === '\r') return undefined
    value += ch
    index++
  }
  return undefined
}

function skipValue(content: string, start: number): number {
  const ch = content[start]
  if (ch === '"' || ch === "'") {
    const token = readString(content, start)
    return token ? token.tokenEnd : start
  }
  if (ch === '{' || ch === '[') {
    const close = matchClose(content, start)
    return close < 0 ? start : close + 1
  }
  let index = start
  while (index < content.length) {
    const current = content[index]
    if (current === ',' || current === '}' || current === ']' || current === '/' || current === '\n' || current === '\r') break
    if (current === ' ' || current === '\t') break
    index++
  }
  return index
}

function matchClose(content: string, open: number): number {
  const pairs: { [key: string]: string } = { '{': '}', '[': ']' }
  const closing = pairs[content[open]]
  if (!closing) return -1
  const stack = [closing]
  let index = open + 1
  while (index < content.length && stack.length) {
    const ch = content[index]
    if (ch === '"' || ch === "'") {
      const token = readString(content, index)
      if (!token) return -1
      index = token.tokenEnd
      continue
    }
    if (ch === '/' && (content[index + 1] === '/' || content[index + 1] === '*')) {
      index = skipTrivia(content, index)
      continue
    }
    if (ch === '{' || ch === '[') {
      stack.push(pairs[ch])
      index++
      continue
    }
    if (ch === '}' || ch === ']') {
      if (ch !== stack[stack.length - 1]) return -1
      stack.pop()
      if (!stack.length) return index
      index++
      continue
    }
    index++
  }
  return -1
}

function skipTrivia(content: string, start: number): number {
  let index = start
  while (index < content.length) {
    const ch = content[index]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      index++
      continue
    }
    if (ch === '/' && content[index + 1] === '/') {
      index += 2
      while (index < content.length && content[index] !== '\n') index++
      continue
    }
    if (ch === '/' && content[index + 1] === '*') {
      index += 2
      while (index < content.length && !(content[index] === '*' && content[index + 1] === '/')) index++
      index = Math.min(content.length, index + 2)
      continue
    }
    break
  }
  return index
}
