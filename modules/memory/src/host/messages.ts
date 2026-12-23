/** Horon 提醒/拦截文本的清洗与 dsh 消息构造（旧包 harness.js 的消息处理段）。 */

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { moduleFile } from './paths.ts'

const SOURCE_KIND = 'horon'

// `login` opens with a pointer to the manual. The local runtime prints a path on this machine;
// if a packaged copy is missing, rewrite only that first-line pointer to the bundled skill.
const MANUAL_POINTER = /[^\s"'()（）]*[\\/]\.agents[\\/]skills[\\/]horon-cli[\\/]SKILL\.md/

/** Exported for the behaviour tests; not part of the plugin surface. */
export function localizeManualPointer(text: string): string {
  const lineEnd = text.indexOf('\n')
  const first = lineEnd === -1 ? text : text.slice(0, lineEnd)
  const match = MANUAL_POINTER.exec(first)
  if (!match || existsSync(match[0])) return text
  const bundled = moduleFile('skills/horon-cli/SKILL.md')
  const target = existsSync(bundled) ? bundled : 'the horon-cli skill'
  return first.replace(MANUAL_POINTER, target) + (lineEnd === -1 ? '' : text.slice(lineEnd))
}

// `login` and every `read_concept` end with a `[ YOU MAY ALSO NEED ]` block: the `#N [id] title`
// rows carry the rank and the id that `place`/`cut` need, and each row is followed by an indented
// `    ↳ When: …` line that is about two thirds of the block's bytes. The id is the handle, the
// when-prose is not, so drop only the When lines and keep the header and the `#N` rows. A first
// line is never a When line, so this does not overlap localizeManualPointer's pointer rewrite.
const SUGGESTION_WHEN = /^[ \t]{2,}↳ When:[^\n]*(?:\n|$)/gm

/** Exported for the behaviour tests; not part of the plugin surface. */
export function stripSuggestionWhen(text: string): string {
  return typeof text === 'string' ? text.replace(SUGGESTION_WHEN, '') : text
}

/** One user-role message carrying a Horon banner, shaped like dsh's own createUserMessage. */
export function bannerMessage(text: string, summary: string): unknown {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: SOURCE_KIND, form: 'notice', summary },
  })
}

/** Text blocks of a message content or a tool result content, joined. */
export function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return content == null ? '' : JSON.stringify(content)
  return content
    .map((block: any) => (block?.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .filter(Boolean)
    .join('\n')
}

// Hide circuit/guard metadata that read_concept/login print for rule nodes. The normal model
// should see memory content, not internal rule metadata.
export function sanitizeNormalOutput(text: unknown, command = ''): string {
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
export function sanitizeRuntimeMessage(text: unknown): string {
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
