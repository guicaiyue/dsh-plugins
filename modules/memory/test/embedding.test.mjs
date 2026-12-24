/**
 * 嵌入（向量）外发策略的宿主行为测试。
 *
 * 外部进程替换说明（M2-RULES「把外部进程换成假的可以做，写清换了什么」）：CI 不 checkout 上游
 * Horon（`modules/memory/horon-src/` 是发布生成物），所以这里不起真实上游，而是写一份**照着
 * 锁定上游 99ae275e 实现的迷你 CLI**（`makeFakeUpstream`）。它复刻的三条口径逐条对应上游源码：
 *   - `.env` 读法 = `backend/env_file.py::load_env` 的 `load_dotenv(override=False)`
 *     → 这里用 `os.environ.setdefault`（进程 env 里已有（**空串也算**）就不读文件）；
 *   - 请求口径 = `backend/llm.py:199-219` 的 `_post_json`：key 为空只是不发 Authorization 头，
 *     **请求照样发**（不是「没 key 就先抛错」）；
 *   - 写库 + 失败口径 = `backend/embedding.py::sync_embeddings` 写 sqlite `concept_embeddings`、
 *     `backend/_db_common.py:210-220` 把钩子异常吞成 `Post-commit hook failed: …` warning，
 *     写操作照样 `Success.`。
 * 真实上游（未改动的 99ae275e）走同一条受控端点路径的验收在
 * `tools/release/check-runtime.mjs`（真实 venv + 真实 sqlite + 装好的包）。
 */
import assert from 'node:assert'
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import http from 'node:http'
import fs from 'node:fs'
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
  tempDir,
} from './support.mjs'

const env = await isolateHome()
const python = findPython()
assert.ok(python, 'python is required for the embedding fixtures')

after(async () => {
  await cleanupTempDirs()
})

/** off 模式钉住的地址（与 `src/host/embedding.ts` 的 `OFF_BASE_URL` 同值，故意重复钉住）。 */
const OFF_BASE_URL = 'http://127.0.0.1:1'

/* ───────────────────────── 受控局部端点（OpenAI 兼容 /embeddings）───────────────────────── */

/** 确定性单位向量：同一段文本 → 同一向量（语义检索在 fake CLI 里靠它算余弦）。 */
function vectorFor(text) {
  const seed = crypto.createHash('sha256').update(String(text)).digest()
  const out = []
  for (let i = 0; i < 1024; i += 1) out.push(((seed[i % seed.length] * (i + 1)) % 251) / 251 - 0.5)
  return out
}

async function startEmbeddings() {
  const requests = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      let body = undefined
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        body = undefined
      }
      requests.push({ url: req.url, authorization: req.headers.authorization ?? null, body })
      const inputs = Array.isArray(body?.input) ? body.input : []
      const reply = {
        object: 'list',
        data: inputs.map((text, index) => ({ object: 'embedding', index, embedding: vectorFor(text) })),
        model: body?.model ?? 'qwen/qwen3-embedding-8b',
        usage: { prompt_tokens: Math.max(1, inputs.length), total_tokens: Math.max(1, inputs.length), cost: 0 },
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(reply))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    count: () => requests.length,
    reset: () => {
      requests.length = 0
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

/* ───────────────────────────── 假上游（复刻锁定 commit 的口径）───────────────────────────── */

const FAKE_CLI = `import json
import math
import os
import sqlite3
import struct
import sys
import urllib.error
import urllib.request

ENV_LOG = os.environ.get("HORON_TEST_ENV_LOG", "")
ROOT = os.environ.get("HORON_ROOT", "")
DB_PATH = os.environ.get("HORON_DB", "")
DEFAULT_MODEL = "qwen/qwen3-embedding-8b"
DEFAULT_DIMENSIONS = 1024


def load_env_file():
    """backend/env_file.py::load_env -> load_dotenv(override=False)：env 里已有就不覆盖（空串也算）。"""
    path = os.path.join(ROOT, ".env")
    if not os.path.exists(path):
        return
    with open(path, "r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            if key.startswith("export "):
                key = key[len("export "):].strip()
            if key and key not in os.environ:
                os.environ[key] = value.strip()


def record_env(args):
    if not ENV_LOG:
        return
    with open(ENV_LOG, "a", encoding="utf-8") as fh:
        fh.write(json.dumps({
            "argv": args,
            "base": os.environ.get("HORON_EMBEDDING_BASE_URL", ""),
            "embedding_key": os.environ.get("HORON_EMBEDDING_API_KEY", ""),
            "openrouter_key": os.environ.get("OPENROUTER_API_KEY", ""),
        }, ensure_ascii=False) + "\\n")


def connect():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("CREATE TABLE IF NOT EXISTS concepts (id INTEGER PRIMARY KEY AUTOINCREMENT,"
                 " name TEXT UNIQUE, role TEXT, when_to_read TEXT, content TEXT)")
    conn.execute("CREATE TABLE IF NOT EXISTS concept_embeddings (concept_id INTEGER PRIMARY KEY,"
                 " embedding BLOB, embedding_model TEXT, updated_at TEXT)")
    return conn


def embedding_model():
    return os.environ.get("HORON_EMBEDDING_MODEL", "").strip() or DEFAULT_MODEL


def embedding_dimensions():
    raw = os.environ.get("HORON_EMBEDDING_DIMENSIONS", "").strip()
    if not raw:
        return DEFAULT_DIMENSIONS if embedding_model() == DEFAULT_MODEL else None
    if not raw.isdigit() or int(raw) <= 0:
        raise RuntimeError("HORON_EMBEDDING_DIMENSIONS=%r 要写成正整数" % raw)
    return int(raw)


def post_embeddings(text):
    """backend/llm.py::_post_json 的口径：key 为空只是不发 Authorization，请求照发。"""
    base = os.environ.get("HORON_EMBEDDING_BASE_URL", "").rstrip("/")
    payload = {"model": embedding_model(), "input": [text]}
    dimensions = embedding_dimensions()
    if dimensions is not None:
        payload["dimensions"] = dimensions
    headers = {"Content-Type": "application/json", "User-Agent": "horon"}
    key = os.environ.get("HORON_EMBEDDING_API_KEY", "").strip()
    if key:
        headers["Authorization"] = "Bearer " + key
    request = urllib.request.Request(
        base + "/embeddings",
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            reply = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise RuntimeError("HTTP %d from %s: %s" % (exc.code, base, exc.read().decode("utf-8", "replace")))
    vector = reply["data"][0]["embedding"]
    norm = math.sqrt(sum(float(x) * float(x) for x in vector)) or 1.0
    return [float(x) / norm for x in vector]


def sync_single(conn, concept_id, text):
    """backend/embedding.py::sync_embeddings 的写库口径。"""
    vector = post_embeddings(text)
    blob = struct.pack("<%df" % len(vector), *vector)
    with conn:
        conn.execute(
            "INSERT INTO concept_embeddings (concept_id, embedding, embedding_model, updated_at)"
            " VALUES (?, ?, ?, ?)"
            " ON CONFLICT(concept_id) DO UPDATE SET embedding=excluded.embedding,"
            " embedding_model=excluded.embedding_model, updated_at=excluded.updated_at",
            (concept_id, blob, embedding_model(), "2026-12-24T00:00:00+00:00"),
        )
    return True


def run_hook(fn):
    """backend/_db_common.py:210-220：钩子失败只 warning，写操作照样成功。"""
    try:
        fn()
    except Exception as exc:  # noqa: BLE001 - 上游也是这么吞的
        sys.stderr.write("Post-commit hook failed: %s\\n" % exc)
        sys.stderr.flush()


def main():
    load_env_file()
    args = sys.argv[1:]
    record_env(args)
    command = args[0] if args else ""
    conn = connect()
    if command == "create_concept" and len(args) > 1:
        name = args[1]
        when_to_read = ""
        content = ""
        index = 2
        while index < len(args):
            if args[index] == "--when-to-read" and index + 1 < len(args):
                when_to_read = args[index + 1]
                index += 2
            elif args[index] == "--content" and index + 1 < len(args):
                content = args[index + 1]
                index += 2
            else:
                index += 1
        with conn:
            existing = conn.execute("SELECT id FROM concepts WHERE name = ?", (name,)).fetchone()
            if existing:
                concept_id = existing[0]
            else:
                cursor = conn.execute(
                    "INSERT INTO concepts (name, role, when_to_read, content) VALUES (?, 'plain', ?, ?)",
                    (name, when_to_read, content),
                )
                concept_id = cursor.lastrowid
        if when_to_read:
            run_hook(lambda: sync_single(conn, concept_id, when_to_read))
        print("Success. Created concept '%s' (id=%d, role=plain)." % (name, concept_id))
        return 0
    if command == "set" and len(args) > 3:
        name, prop, value = args[1], args[2], args[3]
        if prop != "when_to_read":
            print("Invalid arguments for set.")
            return 1
        with conn:
            row = conn.execute("SELECT id FROM concepts WHERE name = ?", (name,)).fetchone()
            if not row:
                print("concept not found")
                return 1
            conn.execute("UPDATE concepts SET when_to_read = ? WHERE id = ?", (value, row[0]))
        run_hook(lambda: sync_single(conn, row[0], value))
        print("Success. Set when_to_read of '%s' to: %s" % (name, value))
        return 0
    if command == "read_concept" and len(args) > 1:
        row = conn.execute("SELECT name, when_to_read, content FROM concepts WHERE name = ?", (args[1],)).fetchone()
        if not row:
            print("concept not found")
            return 1
        print("CONCEPT: %s" % row[0])
        print("When to read: %s" % row[1])
        print(row[2] or "")
        return 0
    if command == "search_semantic" and len(args) > 1:
        query = post_embeddings(args[1])
        best = None
        for concept_id, name, blob in conn.execute(
            "SELECT concept_id, c.name, embedding FROM concept_embeddings"
            " JOIN concepts c ON c.id = concept_embeddings.concept_id"
        ):
            vector = struct.unpack("<%df" % (len(blob) // 4), blob)
            score = sum(a * b for a, b in zip(query, vector))
            if best is None or score > best[0]:
                best = (score, name)
        if best is None:
            print("No semantic matches.")
            return 0
        print("SEMANTIC %.3f %s" % (best[0], best[1]))
        return 0
    if command == "list_tags":
        print("  boot  — 0 concept(s)  (system)")
        return 0
    print("Success." if command != "create_tag" else "Success. Created tag '%s'." % args[1])
    return 0


sys.exit(main())
`

/** 一份照着锁定上游实现的迷你源码树（只为了能 spawn；见文件头说明）。 */
async function makeFakeUpstream() {
  const source = await tempDir('dsh-horon-embedding-src-')
  await fs.promises.mkdir(path.join(source, 'frontend'), { recursive: true })
  await fs.promises.mkdir(path.join(source, 'backend', 'tag_plugins'), { recursive: true })
  await fs.promises.writeFile(path.join(source, 'frontend', 'cli.py'), FAKE_CLI)
  await fs.promises.writeFile(path.join(source, 'run_gateway.py'), 'import sys\nsys.exit(0)\n')
  return source
}

function makeEmbeddingPlugin(options) {
  return makePlugin({
    hooks: false,
    project: false,
    skills: false,
    ...options,
  })
}

/** fake CLI 每次调用记一行 env（`HORON_TEST_ENV_LOG`）。 */
function readEnvLog(file) {
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line))
}

/** 直接查 sqlite（真实 sqlite3）里 concepts / concept_embeddings 的行数。 */
function counts(dbFile) {
  const script = [
    'import json, sqlite3, sys',
    'conn = sqlite3.connect(sys.argv[1])',
    'out = {}',
    'for name in ("concepts", "concept_embeddings"):',
    '    try:',
    '        out[name] = conn.execute("select count(*) from " + name).fetchone()[0]',
    '    except sqlite3.OperationalError:',
    '        out[name] = 0',
    'print(json.dumps(out))',
  ].join('\n')
  const result = spawnSync(python, ['-c', script, dbFile], { encoding: 'utf8' })
  assert.equal(result.status, 0, `sqlite query failed: ${result.stderr}`)
  return JSON.parse(result.stdout)
}

/** 一个 isolated 插件实例：独立 dataDir + env 日志 + 假上游。 */
async function setupPlugin(t, { config = {}, dotenv = '', hostKey } = {}) {
  const source = await makeFakeUpstream()
  const dataDir = await tempDir('dsh-horon-embedding-data-')
  const envLog = path.join(dataDir, 'env-log.jsonl')
  process.env.HORON_TEST_ENV_LOG = envLog
  if (hostKey !== undefined) process.env.HORON_EMBEDDING_API_KEY = hostKey
  else delete process.env.HORON_EMBEDDING_API_KEY
  if (dotenv !== '') {
    await fs.promises.mkdir(dataDir, { recursive: true })
    await fs.promises.writeFile(path.join(dataDir, '.env'), dotenv)
  }
  // 配置编辑器：`POST /config` 要能写成（否则 `requireEditor` 直接 503，测不到模式校验）。
  const entry = { options: { id: 'harness-memory', config: { ...config } }, edits: 0 }
  const editor = {
    entries: () => [entry],
    async edit(target, update) {
      target.edits += 1
      target.options.config = update(target.options.config)
    },
  }
  const plugin = await makeEmbeddingPlugin({ source, python, dataDir, config, configEditor: editor })
  t.after(() => {
    delete process.env.HORON_EMBEDDING_API_KEY
    delete process.env.HORON_TEST_ENV_LOG
  })
  const tool = plugin.tools.get('horon')
  assert.ok(tool, '插件注册了 horon 工具')
  const call = (args) =>
    tool.execute({ args }, { agent: { id: 'embedding-test', session: { header: { cwd: dataDir } } } })
  return { plugin, call, dataDir, envLog, source }
}

/* ───────────────────────────────────── 用例 ───────────────────────────────────── */

test('off（默认）：写 when_to_read 零外发、零等待，本地读写照常', async (t) => {
  const endpoint = await startEmbeddings()
  t.after(() => endpoint.close())
  const { call, plugin, envLog, dataDir } = await setupPlugin(t, {
    // 配置里给了地址、宿主环境与 .env 里都塞了 key：off 模式必须全部压住。
    config: { HORON_EMBEDDING_BASE_URL: endpoint.url, HORON_EMBEDDING_MODEL: 'qwen/qwen3-embedding-8b' },
    hostKey: 'host-secret',
    dotenv: 'HORON_EMBEDDING_API_KEY=file-secret\nHORON_EMBEDDING_BASE_URL=' + endpoint.url + '\n',
  })
  endpoint.reset()
  const before = counts(path.join(dataDir, 'horon.db'))

  const startedAt = Date.now()
  const created = await call([
    'create_concept',
    'off 节点',
    '--when-to-read',
    '当要验证 off 模式零外发时',
    '--content',
    '正文只用于测试。',
  ])
  const elapsed = Date.now() - startedAt
  assert.match(String(created), /Success\. Created concept 'off 节点'/, '写操作成功（不阻塞读写的核心断言）')
  assert.doesNotMatch(String(created), /Post-commit hook failed/, 'off 模式不把上游钩子失败当成噪声吐给模型')
  assert.doesNotMatch(String(created), /向量未写入/, 'off 模式不该报「向量未写入」')
  assert.ok(elapsed < 5_000, `off 模式写入耗时应远小于一次网络请求，实际 ${elapsed}ms`)

  const row = readEnvLog(envLog)
  const last = row[row.length - 1]
  assert.equal(last.base, OFF_BASE_URL, '子进程的嵌入地址被钉到本机不可达回环')
  assert.equal(last.embedding_key, '', 'HORON_EMBEDDING_API_KEY 被清成空串（挡住 .env 复活）')
  assert.equal(last.openrouter_key, '', 'OPENROUTER_API_KEY 也被清成空串')
  assert.equal(endpoint.count(), 0, '受控端点（就是配置里的地址）一条请求都没收到：零外发')

  const now = counts(path.join(dataDir, 'horon.db'))
  assert.equal(now.concepts, before.concepts + 1, '本地读写真的落库')
  assert.equal(now.concept_embeddings, before.concept_embeddings, 'off 模式不写向量')

  const read = await call(['read_concept', 'off 节点'])
  assert.match(String(read), /When to read: 当要验证 off 模式零外发时/, 'off 模式读回正常')

  const status = jsonBody(await callRoute(plugin, { url: `${API}/status` }))
  assert.equal(status.embedding?.mode, 'off', '/status 的 embedding.mode 是 off')
  assert.equal(status.embedding?.configured, false, 'off 模式 configured=false')
  assert.equal(status.embedding?.degraded, false, 'off 模式的钩子失败不算降级（是预期内的本地拒绝）')
  assert.equal(status.embedding?.lastError, null)
  assert.ok(status.embedding?.suppressed >= 1, '被收走的钩子失败行有计数（证明钩子确实跑过）')
})

test('反向对照：不钉住时同一受控端点真的收到请求（说明上一条的 0 是策略挡出来的）', async (t) => {
  const endpoint = await startEmbeddings()
  t.after(() => endpoint.close())
  // 直接用与插件同样的假上游 CLi 调用，但 env 不钉住（等价「off 模式策略没生效」）。
  const source = await makeFakeUpstream()
  const dataDir = await tempDir('dsh-horon-embedding-reverse-')
  const dbFile = path.join(dataDir, 'horon.db')
  const result = await runProcess(
    python,
    [path.join(source, 'frontend', 'cli.py'), 'create_concept', '反向节点', '--when-to-read', '反向验证'],
    {
      env: { ...process.env, HORON_DB: dbFile, HORON_ROOT: source, HORON_EMBEDDING_BASE_URL: endpoint.url, HORON_EMBEDDING_API_KEY: 'leaked-key' },
    },
  )
  assert.equal(result.status, 0, result.stderr)
  assert.ok(endpoint.count() > 0, '没有钉子时请求会真的打到端点（计数器能抓到外发）')
  assert.equal(endpoint.requests[0]?.authorization, 'Bearer leaked-key', '带上了 Authorization')
  assert.equal(counts(dbFile).concept_embeddings, 1, '这条路径确实会写向量，说明 off 模式挡的是外发而不是「本来就不写」')
})

test('remote（显式）：受控本地端点返回向量 → 真的写进 concept_embeddings，语义检索命中', async (t) => {
  const endpoint = await startEmbeddings()
  t.after(() => endpoint.close())
  const { call, plugin, dataDir } = await setupPlugin(t, {
    config: {
      embeddingMode: 'remote',
      embeddingApiKey: 'test-key',
      HORON_EMBEDDING_BASE_URL: endpoint.url,
      HORON_EMBEDDING_MODEL: 'qwen/qwen3-embedding-8b',
    },
  })
  endpoint.reset()
  const before = counts(path.join(dataDir, 'horon.db'))

  const created = await call([
    'create_concept',
    'remote 节点',
    '--when-to-read',
    '当要验证 remote 模式向量落库时',
    '--content',
    '正文只用于测试。',
  ])
  assert.match(String(created), /Success\. Created concept 'remote 节点'/)
  assert.doesNotMatch(String(created), /向量未写入/, 'remote 模式成功时不报降级')
  assert.equal(endpoint.count(), 1, 'remote 模式：请求真的发到了受控端点（未改动的上游行为）')
  assert.equal(endpoint.requests[0]?.authorization, 'Bearer test-key', '显式配置的 key 进了 Authorization')
  assert.equal(endpoint.requests[0]?.body?.model, 'qwen/qwen3-embedding-8b')
  assert.equal(endpoint.requests[0]?.body?.dimensions, 1024, '默认模型带 dimensions=1024')

  const now = counts(path.join(dataDir, 'horon.db'))
  assert.equal(now.concept_embeddings, before.concept_embeddings + 1, '向量真的落库（concept_embeddings 增 1）')

  const search = await call(['search_semantic', '当要验证 remote 模式向量落库时'])
  assert.match(String(search), /SEMANTIC \d\.\d+ remote 节点/, '语义检索命中刚写的节点（向量可用）')

  const status = jsonBody(await callRoute(plugin, { url: `${API}/status` }))
  assert.equal(status.embedding?.mode, 'remote')
  assert.equal(status.embedding?.configured, true, 'remote + key → configured=true')
  assert.equal(status.embedding?.degraded, false)
  assert.equal(status.embedding?.lastError, null)
})

test('remote 模式钩子失败：写操作仍成功，但输出报「向量未写入 + 原因」，状态 degraded', async (t) => {
  const { call, plugin } = await setupPlugin(t, {
    config: { embeddingMode: 'remote', embeddingApiKey: 'test-key', HORON_EMBEDDING_BASE_URL: OFF_BASE_URL },
  })
  const created = await call([
    'create_concept',
    'remote 失败节点',
    '--when-to-read',
    '当要验证 remote 失败呈现时',
    '--content',
    '正文只用于测试。',
  ])
  const text = String(created)
  assert.match(text, /Success\. Created concept 'remote 失败节点'/, '本地读写没被失败拖住')
  assert.match(text, /向量未写入：/, '不再把「写成功了」当成完整成功')
  assert.doesNotMatch(text, /Post-commit hook failed/, '原始 upstream 行不直接吐给模型')

  const status = jsonBody(await callRoute(plugin, { url: `${API}/status` }))
  assert.equal(status.embedding?.degraded, true, '钩子失败 → degraded')
  assert.ok(String(status.embedding?.lastError ?? '').length > 0, 'lastError 记下原因')
})

test('remote 但没 key：configured=false，钩子失败照样现形', async (t) => {
  const { call, plugin } = await setupPlugin(t, {
    config: { embeddingMode: 'remote', HORON_EMBEDDING_BASE_URL: OFF_BASE_URL },
  })
  const created = await call(['create_concept', '无 key 节点', '--when-to-read', '当要验证 remote 没 key 时'])
  assert.match(String(created), /Success\./)
  assert.match(String(created), /向量未写入：/)
  const status = jsonBody(await callRoute(plugin, { url: `${API}/status` }))
  assert.equal(status.embedding?.mode, 'remote')
  assert.equal(status.embedding?.configured, false, 'remote 没 key → configured=false')
  assert.equal(status.embedding?.degraded, true)
})

test('配置面：默认 off、embeddingMode 只收 off/remote、/config 与 /status 都暴露模式', async (t) => {
  const { plugin } = await setupPlugin(t, {})
  const config = jsonBody(await callRoute(plugin, { url: `${API}/config` }))
  assert.equal(config.config.embeddingMode, 'off', '默认（未配置）是 off')
  assert.equal(config.embedding?.mode, 'off')
  assert.equal(config.embedding?.configured, false)

  const bad = await callRoute(plugin, { method: 'POST', url: `${API}/config`, body: { config: { embeddingMode: 'always' } } })
  assert.equal(bad.status, 400)
  assert.match(String(bad.text), /embeddingMode must be 'off' or 'remote'/)

  const ok = await callRoute(plugin, { method: 'POST', url: `${API}/config`, body: { config: { embeddingMode: 'remote' } } })
  assert.equal(ok.status, 200)
})

test('自检：off 时 embedding-mode 是 ok「已关闭」；remote 没 key 才判失败', async (t) => {
  const { memorySelfCheck } = await import('../src/host/self-check.ts')
  const source = await makeFakeUpstream()
  const dataDir = await tempDir('dsh-horon-embedding-check-')
  const items = (config) =>
    memorySelfCheck(undefined, { root: source, python, dataDir, ...config })
      .check()
      .items.find((item) => item.name === 'embedding-mode')

  const off = items({})
  assert.equal(off.ok, true, '默认 off 是正常态')
  assert.match(off.detail, /已关闭/, '默认 off 的 detail 是「已关闭」')

  const remoteNoKey = items({ embeddingMode: 'remote' })
  assert.equal(remoteNoKey.ok, false)
  assert.match(remoteNoKey.detail, /key/)

  const remoteKey = items({ embeddingMode: 'remote', embeddingApiKey: 'k' })
  assert.equal(remoteKey.ok, true)
  assert.match(remoteKey.detail, /已开启/)
})
/** 异步 spawn：受控端点在同一个进程里跑，`spawnSync` 会堵住事件循环、端点回不了包。 */
function runProcess(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, options)
    const out = []
    const err = []
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('close', (status) =>
      resolve({ status, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }),
    )
  })
}
