// 浏览器端产物检查（在 build 之后跑）：
//   - 整个包只有一个浏览器入口 client.js；每个页面一个按需块 client.<名字>.js；
//   - 每个产物都套了 __ModuleLoader__.load 壳，块带 chunk 字段，入口不带；
//   - 按需引用全部是 require.async，没有残留同步 require；
//   - 没有打进第二份 React；
//   - 页面专有字符串只在各自的块里，不在入口里（首屏不下载页面代码）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadManifestsStrict } from '../lib.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const distDir = path.join(root, 'packages', 'dsh-harness', 'dist')
const pkgDir = path.join(root, 'packages', 'dsh-harness')
const CLIENT_CHUNK_FILE = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/

function readDist() {
  assert.ok(fs.existsSync(distDir), '缺少 packages/dsh-harness/dist；先运行 build')
  const names = fs.readdirSync(distDir).filter((name) => name.endsWith('.js')).sort()
  return new Map(names.map((name) => [name, fs.readFileSync(path.join(distDir, name), 'utf8')]))
}

test('浏览器端只有一个入口模块：client.js 是唯一不带 chunk 的产物', () => {
  const files = readDist()
  assert.ok(files.has('client.js'), '必须有 dist/client.js')
  for (const [name, text] of files) {
    assert.ok(text.startsWith('window.__ModuleLoader__.load({id:"dsh-harness"'), `${name} 缺加载壳`)
    const hasChunk = /^window\.__ModuleLoader__\.load\(\{id:"dsh-harness",chunk:"client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js"/.test(text)
    if (name === 'client.js') assert.equal(hasChunk, false, '入口不能带 chunk 字段')
    else {
      assert.ok(hasChunk, `${name} 必须带 chunk 字段`)
      assert.match(name, CLIENT_CHUNK_FILE)
    }
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'))
  assert.equal(pkg.exports['./client'], './dist/client.js')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.ok(pkg.files.includes('dist'), 'files 必须含 dist（否则发布后块不会随包走）')
})

test('每个页面各占一个按需块，入口用 require.async 引用且不含页面专有内容', () => {
  const modules = loadManifestsStrict(root)
  const files = readDist()
  const entry = files.get('client.js')
  const expectedChunks = modules.flatMap((module) =>
    module.pages.map((page) => `client.${path.basename(page.component).replace(/\.[^.]+$/, '')}.js`),
  )
  for (const chunk of expectedChunks) {
    assert.ok(files.has(chunk), `缺少页面块 ${chunk}（现有：${[...files.keys()].join(', ')}）`)
    assert.ok(entry.includes(`require.async("./${chunk}")`), `入口没有 require.async 引用 ${chunk}`)
  }
  assert.ok(!entry.includes('Promise.resolve().then(() => require("./client.'), '入口仍有同步 require 的块引用')
  const asyncCount = [...entry.matchAll(/require\.async\("\.\/client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js"\)/g)].length
  assert.equal(asyncCount, expectedChunks.length)

  // 页面专有内容只在块里；入口只有元数据（label/order/component 路径）。
  const shell = files.get(expectedChunks.find((name) => name.includes('ShellPage')))
  const memory = files.get(expectedChunks.find((name) => name.includes('MemoryPage')))
  assert.ok(shell.includes('data-harness-page": "shell"') && shell.includes('点击计数'))
  assert.ok(memory.includes('data-harness-page": "memory"') && memory.includes('点击计数'))
  assert.ok(!entry.includes('data-harness-counter'), '入口不该含页面 DOM')
  assert.ok(!entry.includes('点击计数'), '入口不该含页面代码')
})

test('产物没有打进第二份 React，React 从宿主模块表 require', () => {
  const files = readDist()
  const markers = ['react.transitional.element', 'ReactCurrentDispatcher', 'REACT_ELEMENT_TYPE']
  for (const [name, text] of files) {
    for (const marker of markers) {
      assert.ok(!text.includes(marker), `${name} 里打进了 React 实现（${marker}）`)
    }
    // 页面用不用 hook 决定它 require 哪个 React 入口：用 useState 的块取 "react"，
    // 只用 JSX 的块取 "react/jsx-runtime"。两者都是宿主模块表给的，都算「没打进第二份 React」。
    const requiresReact = text.includes('require("react"') || text.includes('require("react/jsx-runtime"')
    assert.ok(requiresReact, `${name} 应该从宿主模块表取 React（"react" 或 "react/jsx-runtime"）`)
  }
})
