import type { AgentRegistrationState } from '../../shared/agents/types.ts'
import type { HostCtx } from '../types.ts'
import { AGENT_COMPILER_VERSION, baseNativeTools, buildNativePreset, NATIVE_PACKAGE, presetIdOf } from './compiler.ts'
import { nativeBuild } from './catalog.ts'
import { AgentError, unavailableAgentHost } from './errors.ts'
import { nativePresets } from './native.ts'
import type { AgentProfile, StoredVersion } from './store.ts'

interface OwnedPreset {
  version: StoredVersion
  state: AgentRegistrationState
  release?: () => void | Promise<void>
}

export function createAgentRegistry(ctx: HostCtx) {
  const owned = new Map<string, OwnedPreset>()
  let stopped = false

  function find(presetId: string): StoredVersion | undefined {
    return owned.get(presetId)?.version
  }

  function status(presetId: string): AgentRegistrationState {
    return owned.get(presetId)?.state ?? 'unavailable'
  }

  async function verify(version: StoredVersion): Promise<void> {
    const entry = owned.get(version.presetId)
    if (!entry?.release || stopped) throw unavailableAgentHost('此版本尚未装配。')
    try {
      const service = nativePresets(ctx)
      if (!service?.resolve) throw unavailableAgentHost('DSH Preset 注册服务暂不可用。')
      const result = await service.resolve(version.presetId)
      if (!result || result.id !== version.presetId || result.broken) {
        throw new AgentError(422, 'broken-preset', '宿主未能装配此 Preset 版本。')
      }
      const composition = service.inspectCompositions?.().find((item) => item.id === version.presetId)
      if (composition) {
        const { options } = nativeBuild(ctx)
        const preset = buildNativePreset(version.definition, version.version, { ...options, compaction: version.compaction, ...(version.delegationGuide ? { delegationGuide: version.delegationGuide } : {}) })
        const modules = new Set(composition.modules?.map((row) => row.moduleName))
        const required = preset.plugins.flatMap((row) => row.group && Array.isArray(row.config) ? row.config : [row])
        if ((composition.leakedServices?.length ?? 0) > 0 ||
          required.some((row) => row.name.startsWith(NATIVE_PACKAGE) && !modules.has(row.name))) {
          throw new AgentError(422, 'broken-preset', '宿主装配缺少必要组件或隔离未生效。')
        }
      }
      entry.state = 'ready'
    } catch (error) {
      entry.state = error instanceof AgentError && error.status === 503 ? 'unavailable' : 'broken'
      if (error instanceof AgentError) throw error
      throw new AgentError(422, 'broken-preset', '无法验证此 Preset 版本的宿主装配。')
    }
  }

  async function release(presetId: string): Promise<void> {
    const entry = owned.get(presetId)
    owned.delete(presetId)
    await entry?.release?.()
  }

  async function register(version: StoredVersion): Promise<void> {
    if (stopped) throw unavailableAgentHost('Preset 版本正在卸载。')
    if (owned.has(version.presetId)) return
    const entry: OwnedPreset = { version, state: 'pending' }
    owned.set(version.presetId, entry)
    try {
      const service = nativePresets(ctx)
      if (typeof service?.register !== 'function' || typeof service.resolve !== 'function') {
        throw unavailableAgentHost('DSH Preset 注册服务暂不可用。')
      }
      if (version.compilerVersion !== AGENT_COMPILER_VERSION) {
        throw new AgentError(422, 'unsupported-compiler', '此版本的编译规则当前不可用。')
      }
      const build = nativeBuild(ctx)
      const preset = buildNativePreset(version.definition, version.version, { ...build.options, compaction: version.compaction, ...(version.delegationGuide ? { delegationGuide: version.delegationGuide } : {}) })
      if (version.definition.tools.some((tool) => (tool === 'bash' || tool === 'pwsh') && tool !== build.options.platformTool)) {
        throw new AgentError(422, 'unsupported-platform', '此版本的终端工具不适用于当前宿主平台。')
      }
      const requiresNativeAllow = version.definition.tools.some((name) => !baseNativeTools.some((tool) => tool.name === name))
      if (!build.supported || (requiresNativeAllow && build.policy !== 'native-allow')) {
        throw new AgentError(422, 'native-tool-allow-unavailable', '当前宿主尚未验证全层原生工具允许名单。')
      }
      try {
        const off = await service.register(preset)
        if (stopped || owned.get(version.presetId) !== entry) {
          await off()
          throw unavailableAgentHost('Preset 版本正在卸载。')
        }
        entry.release = off
      } catch (error) {
        if (error instanceof AgentError) throw error
        throw new AgentError(409, 'preset-conflict', '无法注册此 DSH Preset 标识，可能已被宿主其他声明占用。')
      }
    } catch (error) {
      entry.state = error instanceof AgentError && error.status === 503 ? 'unavailable' : 'broken'
      throw error
    }
  }

  async function requireReady(version: StoredVersion): Promise<void> {
    if (stopped || !owned.has(version.presetId)) throw unavailableAgentHost('此版本正在恢复或无法装配。')
    const current = status(version.presetId)
    if (current === 'broken') throw new AgentError(422, 'broken-preset', '宿主未能装配此 Preset 版本。')
    await verify(version)
  }

  async function recover(profile: AgentProfile): Promise<void> {
    const byPresetId = new Map(profile.entries.flatMap((entry) => entry.versions).map((version) => [version.presetId, version]))
    const ordered = [...byPresetId.values()].sort((a, b) => a.dependencies.length - b.dependencies.length)
    for (const version of ordered) {
      if (stopped) return
      try {
        if (version.dependencies.some((ref) => {
          const target = byPresetId.get(presetIdOf(ref.id, ref.version))
          return !target || !owned.get(target.presetId)?.release
        })) {
          owned.set(version.presetId, { version, state: 'broken' })
          continue
        }
        await register(version)
      } catch {
        ctx.logger?.warn?.('[context-domains] Preset 历史版本无法恢复。')
      }
    }
    // Do not wait on the Loader from this module's activation.
    for (const version of ordered) {
      if (stopped) return
      const row = owned.get(version.presetId)
      if (!row?.release) continue
      try {
        if (version.dependencies.some((ref) => status(presetIdOf(ref.id, ref.version)) !== 'ready')) {
          await release(version.presetId)
          owned.set(version.presetId, { version, state: 'broken' })
          continue
        }
        await verify(version)
      } catch {
        try { await release(version.presetId) } catch { /* loader owns final release */ }
        owned.set(version.presetId, { version, state: 'broken' })
      }
    }
  }

  function dispose() {
    stopped = true
    for (const id of [...owned.keys()].reverse()) void release(id).catch(() => undefined)
  }

  return { find, status, register, requireReady, release, recover, dispose }
}

export type AgentRegistry = ReturnType<typeof createAgentRegistry>
