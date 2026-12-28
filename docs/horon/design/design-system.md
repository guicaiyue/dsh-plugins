---
paths:
  - libs/ui
  - modules/shell/src/client/design
  - modules/shell/src/client/theme
  - modules/shell/src/client/install.ts
  - modules/shell/src/client/DesignSystemPage.tsx
  - modules/shell/test/shell.theme.test.mjs
  - modules/shell/skills/dsh-design
  - tools/design
---

# 全局主题、设计系统页与样式验证

## 概要
- `libs/ui/design/ui-spec.json` 定义规范，`design/designs/` 下 stone/mist/paper 提供取值，`active.json` 默认 stone。改设计或 `spec/` 后跑 `pnpm -s nx run ui:build`，用 `ui:styles:check` 比对生成物（`libs/ui/scripts/build.mjs:312-325`）。
- `modules/shell/src/client/install.ts` 先装主题：`theme/install.ts:105-116` 把 token、限定到 `.dsh-ds` 的 kit、主题设置行与 React 补充 CSS 写入 `style[data-dsh-design-base]`；直接打开业务页也有基础样式。
- `DesignSystemPage.tsx` 是按需块，四视图（主题 / 组件 / 设计库 / 规范与检查）用 `hidden` 切换，只装本页外壳样式，不加载 `@dsh-harness/ui/gallery`（`modules/shell/test/shell.module.test.mjs:58-68`）。无独立页头：标签栏一行，三状态胶囊挂最右。主题视图选择器与设置项 `dsh-design-theme` 经 `Symbol.for('dsh-harness.theme.bridge')` 共用状态（`theme/constants.ts:37`）；持久化键 `dsh-design-system:design` 在 `libs/ui/src/store.ts:17`。

## 踩坑
- 仅插件换肤时检查宿主 theme 服务：先申请新覆盖层，成功才释放旧层；失败保留旧选择，跨窗口 storage 事件只采用新值。回归见 `modules/shell/test/shell.theme.test.mjs:525-649`。
- `pnpm run verify` 含设计 lint、baseline 检查和 token 审计；视觉检查跑 `pnpm run visual:design`。业务组件见 [React 组件](./ui-react.md)。
- 页面测试用 `design-page-harness.mjs` 的 jsdom 夹具（真 React + 构建块）；`IntersectionObserver` 无布局，夹具提供 `intersect`/`intersectAll`。

## 关键变更
`libs/ui/scripts/build.mjs:4-10` 把常驻主题与按需陈列拆为 `design-theme.ts`、`design-data.ts`；开屏样式先查入口和前者。
