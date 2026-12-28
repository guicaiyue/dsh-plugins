import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { AgentDiagnostic } from '../../shared/agents/types.ts'
import { isRecord } from '../../shared/agents/validation.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import { AgentError, badAgentRequest } from './errors.ts'
import { assertRevision, readEntry, storedVersion, type AgentStore } from './store.ts'

const PROFILE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const NEW_PROFILE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/
const WEB_BUNDLE = '@deepseek-ai/dsh-web-app'
const RESERVED = new Set(['node_modules', 'default', 'web', 'headless', 'tui', 'acp'])

interface DshProfileContext {
  name?: string
  home?: string
  installAnchor?: string
}

function profileName(name: unknown): name is string {
  return typeof name === 'string' && PROFILE_NAME.test(name) && name !== 'node_modules'
}

async function isWebProfile(root: string, name: string): Promise<boolean> {
  const file = join(root, name, 'package.json')
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.size > 256 * 1024) return false
    const manifest: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (!isRecord(manifest) || !isRecord(manifest.dsh) || !isRecord(manifest.dsh.profile)) return false
    const { bundles } = manifest.dsh.profile
    return Array.isArray(bundles) && bundles.includes(WEB_BUNDLE)
  } catch {
    return false
  }
}

export function createAgentProfileTransfers(ctx: HostCtx, store: AgentStore, profile: string) {
  const profileContext = () => serviceOf<DshProfileContext>(ctx, 'profileContext')
  function profilesRoot(): string | undefined {
    const current = profileContext()
    return current?.name === profile && typeof current.home === 'string' && isAbsolute(current.home)
      ? join(current.home, 'profiles') : undefined
  }

  async function createProfile(input: unknown) {
    if (typeof input !== 'string' || !NEW_PROFILE_NAME.test(input) || RESERVED.has(input)) {
      throw badAgentRequest('Profile 名称须使用小写字母、数字、连字符或下划线，并且不能是 DSH 保留名称。')
    }
    const name = input
    const root = profilesRoot()
    const anchor = profileContext()?.installAnchor
    const unavailable = () => new AgentError(503, 'profile-create-unavailable', '当前 DSH 未能提供 Profile 初始化服务。')
    if (root === undefined || typeof anchor !== 'string' || !isAbsolute(anchor)) throw unavailable()
    let initProfile: (dir: string, bundles: readonly string[]) => void
    let templates: Record<string, { bundles: readonly string[] }>
    try {
      const require = createRequire(anchor)
      const [boot, official] = await Promise.all([
        import(pathToFileURL(require.resolve('@deepseek-ai/dsh-app-boot')).href),
        import(pathToFileURL(require.resolve('@deepseek-ai/dsh-official-bundles')).href),
      ])
      initProfile = boot.initProfile
      templates = official.PROFILE_TEMPLATES
    } catch {
      throw unavailable()
    }
    if (typeof initProfile !== 'function' || !Array.isArray(templates?.web?.bundles) ||
      !templates.web.bundles.includes(WEB_BUNDLE)) throw unavailable()
    if (Object.keys(templates).some((key) => key.toLowerCase() === name)) throw badAgentRequest('请选择非 DSH 保留名称。')
    const exists = () => new AgentError(409, 'profile-exists', '已有同名 DSH Profile，原配置保留。')
    const names = await readdir(root).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw unavailable()
    })
    if (names.some((key) => key.toLowerCase() === name)) throw exists()
    const dir = join(root, name)
    try {
      mkdirSync(root, { recursive: true, mode: 0o700 })
      mkdirSync(dir, { mode: 0o700 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw exists()
      throw unavailable()
    }
    try {
      initProfile(dir, templates.web.bundles)
      const sessions = join(dir, 'sessions')
      writeFileSync(join(dir, 'cordis.patch.yml'),
        `- id: session-persistence-jsonl\n  config:\n    root: ${JSON.stringify(sessions)}\n`, { mode: 0o600 })
    } catch {
      try { rmSync(dir, { force: true, recursive: true }) } catch { /* report initialization failure */ }
      throw unavailable()
    }
    return { name, status: 'configured' as const }
  }

  async function profileDirectories(root: string) {
    return (await readdir(root, { withFileTypes: true }).catch(() => []))
      .filter((item) => item.isDirectory() && profileName(item.name) && item.name !== profile)
      .map((item) => item.name)
  }

  async function profiles() {
    const root = profilesRoot()
    const targets: Array<{ name: string; status: 'configured' }> = []
    if (root !== undefined) {
      for (const name of await profileDirectories(root)) {
        if (await isWebProfile(root, name)) targets.push({ name, status: 'configured' })
      }
    }
    return {
      currentProfile: profile, targets: targets.sort((a, b) => a.name.localeCompare(b.name)),
      destinations: root === undefined ? [] : await store.destinations(profile),
    }
  }

  async function copyToProfile(id: string, expectedRevision: number, targetProfile: unknown, version?: number) {
    if (!profileName(targetProfile) || targetProfile === profile) {
      throw badAgentRequest('请选择另一个已配置的 DSH Web Profile。')
    }
    const root = profilesRoot()
    if (root === undefined || !(await profileDirectories(root)).includes(targetProfile) || !await isWebProfile(root, targetProfile)) {
      throw new AgentError(404, 'profile-not-found', '没有找到此 DSH Web Profile。')
    }
    const suffix = createHash('sha256').update(JSON.stringify([profile, targetProfile, id])).digest('hex').slice(0, 12)
    const copiedId = `${id.slice(0, 35).replace(/-$/, '')}-${suffix}`
    return store.copyBetweenProfiles(profile, targetProfile, (source, target, idInUse) => {
      const entry = readEntry(source, id)
      assertRevision(source, entry, expectedRevision)
      if (idInUse(copiedId)) throw new AgentError(409, 'profile-preset-exists', '目标草稿已经存在。请在目标 Profile 中继续编辑。')
      const original = version === undefined ? entry.draft : storedVersion(entry, version).definition
      const draft = structuredClone(original)
      const diagnostics: AgentDiagnostic[] = []
      if (draft.delegation.mode !== 'off') diagnostics.push({
        severity: 'warning', code: 'profile-delegation-reset', path: 'delegation',
        message: '已重置委派名单。请在目标 Profile 中重新选择可用的子 Preset。',
      })
      if (draft.usage.includes('child')) {
        draft.childScope = { mode: 'local', parents: [] }
        diagnostics.push({
          severity: 'warning', code: 'profile-child-scope-reset', path: 'childScope',
          message: '子 Preset 仅对在目标 Profile 中重新绑定的主 Preset 可见。请先绑定再启用。',
        })
      }
      draft.id = copiedId
      draft.delegation = { mode: 'off' }
      target.entries.push({
        id: copiedId, revision: 1, draft, activeVersion: null, nextVersion: 1,
        versions: [], archived: false, source: 'human', updatedAt: new Date().toISOString(),
        copiedFrom: { profile, id },
      })
      return { profile: targetProfile, id: copiedId, revision: 1, status: 'draft' as const, diagnostics }
    })
  }

  return { profiles, createProfile, copyToProfile }
}
