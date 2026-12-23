/**
 * 首屏镜像：两个 `localStorage` 键的名字与格式是冻结的对外标识
 * （`dsh-leftpanel:hidden` = 排序后的 id JSON 数组；`dsh-leftpanel:collection` =
 * `{enabled, selectedId}` JSON 对象）。
 *
 * 镜像只是首屏镜像：宿主文件才是权威（`host-bridge.ts` 读回来会覆盖它）。私有模式
 * 或配额满时写失败不抛 —— 权威状态还在宿主文件里。
 */
import { COLLECTION_MIRROR_KEY, MIRROR_KEY } from './constants.ts'
import { normalizeCollection, normalizeIds } from './state.ts'
import type { CollectionSetting } from './types.ts'

/** 只列这里用到的 `Storage` 面（测试用 Map 桩也能过）。 */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** 读隐藏集镜像；坏 JSON / 非数组 → `[]`。 */
export function readHiddenMirror(storage: StorageLike | null | undefined): string[] {
  try {
    return normalizeIds(JSON.parse(storage?.getItem(MIRROR_KEY) ?? '[]'))
  } catch {
    return []
  }
}

/** 写隐藏集镜像（排序去重后的数组）。 */
export function writeHiddenMirror(storage: StorageLike | null | undefined, ids: readonly string[]): void {
  try {
    storage?.setItem(MIRROR_KEY, JSON.stringify(normalizeIds(ids)))
  } catch {
    // 私有模式或配额满：宿主文件仍然握着真相。
  }
}

/** 读集合设置镜像；坏 JSON / 缺键 → 默认（开）。 */
export function readCollectionMirror(storage: StorageLike | null | undefined): CollectionSetting {
  try {
    return normalizeCollection(JSON.parse(storage?.getItem(COLLECTION_MIRROR_KEY) ?? 'null'))
  } catch {
    return normalizeCollection(null)
  }
}

/** 写集合设置镜像（`{enabled, selectedId}`）。 */
export function writeCollectionMirror(storage: StorageLike | null | undefined, value: CollectionSetting): void {
  try {
    storage?.setItem(COLLECTION_MIRROR_KEY, JSON.stringify(normalizeCollection(value)))
  } catch {
    // 同上：写失败只影响首屏，不影响权威状态。
  }
}
