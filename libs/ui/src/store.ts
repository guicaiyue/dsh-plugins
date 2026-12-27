/**
 * 设计系统的运行时状态：当前设计 id（stone / mist / paper）。
 *
 * 行为与旧包 dsh-design-system 的 client 一致（搬过来的语义，不是重新设计）：
 *   - 唯一持久化键 `dsh-design-system:design`（对外契约，见 tools/contract-guard/identifiers.json
 *     的 `storage.design-system.design`：改名会让用户已选主题重置，**不许改**）；
 *   - 存的是合法 id 就用它；空的 / 未知的 / 别的键 → 回退到 design/active.json 的默认设计；
 *   - 存储不可用（沙箱 / 隐私模式）时仍然在本挂载内切换，只是写不进去；
 *   - 切换时把 id 写到 `document.documentElement.dataset.dsDesign`，`.dsh-ds` 子树据此换装。
 *
 * 模块顶层不碰 document / localStorage（M0 V1：浏览器代码只许有可清理的副作用），
 * 所有读写都在函数里做，且都对缺失的全局对象做了兜底。
 */
import { DESIGN_ACTIVE, DESIGN_META } from './generated/design-theme.ts'

/** 浏览器持久化键。对外契约，**不许改**。 */
export const DESIGN_STORAGE_KEY = 'dsh-design-system:design'

let current: string | null = null
const listeners = new Set<() => void>()

/** 是否是设计系统认识的设计 id。 */
export function isKnownDesign(id: string): boolean {
  return DESIGN_META.designs.some((design) => design.id === id)
}

/** 可用的设计 id 列表（stone / mist / paper 的目录顺序）。 */
export function designIds(): string[] {
  return DESIGN_META.designs.map((design) => design.id)
}

/** 存储探测结果：`available` 为 false 表示浏览器不让读写 localStorage（沙箱 / 隐私模式）。 */
export interface StoredDesignProbe {
  readonly available: boolean
  /** 存储里合法且已知的设计 id；没存、存了未知值或不合法时为 null。 */
  readonly id: string | null
}

/**
 * 只探测、不修改：读 localStorage 里的选择。
 * 会话降级（存储不可用）时保留本次挂载的内存选择；这里把「读不了」与「没存」区分开。
 */
export function probeStoredDesign(): StoredDesignProbe {
  try {
    if (typeof localStorage === 'undefined') return { available: false, id: null }
    const stored = localStorage.getItem(DESIGN_STORAGE_KEY)
    return { available: true, id: stored !== null && isKnownDesign(stored) ? stored : null }
  } catch {
    return { available: false, id: null }
  }
}

/** 读 localStorage 里的选择；不可用或不合法时回退到默认设计。 */
export function readStoredDesign(): string {
  return probeStoredDesign().id ?? DESIGN_ACTIVE
}

/** 把选择写回 localStorage；写不进去不算错（本次挂载仍然生效）。 */
function persistDesign(id: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(DESIGN_STORAGE_KEY, id)
  } catch {
    // 同上：写失败只影响下次启动。
  }
}

/** 把当前设计写到 html[data-ds-design]，`.dsh-ds` 的作用域样式据此换取值。 */
export function applyDesignAttribute(id: string): void {
  if (typeof document === 'undefined' || document === null) return
  const root = document.documentElement
  if (!root || !root.dataset) return
  root.dataset.dsDesign = id
}

/** 当前设计：内存值优先，其次存储里的值。 */
export function getDesignId(): string {
  return current ?? readStoredDesign()
}

/** 首次挂载：读存储、落到 html 属性，返回实际采用的 id。 */
export function initDesign(): string {
  const id = readStoredDesign()
  current = id
  applyDesignAttribute(id)
  return id
}

/** 切换设计：校验 → 内存 → html 属性 → 存储 → 通知订阅者。 */
export function setDesignId(id: string): void {
  if (!isKnownDesign(id)) return
  current = id
  applyDesignAttribute(id)
  persistDesign(id)
  for (const listener of listeners) listener()
}

/**
 * 采用一个设计 id（校验 → 内存 → html 属性 → 通知），**不写存储**。
 * 给「存储不可用时保留会话选择」「跨窗口同步」用：写存储由 `setDesignId` 负责。
 */
export function adoptDesign(id: string): string {
  const next = isKnownDesign(id) ? id : DESIGN_ACTIVE
  current = next
  applyDesignAttribute(next)
  for (const listener of listeners) listener()
  return next
}

/** 订阅设计切换（返回取消订阅）。 */
export function subscribeDesign(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 测试与模块卸载用：把内存状态清回「未初始化」，不动用户存储。 */
export function resetDesignState(): void {
  current = null
  listeners.clear()
}
