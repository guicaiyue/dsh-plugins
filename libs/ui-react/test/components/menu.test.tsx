// @vitest-environment jsdom
/**
 * Menu / Popover：宿主 useDismissOnOutsidePointer 接线、漫游键盘、Escape 还焦点、
 * 菜单在对话框内打开时 Escape 只关菜单（stopPropagation）。
 */
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Dialog } from '../../src/components/Dialog.tsx'
import { Input } from '../../src/components/Input.tsx'
import { Menu } from '../../src/components/Menu.tsx'
import { Popover } from '../../src/components/Popover.tsx'

const ITEMS = [
  { value: 'edit', label: '编辑' },
  { value: 'copy', label: '复制', disabled: true },
  { value: 'delete', label: '删除', danger: true },
] as const

function MenuHarness({ onSelect = () => {} }: { onSelect?: (value: string) => void }) {
  return (
    <Menu
      label="更多操作"
      trigger="更多"
      items={ITEMS}
      onSelect={onSelect}
    />
  )
}

describe('Menu', () => {
  test('点击打开：aria-expanded/controls、首个可用项获焦；禁用项被跳过', () => {
    render(<MenuHarness />)
    const trigger = screen.getByRole('button', { name: '更多操作' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(trigger.getAttribute('aria-controls')).toBeNull()
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(trigger)
    const menu = screen.getByRole('menu', { name: '更多操作' })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id)
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: '编辑' }))
    const copy = screen.getByRole('menuitem', { name: '复制' }) as HTMLButtonElement
    expect(copy.disabled).toBe(true)
    expect(copy.getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByRole('menuitem', { name: '删除' }).classList.contains('ds-menu__item--danger')).toBe(true)
  })

  test('ArrowDown/ArrowUp/Home/End 漫游焦点并跳过禁用项', () => {
    render(<MenuHarness />)
    fireEvent.click(screen.getByRole('button', { name: '更多操作' }))
    const edit = screen.getByRole('menuitem', { name: '编辑' })
    const del = screen.getByRole('menuitem', { name: '删除' })
    expect(document.activeElement).toBe(edit)

    fireEvent.keyDown(edit, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(del)
    fireEvent.keyDown(del, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(edit)
    fireEvent.keyDown(edit, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(del)
    fireEvent.keyDown(del, { key: 'End' })
    expect(document.activeElement).toBe(del)
    fireEvent.keyDown(del, { key: 'Home' })
    expect(document.activeElement).toBe(edit)
  })

  test('Escape 关闭菜单并把焦点还给 trigger', () => {
    render(<MenuHarness />)
    const trigger = screen.getByRole('button', { name: '更多操作' })
    fireEvent.click(trigger)
    const edit = screen.getByRole('menuitem', { name: '编辑' })
    fireEvent.keyDown(edit, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
  })

  test('点击菜单项：先还焦点给 trigger、关闭菜单并回调 value；禁用项不触发', () => {
    const onSelect = vi.fn()
    render(<MenuHarness onSelect={onSelect} />)
    const trigger = screen.getByRole('button', { name: '更多操作' })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }))
    expect(onSelect).toHaveBeenCalledWith('delete')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    fireEvent.click(trigger)
    const copy = screen.getByRole('menuitem', { name: '复制' }) as HTMLButtonElement
    fireEvent.click(copy)
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('menu')).toBeTruthy()
  })

  test('外部 pointerdown 关闭；trigger 再点一次收起；disabled 时不打开', () => {
    render(<MenuHarness />)
    const trigger = screen.getByRole('button', { name: '更多操作' })
    fireEvent.click(trigger)
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(trigger)
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.click(trigger)
    expect(screen.queryByRole('menu')).toBeNull()

    const { rerender } = render(<Menu label="禁用菜单" trigger="禁用" items={ITEMS} onSelect={() => {}} disabled />)
    const disabledTrigger = screen.getByRole('button', { name: '禁用菜单' }) as HTMLButtonElement
    expect(disabledTrigger.disabled).toBe(true)
    fireEvent.click(disabledTrigger)
    expect(screen.queryByRole('menu', { name: '禁用菜单' })).toBeNull()
    rerender(<span />)
  })

  test('对话框内的菜单：Escape 只关菜单，不关对话框', () => {
    function Nested() {
      const [open, setOpen] = useState(true)
      return (
        <Dialog open={open} title="设置" onClose={() => setOpen(false)} showClose={false}>
          <Menu label="操作" trigger="操作" items={[{ value: 'a', label: '动作 A' }]} onSelect={() => {}} />
        </Dialog>
      )
    }
    render(<Nested />)
    const trigger = screen.getByRole('button', { name: '操作' })
    fireEvent.click(trigger)
    const item = screen.getByRole('menuitem', { name: '动作 A' })
    fireEvent.keyDown(item, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('dialog', { name: '设置' })).toBeTruthy()
    expect(document.activeElement).toBe(trigger)

    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('Popover', () => {
  test('非模态：role=dialog 不带 aria-modal；打开聚焦首个可聚焦子元素；Escape 还焦点', () => {
    render(
      <Popover label="筛选条件" trigger="筛选">
        <Input aria-label="关键词" value="" onChange={() => {}} />
      </Popover>,
    )
    const trigger = screen.getByRole('button', { name: '筛选' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(trigger)
    const panel = screen.getByRole('dialog', { name: '筛选条件' })
    expect(panel.getAttribute('aria-modal')).toBeNull()
    expect(panel.getAttribute('tabindex')).toBe('-1')
    expect(trigger.getAttribute('aria-controls')).toBe(panel.id)
    const input = screen.getByLabelText('关键词')
    expect(document.activeElement).toBe(input)

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  test('没有可聚焦子元素时聚焦面板本身；外部 pointerdown 关闭', () => {
    render(
      <Popover label="说明" trigger="说明">
        <p>纯文本内容</p>
      </Popover>,
    )
    const trigger = screen.getByRole('button', { name: '说明' })
    fireEvent.click(trigger)
    const panel = screen.getByRole('dialog', { name: '说明' })
    expect(document.activeElement).toBe(panel)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('面板内 pointerdown 不关闭；align=end 加 anchor 类', () => {
    render(
      <Popover label="说明" trigger="说明" align="end">
        <p>内容</p>
      </Popover>,
    )
    const trigger = screen.getByRole('button', { name: '说明' })
    fireEvent.click(trigger)
    const panel = screen.getByRole('dialog', { name: '说明' })
    fireEvent.pointerDown(panel)
    expect(screen.getByRole('dialog', { name: '说明' })).toBeTruthy()
    expect(panel.parentElement?.classList.contains('ds-menu-anchor--end')).toBe(true)
  })
})
