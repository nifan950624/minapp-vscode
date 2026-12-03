/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

/** 光标所在引号字符串的内部范围，不含引号。路径里的 - / . 都算在同一段里。 */
export function quotedInnerRange(content: string, offset: number): { start: number; end: number } | undefined {
  if (offset < 0 || content.length === 0) return undefined
  const index = Math.min(offset, content.length)
  const lineStart = content.lastIndexOf('\n', Math.max(0, index - 1)) + 1
  const lineBreak = content.indexOf('\n', index)
  const lineEnd = lineBreak < 0 ? content.length : lineBreak
  let cursor = lineStart
  while (cursor < lineEnd) {
    const quote = content[cursor]
    if (quote !== '"' && quote !== "'") {
      cursor++
      continue
    }
    let end = cursor + 1
    while (end < lineEnd) {
      if (content[end] === '\\') {
        end += 2
        continue
      }
      if (content[end] === quote) break
      end++
    }
    if (end >= lineEnd || content[end] !== quote) return undefined
    if (index >= cursor && index <= end) return { start: cursor + 1, end }
    cursor = end + 1
  }
  return undefined
}
