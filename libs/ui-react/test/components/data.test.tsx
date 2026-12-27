// @vitest-environment jsdom
/**
 * 展示类组件：Pagination / Table / Breadcrumb / Avatar / Collapsible / Card / List，
 * 以及 injectUIReactStyles 的幂等注入。
 */
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Avatar } from '../../src/components/Avatar.tsx'
import { Breadcrumb } from '../../src/components/Breadcrumb.tsx'
import { Card } from '../../src/components/Card.tsx'
import { Collapsible } from '../../src/components/Collapsible.tsx'
import { EmptyState } from '../../src/components/EmptyState.tsx'
import { List, ListRow } from '../../src/components/List.tsx'
import { ListDetail } from '../../src/components/ListDetail.tsx'
import { Pagination, pageItems } from '../../src/components/Pagination.tsx'
import { Table } from '../../src/components/Table.tsx'
import { injectUIReactStyles, UI_REACT_CSS, UI_REACT_STYLE_ID } from '../../src/styles.ts'

describe('Pagination', () => {
  test('pageItems：≤7 全显；页数多时保留首尾与当前邻域并用 gap 连接', () => {
    expect(pageItems(1, 5)).toEqual([1, 2, 3, 4, 5])
    expect(pageItems(5, 12)).toEqual([1, 'gap', 4, 5, 6, 'gap', 12])
    expect(pageItems(1, 12)).toEqual([1, 2, 3, 4, 'gap', 12])
    expect(pageItems(12, 12)).toEqual([1, 'gap', 9, 10, 11, 12])
  })

  test('当前页 aria-current=page；点击页码/上一页/下一页回调；边界禁用', () => {
    const onChange = vi.fn()
    const { rerender } = render(<Pagination page={5} pageCount={12} onChange={onChange} />)
    const nav = screen.getByRole('navigation', { name: '分页' })
    expect(nav.classList.contains('ds-pagination')).toBe(true)
    const current = screen.getByRole('button', { name: '第 5 页' })
    expect(current.getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('button', { name: '第 4 页' }).getAttribute('aria-current')).toBeNull()
    expect(screen.getAllByText('…')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: '第 4 页' }))
    expect(onChange).toHaveBeenLastCalledWith(4)
    fireEvent.click(screen.getByRole('button', { name: '上一页' }))
    expect(onChange).toHaveBeenLastCalledWith(4)
    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    expect(onChange).toHaveBeenLastCalledWith(6)

    rerender(<Pagination page={1} pageCount={12} onChange={onChange} />)
    expect((screen.getByRole('button', { name: '上一页' }) as HTMLButtonElement).disabled).toBe(true)
    rerender(<Pagination page={12} pageCount={12} onChange={onChange} />)
    expect((screen.getByRole('button', { name: '下一页' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('Table', () => {
  type Row = { id: string; name: string; role: string }
  const rows: Row[] = [
    { id: '1', name: '甲', role: '管理员' },
    { id: '2', name: '乙', role: '成员' },
  ]
  const columns = [
    { key: 'name', header: '姓名', render: (row: Row) => row.name },
    { key: 'role', header: '角色', render: (row: Row) => row.role, align: 'center' as const },
  ]

  test('原生 table 语义、对齐类、行内容', () => {
    render(<Table columns={columns} rows={rows} rowKey={(row) => row.id} label="用户" />)
    const table = screen.getByRole('table', { name: '用户' })
    expect(table.classList.contains('ds-table')).toBe(true)
    expect(table.parentElement?.classList.contains('ds-table-wrap')).toBe(true)
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['姓名', '角色'])
    expect(screen.getByRole('columnheader', { name: '角色' }).classList.contains('ds-table__align-center')).toBe(true)
    expect(screen.getAllByRole('row')).toHaveLength(3)
    expect(screen.getByRole('cell', { name: '管理员' }).classList.contains('ds-table__align-center')).toBe(true)
    expect(screen.getByRole('cell', { name: '甲' })).toBeTruthy()
  })

  test('空行 + empty 时只渲染空态', () => {
    render(
      <Table
        columns={columns}
        rows={[]}
        rowKey={(row) => row.id}
        label="用户"
        empty={<EmptyState title="还没有用户" />}
      />,
    )
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('还没有用户')
  })
})

describe('Breadcrumb', () => {
  test('父级为链接/按钮，最后一项或 current 标 aria-current=page', () => {
    const onClick = vi.fn()
    render(
      <Breadcrumb
        items={[
          { label: '首页', href: '/' },
          { label: '项目', onClick },
          { label: '当前项目' },
        ]}
      />,
    )
    const nav = screen.getByRole('navigation', { name: '面包屑' })
    expect(nav.classList.contains('ds-breadcrumb')).toBe(true)
    const home = screen.getByRole('link', { name: '首页' })
    expect(home.getAttribute('href')).toBe('/')
    fireEvent.click(screen.getByRole('button', { name: '项目' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    const current = screen.getByText('当前项目')
    expect(current.getAttribute('aria-current')).toBe('page')
    expect(current.classList.contains('ds-breadcrumb__item--current')).toBe(true)
    expect(nav.querySelectorAll('.ds-breadcrumb__sep')).toHaveLength(2)
  })

  test('中间项显式 current 也渲染为当前页；自定义 nav 名称', () => {
    render(
      <Breadcrumb
        label="路径"
        items={[{ label: '当前', current: true }, { label: '后续' }]}
      />,
    )
    expect(screen.getByRole('navigation', { name: '路径' })).toBeTruthy()
    const current = screen.getByText('当前')
    expect(current.getAttribute('aria-current')).toBe('page')
    expect(screen.getByText('后续').getAttribute('aria-current')).toBeNull()
  })
})

describe('Avatar', () => {
  test('无图显示首字母/首字，role=img + aria-label；有图渲染 img（alt 空）', () => {
    const { rerender } = render(<Avatar name="Ada Lovelace" size="lg" />)
    const avatar = screen.getByRole('img', { name: 'Ada Lovelace' })
    expect(avatar.classList.contains('ds-avatar--lg')).toBe(true)
    expect(avatar.textContent).toBe('AL')
    expect(avatar.querySelector('.ds-avatar__initials')?.getAttribute('aria-hidden')).toBe('true')

    rerender(<Avatar name="张三" />)
    expect(screen.getByRole('img', { name: '张三' }).textContent).toBe('张')

    rerender(<Avatar name="Ada Lovelace" src="/avatar.png" />)
    const withImage = screen.getByRole('img', { name: 'Ada Lovelace' })
    const image = withImage.querySelector('img')
    expect(image?.getAttribute('src')).toBe('/avatar.png')
    expect(image?.getAttribute('alt')).toBe('')
    expect(withImage.textContent).toBe('')
  })
})

describe('Collapsible', () => {
  test('受控展开/收起：aria-expanded、aria-controls、面板 role=region + aria-labelledby', () => {
    const onToggle = vi.fn()
    const { rerender } = render(
      <Collapsible title="高级设置" open={false} onToggle={onToggle}>
        <p>隐藏内容</p>
      </Collapsible>,
    )
    const trigger = screen.getByRole('button', { name: '高级设置' })
    const panelId = trigger.getAttribute('aria-controls')
    expect(panelId).toBeTruthy()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    const panel = document.getElementById(panelId ?? '') as HTMLElement
    expect(panel.hidden).toBe(true)
    expect(panel.getAttribute('role')).toBe('region')
    expect(panel.getAttribute('aria-labelledby')).toBe(trigger.id)
    fireEvent.click(trigger)
    expect(onToggle).toHaveBeenCalledWith(true)

    rerender(
      <Collapsible title="高级设置" open onToggle={onToggle}>
        <p>隐藏内容</p>
      </Collapsible>,
    )
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(panel.hidden).toBe(false)
    expect(panel.textContent).toContain('隐藏内容')
  })

  test('disabled 时按钮禁用且不触发 onToggle', () => {
    const onToggle = vi.fn()
    render(
      <Collapsible title="锁定" open={false} onToggle={onToggle} disabled>
        <p>内容</p>
      </Collapsible>,
    )
    const trigger = screen.getByRole('button', { name: '锁定' }) as HTMLButtonElement
    expect(trigger.disabled).toBe(true)
    fireEvent.click(trigger)
    expect(onToggle).not.toHaveBeenCalled()
  })
})

describe('Card', () => {
  test('标题渲染为 h4（不落到 HTML title 属性）；header/footer/variant 生效', () => {
    render(
      <Card title="卡片标题" variant="raised" header={<span>头部</span>} footer={<span>底部</span>}>
        <p>正文</p>
      </Card>,
    )
    const card = screen.getByText('卡片标题').closest('.ds-card') as HTMLElement
    expect(card.classList.contains('ds-card--raised')).toBe(true)
    expect(card.hasAttribute('title')).toBe(false)
    expect(screen.getByRole('heading', { name: '卡片标题' }).tagName).toBe('H4')
    expect(card.querySelector('.ds-card__header')?.textContent).toBe('头部')
    expect(card.querySelector('.ds-card__footer')?.textContent).toBe('底部')
    expect(card.textContent).toContain('正文')
  })
})

describe('List / ListRow', () => {
  function Harness({ selectable = true, onSelect = () => {} }: { selectable?: boolean; onSelect?: (value: string) => void }) {
    return (
      <List label="项目" selectable={selectable}>
        <ListRow label="甲" description="第一个" onSelect={() => onSelect('a')} selected />
        <ListRow label="乙" onSelect={() => onSelect('b')} disabled />
        <ListRow label="丙" meta="3 项" onSelect={() => onSelect('c')} />
      </List>
    )
  }

  test('selectable：role=listbox + option；aria-selected/aria-disabled；上下键跳过禁用并回绕', () => {
    render(<Harness />)
    const list = screen.getByRole('listbox', { name: '项目' })
    expect(list.classList.contains('ds-list')).toBe(true)
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(3)
    expect(options[0]?.getAttribute('aria-selected')).toBe('true')
    expect(options[1]?.getAttribute('aria-disabled')).toBe('true')
    expect(options[1]?.getAttribute('tabindex')).toBeNull()
    expect(options[0]?.getAttribute('tabindex')).toBe('0')
    expect(screen.getByText('第一个')).toBeTruthy()
    expect(screen.getByText('3 项')).toBeTruthy()

    ;(options[0] as HTMLElement).focus()
    fireEvent.keyDown(options[0] as HTMLElement, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(options[2])
    fireEvent.keyDown(options[2] as HTMLElement, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(options[0])
    fireEvent.keyDown(options[0] as HTMLElement, { key: 'End' })
    expect(document.activeElement).toBe(options[2])
    fireEvent.keyDown(options[2] as HTMLElement, { key: 'Home' })
    expect(document.activeElement).toBe(options[0])
  })

  test('Enter/空格/点击触发 onSelect；禁用行不触发', () => {
    const onSelect = vi.fn()
    render(<Harness onSelect={onSelect} />)
    const options = screen.getAllByRole('option')
    fireEvent.keyDown(options[0] as HTMLElement, { key: 'Enter' })
    expect(onSelect).toHaveBeenLastCalledWith('a')
    fireEvent.keyDown(options[2] as HTMLElement, { key: ' ' })
    expect(onSelect).toHaveBeenLastCalledWith('c')
    fireEvent.click(options[2] as HTMLElement)
    expect(onSelect).toHaveBeenCalledTimes(3)
    fireEvent.click(options[1] as HTMLElement)
    expect(onSelect).toHaveBeenCalledTimes(3)
  })

  test('非 selectable 时是普通列表（无 listbox/option 语义）', () => {
    render(
      <List label="项目" selectable={false}>
        <ListRow label="甲" />
      </List>,
    )
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.queryByRole('option')).toBeNull()
    expect(screen.getByText('甲')).toBeTruthy()
  })
})

describe('injectUIReactStyles', () => {
  test('幂等注入到 head；重复调用返回同一个 style 元素', () => {
    const first = injectUIReactStyles()
    const second = injectUIReactStyles()
    expect(first).toBe(second)
    expect(first.id).toBe(UI_REACT_STYLE_ID)
    expect(first.textContent).toBe(UI_REACT_CSS)
    expect(first.parentElement).toBe(document.head)
    expect(document.querySelectorAll(`#${UI_REACT_STYLE_ID}`)).toHaveLength(1)
    expect(first.textContent).toContain('.dsh-ds .ds-drawer__scrim')
    expect(first.textContent).toContain('dsh-ds-spin')
    first.remove()
  })
})

describe('ListDetail', () => {
  test('侧栏 aside（aria-label）与主内容 main；side=right / collapseMedium 类生效', () => {
    render(
      <ListDetail sidebar={<span>列表</span>} sidebarLabel="项目列表" side="right" collapseMedium>
        <p>详情</p>
      </ListDetail>,
    )
    const root = screen.getByText('列表').closest('.ds-split') as HTMLElement
    expect(root.classList.contains('ds-split--end')).toBe(true)
    expect(root.classList.contains('ds-split--collapse-medium')).toBe(true)
    const aside = screen.getByRole('complementary', { name: '项目列表' })
    expect(aside.classList.contains('ds-split__side')).toBe(true)
    expect(aside.textContent).toContain('列表')
    const main = screen.getByRole('main')
    expect(main.classList.contains('ds-split__main')).toBe(true)
    expect(main.textContent).toContain('详情')
  })
})
