// @vitest-environment node
/**
 * 两个受限 agent preset 的声明与注册（搬自旧包 cordis.patch.yml 的两行）。
 *
 * 两个 preset 的工具面/skill 声明与内部登记：不进全局 agentPresets 花名册，
 * 只登记内部所有权并给打了内部标记的会话挂 ARCHIFY_CONTEXT_LIMITS。
 */

import { describe, expect, test, vi } from 'vitest'
import { registeredPresetOwnerInfo } from '@dsh-harness/kernel/host'
import { isInternalArchifyContext, markInternalArchifyContext } from '../../src/host/composition.js'
import {
  ASK_PRESET_ID,
  PRESET_ID,
  ARCHIFY_CONTEXT_LIMITS,
  archifyPresetDefinitions,
  ARCHIFY_PRESET_OWNER,
  registerArchifyPresets,
  type PresetDefinition,
} from '../../src/host/presets.js'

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
    const offs: string[] = []
    const listeners = new Map<string, (...args: any[]) => any>()
    const register = vi.fn()
    const rootSymbol = Symbol.for('cordis.root')
    const root = { [rootSymbol]: {} }
    const ctx = {
      ...root,
      get: (name: string) => (name === 'agentPresets' ? { register } : undefined),
      on: (event: string, listener: (...args: never[]) => unknown) => {
        listeners.set(event, listener)
        return () => { offs.push(event) }
      },
      effect: (fn: () => () => void) => {
        const cleanup = fn()
        cleanups.push(cleanup)
        return cleanup
      },
    }
    return { ctx: ctx as never, cleanups, offs, listeners, register }
  }

  test('找不到自带 skills 时告警并跳过', () => {
    const { ctx, offs, register } = fakeCtx()
    const warn = vi.fn()
    const dispose = registerArchifyPresets(ctx, { bundledSkillDir: null, warn })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('skills/archify'))
    expect(offs).toEqual([])
    dispose()
    expect(register).not.toHaveBeenCalled()
  })

  test('不调用 agentPresets.register：只登记内部归属、只给内部会话挂上下文过滤', async () => {
    const { ctx, offs, listeners, register, cleanups } = fakeCtx()
    const warn = vi.fn()
    const dispose = registerArchifyPresets(ctx, { bundledSkillDir: '/pkg/skills', warn })
    expect(register).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    const ownerInfo = registeredPresetOwnerInfo(ctx as object, PRESET_ID)
    expect(ownerInfo).toMatchObject({
      owner: ARCHIFY_PRESET_OWNER,
      internal: true,
      name: 'Archify 图谱',
    })
    expect(ownerInfo?.summary?.sourceModule).toBe('架构建模（archify）')
    expect(ownerInfo?.summary?.rows.some((row) => row.title.includes('工具白名单') && row.lines[0]?.includes('bash'))).toBe(true)
    expect(ownerInfo?.summary?.rows.some((row) => row.title.includes('Persona') && row.lines.join('\n').includes('You generate only the requested Archify repository diagrams'))).toBe(true)

    const assemble = listeners.get('system-prompt/assemble') as
      | ((input: unknown, context: { agent?: { ctx?: unknown } }, next: () => Promise<unknown>) => Promise<{ sections: { name: string; text: string }[] }>)
      | undefined
    expect(assemble).toBeDefined()
    const next = async () => ({ contexts: [], sections: [
      { name: 'harness:identity', text: 'identity' },
      { name: 'tool:web_search', text: 'web' },
    ] })
    // 普通会话：不过滤
    const plain = await assemble!(undefined, { agent: { ctx: {} } }, next)
    expect(plain.sections.map((s) => s.text)).toEqual(['identity', 'web'])
    // Archify 内部会话：按 ARCHIFY_CONTEXT_LIMITS 过滤
    const internalCtx = {}
    markInternalArchifyContext(internalCtx)
    expect(isInternalArchifyContext(internalCtx)).toBe(true)
    const filtered = await assemble!(undefined, { agent: { ctx: internalCtx } }, next)
    expect(filtered.sections.map((s) => s.text)).toEqual(['identity', ''])

    for (const cleanup of cleanups) cleanup()
    expect(offs).toContain('system-prompt/assemble')
    expect(registeredPresetOwnerInfo(ctx as object, PRESET_ID)).toBeUndefined()
    dispose() // 幂等
  })
})
