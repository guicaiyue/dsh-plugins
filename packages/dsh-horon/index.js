// Horon memory as a DeepSeek Harness plugin — Host half, local-only.
//
// The plugin runs Horon's bundled source with a uv-managed Python and spawns
// `frontend/cli.py` / `run_gateway.py` directly. There is no resident Horon
// service, Docker container, remote URL, or console proxy.
//
// Surfaces:
//   - the `horon` tool, memory-policy prompt section and lifecycle hooks (harness.js);
//   - `/dsh-horon/_dsh/*` endpoints backing the cockpit pages (status, config, prepare, graph,
//     and the cockpit-only maintenance run/manual endpoints);
//   - the Horon skills provider and project knowledge-base skill.

import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyHarness, hooksEnabled } from './harness.js'
import { DEFAULT_PROJECT_DIR, validateProjectDir, renderProjectSkill } from './project.js'
import {
  ensureLocalRuntime,
  localEnv,
  localSettings,
  localStatus,
  runLocalCli,
  runLocalScript,
} from './local.js'
import { MODEL_ENV_KEYS, MODEL_SECRET_KEYS, modelEnv } from './model-env.js'
import { defaultDataDir, proxyOf } from './paths.js'

export const name = 'dsh-horon'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROUTE = '/dsh-horon'
const API_PREFIX = `${ROUTE}/_dsh/`
const MAX_BODY_BYTES = 512 * 1024
const SKILL_RANK = 600
const SKILL_PROVIDER = 'dsh-horon'
const harnessStats = { calls: 0, denied: 0, failed: 0, lastError: null, degraded: false }
const MAINTENANCE_COMMANDS = new Set([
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
const MAINTENANCE_MANUALS = new Set(['horon-cli', 'horon-circuit', 'horon-plugin'])
const MAINTENANCE_TIMEOUT_MS = 120_000
const MAINTENANCE_WRITE_TIMEOUT_MS = 60_000
const MAINTENANCE_MAX_ARGS = 64
const MAINTENANCE_MAX_ARG_CHARS = 8192
const GRAPH_TIMEOUT_MS = 120_000
const GRAPH_SESSION_MAX_CHARS = 128
const GRAPH_STDERR_SNIPPET = 2000
const GRAPH_SESSION_DEFAULT = 'devonly'
// Session ids come from the cockpit query string; accept the same conservative shape as DSH
// session ids (UUIDs, adapter names) and reject separators / control characters.
const GRAPH_SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/

const EDITABLE = new Set([
  'dataDir',
  'proxy',
  'root',
  'python',
  'hooks',
  'skills',
  'project',
  'projectDir',
  ...MODEL_ENV_KEYS,
])

function log(message) {
  console.log(`[dsh-horon] ${message}`)
}

function httpError(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

function modelSettings(c) {
  const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : '')
  const models = {}
  for (const key of MODEL_ENV_KEYS) {
    const value = text(c?.[key])
    if (value) models[key] = value
  }
  return models
}

function settings(config) {
  const c = config ?? {}
  const local = localSettings(c)
  const models = modelSettings(c)

  let project = c.project !== false
  let projectDir = DEFAULT_PROJECT_DIR
  const hasProjectDir =
    c.projectDir !== undefined &&
    c.projectDir !== null &&
    !(typeof c.projectDir === 'string' && c.projectDir.trim() === '')
  if (hasProjectDir) {
    try {
      projectDir = validateProjectDir(c.projectDir)
    } catch (error) {
      log(`project is off: invalid projectDir ${JSON.stringify(c.projectDir)} (${error?.message ?? error})`)
      project = false
      projectDir = DEFAULT_PROJECT_DIR
    }
  }

  return {
    mode: 'local',
    root: local.root,
    python: local.python,
    dataDir: local.dataDir,
    tagPluginsDir: local.tagPluginsDir,
    localDir: local.localDir,
    local,
    skills: c.skills ?? true,
    project,
    projectDir,
    projectMissLog: path.join(local.localDir, 'project-miss.jsonl'),
    models,
  }
}

async function resolveModelCredentials(credentials) {
  const env = {}
  if (credentials === undefined) return env
  for (const key of MODEL_SECRET_KEYS) {
    try {
      const hit = await credentials.resolve(key)
      if (hit?.value) env[key] = hit.value
    } catch {
      // A missing provider or unreadable entry leaves the variable unset; Horon's own defaults apply.
    }
  }
  return env
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

async function readJson(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BODY_BYTES) throw httpError(413, 'request body too large')
    chunks.push(chunk)
  }
  if (total === 0) return undefined
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw httpError(400, 'request body is not valid JSON')
  }
}

function cleanInput(input) {
  if (input === undefined || input === null) return {}
  if (typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'config must be an object')
  const out = {}
  for (const [key, value] of Object.entries(input)) {
    if (!EDITABLE.has(key)) continue
    if (value === null || value === undefined) {
      out[key] = null
      continue
    }
    if (typeof value !== 'string') throw httpError(400, `${key} must be a string or null`)
    if (value.trim() === '') {
      out[key] = null
      continue
    }
    if (key === 'HORON_EMBEDDING_DIMENSIONS') {
      const dimensions = Number(value)
      if (!Number.isInteger(dimensions) || dimensions <= 0)
        throw httpError(400, 'HORON_EMBEDDING_DIMENSIONS must be a positive integer')
      out[key] = String(dimensions)
      continue
    }
    out[key] = value.trim()
  }
  return out
}

function mergeConfig(current, patch) {
  const next = { ...(current ?? {}) }
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key]
    else next[key] = value
  }
  return next
}

let saves = Promise.resolve()

function requireEditor(ctx) {
  const editor = ctx.get('configEditor')
  if (editor === undefined) {
    throw httpError(
      503,
      'The configuration editor is not available in this dsh; edit the profile patch by hand.',
    )
  }
  const id = ctx.fiber?.entry?.options?.id
  const entries = editor.entries()
  const entry =
    (id === undefined ? undefined : entries.find((row) => row.options.id === id)) ??
    entries.find((row) => row.options.id === name)
  if (entry === undefined) {
    throw httpError(
      503,
      'This plugin is not a configuration entry of the active profile; edit the profile patch by hand.',
    )
  }
  return { editor, entry }
}

async function saveConfig(ctx, input) {
  const patch = cleanInput(input)
  const task = saves.then(async () => {
    if (Object.keys(patch).length > 0) {
      const { editor, entry } = requireEditor(ctx)
      await editor.edit(entry, (raw) => mergeConfig(raw, patch))
    }
  })
  saves = task.catch(() => {})
  await task
  return patch
}

function readableConfig(config) {
  const c = config ?? {}
  return {
    dataDir: c.dataDir,
    proxy: c.proxy,
    project: c.project !== false,
    projectDir: c.projectDir,
    HORON_EMBEDDING_BASE_URL: c.HORON_EMBEDDING_BASE_URL,
    HORON_EMBEDDING_MODEL: c.HORON_EMBEDDING_MODEL,
    HORON_EMBEDDING_DIMENSIONS: c.HORON_EMBEDDING_DIMENSIONS,
    HORON_NAMER_BASE_URL: c.HORON_NAMER_BASE_URL,
    HORON_NAMER_MODEL: c.HORON_NAMER_MODEL,
    HORON_JEV_BASE_URL: c.HORON_JEV_BASE_URL,
    HORON_JEV_MODEL: c.HORON_JEV_MODEL,
  }
}

function describeLocal(l) {
  return {
    dataDir: l.dataDir,
    dbFile: l.dbFile,
    envFile: l.envFile,
    tagPluginsDir: l.tagPluginsDir,
    localDir: l.localDir,
    root: l.root,
    sourceDir: l.sourceDir,
    runtimeDir: l.runtimeDir,
    venvDir: l.venvDir,
    python: l.python,
    commit: l.commit,
  }
}

async function describeConfig(ctx, config) {
  const s = settings(config)
  let editable = false
  try {
    requireEditor(ctx)
    editable = true
  } catch {
    editable = false
  }
  return {
    config: readableConfig(config),
    mode: 'local',
    base: null,
    editable,
    platform: process.platform,
    home: os.homedir(),
    defaultDataDir: defaultDataDir(),
    defaultProxy: proxyOf({}),
    resolved: describeLocal(s.local),
    local: localStatus(s.local),
    localDir: s.localDir,
    models: modelSettings(config),
  }
}

// Cockpit-only maintenance surface. These commands are never registered as model tools or
// skills: only the authenticated cockpit page reaches them through `/dsh-horon/_dsh/maintenance/*`.
function maintenanceArgs(raw) {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw httpError(400, 'args must be an array of strings')
  if (raw.length > MAINTENANCE_MAX_ARGS)
    throw httpError(400, `args supports at most ${MAINTENANCE_MAX_ARGS} entries`)
  const args = []
  for (const value of raw) {
    if (typeof value !== 'string') throw httpError(400, 'args must be an array of strings')
    if (value.length > MAINTENANCE_MAX_ARG_CHARS)
      throw httpError(400, `each arg must be at most ${MAINTENANCE_MAX_ARG_CHARS} characters`)
    args.push(value)
  }
  return args
}

function invalidMaintenance(message) {
  throw httpError(400, message)
}

function maintenanceName(value, label) {
  if (typeof value !== 'string' || value.trim() === '')
    invalidMaintenance(`${label} must not be empty`)
  if (value.startsWith('-')) invalidMaintenance(`${label} must not start with "-"`)
  return value
}

// Each whitelisted command has an explicit argument shape. The CLI is spawned with an argument
// array (never a shell), and this keeps options such as `--tag` / `--from` from smuggling a
// different flag or an unsupported property into a maintenance write.
function validateMaintenanceCommand(command, args) {
  const exact = (count) => {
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
    if (!/^\d+$/.test(args[4]) || Number(args[4]) < 1 || Number(args[4]) > 1_000_000)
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
    const prop = args[1]
    if (!MAINTENANCE_SET_PROPS.has(prop))
      invalidMaintenance(`unsupported maintenance property: ${prop}`)
    maintenanceName(args[2], 'value')
    if (prop === 'role' && !['plain', 'sensor', 'logic', 'guard'].includes(args[2]))
      invalidMaintenance('role must be plain, sensor, logic or guard')
    if (prop === 'lifespan' && !['turn', 'session', 'permanent'].includes(args[2]))
      invalidMaintenance('lifespan must be turn, session or permanent')
    if (prop === 'active' && !['0', '1', 'true', 'false'].includes(args[2]))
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
    const kind = args[1]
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

function maintenanceManualFile(local, name) {
  const roots = []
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

async function runMaintenance(s, body) {
  const command = body?.command
  if (typeof command !== 'string' || !MAINTENANCE_COMMANDS.has(command))
    throw httpError(
      400,
      `unsupported maintenance command: ${typeof command === 'string' ? command : String(command)}`,
    )
  const args = maintenanceArgs(body?.args)
  validateMaintenanceCommand(command, args)
  const state = await ensureLocalRuntime(s.local, s.models, log)
  if (!state.ready) {
    const error = new Error(state.notReady ?? 'Horon runtime is not ready')
    error.status = 503
    error.local = localStatus(s.local)
    throw error
  }
  const result = await runLocalCli(s.local, s.models, [command, ...args], {
    timeoutMs: MAINTENANCE_WRITE_COMMANDS.has(command)
      ? MAINTENANCE_WRITE_TIMEOUT_MS
      : MAINTENANCE_TIMEOUT_MS,
  })
  return {
    ok: result.code === 0 && result.timedOut !== true,
    code: result.code,
    stdout: result.out ?? '',
    stderr: result.err ?? '',
    ...(result.timedOut === true ? { timedOut: true } : {}),
  }
}

function graphSession(raw) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (value === '') return GRAPH_SESSION_DEFAULT
  if (value.length > GRAPH_SESSION_MAX_CHARS)
    throw httpError(400, `session must be at most ${GRAPH_SESSION_MAX_CHARS} characters`)
  if (!GRAPH_SESSION_RE.test(value)) throw httpError(400, 'session contains unsupported characters')
  return value
}

function stderrSnippet(text) {
  const value = typeof text === 'string' ? text.trim() : ''
  if (value.length <= GRAPH_STDERR_SNIPPET) return value
  return `…${value.slice(-GRAPH_STDERR_SNIPPET)}`
}

async function runGraph(s, rawSession) {
  const session = graphSession(rawSession)
  const state = await ensureLocalRuntime(s.local, s.models, log, { wait: true })
  if (!state.ready) {
    const error = new Error(state.notReady ?? 'Horon runtime is not ready')
    error.status = 503
    error.local = localStatus(s.local)
    throw error
  }
  const result = await runLocalScript(
    s.local,
    s.models,
    path.join(HERE, 'graph.py'),
    ['--session', session],
    { timeoutMs: GRAPH_TIMEOUT_MS },
  )
  const stderr = stderrSnippet(result.err)
  if (result.timedOut === true) {
    const error = new Error(`graph.py timed out after ${GRAPH_TIMEOUT_MS} ms`)
    error.status = 500
    error.details = { code: result.code ?? null, timedOut: true, stderr }
    throw error
  }
  if (result.code !== 0) {
    const error = new Error(
      `graph.py exited with code ${result.code ?? 'unknown'}${stderr ? `: ${stderr}` : ''}`,
    )
    error.status = 500
    error.details = { code: result.code ?? null, stderr }
    throw error
  }
  let payload
  try {
    payload = JSON.parse(result.out)
  } catch {
    const error = new Error(
      `graph.py returned invalid JSON${stderr ? `: ${stderr}` : ''}`,
    )
    error.status = 500
    error.details = { code: result.code ?? 0, stderr }
    throw error
  }
  if (
    payload === null ||
    typeof payload !== 'object' ||
    !Array.isArray(payload.nodes) ||
    !Array.isArray(payload.links)
  ) {
    const error = new Error('graph.py returned an unexpected graph shape')
    error.status = 500
    error.details = { code: result.code ?? 0, stderr }
    throw error
  }
  return payload
}

async function handleApi(ctx, config, s, req, res, incoming) {
  const action = incoming.pathname.slice(API_PREFIX.length).replace(/\/+$/, '')
  const method = req.method ?? 'GET'
  try {
    if (action === 'status' && method === 'GET') {
      sendJson(res, 200, {
        mode: 'local',
        base: null,
        serving: false,
        deploying: false,
        provisioning: false,
        local: localStatus(s.local),
        hooks: {
          enabled: hooksEnabled(config),
          calls: harnessStats.calls ?? 0,
          denied: harnessStats.denied ?? 0,
          failed: harnessStats.failed ?? 0,
          degraded: harnessStats.degraded === true,
          lastError: harnessStats.lastError ?? null,
        },
      })
      return
    }
    if (action === 'prepare' && method === 'POST') {
      const body = (await readJson(req)) ?? {}
      const merged = { ...(config ?? {}), ...cleanInput(body.config) }
      const localSettingsNow = settings(merged)
      void ensureLocalRuntime(localSettingsNow.local, localSettingsNow.models, log, { retry: true })
      sendJson(res, 200, localStatus(localSettingsNow.local))
      return
    }
    if (action === 'config' && method === 'GET') {
      sendJson(res, 200, await describeConfig(ctx, config))
      return
    }
    if (action === 'config' && method === 'POST') {
      const body = (await readJson(req)) ?? {}
      const patch = await saveConfig(ctx, body.config)
      sendJson(res, 200, { ok: true, config: patch })
      return
    }
    if (action === 'maintenance/run' && method === 'POST') {
      const body = (await readJson(req)) ?? {}
      sendJson(res, 200, await runMaintenance(s, body))
      return
    }
    if (action === 'maintenance/manual' && method === 'GET') {
      const name = incoming.searchParams.get('name') ?? ''
      if (!MAINTENANCE_MANUALS.has(name))
        throw httpError(400, `unsupported manual: ${name || '(missing)'}`)
      const file = maintenanceManualFile(s.local, name)
      if (file === undefined)
        throw httpError(
          404,
          `manual not found: .agents/skills/${name}/SKILL.md (Horon runtime source is not prepared yet)`,
        )
      const content = await fs.readFile(file, 'utf8')
      sendJson(res, 200, { name, path: file, content })
      return
    }
    if (action === 'graph' && method === 'GET') {
      sendJson(res, 200, await runGraph(s, incoming.searchParams.get('session')))
      return
    }
    sendJson(res, 404, { error: `unknown endpoint: ${method} ${action}` })
  } catch (error) {
    const status = Number(error?.status) || 500
    log(`settings api ${action} failed: ${error?.message ?? error}`)
    sendJson(res, status, {
      error: String(error?.message ?? error),
      ...(error?.local === undefined ? {} : { local: error.local }),
      ...(error?.details === undefined ? {} : error.details),
    })
  }
}

// ---- skills ----------------------------------------------------------------------------------

function parseSkill(raw, file) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (match?.[1] === undefined) throw new Error(`${file} has no YAML frontmatter`)
  const field = (key) => {
    const found = new RegExp(`^${key}:[ \\t]*(.+)$`, 'm').exec(match[1])
    return found ? found[1].trim().replace(/^(['"])(.*)\1$/, '$2') : undefined
  }
  return {
    name: field('name'),
    description: field('description'),
    content: raw.slice(match[0].length).trim(),
  }
}

const MEMORY_SKILL_DESCRIPTION =
  '需要跨会话背景（历史判断、偏好、本机或跨项目事实）或要读写 Horon 记忆节点时阅读。'
const PROJECT_SKILL_DESCRIPTION =
  '定位功能、修改代码、调研、排查报错之前先查项目知识，可以直达相关文件、少翻代码。新增或修改功能后，同步维护知识库。'

// The upstream manual tells the model to run `login` at the start of every session. This plugin no
// longer does it for the model, so rewrite that one bullet instead of forking the whole manual.
const LOGIN_SENTENCE =
  /- \*\*每次新会话（包括上下文压缩之后）\*\*，先运行 `login`，在线离线都要运行。/

function horonSkillFile(sourceDir) {
  const candidates = [
    path.join(sourceDir, '.agents', 'skills', 'horon-cli', 'SKILL.md'),
    path.join(HERE, 'skills', 'horon-cli', 'SKILL.md'),
  ]
  for (const file of candidates) if (existsSync(file)) return file
  return null
}

// Circuit building and graph governance are maintenance work: the normal model never gets the
// commands for them (`set role` / `tool_guard` / `compile` / `create_tag` are not in NORMAL_COMMANDS),
// so the manual's how-to sections would only teach operations it cannot perform. Replace them with
// the part it does need: obey runtime reminders/blocks, and keep writing observations as text.
const MANUAL_CUTS = [
  {
    from: '## 四种角色',
    to: '# 2. 保存、组织和读取知识',
    replacement:
      '## 四种角色\n\n' +
      '你只写 `plain` 节点（知识、实体、项目说明）。`sensor` / `logic` / `guard` 由 Horon 后台维护，你在 `read_concept` 题头里可能看到它们；读到提醒就遵守、被拦就停，不要改它们的属性。',
  },
  {
    from: '## 自省',
    to: '## Tag\n',
    replacement:
      '## 自省\n\n' +
      '现场只追加原始记录；被批评或被纠正的当下不写解释。读记录、改写「当前判断」、合并旧记录不在你的职责里。',
  },
  {
    from: '#### 2. 电路节点与 Tag',
    to: '#### 3. 自检与改名',
    replacement: '',
  },
  {
    from: '## Tag\n',
    to: '## 检索与阅读',
    replacement:
      '## Tag\n\n' +
      '> Tag 由 Horon 后台维护。你只能把节点挂到已有 Tag（`["add", "<节点>", "tag", "<Tag>"]`）。\n',
  },
  {
    from: '# 3. 电路：把靠自觉记不住的事做成膝跳反射',
    to: '## 被守卫拦截时',
    replacement:
      '# 3. 电路与治理（由 Horon 后台维护）\n\n' +
      '> 电路（sensor / logic / guard）与 Tag、插件的创建和配置，都由 Horon 后台维护，不在你的职责里。你只要遵守运行时注入的提醒与拦截；观察照第 2 节写进节点正文。',
  },
  {
    from: '# 4. 图谱维护与插件',
    to: '## 节点超长',
    replacement:
      '',
  },
  {
    from: '## 节点超长',
    to: '## 模型与现实的校正',
    replacement:
      '# 4. 节点超长\n\n' +
      '正文超长会提示（8192 B 预警、12288 B 硬上限）：拆成两个节点或删掉重复内容；拆不动就停下，不要硬写。',
  },
  {
    from: '## 模型与现实的校正',
    to: null,
    replacement: '',
  },
]

function cutManualSection(body, { from, to, replacement }) {
  const start = body.indexOf(from)
  if (start === -1) return body
  const end = to === null ? body.length : body.indexOf(to, start + from.length)
  if (end === -1) return body
  const tail = body.slice(end)
  return `${body.slice(0, start)}${replacement}${replacement && tail ? '\n\n' : ''}${tail}`
}

// Drop one bullet/paragraph: everything from `from` to the blank line after it.
function cutManualParagraph(body, from) {
  const start = body.indexOf(from)
  if (start === -1) return body
  const end = body.indexOf('\n\n', start)
  if (end === -1) return body.slice(0, start)
  return `${body.slice(0, start)}\n${body.slice(end + 2)}`
}

// Commands the normal tool does not expose still have stale mentions in the manual:
// `list_concepts` / `place` / `cut` and the circuit skill link. The normal surface is
// create / update / add / set / delete on plain memory nodes only.
const LIST_CONCEPTS_ROW =
  '| Tag（或全库清单） | `list_concepts [--tag "Tag 表达式"]` | 全库或包含指定 Tag 成员的节点清单（支持 `TagA & TagB`、`TagA \\| TagB`） |'
const LIST_TAGS_ROW = '| Tag | `list_tags` | 已有 Tag 名 |'
const CIRCUIT_ROW_CELL =
  '光写 `plain` 下次动手前不会自己想起来读——打开 [horon-circuit](../horon-circuit/SKILL.md) 搭成膝跳反射（见第 3 节）'
const CIRCUIT_ROW_CELL_REPLACEMENT =
  '光写 `plain` 下次动手前不会自己想起来读——把「下次遇到这个情境先做什么」写进节点正文。'
const GUARD_TAIL =
  '缺前置就先把那一步做完；规则过时或误伤时，读 [horon-circuit](../horon-circuit/SKILL.md) 修正它；需要人类授权时，告诉用户卡在哪里。'
const GUARD_TAIL_REPLACEMENT =
  '缺前置就先把那一步做完；规则过时或误伤时，告诉用户卡在哪里。'
const RECORD_TAIL = '长文本和多行文本用对应的文件参数。'
const DELETE_NOTE =
  '删除：`delete <节点>` 删整个节点；`delete <节点> name|tag <值>` 删别名或 Tag；`delete <节点> when_to_read` 清书腰。'

// The upstream manual lets a project node hold the repository's own knowledge. That knowledge now
// lives in the project section below, so point the node at it instead of leaving both statements.
// Renaming checks (`suggest_name`, `audit --concept`) are maintenance commands too.
const SUGGEST_SENTENCE =
  '- **检查现名时可以用 `suggest_name <节点>`**：候选只供参考，自己挑或改，改完跑 `audit --concept <节点>`。'
const SUGGEST_REPLACEMENT =
  '- **名字检查不在你的职责里**：你只需保证名字符合上面的规则；读到名字与正文不符，当场改名。'

const PROJECT_NODE_SENTENCE =
  '例如，一个项目节点可以汇集项目目的、相关知识、执行路线和成果入口；一个状态节点可以表达某项工作是否达到判定标准。'
const PROJECT_NODE_REPLACEMENT =
  '例如，一个项目节点可以汇集项目目的、执行路线和成果入口，以及指向项目知识库（`horon-project` skill）的指针；项目自身的架构、环境、模块与踩坑放项目知识库，不放这里。一个状态节点可以表达某项工作是否达到判定标准。'

const BOOT_LIST_SENTENCE = '修改启动清单用 `add/delete <节点> tag boot`。'

const ENTRY_HEADING = '## 调用入口'
const ENTRY_NOTE =
  '## 调用入口\n\n> 本插件里，下文所有 `python frontend/cli.py <命令>` 都改用 `horon` 工具执行：args 就是命令后面的参数，一项一个；不要用终端跑 python。'

function renderHoronSkill(raw) {
  let body = parseSkill(raw, 'horon-cli').content
  body = body.replace(
    LOGIN_SENTENCE,
    '- **需要跨会话背景（boot 节点、最近改动）时自己运行 `login`**（插件不再自动执行）：',
  )
  body = body.replace(BOOT_LIST_SENTENCE, '')
  body = body.replace(SUGGEST_SENTENCE, SUGGEST_REPLACEMENT)
  body = body.replace(PROJECT_NODE_SENTENCE, PROJECT_NODE_REPLACEMENT)
  body = body.replace(ENTRY_HEADING, ENTRY_NOTE)
  body = cutManualParagraph(body, '- **在线与离线**：')
  for (const cut of MANUAL_CUTS) body = cutManualSection(body, cut)
  // The circuit-naming subsection is gone, so the remaining naming section becomes number 2.
  body = body.replace('#### 3. 自检与改名', '#### 2. 自检与改名')
  body = body.replace(LIST_CONCEPTS_ROW, LIST_TAGS_ROW)
  body = body.replace('Tag 成员列表', '`list_tags` 里的 Tag')
  body = body.replace(CIRCUIT_ROW_CELL, CIRCUIT_ROW_CELL_REPLACEMENT)
  body = body.replace(GUARD_TAIL, GUARD_TAIL_REPLACEMENT)
  body = cutManualSection(body, {
    from: '推荐一般不用手动管',
    to: '### 怎样拉取记忆',
    replacement: '推荐一般不用手动管，自动共读会慢慢长出来。',
  })
  body = body.replace(RECORD_TAIL, `${RECORD_TAIL}\n\n${DELETE_NOTE}`)
  return body.trimEnd()
}

function skillCandidate({ name, description, locator }) {
  return {
    name,
    description,
    invocation: { modelInvocable: true, userInvocable: true },
    provider: SKILL_PROVIDER,
    source: 'bundled',
    rank: SKILL_RANK,
    resourceBase: { kind: 'directory', path: path.dirname(locator).split(path.sep).join('/') },
    locator,
  }
}

function registerSkills(ctx, { skills, project, projectDir, sourceDir }) {
  if (!skills) return
  const projectTemplate = path.join(HERE, 'horon-project', 'SKILL.md')
  const provider = {
    name: SKILL_PROVIDER,
    async list(options) {
      const candidates = []
      const memoryFile = horonSkillFile(sourceDir)
      if (memoryFile) {
        try {
          await fs.access(memoryFile)
          candidates.push(
            skillCandidate({
              name: 'horon-cli',
              description: MEMORY_SKILL_DESCRIPTION,
              locator: memoryFile,
            }),
          )
        } catch {
          // Missing manual: skip only the memory skill.
        }
      }
      if (project) {
        try {
          await fs.access(projectTemplate)
          candidates.push(
            skillCandidate({
              name: 'horon-project',
              description: PROJECT_SKILL_DESCRIPTION,
              locator: projectTemplate,
            }),
          )
        } catch {
          // Missing template: skip only the project skill.
        }
      }
      return candidates
    },
    async get(candidate, options) {
      const { rank: _rank, locator, ...summary } = candidate
      const raw = await fs.readFile(locator, { encoding: 'utf8', signal: options?.signal })
      const content =
        candidate.name === 'horon-project'
          ? renderProjectSkill(parseSkill(raw, locator).content, {
              cwd: options?.cwd,
              projectDir,
            })
          : renderHoronSkill(raw)
      return { ...summary, content }
    },
  }
  ctx.inject(['skills'], (skillsCtx) => skillsCtx.skills.registerProvider(() => provider))
}

const CONSOLE_WEB = path.join(HERE, 'web')
const CONSOLE_API = path.join(HERE, 'console_api.py')
const CONSOLE_TIMEOUT_MS = 120000
const CONSOLE_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

// The Horon console page (first-party source in web/, no build step) with its api/* requests
// answered from the local runtime database by console_api.py. No Horon HTTP service is involved.
async function serveConsoleFile(res, rel) {
  let decoded
  try {
    decoded = decodeURIComponent(rel)
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('bad request')
    return
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('bad request')
    return
  }
  const file = path.resolve(CONSOLE_WEB, decoded)
  if (file !== CONSOLE_WEB && !file.startsWith(CONSOLE_WEB + path.sep)) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('bad request')
    return
  }
  let data
  try {
    data = await fs.readFile(file)
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('not found')
    return
  }
  res.writeHead(200, {
    'content-type': CONSOLE_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
  })
  res.end(data)
}

async function handleConsoleApi(s, req, res, incoming, tail) {
  const method = (req.method ?? 'GET').toUpperCase()
  const query = incoming.searchParams
  const parts = tail.split('/').filter(Boolean)
  const first = parts[0]
  const session = query.get('session_id') ?? ''
  let args = null
  if (method === 'GET') {
    if (parts.length === 1 && first === 'sessions') args = ['sessions']
    else if (parts.length === 1 && first === 'graph') args = ['graph', session]
    else if (parts.length === 2 && first === 'concepts' && parts[1] === 'search') args = ['search', query.get('q') ?? '']
    else if (parts.length === 2 && first === 'concepts') args = ['concept', parts[1], session]
    else if (parts.length === 2 && first === 'neighborhood') args = ['neighborhood', parts[1], session]
    else if (parts.length === 1 && first === 'reviews') args = ['reviews']
  } else if (method === 'POST') {
    req.resume?.()
    if (parts.length === 3 && first === 'reviews' && parts[2] === 'approve') args = ['approve', parts[1]]
    else if (parts.length === 3 && first === 'reviews' && parts[2] === 'rollback') args = ['rollback', parts[1]]
    else if (parts.length === 1 && first === 'audit') args = ['audit']
  }
  if (args === null) {
    sendJson(res, 404, { detail: 'not found' })
    return
  }
  try {
    const state = await ensureLocalRuntime(s.local, s.models, log, { wait: true })
    if (!state.ready) {
      sendJson(res, 503, { detail: 'Horon runtime is not ready' })
      return
    }
    const result = await runLocalScript(s.local, s.models, CONSOLE_API, args, {
      timeoutMs: CONSOLE_TIMEOUT_MS,
    })
    if (result.timedOut === true) {
      sendJson(res, 504, { detail: 'console API timed out' })
      return
    }
    if (result.code !== 0) {
      const detail = (result.err || result.out || 'console API failed').trim().slice(-800)
      sendJson(res, 500, { detail })
      return
    }
    let payload
    try {
      payload = JSON.parse(result.out)
    } catch {
      sendJson(res, 502, { detail: 'console API returned invalid JSON' })
      return
    }
    if (payload === null || typeof payload !== 'object' || typeof payload.status !== 'number') {
      sendJson(res, 502, { detail: 'console API returned an unexpected shape' })
      return
    }
    sendJson(res, payload.status, payload.body ?? null)
  } catch (error) {
    sendJson(res, 500, { detail: String(error?.message ?? error) })
  }
}

async function handleConsole(s, req, res, incoming) {
  const rest = incoming.pathname.slice(ROUTE.length)
  if (rest === '') {
    res.writeHead(302, { location: `${ROUTE}/${incoming.search}`, 'cache-control': 'no-store' })
    res.end()
    return
  }
  if (rest.startsWith('/api/')) {
    return handleConsoleApi(s, req, res, incoming, rest.slice('/api/'.length))
  }
  const rel = rest === '/' ? 'index.html' : rest.replace(/^\/+/, '')
  return serveConsoleFile(res, rel)
}

function registerApiRoute(ctx, config, s) {
  ctx.inject(['webServer', 'connection'], (web) => {
    web.effect(
      () =>
        web.webServer.register({
          kind: 'prefix',
          path: ROUTE,
          handler: (req, res, peer) => {
            if (peer === undefined) {
              const rejection =
                typeof web.connection?.requestRejection === 'function'
                  ? web.connection.requestRejection(req)
                  : 401
              if (rejection !== undefined) {
                res.statusCode = rejection
                res.end()
                return
              }
            }
            const incoming = new URL(req.url ?? '/', 'http://dsh.invalid')
            if (incoming.pathname.startsWith(API_PREFIX)) {
              return handleApi(ctx, config, s, req, res, incoming)
            }
            return handleConsole(s, req, res, incoming)
          },
        }),
      'dsh-horon: API route',
    )
  })
}

export function apply(ctx, config) {
  const s = settings(config)
  Object.assign(harnessStats, { calls: 0, denied: 0, failed: 0, lastError: null, degraded: false })
  let credentialReady = Promise.resolve()
  const harnessConfig = {
    ...(config ?? {}),
    root: s.root,
    python: s.python,
    stats: harnessStats,
    project: s.project,
    projectDir: s.projectDir,
    projectMissLog: s.projectMissLog,
    env: localEnv(s.local, s.models),
    ensureRuntime: async () => {
      await credentialReady
      const state = await ensureLocalRuntime(s.local, s.models, log, { wait: true })
      if (!state.ready) return state.notReady
      harnessConfig.root = state.root
      harnessConfig.python = state.python
      harnessConfig.env = state.env
      return undefined
    },
  }
  const refreshModelCredentials = (credentials) => {
    credentialReady = resolveModelCredentials(credentials)
      .then((env) => {
        for (const key of MODEL_SECRET_KEYS) delete s.models[key]
        Object.assign(s.models, env)
        if (harnessConfig.env !== undefined) {
          for (const key of MODEL_SECRET_KEYS) delete harnessConfig.env[key]
          Object.assign(harnessConfig.env, env)
        }
      })
      .catch((error) => log(`model credentials: ${error?.message ?? error}`))
    return credentialReady
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['credentials'], (scope) => {
      const refresh = () => refreshModelCredentials(scope.credentials)
      scope.on('credentials/reference-updated', refresh)
      refresh()
    })
  } else {
    refreshModelCredentials(ctx.get('credentials'))
  }
  applyHarness(ctx, harnessConfig)
  registerApiRoute(ctx, config, s)
  if (s.skills)
    registerSkills(ctx, {
      skills: s.skills,
      project: s.project,
      projectDir: s.projectDir,
      sourceDir: s.local.sourceDir,
    })
  if (!s.local.sourceAvailable) {
    log(
      `local runtime source not found at ${s.local.sourceDir}; install a package with horon-src or set root`,
    )
    return
  }
  void ensureLocalRuntime(s.local, s.models, log).then(
    (state) => {
      if (!state.ready) log(`local runtime: ${state.notReady}`)
    },
    (error) => log(`local runtime: ${error?.message ?? error}`),
  )
}
