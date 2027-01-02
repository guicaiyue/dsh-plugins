// @vitest-environment node
/**
 * 路由分发：一条 prefix 路由内部派发所有接口。
 *
 * 用真的 ProjectStore（临时目录）+ 假的 runner，把「参数校验、状态码、删除范围」
 * 这些会真的伤到用户数据的路径走一遍。
 */

import { mkdtemp, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { resolveConfig } from '../../src/host/config.js'
import { createDispatcher, driftOf, newProjectId, type RouteState } from '../../src/host/routes.js'
import { ProjectStore } from '../../src/host/store.js'
import { allDiagrams, createProject, DIAGRAM_KINDS, emptyGitSnapshot, type Project, type RunRecord } from '../../src/shared/types.js'
import { projectDir, workspaceRoot } from '../../src/host/config.js'
import { fakeRequest, fakeResponse } from '../support/http.js'

let root = ''
let state: RouteState
let gitnexus: {
  states: ReturnType<typeof vi.fn>
  set: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'dap-routes-'))
  const config = resolveConfig({ dataDir: path.join(root, 'data') }, [])
  const store = new ProjectStore(path.join(root, 'data', 'projects.json'))
  await store.load()
  const runner = {
    isBusy: vi.fn(() => false),
    start: vi.fn(async () => ({ runId: 'run_1', sessionId: 'session_1', kind: 'create' as const })),
  }
  gitnexus = {
    states: vi.fn(() => []),
    set: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
  }
  state = {
    ctx: { logger: { info: () => {}, warn: () => {} } } as never,
    store,
    config,
    runner: runner as never,
    gitnexus: gitnexus as never,
    fence: () => null,
    skillDir: async () => 'C:/skills/archify',
    version: '0.1.0',
    hasSessionService: () => true,
    subagentSessions: () => false,
  }
})

const dispatch = (): ReturnType<typeof createDispatcher> => createDispatcher(state)

async function call(
  url: string,
  options: { method?: string; body?: string; headers?: Record<string, string> } = {},
): Promise<ReturnType<typeof fakeResponse>> {
  const res = fakeResponse()
  await dispatch()(fakeRequest({ url, ...options }), res)
  return res
}

describe('健康检查与列表', () => {
  test('GET /health 报告工作区与 skill 路径', async () => {
    const res = await call('/dsh-archify-projects/health')
    expect(res.status).toBe(200)
    const payload = res.json() as { value: { workspacePath: string; archifySkillPath: string } }
    expect(payload.value.workspacePath).toBe(workspaceRoot(state.config))
    expect(payload.value.archifySkillPath).toBe('C:/skills/archify')
  })

  test('GET /projects 空台账', async () => {
    const res = await call('/dsh-archify-projects/projects')
    expect(res.json()).toEqual({
      ok: true,
      value: {
        projects: [],
        workspacePath: workspaceRoot(state.config),
        pricing: null,
        gitnexus: [],
      },
    })
  })

  test('前缀之外与未知子路径都是 404', async () => {
    expect((await call('/other/health')).status).toBe(404)
    expect((await call('/dsh-archify-projects/nope')).status).toBe(404)
  })
})

describe('GET /workspace 只读匹配', () => {
  const endpoint = '/dsh-archify-projects/workspace?'
  async function seed(id: string, repoPath: string) {
    const now = new Date().toISOString()
    await state.store.upsert(createProject({ id, name: '同名', repoPath, now, git: emptyGitSnapshot(now) }))
  }
  function bind(directory: string) {
    state.ctx.get = name => name === 'workspaceRegistry' ? {
      list: () => [{ sessionIds: ['session', 'worktree'], defaultEnvironmentId: 'local' }],
      environments: { mainDirectory: (id: string) => id === 'local' ? directory : '' },
    } : undefined
  }

  test('仅按工作区完整路径匹配，同仓父子和兄弟目录均不回退', async () => {
    const target = path.join(root, 'modules', 'archify')
    await seed('p', target)
    for (const dir of [root, path.dirname(target), path.join(target, 'src'), path.join(root, 'modules', 'memory')]) {
      bind(dir)
      expect((await call(endpoint + 'sessionId=session')).json()).toEqual({ok:true,value:{projects:[]}})
    }
    bind(target)
    for (const id of ['session', 'worktree']) {
      expect((await call(endpoint + 'sessionId=' + id)).json()).toEqual({ok:true,value:{projects:[{
        id:'p', name:'同名', repoPath:target, diagrams:[], concepts:[],
      }]}})
    }
    expect(state.runner.start).not.toHaveBeenCalled()
  })

  test('不猜测未知会话或缺失的工作区，不再接受 cwd 查询', async () => {
    await seed('p',root)
    expect((await call(endpoint + 'sessionId=session')).json()).toEqual({ok:true,value:{projects:[]}})
    bind(root)
    expect((await call(endpoint + 'sessionId=missing')).json()).toEqual({ok:true,value:{projects:[]}})
    for (const suffix of ['', 'cwd=/repo', 'sessionId=']) expect((await call(endpoint + suffix)).status).toBe(400)
  })

  test('复用台账成品，master、自定义分支和无分支记录均可阅读，不返回未就绪图及问答历史', async () => {
    bind(root)
    await seed('p', root)
    await state.store.patch('p', p => {
      const ready = { ...p.diagrams.structure, status:'ready' as const, htmlPath:'a.html', branch:'master' }
      return { ...p, diagrams:{...p.diagrams,structure:ready}, custom:[
        {...ready,kind:'custom',id:'c',branch:'trunk'}, {...ready,kind:'custom',id:'old',branch:null},
        {...ready,kind:'custom',id:'broken',status:'failed'},
      ] }
    })
    const result = (await call(endpoint + 'sessionId=session')).json() as {value:{projects:{diagrams:{id:string}[]}[]}}
    expect(result.value.projects[0]?.diagrams.map(d=>d.id)).toEqual(['structure','c','old'])
    expect(result.value.projects[0]).not.toHaveProperty('qa')
  })
})

describe('新增项目', () => {
  test('路径不存在 → 400 且不落台账', async () => {
    const res = await call('/dsh-archify-projects/projects', {
      method: 'POST',
      body: JSON.stringify({ repoPath: path.join(root, 'does-not-exist') }),
    })
    expect(res.status).toBe(400)
    expect((res.json() as { error: { code: string } }).error.code).toBe('path-invalid')
    expect(await state.store.list()).toEqual([])
  })

  test('缺路径 → 400', async () => {
    const res = await call('/dsh-archify-projects/projects', { method: 'POST', body: '{}' })
    expect(res.status).toBe(400)
  })

  test('正常新增：探测 Git、落台账、起运行', async () => {
    const repo = path.join(root, 'repo')
    await mkdir(repo, { recursive: true })
    const res = await call('/dsh-archify-projects/projects', {
      method: 'POST',
      body: JSON.stringify({ repoPath: repo, name: '演示项目' }),
    })
    expect(res.status).toBe(200)
    const payload = res.json() as {
      value: { project: { id: string; name: string; repoPath: string } }
    }
    expect(payload.value.project.name).toBe('演示项目')
    expect(payload.value.project.repoPath).toBe(path.resolve(repo))
    expect(state.runner.start).toHaveBeenCalledTimes(1)
    expect(state.runner.start).toHaveBeenCalledWith(expect.anything(), 'create', DIAGRAM_KINDS)
    expect((await state.store.list()).length).toBe(1)
  })

  test('创建只跑选集，编辑不出图，更新按新选集；清空后不回退到旧两图', async () => {
    const create = await call('/dsh-archify-projects/projects', {
      method: 'POST', body: JSON.stringify({ repoPath: root, enabledDiagrams: ['dataflow', 'features', 'features'] }),
    })
    const { id } = (create.json() as { value: { project: Project } }).value.project
    const url = `/dsh-archify-projects/projects/${id}`
    expect(state.runner.start).toHaveBeenCalledWith(expect.anything(), 'create', ['features', 'dataflow'])
    const patch = (fields: unknown) => call(url, { method: 'PATCH', body: JSON.stringify(fields) })
    expect((await patch({ enabledDiagrams: ['sequence'] })).status).toBe(200)
    await patch({ name: 'new' })
    expect((await state.store.get(id))?.enabledDiagrams).toEqual(['sequence'])
    expect(state.runner.start).toHaveBeenCalledTimes(1)
    await call(`${url}/update`, { method: 'POST' })
    expect(state.runner.start).toHaveBeenLastCalledWith(expect.anything(), 'update', ['sequence'])
    await patch({ enabledDiagrams: [] })
    expect((await call(`${url}/update`, { method: 'POST' })).status).toBe(200)
    expect(state.runner.start).toHaveBeenCalledTimes(2)
    expect((await patch({ enabledDiagrams: ['unknown'] })).status).toBe(400)
    expect((await state.store.get(id))?.enabledDiagrams).toEqual([])
  })

  test('全不选只创建项目；非法配置拒绝且不额外落盘', async () => {
    const create = (enabledDiagrams: unknown) => call('/dsh-archify-projects/projects', {
      method: 'POST', body: JSON.stringify({ repoPath: root, enabledDiagrams }),
    })
    expect((await create([])).status).toBe(200)
    expect((await create('dataflow')).status).toBe(400)
    expect((await create(['custom'])).status).toBe(400)
    expect(await state.store.list()).toHaveLength(1)
    expect(state.runner.start).not.toHaveBeenCalled()
  })

  test('名字留空时用目录名', async () => {
    const repo = path.join(root, 'my-service')
    await mkdir(repo, { recursive: true })
    const res = await call('/dsh-archify-projects/projects', {
      method: 'POST',
      body: JSON.stringify({ repoPath: repo, name: '   ' }),
    })
    const payload = res.json() as { value: { project: { name: string } } }
    expect(payload.value.project.name).toBe('my-service')
  })
})

describe('单项目', () => {
  async function seed(): Promise<string> {
    const repo = path.join(root, 'repo')
    await mkdir(repo, { recursive: true })
    const res = await call('/dsh-archify-projects/projects', {
      method: 'POST',
      body: JSON.stringify({ repoPath: repo }),
    })
    return (res.json() as { value: { project: { id: string } } }).value.project.id
  }

  test('未知 id → 404', async () => {
    expect((await call('/dsh-archify-projects/projects/prj_nope')).status).toBe(404)
  })

  test('GET 单个项目', async () => {
    const id = await seed()
    const res = await call(`/dsh-archify-projects/projects/${id}`)
    expect((res.json() as { value: { project: { id: string } } }).value.project.id).toBe(id)
  })

  test('PATCH 改项目名字（只改名不动代码库路径与 Git 快照）', async () => {
    const id = await seed()
    const before = await state.store.get(id)
    const res = await call(`/dsh-archify-projects/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '新名字' }),
    })
    expect(res.status).toBe(200)
    const project = (res.json() as { value: { project: Project } }).value.project
    expect(project.name).toBe('新名字')
    expect(project.repoPath).toBe(before?.repoPath)
    expect(project.gitnexusAutoUpdate).toBe(false)
    expect(gitnexus.set).toHaveBeenCalledWith(expect.objectContaining({ name: '新名字' }))
  })

  test('PATCH 名字留空时回落到代码库目录名（与新增项目一致）', async () => {
    const id = await seed()
    await state.store.patch(id, (current) => ({ ...current, name: '保留我' }))
    const res = await call(`/dsh-archify-projects/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '   ' }),
    })
    expect(res.status).toBe(200)
    expect((res.json() as { value: { project: Project } }).value.project.name).toBe('repo')
  })

  test('PATCH 不传 name 时保留原名', async () => {
    const id = await seed()
    await state.store.patch(id, (current) => ({ ...current, name: '保留我' }))
    const res = await call(`/dsh-archify-projects/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ gitnexusAutoUpdate: true }),
    })
    expect(res.status).toBe(200)
    expect((res.json() as { value: { project: Project } }).value.project.name).toBe('保留我')
  })

  test('PATCH 开启/关闭 GitNexus 自动更新并同步监听', async () => {
    const id = await seed()
    const on = await call(`/dsh-archify-projects/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ gitnexusAutoUpdate: true }),
    })
    expect(on.status).toBe(200)
    expect((on.json() as { value: { project: Project } }).value.project.gitnexusAutoUpdate).toBe(
      true,
    )
    expect(gitnexus.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ id, gitnexusAutoUpdate: true }),
    )

    const off = await call(`/dsh-archify-projects/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ gitnexusAutoUpdate: false }),
    })
    expect(off.status).toBe(200)
    expect((off.json() as { value: { project: Project } }).value.project.gitnexusAutoUpdate).toBe(
      false,
    )
    expect(gitnexus.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ id, gitnexusAutoUpdate: false }),
    )
  })

  test('PATCH gitnexusAutoUpdate 不是布尔值 → 400 且不落台账', async () => {
    const id = await seed()
    const res = await call(`/dsh-archify-projects/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ gitnexusAutoUpdate: 'yes' }),
    })
    expect(res.status).toBe(400)
    expect((await state.store.get(id))?.gitnexusAutoUpdate).toBe(false)
    expect(gitnexus.set).not.toHaveBeenCalled()
  })

  test('GET /projects 带上各项目 GitNexus 监听状态', async () => {
    const id = await seed()
    gitnexus.states.mockReturnValue([{ projectId: id, status: 'watching', detail: null }])
    const res = await call('/dsh-archify-projects/projects')
    const payload = res.json() as {
      value: { gitnexus: readonly { projectId: string; status: string }[] }
    }
    expect(payload.value.gitnexus).toEqual([{ projectId: id, status: 'watching', detail: null }])
  })

  test('check 返回漂移说明', async () => {
    const id = await seed()
    await state.store.patch(id, (current) => ({
      ...current,
      git: {
        ...emptyGitSnapshot('2026-11-06T12:00:00Z'),
        isRepo: true,
        branch: 'main',
        commit: 'old',
      },
    }))
    const res = await call(`/dsh-archify-projects/projects/${id}/check`, { method: 'POST' })
    const payload = res.json() as { value: { drift: { summary: string | null } } }
    // 临时目录不是 Git 仓库，重探后变成「没有 Git」——不报错即可
    expect(payload.value.drift).toBeDefined()
  })

  test('runs 返回历史', async () => {
    const id = await seed()
    const res = await call(`/dsh-archify-projects/projects/${id}/runs`)
    expect((res.json() as { value: { runs: unknown[] } }).value.runs).toEqual([])
  })

  test('regen 未知类型 → 400', async () => {
    const id = await seed()
    const res = await call(`/dsh-archify-projects/projects/${id}/diagram/erd`, { method: 'POST' })
    expect(res.status).toBe(400)
  })

  test('DELETE 只删台账与插件目录，不动代码库', async () => {
    const id = await seed()
    const repo = (await state.store.get(id))?.repoPath ?? ''
    await mkdir(projectDir(state.config, id), { recursive: true })
    await writeFile(path.join(projectDir(state.config, id), 'mark.txt'), 'x', 'utf8')

    const res = await call(`/dsh-archify-projects/projects/${id}`, { method: 'DELETE' })
    expect(res.status).toBe(200)
    expect(await state.store.get(id)).toBeUndefined()
    expect(gitnexus.remove).toHaveBeenCalledWith(id)
    // 代码库还在
    await expect(readFile(path.join(repo, 'nope'))).rejects.toThrow()
    const info = await import('node:fs/promises').then((m) => m.stat(repo))
    expect(info.isDirectory()).toBe(true)
  })
})

describe('产物访问', () => {
  test('越界路径 403', async () => {
    const res = await call('/dsh-archify-projects/artifact/..%2F..%2Fsecret.txt')
    expect(res.status).toBe(403)
  })

  test('不存在 404', async () => {
    const res = await call('/dsh-archify-projects/artifact/none/x.html')
    expect(res.status).toBe(404)
  })

  test('工作区内的文件按类型返回', async () => {
    const rootDir = workspaceRoot(state.config)
    await mkdir(path.join(rootDir, 'demo'), { recursive: true })
    await writeFile(path.join(rootDir, 'demo', 'a.html'), '<html></html>', 'utf8')
    const res = await call('/dsh-archify-projects/artifact/demo/a.html')
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toContain('text/html')
  })
})

describe('自定义图与问答', () => {
  async function seed(): Promise<Project> {
    const repo = path.join(root, 'repo2')
    await mkdir(repo, { recursive: true })
    const now = '2026-11-07T00:00:00.000Z'
    const project = createProject({
      id: 'prj_1',
      name: '演示',
      repoPath: repo,
      now,
      git: {
        ...emptyGitSnapshot(now),
        isRepo: true,
        branch: 'main',
        tree: { staged: 1, unstaged: 2, untracked: 0 },
      },
    })
    await state.store.upsert(project)
    return project
  }

  test('通知摘要只返回已生成的图，不传工作区和问答', async () => {
    const project = await seed()
    const item = project.diagrams.domain
    await state.store.upsert({ ...project, diagrams: { ...project.diagrams,
      domain: { ...item, status: 'ready', generatedAt: project.createdAt, htmlPath: 'domain.html' },
    } })
    const res = await call('/dsh-archify-projects/projects?view=completions')
    expect(res.json()).toEqual({ ok: true, value: { running: false, diagrams: [{
      projectId: project.id, diagramId: item.id, project: project.name, title: item.title, at: Date.parse(project.createdAt),
    }] } })
  })

  test('新建自定义图：落台账、带 prompt/时效、起运行', async () => {
    await seed()
    const res = await call('/dsh-archify-projects/projects/prj_1/diagrams', {
      method: 'POST',
      body: JSON.stringify({ title: '调用链', prompt: '画调用链', persistence: 'temporary' }),
    })
    expect(res.status).toBe(200)
    const project = await state.store.get('prj_1')
    expect(project?.custom).toHaveLength(1)
    expect(project?.custom[0]?.kind).toBe('custom')
    expect(project?.custom[0]?.prompt).toBe('画调用链')
    expect(project?.custom[0]?.persistence).toBe('temporary')
    expect(state.runner.start).toHaveBeenCalledTimes(1)
  })

  test('新建自定义图：渲染器与目录范围落库，越界目录被拒', async () => {
    await seed()
    const res = await call('/dsh-archify-projects/projects/prj_1/diagrams', {
      method: 'POST',
      body: JSON.stringify({
        title: '调用链',
        prompt: '画调用链',
        renderer: 'sequence',
        pathScope: ['src/host/', '../etc', '/abs/path', 'src/client', 'src/host'],
      }),
    })
    expect(res.status).toBe(200)
    const project = await state.store.get('prj_1')
    expect(project?.custom[0]?.renderer).toBe('sequence')
    // 只留仓库内的相对目录，去重、去尾斜杠
    expect(project?.custom[0]?.pathScope).toEqual(['src/host', 'src/client'])
  })

  test('非法渲染器回落成 null（由 agent 判断）', async () => {
    await seed()
    await call('/dsh-archify-projects/projects/prj_1/diagrams', {
      method: 'POST',
      body: JSON.stringify({ title: 'x', prompt: 'p', renderer: 'mindmap' }),
    })
    const project = await state.store.get('prj_1')
    expect(project?.custom[0]?.renderer).toBeNull()
  })

  test('删除内置图清理子树、问答、历史版本和独占概念，不影响其余图', async () => {
    const project = await seed()
    const dir = projectDir(state.config, project.id)
    const output = path.join(dir, '.archify')
    for (const name of ['architecture-old', 'structure-new', 'dgm_child-a', 'dgm_sub-a', 'dgm_sub2-a', 'domain-a']) {
      await mkdir(path.join(output, name), { recursive: true })
      await writeFile(path.join(output, name, 'candidate.json'), '{}')
      await writeFile(path.join(output, name, 'index.html'), 'ok')
    }
    const run: RunRecord = {
      id: 'run_1', diagramIds: ['structure'], kind: 'create', status: 'succeeded',
      startedAt: project.createdAt, finishedAt: project.createdAt, sessionId: null,
      usage: null, todos: [], error: null, note: null,
    }
    const child = { ...project.diagrams.structure, kind: 'custom' as const, id: 'dgm_child', parentId: 'structure' }
    const concepts = ['only', 'shared'].map((id) => ({ id, name: id, summary: '', tags: [], evidence: [], updatedAt: project.createdAt }))
    await writeFile(path.join(dir, 'concepts-run_1.json'), JSON.stringify(concepts))
    await writeFile(path.join(dir, 'concepts-run_20270101101010_abcd_for_structure.json'), '[]')
    await writeFile(path.join(dir, 'concepts-run_2.json'), JSON.stringify(concepts.slice(1)))
    await state.store.upsert({
      ...project, concepts, lastRun: run, runs: [{ ...run, id: 'run_2', diagramIds: ['domain', 'structure'] }, run],
      custom: [{ ...child, id: 'dgm_sub', parentId: child.id }, child],
      qa: [{ id: 'q', diagramId: 'dgm_sub', question: 'why', answer: '', at: project.createdAt,
        status: 'done', todos: [], usage: null, applied: false }],
    })
    const url = '/dsh-archify-projects/projects/prj_1/diagrams/structure'
    vi.mocked(state.runner.isBusy).mockReturnValueOnce(true)
    expect((await call(url, { method: 'DELETE' })).status).toBe(409)
    expect((await call(url, { method: 'DELETE' })).status).toBe(200)
    const saved = (await state.store.get(project.id))!
    expect(allDiagrams(saved).map((d) => d.id)).toEqual(DIAGRAM_KINDS.filter((id) => id !== 'structure'))
    expect(saved.qa).toEqual([])
    expect(saved.runs).toEqual([{ ...run, id: 'run_2', diagramIds: ['domain'] }])
    expect(saved.lastRun).toEqual(saved.runs[0])
    expect(saved.concepts).toEqual(concepts.slice(1))
    expect((await readdir(output)).sort()).toEqual(['dgm_sub2-a', 'domain-a'])
    expect((await readdir(dir)).sort()).toEqual(['.archify', 'concepts-run_2.json'])
    expect((await call(url, { method: 'DELETE' })).status).toBe(404)
  })

  test('产物根软链拒绝清理，保留台账和外部文件', async () => {
    const project = await seed()
    const dir = projectDir(state.config, project.id)
    await mkdir(dir, { recursive: true })
    await mkdir(path.join(project.repoPath, 'structure-x'))
    await symlink(project.repoPath, path.join(dir, '.archify'), 'dir')
    expect((await call('/dsh-archify-projects/projects/prj_1/diagrams/structure', { method: 'DELETE' })).status).toBe(500)
    expect(await readdir(project.repoPath)).toEqual(['structure-x'])
    expect((await state.store.get(project.id))?.enabledDiagrams).toContain('structure')
  })

  test('PATCH 改时效，DELETE 删图', async () => {
    const project = await seed()
    const id = 'dgm_test'
    await state.store.patch('prj_1', (current) => ({
      ...current,
      custom: [
        {
          ...project.diagrams.structure,
          id,
          kind: 'custom' as const,
          title: 'x',
          prompt: 'p',
          persistence: 'temporary' as const,
          parentId: null,
          setId: null,
          status: 'idle' as const,
          htmlPath: null,
          specPath: null,
          generatedAt: null,
          branch: null,
          tree: null,
          error: null,
        },
      ],
    }))
    const patched = await call(`/dsh-archify-projects/projects/prj_1/diagrams/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ persistence: 'permanent' }),
    })
    expect(patched.status).toBe(200)
    expect((await state.store.get('prj_1'))?.custom[0]?.persistence).toBe('permanent')
    const removed = await call(`/dsh-archify-projects/projects/prj_1/diagrams/${id}`, {
      method: 'DELETE',
    })
    expect(removed.status).toBe(200)
    expect((await state.store.get('prj_1'))?.custom).toHaveLength(0)
  })

  test('merge：回答写进 prompt 并重画', async () => {
    await seed()
    await state.store.patch('prj_1', (current) => ({
      ...current,
      qa: [
        {
          id: 'qa_1',
          diagramId: 'structure',
          question: '超时怎么算？',
          answer: 'withTimeout 20 分钟。',
          at: '2026-11-07T00:00:00.000Z',
          applied: false,
          status: 'done',
          todos: [],
          usage: null,
        },
      ],
    }))
    const res = await call('/dsh-archify-projects/projects/prj_1/qa/qa_1/merge', {
      method: 'POST',
    })
    expect(res.status).toBe(200)
    const project = await state.store.get('prj_1')
    expect(project?.diagrams.structure.prompt).toContain('超时怎么算')
    expect(project?.diagrams.structure.prompt).toContain('20 分钟')
    expect(project?.qa[0]?.applied).toBe(true)
    expect(state.runner.start).toHaveBeenCalled()
  })

  test('child：以回答建子图并挂 parentId', async () => {
    await seed()
    await state.store.patch('prj_1', (current) => ({
      ...current,
      qa: [
        {
          id: 'qa_2',
          diagramId: 'structure',
          question: '路由注册失败会怎样？',
          answer: 'warn 后跳过。',
          at: '2026-11-07T00:00:00.000Z',
          applied: false,
          status: 'done',
          todos: [],
          usage: null,
        },
      ],
    }))
    const res = await call('/dsh-archify-projects/projects/prj_1/qa/qa_2/child', {
      method: 'POST',
    })
    expect(res.status).toBe(200)
    const project = await state.store.get('prj_1')
    expect(project?.custom).toHaveLength(1)
    expect(project?.custom[0]?.parentId).toBe('structure')
    expect(project?.custom[0]?.persistence).toBe('permanent')
    expect(project?.custom[0]?.prompt).toContain('warn 后跳过')
  })
})

describe('driftOf', () => {
  const base = {
    ...emptyGitSnapshot('2026-11-06T12:00:00Z'),
    isRepo: true,
    branch: 'main',
    tree: { staged: 0, unstaged: 0, untracked: 0 },
    dirty: false,
  }

  test('同分支同工作区 = 无漂移', () => {
    const drift = driftOf(base, base)
    expect(drift).toEqual({
      branchChanged: false,
      treeChanged: false,
      dirty: false,
      behind: 0,
      summary: null,
    })
  })

  test('换分支 + 工作区变化 + 落后，三件事都进说明', () => {
    const next = {
      ...base,
      branch: 'dev',
      tree: { staged: 2, unstaged: 1, untracked: 0 },
      dirty: true,
      behind: 2,
    }
    const drift = driftOf(base, next)
    expect(drift.branchChanged).toBe(true)
    expect(drift.treeChanged).toBe(true)
    expect(drift.behind).toBe(2)
    expect(drift.summary).toContain('dev')
    expect(drift.summary).toContain('落后')
    expect(drift.summary).toContain('工作区')
  })

  test('只动工作区、分支没变，也算漂移', () => {
    const drift = driftOf(base, {
      ...base,
      tree: { staged: 1, unstaged: 0, untracked: 0 },
      dirty: true,
    })
    expect(drift.branchChanged).toBe(false)
    expect(drift.treeChanged).toBe(true)
    expect(drift.summary).toContain('工作区')
  })

  test('非 Git 两边都不算分支变化', () => {
    const plain = emptyGitSnapshot('2026-11-06T12:00:00Z')
    expect(driftOf(plain, plain).branchChanged).toBe(false)
  })
})

describe('newProjectId', () => {
  test('可重复且不撞', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newProjectId()))
    expect(ids.size).toBe(200)
    expect([...ids][0]?.startsWith('prj_')).toBe(true)
  })

  test('同一毫秒内连续生成也不撞（回归：4 位随机尾巴曾偶发相撞）', () => {
    const fixed = new Date('2026-12-23T03:00:00.000Z')
    const ids = new Set(Array.from({ length: 500 }, () => newProjectId(fixed)))
    expect(ids.size).toBe(500)
    expect([...ids].every((id) => id.startsWith('prj_'))).toBe(true)
  })
})

describe('设置（分析模型）', () => {
  /** 造一份宿主模型目录；`null` 表示宿主没这个能力。 */
  function withCatalog(catalog: unknown): void {
    state = {
      ...state,
      subagentSessions: () => true,
      ctx: {
        logger: { info: () => {}, warn: () => {} },
        ...(catalog === null ? {} : { modelController: { catalog: async () => catalog } }),
      } as never,
    }
  }

  const CATALOG = {
    default: { provider: 'dsh', model: 'deepseek-v4' },
    groups: [{ id: 'dsh', name: 'DeepSeek', models: [{ id: 'deepseek-v4', name: 'DeepSeek V4' }] }],
    failures: [],
  }

  test('GET /settings 默认跟随宿主默认，并带上宿主模型目录', async () => {
    withCatalog(CATALOG)
    const res = await call('/dsh-archify-projects/settings')
    expect(res.status).toBe(200)
    const payload = res.json() as {
      value: {
        model: unknown
        subagentSessions: boolean
        catalog: { source: string; fallback: unknown; options: { key: string }[] }
      }
    }
    expect(payload.value.model).toBeNull()
    expect(payload.value.subagentSessions).toBe(true)
    expect(payload.value.catalog.source).toBe('host')
    expect(payload.value.catalog.fallback).toEqual({ provider: 'dsh', model: 'deepseek-v4' })
    expect(payload.value.catalog.options.map((option) => option.key)).toEqual(['dsh::deepseek-v4'])
  })

  test('宿主没有模型目录时 source=unavailable（页面据此只说「跟随宿主默认」）', async () => {
    withCatalog(null)
    const res = await call('/dsh-archify-projects/settings')
    const payload = res.json() as { value: { catalog: { source: string; options: unknown[] } } }
    expect(payload.value.catalog.source).toBe('unavailable')
    expect(payload.value.catalog.options).toEqual([])
  })

  test('PUT /settings 存下模型并回执落盘后的值', async () => {
    withCatalog(CATALOG)
    const res = await call('/dsh-archify-projects/settings', {
      method: 'PUT',
      body: JSON.stringify({ model: { provider: 'dsh', model: 'deepseek-v4' } }),
    })
    expect(res.status).toBe(200)
    const payload = res.json() as { value: { model: unknown } }
    expect(payload.value.model).toEqual({ provider: 'dsh', model: 'deepseek-v4' })
    // 再 GET 一次：真的落盘了，不只是一次回执
    const again = await call('/dsh-archify-projects/settings')
    expect((again.json() as { value: { model: unknown } }).value.model).toEqual({
      provider: 'dsh',
      model: 'deepseek-v4',
    })
  })

  test('PUT /settings 模型不在目录里 → 400', async () => {
    withCatalog(CATALOG)
    const res = await call('/dsh-archify-projects/settings', {
      method: 'PUT',
      body: JSON.stringify({ model: { provider: 'dsh', model: 'ghost' } }),
    })
    expect(res.status).toBe(400)
    expect((res.json() as { error: { code: string } }).error.code).toBe('bad-request')
  })

  test('PUT /settings 缺 provider/model → 400', async () => {
    withCatalog(CATALOG)
    const res = await call('/dsh-archify-projects/settings', {
      method: 'PUT',
      body: JSON.stringify({ model: { provider: 'dsh' } }),
    })
    expect(res.status).toBe(400)
  })

  test('PUT /settings 传 null = 清除选择，回到跟随宿主默认', async () => {
    withCatalog(CATALOG)
    await call('/dsh-archify-projects/settings', {
      method: 'PUT',
      body: JSON.stringify({ model: { provider: 'dsh', model: 'deepseek-v4' } }),
    })
    const cleared = await call('/dsh-archify-projects/settings', {
      method: 'PUT',
      body: JSON.stringify({ model: null }),
    })
    expect((cleared.json() as { value: { model: unknown } }).value.model).toBeNull()
  })

  test('宿主列不出模型时不拿空目录当拒绝理由（手工路由仍可存）', async () => {
    withCatalog(null)
    const res = await call('/dsh-archify-projects/settings', {
      method: 'PUT',
      body: JSON.stringify({ model: { provider: 'custom', model: 'local' } }),
    })
    expect(res.status).toBe(200)
    expect((res.json() as { value: { model: unknown } }).value.model).toEqual({
      provider: 'custom',
      model: 'local',
    })
  })
})
