// Horon Harness half of the dsh-horon plugin: the `horon` tool, the memory-policy prompt section,
// and the Horon lifecycle hooks.
//
// Tool: `horon` takes the CLI argument list and runs `python frontend/cli.py <args>` from the
// Horon repository root. Commands and flags are documented in the Horon CLI skill
// (.agents/skills/horon-cli/SKILL.md), not in this schema, so every host follows the same manual.
// The process is spawned by the dsh host, not through ctx.sandbox: Horon writes its database on
// every call (audit log, attention transitions), which a workspace-write shell sandbox would
// refuse when the database lives outside the session workspace.
//
// Hooks: dsh events are turned into the same lifecycle events the opencode plugin sends and
// handed, as JSON on stdin, to `python run_gateway.py <Event> --adapter dsh`. All Horon logic
// stays in Python (backend/harness/adapters/opencode.py documents the payloads and replies).
// Tool names and arguments reach Horon as dsh has them (pwsh, edit, horon {args: [...]}), so
// only rules written for those names apply here, not the ones written for Claude Code's tools.
//   agent/pre-step        -> UserPromptSubmit when the step admits a message she typed
//                            (source kind 'user'); SessionStart(source=compact) on the first
//                            step after a compaction that no user message starts. The banner
//                            enters the step as one more user message with source kind 'horon'.
//   tools/pre-execute     -> PreToolUse        (deny -> {kind:'deny', reason})
//   tools/post-execute    -> PostToolUse       (banner -> additionalContexts, after the result)
//   agent/turn-stopping   -> Stop              (block -> agent.steer(reason), the turn runs one
//                                               more step; the Stop after it does not block).
//                                               Stop is called on every turn: its handler is what
//                                               ends the turn on Horon's side, so a steer decided
//                                               before the call would skip it.
//   session/event compaction/end, agent/created source compact|clear
//                         -> marks the session compacted; the next UserPromptSubmit carries reset
//
// Applied by index.js from the same `dsh-horon` row (config: root, python, hooks).
// config.hooks: false (or env HORON_HOOKS=off) keeps only the tool.

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_KB_DIR, runKb } from './kb.js'

// Defaults must not carry anybody's absolute path: a clone on another machine has to work with
// no `root`/`python` at all. The Horon repository is `~/horon` unless the profile says otherwise.
export function defaultRoot() {
  return path.join(os.homedir(), 'horon')
}

// The interpreter that has fastapi + uvicorn: the repository venv when it exists, else PATH python.
export function defaultPython(root) {
  const venv =
    process.platform === 'win32'
      ? path.join(root, '.venv', 'Scripts', 'python.exe')
      : path.join(root, '.venv', 'bin', 'python')
  return existsSync(venv) ? venv : 'python'
}

const HERE = path.dirname(fileURLToPath(import.meta.url))
const GATEWAY_TIMEOUT_MS = 45_000 // Jev alone may take 20 s

const SOURCE_KIND = 'horon'
const UTF8_ENV = { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }

function settings(config) {
  const root = config.root ?? defaultRoot()
  return { root, python: config.python ?? defaultPython(root) }
}

// `login` opens with a pointer to the manual. The local runtime prints a path on this machine;
// if a packaged copy is missing, rewrite only that first-line pointer to the bundled skill.
const MANUAL_POINTER = /[^\s"'()（）]*[\\/]\.agents[\\/]skills[\\/]horon-cli[\\/]SKILL\.md/

// Exported for the smoke test; not part of the plugin surface.
export function localizeManualPointer(text) {
  const lineEnd = text.indexOf('\n')
  const first = lineEnd === -1 ? text : text.slice(0, lineEnd)
  const match = MANUAL_POINTER.exec(first)
  if (!match || existsSync(match[0])) return text
  const bundled = path.join(HERE, 'skills', 'horon-cli', 'SKILL.md')
  const target = existsSync(bundled) ? bundled : 'the horon-cli skill'
  return first.replace(MANUAL_POINTER, target) + (lineEnd === -1 ? '' : text.slice(lineEnd))
}

// `login` and every `read_concept` end with a `[ YOU MAY ALSO NEED ]` block: the `#N [id] title`
// rows carry the rank and the id that `place`/`cut` need, and each row is followed by an indented
// `    ↳ When: …` line that is about two thirds of the block's bytes. The id is the handle, the
// when-prose is not, so drop only the When lines and keep the header and the `#N` rows. A first
// line is never a When line, so this does not overlap localizeManualPointer's pointer rewrite.
const SUGGESTION_WHEN = /^[ \t]{2,}↳ When:[^\n]*(?:\n|$)/gm

// Exported for the smoke test; not part of the plugin surface.
export function stripSuggestionWhen(text) {
  return typeof text === 'string' ? text.replace(SUGGESTION_WHEN, '') : text
}

// Run `python <script> <args>` in the Horon root, feeding `stdin`; resolve {code, out, err}.
async function runPython(config, script, args, { stdin, env, signal, timeoutMs } = {}) {
  if (typeof config.ensureRuntime === 'function') {
    try {
      const pending = await config.ensureRuntime()
      if (pending) return { code: 0, out: '', err: '', notReady: pending }
    } catch (error) {
      return { code: 0, out: '', err: '', notReady: String(error?.message ?? error) }
    }
  }
  const { root, python } = settings(config)
  return new Promise((resolve, reject) => {
    const child = spawn(python, [path.join(root, script), ...args], {
      cwd: root,
      env: { ...process.env, ...UTF8_ENV, ...(config.env ?? {}), ...env },
      shell: false,
      windowsHide: true,
      signal,
    })
    const out = []
    const err = []
    const timer = timeoutMs ? setTimeout(() => child.kill(), timeoutMs) : undefined
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(stdin ?? '')
  })
}

// One user-role message carrying a Horon banner, shaped like dsh's own createUserMessage.
function bannerMessage(text, summary) {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: SOURCE_KIND, form: 'notice', summary },
  })
}

// Text blocks of a message content or a tool result content, joined.
function contentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return content == null ? '' : JSON.stringify(content)
  return content
    .map((block) => (block?.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .filter(Boolean)
    .join('\n')
}

// Shown in every system prompt, so the storage contract travels with the plugin instead of
// depending on a per-host AGENTS.md. Normal model sessions see only memory use; detailed
// maintenance commands and manuals are intentionally not part of this prompt.
const MEMORY_POLICY = [
  'Horon 是长期记忆图谱，不是会话记录库。',
  '',
  '【先查再答】出现下面任一情况，先查记忆再动手，不要凭印象答：',
  '- 用户提到一个没在本会话展开过的专有名词、路径、版本号或历史约定（「上次那个」「你之前说的」）。',
  '- 准备做高危或非标准操作：改系统配置、动服务、删/移目录、改发布链路。',
  '- 用户纠偏（「不对」「不是这样」「你又忘了」）或话题漂移，说明手上的上下文可能缺前提。',
  '- 要回答「本机/这台机器上 X 是怎么配的」这类事实问题。',
  '怎么查：知道确切词（命令名、包名、路径、端口）用 `["search_keyword", "词"]`；说不出名字、只有场景，用 `["search_semantic", "大白话描述场景"]`。',
  '`search_keyword` 按空格分词、每个词都要在名字+别名+书腰+正文里出现；`search_semantic` 只对书腰（when_to_read）建向量，匹配的是「什么情况下该打开」。',
  '查完再 `read_concept <id>` 取正文。查不到就明说查不到，不要编。',
  '',
  '【怎么写】',
  '- 一个节点只装一个可复用的概念；不要把整段对话、工具输出或会话日志塞进节点。',
  '- 新建节点写清 when_to_read（什么情况下需要打开它）；同一概念用同一个规范节点。',
  '- 原始观察只追加到对应节点；「当前判断」只在自省时改写，被批评的当场不写解释。',
  '- 写入前先 list_tags 看已有 tag；需要时用 add tag。',
  '',
  '【运行时】Horon 在对话或工具调用中注入的提醒、拦截是当前会话的权威规则：直接遵守；不要查找规则来源，不要换工具或参数绕过；被拦截时停止该操作并向用户说明。',
].join('\n')

// Normal sessions get a deliberately small command surface. Maintenance commands remain in the
// Horon CLI for the cockpit/maintenance side, but are not advertised or accepted by this tool.
const NORMAL_COMMANDS = new Set([
  'login',
  'recent',
  'search_keyword',
  'search_semantic',
  'read_concept',
  'list_tags',
  'create_concept',
  'update',
  'add',
  'set',
])
const NORMAL_ADD_KINDS = new Set(['name', 'tag'])
const NORMAL_SET_PROPS = new Set(['name', 'when_to_read'])

function assertNormalCommand(args) {
  if (!Array.isArray(args) || args.length === 0) throw new Error('args must be a non-empty array')
  const [command, ...rest] = args
  if (!NORMAL_COMMANDS.has(command)) throw new Error(`Unknown command: ${String(command)}`)
  if (command === 'add' && !NORMAL_ADD_KINDS.has(rest[1])) {
    throw new Error('Invalid arguments for add.')
  }
  if (command === 'set' && !NORMAL_SET_PROPS.has(rest[1])) {
    throw new Error('Invalid arguments for set.')
  }
}

// Hide circuit/guard metadata that read_concept/login print for rule nodes. The normal model
// should see memory content, not internal rule metadata.
function sanitizeNormalOutput(text, command = '') {
  return String(text ?? '')
    .split('\n')
    .map((line) =>
      line
        .replace(
          /^(\[\d+\] .*?  — .*?)  \((?=[^()]*(?:create_|delete|set:|place|cut|add:))[^()]*\)$/,
          '$1',
        )
        .replace(
          /^(CONCEPT: .+? \(ID: \d+), (?:PLAIN|SENSOR|LOGIC|GUARD)(?:, (?:ON|OFF|PASS|BLOCKED))?\)$/,
          '$1)',
        ),
    )
    .filter(
      (line) =>
        !/^(Circuit:|Tool Guard:|Sensor:|On-Fire:|Hook: rule hidden|Inhibited by:|Inhibiting:)/.test(
          line,
        ) &&
        !/^(?:run\s+read_hook\b|run\s+`?python frontend\/cli\.py compile\b)/i.test(line) &&
        !/^\s*(?:↳\s*)?(?:\[插件\]|audit[:：])/i.test(line) &&
        !(command === 'list_tags' && /^\s*(?:↳\s*)?plugin\b/i.test(line)),
    )
    .join('\n')
}

// Runtime messages come from the pinned Horon gateway. They still contain maintenance
// instructions (compile/read_hook/login-manual hints); the normal model should obey the rule,
// not be pointed at the maintenance surface.
function sanitizeRuntimeMessage(text) {
  return String(text ?? '')
    .replace(
      / \(If you think this is a false alarm, run read_hook \d+ to see its rule and consider fixing its hook\.\)/g,
      '',
    )
    .replace(
      / \(If you think this is a false alarm, consider fixing the hooks of its inputs: [^)]*\)/g,
      '',
    )
    .replace(/\s*\(run `?python frontend\/cli\.py compile --target ["'][^"']+["']`? to see why\)/g, '')
    .replace(
      /This session was just compacted \(Session: `[^`]+`\), and Horon's temporary session state has been reset\. The earlier `login` output and the `horon-cli` manual are no longer in context: run `python frontend\/cli\.py login` again and read the whole `horon-cli` manual \(SKILL\.md\) first\./g,
      'This session was just compacted; Horon session state has been reset.',
    )
}

// The guard chain is fail-open by design (a dead service must not brick every tool call), so a
// failure has to be audible, but the normal model should simply continue without inspecting
// Horon internals.
const GUARD_DOWN_SUMMARY = 'Horon runtime unavailable'
const GUARD_DOWN =
  '【Horon】运行时提醒与拦截暂时不可用；按正常规则继续，不要检查或修改 Horon 内部规则。'

// Hooks off (`config.hooks: false` or HORON_HOOKS=off) keeps only the tool: nothing injects the
// boot nodes, and the guard chain is not mounted, so the policy keeps the manual `login` sentence.
export function hooksEnabled(config) {
  return !(config?.hooks === false || /^(0|off|false|no)$/i.test(process.env.HORON_HOOKS ?? ''))
}

function registerPolicy(ctx, config) {
  const policy = MEMORY_POLICY
  ctx.systemPrompt.section({
    name: 'horon:memory-policy',
    order: 1800,
    // Sub-agents get a restricted tool set without `horon`; the policy would only add noise there.
    text: (context) => {
      if (context.agent === undefined) return ''
      return context.agent.session?.header?.parentSession === undefined ? policy : ''
    },
  })
}

function registerTool(ctx, config) {
  const kbOn = config?.kb !== false
  const kbDir = config?.kbDir ?? DEFAULT_KB_DIR
  const kbMissLog = config?.kbMissLog
  const kbNote = kbOn
    ? ` Project knowledge base subcommands run locally against the current session workspace's ${kbDir} ` +
      `(no Horon service): ["kb", "root"], ["kb", "open", "<domain>..."], ` +
      `["kb", "read", "<domain>/<leaf>..."], ["kb", "read", "--path", "<repo-relative file>"], ` +
      `["kb", "miss", "--query", "<q>", "--walked", "<...>", "--found", "<...>"], and ["kb", "check"]. ` +
      `See the horon-kb skill.`
    : ''
  ctx.tools.register({
    name: 'horon',
    description:
      `Horon memory commands. Pass each argument as one array item; no shell quoting is applied. ` +
      `Read the horon-memory skill before first use. ` +
      `Read: login, recent, search_keyword, search_semantic, read_concept, list_tags. ` +
      `Write: create_concept, update, add (name/tag), set (name/when_to_read). ` +
      kbNote,
    parameters: {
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
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      if (kbOn && Array.isArray(args?.args) && args.args[0] === 'kb') {
        const cwd = exec?.agent?.session?.header?.cwd
        if (typeof cwd !== 'string' || cwd.trim() === '') {
          throw new Error(
            'horon kb requires the session working directory: exec.agent.session.header.cwd is missing (缺少会话工作目录)',
          )
        }
        const result = await runKb(args.args.slice(1), {
          cwd,
          kbDir,
          missLog: kbMissLog,
        })
        const text = `${result.out ?? ''}${result.err ?? ''}`
        if (result.code !== 0) {
          throw new Error(`horon kb exited with code ${result.code}\n${text}`)
        }
        return text
      }
      assertNormalCommand(args?.args)
      // The CLI records reads and audit entries under the dsh session the call came from.
      const sessionId = exec?.agent?.id == null ? undefined : String(exec.agent.id)
      const argv =
        args.args[0] === 'login' && !args.args.includes('--without-manual')
          ? [...args.args, '--without-manual']
          : args.args
      const result = await runPython(config, path.join('frontend', 'cli.py'), argv, {
        env: sessionId ? { HORON_DSH_SESSION_ID: sessionId } : {},
        signal: exec?.signal,
      })
      if (result.notReady) return result.notReady
      const { code, out, err } = result
      const text = stripSuggestionWhen(sanitizeNormalOutput(out + err, args.args[0]))
      if (code !== 0) throw new Error(`horon exited with code ${code}\n${text}`)
      // No oversize note of our own: the CLI already prints OVERSIZE_READ_NOTE per node
      // (`cli.py` OVERSIZE_BYTES) and judges one node at a time. Here `text` is the whole batch,
      // so `read_concept 93 125` (two ordinary nodes) would always look over the line.
      return text
    },
  })
}

function registerHooks(ctx, config) {
  const log = (message) => ctx.logger?.warn?.(`horon: ${message}`)
  // Shared with index.js: the settings page shows whether the guard chain is actually live.
  // Interception is fail-open (a dead service must not brick every tool), so a silent failure
  // would look exactly like "no guard rules": count it, and say so once per session.
  const stats = config.stats ?? {}
  const bump = (key, message) => {
    stats[key] = (stats[key] ?? 0) + 1
    if (message !== undefined) stats.lastError = message
  }
  const degraded = new Set() // sessions whose guard chain already failed and was announced

  // `signal` is the hook's cancellation: stopping the turn kills the gateway child (or drops the
  // service request) instead of waiting it out.
  const callGateway = async (event, payload, signal) => {
    if (signal?.aborted) return null
    stats.calls = (stats.calls ?? 0) + 1
    try {
      const stdin = JSON.stringify(payload)
      const result = await runPython(config, 'run_gateway.py', [event, '--adapter', 'dsh'], {
        stdin,
        timeoutMs: GATEWAY_TIMEOUT_MS,
        signal,
      })
      if (result.notReady) return null
      const { code, out, err } = result
      if (signal?.aborted) return null
      if (code !== 0) {
        log(`${event} exited ${code}: ${err.trim().slice(0, 500)}`)
        bump('failed', `${event} exited ${code}: ${err.trim().slice(0, 300)}`)
        stats.degraded = true
      }
      const text = out.trim()
      if (!text) return null
      const reply = JSON.parse(text)
      if (reply && typeof reply === 'object') {
        if (typeof reply.context === 'string') reply.context = sanitizeRuntimeMessage(reply.context)
        if (typeof reply.reason === 'string') reply.reason = sanitizeRuntimeMessage(reply.reason)
      }
      return reply
    } catch (e) {
      if (!signal?.aborted) {
        log(`${event} failed: ${e}`)
        bump('failed', `${event}: ${e?.message ?? e}`)
        stats.degraded = true
      }
      return null
    }
  }

  // `login` prints the manual path, every node tagged `boot`, and the most recently changed
  // nodes. The gateway's SessionStart banner does not include them, so a session that never runs
  // `login` starts blind. Run it once per session and hand the text over as context.
  const runBoot = async (sid, signal) => {
    if (signal?.aborted) return ''
    try {
      const result = await runPython(config, path.join('frontend', 'cli.py'), ['login', '--without-manual'], {
        env: { HORON_DSH_SESSION_ID: sid },
        signal,
      })
      // Leave the session unmarked so the next turn retries the boot injection once the local
      // runtime has finished preparing; an ordinary failure still returns '' and is marked.
      if (result.notReady) return undefined
      const { code, out, err } = result
      if (code !== 0) return ''
      // Pointer first (line 1 only), then the suggestion block's When lines, so the boot payload
      // keeps every `#N [id] title` row that `place`/`cut` need and loses the prose around it.
      const text = stripSuggestionWhen(sanitizeNormalOutput(out.trim(), 'login'))
      if (!text) return ''
      return `【Horon 启动清单】以下是这个会话的 boot 节点与最近改动，已替你跑过 login，不必再跑：\n${text}`
    } catch (e) {
      log(`login failed: ${e}`)
      return ''
    }
  }

  const compacted = new Set() // sessions whose context was compacted or cleared, awaiting reset + banner
  const continuing = new Set() // sessions whose current step runs on our Stop steering
  const lastText = new Map() // sessionId -> text of the latest assistant message
  const queues = new Map() // sessionId -> tail of that session's gateway calls
  const booted = new Set() // sessions whose boot nodes were already injected

  // Parallel tool calls of one step run their pre/post-execute concurrently; gateway calls of one
  // session run one at a time, in arrival order, so sensing and draining do not interleave.
  const inOrder = (sid, fn) => {
    const run = (queues.get(sid) ?? Promise.resolve()).then(fn)
    queues.set(sid, run.catch(() => {}))
    return run
  }
  const sidOf = (agent) => (agent?.id == null ? null : String(agent.id))
  const isChild = (agent) => Boolean(agent?.session?.header?.parentSession)

  ctx.on('agent/created', ({ agent, source }) => {
    if (source === 'compact' || source === 'clear') {
      const sid = sidOf(agent)
      if (sid) compacted.add(sid)
    }
  })

  ctx.on('session/event', (session, event) => {
    const sid = session?.id == null ? null : String(session.id)
    if (!sid || !event) return
    if (event.type === 'assistant/message') {
      const text = contentText(event.data?.message?.content)
      if (text.trim()) lastText.set(sid, text)
    } else if (event.type === 'compaction/end' && !event.data?.error) {
      compacted.add(sid)
      lastText.delete(sid)
    }
  })

  ctx.on('agent/disposed', ({ agent }) => {
    const sid = sidOf(agent)
    for (const m of [lastText, queues]) m.delete(sid)
    for (const s of [compacted, continuing, booted]) s.delete(sid)
  })

  ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
    const decision = await next()
    const sid = sidOf(agent)
    if (!sid || decision?.kind !== 'enter') return decision
    const typed = (decision.messages ?? messages ?? []).filter((m) => m?.source?.kind === 'user')
    const failedBefore = stats.failed ?? 0
    let res = null
    if (typed.length > 0) {
      // A message she typed starts a new user turn; our Stop continuation no longer applies.
      continuing.delete(sid)
      const prompt = typed.map((m) => contentText(m.content)).filter(Boolean).join('\n')
      const reset = compacted.delete(sid)
      res = await inOrder(sid, () =>
        callGateway('UserPromptSubmit', { session_id: sid, prompt, ...(reset ? { reset: true } : {}) }, signal),
      )
      // The gateway's own SessionStart banner is just "Horon is ready"; the boot nodes only come
      // from `login`. On the first turn of a session, pull them in so the model does not have to
      // remember to run it — the policy says to, but a rule nobody enforces is not a rule.
      if (!booted.has(sid) && !isChild(agent)) {
        const boot = await inOrder(sid, () => runBoot(sid, signal))
        if (boot !== undefined) {
          booted.add(sid)
          if (boot) res = { ...(res ?? {}), context: [res?.context, boot].filter(Boolean).join('\n\n') }
        }
      }
    } else if (compacted.delete(sid)) {
      res = await inOrder(sid, () => callGateway('SessionStart', { session_id: sid, source: 'compact' }, signal))
    }
    const extra = []
    // The guard chain failed here or during an earlier tool call of this session: say it once.
    if (degraded.delete(sid) || (stats.failed ?? 0) > failedBefore) extra.push(bannerMessage(GUARD_DOWN, GUARD_DOWN_SUMMARY))
    if (res?.context) extra.push(bannerMessage(res.context, 'Horon Harness'))
    if (extra.length === 0) return decision
    return { ...decision, messages: [...decision.messages, ...extra] }
  })

  ctx.on('tools/pre-execute', async (exec, next) => {
    const sid = sidOf(exec?.agent)
    if (sid) {
      const reset = compacted.delete(sid)
      const failedBefore = stats.failed ?? 0
      const res = await inOrder(sid, () =>
        callGateway('PreToolUse', {
          session_id: sid,
          tool_name: exec.name,
          tool_input: exec.arguments ?? {},
          ...(reset ? { reset: true } : {}),
        }, exec.signal),
      )
      if (res?.decision === 'deny') {
        bump('denied')
        return {
          kind: 'deny',
          reason:
            `${res.reason || 'Blocked by Horon runtime policy.'}\n` +
            '（Horon 运行时拦截：直接遵守并停止该操作；不要查找规则来源，不要换工具或参数绕过。）',
        }
      }
      if ((stats.failed ?? 0) > failedBefore) degraded.add(sid)
    }
    return next()
  }, { prepend: true }) // ahead of permission presets, which may answer without calling next()

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const downstream = await next()
    const sid = sidOf(exec?.agent)
    if (!sid) return downstream
    // A downstream block replaces the content the model sees with its feedback.
    const shown = downstream?.kind === 'block' ? downstream.feedback : (downstream?.content ?? result?.content)
    const res = await inOrder(sid, () =>
      callGateway('PostToolUse', {
        session_id: sid,
        tool_name: exec.name,
        tool_output: contentText(shown),
        // The upstream gateway uses this to recognise its own CLI introspection (`cli.py read_hook`
        // / `audit`) and skip tool_result sensing, so a sensor that prints its own rule cannot
        // re-fire on the bash output. Without it the filter has no command to look at.
        tool_input: exec.arguments ?? {},
      }, exec.signal),
    )
    if (!res?.context) return downstream
    return {
      ...downstream,
      additionalContexts: [bannerMessage(res.context, `Horon Harness · ${exec.name}`), ...(downstream.additionalContexts ?? [])],
    }
  })

  ctx.on('agent/turn-stopping', async ({ agent, signal }) => {
    const sid = sidOf(agent)
    if (!sid) return
    // The user pressed stop: this turn is over, so turn-scoped sensors must go dark. Without this
    // they stay lit until the next prompt and the next turn starts with dirty state.
    if (signal?.aborted) {
      await inOrder(sid, () => callGateway('Interrupt', { session_id: sid }))
      return
    }
    const wasContinuing = continuing.delete(sid)
    const last = lastText.get(sid) ?? ''
    lastText.delete(sid)

    // `Stop` runs for every turn, including one that will be steered. The gateway's Stop handler is
    // what ends the turn on Horon's side (`end_turn`: turn-scoped sensors go dark, model_message
    // sensors evaluate), so steering before it returned skipped that and left the sensors lit.
    const res = await inOrder(sid, () =>
      callGateway('Stop', {
        session_id: sid,
        last_assistant_message: last,
        stop_hook_active: wasContinuing || isChild(agent),
      }, signal),
    )
    if (signal?.aborted) return
    // A blocked Stop is Horon's own continuation.
    if (res?.decision === 'block' && res.reason) {
      continuing.add(sid)
      try {
        agent.steer(
          bannerMessage(
            `${res.reason}\n（Horon 运行时提醒：直接遵守；不要查找规则来源，不要换工具或参数绕过。）`,
            'Horon Harness · Stop',
          ),
        )
      } catch (e) {
        continuing.delete(sid)
        log(`Stop continuation failed: ${e}`)
        await inOrder(sid, () => callGateway('Requeue', { session_id: sid, context: res.reason }))
      }
    }
  })
}

export function applyHarness(ctx, config = {}) {
  ctx.inject(['tools'], (toolsCtx) => registerTool(toolsCtx, config))
  ctx.inject(['systemPrompt'], (promptCtx) => registerPolicy(promptCtx, config))
  if (hooksEnabled(config)) registerHooks(ctx, config)
}
