// @vitest-environment jsdom
/**
 * Tabs / SegmentedControl / ToggleGroup：role=tab/tablist、roving 键盘、
 * 禁用跳过与回绕、aria-controls/panelId、aria-pressed 工具栏。
 */
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { SegmentedControl } from '../../src/components/SegmentedControl.tsx'
import { Tabs } from '../../src/components/Tabs.tsx'
import { ToggleGroup } from '../../src/components/ToggleGroup.tsx'
import { useReducedMotion } from '../../src/use-reduced-motion.ts'

const TABS = [
  { value: 'a', label: '甲' },
  { value: 'b', label: '乙' },
  { value: 'c', label: '丙', disabled: true },
  { value: 'd', label: '丁' },
] as const

function TabsHarness({ initial = 'a', panelId }: { initial?: string; panelId?: (value: string) => string }) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <Tabs items={TABS} value={value} onChange={setValue} label="视图" panelId={panelId} />
      <output data-testid="value">{value}</output>
    </>
  )
}

describe('Tabs', () => {
  test('选中项 aria-selected + tabIndex=0；其余 -1；点击切换并回调', () => {
    render(<TabsHarness panelId={(value) => `panel-${value}`} />)
    const tablist = screen.getByRole('tablist', { name: '视图' })
    expect(tablist.classList.contains('ds-tabs')).toBe(true)
    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(4)
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
    expect(tabs[0]?.getAttribute('tabindex')).toBe('0')
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('false')
    expect(tabs[1]?.getAttribute('tabindex')).toBe('-1')
    expect(tabs[0]?.getAttribute('aria-controls')).toBe('panel-a')
    expect(tabs[0]?.id).toMatch(/-tab-a$/)
    expect((tabs[2] as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(tabs[1] as HTMLElement)
    expect(screen.getByTestId('value').textContent).toBe('b')
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true')
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('false')
  })

  test('ArrowRight 自动激活下一个可用项并跳过禁用；到尾部回绕；ArrowLeft/Home/End', () => {
    render(<TabsHarness />)
    const tabs = screen.getAllByRole('tab')
    const a = tabs[0] as HTMLElement
    const b = tabs[1] as HTMLElement
    const d = tabs[3] as HTMLElement
    a.focus()

    fireEvent.keyDown(a, { key: 'ArrowRight' })
    expect(screen.getByTestId('value').textContent).toBe('b')
    expect(document.activeElement).toBe(b)

    fireEvent.keyDown(b, { key: 'ArrowRight' })
    expect(screen.getByTestId('value').textContent).toBe('d')
    expect(document.activeElement).toBe(d)

    fireEvent.keyDown(d, { key: 'ArrowRight' })
    expect(screen.getByTestId('value').textContent).toBe('a')
    expect(document.activeElement).toBe(a)

    fireEvent.keyDown(a, { key: 'ArrowLeft' })
    expect(screen.getByTestId('value').textContent).toBe('d')
    fireEvent.keyDown(d, { key: 'Home' })
    expect(screen.getByTestId('value').textContent).toBe('a')
    fireEvent.keyDown(a, { key: 'End' })
    expect(screen.getByTestId('value').textContent).toBe('d')
    expect(document.activeElement).toBe(d)
  })

  test('无选中项时首个可用 tab 可 Tab 到达；pill 变体类生效', () => {
    render(
      <Tabs items={TABS} value="missing" onChange={() => {}} label="视图" variant="pill" />,
    )
    const tabs = screen.getAllByRole('tab')
    expect(tabs[0]?.getAttribute('tabindex')).toBe('0')
    expect(tabs[1]?.getAttribute('tabindex')).toBe('-1')
    expect(screen.getByRole('tablist').classList.contains('ds-tabs--pill')).toBe(true)
  })
})

describe('SegmentedControl', () => {
  const OPTIONS = [
    { value: 'list', label: '列表' },
    { value: 'board', label: '看板' },
    { value: 'timeline', label: '时间线', disabled: true },
  ] as const

  function SegHarness() {
    const [value, setValue] = useState('list')
    return (
      <>
        <SegmentedControl
          options={OPTIONS}
          value={value}
          onChange={setValue}
          label="视图切换"
          size="sm"
          panelId={(entry) => `seg-${entry}`}
        />
        <output data-testid="value">{value}</output>
      </>
    )
  }

  test('role=tab/tablist、点击与方向键切换、aria-controls', () => {
    render(<SegHarness />)
    const tablist = screen.getByRole('tablist', { name: '视图切换' })
    expect(tablist.classList.contains('ds-seg--sm')).toBe(true)
    const tabs = screen.getAllByRole('tab')
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
    expect(tabs[0]?.getAttribute('aria-controls')).toBe('seg-list')
    expect(tabs[0]?.id).toMatch(/-seg-list$/)
    expect((tabs[2] as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(tabs[1] as HTMLElement)
    expect(screen.getByTestId('value').textContent).toBe('board')

    fireEvent.keyDown(tabs[1] as HTMLElement, { key: 'ArrowLeft' })
    expect(screen.getByTestId('value').textContent).toBe('list')
    fireEvent.keyDown(tabs[0] as HTMLElement, { key: 'ArrowRight' })
    expect(screen.getByTestId('value').textContent).toBe('board')
    expect(document.activeElement).toBe(tabs[1])
  })
})

describe('ToggleGroup', () => {
  const OPTIONS = [
    { value: 'left', label: '左' },
    { value: 'center', label: '中' },
    { value: 'right', label: '右', disabled: true },
  ] as const

  test('单选：role=toolbar + aria-pressed；点击切换；方向键只移焦点不改值', () => {
    function Harness() {
      const [value, setValue] = useState('left')
      return (
        <>
          <ToggleGroup label="对齐" options={OPTIONS} value={value} onChange={setValue} />
          <output data-testid="value">{value}</output>
        </>
      )
    }
    render(<Harness />)
    const toolbar = screen.getByRole('toolbar', { name: '对齐' })
    expect(toolbar.classList.contains('ds-toggle-group')).toBe(true)
    const left = screen.getByRole('button', { name: '左' })
    const center = screen.getByRole('button', { name: '中' })
    const right = screen.getByRole('button', { name: '右' }) as HTMLButtonElement
    expect(left.getAttribute('aria-pressed')).toBe('true')
    expect(center.getAttribute('aria-pressed')).toBe('false')
    expect(left.getAttribute('tabindex')).toBe('0')
    expect(center.getAttribute('tabindex')).toBe('-1')
    expect(right.disabled).toBe(true)

    left.focus()
    fireEvent.keyDown(left, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(center)
    expect(screen.getByTestId('value').textContent).toBe('left')
    fireEvent.keyDown(center, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(left)

    fireEvent.click(center)
    expect(screen.getByTestId('value').textContent).toBe('center')
    expect(center.getAttribute('aria-pressed')).toBe('true')
    expect(left.getAttribute('aria-pressed')).toBe('false')
  })

  test('多选：点击增删数组；互不排斥', () => {
    const onChange = vi.fn()
    render(
      <ToggleGroup
        label="显示项"
        options={[
          { value: 'name', label: '名称' },
          { value: 'size', label: '大小' },
        ]}
        multiple
        value={['name']}
        onChange={onChange}
      />,
    )
    const name = screen.getByRole('button', { name: '名称' })
    const size = screen.getByRole('button', { name: '大小' })
    expect(name.getAttribute('aria-pressed')).toBe('true')
    expect(size.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(size)
    expect(onChange).toHaveBeenLastCalledWith(['name', 'size'])
    fireEvent.click(name)
    expect(onChange).toHaveBeenLastCalledWith([])
  })
})

describe('useReducedMotion', () => {
  test('读取 window.matchMedia 的 prefers-reduced-motion', () => {
    const original = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia
    function Probe() {
      const reduced = useReducedMotion()
      return <output data-testid="reduced">{reduced ? 'reduced' : 'normal'}</output>
    }
    render(<Probe />)
    expect(screen.getByTestId('reduced').textContent).toBe('reduced')
    window.matchMedia = original
  })
})
