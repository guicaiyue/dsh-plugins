# DSG6 · 阶段 4：shell 外壳（驾驶舱 + 左侧面板/集合卡片 + 设置节）迁到共享 kit

本文件记录 DSG6 阶段 4 里 shell 模块负责的三块外壳界面的迁移：**驾驶舱**（`cockpit/`）、
**左侧面板**（`leftpanel/` 的集合行 + 浮层卡片）与**设置 → 左栏菜单**节。外观换成 `.ds-*` kit
类名；冻结的 `.dwc-*` / `.lp-*` / `data-dsh-*` 钩子、文案、事件、持久化键与 API 全部保持。
（设计系统页 `DesignSystemPage` / `design/**`、主题 `theme/**`、宿主 `host/**` 由同阶段其它
任务负责，不在本文件范围。）

## 0. 结论（TL;DR）

- 三块界面都已完成迁移：**页面根与浮层根带 `.dsh-ds`**（角色变量按当前设计 × 明暗注入），
  重复皮肤（标签、徽标、开关、按钮、卡片、提示条、空态、菜单/条目/键帽）全部交给 `.ds-*`；
  模块样式只留布局、本模块特有的排版与少数「外壳拥有节点」的规则。
- **入口约束实测结论**：`cockpit/**`、`leftpanel/**`、`install.ts` 的闭包**不 import
  `@dsh-harness/ui-react`**（也不 import `libs/ui` 的组件码）；入口块启动只向宿主取
  `react` / `react/jsx-runtime`（`packages/dsh-harness/test/entry.test.mjs` 14/14）。因此外观靠
  kit 类名 + 原生元素 + 宿主 React 组件拿，**行为在模块内自己实现**：驾驶舱标签栏的 roving
  tabindex/方向键，以及 `leftpanel/behavior.ts`（焦点圈、焦点归还、减少动效查询）。
  为什么不能直接 import ui-react：入口块会因此被拆出额外公共块，破冻结的「首屏只引入口/
  入口只取 react」测试。ui-react 里的 `Dialog` / `Menu` / `Switch` 等生产组件留给按需块页面
  （设计系统页等）。共享的纯 DOM 行为入口 `@dsh-harness/ui-react/behavior` 已存在
  （`createFocusReturn` / `focusInitial` / `trapTabKey` / `rovingKeydown` /
  `prefersReducedMotion`），**入口闭包获准 import ui-react 时，本目录的 `behavior.ts` 与
  `CockpitPanel` 里的键盘代码可删、改用它**（见 §10.1）。
- **实施中踩到并修掉的坑（写在这里防止复发）**：kit 的菜单规则是**后代选择器**
  `.dsh-ds .ds-menu`。浮层卡片挂在 `document.body` 下，原来卡片自己同时挂 `dsh-ds` 与
  `ds-menu`，**同一个元素不匹配后代选择器** → 卡片没有表面（透明底、圆角/内边距 0、无阴影）。
  现在外层卡片保持 `lp-fly dsh-ds`（aria/定位/焦点契约），内层 `div.lp-fly-menu.ds-menu` 拿外观。
- 验证（2026-12-26 复跑）：`node --test modules/shell/test` **168/168 通过**（其中
  `shell.leftpanel-client.test.mjs` 35、与 `shell.cockpit.test.mjs` 合跑 57）；
  `node --test packages/dsh-harness/test/entry.test.mjs` **14/14**；
  `pnpm -s nx run mod-shell:verify` **成功（exit 0）**；
  `node tools/design/cli.mjs lint --project modules/shell --fail` **0 findings**；
  `node tools/design/system/inventory.mjs --check` **exit 0**；
  3080 证据：**65 张截图、1 505 项检查全过、0 failures**（`evidence/migrate-shell/result.json`）。

## 1. 范围与冻结面

**改的文件（本任务写入范围）**

- `modules/shell/src/client/cockpit/CockpitPanel.tsx`、`cockpit/styles.ts`
- `modules/shell/src/client/leftpanel/collection-card.ts`、`collection-row.ts`、`collection.ts`、
  `constants.ts`、`settings.ts`、`styles.ts`、**新增** `behavior.ts`
- `modules/shell/test/shell.leftpanel-client.test.mjs`、`shell.cockpit.test.mjs`、
  `test/helpers/leftpanel-dom.mjs`
- `modules/shell/README.md`（补驾驶舱/左侧面板迁移段）、本文件与 `evidence/migrate-shell/**`

**未碰（同阶段其它任务或冻结）**：`leftpanel/mount.ts`、`leftpanel/state.ts`、`host-bridge.ts`、
`overflow.ts`、`index.ts`、`install.ts`（`install.ts` 里 `installTheme(ctx)` 的改动来自主题任务；
本次只确认它仍排在 `installCockpit(ctx)` 之前）、`DesignSystemPage.tsx`、`design/**`、`theme/**`、
`host/**`、`module.json`、`libs/**`、`tools/**`、`packages/**`、lint 基线（保持 `{}`）。

**冻结钩子（全部保留，3080 实测在）**

- 类名：`.dwc-root` / `.dwc-header` / `.dwc-tabs` / `.dwc-tab` / `.dwc-content` / `.dwc-empty` /
  `.dwc-count`、`.lp-root` / `.lp-panel` / `.lp-fly*` / `.lp-coll*` / `.lp-act` / `.lp-state` /
  `.lp-err` / `.lp-note` / `.lp-empty`（K13 页面基线、`browser.mjs` 的 `COCKPIT_TAB` 等）。
- 属性：`data-dsh-cockpit`、`data-dsh-cockpit-status`、`data-dsh-cockpit-missing`、
  `data-dsh-leftpanel-collection`、`data-dsh-leftpanel-card`、`data-dsh-leftpanel-hidden`、
  `data-dsh-leftpanel-more-hidden`、`data-dsh-leftpanel-pinned`、`data-dsh-leftpanel-harvest`、
  `data-harness-page`、`data-state`、`data-focus`/`data-highlighted`、`data-has-selection`、
  `data-collapsed`。
- 键与路由：`dsh-cockpit:active`、`dsh-design-system:design`、镜像键
  `dsh-leftpanel:hidden` / `dsh-leftpanel:collection`、`/api/left-panel/state`、
  卡片 id `dsh-leftpanel-card` 与标题 id `dsh-leftpanel-card-title`（新增为 `constants.ts`
  里的具名常量 `CARD_ID` / `CARD_TITLE_ID`，值未变）。

## 2. 改了什么（文件清单）

| 文件 | 改动 |
| --- | --- |
| `cockpit/CockpitPanel.tsx` | 标签栏 `role=tablist`（`.dwc-tabs.ds-tabs`）+ 标签 `role=tab`（`.dwc-tab.ds-tabs__tab`）；**roving tabindex**（选中 `0`、其余 `-1`）+ `useRef` 焦点表 + 方向键（左右/上下移一页、Home/End 首尾、到边回绕，自动激活并把焦点带过去）；计数 `.dwc-count.ds-badge`；空/错误/加载态 `.dwc-empty.ds-empty`，`role="status"` / `role="alert"`，`p.ds-empty__title` + `p.ds-empty__text`。 |
| `cockpit/styles.ts` | 从 86 行皮肤删到 36 行：**只留布局**（顶栏/页签条/内容区/响应式/溢出滚动 + 页面自有标题排版）；标签底色/下划线/悬停、徽标皮肤、空态皮肤全部删掉，交给 kit；颜色只用 `--bg/--text*/--border/--accent` 与 `--fs-*`/`--sp-*`。 |
| `leftpanel/behavior.ts`（新） | 本模块的弹层行为：`createFocusGuard`（焦点归还不触发行上的 focus 重开）、`trapTabKey`（Tab 圈）、`focusInitial`、`reveal`（把高亮项滚进视野）、`focusReturn`（记录打开前焦点）、`prefersReducedMotion` / 关闭延时读取。无外部依赖、不 import ui-react。 |
| `leftpanel/collection-card.ts` | 卡片外层 `lp-fly dsh-ds` + 内层 `div.lp-fly-menu.ds-menu`（标题 `h2#dsh-leftpanel-card-title.lp-fly-title` 仅读屏、两列 `.lp-fly-cols`、底部 `.lp-fly-foot`）；条目 `lp-fly-item ds-menu__item`（名称 `.ds-menu__label`、字形 `.lp-fly-item-glyph`、键帽 `.ds-kbd`）；选中项 `data-state="checked"`（`data-selected` 仅供字形着色）；键盘高亮 `markFocus` 同时写 `data-focus` 与 `data-highlighted`（kit 的悬停/高亮观感）。 |
| `leftpanel/collection-row.ts` | 注入行 `lp-coll dsh-ds`（`.dsh-ds` 让角色变量生效）；保留 `aria-haspopup="dialog"`、`aria-expanded`、`aria-controls=CARD_ID`、`aria-label`（集合 / 已选面板）、`data-has-selection`、`data-collapsed`。 |
| `leftpanel/collection.ts`（仍 **399 行**） | 行为语义不变，接上新外观：指针进入打开/离开延时关闭（**不抢焦点**）；聚焦行打开并**把焦点移进卡片**；无选中时点击只开卡片、已有选中时点击直接打开该面板；Enter/Space/ArrowDown 开卡并聚焦首项；卡片内 Tab 圈、↑↓ 环内 ±1 回绕、←→ 环内 ±1 **到端点停**、Enter/Space 激活（面板走 `choose`，溢出条目走原菜单项）、Esc 关闭并把焦点还给行（`focusGuard` 抑制重开）；外部 pointerdown 关闭。 |
| `leftpanel/constants.ts` | 新增 `CARD_ID` / `CARD_TITLE_ID` / `MORE_HIDE_ATTR`（值即冻结 id/属性）。 |
| `leftpanel/settings.ts` | 开关 `ds-switch`（`data-state="checked|unchecked"` + `ds-switch__thumb`）；动作按钮 `lp-act ds-btn ds-btn--sm ds-btn--neutral`；提示条 `lp-err ds-alert ds-alert--danger` `role="alert"` + `.ds-alert__body` / `.ds-alert__text`；状态徽标 `lp-state ds-badge`（隐藏项加 `ds-badge--warn`）；面板容器 `lp-panel ds-card`、说明卡 `lp-note ds-card`；空态 `lp-empty ds-empty` + `.ds-empty__text`。 |
| `leftpanel/styles.ts` | 删掉 `.lp-switch` / `.lp-knob`、`.lp-state` 皮肤、按钮皮肤、提示条皮肤、空态皮肤、`.lp-fly-item` 的悬停/选中皮肤；只留下 `.lp-root` 排版、行/字形、集合行（`.lp-coll*`）、浮层定位与两列布局、`.lp-fly[hidden]{display:none}`（kit 的 `display:flex` 会盖掉 UA 的 `[hidden]`）、读屏标题、`.lp-panel{--ds-card-pad:0}`、`.lp-note{--ds-card-pad:var(--sp-3) var(--sp-4)}`、减少动效规则。颜色只用角色变量；**唯一残留的 `--dsw-`** 是钉住行列表的「角色变量 → 宿主 token」回退链（见 §4）。 |
| 测试 | `shell.leftpanel-client.test.mjs` 35 条（+295 行）：卡片外壳/内层 `ds-menu`、条目 `ds-menu__item`/`ds-kbd`、键盘与 Tab 圈/Esc/焦点归还/悬停不抢焦点、first-use 点击、集合关、设置页 `ds-*` 结构与样式断言、样式表「无旧皮肤」断言；`shell.cockpit.test.mjs`：`ds-tabs`/`ds-tabs__tab`、roving tabindex 与方向键/Home/End、`ds-badge`、`ds-empty` 结构（`ds-empty__title`/`__text`）与 `role`；`helpers/leftpanel-dom.mjs`：假 DOM 支持 `classList` / 多层结构 / 焦点 helper。 |

## 3. 共享组件用法（3080 实测类名）

| 界面 | 元素 | 共享 kit 类名（外加保留的模块钩子） | 来源 |
| --- | --- | --- | --- |
| 驾驶舱 | 页面根 | `.dwc-root.dsh-ds` | 角色变量由 `.dsh-ds` 注入 |
| 驾驶舱 | 标签栏 / 标签 | `.dwc-tabs.ds-tabs` / `.dwc-tab.ds-tabs__tab` | `libs/ui` kit（`.dsh-ds .ds-tabs__tab`） |
| 驾驶舱 | 页数徽标 | `.dwc-count.ds-badge` | kit |
| 驾驶舱 | 空/错误/加载 | `.dwc-empty.ds-empty` + `p.ds-empty__title` / `p.ds-empty__text` | `ui-react` 补充样式（根入口基础样式） |
| 集合行 | 注入行 | `.lp-coll.dsh-ds` | kit（角色变量）+ 模块布局 |
| 集合行 | 数量角标 | `.lp-coll-count`（保留模块小徽标） | 模块（对齐宿主行，非 kit 组件） |
| 浮层卡片 | 外壳 | `.lp-fly.dsh-ds` | 模块定位 + 角色变量 |
| 浮层卡片 | 菜单表面 | `.lp-fly-menu.ds-menu` | kit（`--mat-pop`、描边、阴影、圆角、模糊） |
| 浮层卡片 | 条目 | `.lp-fly-item.ds-menu__item`（名称 `.ds-menu__label`、`.ds-kbd`） | kit |
| 设置节 | 开关 | `.ds-switch` + `.ds-switch__thumb`（`data-state`） | kit |
| 设置节 | 动作按钮 | `.lp-act.ds-btn.ds-btn--sm.ds-btn--neutral` | kit（尺寸按 `expectedComponent(design,'button','sm')`） |
| 设置节 | 状态徽标 | `.lp-state.ds-badge`（隐藏项 `.ds-badge--warn`） | kit |
| 设置节 | 面板/说明卡 | `.lp-panel.ds-card` / `.lp-note.ds-card` | kit（`--ds-card-pad` 局部覆盖） |
| 设置节 | 提示条 | `.lp-err.ds-alert.ds-alert--danger` + `.ds-alert__body` / `.ds-alert__text` | `ui-react` 补充样式（根入口基础样式） |
| 设置节 | 空态 | `.lp-empty.ds-empty` + `.ds-empty__text` | `ui-react` 补充样式 |

说明：`.ds-menu` / `.ds-tabs__tab` / `.ds-badge` / `.ds-switch` / `.ds-btn` / `.ds-card` 来自
`libs/ui` 的限定 kit（构建期限定在 `.dsh-ds` 子树内）；`.ds-alert` / `.ds-empty` / `.ds-kbd`
不在 `kit.css`，在 `libs/ui-react/src/styles.ts` 的补充样式里，由根入口并入常驻基础样式
（3080 实测存在：`ds-alert` 错误条、`ds-kbd` 键帽、`ds-empty` 三态都在）。**页面外不泄漏**
由限定 kit 保证；本模块没有注入全局 kit。

## 4. 删掉的重复样式与保留的模块样式

**删掉（交给 kit）**

- 驾驶舱：标签底色/悬停/选中下划线（kit `.ds-tabs__tab` 提供 28px（stone）等按设计配方的高度、
  字体、底部指示线）；计数的圆角/描边/底色；空态的卡片外观与文字层级。
- 左侧面板设置节：`.lp-switch` + `.lp-knob`（→ `.ds-switch`）；`.lp-state` 的圆角/底色/描边
  （→ `.ds-badge` + `ds-badge--warn`）；按钮外观（→ `.ds-btn--sm --neutral`）；提示条外观
  （→ `.ds-alert--danger`）；卡片盒子外观（→ `.ds-card`）；空态外观（→ `.ds-empty`）。
- 浮层：菜单底/描边/圆角/阴影/模糊（→ `.ds-menu`）；条目高度/内边距/圆角/字号/悬停/高亮/
  选中/focus-visible（→ `.ds-menu__item`，`data-state="checked"`、`data-highlighted`）；
  键帽（→ `.ds-kbd`）。

**保留（模块自己的事）**

- 布局：`.dwc-header` / `.dwc-tabs` / `.dwc-content` 的 flex/间距/响应式；`.lp-head` / `.lp-row`
  / `.lp-section` / `.lp-fly-cols` 的两列网格 / `.lp-fly` 的 `position:fixed` 贴行定位（`placeCard`
  算出的矩形）与 `[hidden]` 规则。
- 本模块特有的标识与对齐：`.lp-coll*`（抄宿主侧栏行高/字形/折叠轨/选中角标）、`.lp-coll-count`、
  `.lp-fly-item-glyph`、`.lp-fly-foot` 的 border-top 用 `var(--border)`、读屏标题
  `.lp-fly-title`（`position:absolute;1px;clip-path`）、`.lp-panel{--ds-card-pad:0}`、
  `.lp-note{--ds-card-pad:var(--sp-3) var(--sp-4)}`、减少动效（`.lp-coll` / `.lp-coll-chev`）。
- 外壳拥有节点：行列表的钉标记 `[data-dsh-leftpanel-pinned]` 不在 `.dsh-ds` 子树里，取不到角色
  变量，所以写「角色变量 → 宿主 token」的回退链：
  `var(--bg-sidebar, var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-1)))`。
  宿主 token 由主题层（`theme/state.ts` 的 `overrideTokens`）按当前设计覆盖，换设计跟着走。
  这是 `leftpanel/styles.ts` 里仅剩的 `--dsw-` 引用。

**坑：`.ds-menu` 是后代选择器，卡片必须带 `dsh-ds` 祖先、外观节点在内层**

- kit 的预览/菜单规则写成 `.dsh-ds .ds-menu { … }`（以及 `:where(…) .dsh-ds .ds-menu`）。浮层
  卡片由 `doc.body.append(card)` 挂到 body，**位置不在任何 `.dsh-ds` 子树里**；卡片需要角色变量，
  所以外层挂 `dsh-ds`。若把 `ds-menu` 也挂在外层同一节点，`.dsh-ds .ds-menu` 要求的是**后代**，
  于是完全不匹配 → 3080 实测：卡片 `background: rgba(0,0,0,0)`、圆角 0、内边距 0、无阴影，
  条目悬空裸奔（截图 `~/.cache/tmp/migrate-shell/card-hover.png` 对比修复后
  `evidence/migrate-shell/screens/stone-light/leftpanel-01-flyout.png`）。
- 修复：外层 `lp-fly dsh-ds`（`role=dialog` / `aria-modal` / `aria-labelledby` / `tabindex=-1` /
  `hidden` / 定位都在它身上），内层 `div.lp-fly-menu.ds-menu` 只拿外观与内容；`placeCard` 仍按
  外层设矩形，内外矩形一致（3080：448×137 贴行）。测试补了 `card.firstElementChild === menu`、
  `menu.firstElementChild === title` 两条结构断言。
- 同类提醒：凡「挂到 body/外壳自己的节点」上的 `.ds-*` 外观，都要有 `.dsh-ds` 祖先；本模块
  用「外层 `dsh-ds`、内层 `ds-*`」的写法。`.lp-fly[hidden]{display:none}` 必须自己写，因为 kit
  的 `.ds-menu{display:flex}` 优先级高于 UA 的 `[hidden]`。

## 5. 构建与共享块

- `TMPDIR=~/.cache/tmp node tools/harness-manifest/build.mjs` → `harness build ok`：
  `dist/client.js` 485.11 kB（gzip 120.93 kB）、本次改动的外壳入口块 `dist/client.src.js`
  54.59 kB（gzip 12.96 kB）、块清单不变（12 个页面块 + `atoms` / `result` / `src`）。
- 入口块启动依赖不变：`packages/dsh-harness/test/entry.test.mjs` 断言入口只向宿主取
  `react` / `react/jsx-runtime`，且首屏一个页面块都不请求（14/14 通过）。本次没有给
  `cockpit/**` / `leftpanel/**` / `install.ts` 闭包引入任何 ui-react / 新依赖，故没有新公共块。
- 驾驶舱与左侧面板仍在**入口块**里（它们是外壳，必须随入口装）；`.ds-*` 外观来自常驻基础样式
  （入口的 `@dsh-harness/ui-react/styles` 与 kit 生成物），不额外加载 CSS 文件。

## 6. 行为与可访问性

**驾驶舱（WAI-ARIA tabs 自动激活）**

- 标签栏 `role="tablist"` + `aria-label`；标签 `role="tab"`、`aria-selected`；内容区
  `role="tabpanel"`。roving tabindex：选中标签 `0`，其余 `-1`（3080：12 个标签里 11 个 `-1`）。
- 键盘：`→`/`↓` 下一页、`←`/`↑` 上一页（端点回绕）、`Home` 首页、`End` 末页；自动激活并把
  焦点移到新选中标签（`document.activeElement === selected`）；`dsh-cockpit:active` 同步写入。
- 选中页不在清单里时退回第一页（原逻辑）；清单空/加载/失败仍显示 `.dwc-empty.ds-empty`
  （`role="status"` / `role="alert"`，`ds-empty__title` + `ds-empty__text`；隐藏测试与 3080 的
  空清单状态都覆盖结构）。
- 3080：`设计系统` 首屏、`架构建模`（`archify:archify-projects`）、`技能`（`context-domains`）切换，
  键盘 `→` 到 `技能预设`、`Home` 到 `设计系统`、`End` 到 `插件更新`、`←` 回 `技能预设`，全部通过。

**集合行 + 浮层卡片（弹层语义，无遮罩）**

- 行：`button`，`aria-haspopup="dialog"`、`aria-expanded`、`aria-controls="dsh-leftpanel-card"`、
  `aria-label`（集合 / 已选面板）。卡片：`role="dialog"`、`aria-modal="true"`、
  `aria-labelledby="dsh-leftpanel-card-title"`（仅读屏的 `h2`）、`tabindex="-1"`、`hidden`。
- 打开途径：指针悬停（不移动焦点，不打断输入）；行获得焦点（打开并把焦点放到首项）；点击行
  （**未选中** → 只开卡片并聚焦首项，不导航；**已有选中** → 直接打开该面板并关卡片）；
  `Enter`/`Space`/`ArrowDown`（开卡并聚焦首项）。
- 卡片内：`↓`/`↑` 沿环 ±1 并回绕；`→`/`←` 沿环 ±1、到端点停（这两键原来就被注释为「换列」，
  逐行布局下同视觉行的邻居正好一步）；`Enter`/`Space` 激活（面板 → 选中 + 打开；溢出条目 →
  调原菜单项并关卡片）；`Tab`/`Shift+Tab` 在卡片内循环（首尾回绕，不跑到页面别处）；
  `Esc` 关闭并把焦点还给集合行，`focusGuard` 抑制归还时的 focus 重开；外部 `pointerdown` 关闭；
  指针离开行/卡片 `CARD_CLOSE_DELAY`（900ms）后关闭，只有焦点仍在浮层里才归还焦点。
- 减少动效：`@media (prefers-reduced-motion:reduce)` 关掉 `.lp-coll` / `.lp-coll-chev` 过渡
  （`.ds-*` 的过渡由 kit 自己的规则关）；JS 侧 `prefersReducedMotion` 供给 `reveal`（直接跳，
  不滚动动画）。
- 3080 交互态实测（`stone-light` 补跑）：首次使用点击行 → 卡片打开、焦点在首项 `插件`、
  不导航；`↓→` 后 `驾驶舱 → 自动化任务`；Tab 首尾回绕（最后一项 `创建你的插件` → 第一项
  `插件`，`Shift+Tab` 反向）；`Esc` → 卡片 `hidden`、焦点回行、`aria-expanded=false`、300ms 后
  不因 focus 重开、再按 `↓` 重开并聚焦首项；悬停打开不抢焦点、指针移开后关闭。
- `aria-modal` 说明：卡片是「浮层菜单 + 焦点圈」的弹层语义（打开时用键盘/点击进入会抓焦点、
  Tab 被圈在卡片内、Esc 是出口），但**没有遮罩**，悬停打开时焦点留在原地；`aria-modal="true"`
  用于向读屏声明「此层打开时，其它内容不作为同一对话框的一部分」。若未来要严格 modal
  （焦点永远锁定、背景不可交互），需换成 ui-react 的 `Dialog`（入口约束解除后，见 §10.1）。

**设置 → 左栏菜单**

- 开关 `role="switch"` 形状沿用（`aria-checked` 与 `data-state` 同真值：`checked`↔`true`），
  `aria-label` 带状态（如 `自动化任务 — 已隐藏` / `显示中`、`集合模式 — 已开启 / 已关闭`），
  点击后 POST `/api/left-panel/state`（`{hidden}` 或 `{collection}`）并即时反映（3080：派发
  `{hidden:[]}` → 徽标「已隐藏」消失、meta 变「已隐藏 0 项」；派发 `{collection:{enabled:false,
  selectedId:'cockpit'}}` → 侧栏行移除、宿主行恢复、启动器回来；再开 → 行回来、行折起）。
- 错误：GET 500 → `.lp-err.ds-alert.ds-alert--danger`（`role="alert"`，文案「读取隐藏状态失败，
  改动只保存在本标签页。」，`ds-alert__body` / `ds-alert__text`），开关/卡片照常可用
  （3080 实测：5 个开关、3 张卡仍在，0 个 `ds-empty`）；控制台只有那条 500 资源错误（预期）。
- 空态：没有面板时显示 `.lp-empty.ds-empty`（单测覆盖）；3080 无法在真实宿主构造「零面板」，
  未截图。

## 7. 测试命令与结果（2026-12-26 复跑）

```bash
TMPDIR=~/.cache/tmp node tools/harness-manifest/build.mjs          # ok（lib + dist，~0.4s）
TMPDIR=~/.cache/tmp node --test modules/shell/test                 # 168 tests / 168 pass / 0 fail
TMPDIR=~/.cache/tmp node --test packages/dsh-harness/test/entry.test.mjs  # 14/14
pnpm -s nx run mod-shell:verify                                    # exit 0（typecheck + 上游构建 + 测试）
node tools/design/cli.mjs lint --project modules/shell --fail      # baseline 0 / current 0 / 0 findings
node tools/design/system/inventory.mjs --check                     # exit 0（usage/catalog 哈希一致）
node docs/plan/design-system/evidence/migrate-shell/capture.mjs    # 65 shots / 1505 checks / 0 failed
```

说明：`shell.leftpanel-client.test.mjs` 35 条、与 `shell.cockpit.test.mjs` 合跑 57 条；`shell.design-page.test.mjs` 的生成器用例此前因他人 `generated/usage.ts` / `catalog.ts`
过期而红，2026-12-26 20:24 由 lead 重生成后 `--check` 退出 0、该文件 10/10 绿（本任务未改
`generated/**`）。`modules/shell/test` 的 168 条包含设计系统页、资料库与主题测试（同阶段其它
任务新增）。

## 8. 3080 证据

- 环境：`dsh-dev` 容器（`http://127.0.0.1:3080`），dsh-harness 工作树产物为本次构建后的 `dist`。
  入口：真实首页的侧栏（账号菜单 → 设置 → 左栏菜单）与驾驶舱。
- 脚本：`node docs/plan/design-system/evidence/migrate-shell/capture.mjs`
  （可 `--designs stone --modes light` 缩范围）。输出 `evidence/migrate-shell/result.json` +
  `screens/<design>-<mode>/*.png`。
- 结果：**65 张截图、1 505 项检查全过、0 failures**；每个设计×明暗会话应用 console 错误 0
  （错误态会话只预期那条 500 资源错误，已过滤并单独断言 0）。
- 设计矩阵：`stone / mist / paper × light / dark`，每个组合 **10 个状态**：
  `home-01-entry`（侧栏「集合 4 / 驾驶舱」行，面板行折起、宿主启动器折起）、
  `leftpanel-01-flyout`（悬停打开卡片：`.ds-menu` 表面、两列 6 条、选中项、焦点首项高亮、
  底部键帽）、`cockpit-01-tabs`（12 个标签、选中态、`12 个页面` 徽标）、
  `cockpit-02-tab-archify`（切到架构建模）、`cockpit-03-tab-skills`（切到技能）、
  `cockpit-04-keyboard`（键盘 `→` 到技能预设，焦点跟着选中标签）、
  `cockpit-05-closed`（点「新建会话」回首页，驾驶舱消失、集合行回来）、
  `settings-01-leftpanel`（设置节：5 开关、按钮、徽标、3 张卡、meta）、
  `settings-02-after-toggle`（点「自动化任务 — 已隐藏」→ POST `{hidden:[]}`、开关改名、
  徽标消失、meta 已隐藏 0 项）、`settings-03-collection-off`（关集合模式 → 行移除、
  宿主行可见、启动器回来）。
- 只在首个组合（`stone-light`）补跑设计无关的交互态，+5 个状态：
  `leftpanel-02-first-use`（未选中时点行：开卡 + 聚焦首项 + 不导航）、
  `leftpanel-03-keyboard`（↑↓/←→ 环移动且标记同步）、`leftpanel-04-rows`（集合关：4 个宿主行
  可见、启动器可见）、`leftpanel-05-more-menu`（悬浮/点击宿主「更多」→ 菜单含浏览更多插件/创建
  你的插件）、`settings-04-error`（500 → `ds-alert--danger` 错误条，开关/卡片仍在）。
- 每个状态除截图外还比对（`result.json.checks`）：
  - `html[data-ds-design]` = 当前设计、`body[data-ds-dark-theme]`（深色会话）、无驾驶舱/有驾驶舱；
  - 行/卡片/驾驶舱/设置根的角色变量计算值 = `expectedDesign(design, mode).roles`（`--bg`、
    `--bg-menu`、`--bg-hover`、`--text*`、`--border`、`--border-strong`、`--accent`、`--warn`；
    深色会话取 dark 角色）；
  - 组件配方按设计不同：`.ds-tabs__tab` 高度/字号 = `expectedComponent(design,'tabs')`（stone
    28px/12px、mist 30px/12px、paper 34px/12.5px）；`.ds-badge` 圆角/字号 = badge 配方
    （stone/paper 999px、mist 4px）；`.ds-btn--sm` = button-sm 配方（**stone 36px/r4/11px/px8、
    mist 26px/r4/11px/px8、paper 28px/r999/11.5px/px12**）；`.ds-card` 圆角 = card 配方
    （stone 10、mist 6、paper 20），面板内边距 0、说明卡 `12px 16px`（`--sp-3 --sp-4`）；
  - 浮层菜单：底色非透明、1px `border-strong`、内边距 `--sp-1`、圆角 ∈ {`--r-sm`,`--r-md`}
    （kit `--ds-menu-radius` 两种设计分支，实测 stone 6 / mist 4）、backdrop 含 `blur`、
    阴影非 none、宽 448、条目高 = `--ctl-md`（stone 28 / mist 30 / paper 34）、左内边距
    `--sp-3`、字号 `--fs-xs`、圆角 `--r-sm`、聚焦条底色 = `--bg-hover`；两列各 3 条；
  - 设置节：开关 34×20 圆角 999、选中底 = `--accent`、滑块 16×16 圆角 999 底色 = `--on-accent`；
    徽标底色 `--bg-menu` / 字色 `--text-2` / 描边 `--border`，隐藏徽标 `ds-badge--warn` 字色 =
    `--warn`；3 张 `.ds-card`；错误条圆角 = card 配方、内边距、字色 `--text-2`；
  - 行为：选中标签 label/key/marker（`[data-harness-page]` = 清单 marker，如
    `archify:archify-projects`）、roving tabindex（选中 0 其余 -1、键盘后焦点在选中标签）、
    `dsh-cockpit:active`；卡片 `aria-expanded`、`data-focus` 唯一、选中 `cockpit`、键帽 ≥ 2
    且 `.ds-kbd`；首次使用/环/Tab 圈/Esc 归还/悬停离开；集合关后 `row` 为 null、4 行可见、
    启动器可见未折起；POST 补丁与 mock 状态一致。
- **数据隔离**：脚本用 `page.route` mock 了 `/api/left-panel/state`（GET 返回受控夹具，POST
  合并补丁并回同样 JSON；错误会话回 500）。3080 容器的真实 `~/.dsh/left-panel.json` 未被读写。
  其余宿主路由放真实。
- 设计切换走 `storeDesign`（`localStorage['dsh-design-system:design']`）；每个 `withSession`
  是独立浏览器 context，不持久修改 3080 profile 的设计/主题设置。
- 截图前把鼠标移出控件（除悬停态截图外），避免把 `:hover` 记成默认态；悬停态截图保持指针
  在行/启动器上。
- 深色说明：`document.body.setAttribute('data-ds-dark-theme','')` 只切 **`.dsh-ds` 子树**的
  明暗（与阶段 1 主题的宿主选择器同一条），3080 里宿主自己的侧栏/聊天区外壳不是 `.dsh-ds`
  （信号来自宿主），所以深色截图里宿主 chrome 仍是它自己的浅色；本模块的集合行、浮层、
  驾驶舱、设置节在深色里用的是 dark 角色（已断言）。真实宿主暗色切换由宿主主题服务切
  `body[data-ds-dark-theme]` 与宿主 token 覆盖（主题任务已接）。

## 9. 逐项迁移状态（供 guard 摘 `PENDING_MIGRATION` / K13 硬断言）

三块界面均已完成迁移；K13 里 `PENDING_MIGRATION` 已由 guard 清空，本任务未改
`packages/dsh-harness/tests/pages/**`、未刷新 `design/lint-baseline.json`。代表元素以 3080
实测为准（见 `result.json`）：

| 界面 | 已迁移代表元素（3080 实测） |
| --- | --- |
| 侧栏集合行 | `.lp-coll.dsh-ds`（`data-dsh-leftpanel-collection`，`aria-haspopup="dialog"`、`aria-controls="dsh-leftpanel-card"`） |
| 集合浮层卡片 | `.lp-fly.dsh-ds` + `.lp-fly-menu.ds-menu`、`.lp-fly-item.ds-menu__item`（6 条）与 `.ds-kbd`（2 个）、选中项 `data-state="checked"` |
| 驾驶舱 | `.dwc-root.dsh-ds`、`.dwc-tabs.ds-tabs`（12 个 `.dwc-tab.ds-tabs__tab`）、`.dwc-count.ds-badge` |
| 驾驶舱空/错态 | `.dwc-empty.ds-empty` + `.ds-empty__title` / `.ds-empty__text`（单测；3080 的空清单不可构造） |
| 设置 → 左栏菜单 | `.ds-switch`（5 个，`.ds-switch__thumb`）、`.lp-act.ds-btn.ds-btn--sm.ds-btn--neutral`、`.lp-state.ds-badge`（含 `.ds-badge--warn`）、`.lp-panel.ds-card` ×2 + `.lp-note.ds-card`、`.lp-err.ds-alert.ds-alert--danger`（错误态）、`.lp-empty.ds-empty`（空态，单测） |

## 10. 缺口与遗留

1. **入口约束与 ui-react 组件**：入口闭包不 import `@dsh-harness/ui-react` 是本次的硬约束，
   因此驾驶舱标签栏与集合卡片/设置节的弹层行为是「kit 类名 + 原生元素 + 模块内行为」，不是
   ui-react 的 `Tabs` / `Dialog` / `Menu` / `Switch` 组件实例。共享行为入口
   `@dsh-harness/ui-react/behavior` 已有对应实现（`libs/ui-react/src/behavior/{focus,keyboard,
   motion,dialog}.ts`）；本地 `leftpanel/behavior.ts` 与 `@dsh-harness/ui-react/behavior` 语义
   对齐，唯一差别是「能不能 Tab 到」用属性 + `hidden` 判断（测试夹具是最小 DOM，没有
   `instanceof` / `tabIndex` 反射）。若后续入口约束解除（入口闭包允许 import ui-react，或
   共享行为被内联进入口而不拆公共块），删掉 `leftpanel/behavior.ts` 与 `CockpitPanel` 的
   roving keydown，改用 `@dsh-harness/ui-react/behavior`；当前保留。
2. **`aria-modal="true"` 与「悬停不抢焦点」并存**：卡片是焦点圈弹层但无遮罩（详见 §6）。
   若要严格 modal（背景 inert / 遮罩 / 打开即锁焦点），需产品决策 + 换共享 `Dialog`，
   会改变「悬停打开不打断输入」的现行为（旧包与现有测试都依赖它）。
3. **`collection.ts` 卡在 399 行**（`shell.leftpanel.module.test.mjs` 的 400 行上限）：本次
   新增行为都放在 `behavior.ts`，`collection.ts` 未加行；后续再加键盘/指针语义需继续外提，
   或同步调整上限与文档。
4. **卡片列出全部面板（含「已隐藏」项）**：集合模式下卡片仍列出 4 个面板入口（隐藏只影响
   侧栏入口行），与旧包 `fillCard(model.panels())` 的行为一致；本次未改语义。如果产品希望
   「隐藏的面板也不出现在卡片」，是单独的行为决策（会影响 `paint` 与测试），不在迁移范围。
5. **`.ds-btn--sm` 的 stone 高度是 36px**（`expectedComponent('stone','button','sm')` 取 `--ctl-xl`），
   旧设置节的按钮约 28px；设置页按钮因此变高，但符合配方，3080 已按配方断言。mist 26 /
   paper 28 与旧值接近。若觉得 stone 设置节按钮偏高，需要改的是共享配方（ui-spec / kit），
   不是本模块的覆盖。
6. **`--ds-menu-radius` 按设计取 `--r-sm` 或 `--r-md`**：菜单圆角由 kit 令牌 `--ds-menu-radius`
   决定（实测 stone 6 / mist 4 = `--r-sm`），不等于卡片的 card 配方圆角（stone 10）；
   证据按 `{--r-sm, --r-md}` 归属断言并记录实测值。属共享令牌口径，非本模块偏差。
7. **`.ds-alert` / `.ds-empty` / `.ds-kbd` 来自 ui-react 补充样式**（`libs/ui-react/src/styles.ts`
   并入根入口基础样式），不在 `kit.css`；若未来基础样式改为按需加载，这三块的外观会丢
   （结构/类名仍在）。3080 实测随入口常驻可用。
8. **3080 证据是受控 mock 状态**：左侧面板状态（隐藏项、集合设置、选中项、500 失败）由
   `page.route` 夹具驱动，真实 `~/.dsh/left-panel.json` 未被读写；真实宿主「更多」菜单条目数量
   与标签会随安装的插件变（本次实测 2 条：浏览更多插件 / 创建你的插件；卡片条目共 6 条，
   证据按此断言）。
9. **宿主的「更多」启动器是点击打开**：`leftpanel-05-more-menu` 的 `menuVia` 记录为 `click`
   （hover 700ms 未弹出），所以脚本先试悬停、没有才点击；不影响迁移外观。
10. **真机暗色只覆盖 `.dsh-ds` 子树**：见 §8 深色说明；宿主外壳 chrome 的暗色由宿主主题
    决定，不在 shell 模块范围。
11. **`leftpanel/mount.ts` 与 `state.ts` 未改**：集合模式的挂载/卸载、行标记、镜像与状态机
    原样；迁移只换外观类名与焦点行为。`state.ts` 的 POST 形状（`{hidden}` / `{collection}`）
    未变，证据里的 mock 按它实现。

## 11. 证据索引

- `docs/plan/design-system/evidence/migrate-shell/capture.mjs`：3080 采集脚本（`page.route` mock
  左侧面板状态 + 三设计 × 明暗 × 10 状态 + 首组合 5 个交互态）。
- `docs/plan/design-system/evidence/migrate-shell/result.json`：1 505 项检查、65 张截图索引、
  失败列表（空）。
- `docs/plan/design-system/evidence/migrate-shell/screens/{stone,mist,paper}-{light,dark}/*.png`：
  65 张截图（`stone-light` 15 张，其余各 10 张）。
- 前置参考：`docs/plan/design-system/PILOT.md`（试点口径）、`docs/plan/design-system/MIGRATION-MEMORY.md`
  （同阶段迁移文档结构）、`docs/plan/design-system/CONSTRAINTS.md`（K13 `pendingMigration`）、
  `tools/design/system/lib/browser.mjs`（`withSession` / `openCockpit` / `storeDesign`）。
- 临时探测截图（不入库）：`~/.cache/tmp/migrate-shell/card-hover.png`（修复前卡片无表面）、
  `card-fixed.png`（修复后）。
