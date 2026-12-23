// SH1 检查：dsh-harness 构建产物（dist 块名 / require.async 数量 / 入口不含页面 DOM）；
// lib/modules/shell/shell.js 能否被 Node 直接加载。
// 用法：CHK_WORKTREE=<sh1 worktree> node artifacts-check.mjs
import fs from 'node:fs'
import path from 'node:path'

const WORKTREE = process.env.CHK_WORKTREE ?? '/home/xirizhi/work/worktrees/dsh-plugins/sh1'
const distDir = path.join(WORKTREE, 'packages/dsh-harness/dist')
let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
  if (!ok) failures += 1
}

const jsFiles = fs.readdirSync(distDir).filter((f) => f.endsWith('.js')).sort()
check('dist 块名 = client.js + client.DesignSystemPage.js + client.MemoryPage.js',
  JSON.stringify(jsFiles) === JSON.stringify(['client.DesignSystemPage.js', 'client.MemoryPage.js', 'client.js']),
  JSON.stringify(jsFiles))

const entry = fs.readFileSync(path.join(distDir, 'client.js'), 'utf8')
const asyncCalls = [...entry.matchAll(/require\.async\("\.\/client\.[A-Za-z0-9._-]+\.js"\)/g)].length
check('入口有 2 处 require.async（每页一处；另 1 处是注释，不计）', asyncCalls === 2, `calls=${asyncCalls} raw=${entry.split('require.async').length - 1}`)
check('入口不含页面 DOM 标记', !entry.includes('data-harness-page": "') && !entry.includes('data-dsh-design-system'))
check('入口引用两个按需块', entry.includes('./client.DesignSystemPage.js') && entry.includes('./client.MemoryPage.js'))

for (const name of jsFiles) {
  const text = fs.readFileSync(path.join(distDir, name), 'utf8')
  check(`${name} 有 __ModuleLoader__.load 壳`, text.startsWith('window.__ModuleLoader__.load({id:"dsh-harness"'))
  if (name === 'client.js') check('入口不带 chunk 字段', !/chunk:"client\./.test(text))
  else check(`${name} 带自己的 chunk 字段`, text.includes(`chunk:"${name}"`), name)
}

const mod = await import(path.join(WORKTREE, 'packages/dsh-harness/lib/modules/shell/shell.js'))
check('Node 可加载 lib/modules/shell/shell.js', typeof mod.apply === 'function' && mod.name === 'harness-shell' && JSON.stringify(mod.inject) === JSON.stringify(['webServer']) && mod.INFO_PATH === '/api/harness/shell/info',
  `exports=${Object.keys(mod).join(',')} name=${mod.name} inject=${JSON.stringify(mod.inject)} INFO_PATH=${mod.INFO_PATH}`)

console.log(`SUMMARY fail=${failures}`)
process.exit(failures === 0 ? 0 : 1)
