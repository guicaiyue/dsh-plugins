// @vitest-environment node
import { describe, expect, test } from 'vitest'
import { DIAGRAM_PROMPTS } from '../../src/shared/diagram-prompts.js'
import { buildAskPrompt, buildRunPrompt, parseArtifactMarkers } from '../../src/shared/prompt.js'
import { DIAGRAM_KINDS, emptyDiagramState, emptyGitSnapshot } from '../../src/shared/types.js'

const base = {
  projectName: '演示',
  repoPath: '/repo',
  workspaceDir: '/ws',
  git: emptyGitSnapshot('2026-11-06T12:00:00Z'),
  archifySkillPath: '/skill',
  stamp: '20261106-130509',
  concepts: [],
  previousBranch: null,
  conceptFile: 'concepts-run-1.json',
}

describe('内置图的新人建模任务', () => {
  const cases = [
    ['structure', '系统全景图', 'architecture', '信任边界', '典型请求'],
    ['features', '功能与源码地图', 'architecture', '入口文件与符号', '测试路径'],
    ['sequence', '核心业务时序图', 'sequence', '生命线', '异步投递'],
    ['dependencies', '模块依赖图', 'architecture', '依赖方指向被依赖方', '循环依赖'],
    ['domain', '核心领域模型图', 'architecture', '业务不变量', '一致性边界'],
    ['dataflow', '数据流向图', 'dataflow', '关键字段变化', '权威存储'],
    ['lifecycle', '启动与生命周期图', 'workflow', '就绪条件', '资源释放'],
  ] as const

  test('默认提示词覆盖且仅覆盖七张内置图，内容互不重复', () => {
    expect(DIAGRAM_KINDS).toEqual(cases.map(([kind]) => kind))
    expect(Object.keys(DIAGRAM_PROMPTS).sort()).toEqual([...DIAGRAM_KINDS].sort())
    expect(new Set(Object.values(DIAGRAM_PROMPTS)).size).toBe(7)
  })

  test.each(cases)('仅选 %s：口径、渲染器、交付目录与标记一一对应', (kind, title, renderer, focus, detail) => {
    const text = buildRunPrompt({ ...base, diagram: emptyDiagramState(kind) })
    expect(text).toContain(`### ${title}`)
    const injected = text.match(/^### [^\n]+\n([\s\S]*?)\n- 渲染器：/m)?.[1]
    expect(injected).toBe(DIAGRAM_PROMPTS[kind])
    expect(injected).toContain(focus)
    expect(injected).toContain(detail)
    expect(text).toContain(`必须使用 \`${renderer}\``)
    expect(text).toContain(`.archify/${kind}-<slug>-${base.stamp}/`)
    expect(text.match(/^ARCHIFY_ARTIFACT /gm)).toHaveLength(1)
    expect([...parseArtifactMarkers(text).keys()]).toEqual([kind])
    for (const [other, otherTitle, , otherFocus] of cases) {
      if (other === kind) continue
      expect(text).not.toContain(otherTitle)
      expect(text).not.toContain(otherFocus)
      expect(text).not.toContain(DIAGRAM_PROMPTS[other])
      expect(text).not.toContain(`.archify/${other}-`)
    }
  })

  test.each(DIAGRAM_KINDS)('降级的 %s 仍使用专属提示词、目录、标记和概念文件', (kind) => {
    const conceptFile = `concepts-01-${kind}.json`
    const text = buildRunPrompt({ ...base, diagram: emptyDiagramState(kind), conceptFile, archifySkillPath: null })
    expect(text).toContain(DIAGRAM_PROMPTS[kind])
    expect([...parseArtifactMarkers(text).keys()]).toEqual([kind])
    expect(text).toContain(`.archify/${kind}-<slug>-${base.stamp}/`)
    expect(text).toContain(conceptFile)
    expect(text).not.toContain('concepts.json')
    expect(text).not.toContain('finalize')
  })

  test('自定义图即使选了同款渲染器也不注入内置图要求', () => {
    const diagram = {
      ...emptyDiagramState('sequence'),
      kind: 'custom' as const,
      id: 'dgm_trial',
      title: '重试',
      prompt: '只画重试',
    }
    const text = buildRunPrompt({ ...base, diagram })
    expect(text).toContain(diagram.prompt)
    expect(text).toContain('必须使用 `sequence`')
    expect([...parseArtifactMarkers(text).keys()]).toEqual([diagram.id])
    for (const prompt of Object.values(DIAGRAM_PROMPTS)) expect(text).not.toContain(prompt)
  })

  test('并入的问答补充而不替代内置口径；提问仍只携带本图与问题', () => {
    const diagram = { ...emptyDiagramState('lifecycle'), prompt: '补画初始化失败后的回滚步骤' }
    const run = buildRunPrompt({ ...base, diagram })
    expect(run).toContain(diagram.prompt)
    expect(run).toContain(DIAGRAM_PROMPTS.lifecycle)
    expect(run).toContain('资源释放')
    const ask = buildAskPrompt({ ...base, diagram, question: '哪个资源先释放？', candidate: null })
    expect(ask).toContain(diagram.prompt)
    expect(ask).toContain('哪个资源先释放？')
    expect(ask).not.toContain('ARCHIFY_ARTIFACT')
    expect(ask).not.toContain(base.conceptFile)
  })
})
