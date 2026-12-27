# `@dsh-harness/ui-react`（Nx 项目 `ui-react`）

共享生产组件库：把 `libs/ui/design/ui-spec.json` 的 51 项组件契约（43 ready + 8 planned）
落成 React 组件。**外观/DOM 走 `.ds-*` kit**，**行为复用宿主
`@deepseek-ai/dsh-client-ui-primitives`**（`useModalLayer`、`useDismissOnOutsidePointer` 等）。
业务页只 import 根入口，不要自己重造按钮、弹窗、表单或浮层。

契约与逐组件 props/用法见 [CONTRACTS.md](./CONTRACTS.md)；设计系统整体状态见
[`docs/plan/design-system/UIKIT.md`](../../docs/plan/design-system/UIKIT.md)。

## 引用方式

```ts
// 业务页（页面块）：只 import 根入口
import { Button, Dialog, Field, Input, Select, Tabs, StatusAlert, Toast } from '@dsh-harness/ui-react'
import type { ButtonProps, DialogProps, TabItem } from '@dsh-harness/ui-react'

// 入口/主题（入口块）：只 import /styles —— 纯字符串，无 React、无其它 import
import { UI_REACT_CSS, UI_REACT_STYLE_ID, injectUIReactStyles } from '@dsh-harness/ui-react/styles'

// 非 React 页面（左侧面板/原生插槽）可直接用行为层
import { mountDialog, getFocusable, trapTabKey, rovingKeydown } from '@dsh-harness/ui-react/behavior'
```

`package.json` 的 exports：`.` → `src/index.ts`（组件 + 行为 + `useReducedMotion` + `cx`）、
`./behavior` → `src/behavior/index.ts`、`./styles` → `src/styles.ts`。

**根入口不导出 `UI_REACT_CSS` / `injectUIReactStyles`**：入口块只能 import 纯 CSS 模块，
页面块只 import 根入口，二者不共享模块（`packages/dsh-harness` 的 `entry.test` 要求入口块只
require `react`/`react/jsx-runtime`，`bundle.test` 要求入口不含页面内容）。

## 样式：限域到 `.dsh-ds`，随基础样式常驻

- `UI_REACT_CSS` 只补 kit 缺失的类（`.ds-drawer*`、`.ds-table*`、`.ds-alert*`、`.ds-empty*`、
  `.ds-avatar*`、`.ds-kbd`、`.ds-spinner`、`.ds-breadcrumb*`、`.ds-pagination*`、`.ds-filter*`、
  `.ds-settings-*` 等）与组合件专用类（anchor 定位、`ds-switch-field` 等）。
- **每个选择器都以 `.dsh-ds ` 限定**，与 `libs/ui/scripts/scoped-kit.mjs` 构建期限定版 kit 同形：
  页面外/第三方同名 `.ds-*` 元素不会命中。动画名统一 `dsh-ds-` 前缀（`dsh-ds-spin` 由限定版 kit
  提供，`dsh-ds-drawer-in*` 在 `styles.ts` 定义）。`styles.ts` **没有 import 语句**，只导出字符串与
  注入函数。
- 组件必须渲染在 `.dsh-ds` 子树里（页面根元素加 `.dsh-ds`，继承当前设计 token）。**Dialog / Drawer
  的 portal 根自带 `.dsh-ds` 包裹层**（`data-ds-portal`），因为 portal 到 `body` 后不在页面根的子树内；
  包裹层而不是把 `dsh-ds` 加在 scrim 自身上，是因为限定选择器是后代组合符 `.dsh-ds .ds-dialog__scrim`。
- 根入口把 `UI_REACT_CSS` 并入常驻基础样式（theme 的 `<style data-dsh-design-base>`，与限定版 kit、
  `THEME_ROW_CSS` 一起），业务页**不必**各自注入。`injectUIReactStyles()` 仅作测试/独立场景的幂等兜底
  （`<style id="dsh-ui-react-styles">`）。
- 颜色只用角色变量（`--bg` / `--text` / `--accent` / `--danger` / `--ok` / `--warn` / `--border` /
  `--scrim` …），透明叠加用 `color-mix(in srgb, var(--role) N%, transparent)`；字号/圆角/控件高度只用
  `--fs-*` / `--r-*` / `--ctl-*` 阶梯。设计 lint 对 `libs/ui-react` 零违规（见下）。

## 与宿主 `@deepseek-ai/dsh-client-ui-primitives` 的关系

**只复用行为，不复用视觉组件。** 宿主 Button/Input/Switch 等用 `clsx` + CSS Modules + `--dsw-*`
变量与硬编码尺寸，和 kit 的 `.ds-*` 尺寸/主题契约不兼容（同一页面会出现两套皮肤、两套控件高度），
因此本包的 DOM 与类名按 kit 写。

生产源码只从**包根**导入（`import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives'`），
不碰 `/client` 或 `/src/*` 子路径（`test/contracts.test.ts` 有静态断言；tsdown 会把包根外部化）：

| 宿主导出 | 本包接线位置 |
| --- | --- |
| `useModalLayer(dialogRef, open, onClose)` | `Dialog`、`Drawer`：初始焦点 `[data-modal-autofocus]` → 首个可聚焦控件 → dialog；Tab 首尾回绕；Escape 只顶层；卸载/关闭还焦点；`busy` 时 `requestClose` 不调用 `onClose` |
| `useDismissOnOutsidePointer(rootRef, open, setOpen)` | `Menu`、`Popover`：外部 pointerdown 关闭（trigger + 面板都在 root 内） |
| `focusWithoutRing` | 由 `useModalLayer` 内部使用（自动聚焦不显示焦点环） |
| `closeTopModal` / `isBehindModal` / `modalSelector` | 行为层 `src/behavior/dialog.ts` 的纯 DOM 模态栈对齐同一语义；测试 `test/support/host-primitives.ts` 转出真实函数 |

`test/support/host-primitives.ts` 是**测试专用**别名（vitest alias）：从宿主 `src/client/*` 转出真实
实现，不是 mock；生产源码不使用该别名。

## 使用条件与无障碍要求

- **作用域**：组件放在 `.dsh-ds` 子树（或使用自带作用域根的 Dialog/Drawer portal）。
- **Dialog/Drawer 必须受控**：`open` + `onClose`；`title` 必填（`aria-labelledby` 的目标，`headless`
  时改作 `aria-label`）。`busy` 时 Escape/遮罩/关闭按钮都不关闭，防重复提交。
- **表单**：用 `Field` 包 `Input`/`Textarea`/`Select`/`Checkbox`；错误时 `aria-invalid=true`，
  `aria-describedby` 只指向错误文案（`role="alert"`），hint 被替换；`required` 加 `aria-required`
  与 `aria-hidden` 星号。也可用 render prop `(aria) => <Input {...aria} />`。
- **图标按钮**：`IconButton` 强制 `label`（`aria-label`）；`Button` 的 `icon`/`iconAfter` 是装饰性
  `aria-hidden`。默认 `type="button"`，表单提交显式传 `type="submit"`。
- **即时开关**用 `Switch`（`role="switch"` + `aria-checked`，`busy`/`disabled` 都阻断）；
  「提交表单才生效」用 `Checkbox`。`Checkbox indeterminate` 输出 `aria-checked="mixed"`。
- **Tabs/SegmentedControl**：`role=tablist/tab`、`aria-selected`、roving `tabIndex`、方向键自动激活
  （跳过 disabled、回绕）；`panelId` 提供时补 `aria-controls` 与 tab id。`ToggleGroup` 是
  `role=toolbar` + `aria-pressed`，方向键只移焦点。
- **浮层**：`Menu`（`role=menu/menuitem`）、`Popover`（非模态 `role=dialog`，无 `aria-modal`）、
  `Tooltip`（`role=tooltip`，`aria-describedby` 只在气泡可见时挂，Escape 收起）。
- **状态播报**：`Toast`/`StatusAlert`（danger→`alert`，其余→`status`）/`EmptyState`/`Loading` 均带
  `role=status`（或 `alert`）；`Loading` 内 `Spinner` 空 label 时装饰化，避免嵌套第二个 `status`。
- **reduced motion**：`useReducedMotion()` 读 `prefers-reduced-motion`；Tabs/Segmented 在减少动效时
  不做 `scrollIntoView` 平滑滚动；`UI_REACT_CSS` 有 `@media (prefers-reduced-motion: reduce)` 兜底。

## 集成注意（页面/测试的 fake require）

页面改用本包后，**业务页的页面块会 require 宿主行为模块**；`Dialog`/`Drawer` 还会 require
`react-dom`（`createPortal`）。现有 `packages/dsh-harness/test/entry.test.mjs`、
`modules/shell/test/*.test.mjs` 里的 fake `require` 目前只放行 `react`/`react/jsx-runtime`，
需要补：

```js
case '@deepseek-ai/dsh-client-ui-primitives': return hostPrimitivesStub // 或真实模块
case 'react-dom': return reactDomStub // 仅页面用到 Dialog/Drawer 时
```

（不在本包写范围；pilot/lead 接页面时处理。`test/components/host-wiring.test.tsx` 只验证本包测试
别名指向真实宿主实现。）

## 测试与校验

```bash
pnpm -s nx run ui-react:verify        # = lint:design + typecheck + test + inline:check
pnpm -s nx run ui-react:typecheck     # tsc -p libs/ui-react/tsconfig.json --noEmit
pnpm -s nx run ui-react:test          # node --test test/*.test.ts && vitest run --config libs/ui-react/vitest.config.ts
node tools/design/cli.mjs lint --project libs/ui-react --fail
node libs/ui-react/scripts/check-client-inline.mjs
```

最近一次结果（2026-12-26 15:33，本机）：

- `ui-react:verify` ✅（5 tasks：lint:design / typecheck / test / inline:check / verify）
- `workspace-tools:boundaries` ✅
- `node --test test/contracts.test.ts test/behavior.test.ts`：**19 passed**（契约 9 + 行为 10）
- `vitest run --config libs/ui-react/vitest.config.ts`：**7 files / 73 tests passed**
  （host-wiring、dialog、field、controls、menu、tabs、data）
- 设计 lint：baselineTotal 0 / currentTotal 0（零违规）
- 客户端内联检查：client 入口外部化 `react`/`react/jsx-runtime`/`react-dom`/宿主 primitives，
  不含 React 实现标记与 `UI_REACT_CSS`；styles 入口无任何 `require`（纯字符串）——16 项全 ok。

测试结构：

- `test/contracts.test.ts`（node --test）：51 项契约与 `ui-spec.json` 同源、43/8 状态、15 kit 缺类、
  CSS 限域/无颜色字面量/动画前缀、根入口与 `/styles` 不共享模块、宿主只从包根导入。
- `test/behavior.test.ts`（node --test + JSDOM）：焦点、Tab 循环、roving、reduced-motion、字段 aria、
  裸 DOM 模态栈（`mountDialog`）。
- `test/components/*.test.tsx`（vitest + jsdom + Testing Library）：真实宿主 `useModalLayer` /
  `useDismissOnOutsidePointer` 接线下的 Dialog/Drawer/ConfirmDialog、Field+Input/Textarea/Select、
  Button/IconButton+Tooltip/Switch/Checkbox/Radio、Menu/Popover、Tabs/SegmentedControl/ToggleGroup、
  Toast/StatusAlert/EmptyState/Loading/Spinner/Progress、Pagination/Table/Breadcrumb/Avatar/
  Collapsible/Card/List/ListDetail、`injectUIReactStyles` 幂等。

## 未完成与边界

- **8 项 planned 未实现**：slider、sortable-list、combobox、file-upload、date-picker、
  context-menu、hover-card、command-palette（见 CONTRACTS.md）。
- **kit 缺 15 个类**：本包补了其中 10 个（avatar/table/kbd/alert/spinner/empty-state/drawer/
  breadcrumb/pagination + drawer 相关），其余 5 个（combobox/upload/date/context-menu/hover-card/
  command）随 planned 留待 theme/kit 补。
- 不迁移业务页（pilot/designpage 负责）；未做真实浏览器视觉验证（jsdom 只验 DOM/aria/行为）。
- `Filter`、`SettingsGroup`、`SettingsRow` 是本包额外组合件（不在 51 项契约内），已在
  `src/components/index.ts` 导出。
- `libs/ui/spec/kit.css` 不可改；kit 缺的类由本包 `styles.ts` 与 theme 分工补齐（见 UIKIT.md）。

## 设计检查器 / 规则 / 测试入口（阶段 5 追加）

- **本包自己的设计 lint**：`node tools/design/cli.mjs lint --project libs/ui-react --fail`（`ui-react:verify` 已含）。
  `tools/design/lib/contracts.mjs` 的 `LIB_PROJECTS = ['libs/ui', 'libs/ui-react']`、业务白名单让本包自身的
  `.ds-*` 样式与 `UI_REACT_CSS` 不参与「自造组件/局部覆盖」规则；`src/styles.ts` 仍受颜色/阶梯规则约束。
- **相关规则**（详见 `tools/design/docs/RULES.md`）：`no-raw-color`（CSS / JSX style / SVG `fill`·`stroke` /
  `createElement` / DOM 写入）、`fs-on-scale`、`radius-on-scale`、`ctl-on-scale`、`no-inline-style-literal`、
  `no-fixed-width`、`no-custom-component`（业务自造 `<button>`/`<input>`/`<select>`/`role="dialog"` 与
  `.xxx-btn` 类 → 换本包组件与 `@dsh-harness/ui-react`）、`no-shared-override`（业务样式不得给 `.ds-*`
  写外观覆盖或局部重定义角色/阶梯变量）。
- **token 审计**：`node tools/design/tokens.mjs audit` 会 `import('../../libs/ui-react/src/styles.ts')` 取
  `UI_REACT_CSS` 检查颜色字面量（与 `test/contracts.test.ts` 同源，不复制第二份断言），并核对 kit 缺类覆盖。
- **检查器反例/正例测试**：`node --test tools/design/test/*.test.mjs`（`constraints.test.mjs` 等）。
- **真实安装包矩阵**：`cd packages/dsh-harness && pnpm exec playwright test`（K13：3 设计 × 2 明暗 × 12 页
  + 行为场景）；3080 迭代用 `node tools/design/visual/check.mjs --designs stone,mist,paper --themes light,dark`。
- **作者入口**：`modules/shell/skills/dsh-design/SKILL.md`（何时用本包、先查生产目录再查资料库）、
  `docs/plan/design-system/PAGE-TEMPLATE.md`（页面模板/迁移清单）、
  `docs/plan/design-system/CONSTRAINTS.md`（检查器/矩阵/基线/证据现状）。
