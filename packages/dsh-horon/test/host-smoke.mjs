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
await writeFile(path.join(source, 'backend', '_db_common.py'), "OFFLINE_DEV_SESSION_ID = 'devonly'\n")
await writeFile(
  path.join(source, 'backend', 'db.py'),
  'class HoronDB:\n'
    + '    def __init__(self, db_path=None, session_id=None, plugins_enabled=True, **kwargs):\n'
    + '        self.db_path = db_path\n'
    + '        self.session_id = session_id\n'
    + '    def close(self):\n'
    + '        pass\n',
)
await writeFile(
  path.join(source, 'backend', 'web_api.py'),
  'def get_sessions(db):\n'
    + "    return [{'session_id': 'session-smoke', 'adapter': 'dsh', 'last_active_at': '2026-12-22T00:00:00+00:00'}]\n"
    + 'def get_graph(db):\n'
    + "    return {'nodes': [], 'links': []}\n"
    + 'def search_concepts(q=None, db=None):\n'
    + "    return [{'id': 1, 'q': q}]\n"
    + 'def get_concept(concept_id=0, db=None):\n'
    + "    return {'id': int(concept_id)}\n"
    + 'def get_neighborhood(concept_id=0, db=None):\n'
    + "    return {'focal': {'id': int(concept_id)}}\n"
    + 'def get_reviews(db=None):\n'
    + '    return []\n'
    + 'def approve_review(concept_id=0, db=None):\n'
    + "    return {'concept_id': int(concept_id)}\n"
    + 'def rollback_review(concept_id=0, db=None):\n'
    + "    return {'concept_id': int(concept_id)}\n"
    + 'def audit_database(db=None):\n'
    + "    return {'report': 'ok'}\n",
)

await writeFile(path.join(source, 'requirements.lock.txt'), '# stub\n')
await writeFile(
  path.join(source, '.agents', 'skills', 'horon-cli', 'SKILL.md'),
  '---\nname: horon-cli\ndescription: stub\n---\n\n'
    + '# Horon 使用说明书\n\n'
    + '## 调用入口\n\nstub\n\n'
    + '### 会话开始时\n\n'
    + '- **每次新会话（包括上下文压缩之后）**，先运行 `login`，在线离线都要运行。stub 修改启动清单用 `add/delete <节点> tag boot`。\n'
    + '- **在线与离线**：旧在线内容\n\n'
    + '# 1. 概念怎样承载记忆与状态\n\nstub\n\n'
    + '## 名称、正文与书腰（when_to_read）\n\nstub\n\n'
    + '### 怎么起名\n\n'
    + '#### 1. plain 节点\n\nstub\n\n'
    + '#### 2. 电路节点与 Tag\n\n旧角色命名内容\n\n'
    + '#### 3. 自检与改名\n\n'
    + '- **检查现名时可以用 `suggest_name <节点>`**：候选只供参考，自己挑或改，改完跑 `audit --concept <节点>`。\n'
    + '- stub\n\n'
    + '## 四种角色\n\n旧角色内容\n\n'
    + '# 2. 保存、组织和读取知识\n\n'
    + '## 写入与更新\n\n'
    + '`--old` 说明。长文本和多行文本用对应的文件参数。\n\n'
    + '#### 自省\n\n旧自省内容\n\n'
    + '## Tag\n\n旧治理内容\n\n'
    + '## 检索与阅读\n\n'
    + '| 可用线索 | 命令 | 结果 |\n'
    + '| :--- | :--- | :--- |\n'
    + '| Tag（或全库清单） | `list_concepts [--tag "Tag 表达式"]` | 全库或包含指定 Tag 成员的节点清单（支持 `TagA & TagB`、`TagA \\| TagB`） |\n\n'
    + '推荐一般不用手动管，只在两种情况下动手：用 `place <B> --in <A> --at <名次>` 调名次，用 `cut <B...> --from <A>` 删掉。\n\n'
    + '### 怎样拉取记忆（何时读 vs 何时查）\n\n'
    + '- **读**：上下文里已有概念名、ID 或书腰（Boot 清单、`[ YOU MAY ALSO NEED ]` 推荐、Tag 成员列表），直接 `read_concept`。\n\n'
    + '## 记录\n\n'
    + '| 场景 | 写法 |\n'
    + '| :--- | :--- |\n'
    + '| 一条做法需要自动提醒 | 光写 `plain` 下次动手前不会自己想起来读——打开 [horon-circuit](../horon-circuit/SKILL.md) 搭成膝跳反射（见第 3 节） |\n\n'
    + '# 3. 电路：把靠自觉记不住的事做成膝跳反射\n\n旧电路内容\n\n'
    + '## 读取 Circuit 题头与逆向诊断 (`compile`)\n\n旧内容\n\n'
    + '## 被守卫拦截时\n\n'
    + '缺前置就先把那一步做完；规则过时或误伤时，读 [horon-circuit](../horon-circuit/SKILL.md) 修正它；需要人类授权时，告诉用户卡在哪里。\n\n'
    + '# 4. 图谱维护与插件\n\n'
    + '## Tag、插件与出口\n\n旧治理内容\n\n'
    + '## 节点超长\n\n旧超长内容\n\n'
    + '## 模型与现实的校正\n\n旧校正内容\n',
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
  project: false,
  skills: false,
})
const appliedSettings = localSettings({ root: source, python: pythonBin, dataDir: appliedData })
for (let i = 0; i < 50; i += 1) {
  if (localStatus(appliedSettings).ready) break
  await new Promise((resolve) => setTimeout(resolve, 100))
}
assert.equal(localStatus(appliedSettings).ready, true, 'local apply prepares the runtime')
await writeFile(path.join(appliedData, 'horon.db'), 'stub-db')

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
assert.match(tool.description, /delete \(node \/ name\|tag \/ when_to_read\)/, 'the tool description advertises delete')
const deleteOk = await tool.execute({ args: ['delete', 'old-node'] }, { agent: { id: 'smoke-local', session: { header: { cwd: process.cwd() } } } })
assert.match(deleteOk, /Success/)
const deletePropOk = await tool.execute({ args: ['delete', 'old-node', 'tag', '记忆入库'] }, { agent: { id: 'smoke-local', session: { header: { cwd: process.cwd() } } } })
assert.match(deletePropOk, /Success/)
for (const blocked of [['compile', '--target', 'x'], ['audit'], ['suggest_name', 'x'], ['read_hook', '1'], ['batch'], ['add', 'x', 'inhibition', 'y'], ['set', 'x', 'role', 'guard'], ['delete', 'x', 'tool_guard'], ['delete', 'x', 'activation-rule'], ['delete', 'x', 'sensor_hook'], ['delete', 'x', 'inhibition', 'y'], ['delete', 'x', 'name'], ['delete', 'x', 'when_to_read', 'v'], ['delete'], ['project', 'root'], ['kb', 'root']]) {
  await assert.rejects(
    () => tool.execute({ args: blocked }, { agent: { id: 'smoke-local', session: { header: { cwd: process.cwd() } } } }),
    /Unknown command|Invalid arguments/,
  )
}
const normalSearch = await tool.execute({ args: ['search_keyword', 'x'] }, { agent: { id: 'smoke-local', session: { header: { cwd: process.cwd() } } } })
assert.match(normalSearch, /Success/)
assert.equal(localCtx.sections.length, 1, 'the memory policy section mounts')

const preStep = localCtx.handlers.get('agent/pre-step')?.[0]
assert.ok(preStep, 'the pre-step hook is registered')
const firstTurn = await preStep(
  {
    agent: { id: 'smoke-local', session: { header: { cwd: process.cwd() } } },
    messages: [{ source: { kind: 'user' }, content: 'hi' }],
  },
  async () => ({ kind: 'enter', messages: [{ source: { kind: 'user' }, content: 'hi' }] }),
)
const firstTurnText = JSON.stringify(firstTurn ?? {})
assert.ok(!firstTurnText.includes('启动清单'), 'login is not injected automatically at session start')
assert.ok(firstTurnText.includes('horon-project'), 'the opening reminder points at the project skill')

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
assert.equal(consoleRes.statusCode, 200, 'local mode serves the original console page')
assert.match(String(consoleRes.body), /<title>Horon 记忆<\/title>/, 'the console index page is served')
const consoleAsset = fakeRes()
await localCtx.routes[0].handler(
  { method: 'GET', url: '/dsh-horon/app.js', headers: {}, on() {} },
  consoleAsset,
  { id: 'peer-smoke' },
)
assert.equal(consoleAsset.statusCode, 200, 'console page source is served')
assert.match(String(consoleAsset.body), /createGraphView|import \{/, 'the console app source is served as-is')
const consoleRedirect = fakeRes()
await localCtx.routes[0].handler(
  { method: 'GET', url: '/dsh-horon', headers: {}, on() {} },
  consoleRedirect,
  { id: 'peer-smoke' },
)
assert.equal(consoleRedirect.statusCode, 302, 'the bare route redirects to the trailing-slash page')
const consoleEscape = fakeRes()
await localCtx.routes[0].handler(
  { method: 'GET', url: '/dsh-horon/../secret', headers: {}, on() {} },
  consoleEscape,
  { id: 'peer-smoke' },
)
assert.notEqual(consoleEscape.statusCode, 200, 'path traversal is rejected')
const consoleSessions = await request(localCtx.routes, 'GET', '/dsh-horon/api/sessions')
assert.equal(consoleSessions[0]?.session_id, 'session-smoke', 'console api/sessions runs console_api.py against the local runtime')
const consoleSearch = await request(localCtx.routes, 'GET', '/dsh-horon/api/concepts/search?q=Horon')
assert.equal(consoleSearch[0]?.q, 'Horon', 'console api/concepts/search forwards the query')
const consoleConcept = await request(localCtx.routes, 'GET', '/dsh-horon/api/concepts/7')
assert.equal(consoleConcept.id, 7, 'console api/concepts/{id} returns the endpoint body')



const skillCtx = makeCtx(fakeCredentials)
const skillData = await tempDir('horon-skill-apply-')
mod.apply(skillCtx.ctx, {
  root: source,
  python: pythonBin,
  dataDir: skillData,
  skills: true,
  project: true,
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
assert.deepEqual(skillNames, ['horon-cli', 'horon-project'])
const cliSkill = await provider.get(listed[0], {})
assert.doesNotMatch(cliSkill.content, /horon-project|\["project", "root"\]/, 'the memory skill does not carry project knowledge')
assert.match(cliSkill.content, /由 Horon 后台维护/, 'circuit and governance sections point at the backend')
assert.match(cliSkill.content, /你只写 `plain` 节点/, 'roles collapse to plain + backend note')
assert.match(cliSkill.content, /现场只追加原始记录/, 'self-reflection keeps only the on-the-spot rule')
assert.match(cliSkill.content, /拆不动就停下/, 'oversize section keeps one actionable line')
assert.match(cliSkill.content, /# 4\. 节点超长/, 'oversize becomes its own top-level section')
assert.ok(!cliSkill.content.includes('修改启动清单'), 'the model is not told how to edit the boot list')
assert.ok(!cliSkill.content.includes('说明理由'), 'the model does not instruct the backend')
assert.ok(!cliSkill.content.includes('由后台判断'), 'the model does not hand judgement to the backend')
assert.match(cliSkill.content, /#### 2\. 自检与改名/, 'naming subsections are renumbered after the circuit one is removed')
assert.match(cliSkill.content, /## 被守卫拦截时/)
assert.match(cliSkill.content, /规则过时或误伤时，告诉用户卡在哪里。/)
assert.ok(!cliSkill.content.includes('修正它'), 'the skill does not tell the model to edit circuit rules')
assert.match(cliSkill.content, /\| Tag \| `list_tags` \| 已有 Tag 名 \|/, 'the list_concepts row is replaced by list_tags')
assert.match(cliSkill.content, /`list_tags` 里的 Tag/, 'the read-handle bullet no longer points at a Tag member list')
assert.match(cliSkill.content, /推荐一般不用手动管，自动共读会慢慢长出来。/, 'the place/cut paragraph is replaced')
assert.match(cliSkill.content, /delete <节点>` 删整个节点/, 'the deleted node form is documented')
assert.match(cliSkill.content, /delete <节点> name\\|tag <值>/, 'the property delete form is documented')
for (const stale of ['list_concepts', 'place <B>', 'cut <B...>', 'horon-circuit', 'Tag 成员列表']) {
  assert.ok(!cliSkill.content.includes(stale), `the normal skill must not mention ${stale}`)
}
for (const banned of [
  '读取 Circuit 题头',
  '## Tag、插件与出口',
  'suggest_name',
  'tool_guard',
  'compile --target',
  '旧电路内容',
  '旧治理内容',
  '在线与离线',
  '旧角色内容',
  '旧角色命名内容',
  '旧自省内容',
  '旧超长内容',
  '旧校正内容',
  '模型与现实的校正',
  '## 节点超长',
  '交给后台',
  '由后台判断',
  '说明理由',
  '修改启动清单',
  '#### 3. 自检与改名',
]) {
  assert.ok(!cliSkill.content.includes(banned), `the normal skill must not teach ${banned}`)
}
const projectSkill = await provider.get(listed[1], { cwd: source })
assert.match(projectSkill.content, /项目知识库/)
assert.match(projectSkill.content, /\["project", "root"\]/)
assert.match(projectSkill.content, /读取流程（最多 3 轮）/, 'the project skill keeps the 3-round read flow')
assert.match(projectSkill.content, /## 知识库不符/, 'the project skill keeps the mismatch report format')
assert.match(projectSkill.content, /变更历史不手写/, 'the project skill keeps the leaf format rules')
assert.match(projectSkill.content, /叶子（约 1500 字）/, 'the project skill keeps the leaf size')
assert.match(projectSkill.content, /当前项目尚未初始化 docs\/horon\/index\.md/, 'a repo without the index gets the init hint')
const projectSkillNoCwd = await provider.get(listed[1], {})
assert.match(projectSkillNoCwd.content, /本会话没有工作目录/, 'missing cwd says project is unavailable, not unreadable')
assert.doesNotMatch(projectSkillNoCwd.content, /尚未初始化/, 'missing cwd is not reported as an uninitialised repo')
assert.doesNotMatch(cliSkill.content, /horon-kb|horon-memory/)
assert.doesNotMatch(cliSkill.content, /\bkbb?\b/, 'the project section must not call itself kb')

const skillTool = skillCtx.tools.get('horon')
assert.match(skillTool.description, /horon-project skill/, 'project subcommands point at the horon-project skill')
const projectRoot = await skillTool.execute(
  { args: ['project', 'root'] },
  { agent: { id: 'smoke-skill', session: { header: { cwd: source } } } },
)
assert.match(projectRoot, /docs\/horon\/index\.md/)

for (const dir of TEMP_DIRS) await rm(dir, { recursive: true, force: true })
console.log('smoke ok')
