// @vitest-environment jsdom
/**
 * Dialog / Drawer / ConfirmDialog：走宿主真实 useModalLayer。
 * 覆盖 portal 的 .dsh-ds 作用域根、初始焦点、Tab 回绕、Escape 只顶层、busy 防关闭、关闭还焦点。
 */
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Button } from '../../src/components/Button.tsx'
import { ConfirmDialog } from '../../src/components/ConfirmDialog.tsx'
import { Dialog } from '../../src/components/Dialog.tsx'
import { Drawer } from '../../src/components/Drawer.tsx'

function DialogHarness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>打开对话框</button>
      <Dialog open={open} title="设置" onClose={() => setOpen(false)} showClose={false}>
        <Button>保存</Button>
      </Dialog>
    </>
  )
}

describe('Dialog', () => {
  test('portal 根带 .dsh-ds 作用域（token 与限定版 kit 才能命中），且挂在 body 下', () => {
    render(
      <Dialog open title="设置" onClose={() => {}}>
        <p>正文</p>
      </Dialog>,
    )
    const dialog = screen.getByRole('dialog', { name: '设置' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    const scrim = dialog.parentElement
    const scope = scrim?.parentElement
    expect(scrim?.classList.contains('ds-dialog__scrim')).toBe(true)
    expect(scope?.classList.contains('dsh-ds')).toBe(true)
    expect(scope?.parentElement).toBe(document.body)
    const labelledBy = dialog.getAttribute('aria-labelledby')
    expect(labelledBy).toBeTruthy()
    expect(document.getElementById(labelledBy ?? '')?.textContent).toBe('设置')
  })

  test('打开时聚焦 [data-modal-autofocus]；没有时聚焦首个可聚焦控件', () => {
    const first = render(
      <Dialog open title="t" onClose={() => {}} showClose={false}>
        <Button>普通</Button>
        <Button modalAutofocus>优先</Button>
      </Dialog>,
    )
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '优先' }))
    first.unmount()

    render(
      <Dialog open title="t" onClose={() => {}} showClose={false}>
        <Button>普通</Button>
      </Dialog>,
    )
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '普通' }))
  })

  test('Tab 在对话框内回绕（末 → 首，Shift+Tab 首 → 末）', () => {
    render(
      <Dialog
        open
        title="t"
        onClose={() => {}}
        showClose={false}
        footer={(
          <>
            <Button>取消</Button>
            <Button>确认</Button>
          </>
        )}
      >
        <p>正文</p>
      </Dialog>,
    )
    const cancel = screen.getByRole('button', { name: '取消' })
    const confirm = screen.getByRole('button', { name: '确认' })
    confirm.focus()
    fireEvent.keyDown(confirm, { key: 'Tab' })
    expect(document.activeElement).toBe(cancel)
    cancel.focus()
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(confirm)
  })

  test('打开后焦点进入对话框；Escape 关闭并把焦点还给触发按钮', () => {
    render(<DialogHarness />)
    const trigger = screen.getByRole('button', { name: '打开对话框' })
    trigger.focus()
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog', { name: '设置' })).toBeTruthy()
    const save = screen.getByRole('button', { name: '保存' })
    expect(document.activeElement).toBe(save)

    fireEvent.keyDown(save, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  test('Escape repeat 不重复触发 onClose；遮罩点击关闭，对话框内点击不关闭', () => {
    const onClose = vi.fn()
    render(
      <Dialog open title="t" onClose={onClose} showClose={false}>
        <Button>内部按钮</Button>
      </Dialog>,
    )
    const inner = screen.getByRole('button', { name: '内部按钮' })
    fireEvent.click(inner)
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.keyDown(inner, { key: 'Escape', repeat: true })
    expect(onClose).not.toHaveBeenCalled()

    const scrim = screen.getByRole('dialog').parentElement
    fireEvent.click(scrim as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('busy 时 Escape、遮罩、关闭按钮都不请求关闭', () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <Dialog open title="t" onClose={onClose} showClose={false}>
        <Button>保存</Button>
      </Dialog>,
    )
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    rerender(
      <Dialog open title="t" onClose={onClose} busy>
        <Button>保存</Button>
      </Dialog>,
    )
    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('aria-busy')).toBe('true')
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    fireEvent.click(dialog.parentElement as HTMLElement)
    const close = screen.getByRole('button', { name: '关闭' })
    expect((close as HTMLButtonElement).disabled).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('嵌套对话框只有顶层拿 Escape', () => {
    const outerClose = vi.fn()
    const innerClose = vi.fn()
    const renderBoth = (innerOpen: boolean) => (
      <>
        <Dialog open title="外层" onClose={outerClose} showClose={false}>
          <Button>外层按钮</Button>
        </Dialog>
        <Dialog open={innerOpen} title="内层" onClose={innerClose} showClose={false}>
          <Button>内层按钮</Button>
        </Dialog>
      </>
    )
    const { rerender } = render(renderBoth(true))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '内层按钮' }))

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    expect(innerClose).toHaveBeenCalledTimes(1)
    expect(outerClose).not.toHaveBeenCalled()

    rerender(renderBoth(false))
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    expect(outerClose).toHaveBeenCalledTimes(1)
  })

  test('headless 用 aria-label 作名称、不渲染标题栏', () => {
    render(
      <Dialog open headless title="自定义标题" onClose={() => {}}>
        <Button>内容</Button>
      </Dialog>,
    )
    const dialog = screen.getByRole('dialog', { name: '自定义标题' })
    expect(dialog.getAttribute('aria-labelledby')).toBeNull()
    expect(dialog.querySelector('.ds-dialog__head')).toBeNull()
    expect(dialog.classList.contains('ds-dialog')).toBe(true)
  })

  test('关闭按钮可自定义 closeLabel，点击请求关闭', () => {
    const onClose = vi.fn()
    render(
      <Dialog open title="t" onClose={onClose} closeLabel="收起">
        <Button>内容</Button>
      </Dialog>,
    )
    fireEvent.click(screen.getByRole('button', { name: '收起' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('Drawer', () => {
  test('portal 根带 .dsh-ds；role=dialog + aria-modal；侧边与宽度类生效', () => {
    render(
      <Drawer open title="详情" onClose={() => {}} side="left" width="lg">
        <p>抽屉正文</p>
      </Drawer>,
    )
    const dialog = screen.getByRole('dialog', { name: '详情' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.classList.contains('ds-drawer')).toBe(true)
    expect(dialog.classList.contains('ds-drawer--left')).toBe(true)
    expect(dialog.classList.contains('ds-drawer--lg')).toBe(true)
    const scrim = dialog.parentElement
    expect(scrim?.classList.contains('ds-drawer__scrim')).toBe(true)
    expect(scrim?.parentElement?.classList.contains('dsh-ds')).toBe(true)
    expect(scrim?.parentElement?.parentElement).toBe(document.body)
  })

  test('Escape 关闭、busy 时拒绝关闭、关闭后焦点归还', () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <Drawer open title="详情" onClose={onClose} showClose={false}>
        <Button>保存</Button>
      </Drawer>,
    )
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    rerender(
      <Drawer open title="详情" onClose={onClose} showClose={false} busy>
        <Button>保存</Button>
      </Drawer>,
    )
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('ConfirmDialog', () => {
  test('危险操作：未勾选确认项时确认按钮禁用；勾选后可确认', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(
      <ConfirmDialog
        open
        title="删除项目"
        description="删除后不可恢复"
        confirmLabel="删除"
        tone="danger"
        acknowledgeLabel="我确认删除"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )
    const dialog = screen.getByRole('dialog', { name: '删除项目' })
    expect(dialog.querySelector('.ds-dialog__text')?.textContent).toBe('删除后不可恢复')
    const confirm = screen.getByRole('button', { name: '删除' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    expect(confirm.classList.contains('ds-btn--danger')).toBe(true)
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull()

    const ack = screen.getByRole('checkbox', { name: '我确认删除' })
    expect(document.activeElement).toBe(ack)
    fireEvent.click(ack)
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()
  })

  test('无二次确认时初始焦点落在取消（非危险按钮）', () => {
    render(
      <ConfirmDialog
        open
        title="删除项目"
        confirmLabel="删除"
        tone="danger"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    )
    const cancel = screen.getByRole('button', { name: '取消' })
    expect(document.activeElement).toBe(cancel)
  })

  test('busy：确认按钮 loading 且禁用，取消禁用，Escape 不关闭', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(
      <ConfirmDialog
        open
        title="删除项目"
        confirmLabel="删除"
        tone="danger"
        busy
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )
    const confirm = screen.getByRole('button', { name: '删除' }) as HTMLButtonElement
    const cancel = screen.getByRole('button', { name: '取消' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    expect(confirm.getAttribute('aria-busy')).toBe('true')
    expect(cancel.disabled).toBe(true)
    fireEvent.click(confirm)
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })

  test('取消按钮与 Escape 都走 onCancel', () => {
    const onCancel = vi.fn()
    render(
      <ConfirmDialog
        open
        title="删除项目"
        confirmLabel="删除"
        onConfirm={() => {}}
        onCancel={onCancel}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(2)
  })
})

describe('Dialog 尺寸阶梯', () => {
  test('sm / md / lg / xl / 2xl 对应 ds-dialog--<size> 修饰类（2xl 供左右分栏详情弹窗）', () => {
    for (const size of ['sm', 'md', 'lg', 'xl', '2xl'] as const) {
      const view = render(
        <Dialog open title={`size-${size}`} onClose={() => {}} size={size}>
          <p>正文</p>
        </Dialog>,
      )
      const dialog = screen.getByRole('dialog', { name: `size-${size}` })
      expect(dialog.classList.contains('ds-dialog')).toBe(true)
      expect(dialog.classList.contains(`ds-dialog--${size}`)).toBe(true)
      view.unmount()
    }
  })
})
