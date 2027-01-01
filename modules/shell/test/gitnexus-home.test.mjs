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
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export function useModalLayer(){};export function useDismissOnOutsidePointer(){}',
      }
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
const installed = {
  installed: true, installing: false, source: 'managed', version: '1.6.12', path: '/private/gitnexus',
  tools: ['query', 'context'], skills: ['gitnexus-exploring'],
  registry: { url: 'https://registry.npmmirror.com', label: '淘宝镜像' },
}
const ok = value => Response.json({ ok: true, value })
const dialog = () => document.querySelector('[role=dialog]')

test('首页只检测环境，显式安装后显示宿主验证结果；监听页按需读取', async t => {
  const requests = []
  const root = await mount(t, async (url, init) => {
    requests.push([url, init.method ?? 'GET', init.body])
    if (url === path) return ok({ repositories: [] })
    return ok(init.method === 'POST' ? installed : missing)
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
  assert.ok(dialog())
  assert.match(dialog().textContent, /GitNexus 安装完成/)
  assert.match(dialog().textContent, /下载源：淘宝镜像/)
  await click(dialog().querySelector('[data-gnw-action=finish]'))
  assert.equal(dialog(), null)
  await click(watch)
  assert.equal(requests[2][0], path)
  assert.ok(root.querySelector('[data-gnw-empty]'))
  assert.match(root.querySelector('[data-gnw-empty]').textContent, /首页/)
  await click(home)
  assert.equal(root.querySelector('[data-gnw-empty]'), null)
  assert.equal(requests.length, 3)
})

test('安装过程弹窗展示阶段与耗时，完成前不可关闭，完成后可关闭', async t => {
  let finish
  const post = new Promise(resolve => { finish = resolve })
  // 断言失败时也要让挂起的 POST 结束，避免测试进程一直等到超时。
  t.after(() => finish())
  let gets = 0
  const root = await mount(t, async (url, init) => {
    if (init.method === 'POST') {
      await post
      return ok(installed)
    }
    gets += 1
    return ok(gets === 1 ? missing : {
      installed: false, installing: true, canInstall: false, detail: '正在安装 GitNexus。',
      phase: 'installing', startedAt: new Date(Date.now() - 4000).toISOString(),
      registry: { url: 'https://registry.npmmirror.com', label: '淘宝镜像' },
    })
  })
  await click(root.querySelector('[data-gnw-action=install]'))
  assert.ok(dialog(), '点一键安装后应弹出进度弹窗')
  assert.match(dialog().textContent, /正在安装 GitNexus/)
  assert.ok(dialog().querySelector('[role=progressbar]'))
  assert.equal(dialog().querySelector('[data-gnw-step="preparing"]').getAttribute('data-gnw-step-state'), 'current')
  assert.equal(dialog().querySelector('[data-gnw-step="installing"]').getAttribute('data-gnw-step-state'), 'pending')
  assert.equal(dialog().querySelector('[data-gnw-step="verifying"]').getAttribute('data-gnw-step-state'), 'pending')
  assert.equal(dialog().getAttribute('aria-busy'), 'true')
  assert.equal(dialog().querySelector('button[aria-label="关闭"]').disabled, true)
  assert.match(dialog().textContent, /已用时 \d+:\d{2}/)
  // 安装 POST 仍在进行：轮询一次宿主阶段后，步骤推进到「下载并安装」。
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)) })
  await settle()
  assert.equal(dialog().querySelector('[data-gnw-step="preparing"]').getAttribute('data-gnw-step-state'), 'done')
  assert.equal(dialog().querySelector('[data-gnw-step="installing"]').getAttribute('data-gnw-step-state'), 'current')
  assert.match(dialog().textContent, /下载源：淘宝镜像/)
  await act(async () => { finish() })
  await settle()
  assert.match(dialog().textContent, /GitNexus 安装完成.*1\.6\.12.*MCP 工具 2 项.*GitNexus 技能 1 项/)
  assert.equal(dialog().getAttribute('aria-busy'), null)
  await click(dialog().querySelector('[data-gnw-action=finish]'))
  assert.equal(dialog(), null)
})

test('安装失败在弹窗显示原因并可重试', async t => {
  let attempts = 0
  const root = await mount(t, async (url, init) => {
    if (init.method === 'POST') {
      attempts += 1
      return attempts === 1
        ? Response.json({ ok: false, error: { message: '下载失败' } }, { status: 502 })
        : ok(installed)
    }
    return ok(missing)
  })
  await click(root.querySelector('[data-gnw-action=install]'))
  assert.match(dialog().textContent, /GitNexus 安装失败.*安装失败：下载失败/)
  await click(dialog().querySelector('[data-gnw-action=retry-install]'))
  assert.equal(attempts, 2)
  assert.match(dialog().textContent, /GitNexus 安装完成/)
  await click(dialog().querySelector('[data-gnw-action=finish]'))
  assert.equal(dialog(), null)
})

test('安装中重新进入首页会自动显示进度弹窗', async t => {
  await mount(t, async () => ok({
    installed: false, installing: true, canInstall: false, detail: '正在安装 GitNexus。',
    phase: 'installing', startedAt: new Date().toISOString(),
  }))
  assert.ok(dialog())
  assert.match(dialog().textContent, /正在安装 GitNexus/)
  assert.equal(dialog().querySelector('[data-gnw-step="installing"]').getAttribute('data-gnw-step-state'), 'current')
  assert.equal(dialog().querySelector('button[aria-label="关闭"]').disabled, true)
})

test('已安装 PATH 命令不等于 MCP 已连接，缺少清单时提示重新检测', async t => {
  const root = await mount(t, async () => ok({
    installed: true, installing: false, source: 'path', version: '1.6.12', path: '/usr/bin/gitnexus',
  }))
  assert.match(root.textContent, /系统 PATH.*MCP 正在连接或尚未启用，请稍后重新检测/)
  assert.equal(root.querySelector('[data-gnw-action=install]'), null)
  assert.equal(dialog(), null)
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
  assert.match(dialog().textContent, /安装失败：下载失败/)
  assert.equal(install().disabled, false)
  await check()
  assert.match(root.textContent, /未找到可用的 npm/)
  assert.equal(install(), null)
})
