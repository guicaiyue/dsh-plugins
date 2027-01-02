// @vitest-environment jsdom
/**
 * 对话框与表单字段的行为测试（jsdom + RTL）。
 *
 * 迁移到 `@dsh-harness/ui-react` 的 Dialog / Field / SegmentedControl / Chip 之后，
 * 这里钉住的是「人真的会遇到的键盘与可访问性行为」：
 *   - 模态语义（aria-modal / aria-labelledby 指向可见标题）与初始焦点；
 *   - 打开时焦点进第一个字段，Esc / 遮罩 / 关闭按钮关闭并把焦点还给触发控件；
 *   - Tab 在对话框内循环（Shift+Tab 反向回绕）；
 *   - busy（提交中）时 Esc / 遮罩 / 关闭按钮都不关闭，防重复提交；
 *   - 必填错误 aria-invalid + aria-describedby 指向 role=alert 文案，输入后恢复；
 *   - 分段控件（时效 / 父图）是 role=tablist/tab，图型是 aria-pressed 的 chip。
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { DICT } from '../../src/client/locale.js'
import {
  EditProjectDialog,
  NewDiagramDialog,
  NewProjectDialog,
  type DiagramDraft,
} from '../../src/client/components.js'
import { ROUTES } from '../../src/shared/protocol.js'
import { createProject, DIAGRAM_KINDS, emptyGitSnapshot, type Project } from '../../src/shared/types.js'

const t = (key: string, vars?: Record<string, string | number>): string => {
  const template = DICT.zh[key] ?? key
  if (vars === undefined) return template
  return Object.entries(vars).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    template,
  )
}

const NOW = '2026-11-06T12:00:00.000Z'

function makeProject(overrides: Partial<Project> = {}): Project {
  const base = createProject({
    id: 'prj_1',
    name: '演示仓库',
    repoPath: '/work/demo',
    now: NOW,
    git: {
      ...emptyGitSnapshot(NOW),
      isRepo: true,
      branch: 'main',
      dirty: false,
      tree: { staged: 0, unstaged: 0, untracked: 0 },
    },
  })
  return {
    ...base,
    concepts: [
      {
        id: 'cpt_a',
        name: '台账',
        summary: '唯一真相',
        evidence: ['src/store.ts'],
        tags: [],
        updatedAt: NOW,
      },
    ],
    ...overrides,
  }
}

/** 触发按钮 + 弹窗：用来看焦点进出与归还。 */
function Harness(): ReactElement {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        打开新增
      </button>
      {open ? (
        <NewProjectDialog
          t={t}
          busy={false}
          onClose={() => setOpen(false)}
          onSubmit={() => {}}
        />
      ) : null}
    </>
  )
}

afterEach(() => {
  document.documentElement.removeAttribute('data-ds-design')
  document.body.removeAttribute('data-ds-dark-theme')
})

describe('对话框：模态语义与焦点', () => {
  test('aria-modal + 标题关联，初始焦点落在第一个字段（不是关闭按钮）', () => {
    render(<NewProjectDialog t={t} busy={false} onClose={() => {}} onSubmit={() => {}} />)
    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('aria-busy')).toBeNull()
    const labelled = dialog.getAttribute('aria-labelledby')
    expect(labelled).toBeTruthy()
    expect(document.getElementById(labelled ?? '')?.textContent).toBe(DICT.zh['dialog.addTitle'])
    expect(document.activeElement).toBe(screen.getByLabelText(DICT.zh['field.name'] ?? ''))
  })

  test('Esc 关闭，焦点回到打开它的按钮', async () => {
    render(<Harness />)
    const trigger = screen.getByRole('button', { name: '打开新增' })
    trigger.focus()
    fireEvent.click(trigger)
    expect(await screen.findByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(trigger)
  })

  test('点遮罩关闭（busy=false）', () => {
    const onClose = vi.fn()
    render(<NewProjectDialog t={t} busy={false} onClose={onClose} onSubmit={() => {}} />)
    const scrim = document.querySelector('.ds-dialog__scrim')
    expect(scrim).toBeTruthy()
    fireEvent.click(scrim as Element)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('Tab 在对话框内循环：最后一个控件 Tab 回到第一个，第一个 Shift+Tab 回到最后一个', () => {
    render(<NewProjectDialog t={t} busy={false} onClose={() => {}} onSubmit={() => {}} />)
    const dialog = screen.getByRole('dialog')
    const focusable = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')]
    const first = focusable[0] as HTMLElement
    const last = focusable[focusable.length - 1] as HTMLElement
    expect(first.getAttribute('aria-label')).toBe(DICT.zh['action.close'] ?? null)
    last.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    first.focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })

  test('busy 时 Esc / 遮罩 / 关闭按钮都不关闭，提交与取消禁用且 aria-busy', async () => {
    const onClose = vi.fn()
    render(<NewProjectDialog t={t} busy onClose={onClose} onSubmit={() => {}} />)
    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('aria-busy')).toBe('true')
    const close = screen.getByRole('button', { name: DICT.zh['action.close'] ?? '' })
    const submit = screen.getByRole('button', { name: DICT.zh['action.submit'] ?? '' })
    const cancel = screen.getByRole('button', { name: DICT.zh['action.cancel'] ?? '' })
    expect((close as HTMLButtonElement).disabled).toBe(true)
    expect((submit as HTMLButtonElement).disabled).toBe(true)
    expect(submit.getAttribute('aria-busy')).toBe('true')
    expect((cancel as HTMLButtonElement).disabled).toBe(true)

    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(document.querySelector('.ds-dialog__scrim') as Element)
    fireEvent.click(close)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('字段：必填校验与 aria 关联', () => {
  test('路径为空提交：aria-invalid + aria-describedby 指向 role=alert 文案，输入后恢复', async () => {
    const onSubmit = vi.fn()
    render(<NewProjectDialog t={t} busy={false} onClose={() => {}} onSubmit={onSubmit} />)
    const path = screen.getByLabelText(DICT.zh['field.path'] ?? '') as HTMLInputElement
    expect(path.getAttribute('aria-invalid')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: DICT.zh['action.submit'] ?? '' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(DICT.zh['field.pathRequired'])
    expect(path.getAttribute('aria-invalid')).toBe('true')
    expect(path.getAttribute('aria-describedby')).toBe(alert.id)
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.change(path, { target: { value: '/work/demo' } })
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(path.getAttribute('aria-invalid')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: DICT.zh['action.submit'] ?? '' }))
    expect(onSubmit).toHaveBeenCalledWith({ name: '', repoPath: '/work/demo', enabledDiagrams: DIAGRAM_KINDS })
  })

  test('创建时七项全选，支持全不选、单项勾选和重新全选', () => {
    const onSubmit = vi.fn()
    render(<NewProjectDialog t={t} busy={false} onClose={() => {}} onSubmit={onSubmit} />)
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes).toHaveLength(7)
    expect(boxes.every((box) => box.checked)).toBe(true)
    fireEvent.change(screen.getByLabelText('代码库路径'), { target: { value: '/repo' } })
    fireEvent.click(screen.getByRole('button', { name: '取消全选' }))
    fireEvent.click(screen.getByRole('button', { name: '仅创建项目' }))
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ enabledDiagrams: [] }))
    fireEvent.click(screen.getByLabelText('数据流向图'))
    fireEvent.click(screen.getByLabelText('功能与源码地图'))
    fireEvent.click(screen.getByRole('button', { name: '创建并分析' }))
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ enabledDiagrams: ['features', 'dataflow'] }))
    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    expect(boxes.every((box) => box.checked)).toBe(true)
  })
})

describe('新建图：分段控件与 chip', () => {
  test('prompt 初始聚焦；时效/父图是 role=tab；图型是 aria-pressed chip 且说明随选型切换', () => {
    const project = makeProject()
    const onSubmit = vi.fn<(draft: DiagramDraft) => void>()
    render(
      <NewDiagramDialog
        t={t}
        project={project}
        selectedId="structure"
        busy={false}
        onClose={() => {}}
        onSubmit={onSubmit}
      />,
    )
    const prompt = screen.getByPlaceholderText(DICT.zh['field.promptPlaceholder'] ?? '')
    expect(document.activeElement).toBe(prompt)
    expect(screen.getByText(DICT.zh['renderer.autoHint'] ?? '')).toBeTruthy()

    // 分段控件：「临时」是 tab，不是自造按钮
    const temporary = screen.getByRole('tab', { name: DICT.zh['persistence.temporary'] ?? '' })
    expect(temporary.getAttribute('aria-selected')).toBe('false')
    fireEvent.click(temporary)
    expect(temporary.getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText(DICT.zh['persistence.temporaryHint'] ?? '')).toBeTruthy()

    // 图型 chip：aria-pressed 表选中
    const sequence = screen.getByRole('button', { name: /时序图/ })
    expect(sequence.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(sequence)
    expect(sequence.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText(DICT.zh['renderer.sequence.fit'] ?? '')).toBeTruthy()

    fireEvent.change(prompt, { target: { value: '画调用链' } })
    fireEvent.click(screen.getByRole('button', { name: DICT.zh['action.submit'] ?? '' }))
    expect(onSubmit).toHaveBeenCalledWith({
      title: '画调用链',
      prompt: '画调用链',
      persistence: 'temporary',
      parentId: 'structure',
      conceptIds: [],
      renderer: 'sequence',
      pathScope: [],
    })
  })

  test('父图分段控件：未选中任何图时「挂在当前图下」禁用', () => {
    render(
      <NewDiagramDialog
        t={t}
        project={makeProject()}
        selectedId={null}
        busy={false}
        onClose={() => {}}
        onSubmit={() => {}}
      />,
    )
    const current = screen.getByRole('tab', { name: DICT.zh['parent.current'] ?? '' })
    expect((current as HTMLButtonElement).disabled).toBe(true)
    const none = screen.getByRole('tab', { name: DICT.zh['parent.none'] ?? '' })
    expect(none.getAttribute('aria-selected')).toBe('true')
  })

  test('提交中：取消/创建禁用且创建 aria-busy，Esc 不关闭', () => {
    const onClose = vi.fn()
    const props = {
      t,
      project: makeProject(),
      selectedId: null,
      onClose,
      onSubmit: () => {},
    }
    const view = render(<NewDiagramDialog {...props} busy={false} />)
    fireEvent.change(screen.getByPlaceholderText(DICT.zh['field.promptPlaceholder'] ?? ''), {
      target: { value: '画调用链' },
    })
    view.rerender(<NewDiagramDialog {...props} busy />)
    const submit = screen.getByRole('button', {
      name: DICT.zh['action.submit'] ?? '',
    }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    expect(submit.getAttribute('aria-busy')).toBe('true')
    expect(
      (screen.getByRole('button', { name: DICT.zh['action.cancel'] ?? '' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })
})

// 让 ROUTES 参与类型检查（新测试不直接请求，但复用同一路径常量校验产物 URL 形状）
test('产物路由仍是 /dsh-archify-projects/artifact/<htmlPath>', () => {
  expect(ROUTES.artifact('prj_1/.archify/s/a.html')).toBe(
    '/dsh-archify-projects/artifact/prj_1/.archify/s/a.html',
  )
})

describe('编辑项目对话框', () => {
  const base = makeProject()

  test('展示当前名称与只读路径；改名并开启自动更新后提交 name + gitnexusAutoUpdate', () => {
    const onSubmit = vi.fn()
    render(
      <EditProjectDialog
        t={t}
        project={base}
        watch={null}
        busy={false}
        error={null}
        onClose={() => {}}
        onSubmit={onSubmit}
      />,
    )
    const dialog = screen.getByRole('dialog')
    expect(document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(
      DICT.zh['dialog.editProject'],
    )
    const nameInput = screen.getByLabelText(DICT.zh['field.name'] ?? '') as HTMLInputElement
    expect(nameInput.value).toBe('演示仓库')
    // 代码库路径只读展示，不提供可编辑控件
    expect(screen.getByText('/work/demo')).toBeTruthy()
    expect(screen.getAllByRole('textbox')).toEqual([nameInput])
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(7)
    fireEvent.click(screen.getByLabelText('数据流向图'))
    fireEvent.change(nameInput, { target: { value: '  新名字  ' } })
    const toggle = screen.getByRole('switch', {
      name: DICT.zh['field.gitnexusAutoUpdate'] ?? '',
    })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: DICT.zh['action.save'] ?? '' }))
    expect(onSubmit).toHaveBeenCalledWith('新名字', true, DIAGRAM_KINDS.filter((kind) => kind !== 'dataflow'))
  })

  test('名称留空提交空串（由宿主回落到代码库目录名）', () => {
    const onSubmit = vi.fn()
    render(
      <EditProjectDialog
        t={t}
        project={base}
        watch={null}
        busy={false}
        error={null}
        onClose={() => {}}
        onSubmit={onSubmit}
      />,
    )
    fireEvent.change(screen.getByLabelText(DICT.zh['field.name'] ?? ''), {
      target: { value: '   ' },
    })
    fireEvent.click(screen.getByRole('button', { name: DICT.zh['action.save'] ?? '' }))
    expect(onSubmit).toHaveBeenCalledWith('', false, DIAGRAM_KINDS)
  })

  test('已开启的项目展示监听状态与错误详情', () => {
    render(
      <EditProjectDialog
        t={t}
        project={{ ...base, gitnexusAutoUpdate: true }}
        watch={{ projectId: 'prj_1', status: 'error', detail: '找不到 GitNexus CLI' }}
        busy={false}
        error={null}
        onClose={() => {}}
        onSubmit={() => {}}
      />,
    )
    const toggle = screen.getByRole('switch', {
      name: DICT.zh['field.gitnexusAutoUpdate'] ?? '',
    })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText(DICT.zh['gitnexus.status.error'] ?? '')).toBeTruthy()
    expect(screen.getByText('找不到 GitNexus CLI')).toBeTruthy()
  })

  test('未开启的项目不展示监听状态行', () => {
    render(
      <EditProjectDialog
        t={t}
        project={base}
        watch={null}
        busy={false}
        error={null}
        onClose={() => {}}
        onSubmit={() => {}}
      />,
    )
    expect(screen.queryByText(DICT.zh['gitnexus.status.off'] ?? '')).toBeNull()
  })

  test('保存失败在对话框内显示错误，且不关闭', () => {
    const onClose = vi.fn()
    render(
      <EditProjectDialog
        t={t}
        project={base}
        watch={null}
        busy={false}
        error="保存失败：网络错误"
        onClose={onClose}
        onSubmit={() => {}}
      />,
    )
    expect(screen.getByRole('dialog').textContent).toContain('保存失败：网络错误')
    expect(onClose).not.toHaveBeenCalled()
  })

  test('busy 时 Esc 不关闭、保存与取消按钮禁用', () => {
    const onClose = vi.fn()
    render(
      <EditProjectDialog
        t={t}
        project={base}
        watch={null}
        busy
        error={null}
        onClose={onClose}
        onSubmit={() => {}}
      />,
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    expect(
      (screen.getByRole('button', { name: DICT.zh['action.save'] ?? '' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
    expect(
      (screen.getByRole('button', { name: DICT.zh['action.cancel'] ?? '' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })
})
