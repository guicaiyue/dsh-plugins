/** 表单字段的 id 派生与 aria 关联（React 与非 React 路径共用）。 */

export interface FieldIds {
  control: string
  label: string
  hint: string
  error: string
}

export function fieldIds(id: string): FieldIds {
  return { control: id, label: `${id}-label`, hint: `${id}-hint`, error: `${id}-error` }
}

/** 字段控件应携带的 aria 属性（bool 值用 true 表示存在，便于 spread 到 JSX）。 */
export interface FieldControlAria {
  id: string
  'aria-invalid'?: true
  'aria-describedby'?: string
  'aria-required'?: true
}

export interface FieldAriaInput {
  id: string
  invalid?: boolean
  hint?: boolean
  error?: boolean
  required?: boolean
  /** 控件自己已有 aria-describedby 时追加在后面。 */
  describedBy?: string | undefined
}

function mergeIds(...parts: Array<string | undefined>): string | undefined {
  const ids = parts
    .flatMap((part) => (part ?? '').split(/\s+/))
    .filter((part) => part.length > 0)
  return ids.length === 0 ? undefined : [...new Set(ids)].join(' ')
}

/**
 * 计算字段控件的 aria 关联：出错时只指向错误文案（错误优先，hint 隐藏），
 * 否则指向 hint；已有 describedBy 追加在后，去重。
 */
export function fieldAria(input: FieldAriaInput): FieldControlAria {
  const ids = fieldIds(input.id)
  const primary = input.invalid === true && input.error === true
    ? ids.error
    : input.hint === true ? ids.hint : undefined
  const describedBy = mergeIds(primary, input.describedBy)
  const aria: FieldControlAria = { id: ids.control }
  if (input.invalid === true) aria['aria-invalid'] = true
  if (describedBy !== undefined) aria['aria-describedby'] = describedBy
  if (input.required === true) aria['aria-required'] = true
  return aria
}

/** 追加 aria-describedby（保留原有、去重）。 */
export function mergeDescribedBy(...parts: Array<string | false | null | undefined>): string | undefined {
  return mergeIds(...parts.map((part) => (part === false || part === null ? undefined : part)))
}

/** 顺序 id 生成器（非 React 页面用；React 用 useId）。 */
export function createIdFactory(prefix: string): () => string {
  let next = 0
  return () => `${prefix}-${(next += 1)}`
}
