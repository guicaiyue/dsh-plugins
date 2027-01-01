import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { registeredPresetOwner } from '@dsh-harness/kernel/host'
import { readContextSources } from './context-sources.ts'
import type { AgentCatalog, AgentDefinition, AgentDiagnostic, AgentModel, AgentModelOption, AgentSkillOption, AgentPresetComponent, AgentPresetSummary } from '../../shared/agents/types.ts'
import { PERSONA_VARIABLES, PLUGIN_ENTRY_ID } from '../../shared/agents/validation.ts'
import { readSkills, type CatalogSkill } from '../catalog.ts'
import { hostPackageVersion, hostRequire } from '../host-packages.ts'
import { listPluginInfos, matchPlugin, type PluginInfo } from '../plugins.ts'
import { readToolInventory } from './tool-inventory.ts'
import { readPresetCompositions } from './preset-composition.ts'
import type { StoreDocument } from '../store.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import type { AgentDirectory } from './access.ts'
import { extraNativeTools, NATIVE_PACKAGE, type CompileOptions } from './compiler.ts'
import { childSpawnBackend, nativeController, nativeLlm, nativePresets, stillModel, type NativeInventory, type NativePresets, type NativeSelection } from './native.ts'
import { AgentError } from './errors.ts'
import { presetPluginOptions } from './plugin-sources.ts'
import { workspaceDirectory, type WorkspaceRegistryLike } from './workspace-dir.ts'

const DEFAULT_PRESETS = new Set(['standard', 'chat', 'minimal', 'plan', 'full', 'ptc', 'cordis'])
const PLUGIN_SPECIFIER = /^(?:@[a-z\d_-][a-z\d._-]*\/)?[a-z\d_-][a-z\d._-]*(?:\/[a-z\d_-][a-z\d._-]*)*$/i
const FIBER_STATUS: readonly AgentPresetComponent['status'][] = ['pending', 'loading', 'ready', 'failed', 'unavailable', 'unloading']
const REVIEWED_NATIVE_ALLOW = new Set(['0.3.0-rc.4', '0.4.0-rc.1', '0.4.0-rc.2'])
const REVIEWED_SCOPED_RESTRICT = new Set(['0.3.0-rc.1'])
/** 已审核的宿主版本；Preset 工具策略与内置子 Preset 的可用性都按这一份定义判定。 */
export const REVIEWED_HOSTS: ReadonlySet<string> = new Set([...REVIEWED_SCOPED_RESTRICT, ...REVIEWED_NATIVE_ALLOW])
/** 告警里列出的已审核宿主，从同一份集合拼出，不再写死版本号。 */
const REVIEWED_HOSTS_TEXT = [...REVIEWED_HOSTS].join('、')
const COMPACTION_MODULES = ['compaction-basic', 'command-compact', 'compaction-tool-result-pruner']
const COMPACTION_SERVICES = ['llm', 'tokenMeter', 'sessions', 'sessionProjections', 'commands']
const REVIEWED_MODULES = [
  'persona', 'tool-registry-native', 'agent-instructions', 'time-context', 'tool-fs', 'tool-fs-search',
  'tool-bash', 'tool-pwsh', 'tool-skill', 'skill-filesystem', 'tool-subagent',
  ...COMPACTION_MODULES,
  ...extraNativeTools.map((tool) => tool.source),
]

export const agentDigest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** 内置 Preset 能否作子会话；未审核的宿主返回 undefined，由调用方按未核验处理。 */
export function builtinChildAvailability(hostVersion: string, id: string): 'available' | 'blocked' | undefined {
  if (!REVIEWED_HOSTS.has(hostVersion)) return undefined
  // 0.3.0-rc.4 起内置 chat 只开放网页工具，不能作子会话；0.3.0-rc.1 的旧结论保持不变。
  if (id === 'chat') return REVIEWED_NATIVE_ALLOW.has(hostVersion) ? 'blocked' : 'available'
  return ['standard', 'minimal', 'ptc'].includes(id) ? 'available' : undefined
}

export function hostProfile(ctx: HostCtx): string {
  const profile = serviceOf<{ name?: string }>(ctx, 'profileContext')
  return typeof profile?.name === 'string' && profile.name !== '' ? profile.name : 'default'
}

export function nativeBuild(ctx: HostCtx) {
  const require = hostRequire(ctx)
  const resolved = (name: string): string | undefined => {
    try { return require.resolve(name) } catch { return undefined }
  }
  const hostVersion = hostPackageVersion(ctx, '@deepseek-ai/dsh', require) ?? 'unknown'
  const nativeVersion = hostPackageVersion(ctx, NATIVE_PACKAGE + 'tool-registry-native', require)
  const policy: NonNullable<AgentCatalog['capabilities']['toolPolicy']> =
    hostVersion === nativeVersion && REVIEWED_NATIVE_ALLOW.has(hostVersion) ? 'native-allow'
      : hostVersion === nativeVersion && REVIEWED_SCOPED_RESTRICT.has(hostVersion) &&
        typeof ctx.on === 'function' && typeof serviceOf<{ restrict?: unknown }>(ctx, 'tools')?.restrict === 'function' &&
        serviceOf(ctx, 'systemPrompt') !== undefined ? 'scoped-restrict' : 'unavailable'
  const supported = policy !== 'unavailable'
  const modules = new Set(REVIEWED_MODULES.filter((module) => resolved(NATIVE_PACKAGE + module) !== undefined))
  const agentPresetPackage = resolved('@deepseek-ai/dsh-agent-preset/package.json')
  const packaged = agentPresetPackage && join(dirname(agentPresetPackage), 'skills')
  const options: CompileOptions = {
    platformTool: process.platform === 'win32' ? 'pwsh' : 'bash',
    ...(packaged && existsSync(packaged) ? { packagedSkillDir: packaged } : {}),
    compaction: supported && COMPACTION_MODULES.every((module) => modules.has(module)) &&
      COMPACTION_SERVICES.every((service) => Boolean(serviceOf(ctx, service))),
  }
  return { hostVersion, policy, supported, modules, options }
}

export function clearSelection(selection: Extract<AgentModel, { mode: 'fixed' }>): NativeSelection {
  return { provider: selection.provider, model: selection.model, ...(selection.effort ? { reasoningEffort: selection.effort } : {}) }
}

export async function validateRoute(ctx: HostCtx, target: Extract<AgentModel, { mode: 'fixed' }>) {
  const llm = nativeLlm(ctx)
  if (!llm?.resolveCallConfig || !llm.listModels) throw new AgentError(503, 'host-unavailable', '宿主模型服务暂不可用。')
  try {
    const model = (await llm.listModels(target.provider)).find((row) => row.id === target.model)
    if (!model) throw new Error('model is unavailable')
    const selection = clearSelection(target)
    await llm.resolveCallConfig(selection)
    return selection
  } catch {
    throw new AgentError(422, 'unsupported-model', '所选模型或推理等级已不可用。')
  }
}

async function modelOptions(ctx: HostCtx, specific?: Extract<AgentModel, { mode: 'fixed' }>): Promise<AgentModelOption[]> {
  const llm = nativeLlm(ctx)
  if (!llm?.listProviders || !llm.listModels || !llm.resolveCallConfig) return []
  const providers = llm.listProviders().slice(0, 64).filter(({ id }) => !specific || id === specific.provider)
  const listed = await Promise.all(providers.map(async ({ id }) => {
    try {
      const models = await llm.listModels!(id)
      return models.slice(0, 512).filter((model) => !specific || model.id === specific.model).map((model) => ({
        provider: id, model: model.id, efforts: (model.reasoning?.efforts ?? []).map((effort) => effort.id).sort(),
        primary: true, child: false,
      }))
    } catch { return [] }
  }))
  const result = listed.flat().sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model))
  const resolve = llm.resolveModelInfo?.bind(llm)
  if (!resolve) return result
  for (let index = 0; index < result.length; index += 16) {
    await Promise.all(result.slice(index, index + 16).map(async (row) => {
      try {
        const details = await resolve(row.provider, row.model)
        row.efforts = (details.reasoning?.efforts ?? []).map((effort) => effort.id).sort()
      } catch {
        row.primary = false
      }
    }))
  }
  return result
}

export function projectSkillRows(
  items: CatalogSkill[], hidden: ReadonlySet<string>,
  plugins: PluginInfo[] = [], overrides: Readonly<Record<string, string>> = {},
): AgentSkillOption[] {
  return items.filter((item) => item.name !== '').map((item) => {
    const plugin = item.level === 'plugin' ? matchPlugin(item.provider, plugins, overrides) : undefined
    return {
      name: item.name, description: item.description.slice(0, 500),
      source: plugin?.moduleName ?? (item.origin || item.provider || item.level),
      level: item.level, modelInvocable: item.modelInvocable,
      userInvocable: item.userInvocable, hidden: item.level === 'preset' && hidden.has(item.name),
      ...(item.provider ? { provider: item.provider } : {}),
      ...(plugin?.entryId ? { entryId: plugin.entryId } : {}),
      ...(plugin?.moduleName ? { moduleName: plugin.moduleName } : {}),
      ...(item.scopes ? { observedIn: item.scopes } : {}),
    }
  })
}

export async function catalogCwd(ctx: HostCtx, directory?: AgentDirectory): Promise<string | undefined> {
  if (!directory) return undefined
  if ('cwd' in directory) return directory.cwd
  const found = await workspaceDirectory(serviceOf<WorkspaceRegistryLike>(ctx, 'workspaceRegistry'), directory.workspaceId)
  return found.state === 'ready' ? found.path : undefined
}

async function acquireStandardScope(service: NativePresets | undefined) {
  try { return await service?.acquireScope?.('standard') } catch { return undefined }
}

async function skillDirectory(ctx: HostCtx, cwd: string | undefined, scope?: object) {
  try {
    const result = await readSkills(ctx, { ...(scope ? { scope } : {}), ...(cwd ? { cwd } : {}) })
    return { ...result, items: result.items.map((row) => ({ ...row, scopes: [scope ? 'standard' : 'profile'] })) }
  } catch {
    return { available: false, complete: false, items: [] }
  }
}

async function presetDirectory(service: NativePresets | undefined): Promise<{
  items: NativeInventory[] | undefined
  hasInventory: boolean
}> {
  try {
    if (typeof service?.compositionInventory === 'function') {
      return { items: await service.compositionInventory(), hasInventory: true }
    }
  } catch { /* fall back to registration metadata */ }
  try {
    return { items: await service?.list?.(), hasInventory: false }
  } catch {
    return { items: undefined, hasInventory: false }
  }
}

function presetComponents(item: NativeInventory): AgentPresetComponent[] | undefined {
  if (!item.rows || (item.broken && item.rows.length === 0)) return undefined
  const components = item.rows.flatMap((row): AgentPresetComponent[] => {
    if (typeof row.moduleName !== 'string' || row.moduleName.length > 256 || !PLUGIN_SPECIFIER.test(row.moduleName)) return []
    const status = row.enabled === false ? 'disabled' : row.enabled === 'conditional' ? 'conditional'
      : row.fiberState === undefined && row.enabled === true ? 'declared'
      : FIBER_STATUS[row.fiberState ?? -1] ?? 'unavailable'
    return [{
      name: row.moduleName,
      ...(typeof row.entryId === 'string' && row.entryId.length <= 160 && PLUGIN_ENTRY_ID.test(row.entryId)
        ? { entryId: row.entryId } : {}),
      status,
    }]
  })
  return components.length > 0 || item.rows.length === 0 ? components : undefined
}

export async function readAgentCatalog(
  ctx: HostCtx,
  state: StoreDocument,
  owned: ReadonlySet<string>,
  directory?: AgentDirectory,
  includeDirectory = true,
  route?: Extract<AgentModel, { mode: 'fixed' }>,
  includePluginSources = includeDirectory,
  definitions?: ReadonlyMap<string, AgentDefinition>,
): Promise<{ view: AgentCatalog; build: ReturnType<typeof nativeBuild> }> {
  const build = nativeBuild(ctx)
  const service = nativePresets(ctx)
  const hasRegistry = typeof service?.register === 'function' && typeof service.resolve === 'function'
  const registration = hasRegistry && build.supported
  const generationObservability = typeof service?.composedPreset === 'function'
  const nativeSkill = serviceOf<{ snapshot?: unknown; get?: unknown; register?: unknown }>(ctx, 'skills')
  const diagnostics: AgentDiagnostic[] = []
  const warn = (path: string, code: string, message: string) => {
    diagnostics.push({ severity: 'warning', path, code, message })
  }
  if (!hasRegistry) warn('host', 'host-unavailable', '当前宿主没有 DSH Preset 注册服务。')
  else if (!build.supported) warn('host', 'native-tool-allow-unavailable', `当前宿主尚未验证原生工具限制。请使用已验证的 DSH 宿主（${REVIEWED_HOSTS_TEXT}）。`)
  if (build.policy === 'scoped-restrict') warn('tools', 'scope-restriction', '此宿主按会话限制继承工具，并在发送前核对已捕获的实际工具。多出同作用域注册工具时会停止该轮次。')
  const capabilities: AgentCatalog['capabilities'] = {
    profile: hostProfile(ctx), hostVersion: build.hostVersion, registration,
    launch: registration && generationObservability && typeof nativeController(ctx)?.create === 'function',
    inspection: generationObservability,
    trial: registration && generationObservability && Boolean(serviceOf(ctx, 'subagents')) ? 'copy' : 'unavailable',
    dynamicDelegation: generationObservability && Boolean(childSpawnBackend(ctx)),
    compaction: registration && build.options.compaction,
    directoryInstructions: registration && build.modules.has('agent-instructions') &&
      Boolean(serviceOf(ctx, 'agents') && serviceOf(ctx, 'workingDirectory')),
    timeContext: registration && build.modules.has('time-context') &&
      Boolean(serviceOf(ctx, 'agents') && serviceOf(ctx, 'sessionProjections')),
    skillPick: build.supported && generationObservability && typeof ctx.on === 'function' &&
      typeof nativeSkill?.snapshot === 'function' && typeof nativeSkill.get === 'function' && typeof nativeSkill.register === 'function',
    fixedChildModel: false, toolPolicy: build.policy, variables: PERSONA_VARIABLES.slice(),
  }
  if (!capabilities.skillPick) warn('skills', 'skill-filter-unavailable', '本宿主未验证技能遮罩顺序。')
  const dirs = includeDirectory ? await catalogCwd(ctx, directory) : undefined
  const lease = includeDirectory ? await acquireStandardScope(service) : undefined
  try {
    const [models, scopedSkills, metadata, plugins, profileSkills] = await Promise.all([
      includeDirectory || route ? modelOptions(ctx, route).catch(() => []) : Promise.resolve([]),
      includeDirectory ? skillDirectory(ctx, dirs, lease?.key) : Promise.resolve({ available: false, complete: false, items: [] }),
      includeDirectory ? presetDirectory(service) : undefined,
      includePluginSources ? listPluginInfos(ctx) : undefined,
      includePluginSources && (!includeDirectory || lease) ? skillDirectory(ctx, dirs) : undefined,
    ])
    const skills = profileSkills ?? scopedSkills
    const scopedOnly = profileSkills ? scopedSkills.items.filter((item) =>
      !profileSkills.items.some((profile) => profile.name === item.name)) : []
    const skillRows = projectSkillRows([...skills.items, ...scopedOnly], new Set(state.hiddenPresetSkills), plugins?.infos, state.providerPlugins)
    if (includePluginSources && plugins?.available !== true) warn('plugins', 'plugin-directory-unavailable', '当前宿主插件行目录不可读。')
    if (includeDirectory && (!scopedSkills.complete || !skills.complete)) warn('skills', 'incomplete-skill-directory', '当前技能目录不完整，保留已有选择。')
    if (includeDirectory && service && metadata?.items === undefined) warn('host', 'presets-unavailable', 'DSH Preset 清单暂不可读。')
    if (metadata?.items && !metadata.hasInventory) warn('host', 'preset-composition-unavailable', '宿主只返回了 DSH Preset 登记信息。')
    const presets: AgentPresetSummary[] = (metadata?.items ?? []).map((item): AgentPresetSummary => {
      const components = presetComponents(item)
      const owner = registeredPresetOwner(ctx, item.id)
      const source = owned.has(item.id) ? 'harness' : DEFAULT_PRESETS.has(item.id) ? 'builtin' : owner ? 'plugin' : 'external'
      return {
        id: item.id, name: item.name?.slice(0, 100) ?? item.id,
        description: item.description?.slice(0, 500) ?? '',
        source, status: item.broken ? 'broken' : 'ready',
        category: source === 'harness' ? 'custom' : source === 'plugin' ? 'plugin' : 'system',
        ...(source === 'plugin' && owner ? { owner } : {}),
        importable: source === 'harness' || (!item.broken && components?.some((row) => row.status === 'ready' && row.name.startsWith(NATIVE_PACKAGE)) === true),
        ...(typeof item.isDefault === 'boolean' ? { isDefault: item.isDefault } : {}),
        ...(components ? { components } : {}),
      }
    })
    const defaultModel = stillModel(serviceOf<{ currentSelection?(): NativeSelection }>(ctx, 'agentDefaultModel')?.currentSelection?.())
    const toolDirectory = await readToolInventory(ctx, build, {
      presets, full: includeDirectory, standardScope: lease?.key ?? null,
      ...(plugins ? { pluginInfos: plugins.infos } : {}),
    })
    if (includeDirectory && !toolDirectory.toolInventory.complete) {
      warn('tools', 'incomplete-tool-directory', '部分宿主工具作用域暂不可读。')
    }
    if (includeDirectory && definitions) await readPresetCompositions(ctx, presets, {
      ...(dirs ? { cwd: dirs } : {}),
      ...(lease ? { standardScope: lease.key, standardSkills: scopedSkills } : {}),
      hidden: new Set(state.hiddenPresetSkills),
      definitions,
      toolPolicy: build.policy,
      plugins: plugins?.infos ?? [],
      overrides: state.providerPlugins ?? {},
    })
    const contextSources = includeDirectory
      ? await readContextSources(ctx, lease?.key, toolDirectory.toolInventory.mcpServers) : undefined
    return {
      build, view: {
        ...(contextSources ? { contextSources } : {}),
        capabilities, models, defaultModel, presets, diagnostics, ...toolDirectory,
        skills: skillRows,
        ...(includePluginSources ? { plugins: presetPluginOptions(plugins?.infos ?? [], skillRows, toolDirectory.tools, capabilities.skillPick) } : {}),
        skillsComplete: skills.complete && skills.available && (!includeDirectory || scopedSkills.complete),
        skillPresets: (state.skillPresets ?? []).map((preset) => {
          const keep = [...(preset.keep ?? [])].sort()
          return { id: preset.id, name: preset.name, keep, digest: agentDigest(keep) }
        }),
      },
    }
  } finally {
    await lease?.[Symbol.asyncDispose]().catch(() => undefined)
  }
}
