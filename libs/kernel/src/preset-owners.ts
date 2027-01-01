const CORDIS_ROOT = Symbol.for('cordis.root')
export interface PresetOwnerInfo {
  readonly owner: string
  /** 模块内部组合：不占全局 Preset 列表，仅由所属模块按需挂载。 */
  readonly internal: boolean
  readonly name?: string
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
  options?: { internal?: boolean; name?: string },
): () => void {
  const host = hostKey(ctx)
  let owners = ownersByHost.get(host)
  if (!owners) ownersByHost.set(host, owners = new Map())
  const registration: PresetOwnerInfo = {
    owner,
    internal: options?.internal === true,
    ...(options?.name !== undefined ? { name: options.name } : {}),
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
