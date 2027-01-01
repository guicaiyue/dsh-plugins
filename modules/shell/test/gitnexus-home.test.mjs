import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import { React, act, click, settle } from './design-page-harness.mjs'
import { createRoot } from 'react-dom/client'

// 直接挂载页面源码，复用真实共享控件；未用到的宿主浮层钩子不依赖浏览器模块加载器。
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === '@deepseek-ai/dsh-client-ui-primitives') {
      return { shortCircuit: true, url: 'data:text/javascript,export const useModalLayer=null,useDismissOnOutsidePointer=null' }
    }
    return next(name, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    })
    return { shortCircuit: true, format: 'module', source: outputText }
  },
})
const { GitNexusWatchPage } = await import('../src/client/gitnexus-watch/GitNexusWatchPage.tsx')
hooks.deregister()

async function mount(t, request) {
  t.mock.method(globalThis, 'fetch', request)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  t.after(async () => {
    await act(async () => root.unmount())
    container.remove()
  })
  await act(async () => root.render(React.createElement(GitNexusWatchPage)))
  await settle()
  return container
}

const path = '/api/harness/gitnexus-watch'
const missing = { installed: false, installing: false, canInstall: true, detail: '未检测到可用的 GitNexus。' }
const ok = value => Response.json({ ok: true, value })

test('首页只检测环境，显式安装后显示宿主验证结果；监听页按需读取', async t => {
  const requests = []
  const root = await mount(t, async (url, init) => {
    requests.push([url, init.method ?? 'GET', init.body])
    if (url === path) return ok({ repositories: [] })
    return ok(init.method === 'POST'
      ? { installed: true, installing: false, source: 'managed', version: '1.6.12', path: '/private/gitnexus',
          tools: ['query', 'context'], skills: ['gitnexus-exploring'] }
      : missing)
  })
  const [home, watch] = root.querySelectorAll('[role=tab]')
  assert.equal(home.getAttribute('aria-selected'), 'true')
  assert.equal(root.querySelector('[data-harness-page="shell:gitnexus-watch"] h3').textContent, 'GitNexus 索引')
  assert.deepEqual(requests, [[`${path}/environment`, 'GET', undefined]])
  assert.match(root.textContent, /未安装/)
  await click(root.querySelector('[data-gnw-action=install]'))
  assert.deepEqual(requests[1], [`${path}/environment`, 'POST', '{}'])
  assert.match(root.textContent, /已安装.*1\.6\.12.*私有安装.*\/private\/gitnexus/)
  assert.match(root.textContent, /MCP 工具2 项query · context.*技能1 项gitnexus-exploring/)
  assert.ok(root.textContent.includes("'/private/gitnexus' analyze . --index-only"))
  assert.equal(root.querySelector('[data-gnw-action=install]'), null)
  await click(watch)
  assert.equal(requests[2][0], path)
  assert.ok(root.querySelector('[data-gnw-empty]'))
  assert.match(root.querySelector('[data-gnw-empty]').textContent, /首页/)
  await click(home)
  assert.equal(root.querySelector('[data-gnw-empty]'), null)
  assert.equal(requests.length, 3)
})

test('已安装 PATH 命令不等于 MCP 已连接，缺少清单时提示重新检测', async t => {
  const root = await mount(t, async () => ok({
    installed: true, installing: false, source: 'path', version: '1.6.12', path: '/usr/bin/gitnexus',
  }))
  assert.match(root.textContent, /系统 PATH.*MCP 正在连接或尚未启用，请稍后重新检测/)
  assert.equal(root.querySelector('[data-gnw-action=install]'), null)
})

test('检测异常不误报未安装，安装失败保留原因，缺 npm 不可安装', async t => {
  const responses = [ok({}), ok(missing), Response.json({ ok: false, error: { message: '下载失败' } }, { status: 502 }),
    ok({ ...missing, canInstall: false, detail: '宿主未找到可用的 npm。' })]
  const root = await mount(t, async () => responses.shift())
  const install = () => root.querySelector('[data-gnw-action=install]')
  const check = () => click(root.querySelector('[data-gnw-action=check]'))
  assert.match(root.textContent, /检测失败/)
  assert.equal(install(), null)
  await check()
  await click(install())
  assert.match(root.textContent, /安装失败：下载失败/)
  assert.equal(install().disabled, false)
  await check()
  assert.match(root.textContent, /未找到可用的 npm/)
  assert.equal(install(), null)
})
