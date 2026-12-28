---
paths:
  - libs/ui
  - modules/shell/src/client/theme
  - modules/shell/src/client/install.ts
  - modules/shell/src/client/DesignSystemPage.tsx
  - modules/shell/test/shell.theme.test.mjs
  - modules/shell/skills/dsh-design
  - tools/design
---

# 全局主题、陈列页与样式验证

## 概要
- `libs/ui/design/ui-spec.json` 定义规范，`design/designs/` 下 stone、mist、paper 提供取值，`active.json` 默认 stone。修改设计或 `spec/` 样式后运行 `pnpm -s nx run ui:build`，用 `ui:styles:check` 比对两份生成物（`libs/ui/scripts/build.mjs:266-309`）。
- `modules/shell/src/client/install.ts` 先装主题。`theme/install.ts:103-121` 将 `@dsh-harness/ui/theme` 的 token、限定到 `.dsh-ds` 的 kit、主题设置行和 React 补充 CSS 写入 `style[data-dsh-design-base]`。直接打开业务页也有基础样式。
- `DesignSystemPage.tsx` 是按需块，只装本页外壳样式（`data-dsh-design-system-page`），不加载 `@dsh-harness/ui/gallery`。页面没有独立页头：视图标签栏一行，设计名+状态点 / 明暗 / 宿主连接三个状态胶囊挂在标签栏最右（`data-theme-status`、`data-status-*`），窄屏换行不挤压标签。主题视图里的选择器与设置项 `dsh-design-theme` 通过 `Symbol.for('dsh-harness.theme.bridge')` 共用同一份状态，持久化键为 `dsh-design-system:design`（`theme/constants.ts`、`libs/ui/src/store.ts:17`）。

## 踩坑
- 仅插件换肤时检查宿主 theme 服务。切换时先申请新覆盖层，成功才释放旧层。申请失败保留旧选择，跨窗口 storage 事件只采用新值。回归见 `modules/shell/test/shell.theme.test.mjs:525-649`。
- `pnpm run verify` 包含设计 lint、baseline 检查和 token 审计。视觉检查另跑 `pnpm run visual:design`（根 `package.json`）。业务组件见 [React 组件](./ui-react.md)。
- 页面状态测试用 `modules/shell/test/design-page-harness.mjs` 的 jsdom 夹具（真 React + 真实构建块）；`IntersectionObserver` 在 jsdom 里没有布局，夹具提供手动触发的替身（`intersect` / `intersectAll`），画廊懒加载靠它测。

## 关键变更
`libs/ui/scripts/build.mjs:4-10` 将常驻主题和按需陈列拆为 `design-theme.ts`、`design-data.ts`。开屏样式问题先查入口和前者。
