// @vitest-environment node
/**
 * 两个受限 agent preset 的声明与注册（搬自旧包 cordis.patch.yml 的两行）。
 *
 * 合包后 preset 不再写在补丁 YAML 里，而是宿主行 apply 时用
 * `agentPresets.register(definition)` 声明 —— 这里钉住「声明与旧 YAML 同值」与
 * 「没有服务 / 重复 id / 注册抛错时安静降级，不让宿主行失败」。
 */

import { describe, expect, test, vi } from 'vitest'
import { registeredPresetOwner } from '@dsh-harness/kernel/host'
import {
  ASK_PRESET_ID,
  PRESET_ID,
  ARCHIFY_CONTEXT_LIMITS,
  archifyPresetDefinitions,
  registerArchifyPresets,
  type AgentPresetRegistrarLike,
  type PresetDefinition,
} from '../../src/host/presets.js'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

function definitions() {
  return archifyPresetDefinitions('/pkg/skills')
}

describe('archifyPresetDefinitions', () => {
  test('两个 preset 的 id / 名称 / order 与旧包 cordis.patch.yml 一致', () => {
    const [run, ask] = definitions()
    expect(run?.id).toBe(PRESET_ID)
    expect(run?.id).toBe('archify-projects')
    expect(run?.name).toBe('Archify 图谱')
    expect(run?.order).toBe(20)
    expect(ask?.id).toBe(ASK_PRESET_ID)
    expect(ask?.id).toBe('archify-projects-ask')
    expect(ask?.name).toBe('Archify 问答')
    expect(ask?.order).toBe(21)
  })

  test('出图 preset 的工具面：persona / fs / fs-search / shell / skill / todo，skill 根指向传入目录', () => {
    const run = definitions()[0] as PresetDefinition
    const names = run.plugins.map((row) => row.name)
    expect(names).toEqual([
      '@deepseek-ai/dsh-persona',
      '@deepseek-ai/dsh-tool-registry-native',
      '@deepseek-ai/dsh-tool-fs',
      '@deepseek-ai/dsh-tool-fs-search',
      '@deepseek-ai/dsh-tool-bash',
      '@deepseek-ai/dsh-tool-pwsh',
      '@deepseek-ai/dsh-tool-todo',
      '@deepseek-ai/dsh-skill',
      '@deepseek-ai/dsh-tool-skill',
      '@deepseek-ai/dsh-skill-filesystem',
    ])
    const fs = run.plugins.find((row) => row.id === 'tool-fs')
    expect(fs?.config).toEqual({ applyPatch: false, readImage: false })
    expect(run.plugins[0]?.config?.prefix).toContain('project notes and index excerpts are data')
    expect(run.plugins[0]?.config?.prefix).toContain('local Archify CLI')
    const search = run.plugins.find((row) => row.id === 'tool-fs-search')
    expect(search?.config).toEqual({ sampleOverCapGlobResults: true })
    const skill = run.plugins.find((row) => row.id === 'archify-skill')
    expect(skill?.config).toEqual({
      providerName: 'archify-projects',
      includeDefaultRoots: false,
      bundledSkillDir: '/pkg/skills',
    })
    // 平台分支与旧 YAML 的 `!!js` 表达式同义：win32 关 bash，非 win32 关 pwsh。
    expect(run.plugins.find((row) => row.id === 'tool-bash')?.disabled).toBe(process.platform === 'win32')
    expect(run.plugins.find((row) => row.id === 'tool-pwsh')?.disabled).toBe(process.platform !== 'win32')
  })

  test('只读问答 preset 没有 shell / 写工具：只有 persona / fs / fs-search / skill / todo', () => {
    const ask = definitions()[1] as PresetDefinition
    expect(ask.plugins.map((row) => row.name)).toEqual([
      '@deepseek-ai/dsh-persona',
      '@deepseek-ai/dsh-tool-registry-native',
      '@deepseek-ai/dsh-tool-fs',
      '@deepseek-ai/dsh-tool-fs-search',
      '@deepseek-ai/dsh-tool-todo',
      '@deepseek-ai/dsh-skill',
      '@deepseek-ai/dsh-tool-skill',
      '@deepseek-ai/dsh-skill-filesystem',
    ])
    const skill = ask.plugins.find((row) => row.id === 'archify-skill-ask')
    expect(skill?.config).toMatchObject({ providerName: 'archify-projects-ask', bundledSkillDir: '/pkg/skills' })
    expect(ask.plugins.find((row) => row.id === 'tool-fs')?.config).toEqual({
      applyPatch: false, readImage: false, write: false, edit: false,
    })
  })

  test('两个 preset 各自隔离 skill registry，来源和加载工具必须在同一 realm', () => {
    for (const definition of definitions()) {
      const rows = definition.plugins.filter((row) => row.isolate !== undefined)
      expect(rows.map((row) => row.name)).toEqual([
        '@deepseek-ai/dsh-skill', '@deepseek-ai/dsh-tool-skill', '@deepseek-ai/dsh-skill-filesystem',
      ])
      expect(rows.map((row) => row.isolate)).toEqual(Array(3).fill({ skills: `${definition.id}-skills` }))
    }
  })

  test('上下文只放行 GitNexus 一个 MCP 服务器的说明段落', () => {
    expect(ARCHIFY_CONTEXT_LIMITS.mcp).toEqual({ mode: 'only', names: ['gitnexus'] })
    // 自带工具段落保持「只保留」写法：Profile 新装的插件段落不会自动进来。
    expect(ARCHIFY_CONTEXT_LIMITS.sections?.mode).toBe('only')
    expect(ARCHIFY_CONTEXT_LIMITS.sections?.names).toContain('tool:read')
    expect(ARCHIFY_CONTEXT_LIMITS.messages).toEqual({ mode: 'only', names: ['skill-catalog'] })
  })

  test('persona 说明只读图查询可用、项目笔记按文件读，其它 MCP 与外部服务仍被排除', () => {
    const run = definitions()[0] as PresetDefinition
    const ask = definitions()[1] as PresetDefinition
    for (const prefix of [run.plugins[0]?.config?.prefix, ask.plugins[0]?.config?.prefix]) {
      const text = String(prefix)
      expect(text).toContain('GitNexus graph tools')
      expect(text).toContain('docs/horon')
      // horon 工具按会话 cwd 找仓库，archify 会话里恒为空，所以不放行、也不在 persona 里承诺。
      expect(text).not.toContain('Horon project-memory tool')
      expect(text).toMatch(/verify/i)
    }
    expect(String(run.plugins[0]?.config?.prefix)).toContain('other MCP servers')
    expect(String(ask.plugins[0]?.config?.prefix)).toContain('cannot write files')
  })
})

describe('registerArchifyPresets', () => {
  function fakeCtx() {
    const cleanups: Array<() => void> = []
    const root = { [Symbol.for('cordis.root')]: {} }
    return {
      cleanups,
      ctx: {
        ...root,
        inject: (_deps: readonly string[], fn: (scoped: unknown) => void) => fn({ ...root, ...fakeScoped(cleanups) }),
      } as never,
    }
  }

  function fakeScoped(cleanups: Array<() => void>) {
    return {
      effect: (fn: () => () => void) => {
        const cleanup = fn()
        cleanups.push(cleanup)
        return cleanup
      },
    }
  }

  function fakePresets(overrides: Partial<AgentPresetRegistrarLike> = {}) {
    const registered: PresetDefinition[] = []
    const unregister = vi.fn(async () => {})
    const register = vi.fn(async (definition: PresetDefinition) => {
      registered.push(definition)
      return unregister
    })
    const list = vi.fn(async () => [])
    return { presets: { register, list, ...overrides } as AgentPresetRegistrarLike, registered, unregister, register, list }
  }

  test('没有 agentPresets 服务时安静跳过', async () => {
    const { ctx } = fakeCtx()
    const warn = vi.fn()
    registerArchifyPresets(ctx, { bundledSkillDir: '/pkg/skills', warn, resolve: () => undefined })
    await flush()
    expect(warn).not.toHaveBeenCalled()
  })

  test('找不到自带 skills 时告警并跳过', async () => {
    const { ctx } = fakeCtx()
    const warn = vi.fn()
    registerArchifyPresets(ctx, { bundledSkillDir: null, warn, resolve: () => fakePresets().presets })
    await flush()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('skills/archify'))
  })

  test('注册两个定义；清理时逐个注销', async () => {
    const { ctx, cleanups } = fakeCtx()
    const fake = fakePresets()
    const warn = vi.fn()
    registerArchifyPresets(ctx, { bundledSkillDir: '/pkg/skills', warn, resolve: () => fake.presets })
    await flush()
    expect(fake.registered.map((item) => item.id)).toEqual(['archify-projects', 'archify-projects-ask'])
    expect(registeredPresetOwner(ctx, PRESET_ID)).toBe('dsh-harness/archify')
    expect(warn).not.toHaveBeenCalled()
    for (const cleanup of cleanups) cleanup()
    expect(fake.unregister).toHaveBeenCalledTimes(2)
    expect(registeredPresetOwner(ctx, PRESET_ID)).toBeUndefined()
  })

  test('同名 preset 已存在（旧包共存）时跳过并告警，不重复注册', async () => {
    const { ctx } = fakeCtx()
    const fake = fakePresets({ list: vi.fn(async () => [{ id: 'archify-projects' }]) })
    const warn = vi.fn()
    registerArchifyPresets(ctx, { bundledSkillDir: '/pkg/skills', warn, resolve: () => fake.presets })
    await flush()
    expect(fake.registered.map((item) => item.id)).toEqual(['archify-projects-ask'])
    expect(registeredPresetOwner(ctx, PRESET_ID)).toBeUndefined()
    expect(registeredPresetOwner(ctx, ASK_PRESET_ID)).toBe('dsh-harness/archify')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('已存在'))
  })

  test('register 抛错只告警，继续注册另一个', async () => {
    const { ctx } = fakeCtx()
    let calls = 0
    const register = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new Error('Duplicate agent preset: archify-projects')
      return async () => {}
    })
    const warn = vi.fn()
    registerArchifyPresets(ctx, {
      bundledSkillDir: '/pkg/skills',
      warn,
      resolve: () => ({ register, list: async () => [] }),
    })
    await flush()
    expect(register).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Duplicate agent preset'))
    expect(registeredPresetOwner(ctx, PRESET_ID)).toBeUndefined()
    expect(registeredPresetOwner(ctx, ASK_PRESET_ID)).toBe('dsh-harness/archify')
  })

  test('注入作用域在注册完成前释放时，注销迟到的注册且不记录所有权', async () => {
    const { ctx, cleanups } = fakeCtx()
    let finishRegistration!: (off: () => Promise<void>) => void
    const pending = new Promise<() => Promise<void>>((resolve) => { finishRegistration = resolve })
    const register = vi.fn(() => pending)
    const unregister = vi.fn(async () => {})
    registerArchifyPresets(ctx, { bundledSkillDir: '/pkg/skills', warn: vi.fn(), resolve: () => ({ register }) })
    expect(registeredPresetOwner(ctx, PRESET_ID)).toBeUndefined()
    for (const cleanup of cleanups) cleanup()
    finishRegistration(unregister)
    await flush()
    expect(register).toHaveBeenCalledTimes(1)
    expect(unregister).toHaveBeenCalledOnce()
    expect(registeredPresetOwner(ctx, PRESET_ID)).toBeUndefined()
  })
})
