const CORDIS_ROOT = Symbol.for('cordis.root')
const ownersByHost = new WeakMap<object, Map<string, { owner: string }>>()

function hostKey(ctx: object): object {
  return Reflect.get(ctx, CORDIS_ROOT) ?? ctx
}

/** Record ownership after the host accepts a preset registration. */
export function recordPresetOwner(ctx: object, id: string, owner: string): () => void {
  const host = hostKey(ctx)
  let owners = ownersByHost.get(host)
  if (!owners) ownersByHost.set(host, owners = new Map())
  const registration = { owner }
  owners.set(id, registration)
  return () => {
    if (owners.get(id) === registration) owners.delete(id)
  }
}

export function registeredPresetOwner(ctx: object, id: string): string | undefined {
  return ownersByHost.get(hostKey(ctx))?.get(id)?.owner
}
