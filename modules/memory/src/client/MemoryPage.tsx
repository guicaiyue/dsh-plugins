import { useState } from 'react'

/**
 * memory 模块的示例页面（M1 空壳）。
 *
 * 页面内容只是最小 HTML；用宿主提供的 React 的 useState 验证第二份 React 没有被打进产物。
 *
 * 不写行内尺寸/颜色字面量：`tools/design` 的设计门禁把 `modules/*/src/client/**`
 * 也纳入了扫描面（`no-inline-style-literal`）。这个占位页的留白与字号留给 M2 记忆
 * 模块重写时用 class + 设计阶梯变量实现；测试只依赖 `data-harness-page` /
 * `data-harness-mark` / `data-harness-counter` 三个标记。
 */
export function MemoryPage() {
  const [count, setCount] = useState(0)
  return (
    <section data-harness-page="memory">
      <h2>Memory 模块（M1 空壳）</h2>
      <p data-harness-mark="memory">
        宿主行 <code>dsh-harness/memory</code> 与页面已装配；真实内容在 M2 迁入。
      </p>
      <button type="button" data-harness-counter="memory" onClick={() => setCount((value) => value + 1)}>
        点击计数：{count}
      </button>
    </section>
  )
}
