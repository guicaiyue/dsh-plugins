/**
 * 网关 Jev 策略包装（`modules/memory/dsh_gateway.py`）的行为测试。
 *
 * 外部进程替换说明：CI 不 checkout 上游 Horon（`horon-src/` 是发布生成物），这里造一棵迷你运行时
 * 树，其中 `backend/harness/core.py` 的 `sense` 照着锁定上游 99ae275e 的 `core.py:229` 那段写：
 *   - 正则命中且挂 `--jev` 题的 sensor_hook → 记 `sensor_match`，把所有题合成一次 `ask_jev`；
 *   - `ask_jev` 失败 → **「按正则单独点火」**（`activated += ...`）并返回
 *     `Jev call failed: … These sensors fired on their regex alone, without Jev: …`；
 *   - 成功 → 每道题记 `jev_check`，`p_yes >= threshold` 算命中，再记 `sensor_hit`；
 *   - 没挂 Jev 题的传感器匹配上直接点火。
 * 真实上游（未改动的 99ae275e）+ 真实 sqlite 的同一条验收在 `tools/release/check-runtime.mjs`。
 * 包装脚本本身在 `modules/memory/dsh_gateway.py`，宿主接线在 `src/host/hooks.ts`（信号行 → 状态）。
 */
import assert from 'node:assert'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import {
  API,
  callRoute,
  cleanupTempDirs,
  fakeCredentials,
  findPython,
  isolateHome,
  jsonBody,
  makePlugin,
  tempDir,
} from './support.mjs'

const env = await isolateHome()
const python = findPython()
assert.ok(python, 'python is required for the gateway fixtures')

after(async () => {
  await cleanupTempDirs()
})

const JEV_OFF_HINT = 'Jev 已关闭：带 Jev 题的传感器未做语义判定（按未命中处理）'
const JEV_RAW_FALLBACK = 'These sensors fired on their regex alone, without Jev'

/* ───────────────────────── 受控 Jev 端点（/decisions，记录请求）───────────────────────── */

function startJev({ yes = 0.9, status = 200 } = {}) {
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
      requests.push({ method: req.method, path: req.url, authorization: req.headers.authorization, body })
      if (status !== 200) {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: `jev boom ${status}` } }))
        return
      }
      const answers = {}
      for (const key of Object.keys(body?.questions ?? {})) {
        answers[key] = { probabilities: { yes, no: 1 - yes } }
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ answers, usage: { input_tokens: 8, output_tokens: 1 } }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        url: `http://127.0.0.1:${port}/api/alpha`,
        requests,
        count: () => requests.length,
        reset: () => requests.splice(0, requests.length),
        close: () => new Promise((done) => server.close(done)),
      })
    })
  })
}

/* ───────────────────────── 迷你上游运行树（照 99ae275e 的 sense/ask_jev 口径）───────────────────────── */

const FAKE_CORE = [
  'import json',
  'import os',
  'import re',
  'import urllib.request',
  '',
  'from backend.hook_hits import JEV_CHECK, SENSOR_HIT, SENSOR_MATCH',
  '',
  '',
  'def ask_jev(state, questions, timeout=20):',
  '    base = (os.environ.get("HORON_JEV_BASE_URL") or "https://openrouter.ai/api/alpha").rstrip("/")',
  '    key = os.environ.get("HORON_JEV_API_KEY", "")',
  '    headers = {"Content-Type": "application/json"}',
  '    if key:',
  '        headers["Authorization"] = "Bearer " + key',
  '    payload = {"model": os.environ.get("HORON_JEV_MODEL") or "perplexity/pplx-decider-v1.2", "state": state, "questions": questions}',
  '    req = urllib.request.Request(base + "/decisions", data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")',
  '    with urllib.request.urlopen(req, timeout=timeout) as resp:',
  '        return json.loads(resp.read().decode("utf-8"))["answers"]',
  '',
  '',
  'def sense(db, event_type, text, tool_name=None):',
  '    rows = db.conn.execute(',
  '        "SELECT id, sensor_concept_id, match_pattern, jev_question, jev_threshold, name FROM sensor_hooks WHERE event_type = ?",',
  '        (event_type,)).fetchall()',
  '    activated = []',
  '    to_ask = []',
  '    for r in rows:',
  '        if not re.search(r["match_pattern"], text or "", re.IGNORECASE):',
  '            continue',
  '        qs = [q for q in (r["jev_question"] or "").split("\\n") if q.strip()]',
  '        if qs:',
  '            db.log_action(command=SENSOR_MATCH, concept_id=r["sensor_concept_id"], concept_name=r["name"], sub_action=event_type)',
  '            to_ask.append((r, qs))',
  '        else:',
  '            activated.append((r["sensor_concept_id"], r["name"]))',
  '    messages = []',
  '    jev_hits = {}',
  '    if to_ask:',
  '        def key(r, i):',
  '            return "%s.%s" % (r["id"], i)',
  '        try:',
  '            answers = ask_jev("state", {key(r, i): {"type": "choice", "instructions": q, "criteria": {"yes": "是", "no": "不是"}} for r, qs in to_ask for i, q in enumerate(qs)}, timeout=20)',
  '            yes = {key(r, i): answers[key(r, i)]["probabilities"]["yes"] for r, qs in to_ask for i, q in enumerate(qs)}',
  '        except Exception as e:',
  '            activated += [(r["sensor_concept_id"], r["name"]) for r, _ in to_ask]',
  '            messages.append("Jev call failed: %s\\nThese sensors fired on their regex alone, without Jev: %s" % (e, ", ".join(r["name"] for r, _ in to_ask)))',
  '        else:',
  '            for r, qs in to_ask:',
  '                hits = []',
  '                for i, q in enumerate(qs):',
  '                    p = yes[key(r, i)]',
  '                    th = r["jev_threshold"] if r["jev_threshold"] is not None else 0.5',
  '                    db.log_action(command=JEV_CHECK, concept_id=r["sensor_concept_id"], concept_name=r["name"], sub_action="q%d jev=%.2f" % (i, p))',
  '                    if p >= th:',
  '                        hits.append("Jev yes %.2f >= threshold %.2f: %s" % (p, th, q))',
  '                if hits:',
  '                    activated.append((r["sensor_concept_id"], r["name"]))',
  '                    jev_hits[r["sensor_concept_id"]] = hits',
  '    for cid, name in activated:',
  '        db.log_action(command=SENSOR_HIT, concept_id=cid, concept_name=name, sub_action=event_type)',
  '        detail = ("\\n" + "\\n".join("- %s" % h for h in jev_hits.get(cid, []))) if jev_hits.get(cid) else ""',
  '        messages.append("notify from %s %s: fired%s" % (cid, name, detail))',
  '    return messages',
  '',
  '',
  'def wrap_harness_message(items):',
  '    if not items:',
  '        return ""',
  '    lines = []',
  '    for item in items:',
  '        for line in str(item).splitlines():',
  '            if line.strip():',
  '                lines.append("- " + line.strip())',
  '    return "【Horon Harness】\\n" + "\\n".join(lines)',
  '',
  '',
  'def drain(db, extra_messages=None):',
  '    return wrap_harness_message(list(extra_messages or []))',
  '',
].join('\n')

const FAKE_DB = [
  'import sqlite3',
  '',
  '',
  'class HoronDB:',
  '    def __init__(self, db_path=None, session_id=None, **kwargs):',
  '        self.conn = sqlite3.connect(db_path or ":memory:")',
  '        self.conn.row_factory = sqlite3.Row',
  '        self.session_id = session_id',
  '',
  '    def log_action(self, *, command, concept_id=None, concept_name=None, sub_action=None, success=True, **kwargs):',
  '        self.conn.execute(',
  '            "INSERT INTO cli_audit_log (session_id, command, concept_id, concept_name, sub_action, success) VALUES (?, ?, ?, ?, ?, ?)",',
  '            (self.session_id, command, concept_id, concept_name, sub_action, int(success)))',
  '        self.conn.commit()',
  '',
  '    def close(self):',
  '        self.conn.close()',
  '',
].join('\n')

const FAKE_HOOK_HITS = [
  'JEV_CHECK = "jev_check"',
  'SENSOR_MATCH = "sensor_match"',
  'SENSOR_HIT = "sensor_hit"',
  '',
].join('\n')

const FAKE_ADAPTER = [
  'from backend.harness.core import drain, sense',
  '',
  '',
  'def handle_plugin_event(event_name, payload, db, *, adapter):',
  '    if event_name == "UserPromptSubmit":',
  '        messages = sense(db, "user_message", payload.get("prompt", ""))',
  '        banner = drain(db, extra_messages=messages)',
  '        return 0, ({"context": banner} if banner else {}), None',
  '    return 0, {}, None',
  '',
].join('\n')

const FAKE_DSH = [
  'from backend.harness.adapters.opencode import handle_plugin_event',
  '',
  '',
  'def handle_dsh(event_name, payload, db):',
  '    return handle_plugin_event(event_name, payload, db, adapter="dsh")',
  '',
].join('\n')

const FAKE_HOOK_GATEWAY = [
  'import json',
  'import os',
  'import sys',
  'from pathlib import Path',
  '',
  'root = Path(__file__).resolve().parent.parent',
  'if str(root) not in sys.path:',
  '    sys.path.insert(0, str(root))',
  '',
  'from backend.db import HoronDB',
  'from backend.harness.adapters.dsh import handle_dsh',
  '',
  '',
  'def main():',
  '    raw = sys.stdin.read().strip()',
  '    payload = json.loads(raw) if raw else {}',
  '    event = sys.argv[1] if len(sys.argv) > 1 else ""',
  '    db = HoronDB(os.environ.get("HORON_DB") or ":memory:", session_id=payload.get("session_id"))',
  '    try:',
  '        code, out, err = handle_dsh(event, payload, db)',
  '    finally:',
  '        db.close()',
  '    if err:',
  '        sys.stderr.write(err)',
  '    print(json.dumps(out or {}, ensure_ascii=False))',
  '    if code:',
  '        sys.exit(code)',
  '',
  '',
  'if __name__ == "__main__":',
  '    main()',
  '',
].join('\n')

const FAKE_RUN_GATEWAY = [
  'import sys',
  'from pathlib import Path',
  '',
  'root = Path(__file__).resolve().parent',
  'if str(root) not in sys.path:',
  '    sys.path.insert(0, str(root))',
  '',
  'from backend.hook_gateway import main',
  '',
  'if __name__ == "__main__":',
  '    main()',
  '',
].join('\n')

const MARKER_STUB_GATEWAY = [
  'import json',
  'import os',
  'import sys',
  '',
  'payload = json.load(sys.stdin)',
  'mode = os.environ.get("HORON_TEST_MARKER", "")',
  '',
  'def emit(data):',
  '    print(json.dumps(data, ensure_ascii=False))',
  '',
  'if mode == "off":',
  '    print("DSH_HORON_JEV_OFF: 3", file=sys.stderr)',
  '    emit({"context": "Jev 已关闭：带 Jev 题的传感器未做语义判定（按未命中处理）"})',
  'elif mode == "fail":',
  '    print("DSH_HORON_JEV_FAILED: upstream 500", file=sys.stderr)',
  '    emit({"context": "Jev call failed: upstream 500"})',
  'else:',
  '    emit({})',
  '',
].join('\n')

function put(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, 'utf8')
}

/** 迷你运行时树：`backend/hook_gateway.py` 存在（真实上游路径），走包装脚本的补丁分支。 */
async function makeGatewaySource() {
  const root = await tempDir('dsh-horon-gw-src-')
  put(path.join(root, 'frontend', 'cli.py'), 'print("ok")\n')
  put(path.join(root, 'backend', '__init__.py'), '')
  put(path.join(root, 'backend', 'harness', '__init__.py'), '')
  put(path.join(root, 'backend', 'harness', 'adapters', '__init__.py'), '')
  put(path.join(root, 'backend', 'db.py'), FAKE_DB)
  put(path.join(root, 'backend', 'hook_hits.py'), FAKE_HOOK_HITS)
  put(path.join(root, 'backend', 'harness', 'core.py'), FAKE_CORE)
  put(path.join(root, 'backend', 'harness', 'adapters', 'opencode.py'), FAKE_ADAPTER)
  put(path.join(root, 'backend', 'harness', 'adapters', 'dsh.py'), FAKE_DSH)
  put(path.join(root, 'backend', 'hook_gateway.py'), FAKE_HOOK_GATEWAY)
  put(path.join(root, 'run_gateway.py'), FAKE_RUN_GATEWAY)
  return root
}

/** 只有 stub 网关（没有 backend/hook_gateway.py）：包装脚本原样转交 run_gateway.py。 */
async function makeStubSource() {
  const root = await tempDir('dsh-horon-gw-stub-')
  put(path.join(root, 'frontend', 'cli.py'), 'print("ok")\n')
  put(path.join(root, 'run_gateway.py'), MARKER_STUB_GATEWAY)
  return root
}

function makeSensorDb(file, hooks) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(`
    CREATE TABLE IF NOT EXISTS sensor_hooks (
      id INTEGER PRIMARY KEY,
      sensor_concept_id INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      match_pattern TEXT NOT NULL,
      jev_question TEXT,
      jev_threshold REAL,
      name TEXT
    );
    CREATE TABLE IF NOT EXISTS cli_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT,
      command TEXT,
      concept_id INTEGER,
      concept_name TEXT,
      sub_action TEXT,
      success INTEGER DEFAULT 1
    );
  `)
  for (const hook of hooks) {
    db.prepare(
      'INSERT INTO sensor_hooks (id, sensor_concept_id, event_type, match_pattern, jev_question, jev_threshold, name) VALUES (?,?,?,?,?,?,?)',
    ).run(hook.id, hook.cid, hook.event ?? 'user_message', hook.match, hook.questions ?? null, hook.threshold ?? null, hook.name)
  }
  db.close()
  return file
}

function auditCounts(file, command, conceptId) {
  const db = new DatabaseSync(file)
  try {
    const rows = db.prepare('SELECT command, concept_id FROM cli_audit_log').all()
    return rows.filter((row) => row.command === command && row.concept_id === conceptId).length
  } finally {
    db.close()
  }
}

function auditCommandTotal(file, command) {
  const db = new DatabaseSync(file)
  try {
    return db.prepare('SELECT COUNT(*) AS n FROM cli_audit_log WHERE command = ?').get(command).n
  } finally {
    db.close()
  }
}

const SENSOR_HOOKS = [
  {
    id: 1,
    cid: 7,
    name: 'approval-sensor',
    match: 'deploy now',
    questions: 'Is this an approval?\nIs it urgent?',
    threshold: 0.5,
  },
  { id: 2, cid: 8, name: 'regex-sensor', match: 'always hit', questions: null, threshold: null },
]

function spawnGateway(script, args, { cwd, env: childEnv, stdin }) {
  return new Promise((resolve) => {
    const child = spawn(python, [script, ...args], { cwd, env: childEnv })
    const out = []
    const err = []
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('close', (code) => {
      const stdout = Buffer.concat(out).toString('utf8')
      let json = null
      try {
        json = JSON.parse(stdout.trim())
      } catch {
        json = null
      }
      resolve({ code, stdout, stderr: Buffer.concat(err).toString('utf8'), json })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(stdin ?? '')
  })
}

/** 用插件的策略层造 models + 子进程 env（和 `modelEnv`/`localEnv` 同一套）。 */
async function gatewayEnv(source, dataDir, config) {
  const { localSettings, localEnv } = await import('../src/host/local.ts')
  const { applyOutboundPolicy, outboundSettings } = await import('../src/host/outbound.ts')
  const full = { root: source, python, dataDir, ...config }
  const s = localSettings(full)
  const models = {}
  applyOutboundPolicy(models, outboundSettings(full))
  return {
    s,
    models,
    cwd: s.srcDir,
    env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', ...localEnv(s, models) },
  }
}

async function runWrapper(source, dataDir, config, prompt, extra = {}) {
  const { moduleFile } = await import('../src/host/paths.ts')
  const ctx = await gatewayEnv(source, dataDir, config)
  const result = await spawnGateway(
    moduleFile('dsh_gateway.py'),
    ['UserPromptSubmit', '--adapter', 'dsh'],
    { cwd: ctx.cwd, env: { ...ctx.env, ...extra }, stdin: JSON.stringify({ session_id: 'gw-test', prompt }) },
  )
  return { ...result, ctx }
}

async function runRawUpstream(source, dataDir, config, prompt) {
  const ctx = await gatewayEnv(source, dataDir, config)
  const result = await spawnGateway(
    path.join(source, 'run_gateway.py'),
    ['UserPromptSubmit', '--adapter', 'dsh'],
    { cwd: ctx.cwd, env: ctx.env, stdin: JSON.stringify({ session_id: 'gw-test', prompt }) },
  )
  return { ...result, ctx }
}

/* ───────────────────────────────────── 用例 ───────────────────────────────────── */

test('Jev off（默认）：带 Jev 题的旧传感器不被正则单独激活、不写 jev_check、端点 0 请求，提示可见', async (t) => {
  const jev = await startJev()
  t.after(() => jev.close())
  const source = await makeGatewaySource()
  const dataDir = await tempDir('dsh-horon-gw-off-')
  const dbFile = makeSensorDb(path.join(dataDir, 'horon.db'), SENSOR_HOOKS)
  const result = await runWrapper(source, dataDir, { HORON_JEV_BASE_URL: jev.url }, 'deploy now')

  assert.equal(result.code, 0, result.stderr)
  assert.equal(jev.count(), 0, 'Jev 端点 0 条请求（off 不建 socket）')
  assert.match(result.json?.context ?? '', new RegExp(JEV_OFF_HINT), '显式提示：Jev 已关闭、按未命中处理')
  assert.doesNotMatch(result.json?.context ?? '', /notify from 7/, '带 Jev 题的传感器没有点火')
  assert.doesNotMatch(result.json?.context ?? '', new RegExp(JEV_RAW_FALLBACK), '没有走「按正则单独激活」的失败分支')
  assert.equal(auditCounts(dbFile, 'sensor_hit', 7), 0, 'DB 里没有 sensor_hit')
  assert.equal(auditCommandTotal(dbFile, 'jev_check'), 0, '没做语义判定就不写 jev_check')
  assert.equal(auditCounts(dbFile, 'sensor_match', 7), 1, '上游仍记了正则匹配（sensor_match 是「问不问 Jev 都记」的）')
  assert.match(result.stderr, /DSH_HORON_JEV_OFF: 2/, 'stderr 带跳过题数信号（供宿主累计 suppressed）')

  const { takeJevSignals } = await import('../src/host/hooks.ts')
  const { outboundStatus, resetOutboundStatus } = await import('../src/host/outbound.ts')
  resetOutboundStatus()
  takeJevSignals(result.stderr)
  assert.equal(outboundStatus().jev.suppressed, 2, 'jevv off 的跳过题数记进 outbound.jev.suppressed')
  assert.equal(outboundStatus().jev.degraded, false, 'off 的预期内跳过不算降级')
})

test('Jev off：纯正则传感器（无 Jev 题）照旧点火，也不出现 Jev 关闭提示', async (t) => {
  const jev = await startJev()
  t.after(() => jev.close())
  const source = await makeGatewaySource()
  const dataDir = await tempDir('dsh-horon-gw-regex-')
  const dbFile = makeSensorDb(path.join(dataDir, 'horon.db'), SENSOR_HOOKS)
  const result = await runWrapper(source, dataDir, {}, 'always hit')
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.json?.context ?? '', /notify from 8 regex-sensor: fired/, '纯正则传感器照旧点火')
  assert.doesNotMatch(result.json?.context ?? '', new RegExp(JEV_OFF_HINT), '没有 Jev 题就不出现提示')
  assert.equal(jev.count(), 0)
  assert.equal(auditCounts(dbFile, 'sensor_hit', 8), 1)
  assert.doesNotMatch(result.stderr, /DSH_HORON_JEV_OFF/, '没有跳过题数')
})

test('反向对照：同一份未改动的上游网关、同样的 Jev off 环境，走的是「Jev 失败 → 按正则单独激活」', async (t) => {
  const jev = await startJev()
  t.after(() => jev.close())
  const source = await makeGatewaySource()
  const dataDir = await tempDir('dsh-horon-gw-reverse-')
  const dbFile = makeSensorDb(path.join(dataDir, 'horon.db'), SENSOR_HOOKS)
  // 不走包装脚本：直接 run_gateway.py。env 仍是插件 off 模式给的（HORON_JEV_BASE_URL=off://jev.invalid）。
  const result = await runRawUpstream(source, dataDir, { HORON_JEV_BASE_URL: jev.url }, 'deploy now')
  assert.equal(result.code, 0, result.stderr)
  assert.equal(jev.count(), 0, 'off 钉子下也 0 请求（连不上 off scheme）')
  assert.match(result.json?.context ?? '', /Jev call failed:/, '上游失败分支可见')
  assert.match(result.json?.context ?? '', new RegExp(`${JEV_RAW_FALLBACK}: approval-sensor`), '上游按正则单独激活')
  assert.match(result.json?.context ?? '', /notify from 7 approval-sensor: fired/, '传感器被点火（这就是包装要阻止的）')
  assert.equal(auditCounts(dbFile, 'sensor_hit', 7), 1, '上游写了 sensor_hit')
  assert.equal(auditCounts(dbFile, 'sensor_match', 7), 1)
})

test('Jev 显式开启（本地端点）：按阈值命中才点火、写 jev_check，Jev 请求真的到达', async (t) => {
  const jev = await startJev({ yes: 0.9 })
  t.after(() => jev.close())
  const source = await makeGatewaySource()
  const dataDir = await tempDir('dsh-horon-gw-on-')
  const dbFile = makeSensorDb(path.join(dataDir, 'horon.db'), SENSOR_HOOKS)
  const result = await runWrapper(
    source,
    dataDir,
    { jevMode: 'remote', jevBaseUrl: jev.url, jevApiKey: 'jev-key' },
    'deploy now',
  )
  assert.equal(result.code, 0, result.stderr)
  assert.equal(jev.count(), 1, 'Jev 端点收到 1 条 /decisions')
  assert.equal(jev.requests[0]?.path, '/api/alpha/decisions')
  assert.equal(jev.requests[0]?.authorization, 'Bearer jev-key')
  assert.match(result.json?.context ?? '', /notify from 7 approval-sensor: fired/, '0.90 >= 0.5 → 点火')
  assert.match(result.json?.context ?? '', /Jev yes 0\.90 >= threshold 0\.50/, '命中说明带概率与阈值')
  assert.doesNotMatch(result.json?.context ?? '', new RegExp(JEV_OFF_HINT), '开启时不出现关闭提示')
  assert.equal(auditCommandTotal(dbFile, 'jev_check'), 2, '两道题各一行 jev_check')
  assert.equal(auditCounts(dbFile, 'sensor_hit', 7), 1)
  assert.doesNotMatch(result.stderr, /DSH_HORON_JEV_FAILED/, '成功时没有失败信号')
})

test('Jev 显式开启：低于阈值不点火，但 jev_check 仍写入', async (t) => {
  const jev = await startJev({ yes: 0.1 })
  t.after(() => jev.close())
  const source = await makeGatewaySource()
  const dataDir = await tempDir('dsh-horon-gw-below-')
  const dbFile = makeSensorDb(path.join(dataDir, 'horon.db'), SENSOR_HOOKS)
  const result = await runWrapper(
    source,
    dataDir,
    { jevMode: 'remote', jevBaseUrl: jev.url, jevApiKey: 'jev-key' },
    'deploy now',
  )
  assert.equal(result.code, 0, result.stderr)
  assert.equal(jev.count(), 1)
  assert.doesNotMatch(result.json?.context ?? '', /notify from 7/, '0.10 < 0.5 → 不点火')
  assert.equal(auditCommandTotal(dbFile, 'jev_check'), 2, '每道题仍写 jev_check（q0 jev=0.10）')
  assert.equal(auditCounts(dbFile, 'sensor_hit', 7), 0, '没有 sensor_hit')
})

test('Jev 显式开启但调用失败：按上游失败语义退化 + 提示可见 + stderr 失败信号 → degraded/lastError', async (t) => {
  const jev = await startJev({ status: 500 })
  t.after(() => jev.close())
  const source = await makeGatewaySource()
  const dataDir = await tempDir('dsh-horon-gw-fail-')
  const dbFile = makeSensorDb(path.join(dataDir, 'horon.db'), SENSOR_HOOKS)
  const result = await runWrapper(
    source,
    dataDir,
    { jevMode: 'remote', jevBaseUrl: jev.url, jevApiKey: 'jev-key' },
    'deploy now',
  )
  assert.equal(result.code, 0, result.stderr)
  assert.equal(jev.count(), 1, '失败时也真的发了 1 条（显式开启）')
  assert.match(result.json?.context ?? '', /Jev call failed:/, '上游失败提示可见（不静默）')
  assert.match(result.json?.context ?? '', new RegExp(`${JEV_RAW_FALLBACK}: approval-sensor`), '按上游语义退化：正则单独点火')
  assert.equal(auditCounts(dbFile, 'sensor_hit', 7), 1, '上游语义下传感器点火')
  assert.match(result.stderr, /DSH_HORON_JEV_FAILED:.*500/, 'stderr 带失败原因信号')

  const { takeJevSignals } = await import('../src/host/hooks.ts')
  const { outboundStatus, resetOutboundStatus } = await import('../src/host/outbound.ts')
  resetOutboundStatus()
  takeJevSignals(result.stderr)
  assert.equal(outboundStatus().jev.degraded, true, 'remote Jev 失败 → degraded')
  assert.match(String(outboundStatus().jev.lastError), /500/, 'lastError 带原因')
})

test('宿主接线：网关 stderr 的 Jev 信号进入 /status.outbound.jev（suppressed / degraded）且提示进上下文', async (t) => {
  const source = await makeStubSource()
  const dataDir = await tempDir('dsh-horon-gw-host-')
  const plugin = await makePlugin({
    source,
    python,
    dataDir,
    hooks: true,
    project: false,
    skills: false,
    credentials: fakeCredentials({}),
  })
  const preStep = plugin.handlers.get('agent/pre-step')?.[0]
  assert.ok(preStep, 'agent/pre-step 已注册')
  const enterNext = (messages) => async () => ({ kind: 'enter', messages })
  const userMessage = (text) => ({ source: { kind: 'user' }, content: text })
  const textsOf = (decision) =>
    (decision.messages ?? []).map((message) =>
      Array.isArray(message.content) ? message.content.map((block) => block?.text ?? '').join('\n') : String(message.content ?? ''),
    )

  process.env.HORON_TEST_MARKER = 'off'
  t.after(() => delete process.env.HORON_TEST_MARKER)
  const first = await preStep(
    { agent: { id: 'gw-host-1' }, messages: [userMessage('hello')] },
    enterNext([userMessage('hello')]),
  )
  const firstTexts = textsOf(first)
  assert.ok(firstTexts.some((text) => text.includes(JEV_OFF_HINT)), 'Jev 关闭提示进模型上下文')
  let status = jsonBody(await callRoute(plugin, { method: 'GET', url: `${API}/status` }))
  assert.equal(status.outbound.jev.suppressed, 3, 'stderr 信号 DSH_HORON_JEV_OFF: 3 → outbound.jev.suppressed')
  assert.equal(status.outbound.jev.degraded, false, 'off 跳过不算降级')
  assert.equal(status.embedding.suppressed, 0, '只影响 jev，不污染其它服务')

  process.env.HORON_TEST_MARKER = 'fail'
  await preStep(
    { agent: { id: 'gw-host-2' }, messages: [userMessage('again')] },
    enterNext([userMessage('again')]),
  )
  status = jsonBody(await callRoute(plugin, { method: 'GET', url: `${API}/status` }))
  assert.equal(status.outbound.jev.degraded, true, 'DSH_HORON_JEV_FAILED → degraded')
  assert.match(String(status.outbound.jev.lastError), /upstream 500/, 'lastError 是失败原因')
})
