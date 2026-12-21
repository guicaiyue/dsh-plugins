// Fixture: two template expressions, to prove sentinels and offset recovery.
export function build(accent, shade) {
  return `
.dynamic-one { color: ${accent}; background: ${shade(accent)}; }
.dynamic-one:hover { border-color: var(--border); }
`
}
