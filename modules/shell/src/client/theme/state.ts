/**
 * 全局主题的运行时状态（单实例）。
 *
 * 一份状态同时服务：设置 → 通用的外观主题行、设计系统页页头、宿主 token 覆盖层。
 * 它是浏览器入口里唯一 import `@dsh-harness/ui/theme` 的地方——所以 `@dsh-harness/ui/theme`
 * 在浏览器里只有一份模块实例（设计页不 import 它，只经 `globalThis` 上的桥取同一个选择器
 * 与同一份快照，见 `constants.ts` 的 THEME_BRIDGE_KEY）。
 *
 * 行为：
 *   - 启动即读偏好（`dsh-design-system:design`）并落到 `html[data-ds-design]`；
 *     存储不可用（沙箱/隐私模式）时保留本模块的内存选择，只影响下次启动；
 *   - 宿主主题服务经 `ctx.inject(['theme'], …)` 延迟注入：就绪即 `overrideTokens('dsh-harness',
 *     HOST_TOKENS[id])`，监听 `theme/change` 同步明暗（事件回调**不**反向写覆盖层）；
 *     服务变化 / 卸载时释放本层，恢复后重连；缺服务时 `host='disconnected'`，其它页面照常；
 *   - 切换：先试宿主（失败保留旧覆盖层 + 旧选择，报错），成功后写存储 + html 属性；
 *   - 跨窗口：`storage` 事件同步选择（不写回，避免循环）；
 *   - 真实宿主 `ctx.inject` 的清理用 `scope.effect`；根上下文清理也会调用 `disconnectHost`。
 */
import {
  DESIGN_ACTIVE,
  DESIGN_META,
  DESIGN_STORAGE_KEY,
  HOST_TOKENS,
  adoptDesign,
  getDesignId,
  isKnownDesign,
  probeStoredDesign,
  setDesignId,
  subscribeDesign,
} from '@dsh-harness/ui/theme'
import { THEME_SOURCE } from './constants.ts'

export type ThemeColorScheme = 'light' | 'dark'
export type ThemeHostStatus = 'connected' | 'disconnected'
export type ThemeApplyError = 'apply-failed' | null
export type ThemeStorageStatus = 'available' | 'unavailable'

/** 同步给选择器 / 设计页的快照（稳定引用，`useSyncExternalStore` 用）。 */
export interface ThemeSnapshot {
  readonly design: string
  readonly designName: string
  readonly colorScheme: ThemeColorScheme
  readonly host: ThemeHostStatus
  readonly error: ThemeApplyError
  /** 宿主覆盖层当前应用的商品（未连接时为 null）。 */
  readonly appliedDesign: string | null
  readonly storage: ThemeStorageStatus
}

/** 宿主主题服务的最小面（`@deepseek-ai/dsh-client-ui-theme`）。 */
export interface ThemeService {
  overrideTokens(source: string, tokens: Record<string, { light: string; dark: string }>): () => void
  getTheme?: () => { readonly active?: { readonly colorScheme?: string } } | undefined
}

/** `ctx.inject(['theme'], scope => …)` 回调里拿到的 scope。 */
export interface ThemeHostScope {
  readonly theme?: ThemeService | undefined
  effect?: (fn: () => (() => void) | void, label?: string) => unknown
  on?: (event: string, listener: (snapshot: unknown) => void) => unknown
}

/** 主题安装器需要的客户端上下文子集（`dsh-harness` 入口的 ctx 结构上满足）。 */
export interface ThemeClientCtx {
  effect(fn: () => (() => void) | void, label?: string): unknown
  inject?: (deps: readonly string[], callback: (scope: ThemeHostScope) => void) => unknown
  readonly logger?: { warn?: (...args: unknown[]) => void }
}

let design = DESIGN_ACTIVE
let colorScheme: ThemeColorScheme = 'light'
let host: ThemeHostStatus = 'disconnected'
let error: ThemeApplyError = null
let appliedDesign: string | null = null
let storage: ThemeStorageStatus = 'available'
let hostScope: ThemeHostScope | null = null
let hostDispose: (() => void) | null = null
let hostCleanup: (() => void) | null = null
const listeners = new Set<() => void>()
let snapshot: ThemeSnapshot = buildSnapshot()

function designNameOf(id: string): string {
  return DESIGN_META.designs.find((candidate) => candidate.id === id)?.name ?? id
}

function buildSnapshot(): ThemeSnapshot {
  return Object.freeze({
    design,
    designName: designNameOf(design),
    colorScheme,
    host,
    error,
    appliedDesign,
    storage,
  })
}

function emit(): void {
  snapshot = buildSnapshot()
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {
      // 一个订阅者抛错不挡住其它订阅者。
    }
  }
}

/** 当前快照（稳定引用，直到状态变化）。 */
export function getThemeSnapshot(): ThemeSnapshot {
  return snapshot
}

/** 订阅外观主题状态变化；返回取消订阅。 */
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function updateColorScheme(next: unknown): void {
  if (next !== 'light' && next !== 'dark') return
  if (next === colorScheme) return
  colorScheme = next
  emit()
}

function readDomColorScheme(): ThemeColorScheme {
  try {
    if (typeof document !== 'undefined' && document.body && typeof document.body.hasAttribute === 'function') {
      return document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light'
    }
  } catch {
    // 忽略：无 document 的环境
  }
  return 'light'
}

function hostApply(id: string): boolean {
  const scope = hostScope
  const theme = scope?.theme
  if (!theme || typeof theme.overrideTokens !== 'function') return false
  const tokens = HOST_TOKENS[id] ?? HOST_TOKENS[DESIGN_ACTIVE]
  if (!tokens) return false
  try {
    // 先装新层，再释放旧层：新层校验失败时旧层仍在（同一 source 下旧 disposer 自动变 no-op）。
    const dispose = theme.overrideTokens(THEME_SOURCE, tokens)
    const previous = hostDispose
    hostDispose = typeof dispose === 'function' ? dispose : null
    appliedDesign = id
    if (previous) {
      try {
        previous()
      } catch {
        // 旧层的释放失败不影响新层。
      }
    }
    return true
  } catch {
    return false
  }
}

function disconnectHost(): void {
  const cleanup = hostCleanup
  hostCleanup = null
  if (cleanup) {
    try {
      cleanup()
    } catch {
      // 清理失败不该阻断其它清理。
    }
    return
  }
  hostScope = null
  const dispose = hostDispose
  hostDispose = null
  if (dispose) {
    try {
      dispose()
    } catch {
      // 同上。
    }
  }
  if (host !== 'disconnected' || appliedDesign !== null) {
    host = 'disconnected'
    appliedDesign = null
    emit()
  }
}

function connectHost(scope: ThemeHostScope): void {
  const theme = scope?.theme
  if (!theme || typeof theme.overrideTokens !== 'function') return
  if (hostCleanup) disconnectHost()
  hostScope = scope
  host = 'connected'
  appliedDesign = null

  try {
    const scheme = theme.getTheme?.()?.active?.colorScheme
    if (scheme === 'light' || scheme === 'dark') colorScheme = scheme
  } catch {
    // getTheme 失败不影响连接；明暗退回 DOM 观察。
  }

  let offEvent: (() => void) | null = null
  if (typeof scope.on === 'function') {
    try {
      const off = scope.on('theme/change', (next) => {
        const scheme = (next as { active?: { colorScheme?: unknown } } | null)?.active?.colorScheme
        updateColorScheme(scheme)
      })
      if (typeof off === 'function') offEvent = off as () => void
    } catch {
      // 事件订阅失败：仍能应用覆盖层，只是明暗显示靠 DOM 观察。
    }
  }

  const ok = hostApply(getDesignId())
  if (!ok) error = 'apply-failed'
  emit()

  const cleanup = (): void => {
    if (offEvent) {
      try {
        offEvent()
      } catch {
        // 取消订阅失败不影响清理。
      }
      offEvent = null
    }
    if (hostScope !== scope) return
    hostScope = null
    if (hostCleanup === cleanup) hostCleanup = null
    const dispose = hostDispose
    hostDispose = null
    if (dispose) {
      try {
        dispose()
      } catch {
        // 释放失败不影响状态回到未连接。
      }
    }
    host = 'disconnected'
    appliedDesign = null
    emit()
  }
  hostCleanup = cleanup

  if (typeof scope.effect === 'function') {
    try {
      scope.effect(() => cleanup, 'harness-shell: theme host')
    } catch {
      // scope.effect 不可用时由根上下文清理兜底（hostCleanup 已记下）。
    }
  }
}

function applyExternalDesign(id: unknown): void {
  const next = typeof id === 'string' && isKnownDesign(id) ? id : DESIGN_ACTIVE
  if (next === design && error === null) return
  if (host === 'connected' && appliedDesign !== next) {
    if (!hostApply(next)) {
      error = 'apply-failed'
      emit()
      return
    }
  }
  error = null
  // 跨窗口 / 外部改存储：只采用、不写回（避免 storage 事件循环）。
  adoptDesign(next)
}

/**
 * 切换外观主题（设置项与设计页共用）。
 * 已连接宿主时先装新覆盖层：失败则保留旧选择 + 旧覆盖层并报错；成功再写存储。
 * 未连接宿主时只在插件内生效（写存储 + html 属性）。
 */
export function selectDesign(id: string): boolean {
  if (!isKnownDesign(id)) return false
  if (host === 'connected' && appliedDesign !== id) {
    if (!hostApply(id)) {
      error = 'apply-failed'
      emit()
      return false
    }
  }
  error = null
  if (getDesignId() !== id) {
    setDesignId(id)
  } else {
    emit()
  }
  return true
}

/** 测试用：回到未安装时的干净状态（不碰 localStorage）。 */
export function resetThemeState(): void {
  disconnectHost()
  listeners.clear()
  design = DESIGN_ACTIVE
  colorScheme = 'light'
  host = 'disconnected'
  error = null
  appliedDesign = null
  storage = 'available'
  snapshot = buildSnapshot()
}

/**
 * 安装主题运行时状态：启动读偏好 + 订阅 store + 跨窗口 + 延迟注入宿主主题服务。
 * 返回的清理只释放副作用与宿主覆盖层，**不**重置内存选择、不删用户存储。
 */
export function installThemeState(ctx: ThemeClientCtx): () => void {
  // 1) 清干净上一次安装的宿主连接（同模块重装时可能残留）。
  disconnectHost()
  listeners.clear()
  error = null

  // 2) 启动即读偏好：存储可用 → 存储为准（没存/未知 → 默认设计）；不可用 → 保留会话选择。
  const probe = probeStoredDesign()
  storage = probe.available ? 'available' : 'unavailable'
  const initial = probe.available
    ? probe.id ?? DESIGN_ACTIVE
    : isKnownDesign(getDesignId())
      ? getDesignId()
      : DESIGN_ACTIVE
  adoptDesign(initial)
  design = initial
  colorScheme = readDomColorScheme()
  snapshot = buildSnapshot()

  // 3) 订阅共享 store：设计页 / 设置项 / 跨窗口都经它更新同一份快照。
  const offStore = subscribeDesign(() => {
    const next = getDesignId()
    design = next
    emit()
  })

  // 4) 跨窗口：监听同一持久化键（只采用、不写回）。
  let onStorage: ((event: StorageEvent) => void) | null = null
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    onStorage = (event: StorageEvent) => {
      if (!event || event.key !== DESIGN_STORAGE_KEY) return
      applyExternalDesign(event.newValue)
    }
    window.addEventListener('storage', onStorage)
  }

  // 5) 宿主缺 theme 服务 / 事件缺失时，用 body 属性观察兜底明暗显示（不写覆盖层）。
  let observer: MutationObserver | null = null
  if (
    typeof MutationObserver !== 'undefined' &&
    typeof document !== 'undefined' &&
    document.body &&
    typeof document.body.hasAttribute === 'function'
  ) {
    observer = new MutationObserver(() => {
      updateColorScheme(readDomColorScheme())
    })
    try {
      observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    } catch {
      observer = null
    }
  }

  // 6) 宿主主题服务：不进 CLIENT_INJECT，延迟注入；服务变化/卸载时 scope.effect 清理。
  let disposeInject: (() => void) | null = null
  if (typeof ctx.inject === 'function') {
    try {
      const handle = ctx.inject(['theme'], (scope) => {
        connectHost(scope)
      })
      // 真实 Cordis 的 ctx.inject 返回 Fiber（带 dispose）；测试桩可能返回函数。
      if (typeof handle === 'function') {
        disposeInject = handle as () => void
      } else if (handle && typeof (handle as { dispose?: unknown }).dispose === 'function') {
        const fiber = handle as { dispose: () => void }
        disposeInject = () => fiber.dispose()
      }
    } catch {
      // 注入失败：保持 disconnected，插件内仍可用。
    }
  }
  if (host === 'disconnected') snapshot = buildSnapshot()

  return () => {
    offStore()
    if (onStorage && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      try {
        window.removeEventListener('storage', onStorage)
      } catch {
        // ignore
      }
    }
    if (observer) {
      try {
        observer.disconnect()
      } catch {
        // ignore
      }
    }
    if (disposeInject) {
      try {
        disposeInject()
      } catch {
        // ignore
      }
    }
    disconnectHost()
    // 不 resetDesignState()：内存选择保留给「存储不可用时的会话选择」；用户存储更不动。
  }
}
