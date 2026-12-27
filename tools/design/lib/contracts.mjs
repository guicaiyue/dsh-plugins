/**
 * Shared contracts for tools/design.
 *
 * Every module in tools/design imports types/shapes from here; modules must not
 * reach into each other's internals (extract/ does not import rules/, rules/ do
 * not import fix/, etc.). Keep this file dependency-free so tests can import it
 * without a build step.
 */

/** Rule ids emitted by the program checks. Must match design/ui-spec.json rules. */
export const RULES = [
  'no-raw-color',
  'fs-on-scale',
  'radius-on-scale',
  'ctl-on-scale',
  'no-custom-component',
  'no-inline-style-literal',
  'no-tw-arbitrary',
  'no-fixed-width',
  // Business files must not override `.ds-*` shared-control appearance or
  // redefine role / scale variables in a local scope (use `@dsh-harness/ui-react`
  // components and the theme roots instead).
  'no-shared-override',
]

/**
 * A surface that can carry CSS. `text` is static CSS (template expressions are
 * replaced by `\u0000`, one sentinel per expression); `start` is the absolute
 * offset of `text` inside the file, so a local index + start is a file offset.
 *
 * `kind` says where the text came from. `css`/`template`/`array`/`inline` blocks
 * are slices of the file, so `start + index` is a real file offset. `jsx`, `attr`,
 * `dom` and `element` blocks are **synthesized** (the extractor re-writes a JSX
 * style object property, a presentation attribute, a DOM write or a control
 * element fact into CSS/declaration-shaped text); they carry `line` (the real
 * source line) but no editable file range, so rules never attach an `edit` to
 * them.
 *
 * @typedef {Object} StyleBlock
 * @property {'css'|'template'|'array'|'inline'|'jsx'|'attr'|'dom'|'element'} kind
 * @property {string} text
 * @property {number} start
 * @property {number} line 1-based line of `text[0]` in the file
 * @property {Array<[number, number]>} dynamic absolute ranges replaced by sentinels
 * @property {{ tag?: string, role?: string, className?: string, via?: 'jsx'|'create'|'dom' }} [element]
 *   fact carried by a synthesized `element` block (`no-custom-component`)
 */

/**
 * Machine model generated from design/ui-spec.json + design/designs/*.json +
 * spec/kit.css. `roles` values are concrete colors per design and mode.
 *
 * @typedef {Object} Model
 * @property {string} active
 * @property {string[]} designs
 * @property {Record<string, { desc: string, values: Record<string, { light: string, dark: string }> }>} roles
 * @property {Record<string, { var: string, steps: Record<string, string> }>} scales
 * @property {Record<string, { desc: string, classes: string[], variants: string[], sizes: string[] }>} components
 * @property {string[]} kitClasses
 */

/**
 * A lint finding. `edit` (when present) is an absolute range in the file and the
 * replacement text; `fixable` is false when the finding needs a human decision.
 *
 * @typedef {Object} Violation
 * @property {string} file
 * @property {number} line
 * @property {string} rule
 * @property {string} message
 * @property {string} [suggestion]
 * @property {number} confidence 0..1
 * @property {boolean} fixable
 * @property {{ start: number, end: number, text: string }} [edit]
 */

/**
 * @typedef {Object} LintResult
 * @property {number} total
 * @property {string[]} files
 * @property {Record<string, number>} byRule
 * @property {Record<string, number>} byFile
 * @property {Violation[]} issues
 */

/** Baseline is `package -> rule -> count`; only increases are refusals. */
/** @typedef {Record<string, Record<string, number>>} Baseline */

/**
 * Files that are generated or bundled and must never be linted or fixed.
 * `/generated/` covers `libs/ui/src/generated/design-data.ts` (written by
 * `libs/ui/scripts/build.mjs` from `design/` + `spec/`) and
 * `packages/dsh-harness/src/generated/modules.ts` (written by the manifest
 * generator): both are outputs, so finding a hard-coded colour there would be a
 * finding about the generator's input, never about the generated file.
 */
export const GENERATED_PATHS = [
  /\/generated\//,
  /\/lib\//,
  /\/dist\//,
  /panel\/index\.html$/,
]

/** Generated artifacts copied into another package verbatim (never linted). */
export const VENDORED_PATHS = [
  // 旧包 `web/design-system.css` 的副本（旧包在 ME4 删除，现居 modules/memory/web）；
  // 模块项目的 glob 只扫 `src/client/**`，所以这条当前不会命中，留着防止以后把 `web/` 纳入扫描时误报。
  /modules\/memory\/web\/design-system\.css$/,
]

/**
 * Workspace directory roots whose direct children are projects. A project is
 * the unit the baseline and the allowlist are keyed on, so `modules/memory`,
 * `libs/ui` and `modules/shell` are three projects with three independent
 * ratchets. `tools/` is deliberately absent: it is author-side tooling, not
 * shipped browser code.
 */
export const PROJECT_ROOTS = ['packages', 'libs', 'modules']

/** Frontend files a `packages/<name>` project scan may include. */
export const FRONTEND_GLOBS = [
  'client.js',
  'web/**/*.css',
  'web/**/*.js',
  'client/**/*.js',
  'client/**/*.tsx',
  'src/client/**/*.ts',
  'src/client/**/*.tsx',
  'src/client/**/*.js',
]

/**
 * Browser code inside `libs/<name>` (shared libraries — today the design system
 * kit `libs/ui`). The runtime modules live in `src/**`. Not scanned on purpose:
 * `design/**` and `spec/**` are the spec source the kit is generated from and
 * `tools/design/tokens.mjs` audits, `scripts/**` is author tooling, and
 * `src/generated/**` is build output (see `GENERATED_PATHS`).
 */
export const LIB_FRONTEND_GLOBS = ['src/**/*.ts', 'src/**/*.tsx', 'src/**/*.js', 'src/**/*.jsx']

/**
 * Which `libs/*` projects are browser libraries (i.e. `LIB_FRONTEND_GLOBS`
 * applies to them). `libs/ui` is the design-system kit; `libs/kernel` and
 * `libs/dsh-api` are host / type libraries whose `src/**` is node code, so they
 * are not design surfaces. A new browser-side shared library has to be added
 * here — the alternative (globbing the whole `src` tree of every library) would
 * drag host code into the gate and make the baseline say things about files that
 * can never carry a style.
 */
export const LIB_PROJECTS = ['libs/ui', 'libs/ui-react']

/**
 * Browser code inside a `modules/<id>` project. The M2 module layout puts the
 * DOM layer in `client/`, the Cordis host in the module root and pure logic in
 * `shared/`; only `client/` can carry CSS, so only `src/client/**` is scanned
 * (the module root and `shared/` are host/node code).
 */
export const MODULE_FRONTEND_GLOBS = [
  'src/client/**/*.ts',
  'src/client/**/*.tsx',
  'src/client/**/*.js',
  'src/client/**/*.jsx',
]

/** Project directories excluded from the design lint (none since SH5 deleted `dsh-design-system`). */
export const EXCLUDED_PROJECTS = []

/** Where the allowlist and baseline live (relative to the repo root). */
export const BASELINE_PATH = 'design/lint-baseline.json'
export const ALLOWLIST_PATH = 'design/lint-allow.json'

/**
 * Input to a program rule: the machine model, the file being checked, and the
 * extracted style blocks (each with file-absolute start/line).
 *
 * @typedef {Object} RuleContext
 * @property {Model} model
 * @property {string} file
 * @property {StyleBlock[]} blocks
 * @property {string} [source] full file text (for text-level rules)
 */

/**
 * @typedef {(ctx: RuleContext) => Violation[]} RuleFn
 */

/**
 * Run the program rules over one file's blocks. Aggregates rule functions.
 * @param {RuleContext} ctx
 * @returns {Violation[]}
 */
export function runRules(ctx) {
  // Implemented by lib/rules/index.mjs; this fallback keeps CLI imports safe.
  return []
}

/** Default CLI flags shared by lint/fix/report. */
export const CLI = {
  lint: 'lint --all|--affected|--project <dir> [--json] [--fail] [--format=agent|markdown|sarif] [--max N]',
  fix: 'fix --project <dir> [--write] [--rules=a,b] [--json]',
  baseline: 'baseline [--update] [--force]',
  report: 'report --format=markdown|sarif [--out <file>]',
  model: 'model [--out <file>]',
}

/** Deterministic JSON stringify used by baselines/reports. */
export function stableJson(value) {
  return JSON.stringify(value, null, 2) + '\n'
}

/**
 * Map a file path to its workspace project directory — `packages/<name>`,
 * `libs/<name>` or `modules/<id>`. Returns null for anything outside those
 * three trees (and for a file sitting directly in a tree root, e.g.
 * `modules/README.md`, because a project name never contains a dot).
 *
 * This is the key the baseline, the allowlist and the report group by, so a
 * module owns its own ratchet instead of everything landing in `other`.
 */
export function packageOf(file) {
  const m = String(file).match(/^(?:\.\.\/)*(packages|libs|modules)\/([A-Za-z0-9_-]+)(?:\/|$)/)
  return m ? `${m[1]}/${m[2]}` : null
}

/** Is this key a workspace project directory (`packages/x`, `libs/x`, `modules/x`)? */
export function isWorkspaceProject(key) {
  return /^(?:packages|libs|modules)\/[A-Za-z0-9_-]+$/.test(String(key))
}
