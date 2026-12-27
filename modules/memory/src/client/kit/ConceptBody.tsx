import { useMemo } from 'react'
import type { ReactNode } from 'react'

/** 只排版常见的标题、段落、列表和代码，不解析 HTML 或加载正文中的外部资源。 */
function blocks(content: string) {
  const output: ReactNode[] = []
  let lines: string[] = []
  let fence = ''
  const flush = () => {
    if (!lines.length) return
    const text = lines.join('\n')
    const key = output.length
    if (fence) output.push(<pre key={key}><code>{text}</code></pre>)
    else if (lines.every(line => /^[-*] +/.test(line))) {
      output.push(<ul key={key}>{lines.map((line, i) => <li key={i}>{line.slice(2)}</li>)}</ul>)
    } else output.push(<p key={key}>{text}</p>)
    lines = []
  }
  for (const line of content.split(/\r?\n/)) {
    if (fence) {
      if (line.trim() === fence) {
        flush()
        fence = ''
      } else lines.push(line)
      continue
    }
    const marker = line.match(/^(?:`{3,}|~{3,})/)?.[0]
    const heading = line.match(/^#{1,6}\s+(.+)$/)?.[1]
    if (marker || heading || !line.trim()) {
      flush()
      if (marker) fence = marker
      if (heading) output.push(<h5 key={output.length}>{heading}</h5>)
    } else lines.push(line)
  }
  flush()
  return output
}

export function ConceptBody({ content }: { content: string }) {
  const formatted = useMemo(() => blocks(content), [content])
  return <div className="dshhw-concept-content">{formatted}</div>
}
