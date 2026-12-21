/* Lint/fix CLI fixture: deliberately off-spec so `lint --fail` exits 1. */
const CSS = `
.fix-card {
  display: flex;
  color: #ffffff;
  font-size: 11.5px;
  border-radius: 8px;
  width: 320px;
}
`
export const style = CSS
