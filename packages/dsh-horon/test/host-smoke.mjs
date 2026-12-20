// Local-only smoke test for the dsh-horon host half. No dsh or Horon service required.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TEMP_DIRS = []

async function tempDir(prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  TEMP_DIRS.push(dir)
  return dir
}

function makeCtx(credentials) {
  const handlers = new Map()
  const routes = []
  const sections = []
  const tools = new Map()
  const providers = []
  const ctx = {
    logger: { warn: () => {}, info: () => {}, error: () => {} },
    tools: {
      register: (def) => {
        assert.equal(def.name, 'horon')
        tools.set(def.name, def)
      },
    },
    systemPrompt: {
      section: (section) => {
        assert.ok(section.name)
        sections.push(section)
      },
    },
    skills: { registerProvider: (create) => providers.push(create()) },
    webServer: { register: (route) => routes.push(route) },
    connection: { requestRejection: () => undefined },
    effect: (run) => {
      const stop = run()
      return () => stop?.()
    },
    inject: (deps, run) => {
      if (deps.includes('credentials')) run({ ...ctx, credentials })
      else run(ctx)
    },
    get: (name) => (name === 'credentials' ? credentials : undefined),
    on: (event, fn) => handlers.set(event, [...(handlers.get(event) ?? []), fn]),
    fiber: { entry: { options: { id: 'dsh-horon' } } },
  }
  return { ctx, handlers, routes, sections, tools, providers }
}

function fakeRes() {
  return {
    headersSent: false,
    statusCode: 0,
    writeHead(status) {
      this.statusCode = status
      this.headersSent = true
    },
    end(body) {
      this.body = body
    },
    destroy() {},
    pipe() {},
  }
}

async function request(routes, method, url, body, expected = 200) {
  const res = fakeRes()
  const payload = body === undefined ? undefined : JSON.stringify(body)
  const req = {
    method,
    url,
    headers: payload === undefined ? {} : { 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() {
      if (payload !== undefined) yield Buffer.from(payload)
    },
    on() {},
    pipe() {},
  }
  await routes[0].handler(req, res, { id: 'peer-smoke' })
  assert.equal(
    res.statusCode,
    expected,
    `expected ${expected} for ${method} ${url}, got ${res.statusCode}: ${res.body}`,
  )
  return res.body === undefined ? undefined : JSON.parse(res.body)
}

const pythonBin = ['python3', 'python'].find(
  (bin) => spawnSync(bin, ['--version'], { encoding: 'utf8' }).status === 0,
)
assert.ok(pythonBin, 'python is available for the local-mode fixture')

const source = await tempDir('horon-local-src-')
await mkdir(path.join(source, 'frontend'), { recursive: true })
await mkdir(path.join(source, 'backend', 'tag_plugins'), { recursive: true })
await mkdir(path.join(source, '.agents', 'skills', 'horon-cli'), { recursive: true })
await writeFile(
  path.join(source, 'frontend', 'cli.py'),
  'import os, sys\n'
    + "if len(sys.argv) > 1 and sys.argv[1] == 'login':\n"
    + "    print('CONCEPT: sample (ID: 1, GUARD, PASS)')\n"
    + "    print('Tool Guard: bash')\n"
    + "    print('[1] sample  — 2026-12-19 15:51:59+00:00  (set:tool_guard, create_concept)')\n"
    + "    print('run read_hook 4 to see its rule')\n"
    + "    print('normal content mentions plugin and 插件')\n"
    + "    print('STUB_LOGIN db=' + os.environ.get('HORON_DB', '') + ' model=' + os.environ.get('HORON_EMBEDDING_BASE_URL', '') + ' key=' + os.environ.get('HORON_NAMER_API_KEY', ''))\n"
    + 'else:\n'
    + "    print('Success.')\n",
)
await writeFile(
  path.join(source, 'run_gateway.py'),
  'import json, sys\n'
    + 'data = json.load(sys.stdin)\n'
    + "if sys.argv[1] == 'PreToolUse' and data.get('tool_input', {}).get('command') == 'blocked':\n"
    + '    print(json.dumps({"decision": "deny", "reason": "STUB_DENY (run `python frontend/cli.py compile --target \\"x\\"` to see why)"}))\n'
    + 'else:\n'
    + "    print('{}')\n",
)
await writeFile(path.join(source, 'backend', 'llm.py'), '# stub\n')
await writeFile(path.join(source, 'backend', 'env_file.py'), '# stub\n')
await writeFile(path.join(source, 'requirements.lock.txt'), '# stub\n')
await writeFile(
  path.join(source, '.agents', 'skills', 'horon-cli', 'SKILL.md'),
  '---\nname: horon-cli\ndescription: stub\n---\n\nstub\n',
)

const { localSettings, ensureLocalRuntime, localStatus, runLocalCli } = await import('../local.js')
const mod = await import('../index.js')

const models = {
  HORON_EMBEDDING_MODEL: 'qwen3-embedding:0.6b',
  HORON_EMBEDDING_BASE_URL: 'http://192.168.1.4:11434/v1',
  HORON_EMBEDDING_API_KEY: 'secret',
}
const dataDir = await tempDir('horon-local-data-')
const s = localSettings({ root: source, python: pythonBin, dataDir, models })
const state = await ensureLocalRuntime(s, models, () => {})
assert.equal(state.ready, true, state.notReady)
assert.equal(state.env.HORON_DB, path.join(dataDir, 'horon.db'))
assert.equal(state.env.HORON_EMBEDDING_BASE_URL, 'http://192.168.1.4:11434/v1')
assert.equal(state.env.HORON_EMBEDDING_API_KEY, 'secret')
assert.match(await readFile(path.join(source, '.env'), 'utf8'), /HORON_DB=/)
assert.equal(localStatus(s).ready, true)

const login = await runLocalCli(s, models, ['login'])
assert.equal(login.code, 0, login.err)
assert.match(login.out, /STUB_LOGIN db=.+horon\.db model=http:\/\/192\.168\.1\.4:11434\/v1/)

const fakeCredentials = {
  resolve: async (key) => (key === 'HORON_NAMER_API_KEY' ? { value: 'cred-secret' } : undefined),
  describe: async () => ({ configured: false, writable: true }),
  set: async () => {},
  unset: async () => {},
}
const localCtx = makeCtx(fakeCredentials)
const appliedData = await tempDir('horon-local-apply-')
mod.apply(localCtx.ctx, {
  root: source,
  python: pythonBin,
  dataDir: appliedData,
  kb: false,
  skills: false,
})
const appliedSettings = localSettings({ root: source, python: pythonBin, dataDir: appliedData })
for (let i = 0; i < 50; i += 1) {
  if (localStatus(appliedSettings).ready) break
  await new Promise((resolve) => setTimeout(resolve, 100))
}
assert.equal(localStatus(appliedSettings).ready, true, 'local apply prepares the runtime')
const tool = localCtx.tools.get('horon')
await new Promise((resolve) => setTimeout(resolve, 50))
const out = await tool.execute(
  { args: ['login'] },
  { agent: { id: 'smoke-local', session: { header: { cwd: process.cwd() } } } },
)
assert.match(out, /STUB_LOGIN db=/)
assert.match(out, /key=cred-secret/, 'native DSH credentials are resolved into the spawned CLI env')
assert.doesNotMatch(out, /Tool Guard|GUARD/, 'normal tool output hides rule metadata')
assert.doesNotMatch(out, /set:tool_guard|read_hook/, 'normal login output hides maintenance actions and hints')
assert.match(out, /normal content mentions plugin and 插件/, 'normal content lines are not over-filtered')
assert.doesNotMatch(tool.description, /compile|audit|suggest_name|read_hook|horon-circuit|horon-plugin|circuit|guard/i)
for (const blocked of [['compile', '--target', 'x'], ['audit'], ['suggest_name', 'x'], ['read_hook', '1'], ['batch'], ['add', 'x', 'inhibition', 'y'], ['set', 'x', 'role', 'guard']]) {
  await assert.rejects(
    () => tool.execute({ args: blocked }, { agent: { id: 'smoke-local', session: { header: { cwd: process.cwd() } } } }),
    /Unknown command|Invalid arguments/,
  )
}
const normalSearch = await tool.execute({ args: ['search_keyword', 'x'] }, { agent: { id: 'smoke-local', session: { header: { cwd: process.cwd() } } } })
assert.match(normalSearch, /Success/)
assert.equal(localCtx.sections.length, 1, 'the memory policy section mounts')

const pre = localCtx.handlers.get('tools/pre-execute')?.[0]
assert.ok(pre, 'local mode registers the PreToolUse hook')
const hookResult = await pre(
  { agent: { id: 'smoke-local' }, name: 'bash', arguments: { command: 'ls' } },
  async () => ({ kind: 'ok' }),
)
assert.deepEqual(hookResult, { kind: 'ok' })
const denied = await pre(
  { agent: { id: 'smoke-local' }, name: 'bash', arguments: { command: 'blocked' } },
  async () => ({ kind: 'ok' }),
)
assert.equal(denied.kind, 'deny')
assert.match(denied.reason, /STUB_DENY/)
assert.doesNotMatch(denied.reason, /compile|frontend\/cli|read_hook/)

const status = await request(localCtx.routes, 'GET', '/dsh-horon/_dsh/status')
assert.equal(status.mode, 'local')
assert.equal(status.local.ready, true)
const config = await request(localCtx.routes, 'GET', '/dsh-horon/_dsh/config')
assert.equal(config.mode, 'local')
assert.equal(config.config.HORON_EMBEDDING_BASE_URL, undefined)
const audit = await request(localCtx.routes, 'POST', '/dsh-horon/_dsh/maintenance/run', {
  command: 'audit',
  args: [],
})
assert.equal(audit.ok, true)
assert.match(audit.stdout, /Success/)
const createdTag = await request(localCtx.routes, 'POST', '/dsh-horon/_dsh/maintenance/run', {
  command: 'create_tag',
  args: ['sample'],
})
assert.equal(createdTag.ok, true)
const setRole = await request(localCtx.routes, 'POST', '/dsh-horon/_dsh/maintenance/run', {
  command: 'set',
  args: ['sample', 'role', 'guard'],
})
assert.equal(setRole.ok, true)
const placeEdge = await request(localCtx.routes, 'POST', '/dsh-horon/_dsh/maintenance/run', {
  command: 'place',
  args: ['a', '--in', 'b', '--at', '1'],
})
assert.equal(placeEdge.ok, true)
const cutEdge = await request(localCtx.routes, 'POST', '/dsh-horon/_dsh/maintenance/run', {
  command: 'cut',
  args: ['a', '--from', 'b'],
})
assert.equal(cutEdge.ok, true)
const manual = await request(
  localCtx.routes,
  'GET',
  '/dsh-horon/_dsh/maintenance/manual?name=horon-cli',
)
assert.match(manual.content, /stub/)
await request(
  localCtx.routes,
  'POST',
  '/dsh-horon/_dsh/maintenance/run',
  { command: 'delete', args: ['x'] },
)
await request(
  localCtx.routes,
  'POST',
  '/dsh-horon/_dsh/maintenance/run',
  { command: 'delete', args: ['x', 'bad-kind'] },
  400,
)
await request(
  localCtx.routes,
  'POST',
  '/dsh-horon/_dsh/maintenance/run',
  { command: 'set', args: ['sample', 'role', 'guard', '--bad', 'x'] },
  400,
)
await request(
  localCtx.routes,
  'GET',
  '/dsh-horon/_dsh/maintenance/manual?name=../escape',
  undefined,
  400,
)

const consoleRes = fakeRes()
await localCtx.routes[0].handler(
  { method: 'GET', url: '/dsh-horon/', headers: {}, on() {} },
  consoleRes,
  { id: 'peer-smoke' },
)
assert.equal(consoleRes.statusCode, 404, 'local mode does not serve the console')


const skillCtx = makeCtx(fakeCredentials)
const skillData = await tempDir('horon-skill-apply-')
mod.apply(skillCtx.ctx, {
  root: source,
  python: pythonBin,
  dataDir: skillData,
  skills: true,
  kb: true,
  hooks: false,
})
const skillSettings = localSettings({ root: source, python: pythonBin, dataDir: skillData })
for (let i = 0; i < 50; i += 1) {
  if (localStatus(skillSettings).ready) break
  await new Promise((resolve) => setTimeout(resolve, 100))
}
const provider = skillCtx.providers[0]
assert.ok(provider, 'skills provider is registered')
const listed = await provider.list({})
const skillNames = listed.map((candidate) => candidate.name)
assert.deepEqual(skillNames, ['horon-memory', 'horon-kb'])
assert.ok(!skillNames.includes('horon-cli') && !skillNames.includes('horon-circuit') && !skillNames.includes('horon-plugin'))
const memorySkill = await provider.get(listed.find((candidate) => candidate.name === 'horon-memory'), {})
assert.doesNotMatch(memorySkill.content, /circuit|guard|sensor|plugin|compile|audit|suggest_name|read_hook|horon-cli/i)

for (const dir of TEMP_DIRS) await rm(dir, { recursive: true, force: true })
console.log('smoke ok')
