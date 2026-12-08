const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

// A focused regression guard, not a replacement for the WeChat WXSS compiler.
function universalSelectors(css) {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const selectors = [...withoutComments.matchAll(/(?:^|[{}])([^{}]+)\{/g)]
  return selectors.map(match => match[1].trim()).filter(selector =>
    /(^|[\s>+~,])\*(?=$|[\s.#:\[>+~,])/.test(selector)
  )
}

function wxssFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name)
    return entry.isDirectory() ? wxssFiles(file) : entry.name.endsWith('.wxss') ? [file] : []
  })
}

test('detects universal selectors, including Vue scoped output', () => {
  assert.deepEqual(universalSelectors('.row>*.data-v-test{flex:1}'), ['.row>*.data-v-test'])
  assert.deepEqual(universalSelectors('.first{color:red}.row>*{flex:1}'), ['.row>*'])
  assert.deepEqual(universalSelectors('*{margin:0}'), ['*'])
  assert.deepEqual(universalSelectors('.a, .row *{flex:1}'), ['.a, .row *'])
  assert.deepEqual(universalSelectors('/* * */ .row-item{width:calc(2 * 10rpx)}'), [])
})

test('compiled mp-weixin styles do not contain universal selectors', () => {
  const output = path.resolve(__dirname, '../dist/build/mp-weixin')
  assert.ok(fs.existsSync(output), 'Run npm run build:mp-weixin before checking WXSS')
  const files = wxssFiles(output)
  assert.ok(files.length > 0, 'No compiled WXSS files found')
  for (const file of files) {
    assert.deepEqual(universalSelectors(fs.readFileSync(file, 'utf8')), [], file)
  }
  const page = fs.readFileSync(path.join(output, 'pages/index/index.wxss'), 'utf8')
  assert.match(page, /\.row-item\b[^{}]*\{[^{}]*flex:1/, 'Row children must retain equal-width layout')
  const template = fs.readFileSync(path.join(output, 'pages/index/index.wxml'), 'utf8')
  assert.equal((template.match(/\brow-item\b/g) || []).length, 7, 'All row inputs and buttons need the explicit layout class')
})
