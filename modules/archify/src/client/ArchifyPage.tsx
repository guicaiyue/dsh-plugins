/**
 * 驾驶舱「架构建模」页（`cockpit.page` key `archify-projects`，标签「架构建模」，order 16）。
 *
 * 模块清单只认这个组件导出，所以这里只做「取入口块发布的翻译函数 + 渲染页面本体」：
 * 页面本体在 `page.tsx`（`StudioPage`，搬自旧包 `src/client/page.tsx`，行为未改）。
 * 真正渲染进 `cockpit.page` 的是本组件（按需块 `client.ArchifyPage.js`）。
 *
 * 根 DOM 标记 `data-harness-page="archify:archify-projects"` 落在 `page.tsx` 的 `.dap-page`
 * 根元素上（K13 页面测试用 `.dap-page` 选中这一页）。
 *
 * 注意：这里只 `import type` 入口侧模块，避免页面块与入口块共享模块而被多拆一个公共块。
 */

import type { ReactElement } from 'react'
import type { Translate } from './i18n.js'
import { StudioPage } from './page.js'
import { Rail, type RailProps } from './rail.js'

export function ArchitectureRail(props: RailProps): ReactElement {
  return <Rail {...props} t={publishedTranslate()} />
}

/** 页面块读取入口块发布的翻译函数（没有时原样返回 key；组件测试显式传 t，不走这里）。 */
function publishedTranslate(): Translate {
  const candidate = (globalThis as unknown as Record<string, unknown>).__dshArchifyTranslate
  return typeof candidate === 'function' ? (candidate as Translate) : (key: string) => key
}

/** 页面入口组件。 */
export function ArchifyPage(): ReactElement {
  return <StudioPage t={publishedTranslate()} />
}
