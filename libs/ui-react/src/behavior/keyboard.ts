/** 菜单/标签栏/分段控件共用的漫游焦点（roving focus）计算。 */

export type Orientation = 'vertical' | 'horizontal' | 'both'

export interface RovingOptions {
  /** 项目总数。 */
  count: number
  /** 当前聚焦或选中的索引（-1 表示还没有焦点）。 */
  current: number
  /** 该项是否禁用；禁用项会被跳过。 */
  isDisabled?: (index: number) => boolean
  /** 方向键接受哪些轴，默认 both。 */
  orientation?: Orientation
  /** 到达边界时是否回绕，默认 true。 */
  wrap?: boolean
  /** 目标索引（一定不是禁用项）。 */
  onMove: (index: number) => void
}

function enabledIndex(taken: number, direction: 1 | -1, count: number, isDisabled: RovingOptions['isDisabled'], wrap: boolean): number | undefined {
  if (count <= 0) return undefined
  let index = taken
  for (let step = 0; step < count; step += 1) {
    index += direction
    if (index >= count || index < 0) {
      if (wrap === false) return undefined
      index = (index + count) % count
    }
    if (isDisabled?.(index) !== true) return index
  }
  return undefined
}

/** 第一个/最后一个启用项的索引，全禁用时 undefined。 */
export function enabledEdge(count: number, edge: 'first' | 'last', isDisabled?: (index: number) => boolean): number | undefined {
  if (count <= 0) return undefined
  const indices = Array.from({ length: count }, (_, index) => index)
  const ordered = edge === 'first' ? indices : indices.reverse()
  return ordered.find((index) => isDisabled?.(index) !== true)
}

/**
 * 处理一次漫游键盘事件。返回 true 表示已处理（调用方无需再处理）。
 * 支持方向键（按 orientation 过滤）、Home/End；不处理 Enter/Space 激活。
 */
export function rovingKeydown(event: Pick<KeyboardEvent, 'key' | 'preventDefault'>, options: RovingOptions): boolean {
  const orientation = options.orientation ?? 'both'
  const wrap = options.wrap ?? true
  const forward = orientation === 'vertical' ? ['ArrowDown'] : orientation === 'horizontal' ? ['ArrowRight'] : ['ArrowDown', 'ArrowRight']
  const backward = orientation === 'vertical' ? ['ArrowUp'] : orientation === 'horizontal' ? ['ArrowLeft'] : ['ArrowUp', 'ArrowLeft']
  let target: number | undefined
  if (forward.includes(event.key)) {
    target = enabledIndex(options.current, 1, options.count, options.isDisabled, wrap)
  } else if (backward.includes(event.key)) {
    target = enabledIndex(options.current, -1, options.count, options.isDisabled, wrap)
  } else if (event.key === 'Home') {
    target = enabledEdge(options.count, 'first', options.isDisabled)
  } else if (event.key === 'End') {
    target = enabledEdge(options.count, 'last', options.isDisabled)
  } else {
    return false
  }
  if (target === undefined) {
    event.preventDefault()
    return true
  }
  event.preventDefault()
  options.onMove(target)
  return true
}
