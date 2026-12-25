/**
 * 驾驶舱维护接口（旧包 index.js 的 maintenance 段）。
 *
 * 这些命令**从不注册为模型工具或 skill**：只有已鉴权的驾驶舱页面能经
 * `/dsh-horon/_dsh/maintenance/*` 触达。参数一律 spawn 数组传给本地 `frontend/cli.py`，不经过 shell。
 */
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { httpError } from './http.ts'
import { log, type Settings } from './config.ts'
import { ensureLocalRuntime, localStatus, runLocalCli } from './local.ts'
import type { LocalSettings } from './local.ts'
import { markOutboundFailure, noteOutboundSuppressed } from './outbound.ts'
import type { OutboundServiceId } from './types.ts'

export const MAINTENANCE_COMMANDS = new Set([
  'audit',
  'compile',
  'suggest_name',
  'read_hook',
  'list_concepts',
  'read_concept',
  'list_tags',
  'create_tag',
  'delete_tag',
  'place',
  'cut',
  'set',
  'update',
  'delete',
])
const MAINTENANCE_WRITE_COMMANDS = new Set([
  'create_tag',
  'delete_tag',
  'place',
  'cut',
  'set',
  'update',
  'delete',
])
const MAINTENANCE_SET_PROPS = new Set([
  'role',
  'lifespan',
  'active',
  'on_fire',
  'sensor_hook',
  'tool_guard',
])
// Mirrors the CLI's `delete <concept> [kind] [value]` choices. Kinds in
// MAINTENANCE_DELETE_VALUE_KINDS require a value; the rest take none.
const MAINTENANCE_DELETE_KINDS = new Set([
  'name',
  'activation-rule',
  'activation_rule',
  'tag',
  'when_to_read',
  'sensor_hook',
  'sensor-hook',
  'tool_guard',
  'tool-guard',
  'inhibition',
])
const MAINTENANCE_DELETE_VALUE_KINDS = new Set(['name', 'tag', 'inhibition'])
const MAINTENANCE_ADAPTERS = new Set([
  'claude-code',
  'codex',
  'antigravity',
  'opencode',
  'dsh',
  'pi',
  'qoder',
  'zcode',
])
export const MAINTENANCE_MANUALS = new Set(['horon-cli', 'horon-circuit', 'horon-plugin'])
const MAINTENANCE_TIMEOUT_MS = 120_000
const MAINTENANCE_WRITE_TIMEOUT_MS = 60_000
const MAINTENANCE_MAX_ARGS = 64
const MAINTENANCE_MAX_ARG_CHARS = 8192

export interface MaintenanceResult {
  readonly ok: boolean
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
  readonly timedOut?: true
  /** 因模型服务关闭而没执行：页面显示「已关闭，未发送」而不是「命令失败」。 */
  readonly skipped?: true
  /** 给页面/接口的明确提示（「Namer 已关闭（默认）：未发送…」）。 */
  readonly notice?: string
}

/**
 * 哪些维护命令会调用模型服务（锁定上游 99ae275e 的入口，F1a 审计表）：
 *   - `suggest_name` → `backend/name_suggest.py` → `complete_text`（Namer）；
 *   - `audit --concept` → `content_scope_audit.py`：Jev 逐行判定 + 对每个非 unchanged 节点
 *     `suggest_names`（Namer）。
 * 整库 `audit`（无参数 / 只给 Tag）走 `audit_clusters_report` / `refresh_audit_coverage`，不调模型。
 */
export function requiredModelServices(command: string, args: readonly string[]): OutboundServiceId[] {
  if (command === 'suggest_name') return ['namer']
  if (command === 'audit' && args[0] === '--concept') return ['namer', 'jev']
  return []
}

const SERVICE_NAMES: Readonly<Record<OutboundServiceId, { name: string; label: string; modeKey: string }>> = {
  embedding: { name: 'Embedding', label: '嵌入', modeKey: 'embeddingMode' },
  namer: { name: 'Namer', label: '起名', modeKey: 'namerMode' },
  jev: { name: 'Jev', label: '语义判定', modeKey: 'jevMode' },
}

/** 模型服务关闭时维护页看到的提示（不外发、不 spawn）。 */
export function modelServiceNotice(services: readonly OutboundServiceId[], command: string, args: readonly string[] = []): string {
  const closed = services
    .map((id) => `${SERVICE_NAMES[id].name}（${SERVICE_NAMES[id].label}）已关闭（默认）`)
    .join('、')
  const modes = services.map((id) => SERVICE_NAMES[id].modeKey).join(' / ')
  const why =
    command === 'audit' && args[0] === '--concept'
      ? 'audit --concept 需要 Namer（名字检查）与 Jev（逐行语义判定），整库 audit 不调用模型、仍然可用。'
      : 'suggest_name 需要 Namer。'
  return (
    `${closed}：未发送。${why}` +
    `要开启请在记忆设置里显式启用（${modes} 选 remote；本地服务可把 baseUrl 指到 http://127.0.0.1:<port>，key 可空）。`
  )
}

function failureReason(result: { out?: string; err?: string }): string {
  const raw = (result.err || result.out || 'model call failed').trim()
  const first = raw.split('\n').filter((line) => line.trim() !== '')
  const last = first[first.length - 1] ?? raw.split('\n')[0] ?? raw
  return last.length > 160 ? `${last.slice(0, 159)}…` : last
}

export function maintenanceArgs(raw: unknown): string[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw httpError(400, 'args must be an array of strings')
  if (raw.length > MAINTENANCE_MAX_ARGS)
    throw httpError(400, `args supports at most ${MAINTENANCE_MAX_ARGS} entries`)
  const args: string[] = []
  for (const value of raw) {
    if (typeof value !== 'string') throw httpError(400, 'args must be an array of strings')
    if (value.length > MAINTENANCE_MAX_ARG_CHARS)
      throw httpError(400, `each arg must be at most ${MAINTENANCE_MAX_ARG_CHARS} characters`)
    args.push(value)
  }
  return args
}

function invalidMaintenance(message: string): never {
  throw httpError(400, message)
}

function maintenanceName(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '')
    invalidMaintenance(`${label} must not be empty`)
  const text = value as string
  if (text.startsWith('-')) invalidMaintenance(`${label} must not start with "-"`)
  return text
}

// Each whitelisted command has an explicit argument shape. The CLI is spawned with an argument
// array (never a shell), and this keeps options such as `--tag` / `--from` from smuggling a
// different flag or an unsupported property into a maintenance write.
export function validateMaintenanceCommand(command: string, args: string[]): void {
  const exact = (count: number): void => {
    if (args.length !== count)
      invalidMaintenance(`${command} expects ${count} argument${count === 1 ? '' : 's'}`)
  }
  if (command === 'list_tags') {
    exact(0)
    return
  }
  if (command === 'create_tag' || command === 'delete_tag') {
    exact(1)
    maintenanceName(args[0], 'tag name')
    return
  }
  if (command === 'read_concept') {
    if (args.length === 0) invalidMaintenance('read_concept needs at least one concept')
    for (const value of args) maintenanceName(value, 'concept')
    return
  }
  if (command === 'suggest_name') {
    exact(1)
    maintenanceName(args[0], 'concept')
    return
  }
  if (command === 'read_hook') {
    if (args.length === 0) invalidMaintenance('read_hook needs at least one concept')
    for (const value of args) maintenanceName(value, 'concept')
    return
  }
  if (command === 'list_concepts') {
    if (args.length === 0) return
    if (args.length !== 2 || args[0] !== '--tag')
      invalidMaintenance('list_concepts accepts either no arguments or --tag <expression>')
    maintenanceName(args[1], 'tag expression')
    return
  }
  if (command === 'audit') {
    if (args.length === 0) return
    if (args[0] === '--concept') {
      if (args.length < 2) invalidMaintenance('audit --concept needs at least one concept')
      for (const value of args.slice(1)) maintenanceName(value, 'concept')
      return
    }
    if (args.length === 1) {
      maintenanceName(args[0], 'tag')
      return
    }
    invalidMaintenance('audit accepts no arguments, a tag, or --concept <concept...>')
  }
  if (command === 'compile') {
    if (args.length < 2 || args[0] !== '--target')
      invalidMaintenance('compile expects --target <target> [--assume <sensor...>]')
    maintenanceName(args[1], 'target')
    if (args.length === 2) return
    if (args.length < 4 || args[2] !== '--assume')
      invalidMaintenance('compile expects --target <target> [--assume <sensor...>]')
    for (const value of args.slice(3)) maintenanceName(value, 'sensor')
    return
  }
  if (command === 'place') {
    if (args.length !== 5 || args[1] !== '--in' || args[3] !== '--at')
      invalidMaintenance('place expects <suggested> --in <owner> --at <rank>')
    maintenanceName(args[0], 'suggested concept')
    maintenanceName(args[2], 'list owner')
    if (!/^\d+$/.test(args[4] as string) || Number(args[4]) < 1 || Number(args[4]) > 1_000_000)
      invalidMaintenance('rank must be a positive integer')
    return
  }
  if (command === 'cut') {
    const fromIndex = args.indexOf('--from')
    const hasBoth = args[args.length - 1] === '--both'
    if (fromIndex < 1) invalidMaintenance('cut expects <suggested...> --from <owner> [--both]')
    if (hasBoth) {
      if (fromIndex !== args.length - 3)
        invalidMaintenance('cut expects <suggested...> --from <owner> [--both]')
    } else if (fromIndex !== args.length - 2) {
      invalidMaintenance('cut expects <suggested...> --from <owner> [--both]')
    }
    for (const value of args.slice(0, fromIndex)) maintenanceName(value, 'suggested concept')
    maintenanceName(args[fromIndex + 1], 'list owner')
    return
  }
  if (command === 'set') {
    if (args.length < 3) invalidMaintenance('set expects <concept> <property> <value> [options]')
    maintenanceName(args[0], 'concept')
    const prop = args[1] as string
    if (!MAINTENANCE_SET_PROPS.has(prop))
      invalidMaintenance(`unsupported maintenance property: ${prop}`)
    maintenanceName(args[2], 'value')
    if (prop === 'role' && !['plain', 'sensor', 'logic', 'guard'].includes(args[2] as string))
      invalidMaintenance('role must be plain, sensor, logic or guard')
    if (prop === 'lifespan' && !['turn', 'session', 'permanent'].includes(args[2] as string))
      invalidMaintenance('lifespan must be turn, session or permanent')
    if (prop === 'active' && !['0', '1', 'true', 'false'].includes(args[2] as string))
      invalidMaintenance('active must be 0 or 1')
    let index = 3
    while (index < args.length) {
      const flag = args[index]
      const value = args[index + 1]
      if (typeof flag !== 'string' || !flag.startsWith('--'))
        invalidMaintenance(`unexpected argument: ${flag}`)
      if (value === undefined || value.startsWith('-'))
        invalidMaintenance(`${flag} needs a value`)
      if (flag === '--lifespan') {
        if (prop !== 'role') invalidMaintenance('--lifespan is only valid with role')
        if (!['turn', 'session', 'permanent'].includes(value))
          invalidMaintenance('lifespan must be turn, session or permanent')
      } else if (flag === '--activation-rule') {
        if (prop !== 'role') invalidMaintenance('--activation-rule is only valid with role')
        if (value.trim() === '') invalidMaintenance('--activation-rule must not be empty')
      } else if (flag === '--match-pattern' || flag === '--jev') {
        if (prop !== 'sensor_hook') invalidMaintenance(`${flag} is only valid with sensor_hook`)
        if (value.trim() === '') invalidMaintenance(`${flag} must not be empty`)
      } else if (flag === '--tool') {
        if (prop !== 'sensor_hook') invalidMaintenance('--tool is only valid with sensor_hook')
      } else if (flag === '--jev-threshold') {
        if (prop !== 'sensor_hook')
          invalidMaintenance('--jev-threshold is only valid with sensor_hook')
        const threshold = Number(value)
        if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1)
          invalidMaintenance('--jev-threshold must be a number between 0 and 1')
      } else if (flag === '--args-pattern') {
        if (prop !== 'tool_guard')
          invalidMaintenance('--args-pattern is only valid with tool_guard')
      } else if (flag === '--adapter') {
        if (prop !== 'sensor_hook' && prop !== 'tool_guard')
          invalidMaintenance('--adapter is only valid with sensor_hook or tool_guard')
        if (!MAINTENANCE_ADAPTERS.has(value)) invalidMaintenance(`unsupported adapter: ${value}`)
      } else {
        invalidMaintenance(`unsupported set option: ${flag}`)
      }
      index += 2
    }
    return
  }
  if (command === 'update') {
    if (args.length < 2) {
      invalidMaintenance(
        'update expects <concept> content --append <text> or <concept> content --old <old> --new <new>',
      )
    }
    maintenanceName(args[0], 'concept')
    if (args[1] !== 'content')
      invalidMaintenance('update only supports the content field (update <concept> content ...)')
    if (args[2] === '--append') {
      if (args.length !== 4)
        invalidMaintenance('update expects <concept> content --append <text>')
      maintenanceName(args[3], 'append text')
      return
    }
    if (args[2] === '--old' || args[2] === '--new') {
      const oldFirst = args[2] === '--old'
      const other = oldFirst ? '--new' : '--old'
      if (args.length !== 6 || args[4] !== other) {
        invalidMaintenance(
          'update expects <concept> content --old <old> --new <new> (or the reverse flag order)',
        )
      }
      maintenanceName(args[oldFirst ? 3 : 5], 'old text')
      maintenanceName(args[oldFirst ? 5 : 3], 'new text')
      return
    }
    if (
      args[2] === '--old-file' ||
      args[2] === '--new-file' ||
      args[2] === '--append-file' ||
      args[2] === '--old_file' ||
      args[2] === '--new_file' ||
      args[2] === '--append_file'
    ) {
      invalidMaintenance('update does not accept file options; pass text directly')
    }
    invalidMaintenance(
      'update expects <concept> content --append <text> or <concept> content --old <old> --new <new>',
    )
  }
  if (command === 'delete') {
    if (args.length < 1 || args.length > 3)
      invalidMaintenance('delete expects <concept> or <concept> <kind> [value]')
    maintenanceName(args[0], 'concept')
    if (args.length === 1) return
    const kind = args[1] as string
    if (!MAINTENANCE_DELETE_KINDS.has(kind))
      invalidMaintenance(`unsupported delete kind: ${kind}`)
    if (MAINTENANCE_DELETE_VALUE_KINDS.has(kind)) {
      if (args.length !== 3) invalidMaintenance(`delete <concept> ${kind} needs a value`)
      maintenanceName(args[2], 'value')
      return
    }
    if (args.length !== 2) invalidMaintenance(`delete <concept> ${kind} takes no value`)
    return
  }
  invalidMaintenance(`unsupported maintenance command: ${command}`)
}

export function maintenanceManualFile(local: LocalSettings, name: string): string | undefined {
  const roots: string[] = []
  for (const root of [local.srcDir, local.sourceDir]) {
    if (typeof root !== 'string' || root === '' || roots.includes(root)) continue
    roots.push(root)
  }
  for (const root of roots) {
    const base = path.resolve(root, '.agents', 'skills')
    const file = path.resolve(base, name, 'SKILL.md')
    if (!file.startsWith(base + path.sep)) continue
    if (existsSync(file)) return file
  }
  return undefined
}

export async function runMaintenance(s: Settings, body: any): Promise<MaintenanceResult> {
  const command = body?.command
  if (typeof command !== 'string' || !MAINTENANCE_COMMANDS.has(command))
    throw httpError(
      400,
      `unsupported maintenance command: ${typeof command === 'string' ? command : String(command)}`,
    )
  const args = maintenanceArgs(body?.args)
  validateMaintenanceCommand(command, args)
  // 对应服务关闭时：不 spawn、不外发，直接返回明确可读提示（off 的默认是零外发）。
  const required = requiredModelServices(command, args)
  const closed = required.filter((id) => s.outbound[id].mode === 'off')
  if (closed.length > 0) {
    for (const id of closed) noteOutboundSuppressed(id, 1)
    return {
      ok: true,
      code: 0,
      stdout: '',
      stderr: '',
      skipped: true,
      notice: modelServiceNotice(closed, command, args),
    }
  }
  const state = await ensureLocalRuntime(s.local, s.models, log)
  if (!state.ready) {
    const error = httpError(503, state.notReady ?? 'Horon runtime is not ready') as any
    error.local = localStatus(s.local)
    throw error
  }
  const result = await runLocalCli(s.local, s.models, [command, ...args], {
    timeoutMs: MAINTENANCE_WRITE_COMMANDS.has(command)
      ? MAINTENANCE_WRITE_TIMEOUT_MS
      : MAINTENANCE_TIMEOUT_MS,
  })
  // remote 模式真失败：degraded + lastError（`/status.outbound.*`），输出仍带原始 stdout/stderr。
  if (result.code !== 0 && required.length > 0) {
    for (const id of required) {
      if (s.outbound[id].mode === 'remote') markOutboundFailure(id, failureReason({ out: result.out, err: result.err }))
    }
  }
  return {
    ok: result.code === 0 && result.timedOut !== true,
    code: result.code,
    stdout: result.out ?? '',
    stderr: result.err ?? '',
    ...(result.timedOut === true ? { timedOut: true as const } : {}),
  }
}

/** `GET /dsh-horon/_dsh/maintenance/manual?name=…` 的白名单校验后读文件。 */
export async function readMaintenanceManual(local: LocalSettings, name: string): Promise<{ name: string; path: string; content: string }> {
  if (!MAINTENANCE_MANUALS.has(name))
    throw httpError(400, `unsupported manual: ${name || '(missing)'}`)
  const file = maintenanceManualFile(local, name)
  if (file === undefined)
    throw httpError(
      404,
      `manual not found: .agents/skills/${name}/SKILL.md (Horon runtime source is not prepared yet)`,
    )
  const content = await fs.readFile(file, 'utf8')
  return { name, path: file, content }
}
