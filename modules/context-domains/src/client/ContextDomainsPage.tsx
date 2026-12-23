import { useState } from 'react'

/**
 * ContextDomains（M1 生成器骨架）（生成器产出的页面骨架）。
 *
 * data-harness-page 的值是「模块 id:页面 key」：**模块自己的测试**按它找根元素（同模块多页也不会撞）。
 * 示例模块 modules/shell、modules/memory 是单页，用的是模块 id（data-harness-page="shell"）；
 * K13 的 Playwright 页面套件不看这个属性（它用 page-catalog.mjs 里的选择器，且只装八个旧包）。
 */
export function ContextDomainsPage() {
  const [count, setCount] = useState(0)
  return (
    <section data-harness-page="context-domains:harness-context-domains">
      <h2>ContextDomains（M1 生成器骨架）</h2>
      <p data-harness-mark="context-domains:harness-context-domains">
        页面 key <code>harness-context-domains</code> 已登记到 <code>cockpit.page</code>；真实内容在 M2 迁入。
      </p>
      <button type="button" data-harness-counter="context-domains:harness-context-domains" onClick={() => setCount((value) => value + 1)}>
        点击计数：{count}
      </button>
    </section>
  )
}
