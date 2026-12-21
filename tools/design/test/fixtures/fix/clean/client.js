/* Lint CLI fixture: already on-spec, so `lint --fail` exits 0. */
const CSS = `
.plain {
  display: flex;
  color: var(--text);
  font-size: var(--fs-2xs);
  border-radius: var(--r-sm);
  max-width: 100%;
}
`
export const style = CSS
