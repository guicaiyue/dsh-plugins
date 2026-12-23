/**
 * 维护页的「命令参数拼装」（逐字搬自旧包 `client.js` 的 `maintenanceArgs` 与
 * `askCreateTag` / `askDeleteTag` / `askPlace` / `askCut` / `askSet` / `askUpdate` /
 * `askDelete` 的参数校验部分）。
 *
 * 把「校验 + 拼参数 + 决定要不要二次确认」做成纯函数：页面拿到 `WriteDecision` 后
 * 要么 `failWrite(section, message)`、要么 `askWrite(...)`（旧包同顺序）。
 * 校验口径冻结：`set` 只允许 `role` / `lifespan` / `active` / `on_fire` / `sensor_hook` /
 * `tool_guard`；`update` 只拼 `content --append` 或 `content --old --new`；`delete` 的
 * `kind` 走 `MAINTENANCE_DELETE_KINDS`，`name` / `tag` / `inhibition` 必带 value。
 */
import { MAINTENANCE_DELETE_VALUE_KINDS } from './constants.ts'
import type { MaintenanceInputs, WriteSection } from './constants.ts'

/** `decide*` 的结果：失败提示 或 待确认的写操作。 */
export type WriteDecision =
  | { readonly kind: 'fail'; readonly section: WriteSection; readonly message: string }
  | {
      readonly kind: 'confirm'
      readonly section: WriteSection
      readonly command: string
      readonly args: string[]
      readonly danger: boolean
    }

function fail(section: WriteSection, message: string): WriteDecision {
  return { kind: 'fail', section, message }
}

function confirm(
  section: WriteSection,
  command: string,
  args: string[],
  danger: boolean,
): WriteDecision {
  return { kind: 'confirm', section, command, args, danger }
}

/** 只读维护命令的参数（旧包 `maintenanceArgs`；`null` 表示必填项没填）。 */
export function maintenanceArgs(
  command: string,
  inputs: MaintenanceInputs,
  tokens: (value: unknown) => string[],
): string[] | null {
  if (command === 'audit') {
    const concepts = tokens(inputs.auditConcepts)
    if (concepts.length > 0) return ['--concept', ...concepts]
    const tag = String(inputs.auditTag ?? '').trim()
    return tag === '' ? [] : [tag]
  }
  if (command === 'compile') {
    const target = String(inputs.compileTarget ?? '').trim()
    if (target === '') return null
    const assume = tokens(inputs.compileAssume)
    return assume.length > 0 ? ['--target', target, '--assume', ...assume] : ['--target', target]
  }
  if (command === 'suggest_name') {
    const concept = String(inputs.suggestConcept ?? '').trim()
    return concept === '' ? null : [concept]
  }
  if (command === 'read_hook') {
    const concepts = tokens(inputs.hookConcepts)
    return concepts.length === 0 ? null : concepts
  }
  if (command === 'list_concepts') {
    const tag = String(inputs.listTag ?? '').trim()
    return tag === '' ? [] : ['--tag', tag]
  }
  return []
}

/** `create_tag <name>`（旧包 `askCreateTag`）。 */
export function decideCreateTag(name: string, missing: string): WriteDecision {
  if (name === '') return fail('tag', missing)
  return confirm('tag', 'create_tag', [name], false)
}

/** `delete_tag <name>`（旧包 `askDeleteTag`，危险操作）。 */
export function decideDeleteTag(name: string, missing: string): WriteDecision {
  if (name === '') return fail('tag', missing)
  return confirm('tag', 'delete_tag', [name], true)
}

/** `place <suggested> --in <owner> --at <rank>`（旧包 `askPlace`）。 */
export function decidePlace(
  placeSuggested: string,
  placeOwner: string,
  placeRank: string,
  missing: string,
  invalid: string,
): WriteDecision {
  const suggested = placeSuggested.trim()
  const owner = placeOwner.trim()
  const rank = placeRank.trim()
  if (suggested === '' || owner === '' || rank === '') return fail('edges', missing)
  if (!/^\d+$/.test(rank) || Number(rank) < 1 || Number(rank) > 1_000_000)
    return fail('edges', invalid)
  return confirm('edges', 'place', [suggested, '--in', owner, '--at', rank], false)
}

/** `cut <suggested...> --from <owner> [--both]`（旧包 `askCut`，危险操作）。 */
export function decideCut(
  cutSuggested: string,
  cutOwner: string,
  cutBoth: boolean,
  tokens: (value: unknown) => string[],
  missing: string,
): WriteDecision {
  const suggested = tokens(cutSuggested)
  const owner = cutOwner.trim()
  if (suggested.length === 0 || owner === '') return fail('edges', missing)
  return confirm(
    'edges',
    'cut',
    [...suggested, '--from', owner, ...(cutBoth ? ['--both'] : [])],
    true,
  )
}

/** `set` 的输入快照（旧包 `askSet` 读到的全部 state）。 */
export interface SetDraft {
  readonly target: string
  readonly prop: string
  readonly value: string
  readonly lifespan: string
  readonly activationRule: string
  readonly matchPattern: string
  readonly tool: string
  readonly adapter: string
  readonly argsPattern: string
  readonly jev: string
  readonly jevThreshold: string
}

/** `set <target> <prop> <value> [...]`（旧包 `askSet`，危险操作）。 */
export function decideSet(draft: SetDraft, missing: string, invalid: string): WriteDecision {
  const target = draft.target.trim()
  const value = draft.value.trim()
  if (target === '' || value === '') return fail('circuit', missing)
  const writeArgs = [target, draft.prop, value]
  if (draft.prop === 'role') {
    if (value === 'sensor' && draft.lifespan !== '') writeArgs.push('--lifespan', draft.lifespan)
    if ((value === 'logic' || value === 'guard') && draft.activationRule.trim() !== '')
      writeArgs.push('--activation-rule', draft.activationRule.trim())
  }
  if (draft.prop === 'sensor_hook') {
    if (draft.matchPattern.trim() !== '')
      writeArgs.push('--match-pattern', draft.matchPattern.trim())
    if (draft.tool.trim() !== '') writeArgs.push('--tool', draft.tool.trim())
    if (draft.adapter !== '') writeArgs.push('--adapter', draft.adapter)
    for (const question of draft.jev
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean))
      writeArgs.push('--jev', question)
    if (draft.jevThreshold.trim() !== '') {
      const threshold = Number(draft.jevThreshold.trim())
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) return fail('circuit', invalid)
      writeArgs.push('--jev-threshold', draft.jevThreshold.trim())
    }
  }
  if (draft.prop === 'tool_guard') {
    if (draft.argsPattern.trim() !== '') writeArgs.push('--args-pattern', draft.argsPattern.trim())
    if (draft.adapter !== '') writeArgs.push('--adapter', draft.adapter)
  }
  return confirm('circuit', 'set', writeArgs, true)
}

/** `update <target> content --append <text>` / `--old <old> --new <new>`（旧包 `askUpdate`）。 */
export function decideUpdate(
  targetRaw: string,
  mode: string,
  appendRaw: string,
  oldRaw: string,
  newRaw: string,
  missing: string,
  invalid: string,
): WriteDecision {
  const target = targetRaw.trim()
  if (target === '') return fail('edit', missing)
  if (target.startsWith('-')) return fail('edit', invalid)
  let writeArgs: string[]
  if (mode === 'append') {
    if (appendRaw.trim() === '') return fail('edit', missing)
    if (appendRaw.startsWith('-')) return fail('edit', invalid)
    writeArgs = [target, 'content', '--append', appendRaw]
  } else {
    if (oldRaw.trim() === '' || newRaw.trim() === '') return fail('edit', missing)
    if (oldRaw.startsWith('-') || newRaw.startsWith('-')) return fail('edit', invalid)
    writeArgs = [target, 'content', '--old', oldRaw, '--new', newRaw]
  }
  return confirm('edit', 'update', writeArgs, true)
}

/** `delete <target> [<kind> [<value>]]`（旧包 `askDelete`，危险操作）。 */
export function decideDelete(
  targetRaw: string,
  kind: string,
  valueRaw: string,
  missing: string,
  invalid: string,
): WriteDecision {
  const target = targetRaw.trim()
  if (target === '') return fail('delete', missing)
  if (target.startsWith('-')) return fail('delete', invalid)
  if (kind === '') return confirm('delete', 'delete', [target], true)
  if (MAINTENANCE_DELETE_VALUE_KINDS.has(kind)) {
    const value = valueRaw.trim()
    if (value === '') return fail('delete', missing)
    if (value.startsWith('-')) return fail('delete', invalid)
    return confirm('delete', 'delete', [target, kind, value], true)
  }
  return confirm('delete', 'delete', [target, kind], true)
}
