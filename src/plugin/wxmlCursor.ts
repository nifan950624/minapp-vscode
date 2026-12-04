/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

export interface TextHit {
  name: string
  start: number
  end: number
  selector: string
}

export function eventAt(content: string, offset: number): TextHit | undefined {
  const regexp = /\b((?:capture-bind|capture-catch|mut-bind|bind|catch):?[A-Za-z_][\w-]*)\s*=\s*(['"])([^'"]*)\2/g
  let match: RegExpExecArray | null
  while ((match = regexp.exec(content))) {
    const value = match[3]
    if (!/^[$A-Za-z_][$0-9A-Za-z_]*$/.test(value)) continue
    const start = match.index + match[0].lastIndexOf(value)
    const end = start + value.length
    if (offset >= start && offset <= end) return { name: value, start, end, selector: value }
  }
  return undefined
}

export function classTokenAt(content: string, offset: number): TextHit | undefined {
  const regexp = /\b(class|id)\s*=\s*(['"])([^'"]*)\2/g
  let match: RegExpExecArray | null
  while ((match = regexp.exec(content))) {
    const kind = match[1]
    const value = match[3]
    const valueStart = match.index + match[0].lastIndexOf(value)
    if (offset < valueStart || offset > valueStart + value.length) continue
    let cursor = 0
    for (const token of value.split(/(\s+)/)) {
      const start = valueStart + cursor
      const end = start + token.length
      cursor += token.length
      if (!token || /^\s+$/.test(token) || token.includes('{') || token.includes('}')) continue
      if (offset >= start && offset <= end && /^[A-Za-z_][\w-]*$/.test(token)) {
        return { name: token, start, end, selector: (kind === 'id' ? '#' : '.') + token }
      }
    }
  }
  return undefined
}
