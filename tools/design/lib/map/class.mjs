/**
 * Class mapping: a hand-written class → the `.ds-*` component it is imitating.
 *
 * `no-custom-component` fires on classes whose *last segment* is a component
 * noun (`btn`, `card`, `chip`, …) but that are not kit classes. This module
 * turns that noun into a candidate component class and states how sure it can
 * be: the suffix map is mechanical, but which component a `.lp-pop` should
 * become is a design decision, so confidence stays in the 0.5–0.8 band and
 * findings are never auto-fixed.
 *
 * A class is read the same way the kit names its own parts:
 *   `dap-btn--sm`     → block `dap-btn`      → last segment `btn`
 *   `dwc-card__title` → block `dwc-card`      → last segment `card`
 */

/** Component nouns → the kit class that owns that appearance. */
export const SUFFIX_MAP = {
  btn: 'ds-btn',
  button: 'ds-btn',
  chip: 'ds-chip',
  pill: 'ds-chip',
  tag: 'ds-chip',
  badge: 'ds-badge',
  card: 'ds-card',
}

/** Block of a class name: everything before `__` and before a `--modifier`. */
export function classBlock(name) {
  return String(name ?? '')
    .split('__')[0]
    .replace(/--.*$/, '')
}

/** Last dash/underscore segment of a class block (`dap-btn--sm` → `btn`). */
export function lastSegment(name) {
  const segments = classBlock(name).split(/[-_]/).filter(Boolean)
  return segments[segments.length - 1] ?? ''
}

/** Is this noun a component noun `no-custom-component` should catch? */
export function isComponentSegment(segment) {
  return Object.prototype.hasOwnProperty.call(SUFFIX_MAP, String(segment))
}

/**
 * Candidate kit class for a custom class, plus how well the model knows it.
 *
 * @param {import('../contracts.mjs').Model} model
 * @param {string} name custom class name (no leading dot)
 * @returns {{ className: string, segment: string, block: string, component: string|null, known: boolean, confidence: number }}
 */
export function nearestComponent(model, name) {
  const segment = lastSegment(name)
  const className = SUFFIX_MAP[segment] ?? ''
  const components = model?.components ?? {}
  const kitClasses = model?.kitClasses ?? []

  let component = null
  if (className) {
    for (const [id, entry] of Object.entries(components)) {
      if ((entry?.classes ?? []).includes(className)) {
        component = id
        break
      }
    }
  }

  const known = Boolean(className) && (kitClasses.includes(className) || component !== null)
  // `pill`/`tag` are a judgement call (chip is the closest kit part), so they
  // never claim the same confidence as an exact noun like `card`.
  let confidence = 0.55
  if (known) confidence = segment === 'pill' || segment === 'tag' ? 0.65 : 0.8
  else if (className) confidence = 0.6

  return { className, segment, block: classBlock(name), component, known, confidence }
}
