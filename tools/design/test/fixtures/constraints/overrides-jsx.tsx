// Fixture: role/scale variable redefinition through a JSX style object.
export function Card({ accent }: { accent: string }) {
  return <div style={{ '--text': '#ffffff', '--fs-md': 15, color: '#abcdef' }} />
}
