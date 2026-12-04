/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

export function hasSelector(source: string, selector: string): boolean {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\w-])${escaped}(?![\\w-])`).test(source)
}

export function appendSelector(source: string, selector: string): string | undefined {
  if (!selector || hasSelector(source, selector)) return undefined
  const prefix = source.length === 0 || source.endsWith('\n') ? '' : '\n'
  return `${source}${prefix}${selector} {\n\n}\n`
}
