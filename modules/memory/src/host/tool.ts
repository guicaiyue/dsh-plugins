/** `horon` 工具：正常模型只看到记忆读写命令与 `project` 子命令（旧包 harness.js 的工具段）。 */

import path from 'node:path'
import { DEFAULT_PROJECT_DIR } from './project.ts'
import { runProject } from './project-run.ts'
import { takeEmbeddingFailures } from './embedding.ts'
import { stripSuggestionWhen, sanitizeNormalOutput } from './messages.ts'
import { runPython } from './python.ts'
import type { HarnessConfig, HostCtx, ToolExecLike } from './types.ts'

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
  'delete',
])
const NORMAL_ADD_KINDS = new Set(['name', 'tag'])
const NORMAL_SET_PROPS = new Set(['name', 'when_to_read'])
const NORMAL_DELETE_KINDS = new Set(['name', 'tag', 'when_to_read'])

export function assertNormalCommand(args: unknown): asserts args is string[] {
  if (!Array.isArray(args) || args.length === 0) throw new Error('args must be a non-empty array')
  const [command, ...rest] = args as unknown[]
  if (!NORMAL_COMMANDS.has(String(command))) throw new Error(`Unknown command: ${String(command)}`)
  if (command === 'add' && !NORMAL_ADD_KINDS.has(rest[1] as string)) {
    throw new Error('Invalid arguments for add.')
  }
  if (command === 'set' && !NORMAL_SET_PROPS.has(rest[1] as string)) {
    throw new Error('Invalid arguments for set.')
  }
  if (command === 'delete') {
    const kind = rest[1] as string | undefined
    const value = rest[2] as string | undefined
    if (!rest[0]) throw new Error('Invalid arguments for delete.')
    if (kind === undefined) {
      if (value !== undefined) throw new Error('Invalid arguments for delete.')
    } else if (!NORMAL_DELETE_KINDS.has(kind)) {
      // Circuit/guard properties stay with the maintenance side.
      throw new Error('Invalid arguments for delete.')
    } else if (kind === 'when_to_read') {
      if (value !== undefined) throw new Error('Invalid arguments for delete.')
    } else if (!value) {
      throw new Error('Invalid arguments for delete.')
    }
  }
}

function projectNoteFor(projectOn: boolean, projectDir: string): string {
  if (!projectOn) return ''
  return (
    ` Project knowledge subcommands run locally against the current session workspace's ${projectDir} ` +
    `(no Horon service): ["project", "root"], ["project", "open", "<domain>..."], ` +
    `["project", "read", "<domain>/<leaf>..."], ["project", "read", "--path", "<repo-relative file>"], ` +
    `["project", "miss", "--query", "<q>", "--walked", "<...>", "--found", "<...>"], and ["project", "check"]. ` +
    `Memory commands: read the horon-cli skill; project subcommands: read the horon-project skill. `
  )
}

export function registerTool(ctx: HostCtx, config: HarnessConfig): void {
  const projectOn = config?.project !== false
  const projectDir = config?.projectDir ?? DEFAULT_PROJECT_DIR
  const projectMissLog = config?.projectMissLog
  const projectNote = projectNoteFor(projectOn, projectDir)
  ctx.tools?.register({
    name: 'horon',
    description:
      `Horon memory commands. Pass each argument as one array item; no shell quoting is applied. ` +
      `Read the horon-cli skill before first use. ` +
      `Read: login, recent, search_keyword, search_semantic, read_concept, list_tags. ` +
      `Write: create_concept, update, add (name/tag), set (name/when_to_read), delete (node / name|tag / when_to_read). ` +
      projectNote,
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
      render: (_args: unknown, value: string) => [{ type: 'text', text: value }],
    },
    async execute(args: { args?: unknown } | undefined, exec: ToolExecLike | undefined): Promise<string> {
      if (projectOn && Array.isArray(args?.args) && (args.args as unknown[])[0] === 'project') {
        const cwd = exec?.agent?.session?.header?.cwd
        if (typeof cwd !== 'string' || cwd.trim() === '') {
          throw new Error(
            'horon project requires the session working directory: exec.agent.session.header.cwd is missing (缺少会话工作目录)',
          )
        }
        const result = runProject((args.args as string[]).slice(1), {
          cwd,
          projectDir,
          missLog: projectMissLog,
        })
        const text = `${result.out ?? ''}${result.err ?? ''}`
        if (result.code !== 0) {
          throw new Error(`horon project exited with code ${result.code}\n${text}`)
        }
        return text
      }
      assertNormalCommand(args?.args)
      const argv = args.args
      // The CLI records reads and audit entries under the dsh session the call came from.
      const sessionId = exec?.agent?.id == null ? undefined : String(exec.agent.id)
      const cliArgs =
        argv[0] === 'login' && !argv.includes('--without-manual')
          ? [...argv, '--without-manual']
          : argv
      const result = await runPython(config, path.join('frontend', 'cli.py'), cliArgs, {
        env: sessionId ? { HORON_DSH_SESSION_ID: sessionId } : {},
        signal: exec?.signal,
      })
      if (result.notReady) return result.notReady
      const { code, out, err } = result
      // 上游把嵌入后置钩子的失败吞成 warning（`_db_common.py:210-220`）：成功与否不能只看
      // `code === 0`。remote 模式记 degraded 并在输出末尾补「向量未写入 + 原因」；off 模式
      // 是预期内的本地拒绝（只计数，不污染输出）。
      const afterHook = takeEmbeddingFailures(err)
      const text = stripSuggestionWhen(sanitizeNormalOutput(out + afterHook.text, cliArgs[0]))
      if (code !== 0) throw new Error(`horon exited with code ${code}\n${text}`)
      // No oversize note of our own: the CLI already prints OVERSIZE_READ_NOTE per node
      // (`cli.py` OVERSIZE_BYTES) and judges one node at a time. Here `text` is the whole batch,
      // so `read_concept 93 125` (two ordinary nodes) would always look over the line.
      return afterHook.note === undefined ? text : `${text}\n${afterHook.note}`
    },
  })
}
