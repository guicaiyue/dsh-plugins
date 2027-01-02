// @vitest-environment node
/**
 * 运行编排的端到端（桩 ctx + 真台账 + 真临时目录）。
 *
 * 这一段是插件的核心：建会话 → 收口工具面 → 投提示词 → 等结束 → 回收产物 → 写台账。
 * agent 本身用桩替代，其余全是真的，所以「产物路径算错」「状态卡在 running」
 * 这类问题在这里能真的红。
 */

import { mkdir, mkdtemp, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { resolveConfig, projectDir } from '../../src/host/config.js'
import { reconcileArtifacts, Runner } from '../../src/host/runner.js'
import { ProjectStore } from '../../src/host/store.js'
import { DIAGRAM_PROMPTS } from '../../src/shared/diagram-prompts.js'
import { DIAGRAM_KINDS, createProject, emptyGitSnapshot, type DiagramKind, type Project } from '../../src/shared/types.js'

let root = ''
let store: ProjectStore
type PromptRequest = { content: readonly { text?: string }[] }

beforeEach(async () => {
  mountCompositionMock = vi.fn(async () => {})
  root = await mkdtemp(path.join(tmpdir(), 'dap-run-'))
  store = new ProjectStore(path.join(root, 'data', 'projects.json'))
  await store.load()
})

const config = (): ReturnType<typeof resolveConfig> =>
  resolveConfig({ dataDir: path.join(root, 'data') }, [])

let mountCompositionMock: (agentCtx: unknown, mode: "draw" | "ask") => Promise<void>

/** 造一个插件会用到的那几个宿主服务。 */
function makeCtx(options: {
  finalText?: string
  failSession?: number
  whenIdle?: () => Promise<void>
  withAgent?: boolean
  withSessionController?: boolean
  todos?: readonly { content: string; status: 'pending' | 'in_progress' | 'completed' }[]
  /** 宿主注册表里已有的工具名（模拟 GitNexus 等 MCP 工具是否已装配）。 */
  registeredTools?: readonly string[]
  usage?: {
    uncachedInputTokens: number
    outputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
  }
}): {
  ctx: never
  prompt: ReturnType<typeof vi.fn<(request: PromptRequest) => Promise<{ accepted: boolean }>>>
  scope: {
    tools: { restrict: ReturnType<typeof vi.fn>; guard: ReturnType<typeof vi.fn> }
    effect: ReturnType<typeof vi.fn>
  }
} {
  const restrict = vi.fn(() => () => {})
  const guard = vi.fn(() => () => {})
  const prompt = vi.fn(async (_request: PromptRequest) => ({ accepted: true }))
  const scope = {
    tools: {
      restrict,
      guard,
      ...(options.registeredTools === undefined
        ? {}
        : { getRegistration: (name: string) => (options.registeredTools?.includes(name) === true ? { name } : undefined) }),
    },
    effect: vi.fn((fn: () => unknown) => fn()),
  }
  const agent = {
    id: 'session_1',
    ctx: scope,
    whenIdle: options.whenIdle ?? (async () => {}),
    session: {
      deriveMessages: () => [
        { role: 'user', content: [{ type: 'text', text: '任务' }] },
        { role: 'assistant', content: [{ type: 'text', text: options.finalText ?? '' }] },
      ],
    },
  }
  let sessionNumber = 0
  const ctx = {
    logger: { info: () => {}, warn: () => {} },
    ...(options.withSessionController === false
      ? {}
      : {
          sessionController: {
            create: vi.fn(async () => {
              sessionNumber += 1
              if (sessionNumber === options.failSession) throw new Error('启动失败')
              return { sessionId: `session_${sessionNumber}` }
            }),
            prompt,
          },
        }),
    agents: {
      get: vi.fn((id: string) =>
        options.withAgent === false || id !== `session_${sessionNumber}` ? undefined : agent,
      ),
      createSession: vi.fn(),
    },
    ...(options.todos === undefined && options.usage === undefined
      ? {}
      : {
          sessionProjections: {
            snapshot: vi.fn((_session: unknown, keys?: readonly string[]) => {
              const values: Record<string, unknown> = {}
              if (keys?.includes('todos') && options.todos !== undefined)
                values.todos = options.todos
              if (keys?.includes('tokenUsage') && options.usage !== undefined) {
                values.tokenUsage = options.usage
              }
              return { values }
            }),
          },
        }),
    workspaceRegistry: undefined,
  }
  return { ctx: ctx as never, scope, prompt }
}

async function seedProject(): Promise<Project> {
  const repo = path.join(root, 'repo')
  await mkdir(repo, { recursive: true })
  const now = '2026-11-06T12:00:00.000Z'
  const project = createProject({
    id: 'prj_1',
    name: '演示',
    repoPath: repo,
    now,
    git: { ...emptyGitSnapshot(now), isRepo: true, branch: 'main', commit: 'abcdef1234567890' },
  })
  await store.upsert(project)
  return project
}

/** 让 agent 的「最终回复」里带产物标记，并真的把文件放到位。 */
async function placeArtifacts(
  markers: Partial<Record<DiagramKind, string>>,
): Promise<string> {
  const lines: string[] = []
  for (const [kind, relative] of Object.entries(markers)) {
    const full = path.join(projectDir(config(), 'prj_1'), relative ?? '')
    await mkdir(path.dirname(full), { recursive: true })
    await writeFile(full, '<html></html>', 'utf8')
    await writeFile(path.join(path.dirname(full), 'candidate.json'), '{}', 'utf8')
    lines.push(`ARCHIFY_ARTIFACT ${kind} ${full}`)
  }
  return lines.join('\n')
}

describe('Runner', () => {
  test('七图七会话：仅发送本图提示词，分别回收对应标记和目录', async () => {
    const project = { ...await seedProject(), enabledDiagrams: DIAGRAM_KINDS }
    await store.upsert(project)
    const finalText = await placeArtifacts({ sequence: '.archify/marked-detail/seq.html' })
    const { ctx, prompt } = makeCtx({
      finalText,
      whenIdle: async () => {
        await placeArtifacts(Object.fromEntries(DIAGRAM_KINDS.map((id) => [id, `.archify/${id}-new/x.html`])))
      },
    })
    const runner = new Runner({ ctx, store, config: config(), skillDir: async () => '/skill', mountComposition: mountCompositionMock })
    await runner.start(project, 'create', DIAGRAM_KINDS)
    await runner.whenSettled(project.id)
    expect(prompt).toHaveBeenCalledTimes(7)
    const after = await store.get(project.id)
    expect(after?.runs).toHaveLength(7)
    for (const [index, id] of DIAGRAM_KINDS.entries()) {
      const run = after?.runs[index]
      expect(run).toMatchObject({ status: 'succeeded', diagramIds: [id], sessionId: `session_${index + 1}` })
      const text = prompt.mock.calls[index]?.[0].content[0]?.text ?? ''
      expect(text.match(/^ARCHIFY_ARTIFACT \S+/gm)).toEqual([`ARCHIFY_ARTIFACT ${id}`])
      expect(text).toContain(`concepts-${run?.id}.json`)
      expect(DIAGRAM_KINDS.filter((key) => text.includes(DIAGRAM_PROMPTS[key]))).toEqual([id])
      const dir = `${project.id}/.archify/${id === 'sequence' ? 'marked-detail' : `${id}-new`}`
      expect(after?.diagrams[id]).toMatchObject({
        status: 'ready', htmlPath: `${dir}/${id === 'sequence' ? 'seq' : 'x'}.html`, specPath: `${dir}/candidate.json`,
      })
    }
  })

  test('选集出图不要求未选图，去重后按实际投递的图判断成功', async () => {
    const project = { ...await seedProject(), enabledDiagrams: ['features', 'lifecycle'] as const }
    await store.upsert(project)
    const { ctx, prompt } = makeCtx({
      whenIdle: async () => {
        await placeArtifacts({ features: '.archify/features-nav/x.html', lifecycle: '.archify/lifecycle-start/x.html' })
      },
    })
    const runner = new Runner({ ctx, store, config: config(), skillDir: async () => '/skill', mountComposition: mountCompositionMock })
    await runner.start(project, 'update', ['structure', 'features', 'lifecycle', 'features', 'domain'])
    await runner.whenSettled(project.id)
    expect(prompt.mock.calls.map(([req]) => req.content[0]?.text?.match(/^ARCHIFY_ARTIFACT \S+/gm)))
      .toEqual([['ARCHIFY_ARTIFACT features'], ['ARCHIFY_ARTIFACT lifecycle']])
    const after = await store.get(project.id)
    expect(after?.runs.map((r) => r.diagramIds)).toEqual([['features'], ['lifecycle']])
    expect(after?.runs.every((r) => r.status === 'succeeded')).toBe(true)
    expect(after?.diagrams.structure).toEqual(project.diagrams.structure)
    expect(after?.diagrams.domain).toEqual(project.diagrams.domain)
  })

  test('后续会话启动失败不阻断队列，前一张的概念可复用，不读旧概念文件', async () => {
    const project = await seedProject()
    const { ctx, prompt } = makeCtx({
      failSession: 2,
      whenIdle: async () => {
        const run = (await store.get(project.id))!.lastRun!
        const id = run.diagramIds[0]!
        await placeArtifacts({ [id]: `.archify/${id}-new/x.html` })
        if (id === 'structure') {
          const ws = projectDir(config(), project.id)
          await writeFile(path.join(ws, `concepts-${run.id}.json`), JSON.stringify([
            { id: 'cpt_first', name: '首图', evidence: ['src/first.ts'] },
          ]))
          await writeFile(path.join(ws, 'concepts.json'), JSON.stringify([{ id: 'cpt_old', name: '旧文件' }]))
        }
      },
    })
    const runner = new Runner({ ctx, store, config: config(), skillDir: async () => null, mountComposition: mountCompositionMock })
    const starting = runner.start(project, 'create', ['structure', 'features', 'sequence'])
    await expect(runner.start(project, 'update', ['structure'])).rejects.toThrow(/已有任务/)
    await starting
    await runner.whenSettled(project.id)
    const after = (await store.get(project.id))!
    expect(after.runs.map((r) => r.status)).toEqual(['succeeded', 'failed', 'succeeded'])
    expect(after.diagrams.features).toMatchObject({ status: 'failed', error: '启动失败' })
    expect(prompt.mock.calls[1]?.[0].content[0]?.text).toContain('cpt_first')
    expect(after.concepts.map((c) => c.id)).toEqual(['cpt_first'])
    expect(runner.isBusy(project.id)).toBe(false)
  })

  test('中断时也按本轮 id 抢救新图，未产出的图和运行记失败', async () => {
    const project = { ...await seedProject(), enabledDiagrams: ['sequence', 'dependencies'] as const }
    await store.upsert(project)
    const { ctx } = makeCtx({
      whenIdle: async () => {
        await placeArtifacts({ sequence: '.archify/sequence-demo/x.html' })
        throw new Error('连接断开')
      },
    })
    const runner = new Runner({ ctx, store, config: config(), skillDir: async () => null, mountComposition: mountCompositionMock })
    await runner.start(project, 'create', project.enabledDiagrams)
    await runner.whenSettled(project.id)
    const after = await store.get(project.id)
    expect(after?.lastRun).toMatchObject({ status: 'failed', error: '连接断开' })
    expect(after?.diagrams.sequence.status).toBe('ready')
    expect(after?.diagrams.dependencies.status).toBe('failed')
  })

  test('已关闭的历史图不随项目更新，仍可单独重画且不会重新开启', async () => {
    const base = await seedProject()
    const project: Project = {
      ...base, enabledDiagrams: [],
      diagrams: {
        ...base.diagrams,
        domain: { ...base.diagrams.domain, title: '领域图', status: 'ready', htmlPath: 'prj_1/old.html' },
      },
    }
    await store.upsert(project)
    const { ctx, prompt } = makeCtx({
      whenIdle: async () => { await placeArtifacts({ domain: '.archify/domain-new/x.html' }) },
    })
    const runner = new Runner({ ctx, store, config: config(), skillDir: async () => null, mountComposition: mountCompositionMock })
    await expect(runner.start(project, 'update', ['domain'])).rejects.toThrow('没有可运行的图')
    expect(prompt).not.toHaveBeenCalled()
    await runner.start(project, 'regenerate', ['domain'])
    await runner.whenSettled(project.id)
    const after = await store.get(project.id)
    expect(after?.enabledDiagrams).toEqual([])
    expect(after?.diagrams.domain.title).toBe('核心领域模型图')
    expect(after?.diagrams.domain.htmlPath).toBe('prj_1/.archify/domain-new/x.html')
  })

  test('重画缺产物时不能把上轮 HTML 当本轮成果，重启也不能', async () => {
    const project = await seedProject()
    const oldPath = '.archify/structure-old/old.html'
    await placeArtifacts({ structure: oldPath })
    await utimes(path.join(projectDir(config(), project.id), oldPath), 1, 1)
    const { ctx } = makeCtx({})
    const runner = new Runner({ ctx, store, config: config(), skillDir: async () => null, mountComposition: mountCompositionMock })
    await runner.start(project, 'regenerate', ['structure'])
    await runner.whenSettled(project.id)
    expect((await store.get(project.id))?.lastRun?.status).toBe('failed')
    await reconcileArtifacts(store, config())
    expect((await store.get(project.id))?.diagrams.structure.status).toBe('failed')
  })

  test('成功：收口工具面、投提示词、回收产物、写回台账', async () => {
    const project = await seedProject()
    const finalText = await placeArtifacts({
      structure: '.archify/structure-demo-1/demo.html',
      domain: '.archify/domain-demo-1/demo.html',
    })
    const { ctx, scope } = makeCtx({ finalText })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode),
      ctx,
      store,
      config: config(),
      skillDir: async () => 'C:/skills/archify',
    })

    const started = await runner.start(project, 'create', ['structure', 'domain'])
    expect(started.sessionId).toBe('session_1')

    // 立刻能读到「运行中」的记录
    const during = await store.get('prj_1')
    expect(during?.lastRun?.status).toBe('running')
    expect(during?.diagrams.structure.status).toBe('running')
    expect(during?.diagrams.domain.status).toBe('queued')

    await runner.whenSettled('prj_1')

    const after = await store.get('prj_1')
    expect(after?.lastRun?.status).toBe('succeeded')
    expect(after?.diagrams.structure.status).toBe('ready')
    expect(after?.diagrams.structure.branch).toBe('main')
    // 路径存成相对工作区的 posix 形式，页面拼 URL 才不会错
    expect(after?.diagrams.structure.htmlPath).toBe('prj_1/.archify/structure-demo-1/demo.html')

    // 工具面在这个会话上真的收口了
    expect(scope.tools.restrict).toHaveBeenCalledTimes(2)
    expect(scope.tools.guard).toHaveBeenCalledTimes(2)
    const allow = scope.tools.restrict.mock.calls[0]?.[0] as { allow: string[] }
    expect(allow.allow).toContain('skill')
    expect(allow.allow).not.toContain('web_search')
  })

  test('只有一张图有标记时，另一张记失败而不是假装成功', async () => {
    const project = await seedProject()
    const finalText = await placeArtifacts({ structure: '.archify/structure-demo-1/demo.html' })
    const { ctx } = makeCtx({ finalText })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })

    await runner.start(project, 'update', ['structure', 'domain'])
    await runner.whenSettled('prj_1')

    const after = await store.get('prj_1')
    expect(after?.diagrams.structure.status).toBe('ready')
    expect(after?.diagrams.domain.status).toBe('failed')
    expect(after?.lastRun?.status).toBe('failed')
  })

  test('标记缺失时用 .archify 目录兜底，而不是空手而归', async () => {
    const project = await seedProject()
    await placeArtifacts({
      structure: '.archify/structure-x-1/x.html',
      domain: '.archify/domain-x-1/x.html',
    })
    const { ctx } = makeCtx({ finalText: '我忘了打标记' })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })

    await runner.start(project, 'create', ['structure', 'domain'])
    await runner.whenSettled('prj_1')

    const after = await store.get('prj_1')
    expect(after?.diagrams.structure.status).toBe('ready')
    expect(after?.diagrams.domain.status).toBe('ready')
  })

  test('会话拿不到 agent 时不投递提示词，不留下 running 记录', async () => {
    const project = await seedProject()
    const { ctx, prompt } = makeCtx({ withAgent: false })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })

    await expect(runner.start(project, 'create', ['structure', 'domain'])).rejects.toThrow('工具限制未就绪')
    expect(prompt).not.toHaveBeenCalled()

    const after = await store.get('prj_1')
    expect(after?.lastRun).toBeNull()
    expect(runner.isBusy(project.id)).toBe(false)
  })

  test('问答限制安装失败时不投递并结清状态', async () => {
    const project = await seedProject()
    const { ctx, scope, prompt } = makeCtx({})
    scope.tools.restrict.mockImplementation(() => { throw new Error('restrict failed') })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })
    const result = await runner.ask(project, 'structure', '会读取什么？')
    expect(prompt).not.toHaveBeenCalled()
    expect(scope.tools.guard).toHaveBeenCalledTimes(1)
    expect(result.entry.status).toBe('failed')
    expect(result.entry.answer).toContain('restrict failed')
  })

  test.each([true, false])('只为仓库内的 Horon 索引提供路径（仓内: %s）', async (inside) => {
    const project = await seedProject()
    const index = path.join(project.repoPath, 'docs', 'horon', 'index.md')
    const outside = path.join(root, 'elsewhere.md')
    await mkdir(path.dirname(index), { recursive: true })
    await writeFile(inside ? index : outside, 'Not injected into prompt')
    if (!inside) await symlink(outside, index)
    const { ctx, prompt } = makeCtx({})
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })

    await runner.start(project, 'create', ['structure'])
    await runner.whenSettled(project.id)

    const text = prompt.mock.calls[0]?.[0].content[0]?.text
    expect(text).toContain(inside ? 'docs/horon/index.md' : '没有提供项目记忆索引')
    expect(text).not.toContain('Not injected into prompt')
  })

  test('运行结束写回 todo 与 token 用量，并累加项目总量', async () => {
    const project = await seedProject()
    const finalText = await placeArtifacts({
      structure: '.archify/structure-demo-1/demo.html',
      domain: '.archify/domain-demo-1/demo.html',
    })
    const { ctx } = makeCtx({
      finalText,
      todos: [
        { content: '读代码', status: 'completed' },
        { content: '出图', status: 'in_progress' },
      ],
      usage: {
        uncachedInputTokens: 1200,
        outputTokens: 300,
        cacheReadTokens: 500,
        cacheWriteTokens: 0,
      },
    })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })
    await runner.start(project, 'create', ['structure', 'domain'])
    await runner.whenSettled('prj_1')

    const after = await store.get('prj_1')
    expect(after?.lastRun?.todos.map((todo) => todo.content)).toEqual(['读代码', '出图'])
    // 成功的运行不允许留 in_progress：agent 收尾时常常来不及再写一次 todo_write，
    // 台账要是原样存着，页面就会永远显示「正在：出图」。
    expect(after?.lastRun?.todos.map((todo) => todo.status)).toEqual(['completed', 'completed'])
    expect(after?.lastRun?.usage).toEqual({
      uncachedInput: 1200,
      output: 300,
      cacheRead: 500,
      cacheWrite: 0,
    })
    expect(after?.runs.map((run) => run.usage?.output)).toEqual([300, 300])
    expect(after?.usageTotal).toBe(4000)
  })

  test('失败的运行把残留的 in_progress 退回 pending，不假装完成', async () => {
    const project = await seedProject()
    const { ctx } = makeCtx({
      finalText: '',
      todos: [
        { content: '读代码', status: 'completed' },
        { content: '出图', status: 'in_progress' },
      ],
    })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })
    await runner.start(project, 'create', ['structure', 'domain'])
    await runner.whenSettled('prj_1')

    const after = await store.get('prj_1')
    expect(after?.lastRun?.status).toBe('failed')
    expect(after?.lastRun?.todos.map((todo) => todo.status)).toEqual(['completed', 'pending'])
  })

  test('同项目出图进行中也能同时提问，且提问结束不误删出图锁', async () => {
    const project = await seedProject()
    const { ctx, scope } = makeCtx({ finalText: '' })
    // 第一个会话（出图）挂起直到手动放行；第二个会话（提问）立即完成
    let releaseDraw!: () => void
    const gate = new Promise<void>((resolve) => { releaseDraw = resolve })
    let sessions = 0
    const agentOfSession = (id: string) => ({
      id,
      ctx: scope,
      whenIdle: () => (id === 'draw-session' ? gate : Promise.resolve()),
      session: { deriveMessages: () => [{ role: 'assistant', content: [{ type: 'text', text: 'ok' }] }] },
    })
    ;(ctx as unknown as { sessionController: { create: unknown } }).sessionController.create = async () => {
      sessions += 1
      return { sessionId: sessions === 1 ? 'draw-session' : 'ask-session' }
    }
    ;(ctx as unknown as { agents: { get: (id: string) => unknown } }).agents.get = (id: string) =>
      id === 'draw-session' || id === 'ask-session' ? agentOfSession(id) : undefined

    const runner = new Runner({ ctx, store, config: config(), skillDir: async () => null, mountComposition: async () => {} })
    await runner.start(project, 'create', ['structure'])
    expect(runner.isBusy(project.id)).toBe(true)

    // 出图未结束时发起提问：直接成功返回，不抛 RunnerBusy
    const answer = await runner.ask(project, 'structure', '这个模块在做什么？')
    expect(answer.entry.status).toBe('done')
    expect(runner.isBusy(project.id)).toBe(true)

    releaseDraw()
    await runner.whenSettled(project.id)
    expect(runner.isBusy(project.id)).toBe(false)
  })

  test('已有任务在跑时再点一次会被拒（不叠加第二次运行）', async () => {
    const project = await seedProject()
    const { ctx } = makeCtx({ finalText: '' })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })

    await runner.start(project, 'create', ['structure'])
    await expect(runner.start(project, 'update', ['structure'])).rejects.toThrow(/已有任务/)
    await runner.whenSettled('prj_1')
  })

  test('运行历史按新旧追加', async () => {
    const project = await seedProject()
    const { ctx } = makeCtx({ finalText: '' })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })

    await runner.start(project, 'create', ['structure'])
    await runner.whenSettled('prj_1')
    const again = (await store.get('prj_1')) as Project
    await runner.start(again, 'regenerate', ['domain'])
    await runner.whenSettled('prj_1')

    const after = await store.get('prj_1')
    expect(after?.runs).toHaveLength(2)
    expect(after?.runs.map((r) => r.kind)).toEqual(['create', 'regenerate'])
  })

  test('自定义图按 id 回收产物，并把本次概念并进概念表', async () => {
    const project = await seedProject()
    const custom = {
      ...project.diagrams.structure,
      id: 'dgm_trace',
      kind: 'custom' as const,
      title: '调用链',
      prompt: '画出更新调用链',
      persistence: 'permanent' as const,
      parentId: null,
      setId: null,
      status: 'idle' as const,
      htmlPath: null,
      specPath: null,
      generatedAt: null,
      branch: null,
      tree: null,
      error: null,
    }
    await store.patch('prj_1', (current) => ({ ...current, custom: [custom] }))
    const full = path.join(projectDir(config(), 'prj_1'), '.archify', 'dgm_trace-1', 'x.html')
    await mkdir(path.dirname(full), { recursive: true })
    await writeFile(full, '<html></html>', 'utf8')
    await writeFile(path.join(path.dirname(full), 'candidate.json'), '{}', 'utf8')
    const { ctx } = makeCtx({
      finalText: `ARCHIFY_ARTIFACT dgm_trace ${full}`,
      whenIdle: async () => {
        const runId = (await store.get('prj_1'))?.lastRun?.id
        await writeFile(path.join(projectDir(config(), 'prj_1'), `concepts-${runId}.json`), JSON.stringify({
          concepts: [{ id: 'cpt_a', name: '台账', summary: '唯一真相', evidence: ['src/store.ts'] }],
        }))
      },
    })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })
    const latest = (await store.get('prj_1')) as Project
    await runner.start(latest, 'create', ['dgm_trace'])
    await runner.whenSettled('prj_1')
    const after = await store.get('prj_1')
    expect(after?.custom[0]?.status).toBe('ready')
    expect(after?.custom[0]?.htmlPath).toBe('prj_1/.archify/dgm_trace-1/x.html')
    expect(after?.concepts.map((c) => c.id)).toEqual(['cpt_a'])
  })

  test('提问会话只给 read/glob/grep/skill，回答落 qa', async () => {
    const project = await seedProject()
    const { ctx, scope } = makeCtx({
      finalText: '路由注册失败会 warn 并跳过（src/host/index.ts）。',
    })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })
    const result = await runner.ask(project, 'structure', '路由注册失败会怎样？')
    expect(result.entry.answer).toContain('warn')
    const after = await store.get('prj_1')
    expect(after?.qa).toHaveLength(1)
    expect(after?.qa[0]?.question).toContain('路由注册失败')
    const allow = scope.tools.restrict.mock.calls[0]?.[0] as { allow: string[] }
    expect(allow.allow).toEqual(['read', 'glob', 'grep', 'skill', 'todo_write'])
    expect(allow.allow).not.toContain('bash')
  })

  test('宿主注册了 GitNexus 后，问答会话收进只读图工具（horon 与改源码工具不收）', async () => {
    const project = await seedProject()
    const registeredTools = ['horon', 'mcp__gitnexus__query', 'mcp__gitnexus__context', 'mcp__gitnexus__rename']
    const { ctx, scope } = makeCtx({
      finalText: '路由注册失败会 warn 并跳过（src/host/index.ts）。',
      registeredTools,
    })
    const runner = new Runner({
      mountComposition: (agentCtx, mode) => mountCompositionMock(agentCtx, mode), ctx, store, config: config(), skillDir: async () => null })
    await runner.ask(project, 'structure', '路由注册失败会怎样？')
    const allow = scope.tools.restrict.mock.calls[0]?.[0] as { allow: string[] }
    expect(allow.allow).toEqual(expect.arrayContaining(['mcp__gitnexus__query', 'mcp__gitnexus__context']))
    // 改源码的图工具即使在宿主里注册了也不进白名单。
    expect(allow.allow).not.toContain('mcp__gitnexus__rename')
    // horon 工具按会话 cwd 找仓库，archify 会话里查不到被分析的仓库，所以不放行。
    expect(allow.allow).not.toContain('horon')
    expect(allow.allow).not.toContain('bash')
  })
})
