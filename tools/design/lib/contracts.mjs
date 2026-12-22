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
]

/**
 * A surface that can carry CSS. `text` is static CSS (template expressions are
 * replaced by `\u0000`, one sentinel per expression); `start` is the absolute
 * offset of `text` inside the file, so a local index + start is a file offset.
 *
 * @typedef {Object} StyleBlock
 * @property {'css'|'template'|'array'|'inline'|'jsx'} kind
 * @property {string} text
 * @property {number} start
 * @property {number} line 1-based line of `text[0]` in the file
 * @property {Array<[number, number]>} dynamic absolute ranges replaced by sentinels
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

/** Files that are generated or bundled and must never be linted or fixed. */
export const GENERATED_PATHS = [
  /packages\/dsh-design-system\/client\//,
  /\/lib\//,
  /\/dist\//,
  /panel\/index\.html$/,
]

/** Generated artifacts copied into another package verbatim (never linted). */
export const VENDORED_PATHS = [
  /packages\/dsh-horon\/web\/design-system\.css$/,
]

/** Frontend files a project scan may include. */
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

/** Package directories excluded from the design lint (generated gallery bundle). */
export const EXCLUDED_PROJECTS = ['dsh-design-system']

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

/** Map a file path to its workspace package directory (`packages/<name>`). */
export function packageOf(file) {
  const m = String(file).match(/^(?:\.\.\/)?packages\/([^/]+)/)
  return m ? `packages/${m[1]}` : null
}
