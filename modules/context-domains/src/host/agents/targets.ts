import type { AgentProfile, StoredVersion } from './store.ts'

export function currentPresets(profile: AgentProfile): Map<string, StoredVersion> {
  const result = new Map<string, StoredVersion>()
  for (const { current } of profile.entries) if (current) result.set(current.presetId, current)
  return result
}

/** A literal stable ID ending in -vN takes precedence over legacy aliases. */
export function resolveWorkspaceId(id: string, known: (id: string) => boolean): string {
  const legacy = /^(hc-[a-z0-9-]+)-v[1-9][0-9]*$/.exec(id)
  return legacy && !known(id) && known(legacy[1]!) ? legacy[1]! : id
}
