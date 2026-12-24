// Shared helpers for the dsh-horon host behaviour tests.
//
// Nothing here imports the plugin modules at top level: `isolateHome()` must run first so that
// every plugin path memoised from `os.homedir()` lands inside a temp directory, never in the
// operator's real `~/.dsh` or `~/.horon` (see `isolateHome`).
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const TEMP_DIRS = []

export async function tempDir(prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  TEMP_DIRS.push(dir)
  return dir
}

export async function cleanupTempDirs() {
  for (const dir of TEMP_DIRS.splice(0)) await rm(dir, { recursive: true, force: true })
}

// Point HOME and DSH_HOME at a temp directory before the plugin modules are loaded. The plugin
// derives its defaults from os.homedir(); with this in place even a config that forgets `dataDir`
// writes under the temp tree, and the tests can assert the real directories were never used.
export async function isolateHome(prefix = 'dsh-horon-home-') {
  const realHome = os.homedir()
  const realDshHome = process.env.DSH_HOME ?? path.join(realHome, '.dsh')
  const home = await tempDir(prefix)
  const dshHome = path.join(home, '.dsh')
  await mkdir(dshHome, { recursive: true })
  process.env.HOME = home
  process.env.DSH_HOME = dshHome
  return { home, dshHome, realHome, realDshHome }
}

export function findPython() {
  for (const bin of ['python3', 'python']) {
    if (spawnSync(bin, ['--version'], { encoding: 'utf8' }).status === 0) return bin
  }
  return undefined
}

export function fakeCredentials(values = {}) {
  return {
    resolve: async (key) => (key in values ? { value: values[key] } : undefined),
    describe: async () => ({ configured: false, writable: true }),
    set: async () => {},
    unset: async () => {},
  }
}

const CLI_PY = [
  'import os',
  'import sys',
  '',
  'args = sys.argv[1:]',
  'cmd = args[0] if args else ""',
  'joined = " ".join(args)',
  '',
  'if "FAIL" in joined:',
  '    print("STUB_FAIL", file=sys.stderr)',
  '    sys.exit(1)',
  '',
  'if cmd == "login":',
  '    print("CONCEPT: sample (ID: 1, GUARD, PASS)")',
  '    print("Tool Guard: bash")',
  '    print("[1] sample  — 2026-12-19 15:51:59+00:00  (set:tool_guard, create_concept)")',
  '    print("run read_hook 4 to see its rule")',
  '    print("normal content mentions plugin and 插件")',
  '    print("[ YOU MAY ALSO NEED ]")',
  '    print("#1 [2] other")',
  '    print("    ↳ When: suggested when text")',
  '    print(',
  '        "STUB_LOGIN db=" + os.environ.get("HORON_DB", "")',
  '        + " model=" + os.environ.get("HORON_EMBEDDING_BASE_URL", "")',
  '        + " key=" + os.environ.get("HORON_NAMER_API_KEY", "")',
  '        + " embedding=" + os.environ.get("HORON_EMBEDDING_API_KEY", "")',
  '        + " openrouter=" + os.environ.get("OPENROUTER_API_KEY", "")',
  '        + " argv=" + joined',
  '        + " session=" + os.environ.get("HORON_DSH_SESSION_ID", "")',
  '    )',
  'elif cmd == "read_concept":',
  '    print("CONCEPT: sample (ID: 1, GUARD, PASS)")',
  '    print("Tool Guard: bash")',
  '    print("body of the concept")',
  '    print("[ YOU MAY ALSO NEED ]")',
  '    print("#1 [2] other")',
  '    print("    ↳ When: suggested when text")',
  'elif cmd == "list_tags":',
  '    print("TAG: alpha")',
  '    print("plugin 记忆入库")',
  '    print("    ↳ When: plugin hint")',
  'elif cmd == "search_keyword":',
  '    print("Success.")',
  '    print("run read_hook 4 to see its rule")',
  'else:',
  '    print("Success.")',
  '',
].join('\n')

const GATEWAY_PY = [
  'import json',
  'import os',
  'import sys',
  '',
  'event = sys.argv[1] if len(sys.argv) > 1 else ""',
  'data = json.load(sys.stdin)',
  'log_path = os.environ.get("HORON_TEST_GATEWAY_LOG", "")',
  'if log_path:',
  '    with open(log_path, "a", encoding="utf-8") as fh:',
  '        fh.write(json.dumps({"event": event, "argv": sys.argv[1:], "stdin": data}, ensure_ascii=False) + "\\n")',
  '',
  'def emit(payload):',
  '    print(json.dumps(payload, ensure_ascii=False))',
  '',
  'if event == "PreToolUse":',
  '    command = (data.get("tool_input") or {}).get("command")',
  '    if command == "blocked":',
  '        emit({"decision": "deny", "reason": "STUB_DENY (run python frontend/cli.py compile --target \\"x\\" to see why)"})',
  '    elif command == "explode":',
  '        print("STUB_GATEWAY_FAIL", file=sys.stderr)',
  '        sys.exit(1)',
  '    else:',
  '        emit({})',
  'elif event == "UserPromptSubmit":',
  '    prompt = str(data.get("prompt", ""))',
  '    emit({"context": "USERCTX:" + prompt + (" reset" if data.get("reset") else "")})',
  'elif event == "SessionStart":',
  '    emit({"context": "SESSIONSTART:" + str(data.get("source", ""))})',
  'elif event == "PostToolUse":',
  '    if "sensor-me" in str(data.get("tool_output", "")):',
  '        emit({"context": "POSTCTX (run python frontend/cli.py compile --target \\"x\\" to see why)"})',
  '    else:',
  '        emit({})',
  'elif event == "Stop":',
  '    if data.get("last_assistant_message") == "continue-me":',
  '        emit({"decision": "block", "reason": "STOP_REASON (run python frontend/cli.py compile --target \\"x\\" to see why)"})',
  '    else:',
  '        emit({})',
  'else:',
  '    emit({})',
  '',
].join('\n')

const DB_PY = [
  'class _Cursor:',
  '    def __init__(self, rows):',
  '        self._rows = rows',
  '    def fetchall(self):',
  '        return [_Row(r) for r in self._rows]',
  '',
  'class _Row(dict):',
  '    pass',
  '',
  'class _Conn:',
  '    def execute(self, sql):',
  '        rows = []',
  '        if "compose_members" in sql:',
  '            rows = [{"parent_id": 1, "name": "alpha", "activation_type": "CHAIN",',
  '                     "member_concept_id": 2, "order_index": 0}]',
  '        elif "inhibitions" in sql:',
  '            rows = []',
  '        elif "concept_transitions" in sql:',
  '            rows = []',
  '        elif "concept_tags" in sql:',
  '            rows = [{"concept_id": 1, "tag": "boot"}]',
  '        return _Cursor(rows)',
  '',
  'class _Concept:',
  '    def __init__(self, cid, name, role, tags=()):',
  '        self.id = cid',
  '        self.name = name',
  '        self.role = role',
  '        self.lifespan = "permanent"',
  '        self.activation_type = "CHAIN" if role == "logic" else None',
  '        self.when_to_read = "when " + name',
  '        self.byte_size = 9',
  '        self.tags = list(tags)',
  '',
  'class HoronDB:',
  '    def __init__(self, db_path=None, session_id=None, plugins_enabled=True, **kwargs):',
  '        self.db_path = db_path',
  '        self.session_id = session_id',
  '        self.conn = _Conn()',
  '    def get_all_concepts(self):',
  '        return [_Concept(1, "alpha", "plain"), _Concept(2, "beta", "guard")]',
  '    def close(self):',
  '        pass',
  '',
].join('\n')

const WEB_API_PY = [
  'def get_sessions(db):',
  '    return [{"session_id": "session-stub", "adapter": "dsh", "last_active_at": "2026-12-22T00:00:00+00:00"}]',
  'def get_graph(db):',
  '    return {"nodes": [{"id": 1, "name": "alpha"}], "links": []}',
  'def search_concepts(q=None, db=None):',
  '    return [{"id": 1, "q": q}]',
  'def get_concept(concept_id=0, db=None):',
  '    return {"id": int(concept_id), "name": "alpha"}',
  'def get_neighborhood(concept_id=0, db=None):',
  '    return {"focal": {"id": int(concept_id)}, "neighbors": []}',
  'def get_reviews(db=None):',
  '    return [{"concept_id": 1, "status": "pending"}]',
  'def approve_review(concept_id=0, db=None):',
  '    return {"concept_id": int(concept_id), "approved": True}',
  'def rollback_review(concept_id=0, db=None):',
  '    return {"concept_id": int(concept_id), "rolled_back": True}',
  'def audit_database(db=None):',
  '    return {"report": "ok"}',
  '',
].join('\n')

function skillDoc(name) {
  return [
    '---',
    `name: ${name}`,
    'description: stub manual for tests',
    '---',
    '',
    `# ${name}`,
    '',
    `stub content for ${name}`,
    '',
  ].join('\n')
}

// A tiny Horon tree the plugin can actually spawn through a configured interpreter. It carries
// the CLI, the gateway, the graph/console backend stubs and the manuals the routes read.
export async function makeRuntimeSource() {
  const source = await tempDir('dsh-horon-src-')
  await mkdir(path.join(source, 'frontend'), { recursive: true })
  await mkdir(path.join(source, 'backend', 'tag_plugins'), { recursive: true })
  for (const name of ['horon-cli', 'horon-circuit', 'horon-plugin']) {
    await mkdir(path.join(source, '.agents', 'skills', name), { recursive: true })
    await writeFile(path.join(source, '.agents', 'skills', name, 'SKILL.md'), skillDoc(name))
  }
  await writeFile(path.join(source, 'frontend', 'cli.py'), CLI_PY)
  await writeFile(path.join(source, 'run_gateway.py'), GATEWAY_PY)
  await writeFile(path.join(source, 'backend', '_db_common.py'), 'OFFLINE_DEV_SESSION_ID = "devonly"\n')
  await writeFile(path.join(source, 'backend', 'db.py'), DB_PY)
  await writeFile(path.join(source, 'backend', 'evaluator.py'), 'def load_active_states(conn, session_id):\n    return {}\n')
  await writeFile(path.join(source, 'backend', 'web_api.py'), WEB_API_PY)
  await writeFile(path.join(source, 'backend', 'llm.py'), '# stub\n')
  await writeFile(path.join(source, 'backend', 'env_file.py'), '# stub\n')
  return source
}

export function makeCtx({ credentials, configEditor, requestRejection } = {}) {
  const handlers = new Map()
  const routes = []
  const sections = []
  const tools = new Map()
  const providers = []
  const ctx = {
    logger: { warn: () => {}, info: () => {}, error: () => {} },
    tools: {
      register: (def) => {
        tools.set(def.name, def)
      },
    },
    systemPrompt: {
      section: (section) => {
        sections.push(section)
      },
    },
    skills: { registerProvider: (create) => providers.push(create()) },
    webServer: { register: (route) => routes.push(route) },
    connection: requestRejection === undefined ? {} : { requestRejection },
    effect: (run) => {
      const stop = run()
      return () => stop?.()
    },
    inject: (deps, run) => {
      if (deps.includes('credentials')) run({ ...ctx, credentials })
      else run(ctx)
    },
    get: (name) => {
      if (name === 'credentials') return credentials
      if (name === 'configEditor') return configEditor
      return undefined
    },
    on: (event, fn) => handlers.set(event, [...(handlers.get(event) ?? []), fn]),
    fiber: { entry: { options: { id: 'dsh-horon' } } },
  }
  return { ctx, handlers, routes, sections, tools, providers }
}

export async function waitReady(settings, timeoutMs = 15_000) {
  const { localStatus } = await import('../src/host/local.ts')
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const status = localStatus(settings)
    if (status.ready) return status
    if (Date.now() > deadline) {
      throw new Error(`local runtime did not become ready: ${JSON.stringify(status)}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

// Apply the plugin to a fake DSH context and wait for the temp local runtime to be prepared.
export async function makePlugin({
  source,
  python,
  dataDir,
  config = {},
  credentials,
  configEditor,
  requestRejection,
  hooks = true,
  project = true,
  skills = false,
  wait = true,
} = {}) {
  const { apply } = await import('../src/host/index.ts')
  const { localSettings, localStatus } = await import('../src/host/local.ts')
  const made = makeCtx({ credentials, configEditor, requestRejection })
  const fullConfig = { root: source, python, dataDir, hooks, project, skills, ...config }
  apply(made.ctx, fullConfig)
  const settings = localSettings(fullConfig)
  const local = wait ? await waitReady(settings) : localStatus(settings)
  return { ...made, config: fullConfig, settings, local }
}

export function fakeRes() {
  return {
    headersSent: false,
    statusCode: 0,
    headers: {},
    body: undefined,
    writeHead(status, headers) {
      this.statusCode = status
      this.headers = headers ?? {}
      this.headersSent = true
    },
    end(body) {
      this.body = body
    },
    destroy() {},
    pipe() {},
  }
}

export async function callRoute(plugin, { method = 'GET', url, body, rawBody, anonymous = false, peer } = {}) {
  const route = plugin.routes[0]
  assert.ok(route, 'the plugin registered a webServer route')
  const res = fakeRes()
  const payload = rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body)
  const req = {
    method,
    url,
    headers: payload === undefined ? {} : { 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() {
      if (payload !== undefined) yield Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
    },
    on() {},
    pipe() {},
    resume() {},
  }
  const effectivePeer = anonymous ? undefined : peer ?? { id: 'test-peer' }
  await route.handler(req, res, effectivePeer)
  const text =
    res.body === undefined
      ? undefined
      : Buffer.isBuffer(res.body)
        ? res.body.toString('utf8')
        : String(res.body)
  return { status: res.statusCode, headers: res.headers, text }
}

export function jsonBody(result) {
  assert.ok(result.text !== undefined, `expected a body for status ${result.status}`)
  return JSON.parse(result.text)
}

export const API = '/dsh-horon/_dsh'
export const CONSOLE = '/dsh-horon'
