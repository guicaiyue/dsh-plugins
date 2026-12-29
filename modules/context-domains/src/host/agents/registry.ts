import type { AgentRegistrationState } from '../../shared/agents/types.ts'
import type { HostCtx } from '../types.ts'
import { AGENT_COMPILER_VERSION, baseNativeTools, buildNativePreset, NATIVE_PACKAGE, stablePresetIdOf } from './compiler.ts'
import { nativeBuild } from './catalog.ts'
import { AgentError, unavailableAgentHost } from './errors.ts'
import { nativeAgents, nativePresets, type NativeAgent } from './native.ts'
import type { AgentProfile, StoredVersion } from './store.ts'
import { currentPresets } from './targets.ts'

interface OwnedPreset {
  version: StoredVersion
  state: AgentRegistrationState
  release?: () => void | Promise<void>
}

const sameConfiguration = (a: StoredVersion, b: StoredVersion): boolean =>
  a.definition.id === b.definition.id && a.version === b.version && a.digest === b.digest

export function createAgentRegistry(ctx: HostCtx) {
  const owned = new Map<string, OwnedPreset>()
  // Host retains retired generations until their sessions close. Keep their skill/tool
  // policy on those live objects only, never as extra host registrations or on disk.
  const retained = new WeakMap<NativeAgent, StoredVersion>()
  let stopped = false

  function forSession(agent: NativeAgent, hostId: string) {
    const previous = retained.get(agent)
    return previous?.presetId === hostId ? previous : find(hostId)
  }

  function selected(agent: NativeAgent) {
    retained.delete(agent)
  }

  function find(presetId: string): StoredVersion | undefined {
    return owned.get(presetId)?.version
  }

  function status(presetId: string): AgentRegistrationState {
    return owned.get(presetId)?.state ?? 'unavailable'
  }

  function hostIdOf(version: StoredVersion): string | undefined {
    for (const [hostId, entry] of owned) {
      if (entry.version.definition.id === version.definition.id && entry.version.version === version.version) return hostId
    }
    return undefined
  }

  function presetFor(hostId: string, version: StoredVersion) {
    const build = nativeBuild(ctx)
    return buildNativePreset(version.definition, version.version, {
      ...build.options, compaction: version.compaction,
      ...(version.delegationGuide ? { delegationGuide: version.delegationGuide } : {}),
    }, hostId)
  }

  async function verifyAt(hostId: string): Promise<void> {
    const entry = owned.get(hostId)
    if (!entry?.release || stopped) throw unavailableAgentHost('此配置尚未装配。')
    try {
      const service = nativePresets(ctx)
      if (!service?.resolve) throw unavailableAgentHost('DSH Preset 注册服务暂不可用。')
      const result = await service.resolve(hostId)
      if (!result || result.id !== hostId || result.broken) {
        throw new AgentError(422, 'broken-preset', '宿主未能装配此 Preset。')
      }
      // 原地更新后，宿主保留着同 ID 的旧代际（引用它的会话还没结束），inspectCompositions 会列出全部；
      // 取最后插入的那个（当前注册代际）来核对组件与隔离。
      const composition = service.inspectCompositions?.().filter((item) => item.id === hostId).at(-1)
      if (composition) {
        const preset = presetFor(hostId, entry.version)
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
      throw new AgentError(422, 'broken-preset', '无法验证此 Preset 的宿主装配。')
    }
  }

  async function release(hostId: string): Promise<void> {
    const entry = owned.get(hostId)
    if (entry?.release) {
      const presets = nativePresets(ctx)
      for (const agent of nativeAgents(ctx)?.list?.() ?? []) {
        if (agent.ctx && presets?.composedPreset?.(agent.ctx) === hostId && !retained.has(agent)) {
          retained.set(agent, entry.version)
        }
      }
      await entry.release()
    }
    if (owned.get(hostId) === entry) owned.delete(hostId)
  }

  /** 在指定宿主 ID 上装配配置；若已有不同配置占用该 ID，先退役旧注册再装新，失败时尽量装回旧配置。 */
  async function installAt(hostId: string, version: StoredVersion, restorePrevious = true): Promise<void> {
    if (stopped) throw unavailableAgentHost('Preset 正在卸载。')
    const existing = owned.get(hostId)
    if (existing?.release && sameConfiguration(existing.version, version)) return
    if (version.compilerVersion !== AGENT_COMPILER_VERSION) {
      throw new AgentError(422, 'unsupported-compiler', '此配置的编译规则当前不可用。')
    }
    const build = nativeBuild(ctx)
    const preset = presetFor(hostId, version)
    if (version.definition.tools.some((tool) => (tool === 'bash' || tool === 'pwsh') && tool !== build.options.platformTool)) {
      throw new AgentError(422, 'unsupported-platform', '此配置的终端工具不适用于当前宿主平台。')
    }
    const requiresNativeAllow = version.definition.tools.some((name) => !baseNativeTools.some((tool) => tool.name === name))
    if (!build.supported || (requiresNativeAllow && build.policy !== 'native-allow')) {
      throw new AgentError(422, 'native-tool-allow-unavailable', '当前宿主尚未验证全层原生工具允许名单。')
    }

    const previous = existing?.release ? existing : undefined
    if (previous) await release(hostId)
    const entry: OwnedPreset = { version, state: 'pending' }
    owned.set(hostId, entry)
    try {
      const service = nativePresets(ctx)
      if (typeof service?.register !== 'function' || typeof service.resolve !== 'function') {
        throw unavailableAgentHost('DSH Preset 注册服务暂不可用。')
      }
      let off: () => void | Promise<void>
      try {
        off = await service.register(preset)
      } catch {
        throw new AgentError(409, 'preset-conflict', '无法注册此 DSH Preset 标识，可能已被宿主其他声明占用。')
      }
      if (stopped || owned.get(hostId) !== entry) {
        await off()
        throw unavailableAgentHost('Preset 正在卸载。')
      }
      entry.release = off
    } catch (error) {
      try { await entry.release?.() } catch { /* 宿主清理失败不掩盖原错误 */ }
      if (owned.get(hostId) === entry) owned.delete(hostId)
      if (restorePrevious && previous) {
        await installAt(hostId, previous.version, false).catch(() => undefined)
        await verifyAt(hostId).catch(() => undefined)
      }
      throw error
    }
  }

  async function requireReady(version: StoredVersion): Promise<void> {
    const hostId = hostIdOf(version)
    if (stopped || !hostId) throw unavailableAgentHost('此配置正在恢复或已被替换。')
    if (status(hostId) === 'broken') throw new AgentError(422, 'broken-preset', '宿主未能装配此 Preset。')
    await verifyAt(hostId)
  }

  // Never fall back to the uncommitted generation if restoring the original fails.
  function rollbackFor(hostId: string) {
    const before = owned.get(hostId)
    return async () => {
      await release(hostId)
      if (!before) return
      if (!before.release) {
        owned.set(hostId, before)
        return
      }
      await installAt(hostId, before.version, false)
      await verifyAt(hostId)
    }
  }

  /** 原地保存：先在稳定 ID 上替换并验证新配置（失败自动回退旧注册），由调用方提交存储。 */
  async function replace(version: StoredVersion): Promise<void> {
    const hostId = version.presetId
    const previous = owned.get(hostId)?.release ? find(hostId) : undefined
    await installAt(hostId, version)
    try {
      await verifyAt(hostId)
    } catch (error) {
      await release(hostId).catch(() => undefined)
      if (previous) {
        // 保留旧注册的 release，让旧 Preset 在宿主恢复后仍在线（状态如实标 broken）。
        await installAt(hostId, previous, false).catch(() => undefined)
        await verifyAt(hostId).catch(() => undefined)
      }
      throw error
    }
  }

  /** 让宿主注册与存储真源一致：释放多余注册、补齐缺失注册、逐个验证代际。 */
  async function sync(profile: AgentProfile): Promise<void> {
    const hosts = currentPresets(profile)
    for (const hostId of [...owned.keys()]) {
      if (!hosts.has(hostId)) await release(hostId).catch(() => undefined)
    }
    const ordered = [...hosts.entries()].sort((a, b) => a[1].dependencies.length - b[1].dependencies.length)
    for (const [hostId, version] of ordered) {
      if (stopped) return
      try {
        await installAt(hostId, version, false)
      } catch {
        ctx.logger?.warn?.(`[context-domains] Preset ${hostId} 无法恢复。`)
      }
    }
    // Do not wait on the Loader from this module's activation.
    for (const [hostId, version] of ordered) {
      if (stopped) return
      const row = owned.get(hostId)
      if (!row?.release) continue
      try {
        if (version.dependencies.some((ref) => {
          const childHost = stablePresetIdOf(ref.id)
          return !owned.get(childHost)?.release || find(childHost)?.version !== ref.version
        })) {
          await release(hostId)
          owned.set(hostId, { version, state: 'broken' })
          continue
        }
        await verifyAt(hostId)
        if (version.dependencies.some((ref) => {
          const childHost = stablePresetIdOf(ref.id)
          return !childHost || status(childHost) !== 'ready'
        })) throw new AgentError(422, 'missing-dependency', '子 Preset 未就绪。')
      } catch {
        try { await release(hostId) } catch { /* loader owns final release */ }
        owned.set(hostId, { version, state: 'broken' })
      }
    }
  }

  function dispose() {
    stopped = true
    for (const id of [...owned.keys()].reverse()) void release(id).catch(() => undefined)
  }

  return { find, forSession, selected, status, requireReady, rollbackFor, release, replace, recover: sync, dispose }
}

export type AgentRegistry = ReturnType<typeof createAgentRegistry>
