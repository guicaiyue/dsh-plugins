// Fixture: vanilla DOM adapter — document.createElement is not React.
export function make(doc: Document) {
  const button = doc.createElement('button')
  button.textContent = 'ok'
  return button
}
