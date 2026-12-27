#!/usr/bin/env node
/**
 * Wire the `lint:design` Nx target into the frontend projects' `project.json`.
 *
 * The target list is data, not something to hand-edit one file at a time: this
 * script is the single source, so CI (or a reviewer) can re-run it to converge.
 *
 *   node tools/design/install-targets.mjs           # write missing/different targets
 *   node tools/design/install-targets.mjs --check   # exit 1 if any target is missing/different
 *
 * Write mode is idempotent and minimally invasive: the target block is inserted
 * after the opening of `"targets"` and every other byte of the file is kept as
 * is (2-space JSON, trailing newline). A file whose target already matches is
 * left untouched, so a second run produces an empty diff.
 *
 * Deliberately dependency-free (no imports from lib/) so it runs before the CLI
 * modules exist and never drags the checker into a bootstrap step.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** Projects (repo-relative dirs) that render plugin UI and must pass the design checks. */
export const PROJECTS = [
  'modules/archify',
  'modules/credentials',
  'modules/context-domains',
  'modules/distribution',
  'modules/memory',
  'modules/shell',
  'libs/ui',
  // 共享生产组件库（阶段 2 起）：业务白名单让 `.ds-*` 样式不参与自造/覆盖规则，
  // 但 `src/styles.ts` 的补充 CSS 仍要过颜色/阶梯检查（见 tools/design/docs/RULES.md）。
  'libs/ui-react',
]

/** The target every project gets. Keep in sync with nx.json targetDefaults. */
export const TARGET = {
  executor: 'nx:run-commands',
  options: {
    command: 'node ../../tools/design/cli.mjs lint --project . --fail',
    cwd: '{projectRoot}',
  },
}

const TARGET_NAME = 'lint:design'

function projectFile(project) {
  return path.join(ROOT, project, 'project.json')
}

/** Order-insensitive JSON form, so key order never reports a false difference. */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    )
  }
  return value
}

function same(a, b) {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
}

/** Render the target as a JSON block indented for its position inside `targets`. */
function targetBlock(indent) {
  const rendered = JSON.stringify({ [TARGET_NAME]: TARGET }, null, 2)
  return rendered
    .split('\n')
    .slice(1, -1) // drop the synthetic outer braces
    .map((line) => indent + line.slice(2)) // re-anchor the synthetic 2-space nesting to `indent`
    .join('\n')
}

/**
 * Insert the target block as the first entry of `targets`, preserving every
 * other byte of the file.
 */
function insertTarget(text) {
  const opening = /^([ \t]*)"targets"[ \t]*:[ \t]*\{[ \t]*\r?\n/m.exec(text)
  if (!opening) {
    throw new Error('no multi-line "targets": { } block to insert into')
  }
  const at = opening.index + opening[0].length
  const childIndent = opening[1] + '  '
  return `${text.slice(0, at)}${targetBlock(childIndent)},\n${text.slice(at)}`
}

/** Replace an existing (out-of-date) target via full re-serialisation. */
function replaceTarget(json) {
  json.targets[TARGET_NAME] = TARGET
  return `${JSON.stringify(json, null, 2)}\n`
}

/** Everything except the managed target, for the "no collateral edits" guard. */
function restOf(json) {
  if (!json.targets) return json
  const { [TARGET_NAME]: _managed, ...others } = json.targets
  return { ...json, targets: others }
}

/**
 * @returns {{ status: 'ok'|'missing'|'differs', text?: string, error?: string }}
 */
function plan(project) {
  const file = projectFile(project)
  let text
  let json
  try {
    text = readFileSync(file, 'utf8')
    json = JSON.parse(text)
  } catch (error) {
    return { status: 'missing', error: `${file}: ${error.message}` }
  }
  if (!json.targets || typeof json.targets !== 'object') {
    return { status: 'missing', error: `${file}: no "targets" object` }
  }
  const current = json.targets[TARGET_NAME]
  if (same(current, TARGET)) return { status: 'ok' }

  const next = current === undefined ? insertTarget(text) : replaceTarget(json)

  // Guard: the edit must parse and must not touch anything else.
  let parsed
  try {
    parsed = JSON.parse(next)
  } catch (error) {
    return { status: 'missing', error: `${file}: produced invalid JSON (${error.message})` }
  }
  if (!same(parsed.targets?.[TARGET_NAME], TARGET)) {
    return { status: 'missing', error: `${file}: inserted target does not round-trip` }
  }
  if (!same(restOf(parsed), restOf(json))) {
    return { status: 'missing', error: `${file}: insert would change unrelated fields` }
  }
  const normalized = next.endsWith('\n') ? next : `${next}\n`
  return { status: current === undefined ? 'missing' : 'differs', text: normalized }
}

function main(argv) {
  const check = argv.includes('--check')
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('usage: node tools/design/install-targets.mjs [--check]')
    console.log(`adds the ${TARGET_NAME} target to: ${PROJECTS.join(', ')}`)
    return 0
  }

  let failed = 0
  for (const project of PROJECTS) {
    const result = plan(project)
    if (result.error) {
      failed += 1
      console.error(`ERROR   ${project}: ${result.error}`)
      continue
    }
    if (result.status === 'ok') {
      console.log(`ok      ${project}`)
      continue
    }
    if (check) {
      failed += 1
      console.error(`${result.status} ${project} (run without --check to write)`)
      continue
    }
    writeFileSync(projectFile(project), result.text)
    console.log(`${result.status === 'missing' ? 'added  ' : 'updated'} ${project}`)
  }

  if (check) {
    if (failed > 0) {
      console.error(
        `\n${failed} project(s) missing or out of date — run: node tools/design/install-targets.mjs`,
      )
      return 1
    }
    console.log(`\nall ${PROJECTS.length} projects carry the ${TARGET_NAME} target`)
    return 0
  }
  return failed > 0 ? 1 : 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
