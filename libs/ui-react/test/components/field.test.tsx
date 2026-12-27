// @vitest-environment jsdom
/**
 * Field + Input / Textarea / Select：label 关联、错误优先的 aria-describedby、
 * aria-invalid / aria-required、kit 外壳类与错误态类。
 */
import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Field } from '../../src/components/Field.tsx'
import { Input } from '../../src/components/Input.tsx'
import { Select } from '../../src/components/Select.tsx'
import { Textarea } from '../../src/components/Textarea.tsx'

describe('Field + Input', () => {
  test('label 关联控件；出错时 aria-invalid=true 且 aria-describedby 只指向错误文案', () => {
    render(
      <Field label="邮箱" hint="用于登录" error="邮箱格式不正确">
        <Input value="" onChange={() => {}} />
      </Field>,
    )
    const input = screen.getByLabelText('邮箱')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    const error = screen.getByRole('alert')
    expect(error.textContent).toBe('邮箱格式不正确')
    expect(input.getAttribute('aria-describedby')).toBe(error.id)
    const hint = screen.getByText('用于登录')
    expect(input.getAttribute('aria-describedby')).not.toBe(hint.id)
    expect(input.id).toBeTruthy()
    expect(screen.getByText('邮箱').getAttribute('for')).toBe(input.id)
    expect(document.querySelector('.ds-field')?.classList.contains('is-invalid')).toBe(true)
    expect(document.querySelector('.ds-field')?.getAttribute('aria-invalid')).toBe('true')
  })

  test('只有 hint 时 describedby 指向 hint，不标 invalid', () => {
    render(
      <Field label="名称" hint="显示在列表里">
        <Input value="" onChange={() => {}} />
      </Field>,
    )
    const input = screen.getByLabelText('名称')
    const hint = screen.getByText('显示在列表里')
    expect(input.getAttribute('aria-describedby')).toBe(hint.id)
    expect(input.getAttribute('aria-invalid')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('required：aria-required 与 aria-hidden 的星号；子控件已有 describedby 追加在后', () => {
    render(
      <Field id="f" label="名称" hint="h" required>
        <Input aria-describedby="extra" value="" onChange={() => {}} />
      </Field>,
    )
    const input = screen.getByLabelText(/名称/)
    expect(input.id).toBe('f')
    expect(input.getAttribute('aria-required')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toBe('f-hint extra')
    const star = screen.getByText('*')
    expect(star.getAttribute('aria-hidden')).toBe('true')
  })

  test('render prop 拿到同一份 aria 关联', () => {
    render(
      <Field id="n" label="昵称" error="必填">
        {(aria) => <Input {...aria} />}
      </Field>,
    )
    const input = screen.getByLabelText('昵称')
    expect(input.id).toBe('n')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toBe('n-error')
    expect(screen.getByRole('alert').id).toBe('n-error')
  })

  test('Input 带 icon/suffix 走 .ds-input-wrap 外壳；Field 的错误态让外壳也标 is-invalid', () => {
    render(
      <Field label="搜索" error="不能为空">
        <Input icon={<span data-testid="icon">⌕</span>} suffix="条" value="" onChange={() => {}} />
      </Field>,
    )
    const input = screen.getByLabelText('搜索')
    expect(input.classList.contains('ds-input-wrap__input')).toBe(true)
    const wrap = input.parentElement
    expect(wrap?.classList.contains('ds-input-wrap')).toBe(true)
    expect(wrap?.classList.contains('is-invalid')).toBe(true)
    expect(wrap?.querySelector('.ds-input-wrap__prefix')?.getAttribute('aria-hidden')).toBe('true')
    expect(wrap?.querySelector('.ds-input-wrap__suffix')?.textContent).toBe('条')
    expect(screen.getByTestId('icon').parentElement?.getAttribute('aria-hidden')).toBe('true')
  })

  test('Input 直接传 invalid 时使用 .ds-input.is-invalid 并 aria-invalid', () => {
    render(<Input invalid value="" onChange={() => {}} aria-label="普通输入" />)
    const input = screen.getByLabelText('普通输入')
    expect(input.classList.contains('ds-input')).toBe(true)
    expect(input.classList.contains('is-invalid')).toBe(true)
    expect(input.getAttribute('aria-invalid')).toBe('true')
  })

  test('Input 的 size=sm 使用 .ds-input--sm；modalAutofocus 透传 data-modal-autofocus', () => {
    render(<Input size="sm" modalAutofocus aria-label="小输入" value="" onChange={() => {}} />)
    const input = screen.getByLabelText('小输入')
    expect(input.classList.contains('ds-input--sm')).toBe(true)
    expect(input.hasAttribute('data-modal-autofocus')).toBe(true)
  })
})

describe('Textarea / Select', () => {
  test('Field 把错误态与 id 注入 Textarea', () => {
    render(
      <Field label="备注" error="太长">
        <Textarea value="" onChange={() => {}} />
      </Field>,
    )
    const textarea = screen.getByLabelText('备注')
    expect(textarea.tagName).toBe('TEXTAREA')
    expect(textarea.classList.contains('ds-textarea')).toBe(true)
    expect(textarea.classList.contains('is-invalid')).toBe(true)
    expect(textarea.getAttribute('aria-invalid')).toBe('true')
    expect(textarea.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id)
  })

  test('Select 渲染 options / placeholder，Field 错误态标 is-invalid', () => {
    const onChange = vi.fn()
    render(
      <Field label="角色" error="请选择">
        <Select
          placeholder="请选择角色"
          options={[
            { value: 'admin', label: '管理员' },
            { value: 'member', label: '成员' },
            { value: 'guest', label: '访客', disabled: true },
          ]}
          value=""
          onChange={onChange}
        />
      </Field>,
    )
    const select = screen.getByLabelText('角色')
    expect(select.tagName).toBe('SELECT')
    expect(select.classList.contains('ds-select')).toBe(true)
    expect(select.classList.contains('is-invalid')).toBe(true)
    expect(select.getAttribute('aria-invalid')).toBe('true')
    expect(select.querySelectorAll('option')).toHaveLength(4)
    expect(select.querySelector('option[value=""]')?.textContent).toBe('请选择角色')
    expect(select.querySelector('option[value="guest"]')?.hasAttribute('disabled')).toBe(true)
    fireEvent.change(select, { target: { value: 'member' } })
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
