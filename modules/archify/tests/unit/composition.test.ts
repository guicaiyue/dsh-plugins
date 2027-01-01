// @vitest-environment node
/** 内部组合挂载器：常驻 generation 作用域 + bindScopeParent，会话只继承不另建一层工具。 */
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  disposeInternalGenerations,
  internalContextLimitsMatch,
  mountInternalComposition,
  resolveEntryTreeConstructor,
} from '../../src/host/composition.js'
import { archifyPresetDefinitions } from '../../src/host/presets.js'

class EntryTree {
  root = { update: vi.fn(async () => {}), create: vi.fn(async () => {}), stop: vi.fn() }
  constructor(ctx: unknown) {
    const entry = (ctx as { fiber?: { entry?: Record<string, unknown> } }).fiber?.entry
    if (entry) entry.subtree = this
  }
  entries() { return [] }
  commit(_change: unknown): void {}
  async await(): Promise<void> {}
}

class Loader extends EntryTree {}

/** 模拟 dsh-scope 的最小语义（与上游 scopeParents 链一致）。 */
function fakeScopeModule() {
  const tags = new WeakMap<object, object>()
  const parents = new WeakMap<object, object>()
  return {
    createScope: vi.fn((ctx: Record<string, unknown>, key: object) => ({
      ctx: Object.assign(Object.create(ctx), { __scopeKey: key }),
      dispose: vi.fn(async () => {}),
    })),
    bindScopeParent: vi.fn((key: object, parent: object) => {
      if (parents.has(key)) throw new Error('dsh-scope: scope key is already bound to a parent')
      parents.set(key, parent)
    }),
    scopeOf: vi.fn((ctx: unknown) => (ctx as { __scopeKey?: object })?.__scopeKey ?? tags.get(ctx as object)),
    scopeChainOf: (key: object | undefined): object[] => {
      const chain: object[] = []
      for (let cur = key; cur !== undefined; cur = parents.get(cur)) chain.push(cur)
      return chain
    },
  }
}

function fakeHost(scopeModule: ReturnType<typeof fakeScopeModule>) {
  const entry: Record<string, unknown> = { subtree: 'original' }
  const loader = new Loader({ extend: (o: object) => ({ ...o }) })
  Object.assign(loader, { internal: { import: vi.fn(async () => scopeModule) } })
  const ctx: Record<string, any> = {
    baseUrl: 'file:///profile/node_modules/dsh-harness/lib/index.js',
    loader,
    get: (name: string) => (name === 'loader' ? loader : undefined),
  }
  ctx.inject = (_deps: string[], fn: (c: unknown) => unknown) => fn(ctx)
  return { ctx, entry, scopeModule }
}

function fakeAgentScope(tag: object) {
  const scopeKey = tag
  return { agentCtx: { __scopeKey: scopeKey }, scopeKey }
}

afterEach(async () => {
  await disposeInternalGenerations()
})

describe('内部组合挂载（常驻 generation + bindScopeParent）', () => {
  test('从 Loader 原型链解析出 EntryTree 构造器（不拿成 Loader 自身）', () => {
    const loader = Object.create(Loader.prototype)
    expect(resolveEntryTreeConstructor(loader)).toBe(EntryTree)
    expect(resolveEntryTreeConstructor(null)).toBeUndefined()
    expect(resolveEntryTreeConstructor({})).toBeUndefined()
  })

  test('多个会话共享同一份常驻组合并绑定为父作用域；内部标记随作用域链命中', async () => {
    const scopeMod = fakeScopeModule()
    const { ctx } = fakeHost(scopeMod)
    const def = archifyPresetDefinitions('/pkg/skills')[0]!

    const s1 = fakeAgentScope({ id: 's1' })
    const s2 = fakeAgentScope({ id: 's2' })
    await mountInternalComposition(ctx as never, s1.agentCtx, def)
    await mountInternalComposition(ctx as never, s2.agentCtx, def)

    // 只建了一次 generation scope、挂载了一次插件树
    expect(scopeMod.createScope).toHaveBeenCalledTimes(1)
    expect(scopeMod.bindScopeParent).toHaveBeenCalledTimes(2)
    expect(scopeMod.bindScopeParent).toHaveBeenCalledWith(s1.scopeKey, expect.any(Object))
    expect(scopeMod.bindScopeParent).toHaveBeenCalledWith(s2.scopeKey, expect.any(Object))

    // 作用域链过滤命中两个会话，而不影响普通会话
    expect(internalContextLimitsMatch(s1.agentCtx)).toBe(true)
    expect(internalContextLimitsMatch({})).toBe(false)

    await disposeInternalGenerations()
    expect(internalContextLimitsMatch({})).toBe(false)
  })

  test('拿不到 Loader.internal.import 时抛错（fail-closed）', async () => {
    const loader = new Loader({})
    const ctx = { get: (name: string) => (name === 'loader' ? loader : undefined) }
    await expect(
      mountInternalComposition(ctx as never, {}, archifyPresetDefinitions('/pkg/skills')[0]!),
    ).rejects.toThrow(/Loader\.internal\.import/)
  })
})
