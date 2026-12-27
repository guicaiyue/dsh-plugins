import type { AgentCapabilities, AgentDefinition, AgentPresetComposition, AgentPresetSummary } from '../../shared/agents/types.ts'
import { readSkills } from '../catalog.ts'
import { matchPlugin, type PluginInfo } from '../plugins.ts'
import type { HostCtx } from '../types.ts'
import { nativePresets } from './native.ts'
import { expectedTools } from './compiler.ts'
import { mcpDirectory, readPresetTools } from './tool-inventory.ts'

const SKILL_NAME = /^[a-z\d_-]{1,128}$/i
const SOURCE_NAME = /^(?:@[a-z\d_.-]+\/)?[a-z\d_-][a-z\d_.-]*(?:\/[a-z\d_-][a-z\d_.-]*)*$/i

export async function readPresetCompositions(
  ctx: HostCtx,
  presets: AgentPresetSummary[],
  options: {
    cwd?: string
    standardScope?: object
    standardSkills?: Awaited<ReturnType<typeof readSkills>>
    hidden: ReadonlySet<string>
    definitions: ReadonlyMap<string, AgentDefinition>
    toolPolicy: AgentCapabilities['toolPolicy']
    plugins: PluginInfo[]
    overrides: Readonly<Record<string, string>>
  },
): Promise<void> {
  const service = nativePresets(ctx)
  const mcp = mcpDirectory(ctx)
  const capture = async (preset: AgentPresetSummary, key: object): Promise<AgentPresetComposition> => {
    const definition = options.definitions.get(preset.id)
    const expected = definition ? new Set(expectedTools(definition)) : undefined
    const scoped = readPresetTools(ctx, key, preset.components, options.plugins, mcp, expected)
    const skillTool = scoped.tools.some((row) => row.name === 'skill')
    const directory = (preset.id === 'standard' ? options.standardSkills : undefined) ??
      await readSkills(ctx, { scope: key, ...(options.cwd ? { cwd: options.cwd } : {}) })
        .catch(() => ({ available: false, complete: false, items: [] }))
    const mode = definition?.skills
    const names = new Map<string, AgentPresetComposition['skills'][number]>()
    for (const row of directory.items) {
      if (!SKILL_NAME.test(row.name) || names.has(row.name)) continue
      const plugin = row.level === 'plugin' ? matchPlugin(row.provider, options.plugins, options.overrides) : undefined
      const label = row.provider === 'filesystem' && row.origin ? row.origin : row.provider
      const provider = plugin?.moduleName || (SKILL_NAME.test(label) ? label : '') ||
        (SKILL_NAME.test(row.origin) ? row.origin : '')
      const hidden = !row.modelInvocable || mode?.mode === 'off' ||
        (mode?.mode === 'pick' && !mode.keep.includes(row.name)) ||
        (row.level === 'preset' && options.hidden.has(row.name)) || plugin?.enabled === false
      names.set(row.name, {
        name: row.name, level: row.level,
        source: provider.length <= 256 && SOURCE_NAME.test(provider) ? provider : '',
        state: hidden ? 'hidden' : skillTool ? 'listed' : 'uncertain',
        userInvocable: row.userInvocable,
      })
    }
    return {
      ...scoped,
      toolsComplete: scoped.toolsComplete && !(definition && options.toolPolicy === 'scoped-restrict'),
      skills: [...names.values()].sort((a, b) => a.name.localeCompare(b.name)),
      skillsComplete: directory.available && directory.complete && names.size === directory.items.length,
    }
  }
  for (const preset of presets) {
    if (preset.status !== 'ready') continue
    try {
      if (preset.id === 'standard' && options.standardScope) {
        preset.composition = await capture(preset, options.standardScope)
      } else if (preset.id !== 'standard' && service?.acquireScope) {
        await using lease = await service.acquireScope(preset.id)
        preset.composition = await capture(preset, lease.key)
      }
    } catch { /* this preset has no readable scope */ }
  }
}
