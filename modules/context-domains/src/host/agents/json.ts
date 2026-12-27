export function parseAgentJson(text: string): unknown {
  const parsed: unknown = JSON.parse(text)
  const stack: (Set<string> | null)[] = []
  let keyExpected = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '{' || char === '[') {
      keyExpected = char === '{'
      stack.push(keyExpected ? new Set<string>() : null)
      if (stack.length > 64) throw new SyntaxError('Preset JSON nesting exceeds the limit')
    } else if (char === '}' || char === ']') {
      stack.pop()
      keyExpected = false
    } else if (char === ',') {
      keyExpected = stack.at(-1) instanceof Set
    } else if (char === '"') {
      const start = index++
      while (text[index] !== '"') {
        if (text[index] === '\\') index += 1
        index += 1
      }
      if (keyExpected) {
        const key = JSON.parse(text.slice(start, index + 1)) as string
        const current = stack.at(-1)
        if (current?.has(key)) throw new SyntaxError('Preset JSON contains a duplicate field')
        current?.add(key)
        keyExpected = false
      }
    }
  }
  return parsed
}
