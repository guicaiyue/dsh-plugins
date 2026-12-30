// GET /observe/skill 覆盖 preset 作用域 skill：合并目录 scopes+path 读盘、path 读盘失败回落 scoped skills.get、虚拟 skill 无 path，以及现有降级不变。

import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createObserveHandlers } from '../src/host/http/observe.ts'

const ownerPeer = { principal: { kind: 'owner' } }
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdx-observe-skill-scope-'))
after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }) })

function routeRes() {
  const r = { headersSent: false, statusCode: 0, body: '', payload: null }
  r.writeHead = (code) => { r.statusCode = code }
  r.end = (chunk) => { r.headersSent = true; if (chunk !== undefined) r.body = String(chunk); r.payload = JSON.parse(r.body || '{}') }
  return r
}

const PRESET_ID = 'standard'
const PRESET_KEY = 'lease-standard-test'
// 本测试文件独立进程运行（node --test 按文件分进程），presetScopes 的 60s 缓存由这里统一的 agentPresets 决定。
function presetsService() {
  return {
    async list() { return [{ id: PRESET_ID }] },
    async acquireScope(id) { return { id, key: PRESET_KEY, async [Symbol.asyncDispose]() {} } },
  }
}

function skillsServiceWithPreset({ items = [], get } = {}) {
  return {
    async snapshot({ scope } = {}) {
      // 模拟 preset 作用域 skill 只在 scope 为 PRESET_KEY 的快照里出现（全局 snapshot 看不到）。
      const scoped = items.filter((it) => (it._scope ? it._scope === scope : scope === undefined))
      return { complete: true, skills: scoped.map(({ _scope, ...rest }) => rest) }
    },
    async get(name, opts = {}) { return get(name, opts) },
  }
}

async function callObserveSkill(qs, skillsService, withPresets = true) {
  const services = {
    skills: skillsService,
    ...(withPresets ? { agentPresets: presetsService() } : {}),
  }
  const ctx = { get: (name) => services[name] }
  const h = createObserveHandlers(ctx)['GET /observe/skill']
  const res = routeRes()
  await h({}, res, new URL(`http://local/context-domains/api/observe/skill?${qs}`), {}, ownerPeer)
  assert.equal(res.statusCode, 200)
  assert.equal(res.payload.ok, true)
  return res.payload.value
}

test('preset 作用域 skill 出现在合并目录 scopes 带 path 时，直接读磁盘 SKILL.md 返回内容', async () => {
  const file = path.join(tmpDir, 'dsh-doc', 'SKILL.md')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '# PRESET-DSH-DOC-CONTENT 正文', 'utf8')
  const svc = skillsServiceWithPreset({
    items: [{ name: 'dsh-doc', description: '文档', provider: 'preset', source: 'bundled', path: file, invocation: {}, _scope: PRESET_KEY }],
    get: async () => undefined,
  })
  const val = await callObserveSkill('name=dsh-doc', svc)
  assert.equal(val.available, true)
  assert.equal(val.content, '# PRESET-DSH-DOC-CONTENT 正文')
  assert.equal(val.path, file)
})

test('preset skill 磁盘 path 读不到时，回落按 scopes 命中的 preset scope 调 skills.get({ scope }) 读到内容（全局无 scope get 读不到）', async () => {
  const getCalls = []
  const svc = skillsServiceWithPreset({
    items: [
      { name: 'dsh-upgrade-plugin', description: '升级插件', provider: 'preset', source: 'bundled', path: path.join(tmpDir, 'missing-dir', 'SKILL.md'), invocation: {}, _scope: PRESET_KEY },
      { name: 'horon-memory', description: '记忆', provider: 'virtual', source: 'bundled', path: '', invocation: {}, _scope: PRESET_KEY },
    ],
    get: async (name, opts) => {
      getCalls.push([name, opts])
      // 关键：不传 preset scope 的全局 get 读不到这两个 preset skill！
      if (opts.scope === PRESET_KEY && (name === 'dsh-upgrade-plugin' || name === 'horon-memory')) {
        return { name, description: '升级插件', content: `SCOPED-BODY-FOR-${name}`, provider: 'preset' }
      }
      return undefined
    },
  })
  const upgrade = await callObserveSkill('name=dsh-upgrade-plugin&cwd=%2Fworkspace%2Fdsh-plugins', svc)
  assert.equal(upgrade.available, true)
  assert.equal(upgrade.content, 'SCOPED-BODY-FOR-dsh-upgrade-plugin')
  assert.ok(getCalls.some(([n, o]) => n === 'dsh-upgrade-plugin' && o.scope === PRESET_KEY), '确实带了 preset scope 调 skills.get')

  const horon = await callObserveSkill('name=horon-memory', svc)
  assert.equal(horon.available, true, '无 path 虚拟 preset skill 也能读到')
  assert.equal(horon.content, 'SCOPED-BODY-FOR-horon-memory')
})

test('不在 preset 目录里、带 cwd 项目级或找不到、服务不可用的分支保持如实返回', async () => {
  // 目录里只有 preset skill 时，普通全局找不到的名字仍然 available:false。
  const svc = skillsServiceWithPreset({
    items: [{ name: 'dsh-doc', description: '文档', provider: 'preset', source: 'bundled', path: path.join(tmpDir, 'dsh-doc', 'SKILL.md'), invocation: {}, _scope: PRESET_KEY }],
    get: async () => undefined,
  })
  const missing = await callObserveSkill('name=no-such-skill-anywhere', svc)
  assert.equal(missing.available, false)
  assert.ok(missing.reason.includes('找不到该技能'))

  const noSvc = await callObserveSkill('name=dsh-doc', undefined)
  assert.equal(noSvc.available, false)
  assert.equal(noSvc.reason, '宿主 skills 服务不可用')
})
