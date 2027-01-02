// @vitest-environment node
import { describe, expect, test } from 'vitest'
import { diagramTitle } from '../../src/shared/format.js'
import {
  DIAGRAM_KINDS,
  allDiagrams,
  createProject,
  emptyGitSnapshot,
  findDiagram,
  isDiagramKind,
  isRunning,
  isStale,
  runnableDiagrams,
  withDiagram,
  type Project,
} from '../../src/shared/types.js'

const now = '2027-01-01T12:00:00Z'
const git = { ...emptyGitSnapshot(now), isRepo: true, branch: 'main' }
const input = { id: 'p', name: 'Demo', repoPath: '/repo', now, git }

describe('内置图配置', () => {
  test('未指定时全选，标题与渲染器逐项对应', () => {
    const project = createProject(input)
    expect(project.enabledDiagrams).toEqual([
      'structure', 'features', 'sequence', 'dependencies', 'domain', 'dataflow', 'lifecycle',
    ])
    expect(allDiagrams(project)).toEqual(runnableDiagrams(project))
    expect(allDiagrams(project).map((d) => [d.title, d.renderer])).toEqual([
      ['系统全景图', 'architecture'],
      ['功能与源码地图', 'architecture'],
      ['核心业务时序图', 'sequence'],
      ['模块依赖图', 'architecture'],
      ['核心领域模型图', 'architecture'],
      ['数据流向图', 'dataflow'],
      ['启动与生命周期图', 'workflow'],
    ])
    expect(DIAGRAM_KINDS.map(diagramTitle)).toEqual(allDiagrams(project).map((d) => d.title))
    expect(DIAGRAM_KINDS.every(isDiagramKind)).toBe(true)
    expect([null, 'custom', 'toString', 0, ['structure']].some(isDiagramKind)).toBe(false)
  })

  test('显式空数组不给空占位；关闭图的历史、运行与子图仍可见，只有永久自定义图随项目更新', () => {
    const base = createProject({ ...input, enabledDiagrams: [] })
    expect(allDiagrams(base)).toEqual([])
    expect(runnableDiagrams(base)).toEqual([])
    expect(findDiagram(base, 'structure')).toBeUndefined()
    const project: Project = {
      ...base,
      diagrams: {
        ...base.diagrams,
        sequence: { ...base.diagrams.sequence, status: 'queued' },
        dependencies: { ...base.diagrams.dependencies, status: 'running' },
        domain: { ...base.diagrams.domain, status: 'failed', error: '出图失败' },
        dataflow: { ...base.diagrams.dataflow, htmlPath: 'old.html' },
      },
      custom: [
        { ...base.diagrams.structure, kind: 'custom', id: 'child', parentId: 'structure' },
        { ...base.diagrams.domain, kind: 'custom', id: 'temp', persistence: 'temporary' },
      ],
    }
    expect(allDiagrams(project).map((d) => d.id)).toEqual([
      'structure', 'sequence', 'dependencies', 'domain', 'dataflow', 'child', 'temp',
    ])
    expect(findDiagram(project, 'dataflow')?.htmlPath).toBe('old.html')
    expect(isRunning(project)).toBe(true)
    expect(runnableDiagrams(project).map((d) => d.id)).toEqual(['child'])
  })

  test('关闭的历史图不引起过期提示，重新勾选后恢复判断', () => {
    const base = createProject({ ...input, enabledDiagrams: ['features'] })
    const old = withDiagram(base, {
      ...base.diagrams.domain,
      status: 'ready',
      htmlPath: 'a.html',
      branch: 'old',
    })
    expect(isStale(old)).toBe(false)
    expect(isStale({ ...old, enabledDiagrams: ['domain'] })).toBe(true)
  })
})
