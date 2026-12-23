/**
 * 与宿主半边的往返（旧包 `loadFromHost` / `saveToHost`）。
 *
 * 宿主文件是权威：`GET` 成功就覆盖本地的首屏镜像；`POST` 只发自己改的那一半
 * （省略的一半表示「别动它」），并用宿主回存的整份文档刷新本地状态。失败时保留
 * 镜像并在设置页上标 `load` / `save`，改动只活在这个标签页。
 */
import { STATE_PATH } from './constants.ts'

export interface HostBridgeDeps {
  /** 显式 fetch（测试用）；缺省用 `globalThis.fetch`（每次调用时现取）。 */
  readonly fetchImpl?: typeof fetch | undefined
  /** 宿主回了一份文档（成功）：把两个半区都采纳。 */
  onDocument(document: unknown): void
  /** 请求失败：`load` 或 `save`。 */
  onFailure(kind: 'load' | 'save'): void
}

export interface HostBridge {
  load(): Promise<void>
  /** 落盘补丁：`hidden` 与 `collection` 只会带一个。 */
  save(patch: { hidden?: readonly string[]; collection?: { enabled: boolean; selectedId: string | null } }): Promise<void>
}

export function createHostBridge(deps: HostBridgeDeps): HostBridge {
  function fetcher(): typeof fetch | null {
    const impl = deps.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined)
    return typeof impl === 'function' ? impl : null
  }

  return {
    async load() {
      try {
        const fetchImpl = fetcher()
        if (fetchImpl === null) throw new Error('fetch unavailable')
        const response = await fetchImpl(STATE_PATH, {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { accept: 'application/json' },
        })
        if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
        deps.onDocument(await response.json())
      } catch {
        deps.onFailure('load')
      }
    },
    async save(patch) {
      try {
        const fetchImpl = fetcher()
        if (fetchImpl === null) throw new Error('fetch unavailable')
        const response = await fetchImpl(STATE_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify(patch),
        })
        if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
        deps.onDocument(await response.json())
      } catch {
        deps.onFailure('save')
      }
    },
  }
}
