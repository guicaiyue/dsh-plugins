// The `horon` tool: argument validation, the normal-model command surface, output sanitising,
// credential/session injection, failure paths and the host-side `project` subcommands.
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import {
  cleanupTempDirs,
  fakeCredentials,
  findPython,
  isolateHome,
  makePlugin,
  makeRuntimeSource,
  tempDir,
} from './support.mjs'

const env = await isolateHome()
const python = findPython()
assert.ok(python, 'python is required for the local runtime fixture')
const source = await makeRuntimeSource()
const dataDir = await tempDir('dsh-horon-tool-')

const projectRepo = await tempDir('dsh-horon-project-repo-')
await mkdirp(path.join(projectRepo, 'docs', 'horon', 'auth'))
await writeText(path.join(projectRepo, 'docs', 'horon', 'index.md'), '# 项目索引\n- auth：登录相关\n')
await writeText(path.join(projectRepo, 'docs', 'horon', 'auth', 'index.md'), '# auth\n- login：登录叶子\n')
await writeText(
  path.join(projectRepo, 'docs', 'horon', 'auth', 'login.md'),
  ['---', 'paths:', '  - src/auth/login.js', '---', '', '## 概要', 'login flow', ''].join('\n'),
)
await writeText(path.join(projectRepo, 'docs', 'horon', 'auth', 'long.md'), `${'x'.repeat(1600)}\n`)

const plugin = await makePlugin({
  source,
  python,
  dataDir,
  credentials: fakeCredentials({ HORON_NAMER_API_KEY: 'cred-secret' }),
  hooks: false,
  project: true,
  skills: false,
  config: {
    HORON_EMBEDDING_MODEL: 'qwen3-embedding:0.6b',
    HORON_EMBEDDING_BASE_URL: 'http://192.168.1.4:11434/v1',
  },
})
const tool = plugin.tools.get('horon')

after(async () => {
  await cleanupTempDirs()
})

async function mkdirp(dir) {
  fs.mkdirSync(dir, { recursive: true })
}
function writeText(file, content) {
  fs.writeFileSync(file, content, 'utf8')
}

const exec = (overrides = {}) => ({
  agent: { id: 'test-agent', session: { header: { cwd: projectRepo } } },
  ...overrides,
})
const runTool = (args, overrides) => tool.execute({ args }, exec(overrides))

test('the tool schema exposes the normal-model command surface only', () => {
  assert.ok(tool, 'the horon tool is registered')
  assert.equal(tool.name, 'horon')
  assert.match(tool.description, /Horon memory commands/)
  assert.match(tool.description, /Read: login, recent, search_keyword, search_semantic, read_concept, list_tags/)
  assert.match(tool.description, /Write: create_concept, update, add \(name\/tag\), set \(name\/when_to_read\), delete/)
  assert.match(tool.description, /delete \(node \/ name\|tag \/ when_to_read\)/)
  assert.match(tool.description, /Project knowledge subcommands/)
  assert.match(tool.description, /horon-project skill/)
  assert.doesNotMatch(
    tool.description,
    /compile|audit|suggest_name|read_hook|horon-circuit|horon-plugin|circuit|\bguard\b/i,
  )
  assert.deepEqual(tool.parameters, {
    type: 'object',
    properties: {
      args: {
        type: 'array',
        items: { type: 'string' },
        description: 'CLI arguments, e.g. ["read_concept", "42"].',
      },
    },
    required: ['args'],
    additionalProperties: false,
  })
  assert.deepEqual(tool.output.schema, { type: 'string' })
  assert.deepEqual(tool.output.render({}, 'value'), [{ type: 'text', text: 'value' }])
})

test('login sanitises rule metadata, strips suggestion prose and injects credentials', async () => {
  const out = await runTool(['login'])
  assert.equal(typeof out, 'string')
  assert.match(out, new RegExp(`STUB_LOGIN db=${path.join(dataDir, 'horon.db').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  // 旧期望 `model=http://192.168.1.4:11434/v1`（配置的 base URL 原样进子进程 env）已被 E1 取代：
  // 默认 off 模式钉住嵌入地址、清空 key（零外发）。remote 模式的透传见下一条用例。
  // F1a 起钉子从 `http://127.0.0.1:1` 改成非网络 scheme：回环 HTTP 地址在宿主设了代理且
  // no_proxy 不含回环时会以绝对 URL 发给代理（完整 when_to_read 出本机）；`off://` 在 urllib
  // 解析 scheme 处就抛错、不建 socket。这里只更新 off 的 URL 期望值，断言强度不变。
  assert.match(out, /model=off:\/\/embedding\.invalid/, 'off 模式把嵌入地址钉到非网络 scheme（不建 socket、不经代理）')
  assert.match(out, /embedding= openrouter=/, 'off 模式把嵌入 key（新名与旧名）都清成空串')
  // G1：namer 默认 off，所以 credentials 解析到的 HORON_NAMER_API_KEY 也会被清空（否则上游 key 为空照样发）。
  // 旧期望 `key=cred-secret` 只对「namer 未收口」的旧策略成立；credential 注入本身在下一条 remote 用例验。
  assert.match(out, /key= /, 'off 模式把 namer key 清成空串（默认零外发）')
  assert.match(out, /argv=login --without-manual/, 'login is spawned with --without-manual')
  assert.match(out, /session=test-agent/, 'the dsh session id is passed as HORON_DSH_SESSION_ID')
  assert.match(out, /CONCEPT: sample \(ID: 1\)/, 'the role/state suffix is stripped')
  assert.match(out, /\[1\] sample  — 2026-12-19 15:51:59\+00:00/, 'rule metadata in parentheses is stripped')
  assert.match(out, /normal content mentions plugin and 插件/, 'content is not over-filtered')
  assert.match(out, /#1 \[2\] other/, 'the suggestion header and rows are kept')
  assert.doesNotMatch(out, /Tool Guard|GUARD/)
  assert.doesNotMatch(out, /set:tool_guard|read_hook/)
  assert.doesNotMatch(out, /↳ When:/, 'the suggestion prose is dropped')
})

test('remote 模式把显式 base URL / key 原样透传给子进程（与 off 的钉子互斥）', async () => {
  const remoteDataDir = await tempDir('dsh-horon-tool-remote-')
  const remote = await makePlugin({
    source,
    python,
    dataDir: remoteDataDir,
    credentials: fakeCredentials({ HORON_EMBEDDING_API_KEY: 'remote-cred', HORON_NAMER_API_KEY: 'namer-cred' }),
    hooks: false,
    project: false,
    skills: false,
    config: {
      embeddingMode: 'remote',
      namerMode: 'remote',
      HORON_EMBEDDING_MODEL: 'qwen3-embedding:0.6b',
      HORON_EMBEDDING_BASE_URL: 'http://192.168.1.4:11434/v1',
    },
  })
  const remoteTool = remote.tools.get('horon')
  const out = await remoteTool.execute(
    { args: ['login'] },
    { agent: { id: 'test-agent', session: { header: { cwd: projectRepo } } } },
  )
  assert.match(out, /model=http:\/\/192\.168\.1\.4:11434\/v1/, 'remote 模式：配置的 base URL 原样透传')
  assert.match(out, /embedding=remote-cred/, 'remote 模式：credentials 解析到的嵌入 key 进 env')
  assert.match(out, /key=namer-cred/, 'remote 模式：credentials 解析到的 namer key 进 env（显式开启才透传）')
  assert.match(out, /openrouter=/, 'off 模式才会钉的 OPENROUTER_API_KEY 在 remote 模式不额外造值')
})

test('login does not duplicate --without-manual when the caller passes it', async () => {
  const out = await runTool(['login', '--without-manual'])
  assert.match(out, /argv=login --without-manual session=/)
  assert.equal(out.split('--without-manual').length - 1, 1)
})

test('read_concept and list_tags hide rule metadata and plugin rows', async () => {
  const read = await runTool(['read_concept', '1'])
  assert.match(read, /CONCEPT: sample \(ID: 1\)/)
  assert.match(read, /body of the concept/)
  assert.match(read, /#1 \[2\] other/)
  assert.doesNotMatch(read, /Tool Guard|GUARD/)
  assert.doesNotMatch(read, /↳ When:/)

  const tags = await runTool(['list_tags'])
  assert.match(tags, /TAG: alpha/)
  assert.doesNotMatch(tags, /plugin 记忆入库/)
  assert.doesNotMatch(tags, /plugin hint/)
})

test('search_keyword hides maintenance hints from the CLI output', async () => {
  const out = await runTool(['search_keyword', 'x'])
  assert.match(out, /Success\./)
  assert.doesNotMatch(out, /read_hook/)
})

test('the session id is optional and forwarded when present', async () => {
  const other = await runTool(['login'], {
    agent: { id: 'other-session', session: { header: { cwd: projectRepo } } },
  })
  assert.match(other, /session=other-session/)

  const none = await runTool(['login'], { agent: { session: { header: { cwd: projectRepo } } } })
  assert.match(none, /session=(?:\n|$)/)
})

test('every whitelisted normal command is accepted', async (t) => {
  for (const args of [
    ['recent'],
    ['search_keyword', 'x'],
    ['search_semantic', 'scene'],
    ['read_concept', '1'],
    ['list_tags'],
    ['create_concept', 'node'],
    ['update', 'node', 'content', '--append', 'more'],
    ['add', 'node', 'name', 'alias'],
    ['add', 'node', 'tag', 'Tag'],
    ['set', 'node', 'name', 'new'],
    ['set', 'node', 'when_to_read', 'when'],
    ['delete', 'node'],
    ['delete', 'node', 'name', 'alias'],
    ['delete', 'node', 'tag', 'Tag'],
    ['delete', 'node', 'when_to_read'],
  ]) {
    await t.test(args.join(' '), async () => {
      const out = await runTool(args)
      assert.equal(typeof out, 'string')
      assert.ok(out.length > 0)
    })
  }
})

test('the tool rejects the maintenance surface and malformed argument shapes', async (t) => {
  for (const [args, pattern] of [
    [[], /args must be a non-empty array/],
    [undefined, /args must be a non-empty array/],
    ['login', /args must be a non-empty array/],
    [['compile', '--target', 'x'], /Unknown command: compile/],
    [['audit'], /Unknown command: audit/],
    [['suggest_name', 'x'], /Unknown command: suggest_name/],
    [['read_hook', '1'], /Unknown command: read_hook/],
    [['batch'], /Unknown command: batch/],
    [['place', 'a', '--in', 'b'], /Unknown command: place/],
    [['cut', 'a', '--from', 'b'], /Unknown command: cut/],
    [['list_concepts'], /Unknown command: list_concepts/],
    [['kb', 'root'], /Unknown command: kb/],
    [['add', 'x'], /Invalid arguments for add/],
    [['add', 'x', 'inhibition', 'y'], /Invalid arguments for add/],
    [['set', 'x'], /Invalid arguments for set/],
    [['set', 'x', 'role', 'guard'], /Invalid arguments for set/],
    [['delete'], /Invalid arguments for delete/],
    [['delete', 'x', 'tool_guard'], /Invalid arguments for delete/],
    [['delete', 'x', 'activation-rule'], /Invalid arguments for delete/],
    [['delete', 'x', 'sensor_hook'], /Invalid arguments for delete/],
    [['delete', 'x', 'inhibition', 'y'], /Invalid arguments for delete/],
    [['delete', 'x', 'name'], /Invalid arguments for delete/],
    [['delete', 'x', 'tag'], /Invalid arguments for delete/],
    [['delete', 'x', 'when_to_read', 'v'], /Invalid arguments for delete/],
    [['delete', 'x', 'badkind'], /Invalid arguments for delete/],
    [['delete', '', 'name', 'v'], /Invalid arguments for delete/],
  ]) {
    const label = args === undefined ? '(missing args)' : JSON.stringify(args)
    await t.test(label, async () => {
      await assert.rejects(
        () => tool.execute(args === undefined ? {} : { args }, exec()),
        pattern,
      )
    })
  }
})

test('CLI failures reject with the sanitised output', async () => {
  await assert.rejects(() => runTool(['search_keyword', 'FAIL']), (error) => {
    assert.match(error.message, /horon exited with code 1/)
    assert.match(error.message, /STUB_FAIL/)
    return true
  })
})

test('arguments are spawned without shell interpretation', async () => {
  const marker = path.join(await tempDir('dsh-horon-shell-marker-'), 'touched')
  const out = await runTool(['search_keyword', `$(touch ${marker})`])
  assert.match(out, /Success\./)
  assert.ok(!fs.existsSync(marker), 'a shell would have created the marker file')
})

test('project root, open, read, check read the repo knowledge base', async () => {
  const root = await runTool(['project', 'root'])
  assert.match(root, /# 项目索引/)
  assert.match(root, /auth：登录相关/)

  const open = await runTool(['project', 'open', 'auth'])
  assert.match(open, /=== auth\/index\.md ===/)
  assert.match(open, /login：登录叶子/)

  const read = await runTool(['project', 'read', 'auth/login'])
  assert.match(read, /=== auth\/login\.md ===/)
  assert.match(read, /login flow/)

  const byPath = await runTool(['project', 'read', '--path', 'src/auth/login.js'])
  assert.match(byPath, /=== auth\/login\.md ===/)
  assert.match(byPath, /login flow/)

  const check = await runTool(['project', 'check'])
  assert.match(check, /- index\.md：\d+ \/ 300 字（正常）/)
  assert.match(check, /- auth\/login\.md：\d+ \/ 1500 字（正常）/)
  assert.match(check, /- auth\/long\.md：\d+ \/ 1500 字（超限（偏长，建议压缩））/)
})

test('project root reports an uninitialised repository', async () => {
  const empty = await tempDir('dsh-horon-empty-repo-')
  const out = await runTool(['project', 'root'], {
    agent: { id: 'test-agent', session: { header: { cwd: empty } } },
  })
  assert.match(out, /当前项目尚未初始化 docs\/horon\/index\.md/)
})

test('project miss records the miss locally', async () => {
  const out = await runTool([
    'project',
    'miss',
    '--query',
    'q',
    '--walked',
    'a',
    'b',
    '--found',
    'src/auth/login.js,src/auth/long.md',
  ])
  assert.match(out, /已本地记录未命中：q/)
  const logFile = path.join(dataDir, 'local', 'project-miss.jsonl')
  assert.ok(fs.existsSync(logFile), 'the miss log is written under the temp local dir')
  const record = JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split('\n').at(-1))
  assert.equal(record.query, 'q')
  assert.equal(record.walked, 'a b')
  assert.deepEqual(record.found, ['src/auth/login.js', 'src/auth/long.md'])
  assert.equal(record.cwd, projectRepo)
  assert.equal(record.repoRoot, projectRepo)
  assert.equal(record.mainRoot, projectRepo)
  assert.equal(record.projectDir, 'docs/horon')
  assert.match(record.time, /^\d{4}-\d{2}-\d{2}T/)
})

test('project rejects missing cwd and malformed invocations', async (t) => {
  for (const [name, args, overrides, pattern] of [
    [
      'missing cwd',
      ['project', 'root'],
      { agent: { id: 'test-agent', session: { header: {} } } },
      /requires the session working directory/,
    ],
    [
      'missing agent',
      ['project', 'root'],
      { agent: undefined },
      /requires the session working directory/,
    ],
    ['no subcommand', ['project'], {}, /horon project exited with code 2/],
    ['unknown subcommand', ['project', 'kb', 'root'], {}, /未知命令：kb/],
    ['open without a domain', ['project', 'open'], {}, /请提供至少 1 个领域名/],
    ['open too many domains', ['project', 'open', 'a', 'b', 'c', 'd'], {}, /每次最多打开 3 个领域/],
    ['read without a leaf', ['project', 'read'], {}, /请提供至少 1 个叶子路径/],
    ['read too many leaves', ['project', 'read', 'a', 'b', 'c', 'd'], {}, /每次最多读取 3 个叶子/],
    ['read --path without a value', ['project', 'read', '--path'], {}, /请为 --path 提供文件路径/],
    ['read --path traversal', ['project', 'read', '--path', '../escape'], {}, /非法路径/],
    ['read --path absolute', ['project', 'read', '--path', '/etc/passwd'], {}, /非法路径/],
    ['miss without a query', ['project', 'miss'], {}, /请提供 --query/],
  ]) {
    await t.test(name, async () => {
      await assert.rejects(() => tool.execute({ args }, { agent: { id: 'test-agent', session: { header: { cwd: projectRepo } } }, ...overrides }), pattern)
    })
  }
})

test('project open and read report unsafe segments as text instead of escaping the repo', async () => {
  const open = await runTool(['project', 'open', '../x'])
  assert.match(open, /非法领域名：\.\.\/x/)
  const read = await runTool(['project', 'read', '../escape'])
  assert.match(read, /非法叶子路径：\.\.\/escape/)
})

// `project` also depends on the session cwd being a string header field; the helper above
// exercises both an empty header and a missing agent.
assert.ok(plugin.sections.length === 1, 'the memory policy section is mounted')
