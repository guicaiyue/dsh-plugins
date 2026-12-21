// Fixture: CSS carried by one template literal, applied through `style.textContent`.
export function injectStyle(document) {
  const CSS = `
.greeting {
  color: var(--text);
  font-size: 11.5px;
  border-radius: 8px;
}
`
  const style = document.createElement('style')
  style.dataset.plugin = 'fixture'
  style.textContent = CSS
  document.head.appendChild(style)
}
