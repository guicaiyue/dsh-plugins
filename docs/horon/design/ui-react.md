---
paths:
  - libs/ui-react
  - libs/ui/design/ui-spec.json
  - libs/ui/scripts/scoped-kit.mjs
  - modules/credentials/src/client/CredentialDialogs.tsx
  - modules/distribution/src/client/PluginUpdaterPage.tsx
---

# 生产组件与弹窗样式

## 概要
- `libs/ui-react/src/contracts.json` 将 `libs/ui/design/ui-spec.json` 的组件映射到 class、tier、状态和导出名。51 项中 43 项 ready、8 项 planned。查某项能否使用时先看 status 和 export，再看 `libs/ui-react/CONTRACTS.md`。
- 业务页从 `@dsh-harness/ui-react` 导入。组件在 `libs/ui-react/src/components/`，非 React 行为实现放在 `src/behavior/`。入口安装器从 `@dsh-harness/ui-react/styles` 取纯 CSS 字符串（`modules/shell/src/client/theme/install.ts:19,113`）。
- `Dialog` 的尺寸阶梯是 `sm 320 / md 400 / lg 520 / xl 820 / 2xl 1120`（kit `.ds-dialog--<size>`，`ui-spec.json` 的 `dialog.sizes` 与三套设计的 `recipes.dialog.<size>` 同步）；`2xl` 供左右分栏的详情弹窗，页面用 `bodyClassName` 只做布局（`overflow:hidden`），不覆盖 `.ds-dialog*` 外观。
- 修改组件后用 `pnpm -s nx run ui-react:verify`，涵盖类型、单测、设计 lint 和内联检查（`libs/ui-react/project.json`）。契约一致性、导出和样式作用域分别见 `test/contracts.test.ts:68-117,151-182`。
- 使用示例见 `modules/credentials/src/client/CredentialDialogs.tsx:19` 的弹窗与表单、`modules/distribution/src/client/PluginUpdaterPage.tsx:16` 的加载与提示组件。

## 踩坑
- 页面根要有 `.dsh-ds`。若只有弹窗丢样式，检查 portal 移到 body 后的祖先。限定选择器使用后代关系，在遮罩自身加同名类无法匹配。`Dialog.tsx` 与 `Drawer.tsx` 已用独立的 `.dsh-ds` 容器包住内容。
- 两者都通过 `useModalLayer` 管焦点与键盘，`open` 由调用方控制。`busy` 期间关闭请求会被忽略，排查无法关闭时先看异步操作是否复位。

## 关键变更
`src/index.ts` 与 `src/styles.ts` 分开导出，入口可以只带样式。契约测试检查 styles 无 import、组件入口不重导样式，防止页面实现被引入常驻块。
