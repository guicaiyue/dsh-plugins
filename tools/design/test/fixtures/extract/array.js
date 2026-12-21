// Fixture: an array of per-section stylesheets joined into one string.
const HIDE_ATTR = 'data-hidden'

export function styles(document) {
  const CSS = [
    // A whole rule that hides a marked row.
    `[${HIDE_ATTR}]{display:none !important}`,

    '.array-two{display:flex;gap:8px;border-radius:8px}',

    // Declaration-only fragment.
    'color: var(--text-2);',
  ].join('\n')

  const style = document.createElement('style')
  style.textContent = CSS
  document.head.appendChild(style)
  return style
}
