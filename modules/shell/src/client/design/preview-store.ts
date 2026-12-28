/**
 * 设计库 `/preview` 的按需加载队列 + 缓存（纯逻辑，页面与单测共用）。
 *
 * 画廊一屏可能同时出现十几张卡片，不能每张卡片各自 `fetch`：
 *   - 缓存键是 `id@revision`：同一条目同一版本只请求一次；编辑（revision 变化）或删除后
 *     调用 `invalidate(id)` 清掉该 id 的全部条目（含排队中的请求），旧结果到达时丢弃；
 *   - 并发闸 `PREVIEW_CONCURRENCY`：同时最多 4 个 `/preview`，其余排队；详情弹窗的请求
 *     可带 `priority` 插到队首；
 *   - `request` 对已存在条目（loading / ok / error）不再自动重试，避免滚动时反复打失败请求；
 *     `retry` 才是显式重来；
 *   - 失败不写缓存为成功：条目为 `error` 时页面显示错误态与重试，不生成 iframe。
 *
 * 这是普通对象而不是 React hook：`getSnapshot()` 返回递增版本号，视图用
 * `useSyncExternalStore(store.subscribe, store.getSnapshot)` 订阅后自行读 `getEntry`。
 */
import type { DesignPreview, LibraryClient, LibraryError } from './api.ts'
import { PREVIEW_CONCURRENCY } from './constants.ts'

export type PreviewStatus = 'loading' | 'ok' | 'error'

export interface PreviewEntry {
  readonly status: PreviewStatus
  readonly preview: DesignPreview | null
  readonly error: LibraryError | null
}

export interface PreviewRequestOptions {
  /** 插到队首（详情弹窗优先于画廊缩略图）。 */
  readonly priority?: boolean
}

export interface PreviewStore {
  getEntry(id: string, revision: number): PreviewEntry | undefined
  /** 没有条目才入队；已有条目（任意状态）直接返回。 */
  request(id: string, revision: number, options?: PreviewRequestOptions): void
  /** 清掉旧条目后重新入队（显式重试）。 */
  retry(id: string, revision: number, options?: PreviewRequestOptions): void
  /** 需要结果时用：已 ok 立即返回；否则入队并在 settle 后返回条目。 */
  ensure(id: string, revision: number, options?: PreviewRequestOptions): Promise<PreviewEntry>
  /** 编辑 / 删除后让该 id 的缓存与排队请求失效。 */
  invalidate(id: string): void
  subscribe(listener: () => void): () => void
  getSnapshot(): number
}

export function previewKey(id: string, revision: number): string {
  return `${id}@${String(revision)}`
}

const CANCELLED: LibraryError = Object.freeze({
  code: 'network',
  status: 0,
  message: '预览请求已取消',
  retryable: true,
})

interface QueueItem {
  readonly key: string
  readonly id: string
  readonly priority: boolean
}

interface Pending {
  readonly promise: Promise<PreviewEntry>
  readonly resolve: (entry: PreviewEntry) => void
}

export function createPreviewStore(
  client: Pick<LibraryClient, 'preview'>,
  options: { readonly concurrency?: number } = {},
): PreviewStore {
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? PREVIEW_CONCURRENCY))
  const entries = new Map<string, PreviewEntry>()
  const pending = new Map<string, Pending>()
  const queue: QueueItem[] = []
  /** 每个 id 的代次：invalidate 后旧请求的结果直接丢弃。 */
  const generations = new Map<string, number>()
  const listeners = new Set<() => void>()
  let active = 0
  let version = 0

  const generationOf = (id: string): number => generations.get(id) ?? 0

  const notify = (): void => {
    version += 1
    for (const listener of [...listeners]) listener()
  }

  const settle = (key: string, entry: PreviewEntry): void => {
    entries.set(key, entry)
    const waiter = pending.get(key)
    pending.delete(key)
    notify()
    waiter?.resolve(entry)
  }

  const drain = (): void => {
    while (active < concurrency && queue.length > 0) {
      const item = queue.shift() as QueueItem
      const generation = generationOf(item.id)
      active += 1
      entries.set(item.key, { status: 'loading', preview: null, error: null })
      notify()
      void Promise.resolve()
        .then(() => client.preview(item.id))
        .catch(
          (): { ok: false; error: LibraryError } => ({
            ok: false,
            error: { code: 'network', status: 0, message: '网络请求失败', retryable: true },
          }),
        )
        .then((res) => {
          active -= 1
          if (generationOf(item.id) !== generation) {
            // 已失效（编辑 / 删除 / 离开）：结果丢弃，等待者按取消返回。
            const waiter = pending.get(item.key)
            pending.delete(item.key)
            waiter?.resolve({ status: 'error', preview: null, error: CANCELLED })
            drain()
            return
          }
          if (res.ok) {
            settle(item.key, { status: 'ok', preview: res.value, error: null })
          } else {
            settle(item.key, { status: 'error', preview: null, error: res.error })
          }
          drain()
        })
    }
  }

  const enqueue = (id: string, revision: number, priority: boolean): Promise<PreviewEntry> => {
    const key = previewKey(id, revision)
    const existing = entries.get(key)
    if (existing !== undefined && existing.status !== 'error') {
      return Promise.resolve(existing)
    }
    const waiting = pending.get(key)
    if (waiting !== undefined) return waiting.promise
    let resolve: (entry: PreviewEntry) => void = () => {}
    const promise = new Promise<PreviewEntry>((res) => {
      resolve = res
    })
    pending.set(key, { promise, resolve })
    const item: QueueItem = { key, id, priority }
    if (priority) queue.unshift(item)
    else queue.push(item)
    drain()
    return promise
  }

  return {
    getEntry(id, revision) {
      return entries.get(previewKey(id, revision))
    },
    request(id, revision, requestOptions) {
      const key = previewKey(id, revision)
      if (entries.has(key) || pending.has(key)) return
      void enqueue(id, revision, requestOptions?.priority === true)
    },
    retry(id, revision, requestOptions) {
      const key = previewKey(id, revision)
      const existing = entries.get(key)
      if (existing?.status === 'loading') return
      entries.delete(key)
      void enqueue(id, revision, requestOptions?.priority === true)
    },
    ensure(id, revision, requestOptions) {
      const key = previewKey(id, revision)
      const existing = entries.get(key)
      if (existing !== undefined && existing.status === 'ok') return Promise.resolve(existing)
      if (existing?.status === 'loading') {
        const waiting = pending.get(key)
        if (waiting !== undefined) return waiting.promise
      }
      // 缺条目或上次失败：重新入队（失败不缓存成成功，但显式 ensure 需要新结果）。
      if (existing?.status === 'error') entries.delete(key)
      return enqueue(id, revision, requestOptions?.priority === true)
    },
    invalidate(id) {
      generations.set(id, generationOf(id) + 1)
      const prefix = `${id}@`
      let changed = false
      for (const key of [...entries.keys()]) {
        if (!key.startsWith(prefix)) continue
        entries.delete(key)
        changed = true
      }
      for (let index = queue.length - 1; index >= 0; index -= 1) {
        const item = queue[index]
        if (item === undefined || !item.key.startsWith(prefix)) continue
        queue.splice(index, 1)
        const waiter = pending.get(item.key)
        pending.delete(item.key)
        waiter?.resolve({ status: 'error', preview: null, error: CANCELLED })
      }
      for (const key of [...pending.keys()]) {
        if (!key.startsWith(prefix)) continue
        // 在途请求：等 drain 的回调按代次丢弃并 resolve；这里不提前删 pending。
        changed = true
      }
      if (changed) notify()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot() {
      return version
    },
  }
}
