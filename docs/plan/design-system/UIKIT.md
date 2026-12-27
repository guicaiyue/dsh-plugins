# 共享组件库 `libs/ui-react`（DSG2 / task-3）现状

日期：2026-12-26（Asia/Shanghai）。作者：`uikit` 子代理。状态：**已完成，可交给 pilot/designpage 接入**。

## 结论

`@dsh-harness/ui-react`（Nx 项目 `ui-react`）已实现 `libs/ui/design/ui-spec.json` 的 **51 项契约**：
**43 项 ready 已导出并有行为测试，8 项 planned 留空**。外观/DOM 走 `.ds-*` kit（缺类由本包
`styles.ts` 限域补齐），行为复用宿主 `@deepseek-ai/dsh-client-ui-primitives`（`useModalLayer`、
`useDismissOnOutsidePointer`、`focusWithoutRing` 等）。业务页只 import 根入口；入口/主题只 import
`@dsh-harness/ui-react/styles`；二者不共享模块。

交付物：

- 源码：`libs/ui-react/src/**`（组件、`behavior/`、`styles.ts`、`contracts.json`、`index.ts`）
- 测试：`libs/ui-react/test/**`（node --test 19 项 + vitest 73 项）
- 构建内联自证：`libs/ui-react/scripts/check-client-inline.mjs`
- 文档：`libs/ui-react/README.md`、`libs/ui-react/CONTRACTS.md`（51 项映射 + 每个 ready 组件
  props/用法/行为 + 8 planned + 15 kitGaps）
- 契约清单接线：`tools/design/lib/contracts.mjs` 的 `LIB_PROJECTS` 加 `libs/ui-react`

## 导出清单

`package.json` exports：

| 入口 | 源 | 内容 |
| --- | --- | --- |
| `@dsh-harness/ui-react` | `src/index.ts` | 全部组件 + 类型、`behavior/*`、`useReducedMotion`、`cx` |
| `@dsh-harness/ui-react/behavior` | `src/behavior/index.ts` | `mountDialog`、`getFocusable`、`focusInitial`、`trapTabKey`、`createFocusReturn`、`rovingKeydown`、`enabledEdge`、`prefersReducedMotion`、`subscribeReducedMotion`、`motionDurationMs`、`fieldIds`、`fieldAria`、`mergeDescribedBy`、`createIdFactory` |
| `@dsh-harness/ui-react/styles` | `src/styles.ts` | `UI_REACT_CSS`、`UI_REACT_STYLE_ID`、`injectUIReactStyles`（**纯字符串、无 import**） |

根入口**不导出** `UI_REACT_CSS` / `UI_REACT_STYLE_ID` / `injectUIReactStyles`（避免入口块与页面块
共享模块；`test/contracts.test.ts` 有静态断言）。

组件导出（51 项契约中的 43 ready，按契约）：`Button`、`IconButton`、`ToggleGroup`、`Link`、
`Input`、`Textarea`、`Select`、`Checkbox`、`Radio`、`Switch`、`SegmentedControl`、`Field`、
`Badge`、`Chip`、`Card`、`List`/`ListRow`、`Divider`、`Tooltip`、`Toast`、`Progress`、
`Skeleton`、`Popover`、`Menu`、`Dialog`/`ConfirmDialog`、`Tabs`、`Collapsible`、`Text`、
`Avatar`、`Table`、`Kbd`、`StatusAlert`、`Spinner`/`Loading`、`EmptyState`、`Drawer`、
`Breadcrumb`、`Pagination`、`Stack`、`Row`、`Grid`、`Split`/`ListDetail`、`Surface`、
`ScrollArea`、`Spacer`。

额外组合件（不在 51 项契约内，但 pilot/designpage 可用）：`Filter`、`SettingsGroup`、
`SettingsRow`、`pageItems`。

## 契约统计

- 51 项 = **43 ready + 8 planned + 0 deprecated**；与 `libs/ui/design/ui-spec.json` 逐项同源
  （`test/contracts.test.ts` 校验 name/class/tier）。
- planned 8 项：slider、sortable-list、combobox、file-upload、date-picker、context-menu、
  hover-card、command-palette。
- `kitGaps` 15 个类：avatar、table、kbd、alert、spinner、empty-state、drawer、breadcrumb、
  pagination（以上 9 个 + drawer 相关由 `UI_REACT_CSS` 补齐）、combobox、file-upload、date-picker、
  context-menu、hover-card、command-palette（随 planned 留给 theme/kit）。
- 详细映射见 `libs/ui-react/CONTRACTS.md`。

## 宿主行为复用

生产源码**只从包根**导入 `@deepseek-ai/dsh-client-ui-primitives`（静态断言禁止 `/client`、`/src/*`）：

- `Dialog` / `Drawer`：`useModalLayer(dialogRef, open, requestClose)` —— 初始焦点
  `[data-modal-autofocus]` → 首个可聚焦控件 → dialog；Tab 回绕；Escape 只顶层且非 repeat；
  关闭/卸载还焦点；`busy` 时 `requestClose` 不调用 `onClose`。
- `Menu` / `Popover`：`useDismissOnOutsidePointer(rootRef, open, setOpen)` —— 外部 pointerdown
  关闭（trigger 与面板都在 root 内）。
- 行为层 `src/behavior/dialog.ts` 的裸 DOM 模态栈（`mountDialog`）对齐宿主
  `closeTopModal`/`isBehindModal`/`modalSelector` 语义，供非 React 场景；测试
  `test/support/host-primitives.ts` 从宿主 `src/client/*` 转出真实实现（vitest alias，不是 mock）。

不复用宿主视觉组件（`clsx` + CSS Modules + `--dsw-*` 与 kit 的 `.ds-*` 尺寸/主题契约不兼容）；
原因与对照见 README。

## 三处修正（lead 反馈）状态

1. **portal 缺主题根** ✅：`Dialog`/`Drawer` 的 portal 输出为
   `<div className="dsh-ds" data-ds-portal>{content}</div>` 再 `createPortal(..., document.body)`；
   inline 也包同一层。用外层包裹而非给 scrim 加 `dsh-ds`，因为限定选择器是后代组合符
   `.dsh-ds .ds-dialog__scrim`（元素自身带 `dsh-ds` 匹配不到自己）。测试断言 portal 根
   （scrim 的 `parentElement.parentElement`）有 `.dsh-ds` 且 `parentElement === document.body`。
2. **`UI_REACT_CSS` 限域** ✅：用 `libs/ui/scripts/scoped-kit.mjs` 的 `scopeKitCss()` 重生成；
   所有选择器 `.dsh-ds ` 限定；`ds-spin`→`dsh-ds-spin`；自有 `ds-drawer-in*` →
   `dsh-ds-drawer-in*`（keyframes 与 animation-name 都改）。文件头注释已说明。注意 `scopeKitCss`
   对已带 `dsh-ds-` 前缀的 CSS 不幂等，测试改为静态解析选择器断言（不拿它做幂等断言）。
3. **入口/页面不共享模块** ✅：`src/index.ts` 不再导出 `UI_REACT_CSS`/`UI_REACT_STYLE_ID`/
   `injectUIReactStyles`；只从 `@dsh-harness/ui-react/styles` 导出；`styles.ts` 无 import 语句。
   theme 的 `theme/install.ts` 已把 `UI_REACT_CSS` 并入常驻 `<style data-dsh-design-base>`，
   入口单测通过（theme 确认）。

另：`ConfirmDialog` 加 `showClose={false}`；`Spinner` 空 label 装饰化；`Tooltip` 的
`aria-describedby` 只在气泡可见时挂；`Breadcrumb` 显式 `current` 优先于默认末项；`Card` 的
`title` 不落到 HTML `title` 属性。

## 测试与校验（2026-12-26 15:33–15:40 实测）

| 命令 | 结果 |
| --- | --- |
| `pnpm -s nx run ui-react:verify` | ✅ 5 tasks（lint:design、typecheck、test、inline:check、verify） |
| `pnpm -s nx run workspace-tools:boundaries` | ✅（`workspace protocol check ok` + eslint 全仓 packages/modules/libs 零错误） |
| `pnpm -s nx run ui-react:typecheck`（`tsc -p libs/ui-react/tsconfig.json --noEmit`） | ✅ 无输出 |
| `node --test libs/ui-react/test/contracts.test.ts libs/ui-react/test/behavior.test.ts` | ✅ **19 passed**（契约 9 + 行为 10） |
| `vitest run --config libs/ui-react/vitest.config.ts` | ✅ **7 files / 73 tests passed** |
| `node tools/design/cli.mjs lint --project libs/ui-react --fail` | ✅ baselineTotal 0 / currentTotal 0 |
| `node libs/ui-react/scripts/check-client-inline.mjs` | ✅ 16 项全 ok |

测试文件与覆盖（73 个 vitest）：

- `test/components/dialog.test.tsx`（15）：Dialog/Drawer/ConfirmDialog —— portal `.dsh-ds` 根、
  初始焦点（`data-modal-autofocus`）、Tab 回绕、Escape 还焦点、repeat 不重复、scrim 点击、busy
  全拒、嵌套只关顶层、headless、closeLabel、Confirm 勾选门禁、无 ack 初始焦点取消、busy、
  取消/Escape。
- `test/components/field.test.tsx`（9）：Field+Input/Textarea/Select、render prop、required、
  describe-by（错误优先/追加）、icon/suffix wrap、invalid。
- `test/components/controls.test.tsx`（17）：Button（loading/disabled/type/icon）、
  IconButton+Tooltip（aria-describedby 只在 open、Escape 收起）、Switch（busy/disabled、
  aria-checked）、Checkbox（indeterminate/aria-checked=mixed）、Radio、Toast、StatusAlert
  （role 推导）、EmptyState、Loading/Spinner（装饰化）、Progress。
- `test/components/menu.test.tsx`（9）：Menu（aria-haspopup/expanded/controls、打开聚焦首项、
  上下/Home/End 跳过禁用并回绕、Escape 还焦点、Dialog 内 Escape 只关菜单、外部 pointerdown、
  item 点击 onSelect+关闭+还焦点、禁用 trigger）；Popover（非模态无 aria-modal、聚焦首子元素、
  无子元素聚焦面板、Escape/外部关闭、align=end）。
- `test/components/tabs.test.tsx`（7）：Tabs（aria-selected/tabIndex、Arrow 自动激活+跳过禁用+
  回绕、Home/End、panelId/aria-controls、pill、无选中 fallback）、SegmentedControl（sm、
  aria-controls、方向键）、ToggleGroup（单选/多选、aria-pressed、方向键只移焦点、已选中不回调）、
  `useReducedMotion`。
- `test/components/data.test.tsx`（15）：Pagination（`pageItems`、aria-current、边界禁用、gap）、
  Table（原生语义、对齐、空态）、Breadcrumb（nav、aria-current、显式 current）、Avatar
  （role=img、initials、img）、Collapsible（aria-expanded/controls、region、disabled）、
  Card（h4、不落 title 属性、header/footer/variant）、List/ListRow（listbox/option、
  aria-selected/disabled、上下/Home/End、Enter/Space/click、非交互 li）、ListDetail
  （aside/main、side=right、collapseMedium）、`injectUIReactStyles` 幂等。
- `test/components/host-wiring.test.tsx`（1）：确认测试别名指向真实宿主 hook。

客户端内联检查（`scripts/check-client-inline.mjs`，tsdown + harness baseline externals）：

- `client` 入口（import 根入口的 Dialog/Button）：含 `ds-dialog__scrim`、`dsh-ds`；外部化
  `react`、`react/jsx-runtime`、`react-dom`、`@deepseek-ai/dsh-client-ui-primitives`（包根，无子路径）；
  不含 `react.transitional.element` / `ReactCurrentDispatcher` / `REACT_ELEMENT_TYPE`；不含
  `UI_REACT_CSS`（`dsh-ds-spin`、`dsh-ui-react-styles`）。
- `styles` 入口（只 import `src/styles.ts`）：含限域 CSS（`.dsh-ds .ds-drawer__scrim`）、
  `dsh-ds-spin`、注入函数；不含任何 `require("react")`/`react-dom`/宿主 require。

## 与 theme / kit 的分工

- kit（`libs/ui/spec/kit.css`）与限定版 kit（`scoped-kit.mjs`）不改；本包 `styles.ts` 只补
  缺类与组合件类，全部 `.dsh-ds ` 限定、动画 `dsh-ds-` 前缀、无颜色字面量（只用角色变量与
  `color-mix`）、有 reduced-motion 兜底。
- theme 的 `theme/install.ts` 把 `UI_REACT_CSS` 并入常驻基础样式；本包不自行在页面注入。
  `injectUIReactStyles()` 仅测试/独立兜底。
- `tools/design/lib/contracts.mjs` 的 `LIB_PROJECTS = ['libs/ui', 'libs/ui-react']`（本包唯一
  改动的 tools 文件）。

## 未完成 / 风险 / 待 lead 或后续处理

1. **8 项 planned 未实现**（slider、sortable-list、combobox、file-upload、date-picker、
   context-menu、hover-card、command-palette）；其中 5 个对应 kit 缺类仍需 theme/kit 补。
2. **页面/测试的 fake require 需要放行**：页面改用 ui-react 后，页面块会 require
   `@deepseek-ai/dsh-client-ui-primitives`；`Dialog`/`Drawer` 还 require `react-dom`
   （`createPortal`）。现有 `packages/dsh-harness/test/entry.test.mjs`、`modules/shell/test/*`
   的 fake require 只放行 `react`/`react/jsx-runtime`，pilot/lead 接页面时需补
   （本包测试别名只覆盖本包测试，不影响那些文件）。
3. **业务页未迁移**（pilot/designpage 负责）；未做真实浏览器视觉验证（jsdom 只验 DOM/aria/
   行为；设计 lint 零违规不等于视觉像素正确）。
4. `pnpm-lock.yaml` 已含 `libs/ui-react` importer（24 行新增，由 pnpm install 生成；
   `node_modules/@dsh-harness/ui-react` 链接已存在）。本包未手改 lockfile。
5. `libs/ui-react` 的 `src/styles.ts` 是由临时脚本一次性生成后提交的；若 kit 后续补齐缺类，
   需同步从 `styles.ts` 删掉重复定义并重跑测试/设计 lint（`scopeKitCss` 不幂等，别直接重跑在
   已限域文件上）。
6. `DesignThemeSelector` 的 `exactOptionalPropertyTypes` 报错不在本包范围（文件位于
   `modules/shell/src/client/theme/`，由 theme 负责）；本包 `tsc --noEmit` 已清零。
7. 证据位置：本文件 + `libs/ui-react/README.md` + `libs/ui-react/CONTRACTS.md`；命令可直接复跑。

## 复跑命令

```bash
pnpm -s nx run ui-react:verify
pnpm -s nx run workspace-tools:boundaries
node --test libs/ui-react/test/contracts.test.ts libs/ui-react/test/behavior.test.ts
pnpm exec vitest run --config libs/ui-react/vitest.config.ts
node tools/design/cli.mjs lint --project libs/ui-react --fail
node libs/ui-react/scripts/check-client-inline.mjs
```
