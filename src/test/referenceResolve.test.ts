/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import * as assert from 'assert'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { enabledExcludePatterns, isExcluded } from '../commands/reference/excludePaths'
import { searchReferences } from '../commands/reference/searchReferences'

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

describe('miniprogram references', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'minapp-references-'))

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
    const specs = hits.map(hit => `${path.relative(root, hit.file)} => ${hit.spec}`)
    assert.ok(specs.some(item => item.startsWith('app.json => pages/entry/index')), specs.join('\n'))
    assert.ok(specs.some(item => item.startsWith('module.config.json => pages/entry/index')), specs.join('\n'))
    assert.ok(specs.some(item => item.includes('pages/other/index.json => ../entry/index')), specs.join('\n'))
    assert.ok(specs.some(item => item.includes('pages/entry/logic/actions.js => ../index')), specs.join('\n'))
    assert.ok(!specs.some(item => item.includes('./components/cell/index')), specs.join('\n'))
  })

  it('component wxml is referenced by path without extension', async () => {
    const hits = await searchReferences(path.join(root, 'pages/entry/components/cell/index.wxml'), false, [root])
    const files = hits.map(hit => path.relative(root, hit.file))
    assert.ok(files.includes('pages/entry/index.json'), files.join('\n'))
    assert.ok(files.includes('pages/other/index.json'), files.join('\n'))
    assert.ok(files.includes('pages/entry/index.wxml'), files.join('\n'))
  })

  it('directory references stay outside the directory', async () => {
    const hits = await searchReferences(path.join(root, 'pages/entry'), true, [root])
    const files = hits.map(hit => path.relative(root, hit.file))
    assert.ok(files.includes('app.json'), files.join('\n'))
    assert.ok(files.includes('module.config.json'), files.join('\n'))
    assert.ok(files.includes('pages/other/index.json'), files.join('\n'))
    assert.ok(!files.some(file => file.startsWith('pages/entry/')), files.join('\n'))
  })

  it('package specifier resolves to the package source', async () => {
    const hits = await searchReferences(path.join(root, 'pkg/ui/src/components/button/index.js'), false, [root])
    const files = hits.map(hit => path.relative(root, hit.file))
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

  it('unrelated file has no references', async () => {
    const hits = await searchReferences(path.join(root, 'pages/other/index.js'), false, [root])
    assert.deepStrictEqual(hits, [])
  })
})
