// Fixture: strings that must NOT be mistaken for CSS.
export const metadata = `{ "name": "fixture", "count": 2 }`

export const greeting = 'hello, world'

export function describe(item) {
  const text = `name: ${item.name}, id: ${item.id}, tags: ${item.tags.length}`
  const objectLiteral = `{ display: flex }`
  return { text, objectLiteral }
}

export const classes = ['card', 'card--raised', 'card__body'].join(' ')
