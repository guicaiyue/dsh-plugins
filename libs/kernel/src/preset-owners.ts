const CORDIS_ROOT = Symbol.for('cordis.root')
export interface PresetOwnerSummaryRow {
  readonly title: string
  readonly lines: readonly string[]
}

/** 内部/模块组合在 Preset 管理台只读展示用的配置摘要（由模块从自身真实定义生成）。 */
export interface PresetOwnerSummary {
  readonly sourceModule: string
  readonly invocation: string
  readonly visibility?: string
  readonly rows: readonly PresetOwnerSummaryRow[]
}

export interface PresetOwnerInfo {
  readonly owner: string
  /** 模块内部组合：不占全局 Preset 列表，仅由所属模块按需挂载。 */
  readonly internal: boolean
  readonly name?: string
  readonly summary?: PresetOwnerSummary
}

const ownersByHost = new WeakMap<object, Map<string, PresetOwnerInfo>>()

function hostKey(ctx: object): object {
  return Reflect.get(ctx, CORDIS_ROOT) ?? ctx
}

/** Record ownership after the host accepts a preset registration (or internal composition). */
export function recordPresetOwner(
  ctx: object,
  id: string,
  owner: string,
  options?: { internal?: boolean; name?: string; summary?: PresetOwnerSummary },
): () => void {
  const host = hostKey(ctx)
  let owners = ownersByHost.get(host)
  if (!owners) ownersByHost.set(host, owners = new Map())
  const registration: PresetOwnerInfo = {
    owner,
    internal: options?.internal === true,
    ...(options?.name !== undefined ? { name: options.name } : {}),
    ...(options?.summary !== undefined ? { summary: options.summary } : {}),
  }
  owners.set(id, registration)
  return () => {
    if (owners.get(id) === registration) owners.delete(id)
  }
}

export function registeredPresetOwner(ctx: object, id: string): string | undefined {
  return ownersByHost.get(hostKey(ctx))?.get(id)?.owner
}

export function registeredPresetOwnerInfo(ctx: object, id: string): PresetOwnerInfo | undefined {
  return ownersByHost.get(hostKey(ctx))?.get(id)
}

/** 列出当前宿主全部登记过所有权的组合（含 `internal: true` 的内部组合），供 Preset 管理台展示。 */
export function listPresetOwners(ctx: object): Array<{ readonly id: string } & PresetOwnerInfo> {
  return [...(ownersByHost.get(hostKey(ctx))?.entries() ?? [])]
    .map(([id, info]) => ({ id, ...info }))
}
