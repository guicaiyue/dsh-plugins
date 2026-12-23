/**
 * Environment fallback layering, matching the DSH local credential provider:
 * inherited process environment (`env`) ranks above project `.env`
 * (`project-env`), which ranks above the harness home `.env` (`user-env`).
 * Empty values count as unset.
 */

const SOURCE_LABEL: Record<string, string> = {
  process: 'env',
  'project-env': 'project-env',
  'user-env': 'user-env',
}

/**
 * Resolve one reference from a DSH launch-environment snapshot.
 * @param {{ getFrom?: (name: string, sources: string[]) => { value: string, source: string } | undefined } | undefined} env
 * @param {string} ref
 * @returns {{ value: string, source: string } | undefined}
 */
export function resolveEnvFallback(env: any, ref: any) {
  if (env === undefined || env === null || typeof env.getFrom !== 'function') return undefined
  const processEntry = env.getFrom(ref, ['process'])
  if (processEntry !== undefined && typeof processEntry.value === 'string' && processEntry.value.length > 0) {
    return { value: processEntry.value, source: SOURCE_LABEL.process }
  }
  const fileEntry = env.getFrom(ref, ['project-env', 'user-env'])
  if (fileEntry !== undefined && typeof fileEntry.value === 'string' && fileEntry.value.length > 0) {
    return { value: fileEntry.value, source: SOURCE_LABEL[fileEntry.source] ?? 'project-env' }
  }
  return undefined
}
