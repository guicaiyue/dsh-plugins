// modules/context-domains/test/harness-self-check.test.mjs
// 宿主自检（登记进根行 harness 服务）：state-file / catalog 两条，以及
// 「服务缺失 → skipped」「假 harness 登记」「无 harness 不抛错」「apply 接线」。
// 不启动 DSH、不连网络；DSH_HOME 在文件顶部钉到 os.tmpdir() 临时目录，after() 清理。
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { createSelfCheckRegistry, registerHarnessSelfCheck } from '@dsh-harness/kernel'
import {
  CONTEXT_DOMAINS_SELF_CHECK_ID,
  CONTEXT_DOMAINS_SELF_CHECK_NAME,
  checkStateFile,
  contextDomainsSelfCheck,
} from '../src/host/harness-self-check.ts'
import { apply } from '../src/host/index.ts'
import { dataDir } from '../src/host/paths.ts'

// 先把 DSH_HOME 钉到临时目录：本文件任何一次自检都绝不能读写真实 ~/.dsh。
const TEMP_HOME = mkdtempSync(path.join(tmpdir(), 'cdx-selfcheck-home-'))
const previousHome = process.env.DSH_HOME
process.env.DSH_HOME = TEMP_HOME
after(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  rmSync(TEMP_HOME, { recursive: true, force: true })
})

const envOf = (home) => ({ DSH_HOME: home })

function tempHome(prefix = 'cdx-selfcheck-') {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  return dir
}

function stateDirOf(home) {
  return path.join(home, 'context-domains')
}

/** 假 skills 服务：给一份固定快照。 */
function skillsService({ skills = [], complete = true, onSnapshot } = {}) {
  return {
    async snapshot() {
      if (onSnapshot !== undefined) return onSnapshot()
      return { complete, skills }
    },
    async list() {
      return []
    },
    async get() {
      return undefined
    },
    async register() {},
  }
}

/** 假 ctx：按 services 表回答 ctx.get。 */
function makeCtx(services = {}) {
  return {
    get(name) {
      return services[name]
    },
  }
}

function assertShape(result) {
  assert.equal(typeof result.ok, 'boolean')
  assert.ok(Array.isArray(result.items), 'items 必须是数组')
  for (const entry of result.items) {
    assert.equal(typeof entry.name, 'string')
    assert.ok(entry.name.length > 0)
    assert.equal(typeof entry.ok, 'boolean')
    assert.equal(typeof entry.detail, 'string')
  }
}

function probeFilesIn(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((name) => name.startsWith('state.json.probe-'))
}

test('正常：state.json 尚未创建 → ok（detail 说明未创建），catalog 可读；探针不残留', async () => {
  const home = tempHome()
  try {
    const ctx = makeCtx({
      skills: skillsService({
        skills: [
          { name: 'alpha', description: 'a', source: 'user-dsh' },
          { name: 'beta', whenToUse: 'b', source: 'runtime' },
        ],
      }),
    })
    const contributor = contextDomainsSelfCheck(ctx, { env: envOf(home) })
    assert.equal(contributor.id, CONTEXT_DOMAINS_SELF_CHECK_ID)
    assert.equal(contributor.id, 'context-domains')
    assert.equal(contributor.name, CONTEXT_DOMAINS_SELF_CHECK_NAME)
    assert.equal(contributor.name, 'ContextDomains')

    const result = await contributor.check()
    assertShape(result)
    assert.equal(result.ok, true)
    assert.deepEqual(
      result.items.map((entry) => entry.name),
      ['state-file', 'catalog'],
    )
    assert.equal(result.items[0].ok, true)
    assert.match(result.items[0].detail, /尚未创建/)
    assert.equal(result.items[1].ok, true)
    assert.match(result.items[1].detail, /catalog 可读：2 个 skill/)
    assert.match(result.items[1].detail, /仅全局层/)
    // 只读：没有创建 state.json；探针已被 finally 删掉。
    assert.equal(existsSync(path.join(stateDirOf(home), 'state.json')), false, '自检不许创建 state.json')
    assert.deepEqual(probeFilesIn(stateDirOf(home)), [], '临时探针必须删掉')
    // 走一遍 kernel 注册表，形状合法（模块 id / name 来自登记）。
    const registry = createSelfCheckRegistry()
    registry.register(contributor)
    const report = await registry.run()
    assert.equal(report.ok, true)
    assert.equal(report.modules[0].id, 'context-domains')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('正常：state.json 已存在且合法 → ok，且自检不改内容', async () => {
  const home = tempHome()
  try {
    const dir = stateDirOf(home)
    mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'state.json')
    const original = JSON.stringify({ version: 7, compaction: { budgetTokens: 1000, at: 5 }, updatedAt: 9 })
    writeFileSync(file, original, 'utf8')

    const result = await contextDomainsSelfCheck(makeCtx({ skills: skillsService() }), {
      env: envOf(home),
    }).check()
    assertShape(result)
    assert.equal(result.ok, true)
    assert.equal(result.items[0].ok, true)
    assert.match(result.items[0].detail, /可读写/)
    assert.equal(readFileSync(file, 'utf8'), original, '自检不许改真实 state.json 内容')
    assert.deepEqual(probeFilesIn(dir), [])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('异常：state.json 坏 JSON / 不是对象 → 失败并给原因，且不动原文件', async () => {
  const home = tempHome()
  try {
    const dir = stateDirOf(home)
    mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'state.json')

    writeFileSync(file, '{not json', 'utf8')
    const broken = await contextDomainsSelfCheck(makeCtx({ skills: skillsService() }), {
      env: envOf(home),
    }).check()
    assert.equal(broken.ok, false)
    assert.equal(broken.items[0].ok, false)
    assert.match(broken.items[0].detail, /存在但不是合法 JSON/)
    assert.equal(readFileSync(file, 'utf8'), '{not json', '坏文件原样保留，由 store 自己留证')

    writeFileSync(file, '[1,2,3]', 'utf8')
    const notObject = await contextDomainsSelfCheck(makeCtx({ skills: skillsService() }), {
      env: envOf(home),
    }).check()
    assert.equal(notObject.ok, false)
    assert.match(notObject.items[0].detail, /存在但不是 JSON 对象/)
    assert.deepEqual(probeFilesIn(dir), [])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('异常：数据目录不可写（同名路径是普通文件）→ 失败 + 错误码，不泄露绝对路径', async () => {
  const home = tempHome()
  try {
    // 把 `$DSH_HOME/context-domains` 做成普通文件：写探针必然 ENOTDIR/EACCES，
    // 比 chmod 更确定（CI 里可能是 root，chmod 拦不住）。
    writeFileSync(path.join(home, 'context-domains'), 'not a directory', 'utf8')
    const result = await contextDomainsSelfCheck(makeCtx({ skills: skillsService() }), {
      env: envOf(home),
    }).check()
    assert.equal(result.ok, false)
    assert.equal(result.items[0].ok, false)
    assert.match(result.items[0].detail, /数据目录不可写/)
    assert.ok(!result.items[0].detail.includes(home), 'detail 不写绝对路径')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('服务缺失 → catalog skipped（不算失败）；读目录抛错 → 失败 + 原因', async () => {
  const home = tempHome()
  try {
    const skipped = await contextDomainsSelfCheck(makeCtx({}), { env: envOf(home) }).check()
    assert.equal(skipped.ok, true, 'skipped 不算失败')
    assert.equal(skipped.items[1].ok, true)
    assert.equal(skipped.items[1].skipped, true)
    assert.match(skipped.items[1].detail, /^skipped：/)

    const throwing = await contextDomainsSelfCheck(
      makeCtx({
        skills: {
          async snapshot() {
            throw new Error('skills exploded')
          },
        },
      }),
      { env: envOf(home) },
    ).check()
    assert.equal(throwing.ok, false)
    assert.equal(throwing.items[1].ok, false)
    assert.match(throwing.items[1].detail, /catalog 读取失败：skills exploded/)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('catalog 降级（complete:false）→ 仍 ok，但 detail 明说未读完', async () => {
  const home = tempHome()
  try {
    const result = await contextDomainsSelfCheck(
      makeCtx({ skills: skillsService({ skills: [{ name: 'a' }], complete: false }) }),
      { env: envOf(home) },
    ).check()
    assert.equal(result.items[1].ok, true)
    assert.match(result.items[1].detail, /1 个 skill/)
    assert.match(result.items[1].detail, /未读完/)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('checkStateFile 直接调用：探针写完即删，不碰 state.json', () => {
  const home = tempHome()
  try {
    const item = checkStateFile(envOf(home), () => 'fixed-suffix')
    assert.equal(item.name, 'state-file')
    assert.equal(item.ok, true)
    assert.match(item.detail, /尚未创建/)
    const dir = stateDirOf(home)
    assert.equal(existsSync(path.join(dir, 'state.json.probe-fixed-suffix')), false)
    assert.equal(existsSync(path.join(dir, 'state.json')), false)
    assert.equal(dataDir(envOf(home)), dir)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('登记进假 harness：captured.id === context-domains，check() 形状合法', async () => {
  const home = tempHome()
  try {
    let captured
    const harness = {
      registerSelfCheck(contributor) {
        captured = contributor
        return () => {}
      },
    }
    const ctx = makeCtx({ harness, skills: skillsService({ skills: [{ name: 'a' }] }) })
    const dispose = registerHarnessSelfCheck(ctx, contextDomainsSelfCheck(ctx, { env: envOf(home) }))
    assert.equal(typeof dispose, 'function')
    assert.ok(captured, '假 harness 应该收到登记')
    assert.equal(captured.id, 'context-domains')
    assert.equal(captured.name, 'ContextDomains')
    assert.equal(typeof captured.check, 'function')

    const result = await captured.check()
    assertShape(result)
    assert.equal(result.ok, true)
    assert.deepEqual(
      result.items.map((entry) => entry.name),
      ['state-file', 'catalog'],
    )

    const registry = createSelfCheckRegistry()
    registry.register(captured)
    const report = await registry.run()
    assert.equal(report.modules.length, 1)
    assert.equal(report.modules[0].id, 'context-domains')
    assert.equal(report.modules[0].name, 'ContextDomains')
    assert.equal(report.modules[0].ok, true)
    assert.doesNotThrow(() => dispose())
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('无 harness 的 ctx 不抛错：undefined / get 抛错 / 服务形状不对 / inject 不回调', async () => {
  const home = tempHome()
  try {
    const contributor = contextDomainsSelfCheck(undefined, { env: envOf(home) })
    const ctxGetThrows = {
      get() {
        throw new Error('no services here')
      },
    }
    const ctxNoRegister = makeCtx({ harness: {} })
    const ctxNeverInjects = {
      get() {
        return undefined
      },
      inject() {},
    }
    for (const ctx of [undefined, {}, ctxGetThrows, ctxNoRegister, ctxNeverInjects]) {
      let dispose
      assert.doesNotThrow(() => {
        dispose = registerHarnessSelfCheck(ctx, contributor)
      })
      assert.equal(typeof dispose, 'function')
      assert.doesNotThrow(() => dispose())
    }

    // 自检本身也不抛错：skills 服务拿不到 → skipped；state 检查照常。
    const result = await contributor.check()
    assertShape(result)
    assert.equal(result.ok, true)
    assert.equal(result.items[1].skipped, true)

    const throwing = await contextDomainsSelfCheck(ctxGetThrows, { env: envOf(home) }).check()
    assert.equal(throwing.ok, true)
    assert.equal(throwing.items[1].skipped, true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('apply 接线：注册自检 effect，并把 context-domains 自检登记进 harness', async () => {
  const home = tempHome()
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const effects = []
  const captured = []
  const routes = []
  try {
    const ctx = {
      webServer: {
        register(route) {
          routes.push(route)
          return () => {}
        },
      },
      effect(fn, label) {
        const dispose = fn()
        effects.push([label, dispose])
        return () => {}
      },
      on() {
        return () => {}
      },
      get(name) {
        if (name === 'harness') {
          return {
            registerSelfCheck(contributor) {
              captured.push(contributor)
              return () => {}
            },
          }
        }
        if (name === 'skills') return skillsService({ skills: [{ name: 'a' }] })
        return undefined
      },
      logger: { info() {}, warn() {}, error() {} },
    }

    await apply(ctx, {})

    assert.equal(routes.length, 1, '原有路由注册不受影响')
    assert.ok(
      effects.some(([label]) => label === 'harness-context: self-check'),
      'apply 应把自检登记挂在 effect 上（标签 harness-context: self-check）',
    )
    assert.equal(captured.length, 1, '自检应登记进根行 harness 服务')
    assert.equal(captured[0].id, 'context-domains')
    const result = await captured[0].check()
    assertShape(result)
    assert.equal(result.ok, true)
    assert.equal(result.items[0].ok, true)
    assert.equal(result.items[1].ok, true)
  } finally {
    for (const [, dispose] of effects) {
      if (typeof dispose === 'function') dispose()
    }
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(home, { recursive: true, force: true })
  }
})
