---
paths:
  - libs/ui
  - modules/shell/src/client/design
  - modules/shell/src/client/theme
  - modules/shell/src/client/install.ts
  - modules/shell/src/client/DesignSystemPage.tsx
  - modules/shell/test/shell.theme.test.mjs
  - modules/shell/skills/dsh-design
  - modules/shell/src/host/design-agent.ts
  - tools/design
---

# 全局主题、设计系统页与样式验证

## 概要
- **设计子 Preset `design-system`**（宿主注册 `hc-design-system`）：定义在 `modules/shell/src/host/design-agent.ts`，经 kernel `child-presets` 桥交给 context-domains 播种为全局子 Preset，所有可用 `preset_subagent` 的主会话可发现/委派；子代理只出设计方案与原型代码不改业务源码，组件契约/props 用 `design_library` 的 `action="contracts"`（传 `names` 返回 propsDoc；底层读 `assets/ui-react/{contracts.json,CONTRACTS.md}`，由 `assets.mjs` 的 `EXTRA_MODULE_ASSETS` 从 `libs/ui-react` 拷入，源码树则直接读 `libs/ui-react`）。播种、防递归与触发/降级规则见 [主子会话](../agent/delegation.md)。
- `libs/ui/design/ui-spec.json` 定义规范，`design/designs/` 下 stone/mist/paper 提供取值，`active.json` 默认 stone。改设计或 `spec/` 后跑 `pnpm -s nx run ui:build`，用 `ui:styles:check` 比对生成物（`libs/ui/scripts/build.mjs:312-325`）。
- `modules/shell/src/client/install.ts` 先装主题：`theme/install.ts:105-116` 把 token、限定到 `.dsh-ds` 的 kit、主题设置行与 React 补充 CSS 写入 `style[data-dsh-design-base]`；直接打开业务页也有基础样式。
- `DesignSystemPage.tsx` 是按需块，三个顶层标签（主题 / 组件与规范 / 设计库）用 `hidden` 切换，只装本页外壳样式，不加载 `@dsh-harness/ui/gallery`（`modules/shell/test/shell.module.test.mjs:61-64`）。无独立页头：标签栏一行，三状态胶囊挂最右。主题视图选择器与设置项 `dsh-design-theme` 经 `Symbol.for('dsh-harness.theme.bridge')` 共用状态（`theme/constants.ts:37`）；持久化键 `dsh-design-system:design` 在 `libs/ui/src/store.ts:17`。
- 「组件与规范」由 `views/ComponentsView.tsx` 承担，内部分左目录三段（`constants.ts` 的 `COMPONENT_SECTIONS`：组件浏览 / 基础规范 / 页面检查），三段常驻、`hidden` 切换、各自保留搜索/筛选/选中/分页状态：
  - 组件浏览：`views/ComponentCatalog.tsx` + `views/ComponentDemos.tsx` —— 左目录按中文名优先的 51 项契约检索（中文名 / 英文名 / 导出名都能搜）、状态与分类筛选、分页；右侧是当前选中契约（默认 `button`）的真实交互示例与契约详情（导出、无障碍、变体/尺寸/状态、业务引用 file:line 折叠展开、kit 缺类标记）；待实现契约显示替代建议。
  - 组件浏览的窄屏与键盘（`ComponentsView.tsx` 用 `matchMedia` 只读判断，不改 CSS 布局语义）：视口 ≤860px 时目录搬进共享 `Drawer`（`[data-open-catalog]`「切换组件」打开，抽屉里的目录带 `data-in-drawer`），详情列留在主区首屏；目录的检索词 / 状态 / 分类 / 页码由 `ComponentsView` 持有（不是 `ComponentCatalog`），所以抽屉关掉再开不丢，选中一项后自动关抽屉并把焦点交给组件标题 `h2[data-contract-field="name"]`（`tabIndex=-1`）；≤1100px 用紧凑分页 `[data-pager-compact]`（`‹ 第 N / M 页 ›`，上一页/下一页仍有 `aria-label`），≥1101px 走共享 `Pagination`。键盘第一个可聚焦控件是「跳到示例」`[data-skip-to-demo]`，Enter 后焦点进示例画布 `[data-demo]`（`tabIndex=-1`、`role="group"`、`aria-label="组件示例"`）。回归见 `modules/shell/test/shell.page.test.mjs` 的窄屏用例（用例用 `stubMatchMedia` 注入命中值，不模拟几何）。
  - 基础规范 / 页面检查：`views/SpecView.tsx` 按 `section='rules'|'usage'` 渲染（`views/UsageView.tsx` 是页面检查部分）—— 基础规范里规则可检索、按程序检查/评审准则分级，角色/刻度/模式/维护流程/检查命令放在默认收起的折叠里；页面检查是生成物 totals + 逐页列表（**有快照线索的页排前面**，问题类别筛选、每页 6 条分页）与按页详情弹窗（file:line 线索，切走二级页只关弹窗不清筛选）。两段数据都来自生成物 `generated/catalog.ts` / `generated/usage.ts`，不发资料库请求。

## 踩坑
- 组件与规范页的窄屏形态靠 `window.matchMedia`（`(max-width: 860px)` / `(min-width: 1101px)`）切换结构：没有 `matchMedia` 的环境（node/jsdom 单测）按桌面兜底，所以行为测试要断言窄屏就得先 `stubMatchMedia({ '(max-width: 860px)': true, '(min-width: 1101px)': false })`（`modules/shell/test/design-page-harness.mjs`），不要用几何断言代替交互断言。
- 仅插件换肤时检查宿主 theme 服务：先申请新覆盖层，成功才释放旧层；失败保留旧选择，跨窗口 storage 事件只采用新值。回归见 `modules/shell/test/shell.theme.test.mjs:525-649`。
- `pnpm run verify` 含设计 lint、baseline 检查和 token 审计；视觉检查跑 `pnpm run visual:design`。业务组件见 [React 组件](./ui-react.md)。
- 页面测试用 `design-page-harness.mjs` 的 jsdom 夹具（真 React + 构建块）；`IntersectionObserver` 无布局，夹具提供 `intersect`/`intersectAll`。

## 关键变更
`libs/ui/scripts/build.mjs:4-10` 把常驻主题与按需陈列拆为 `design-theme.ts`、`design-data.ts`；开屏样式先查入口和前者。
