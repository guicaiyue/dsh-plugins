// @vitest-environment jsdom
/**
 * 基础控件：Button / IconButton+Tooltip / Switch / Checkbox / Radio /
 * Toast / StatusAlert / EmptyState / Loading+Spinner / Progress。
 */
import { createRef, useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Button } from '../../src/components/Button.tsx'
import { Checkbox } from '../../src/components/Checkbox.tsx'
import { EmptyState } from '../../src/components/EmptyState.tsx'
import { IconButton } from '../../src/components/IconButton.tsx'
import { Loading } from '../../src/components/Loading.tsx'
import { Progress } from '../../src/components/Progress.tsx'
import { Radio } from '../../src/components/Radio.tsx'
import { Spinner } from '../../src/components/Spinner.tsx'
import { StatusAlert } from '../../src/components/StatusAlert.tsx'
import { Switch } from '../../src/components/Switch.tsx'
import { Toast } from '../../src/components/Toast.tsx'

describe('Button', () => {
  test('默认 type=button；可改 submit；转发 ref 与原生属性', () => {
    const ref = createRef<HTMLButtonElement>()
    render(
      <>
        <Button ref={ref}>普通</Button>
        <Button type="submit">提交</Button>
        <Button aria-label="自定义名称" data-x="1">其他</Button>
      </>,
    )
    expect((screen.getByRole('button', { name: '普通' }) as HTMLButtonElement).type).toBe('button')
    expect((screen.getByRole('button', { name: '提交' }) as HTMLButtonElement).type).toBe('submit')
    const other = screen.getByRole('button', { name: '自定义名称' })
    expect(other.getAttribute('data-x')).toBe('1')
    expect(ref.current).toBe(screen.getByRole('button', { name: '普通' }))
  })

  test('loading：禁用、aria-busy、带 is-loading 与 spinner，不触发 click', () => {
    const onClick = vi.fn()
    render(<Button loading onClick={onClick}>保存</Button>)
    const button = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.classList.contains('is-loading')).toBe(true)
    expect(button.hasAttribute('data-loading')).toBe(true)
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  test('变体/尺寸/block/图标类生效；图标 aria-hidden；modalAutofocus 透传', () => {
    render(
      <Button variant="primary" size="sm" block icon={<span data-testid="i">+</span>} iconAfter={<span>▾</span>} modalAutofocus>
        新建
      </Button>,
    )
    const button = screen.getByRole('button', { name: '新建' })
    expect(button.classList.contains('ds-btn--primary')).toBe(true)
    expect(button.classList.contains('ds-btn--sm')).toBe(true)
    expect(button.classList.contains('ds-btn--block')).toBe(true)
    expect(button.hasAttribute('data-modal-autofocus')).toBe(true)
    expect(screen.getByTestId('i').parentElement?.getAttribute('aria-hidden')).toBe('true')
    expect(button.querySelectorAll('.ds-btn__icon')).toHaveLength(2)
  })
})

describe('IconButton + Tooltip', () => {
  test('强制 aria-label；聚焦显示气泡并挂 describedby，Escape 收起', () => {
    render(<IconButton label="设置" icon={<span>⚙</span>} />)
    const button = screen.getByRole('button', { name: '设置' })
    expect(button.getAttribute('aria-label')).toBe('设置')
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(button.getAttribute('aria-describedby')).toBeNull()

    fireEvent.focus(button)
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip.textContent).toBe('设置')
    expect(button.getAttribute('aria-describedby')).toBe(tooltip.id)

    fireEvent.keyDown(button, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(button.getAttribute('aria-describedby')).toBeNull()
  })

  test('悬停显示、移出收起；可自定义提示文案或关闭提示', () => {
    render(
      <>
        <IconButton label="刷新" icon={<span>↻</span>} tooltip="重新加载" />
        <IconButton label="关闭" icon={<span>×</span>} tooltip={false} />
      </>,
    )
    const refresh = screen.getByRole('button', { name: '刷新' })
    fireEvent.mouseEnter(refresh)
    expect(screen.getByRole('tooltip').textContent).toBe('重新加载')
    fireEvent.mouseLeave(refresh.parentElement as HTMLElement)
    expect(screen.queryByRole('tooltip')).toBeNull()

    const close = screen.getByRole('button', { name: '关闭' })
    fireEvent.focus(close)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  test('loading 禁用并 aria-busy；icon 装饰性 aria-hidden', () => {
    const onClick = vi.fn()
    render(<IconButton label="保存" icon={<span data-testid="icon">✓</span>} loading onClick={onClick} />)
    const button = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.classList.contains('is-loading')).toBe(true)
    expect(screen.getByTestId('icon').parentElement?.getAttribute('aria-hidden')).toBe('true')
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe('Switch', () => {
  function Harness() {
    const [on, setOn] = useState(false)
    return (
      <>
        <Switch checked={on} onChange={setOn} label="深色模式" />
        <output data-testid="state">{on ? 'on' : 'off'}</output>
      </>
    )
  }

  test('role=switch + aria-checked；点击切换并回调 next', () => {
    render(<Harness />)
    const control = screen.getByRole('switch', { name: '深色模式' })
    expect(control.getAttribute('aria-checked')).toBe('false')
    expect(control.getAttribute('data-state')).toBe('unchecked')
    fireEvent.click(control)
    expect(screen.getByTestId('state').textContent).toBe('on')
    expect(control.getAttribute('aria-checked')).toBe('true')
    expect(control.getAttribute('data-state')).toBe('checked')
    fireEvent.click(control)
    expect(screen.getByTestId('state').textContent).toBe('off')
  })

  test('children 渲染为 label 外壳；size/tone 类生效', () => {
    render(
      <Switch checked size="sm" tone="ok" onChange={() => {}} label="通知">
        接收通知
      </Switch>,
    )
    const control = screen.getByRole('switch', { name: '通知' })
    expect(control.classList.contains('ds-switch--sm')).toBe(true)
    expect(control.classList.contains('ds-switch--ok')).toBe(true)
    const field = control.closest('.ds-switch-field')
    expect(field).not.toBeNull()
    expect(field?.querySelector('.ds-switch-field__label')?.textContent).toBe('接收通知')
    expect(field?.getAttribute('for')).toBe(control.id)
  })

  test('disabled / busy 都不触发 onChange；busy 标 aria-busy 与 aria-disabled', () => {
    const onChange = vi.fn()
    const { rerender } = render(<Switch checked={false} onChange={onChange} label="通知" disabled />)
    const control = screen.getByRole('switch', { name: '通知' }) as HTMLButtonElement
    expect(control.disabled).toBe(true)
    fireEvent.click(control)
    expect(onChange).not.toHaveBeenCalled()

    rerender(<Switch checked={false} onChange={onChange} label="通知" busy />)
    expect(control.disabled).toBe(true)
    expect(control.getAttribute('aria-busy')).toBe('true')
    expect(control.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(control)
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('Checkbox / Radio', () => {
  test('Checkbox 受控切换、label 包裹与 indeterminate', () => {
    function Harness() {
      const [checked, setChecked] = useState(false)
      return (
        <>
          <Checkbox checked={checked} onChange={setChecked} label="同意条款" />
          <output data-testid="state">{checked ? 'yes' : 'no'}</output>
        </>
      )
    }
    render(<Harness />)
    const box = screen.getByRole('checkbox', { name: '同意条款' }) as HTMLInputElement
    expect(box.checked).toBe(false)
    fireEvent.click(box)
    expect(box.checked).toBe(true)
    expect(screen.getByTestId('state').textContent).toBe('yes')
    expect(box.closest('.ds-checkbox')?.classList.contains('is-checked')).toBe(true)
  })

  test('Checkbox indeterminate 标 aria-checked=mixed 并设置 DOM indeterminate', () => {
    render(<Checkbox checked={false} indeterminate onChange={() => {}} label="部分选中" />)
    const box = screen.getByRole('checkbox', { name: '部分选中' }) as HTMLInputElement
    expect(box.getAttribute('aria-checked')).toBe('mixed')
    expect(box.indeterminate).toBe(true)
  })

  test('Radio 同 name 单选、点击回调 value、禁用不回调', () => {
    const onChange = vi.fn()
    render(
      <>
        <Radio name="role" value="admin" checked={false} onChange={onChange} label="管理员" />
        <Radio name="role" value="member" checked onChange={onChange} label="成员" />
        <Radio name="role" value="guest" checked={false} onChange={onChange} label="访客" disabled />
      </>,
    )
    const admin = screen.getByRole('radio', { name: '管理员' })
    const member = screen.getByRole('radio', { name: '成员' }) as HTMLInputElement
    const guest = screen.getByRole('radio', { name: '访客' }) as HTMLInputElement
    expect(member.checked).toBe(true)
    expect(admin.getAttribute('name')).toBe('role')
    fireEvent.click(admin)
    expect(onChange).toHaveBeenCalledWith('admin')
    expect(guest.disabled).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})

describe('Toast / StatusAlert / EmptyState / Loading / Spinner / Progress', () => {
  test('Toast：role=status、tone 类、动作按钮', () => {
    const onAction = vi.fn()
    render(
      <Toast tone="danger" action={{ label: '重试', onClick: onAction }}>
        保存失败
      </Toast>,
    )
    const toast = screen.getByRole('status')
    expect(toast.classList.contains('ds-toast--danger')).toBe(true)
    expect(toast.textContent).toContain('保存失败')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(onAction).toHaveBeenCalledTimes(1)
  })

  test('StatusAlert：默认 role 按 tone（danger→alert，其余→status），标题/正文/动作', () => {
    const { rerender } = render(
      <StatusAlert tone="danger" title="加载失败" action={<button type="button">重试</button>}>
        网络不可用
      </StatusAlert>,
    )
    const alert = screen.getByRole('alert')
    expect(alert.classList.contains('ds-alert--danger')).toBe(true)
    expect(alert.textContent).toContain('加载失败')
    expect(alert.textContent).toContain('网络不可用')
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy()

    rerender(<StatusAlert tone="ok">已保存</StatusAlert>)
    const status = screen.getByRole('status')
    expect(status.classList.contains('ds-alert--ok')).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('EmptyState：role=status，标题/说明/动作/装饰图标', () => {
    render(
      <EmptyState
        title="还没有项目"
        description="新建一个项目开始"
        icon={<span data-testid="empty-icon">∅</span>}
        action={<button type="button">新建项目</button>}
      />,
    )
    const status = screen.getByRole('status')
    expect(status.classList.contains('ds-empty')).toBe(true)
    expect(status.textContent).toContain('还没有项目')
    expect(status.textContent).toContain('新建一个项目开始')
    expect(screen.getByTestId('empty-icon').parentElement?.getAttribute('aria-hidden')).toBe('true')
    expect(screen.getByRole('button', { name: '新建项目' })).toBeTruthy()
  })

  test('Loading 只有一个 status；Spinner 默认自带 status，空 label 时装饰化', () => {
    const { unmount } = render(<Loading>加载数据…</Loading>)
    const statuses = screen.getAllByRole('status')
    expect(statuses).toHaveLength(1)
    expect(statuses[0]?.textContent).toContain('加载数据…')
    expect(statuses[0]?.querySelector('.ds-spinner')?.getAttribute('aria-hidden')).toBe('true')
    unmount()

    render(<Spinner />)
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('加载中')
  })

  test('Progress：进度条 aria 值、自定义属性、indeterminate 不设 valuenow', () => {
    const { rerender } = render(<Progress value={40} label="上传进度" />)
    const bar = screen.getByRole('progressbar', { name: '上传进度' })
    expect(bar.getAttribute('aria-valuemin')).toBe('0')
    expect(bar.getAttribute('aria-valuemax')).toBe('100')
    expect(bar.getAttribute('aria-valuenow')).toBe('40')
    expect(bar.style.getPropertyValue('--ds-progress-val')).toBe('40%')

    rerender(<Progress indeterminate label="上传进度" />)
    const indeterminate = screen.getByRole('progressbar', { name: '上传进度' })
    expect(indeterminate.getAttribute('aria-valuenow')).toBeNull()
    expect(indeterminate.classList.contains('ds-progress--indeterminate')).toBe(true)
  })
})
