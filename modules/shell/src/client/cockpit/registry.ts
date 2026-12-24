/**
 * 读根行的匿名模块注册表（`GET /api/harness/registry`，`Cache-Control: no-store`）。
 *
 * 注册表载荷来自 `packages/dsh-harness/src/kernel.ts` 的 `getRegistry()`：
 *   `{ activeModules, rows, modules, … }`
 * 其中 `modules` 就是生成的 `MODULES`（模块清单的运行时形态），`rows` 里
 * `moduleId === null` 的那条是根行（`dsh-harness`）。
 *
 * 语义对齐 `libs/kernel` 的 `getActiveModules`：模块的行被 `disabled` 或 fiber 非 ACTIVE
 * 就不在 `activeModules` 里；**根行关掉时模块仍算活跃，但根行自己不活跃**——
 * 根行是浏览器侧总开关，它不活跃时页面一律不显示（调用方看 `rootActive`）。
 *
 * 注册表是驾驶舱页面清单的**唯一真源**（E3）：`cockpit.page` 槽只作显式兼容扩展，
 * 注册表已声明的 key 不因槽页而改变（见 `pages.ts` 的 `mergePageSources`）。
 */
import { createTranslator, KERNEL_MESSAGES } from '@dsh-harness/kernel/browser'
import { PAGE_SLOT, PAGE_TITLES_NAMESPACE, REGISTRY_PATH } from './constants.ts'
import {
  declaredPageKeys,
  localizePageLabels,
  mergePageSources,
  pagesFromSlotEntries,
} from './pages.ts'
import type { CockpitPage, PageTitleLookup, SlotEntryLike } from './pages.ts'
import type { CockpitStatus, CockpitStore } from './store.ts'

/** 注册表载荷里本文件用到的字段（其它字段忽略）。 */
export interface RegistryPayload {
  readonly modules?: unknown
  readonly activeModules?: unknown
  readonly rows?: unknown
  readonly [key: string]: unknown
}

interface RowLike {
  readonly moduleId?: unknown
  readonly active?: unknown
}

/** `activeModules` 里所有非空字符串（顺序保持载荷里的顺序）。 */
export function readActiveModules(payload: unknown): string[] {
  const raw = (payload as { activeModules?: unknown } | null | undefined)?.activeModules
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string' && item !== '')
}

/**
 * 根行是否活跃。载荷里没有 `rows`（或没有根行那一条）时按活跃处理——
 * 读不到行状态不应该让页面全空。
 */
export function readRootActive(payload: unknown): boolean {
  const rows = (payload as { rows?: unknown } | null | undefined)?.rows
  if (!Array.isArray(rows)) return true
  const root = rows.find((row): row is RowLike => (row as RowLike | null)?.moduleId === null)
  if (root === undefined) return true
  return root.active === true
}

/** 取载荷里的模块清单（生成的 `MODULES`）。形状不对时返回空数组。 */
export function readModules(payload: unknown): readonly unknown[] {
  const modules = (payload as { modules?: unknown } | null | undefined)?.modules
  return Array.isArray(modules) ? modules : []
}

export interface FetchRegistryOptions {
  readonly path?: string | undefined
  readonly signal?: AbortSignal | undefined
  /** 测试注入用；默认用全局 `fetch`。 */
  readonly fetchImpl?: typeof fetch | undefined
}

/** 读注册表；非 2xx 或非 JSON 一律抛错（调用方转成 `error` 状态）。 */
export async function fetchRegistry(options: FetchRegistryOptions = {}): Promise<RegistryPayload> {
  const path = options.path ?? REGISTRY_PATH
  const doFetch = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
  if (doFetch === undefined) throw new Error('fetch 不可用')
  const response = await doFetch(path, {
    headers: { accept: 'application/json' },
    cache: 'no-store',
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
  if (!response.ok) throw new Error(`registry HTTP ${String(response.status)}`)
  return (await response.json()) as RegistryPayload
}

/**
 * 页面清单 = 注册表（唯一真源）+ `cockpit.page` 槽（显式兼容扩展）。
 *
 * 合并规则见 `pages.ts` 的 `mergePageSources`：注册表已声明的 key **注册表优先**，
 * 槽里的同 key 页被忽略（同 key 覆盖由入口登记时 warn）；模块被停用后同 key 的槽页
 * 算残留、一并屏蔽（这里 warn 一次，含 key）；只有注册表没声明的 key 作为扩展页显示。
 * `slots.subscribe(PAGE_SLOT)` 一有人登记/撤销就重算；`locale.subscribe` 负责标签 thunk
 * 随语言刷新。所有 effect 都挂在调用方 `ctx` 上，可清理。
 */
export interface CockpitSourcesCtx {
  readonly slots?:
    | {
        // `inject` / `register` 只为结构上接受 `CockpitCtx`（弱类型检测）；这里只用后两个。
        inject?: unknown
        register?: unknown
        entriesOfSlot?: (slot: string) => readonly unknown[]
        subscribe?: (slot: string, listener: () => void) => () => void
      }
    | undefined
  readonly locale?:
    | {
        register?: (namespace: string, dictionaries: { zh: Record<string, string>; en: Record<string, string> }) => unknown
        bind?: (namespace: string) => (key: string) => string
        subscribe?: (listener: () => void) => () => void
      }
    | undefined
  effect: (fn: () => (() => void) | void, label?: string) => unknown
}

/** 从 locale 服务读当前语言标签（有的实现叫 locale、有的叫 current）。 */
function localeTag(locale: CockpitSourcesCtx['locale']): string | undefined {
  const candidate = locale as { locale?: unknown; current?: unknown } | undefined
  for (const value of [candidate?.locale, candidate?.current]) {
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}

/**
 * 建页面标题查找：优先 DSH 的 `locale` 服务（把内核文案表的 `page.<key>.title` 注册进
 * `dsh-harness:pages`，`bind` 出来的译者按当前语言取值）；没有 locale 服务时退回内核
 * `createTranslator`（默认中文）。旧插件页面的 key 也在这张表里（旧包同口径），所以
 * 「模块页 + 旧插件页」两种来源的标签走同一条本地化路径。
 */
function createPageTitleLookup(ctx: CockpitSourcesCtx): PageTitleLookup {
  const locale = ctx.locale
  if (locale !== undefined && typeof locale.register === 'function') {
    const zh: Record<string, string> = {}
    const en: Record<string, string> = {}
    for (const [key, text] of Object.entries(KERNEL_MESSAGES)) {
      if (!key.startsWith('page.') || !key.endsWith('.title')) continue
      zh[key] = text.zh
      en[key] = text.en
    }
    try {
      ctx.effect(
        () => locale.register?.(PAGE_TITLES_NAMESPACE, { zh, en }) as (() => void) | void,
        'harness-shell: page title dictionaries',
      )
    } catch {
      // locale 注册失败：走下面的内核兜底。
    }
    let bound: ((key: string) => string) | null = null
    if (typeof locale.bind === 'function') {
      try {
        bound = locale.bind(PAGE_TITLES_NAMESPACE)
      } catch {
        bound = null
      }
    }
    if (bound !== null) {
      const translate = bound
      return (key) => {
        try {
          const value = translate(key)
          return typeof value === 'string' && value !== '' && value !== key && !value.startsWith(`${PAGE_TITLES_NAMESPACE}.`)
            ? value
            : null
        } catch {
          return null
        }
      }
    }
  }
  const translator = createTranslator({ catalog: KERNEL_MESSAGES, locale: localeTag(locale) })
  return (key) => (translator.has(key) ? translator.t(key) : null)
}

/** 注册表那一半的状态入口：读表成功 / 失败时由 `install.ts` 的 fetch effect 调用。 */
export interface CockpitSources {
  setRegistry(input: {
    rootActive: boolean
    /** 活跃模块的页面（注册表页，胜出方）。 */
    pages: readonly CockpitPage[]
    /** 注册表里已声明的全部页面 key（含停用模块，用来屏蔽槽里的残留页）。 */
    declaredKeys?: readonly string[] | undefined
  }): void
  setError(detail: string): void
}

/** 建页面状态：返回 `setRegistry` / `setError`，并在槽 / 语言变化时重算合并列表。 */
export function createCockpitSources(ctx: CockpitSourcesCtx, store: CockpitStore): CockpitSources {
  let status: CockpitStatus = 'loading'
  let registryPages: readonly CockpitPage[] = []
  let declaredKeys: readonly string[] = []
  let rootActive = true
  let detail = ''
  /** 已 warn 过的停用模块残留页 key：同一页在 locale / 槽事件里反复触发时只打一次。 */
  const warnedResidue = new Set<string>()

  const lookupPageTitle = createPageTitleLookup(ctx)

  function readSlotPages(): readonly CockpitPage[] {
    try {
      return pagesFromSlotEntries((ctx.slots?.entriesOfSlot?.(PAGE_SLOT) ?? []) as readonly SlotEntryLike[])
    } catch {
      return []
    }
  }

  function publish(): void {
    if (status === 'loading') {
      store.set({ pages: [], status: 'loading', detail: '' })
      return
    }
    if (status === 'error') {
      store.set({ pages: [], status: 'error', detail })
      return
    }
    // 根行是浏览器侧总开关：它不活跃时一页都不显示（兼容扩展页同样不显示）。
    // 注册表页按当前 locale 本地化（`page.<key>.title`，没有词条的保留 label）；
    // 槽里的扩展页标签由登记方给（入口的 thunk 也走同一个 locale 命名空间）。
    const slotPages = readSlotPages()
    const merged = mergePageSources({
      registryPages: localizePageLabels(registryPages, lookupPageTitle),
      slotPages,
      declaredKeys,
    })
    for (const conflict of merged.conflicts) {
      if (conflict.kind !== 'inactive-module' || warnedResidue.has(conflict.key)) continue
      warnedResidue.add(conflict.key)
      console.warn(
        `[dsh-harness] 驾驶舱忽略 cockpit.page 槽里的残留页：${conflict.key}（所属模块已停用，按注册表隐藏）`,
      )
    }
    const pages = rootActive ? merged.pages : []
    store.set({ pages, status: 'ready', detail: rootActive ? '' : 'root-row-inactive' })
  }

  // 槽上有人登记 / 撤销页面（入口登记模块页面、旧插件登记自己的页面）→ 重算标签栏。
  // 注意：必须以方法形式调用（`this` 绑定到 slots 服务），不能先取出函数再调用——
  // DSH 的 slots 服务在 `subscribe` 里读 `this._core`（SH4 隔离实测踩过）。
  ctx.effect(() => {
    if (typeof ctx.slots?.subscribe !== 'function') return undefined
    const off = ctx.slots.subscribe(PAGE_SLOT, publish)
    publish()
    return off
  }, 'harness-shell: cockpit page slot')

  // 标签文案是 thunk（`label: () => t('nav')`）：切语言时重算（旧驾驶舱同样订阅）。
  ctx.effect(() => {
    if (typeof ctx.locale?.subscribe !== 'function') return undefined
    return ctx.locale.subscribe(publish)
  }, 'harness-shell: cockpit locale labels')

  return {
    setRegistry(input) {
      status = 'ready'
      registryPages = input.pages
      declaredKeys = input.declaredKeys ?? input.pages.map((page) => page.key)
      rootActive = input.rootActive
      detail = ''
      publish()
    },
    setError(next) {
      status = 'error'
      detail = next
      publish()
    },
  }
}
