#!/usr/bin/env node
// CT2 套件发布/卸载与入口可重入探针（node:vm 里跑真实产物 dist/client.js）。
// - 入口 apply 后 globalThis.__dshContextDomainsKit 存在；
// - dispose（根行卸载）后套件键被摘掉、样式/两处插槽/两页登记清空；
// - 再 apply 一次：每样只有一份（不重复注入），套件重新发布。
// 读取 sandbox 的 globalThis 需要让测试桩暴露 sandbox；只改 CHK_TMP 副本里的 _client-harness.mjs，跑完还原。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = path.resolve(process.argv[2] ?? process.env.CHK_REPO ?? '')
if (!repo.startsWith('/home/xirizhi/work/tmp/2026-12-23/chk-ct2/')) {
  console.error(`REFUSE: 探针只改 chk-ct2 副本，收到 ${repo}`)
  process.exit(2)
}
const harnessPath = path.join(repo, 'modules/context-domains/test/_client-harness.mjs')
const original = fs.readFileSync(harnessPath, 'utf8')
const marker = '  return {\n    mini,'
if (!original.includes(marker)) throw new Error('_client-harness.mjs 结构变了，找不到注入点')
const patched = original.replace(marker, `${marker}\n    sandbox,`)
fs.writeFileSync(harnessPath, patched)
try {
  const mod = await import(`${pathToFileURL(harnessPath).href}?t=${Date.now()}`)
  const sandboxKey = '__dshContextDomainsKit'
  const REGISTRY = {
    package: 'dsh-harness',
    rootRow: { id: 'dsh-harness', name: 'dsh-harness' },
    loaderAvailable: true,
    rows: [
      { id: 'dsh-harness', name: 'dsh-harness', moduleId: null, active: true },
      { id: 'harness-context', name: 'dsh-harness/context', moduleId: 'context-domains', active: true },
    ],
    activeModules: ['context-domains'],
    missingRowNames: [],
  }
  const runtime = mod.createRuntime({
    fetch: async (url) => {
      const p = String(url)
      if (p === '/api/harness/registry') return { ok: true, status: 200, json: async () => REGISTRY }
      if (p.startsWith('/api/left-panel')) return { ok: true, status: 200, json: async () => ({ version: 1, hidden: [], collection: { enabled: false, selectedId: null } }) }
      return { ok: true, status: 200, json: async () => ({ ok: true, value: null }) }
    },
  })
  const record = runtime.loadFile('client.js')
  const mount = () => {
    const entries = []
    const effects = []
    const slots = {
      register(options, component) {
        const entry = { options, component }
        entries.push(entry)
        return () => { const i = entries.indexOf(entry); if (i >= 0) entries.splice(i, 1) }
      },
      inject(_owner, cb) { return cb() },
      entriesOfSlot() { return [] },
      subscribe() { return () => {} },
    }
    const ctx = {
      effect(fn) { const cleanup = fn(); effects.push(cleanup); return () => { if (typeof cleanup === 'function') cleanup() } },
      slots,
    }
    record.exports.apply(ctx)
    return {
      entries,
      dispose() { for (const c of [...effects].reverse()) if (typeof c === 'function') c(); effects.length = 0 },
    }
  }
  const count = (h, name, id) => h.entries.filter((e) => e.options?.name === name && e.options?.id === id).length
  const snapshot = (h) => ({
    style: runtime.document.styles.filter((n) => n.dataset?.pluginCss === 'context-domains/plugin.css' && n.removed !== true).length,
    hero: count(h, 'conversation.hero.options', 'context-domains.skill-preset'),
    dock: count(h, 'conversation.session.header.utilities', 'context-domains.skill-dock'),
    pages: h.entries.filter((e) => e.options?.name === 'cockpit.page' && String(e.options?.key ?? '').startsWith('context-domains')).map((e) => e.options.key).sort(),
    kit: typeof runtime.sandbox[sandboxKey],
  })
  const first = mount(); await mod.settle(runtime)
  const before = snapshot(first)
  console.log('apply #1:', JSON.stringify(before))
  assert.equal(before.kit, 'object', '入口 apply 后发布套件')
  assert.equal(before.style, 1); assert.equal(before.hero, 1); assert.equal(before.dock, 1)
  assert.deepEqual(before.pages, ['context-domains', 'context-domains-presets'])
  first.dispose(); await mod.settle(runtime)
  const after = snapshot(first)
  console.log('after dispose:', JSON.stringify(after))
  assert.equal(after.kit, 'undefined', 'dispose 后套件键被摘掉')
  assert.equal(after.style, 0); assert.equal(after.hero, 0); assert.equal(after.dock, 0); assert.deepEqual(after.pages, [])
  const second = mount(); await mod.settle(runtime)
  const again = snapshot(second)
  console.log('apply #2:', JSON.stringify(again))
  assert.deepEqual(again, { style: 1, hero: 1, dock: 1, pages: ['context-domains', 'context-domains-presets'], kit: 'object' }, '再 apply 后每样只有一份')
  console.log('PASS 套件发布/卸载清理 + 入口 dispose→apply 不重复注入（1 style / 1 hero / 1 dock / 2 pages；kit 摘掉再发布）')
} finally {
  fs.writeFileSync(harnessPath, original)
}
