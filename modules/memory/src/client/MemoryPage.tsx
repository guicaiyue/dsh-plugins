import { useState } from 'react'

/**
 * memory 模块的示例页面（M1 空壳）。
 *
 * 页面内容只是最小 HTML；用宿主提供的 React 的 useState 验证第二份 React 没有被打进产物。
 */
export function MemoryPage() {
  const [count, setCount] = useState(0)
  return (
    <section data-harness-page="memory" style={{ padding: '24px 28px', fontFamily: 'inherit' }}>
      <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>Memory 模块（M1 空壳）</h2>
      <p data-harness-mark="memory" style={{ margin: '0 0 12px' }}>
        宿主行 <code>dsh-harness/memory</code> 与页面已装配；真实内容在 M2 迁入。
      </p>
      <button type="button" data-harness-counter="memory" onClick={() => setCount((value) => value + 1)}>
        点击计数：{count}
      </button>
    </section>
  )
}
