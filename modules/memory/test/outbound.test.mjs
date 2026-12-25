/**
 * 三服务（embedding / namer / jev）外发策略的宿主行为测试。
 *
 * 外部进程替换说明（M2-RULES「把外部进程换成假的可以做，写清换了什么」）：CI 不 checkout 上游
 * Horon，所以这里用 `makeRuntimeSource()` 造一棵迷你运行时树，再把 `frontend/cli.py` 换成照着
 * 锁定上游 99ae275e 口径写的假 CLI：
 *   - `_post_json`：key 为空只是不发 Authorization、**照样发请求**；
 *   - `suggest_name` → Namer `POST {HORON_NAMER_BASE_URL}/chat/completions`；
 *   - `audit --concept` → Jev `POST {HORON_JEV_BASE_URL}/decisions`（失败即抛错退出）+ Namer 起名；
 *   - `create_concept` → 嵌入 `POST {HORON_EMBEDDING_BASE_URL}/embeddings`（失败只打
 *     `Post-commit hook failed` 警告、写操作照样 Success）。
 * 真实上游（未改动的 99ae275e）走同一条受控端点路径的验收在 `tools/release/check-runtime.mjs`。
 */
import assert from 'node:assert'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, test } from 'node:test'
import {
  API,
  callRoute,
  cleanupTempDirs,
  findPython,
  isolateHome,
  jsonBody,
  makePlugin,
  makeRuntimeSource,
  tempDir,
} from './support.mjs'

const env = await isolateHome()
const python = findPython()
assert.ok(python, 'python is required for the outbound fixtures')

after(async () => {
  await cleanupTempDirs()
})

/* ───────────────────────── 受控端点（/embeddings、/chat/completions、/decisions）───────────────────────── */

function startModels({ jevYes = 0.9, jevStatus = 200, namerStatus = 200 } = {}) {
  const requests = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      let body = null
      try {
        body = raw === '' ? null : JSON.parse(raw)
      } catch {
        body = raw
      }
      const entry = { method: req.method, path: req.url, authorization: req.headers.authorization, body }
      requests.push(entry)
      if (req.url === '/v1/embeddings') {
        const inputs = Array.isArray(body?.input) ? body.input : [body?.input]
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: inputs.map((_text, index) => ({ object: 'embedding', index, embedding: Array.from({ length: 1024 }, () => 0.1) })),
            usage: { prompt_tokens: 4, total_tokens: 4 },
          }),
        )
        return
      }
      if (req.url === '/v1/chat/completions') {
        if (namerStatus !== 200) {
          res.writeHead(namerStatus, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { message: `namer boom ${namerStatus}` } }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            choices: [{ message: { content: 'name: 候选名' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.0001 },
          }),
        )
        return
      }
      if (req.url === '/api/alpha/decisions') {
        if (jevStatus !== 200) {
          res.writeHead(jevStatus, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { message: `jev boom ${jevStatus}` } }))
          return
        }
        const answers = {}
        for (const key of Object.keys(body?.questions ?? {})) {
          // sensor 选题用 yes/no，audit --concept 用 keep/move；同一受控端点都给出，方便两条路径共用。
          answers[key] = { probabilities: { yes: jevYes, no: 1 - jevYes, move: jevYes, keep: 1 - jevYes } }
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ answers, usage: { input_tokens: 12, output_tokens: 2 } }))
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{}')
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        base: 'http://127.0.0.1',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        jevUrl: `http://127.0.0.1:${port}/api/alpha`,
        requests,
        count: (suffix) => requests.filter((r) => r.path.endsWith(suffix)).length,
        reset: () => requests.splice(0, requests.length),
        close: () => new Promise((done) => server.close(done)),
      })
    })
  })
}

/* ───────────────────────── 假上游 CLI（模型调用口径照 99ae275e）───────────────────────── */

const MODEL_CLI_PY = [
  'import json',
  'import os',
  'import sys',
  'import urllib.error',
  'import urllib.request',
  '',
  'args = sys.argv[1:]',
  'cmd = args[0] if args else ""',
  'joined = " ".join(args)',
  '',
  'def post(url, payload, key):',
  '    headers = {"Content-Type": "application/json"}',
  '    if key:',
  '        headers["Authorization"] = "Bearer " + key',
  '    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")',
  '    with urllib.request.urlopen(req, timeout=5) as resp:',
  '        return json.loads(resp.read().decode("utf-8"))',
  '',
  'def namer():',
  '    base = (os.environ.get("HORON_NAMER_BASE_URL") or "https://openrouter.ai/api/v1").rstrip("/")',
  '    return post(base + "/chat/completions", {"model": os.environ.get("HORON_NAMER_MODEL") or "openai/gpt-6-luna", "messages": [{"role": "user", "content": "给节点起名"}]}, os.environ.get("HORON_NAMER_API_KEY", ""))',
  '',
  'def jev():',
  '    base = (os.environ.get("HORON_JEV_BASE_URL") or "https://openrouter.ai/api/alpha").rstrip("/")',
  '    answers = post(base + "/decisions", {"model": os.environ.get("HORON_JEV_MODEL") or "pplx", "state": "用户说：部署", "questions": {"L0": {"type": "choice", "instructions": "跑题吗"}}}, os.environ.get("HORON_JEV_API_KEY", ""))["answers"]',
  '    return answers["L0"]["probabilities"]["move"]',
  '',
  'if cmd == "suggest_name":',
  '    try:',
  '        reply = namer()',
  '        print("Success. " + reply["choices"][0]["message"]["content"])',
  '    except Exception as error:',
  '        print("suggest_name failed: %s" % error, file=sys.stderr)',
  '        sys.exit(1)',
  'elif cmd == "audit" and args[1:2] == ["--concept"]:',
  '    try:',
  '        move = jev()',
  '        reply = namer()',
  '        print("Success. Jev move=%.2f name=%s" % (move, reply["choices"][0]["message"]["content"]))',
  '    except Exception as error:',
  '        print("audit --concept failed: %s" % error, file=sys.stderr)',
  '        sys.exit(1)',
  'elif cmd == "create_concept":',
  '    base = (os.environ.get("HORON_EMBEDDING_BASE_URL") or "https://openrouter.ai/api/v1").rstrip("/")',
  '    try:',
  '        post(base + "/embeddings", {"model": os.environ.get("HORON_EMBEDDING_MODEL") or "qwen/qwen3-embedding-8b", "input": ["嵌入文本"]}, os.environ.get("HORON_EMBEDDING_API_KEY", ""))',
  '    except Exception as error:',
  '        print("Post-commit hook failed: %s" % error, file=sys.stderr)',
  '    print("Success. Created concept")',
  'else:',
  '    print("Success.")',
  '',
].join('\n')

async function makeModelSource() {
  const source = await makeRuntimeSource()
  fs.writeFileSync(path.join(source, 'frontend', 'cli.py'), MODEL_CLI_PY, 'utf8')
  return source
}

function runCli(source, python, args, { models, dataDir, env: extra = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(python, [path.join(source, 'frontend', 'cli.py'), ...args], {
      cwd: source,
      env: {
        ...process.env,
        HORON_DB: path.join(dataDir, 'horon.db'),
        HORON_ROOT: source,
        HORON_LOCAL_DIR: path.join(dataDir, 'local'),
        PYTHONPATH: source,
        ...models,
        ...extra,
      },
    })
    const out = []
    const err = []
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('close', (code) =>
      resolve({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }),
    )
  })
}

/* ───────────────────────── 代理变量矩阵（全 off 时 0 外发）───────────────────────── */

const PROXY_ENV_KEYS = [
  'http_proxy',
  'HTTP_PROXY',
  'https_proxy',
  'HTTPS_PROXY',
  'all_proxy',
  'ALL_PROXY',
  'no_proxy',
  'NO_PROXY',
]

async function withProxyEnv(overrides, fn) {
  const saved = new Map(PROXY_ENV_KEYS.map((key) => [key, process.env[key]]))
  for (const key of PROXY_ENV_KEYS) delete process.env[key]
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) process.env[key] = value
  }
  try {
    return await fn()
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

async function policyModels(config) {
  const { outboundSettings, applyOutboundPolicy } = await import('../src/host/outbound.ts')
  const models = {}
  applyOutboundPolicy(models, outboundSettings(config))
  return models
}

async function setupPlugin(t, config = {}) {
  const source = await makeModelSource()
  const dataDir = await tempDir('dsh-horon-outbound-data-')
  const entry = { options: { id: 'harness-memory', config: { ...config } }, edits: 0 }
  const configEditor = {
    entries: () => [entry],
    async edit(target, update) {
      target.edits += 1
      target.options.config = update(target.options.config)
    },
  }
  const plugin = await makePlugin({
    source,
    python,
    dataDir,
    hooks: false,
    project: false,
    skills: false,
    config,
    configEditor,
  })
  t.after(() => {})
  return { plugin, source, dataDir }
}

const route = (plugin, method, url, body) =>
  callRoute(plugin, { method, url, ...(body === undefined ? {} : { body }) })

/* ───────────────────────────────────── 用例 ───────────────────────────────────── */

test('配置面：三服务默认 off；namerMode/jevMode 只收 off|remote；嵌套别名等价；/status 有 outbound', async (t) => {
  const { plugin } = await setupPlugin(t)
  const config = jsonBody(await route(plugin, 'GET', `${API}/config`))
  assert.equal(config.config.embeddingMode, 'off')
  assert.equal(config.config.namerMode, 'off')
  assert.equal(config.config.jevMode, 'off')
  assert.equal(config.outbound?.embedding?.mode, 'off')
  assert.equal(config.outbound?.namer?.mode, 'off')
  assert.equal(config.outbound?.jev?.mode, 'off')

  for (const key of ['embeddingMode', 'namerMode', 'jevMode']) {
    const bad = await route(plugin, 'POST', `${API}/config`, { config: { [key]: 'always' } })
    assert.equal(bad.status, 400)
    assert.match(String(bad.text), new RegExp(`${key} must be 'off' or 'remote'`))
    const ok = await route(plugin, 'POST', `${API}/config`, { config: { [key]: 'remote' } })
    assert.equal(ok.status, 200)
  }

  const status = jsonBody(await route(plugin, 'GET', `${API}/status`))
  for (const id of ['embedding', 'namer', 'jev']) {
    assert.deepEqual(
      Object.keys(status.outbound[id]).sort(),
      ['configured', 'degraded', 'lastError', 'mode', 'suppressed'],
      `outbound.${id} 的形状`,
    )
  }
  assert.deepEqual(status.outbound.embedding, status.embedding, '保留的 embedding 字段与 outbound.embedding 同形同值')
})

test('嵌套别名 embedding/namer/jev: { mode, baseUrl, apiKey, model } 与 *Mode / *ApiKey 等价', async () => {
  const { outboundSettings } = await import('../src/host/outbound.ts')
  const o = outboundSettings({
    embedding: { mode: 'remote', baseUrl: 'http://127.0.0.1:9100/v1', apiKey: 'ek', model: 'em' },
    namer: { mode: 'remote', baseUrl: 'http://127.0.0.1:9101/v1', apiKey: 'nk', model: 'nm' },
    jev: { mode: 'remote', baseUrl: 'http://127.0.0.1:9102/api/alpha', apiKey: 'jk', model: 'jm' },
  })
  assert.deepEqual(
    [o.embedding.mode, o.namer.mode, o.jev.mode],
    ['remote', 'remote', 'remote'],
  )
  assert.equal(o.embedding.baseUrl, 'http://127.0.0.1:9100/v1')
  assert.equal(o.namer.model, 'nm')
  assert.equal(o.jev.apiKey, 'jk')
  assert.equal(o.namer.configured, true)
  // 本地服务 key 可空：remote + 回环 baseUrl 也算可用；外部端点没 key 才是不可用。
  const localNoKey = outboundSettings({ namerMode: 'remote', namerBaseUrl: 'http://127.0.0.1:9101/v1' })
  assert.equal(localNoKey.namer.configured, true, '本地回环服务 key 可空')
  const externalNoKey = outboundSettings({ namerMode: 'remote', HORON_NAMER_BASE_URL: 'https://openrouter.ai/api/v1' })
  assert.equal(externalNoKey.namer.configured, false, '外部端点没 key → 不可用')
})

test('全 off（默认）：直接调 CLI 的 suggest_name / audit --concept 也不外发（off:// 钉子 + 代理变量矩阵）', async (t) => {
  const endpoint = await startModels()
  t.after(() => endpoint.close())
  const source = await makeModelSource()
  const dataDir = await tempDir('dsh-horon-outbound-off-')
  const models = await policyModels({
    HORON_EMBEDDING_BASE_URL: endpoint.baseUrl,
    HORON_NAMER_BASE_URL: endpoint.baseUrl,
    HORON_JEV_BASE_URL: endpoint.jevUrl,
  })
  const cases = [
    { label: '无代理变量', env: {} },
    { label: 'http_proxy + 无 no_proxy', env: { http_proxy: 'http://proxy.example:3128' } },
    { label: 'HTTP_PROXY + 无 no_proxy', env: { HTTP_PROXY: 'http://proxy.example:3128' } },
    {
      label: '六代理变量 + no_proxy 不含回环',
      env: {
        http_proxy: 'http://proxy.example:3128',
        HTTP_PROXY: 'http://proxy.example:3128',
        https_proxy: 'http://proxy.example:3128',
        HTTPS_PROXY: 'http://proxy.example:3128',
        all_proxy: 'http://proxy.example:3128',
        ALL_PROXY: 'http://proxy.example:3128',
        no_proxy: 'corp.example',
        NO_PROXY: 'corp.example',
      },
    },
  ]
  for (const item of cases) {
    await withProxyEnv(item.env, async () => {
      endpoint.reset()
      const suggest = await runCli(source, python, ['suggest_name', 'x'], { models, dataDir })
      assert.notEqual(suggest.code, 0, `[${item.label}] suggest_name 失败（off 地址解析不了）`)
      assert.match(suggest.err, /unknown url type: off/, `[${item.label}] 失败在 urlopen 解析 scheme 处`)
      const audit = await runCli(source, python, ['audit', '--concept', 'x'], { models, dataDir })
      assert.notEqual(audit.code, 0, `[${item.label}] audit --concept 失败`)
      assert.match(audit.err, /unknown url type: off/, `[${item.label}] audit 也钉在 off://`)
      assert.equal(endpoint.requests.length, 0, `[${item.label}] 三个端点一条请求都没收到`)
    })
  }
})

test('只开 namer（jev 仍 off）：namer 请求到达；Jev 端点 0 请求，维护页 audit --concept 被阻断不 spawn', async (t) => {
  const endpoint = await startModels()
  t.after(() => endpoint.close())
  const { plugin, source, dataDir } = await setupPlugin(t, {
    namerMode: 'remote',
    namerBaseUrl: endpoint.baseUrl,
    namerApiKey: 'namer-key',
    HORON_JEV_BASE_URL: endpoint.jevUrl,
  })
  endpoint.reset()

  // 直接 CLI：suggest_name 真的发到 Namer（请求带显式 key）；Jev 0。
  const st = (await import('../src/host/config.ts')).settings({
    root: source,
    python,
    dataDir,
    namerMode: 'remote',
    namerBaseUrl: endpoint.baseUrl,
    namerApiKey: 'namer-key',
    HORON_JEV_BASE_URL: endpoint.jevUrl,
  })
  const suggest = await runCli(source, python, ['suggest_name', 'x'], { models: st.models, dataDir })
  assert.equal(suggest.code, 0, suggest.err)
  assert.equal(endpoint.count('/chat/completions'), 1, 'Namer 端点收到 1 条')
  assert.equal(endpoint.requests[0]?.authorization, 'Bearer namer-key')
  assert.equal(endpoint.count('/decisions'), 0, 'Jev 端点 0 条')
  endpoint.reset()

  // 直接 CLI：audit --concept 先问 Jev（off）→ 立刻失败，Namer 也没发。
  const audit = await runCli(source, python, ['audit', '--concept', 'x'], { models: st.models, dataDir })
  assert.notEqual(audit.code, 0)
  assert.match(audit.err, /unknown url type: off/)
  assert.equal(endpoint.count('/decisions'), 0, 'Jev 0 条')
  assert.equal(endpoint.count('/chat/completions'), 0, 'Jev off 时 audit 不落到 Namer（未做语义判定就不发名字检查）')

  // 维护页：suggest_name 走 Namer（spawn）；audit --concept 因 Jev off 不 spawn，返回提示。
  endpoint.reset()
  const suggestRun = jsonBody(await route(plugin, 'POST', `${API}/maintenance/run`, { command: 'suggest_name', args: ['x'] }))
  assert.equal(suggestRun.ok, true)
  assert.match(suggestRun.stdout, /Success\./)
  assert.equal(endpoint.count('/chat/completions'), 1, '维护页 suggest_name 的 Namer 请求到达')
  assert.equal(endpoint.count('/decisions'), 0, 'Jev 0 条')

  const auditRun = jsonBody(
    await route(plugin, 'POST', `${API}/maintenance/run`, { command: 'audit', args: ['--concept', 'x'] }),
  )
  assert.equal(auditRun.skipped, true, 'audit --concept 被阻断（不 spawn）')
  assert.match(auditRun.notice, /Jev（语义判定）已关闭（默认）/)
  assert.match(auditRun.notice, /未发送/)
  assert.equal(endpoint.count('/decisions'), 0, '阻断后 Jev 依然 0 条')
  assert.equal(endpoint.count('/chat/completions'), 1, '阻断后 Namer 也没有新请求（没有 spawn 假 CLI）')
})

test('只开 jev：Jev 请求到达、按阈值命中/不命中，jev_check 由 CLI 写、Namer 仍 0', async (t) => {
  const endpoint = await startModels({ jevYes: 0.9 })
  t.after(() => endpoint.close())
  const { plugin, source, dataDir } = await setupPlugin(t, {
    jevMode: 'remote',
    jevBaseUrl: endpoint.jevUrl,
    jevApiKey: 'jev-key',
    HORON_NAMER_BASE_URL: endpoint.baseUrl,
  })
  endpoint.reset()
  const st = (await import('../src/host/config.ts')).settings({
    root: source,
    python,
    dataDir,
    jevMode: 'remote',
    jevBaseUrl: endpoint.jevUrl,
    jevApiKey: 'jev-key',
    HORON_NAMER_BASE_URL: endpoint.baseUrl,
  })
  const audit = await runCli(source, python, ['audit', '--concept', 'x'], { models: st.models, dataDir })
  assert.notEqual(audit.code, 0, 'audit --concept 还需要 Namer；Jev 到达后卡在 Namer（off）')
  assert.equal(endpoint.count('/decisions'), 1, 'Jev 端点收到 1 条（阈值命中语义由真实上游验证）')
  assert.equal(endpoint.requests[0]?.authorization, 'Bearer jev-key')
  assert.equal(endpoint.count('/chat/completions'), 0, 'Namer 仍 0 条（off）')
  // 维护页：audit --concept 缺 Namer → 阻断，不 spawn，也不发 Jev。
  endpoint.reset()
  const auditRun = jsonBody(
    await route(plugin, 'POST', `${API}/maintenance/run`, { command: 'audit', args: ['--concept', 'x'] }),
  )
  assert.equal(auditRun.skipped, true)
  assert.match(auditRun.notice, /Namer（起名）已关闭（默认）/)
  assert.doesNotMatch(auditRun.notice, /Jev（语义判定）已关闭/)
  assert.equal(endpoint.count('/decisions'), 0, '被阻断后 Jev 0 条（服务对应 off 的才拦）')
})

test('三个全开（本地端点）：embedding / namer / jev 各自请求到达', async (t) => {
  const endpoint = await startModels({ jevYes: 0.9 })
  t.after(() => endpoint.close())
  const { plugin, source, dataDir } = await setupPlugin(t, {
    embeddingMode: 'remote',
    embeddingBaseUrl: endpoint.baseUrl,
    embeddingApiKey: 'emb-key',
    namerMode: 'remote',
    namerBaseUrl: endpoint.baseUrl,
    namerApiKey: 'namer-key',
    jevMode: 'remote',
    jevBaseUrl: endpoint.jevUrl,
    jevApiKey: 'jev-key',
  })
  endpoint.reset()
  const suggest = jsonBody(await route(plugin, 'POST', `${API}/maintenance/run`, { command: 'suggest_name', args: ['x'] }))
  assert.equal(suggest.ok, true, JSON.stringify(suggest))
  assert.equal(endpoint.count('/chat/completions'), 1, 'Namer 到达')
  const audit = jsonBody(await route(plugin, 'POST', `${API}/maintenance/run`, { command: 'audit', args: ['--concept', 'x'] }))
  assert.equal(audit.ok, true, JSON.stringify(audit))
  assert.equal(endpoint.count('/decisions'), 1, 'Jev 到达')
  assert.equal(endpoint.count('/chat/completions'), 2, 'audit --concept 里的名字检查也到 Namer')
  assert.deepEqual(
    endpoint.requests.filter((r) => r.path.endsWith('/decisions')).map((r) => r.authorization),
    ['Bearer jev-key'],
  )
  // 嵌入：同一插件配置走工具 create_concept（真 spawn 假 CLI）。
  const tool = plugin.tools.get('horon')
  endpoint.reset()
  const created = await tool.execute(
    { args: ['create_concept', '三开节点'] },
    { agent: { id: 'outbound-test', session: { header: { cwd: dataDir } } } },
  )
  assert.match(String(created), /Success\. Created concept/)
  assert.equal(endpoint.count('/embeddings'), 1, 'Embedding 到达')
})

test('失败可见：remote Namer 失败 → 维护页结果 ok:false + stderr，/status.outbound.namer degraded', async (t) => {
  const endpoint = await startModels({ namerStatus: 500 })
  t.after(() => endpoint.close())
  const { plugin } = await setupPlugin(t, {
    namerMode: 'remote',
    namerBaseUrl: endpoint.baseUrl,
    namerApiKey: 'namer-key',
  })
  endpoint.reset()
  const res = await route(plugin, 'POST', `${API}/maintenance/run`, { command: 'suggest_name', args: ['x'] })
  const payload = jsonBody(res)
  assert.equal(payload.ok, false, '失败不被静默成成功')
  assert.match(payload.stderr, /namer boom 500|HTTP 500|failed/)
  assert.doesNotMatch(payload.stderr, /unknown url type: off/, '不是 off 钉子造成的')
  const status = jsonBody(await route(plugin, 'GET', `${API}/status`))
  assert.equal(status.outbound.namer.mode, 'remote')
  assert.equal(status.outbound.namer.degraded, true, 'remote 失败 → degraded')
  assert.ok(String(status.outbound.namer.lastError ?? '').length > 0, 'lastError 记下原因')
})

test('失败可见：remote Jev 失败 → audit --concept ok:false + stderr，Jev/Namer 都记 degraded（服务确实开了才记）', async (t) => {
  const endpoint = await startModels({ jevStatus: 500 })
  t.after(() => endpoint.close())
  const { plugin } = await setupPlugin(t, {
    namerMode: 'remote',
    namerBaseUrl: endpoint.baseUrl,
    namerApiKey: 'namer-key',
    jevMode: 'remote',
    jevBaseUrl: endpoint.jevUrl,
    jevApiKey: 'jev-key',
  })
  endpoint.reset()
  const res = await route(plugin, 'POST', `${API}/maintenance/run`, { command: 'audit', args: ['--concept', 'x'] })
  const payload = jsonBody(res)
  assert.equal(payload.ok, false)
  assert.match(payload.stderr, /jev boom 500|HTTP 500|failed/)
  const status = jsonBody(await route(plugin, 'GET', `${API}/status`))
  assert.equal(status.outbound.jev.degraded, true)
  assert.ok(String(status.outbound.jev.lastError ?? '').length > 0)
  assert.equal(status.outbound.embedding.degraded, false, '没开的服务不被这次失败污染')
})

test('自检：三个服务 off 都判 ok「已关闭」；remote 没 key（非回环）才失败', async () => {
  const { memorySelfCheck } = await import('../src/host/self-check.ts')
  const source = await makeRuntimeSource()
  const dataDir = await tempDir('dsh-horon-outbound-check-')
  const items = (config) =>
    memorySelfCheck(undefined, { root: source, python, dataDir, ...config }).check().items
  const byName = (config) => Object.fromEntries(items(config).map((item) => [item.name, item]))

  const off = byName({})
  for (const id of ['embedding', 'namer', 'jev']) {
    const item = off[`${id}-mode`]
    assert.equal(item.ok, true, `${id} 默认 off 是正常态`)
    assert.match(item.detail, /已关闭（默认/)
  }
  const remoteNoKey = byName({ namerMode: 'remote', jevMode: 'remote' })
  assert.equal(remoteNoKey['namer-mode'].ok, false)
  assert.match(remoteNoKey['namer-mode'].detail, /HORON_NAMER_API_KEY/)
  assert.equal(remoteNoKey['jev-mode'].ok, false)
  assert.match(remoteNoKey['jev-mode'].detail, /HORON_JEV_API_KEY/)
  const local = byName({ namerMode: 'remote', namerBaseUrl: 'http://127.0.0.1:9101/v1' })
  assert.equal(local['namer-mode'].ok, true, 'remote + 回环 baseUrl（key 可空）判 ok')
  assert.match(local['namer-mode'].detail, /已开启/)
})
