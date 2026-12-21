/* Fix-layer fixture: the template has two dynamic expressions, so any edit
   overlapping those spans must be refused instead of "guessed". */
export const CSS = `
.dyn-sample {
  color: ${accent};
  font-size: 11.5px;
  border-radius: 8px;
}
`
