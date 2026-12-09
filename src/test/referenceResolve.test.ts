/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as assert from 'assert'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { bundledRipgrepPath, searchWithBundledRipgrep } from '../commands/reference/bundledSearch'
import { enabledExcludePatterns, isExcluded } from '../commands/reference/excludePaths'
import { searchReferences as searchWithRipgrep } from '../commands/reference/searchReferences'

const rgPath = bundledRipgrepPath(path.resolve(__dirname, '../..'))
const searchReferences = searchWithRipgrep.bind(undefined, rgPath)

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

describe('miniprogram references', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'minapp-references-'))
  const relative = (file: string) => path.relative(root, file).split(path.sep).join('/')

  before(() => {
    write(path.join(root, 'app.json'), `{
      "pages": ["pages/entry/index"],
      "usingComponents": { "btn": "@demo/ui/button/index" }
    }`)
    write(path.join(root, 'module.config.json'), `{
      "subPackages": [{ "root": "pages/entry", "pages": ["index"] }]
    }`)
    write(path.join(root, 'pages/entry/index.js'), 'Page({})\n')
    write(path.join(root, 'pages/entry/index.wxml'), '<import src="./components/cell/index.wxml" />\n')
    write(path.join(root, 'pages/entry/index.json'), '{ "usingComponents": { "cell": "./components/cell/index" } }\n')
    write(path.join(root, 'pages/entry/index.wxss'), '@import "./components/cell/index.wxss";\n')
    write(path.join(root, 'pages/entry/logic/actions.js'), "import { pay } from '../index'\n")
    write(path.join(root, 'pages/entry/components/cell/index.js'), 'Component({})\n')
    write(path.join(root, 'pages/entry/components/cell/index.wxml'), '<view />\n')
    write(path.join(root, 'pages/entry/components/cell/index.wxss'), '.cell {}\n')
    write(path.join(root, 'pages/other/index.json'), '{ "usingComponents": { "entry": "../entry/index", "cell": "../entry/components/cell/index" } }\n')
    write(path.join(root, 'pages/other/index.js'), 'Page({})\n')
    write(path.join(root, 'pkg/ui/package.json'), '{ "name": "@demo/ui" }\n')
    write(path.join(root, 'pkg/ui/src/components/button/index.js'), 'Component({})\n')
  })

  it('file references include pages, components, scripts and sibling files', async () => {
    const hits = await searchReferences(path.join(root, 'pages/entry/index.js'), false, [root])
    const specs = hits.map(hit => `${relative(hit.file)} => ${hit.spec}`)
    assert.ok(specs.some(item => item.startsWith('app.json => pages/entry/index')), specs.join('\n'))
    assert.ok(specs.some(item => item.startsWith('module.config.json => pages/entry/index')), specs.join('\n'))
    assert.ok(specs.some(item => item.includes('pages/other/index.json => ../entry/index')), specs.join('\n'))
    assert.ok(specs.some(item => item.includes('pages/entry/logic/actions.js => ../index')), specs.join('\n'))
    assert.ok(!specs.some(item => item.includes('./components/cell/index')), specs.join('\n'))
  })

  it('component wxml is referenced by path without extension', async () => {
    const hits = await searchReferences(path.join(root, 'pages/entry/components/cell/index.wxml'), false, [root])
    const files = hits.map(hit => relative(hit.file))
    assert.ok(files.includes('pages/entry/index.json'), files.join('\n'))
    assert.ok(files.includes('pages/other/index.json'), files.join('\n'))
    assert.ok(files.includes('pages/entry/index.wxml'), files.join('\n'))
  })

  it('directory references stay outside the directory', async () => {
    const hits = await searchReferences(path.join(root, 'pages/entry'), true, [root])
    const files = hits.map(hit => relative(hit.file))
    assert.ok(files.includes('app.json'), files.join('\n'))
    assert.ok(files.includes('module.config.json'), files.join('\n'))
    assert.ok(files.includes('pages/other/index.json'), files.join('\n'))
    assert.ok(!files.some(file => file.startsWith('pages/entry/')), files.join('\n'))
  })

  it('package specifier resolves to the package source', async () => {
    const hits = await searchReferences(path.join(root, 'pkg/ui/src/components/button/index.js'), false, [root])
    const files = hits.map(hit => relative(hit.file))
    assert.deepStrictEqual(files, ['app.json'])
  })

  it('exclude globs filter paths', () => {
    const legacy = path.join(root, 'src/legacy/a.js')
    const current = path.join(root, 'src/current/a.js')
    const spec = path.join(root, 'test/button.spec.js')
    const mock = path.join(root, 'mock/ref.json')
    const page = path.join(root, 'pages/entry/index.json')
    assert.strictEqual(isExcluded(legacy, [root], ['src/legacy']), true)
    assert.strictEqual(isExcluded(current, [root], ['src/legacy']), false)
    assert.strictEqual(isExcluded(spec, [root], ['*.spec.js']), true)
    assert.strictEqual(isExcluded(mock, [root], ['**/mock/**']), true)
    assert.strictEqual(isExcluded(page, [root], ['**/mock/**']), false)
    assert.strictEqual(isExcluded(mock, [root], [path.join(root, 'mock')]), true)
    assert.strictEqual(isExcluded(legacy, [root], []), false)
    assert.strictEqual(isExcluded(legacy, [root], ['*', '**', '  ']), false)
    assert.deepStrictEqual(enabledExcludePatterns({
      '**/mock/**': true,
      'src/legacy': false,
      '  ': true,
      '*.spec.js': true,
      skipped: 'true',
    }), ['**/mock/**', '*.spec.js'])
    assert.deepStrictEqual(enabledExcludePatterns(null), [])
    assert.deepStrictEqual(enabledExcludePatterns(['**/mock/**']), [])
  })

  it('exclude patterns drop matching reference files', async () => {
    write(path.join(root, 'mock/ref.json'), '{ "usingComponents": { "entry": "../pages/entry/index" } }\n')
    const target = path.join(root, 'pages/entry/index.js')
    const before = await searchReferences(target, false, [root])
    assert.ok(before.some(hit => hit.file === path.normalize(path.join(root, 'mock/ref.json'))), before.map(hit => hit.file).join('\n'))
    const after = await searchReferences(target, false, [root], undefined, ['**/mock/**'])
    assert.ok(!after.some(hit => hit.file.includes(`${path.sep}mock${path.sep}`)), after.map(hit => hit.file).join('\n'))
    assert.ok(after.some(hit => path.basename(hit.file) === 'app.json'))
  })

  it('finds cross-package component directory paths and refreshes changed files', async () => {
    const target = path.join(root, 'packages/b/components/card/index.wxml')
    const source = path.join(root, 'packages/a/pages/index.json')
    write(target, '<view />')
    write(source, '{"usingComponents":{"card":"../../b/components/card"}}')
    const search = async () => (await searchReferences(target, false, [root])).map(hit => hit.spec)
    assert.deepStrictEqual(await search(), ['../../b/components/card'])
    assert.deepStrictEqual(await search(), ['../../b/components/card'])
    write(source, '{"usingComponents":{}}')
    assert.deepStrictEqual(await search(), [])
    write(source, '{"usingComponents":{"card":"/packages/b/components/card"}}')
    assert.deepStrictEqual(await search(), ['/packages/b/components/card'])
    fs.unlinkSync(source)
    assert.deepStrictEqual(await search(), [])
  })

  it('stops without returning hits when already cancelled', async () => {
    const target = path.join(root, 'pages/entry/index.js')
    assert.deepStrictEqual(await searchReferences(target, false, [root], () => true), [])
  })

  it('uses the packaged search program and preserves spaces in file paths', async () => {
    const file = path.join(root, 'paths with spaces/proof.js')
    write(file, 'bundledSearchProof')
    const hits = await searchWithBundledRipgrep(rgPath, root, ['-lF', '-e', 'bundledSearchProof'])
    assert.deepStrictEqual(hits, [file])
  })

  it('fails explicitly when the packaged binary is missing, without returning partial results', async () => {
    const target = path.join(root, 'pages/entry/index.js')
    await assert.rejects(searchWithRipgrep(path.join(root, 'missing-rg'), target, false, [root]), /无法启动扩展自带的 ripgrep/)
  })

  it('unrelated file has no references', async () => {
    const hits = await searchReferences(path.join(root, 'pages/other/index.js'), false, [root])
    assert.deepStrictEqual(hits, [])
  })
})
