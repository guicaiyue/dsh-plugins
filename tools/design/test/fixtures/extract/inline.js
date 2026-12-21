// Fixture: a stylesheet that only exists inside a `textContent` assignment.
export function paint(document, accent) {
  const style = document.createElement('style')
  style.textContent = `
.inline-only {
  color: ${accent};
  padding: 4px;
}
`
  document.head.appendChild(style)
}
