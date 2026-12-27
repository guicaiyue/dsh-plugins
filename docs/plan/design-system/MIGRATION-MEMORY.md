# DSG6 · 阶段 4：memory 模块六页迁到 `@dsh-harness/ui-react`

- 代理：`migrate-memory`（2026-12-26）；范围：`modules/memory/src/client/**`、`modules/memory/test/**`、
  `modules/memory/README.md`，外加本文件与 `evidence/migrate-memory/**`。
- 状态：**六页迁移完成、旧皮肤删除、测试全绿、lint 0、3080 证据落盘**；遗留与缺口见 §10。

## 0. 结论（TL;DR）

- 「Horon 记忆 / Horon 图谱 / Horon 配置 / Horon 维护 / 审核 / 解剖」六页的按钮、输入、下拉、复选框、
  徽标、卡片、提示条、空态、加载态、列表项全部换成 `@dsh-harness/ui-react`；页面样式只留布局、图谱画布、
  阅读器、解剖/审核/维护的模块特有部分。
- `src/client/styles.ts` **15 278 → 12 609 字节（−17.5%）**，`--dsw-alias-*` 引用清零；删除旧皮肤
  `.dshhw-field/.dshhw-input/.dshhw-textarea/.dshhw-hint/.dshhw-note/.dshhw-ok/.dshhw-warn/.dshhw-error`、
  `.dshhw-status/.dshhw-check/.dshhw-placeholder*/.dshhw-search-empty*/.dshhw-link-body/.dshhw-review-note*` 等
  （`.dshhw-muted`/`.dshhw-aliases` 的类名作为 DOM 钩子保留、外观归 `Text`）；保留 `.dshhw-page/.dshhw-section/.dshhw-row/.dshhw-actions`、图谱
  `.dshhw-graph-*`、解剖 `.dshhw-dissection-*/.dshhw-concept-*/.dshhw-meta-grid/.dshhw-neighbor-item`、
  审核 `.dshhw-review-*/.dshhw-diff*`、维护 `.dshhw-history*/.dshhw-rule-item/.dshhw-pre/.dshhw-preview`。
- 行为、对外标识（六页 key/标签/order、`[data-harness-page="memory:<key>"]`、`.dshhw-*` 钩子类、
  路由 `/dsh-horon/_dsh/*` 与 `/dsh-horon/api/*`、`/dsh-horon/` 静态控制台兼容、数据目录 `~/.horon`、
  `horon` 工具/钩子/策略、两个 skill 名、locale 键、storage 键、脱敏与内存擦除）未改；
  `src/host/**`、`src/shared/**`、`module.json` 一个字未动。
- 产物：页面块共用 `@dsh-harness/ui-react` 后，构建器拆出 `dist/client.src.js`（54 593 B）与页面侧共享块
  `client.atoms.js`（4 227 B）/ `client.result.js`（2 189 B）；**入口 `dist/client.js` 仍只 `require`
  `react` / `react/jsx-runtime`**。3080 实测新产物生效（页面根带 `.ds-*`、组件计数与样式检查全过）。
- 3080 证据：**78 张截图 / 1 470 项检查 / 0 失败 / 0 异常**（三套设计 × 浅深色 × 13 个状态），见 §8。
- 测试：`node --test modules/memory/test` **450 pass / 0 fail**（原 445 + 新增 5 条 a11y 行为测试）；
  `tsc` 0；`design lint --project modules/memory` 0 / `--all` 0（未刷新 baseline）；`mod-memory:verify` 成功。

## 1. 范围与冻结面

**改了的**：`src/client/{ConsolePage,SettingsPage,GraphPage,MaintenancePage,ReviewPage,DissectionPage}.tsx`、
`src/client/kit/{index,types,atoms,result}.ts(x)`、`src/client/graph/{data,view,canvas}.ts(x)`、
`src/client/maintenance/{model,panels,sections-*}.ts(x)`、`src/client/dissection/detail.tsx`、
`src/client/styles.ts`、`test/_client-harness.mjs`、`test/pages.test.mjs`、
`test/pages-review-dissection.test.mjs`、新增 `test/pages-a11y.test.mjs`、`README.md`、本文件与证据。

**没改的**：`src/host/**`、`src/shared/**`、`module.json`、`console_api.py`、`horon.lock.json`、
`requirements.lock.txt`、`tag_plugins/**`、`horon-project/**`、`horon-src/**`、`skills/**`；
其它模块、`libs/**`、`tools/**`、`packages/**`、`design/lint-baseline.json`、`design/lint-allow.json`、
`packages/dsh-harness/tests/pages/**`（K13 由 guard 负责）。

**冻结面逐条核对**：

| 面 | 现状 |
| --- | --- |
| 六页 key / 标签 / order | `dsh-horon`（20）/ `horon-graph`（22）/ `horon-settings`（25）/ `horon-maintenance`（30）/ `horon-review`（31）/ `horon-dissection`（32），未改 |
| 页面根与 K13 选择器 | `[data-harness-page="memory:<key>"]`；根类 `.dshhw-page`（图谱 `.dshhw-graph-page`、审核 `.dshhw-review-page`、解剖 `.dshhw-dissection-page`）；`h3` 标题文本（「Horon 记忆」「Horon 图谱」「Horon 配置」「Horon 维护」「审核」「解剖」）保留 |
| 模块钩子类 | `.dshhw-graph-*`（节点/连线/标签/图例/画布/详情）、`.dshhw-dissection-*`、`.dshhw-concept-*`、`.dshhw-meta-grid`、`.dshhw-review-*`、`.dshhw-diff*`、`.dshhw-history*`、`.dshhw-section`、`.dshhw-actions`、`.dshhw-row`、`.dshhw-tabs`、`.dshhw-pre`、`.dshhw-preview` 等保留（见 §4） |
| 路由与静态控制台 | `/dsh-horon/_dsh/*`（status/config/prepare/graph/maintenance/run/maintenance/manual）、`/dsh-horon/api/*`（reviews/approve/rollback/audit/sessions/concepts/search/neighborhood）；旧静态控制台 `/dsh-horon/` 及其 `index.html`/`*.js|css|svg` 一律 404（ME4 已删）的兼容行为均未改（宿主代码未动） |
| 数据与工具 | 数据目录 `~/.horon`、`horon` 工具与参数、生命周期钩子/记忆策略、`horon-cli` / `horon-project` skill 名未改 |
| 文案与存储 | `kit/messages-{zh,en}.ts`、locale/消息键、`src/shared/theme.ts` 的 `horon:theme` 未改；脱敏与内存擦除未改 |
| 样式注入 | `install.ts` 的样式注入标记 `data-plugin="dsh-horon"` / `data-plugin-css="dsh-horon/plugin.css"`（`STYLE_PLUGIN` / `STYLE_TAG`）、可重入与卸载清理保留；`installStyles` 行为未改 |

## 2. 改了什么（文件清单）

| 文件 | 改动 |
| --- | --- |
| `src/client/ConsolePage.tsx` | 状态条/按钮/说明改 `StatusAlert` / `Button` / `Text`；保留 `h3`、轮询与准备逻辑 |
| `src/client/SettingsPage.tsx` | 表单改 `Field`+`Input`/`Select`、`Button`、`StatusAlert`、`Text`；保留保存/还原/准备与 `aria-describedby` 关联 |
| `src/client/GraphPage.tsx` | 页头/工具条/错误/加载改 `Button`/`Input`/`Select`/`Checkbox`/`Field`/`Loading`/`StatusAlert`/`Text`；SVG 画布与布局不动 |
| `src/client/MaintenancePage.tsx` | 状态条、错误、说明改共享组件；九段结构、`confirmPanel`、历史与结果块保留 |
| `src/client/ReviewPage.tsx` | 卡片改 `Card`，角色/新增/删除改 `Badge`，操作改 `Button`，提示改 `StatusAlert`，差异块保留 `pre.dshhw-diff-text` |
| `src/client/DissectionPage.tsx` | 搜索/会话/ID 字段改 `Field`+`Input`/`Select`，结果改 `List`/`ListRow`，空/加载/错误改 `EmptyState`/`Loading`/`StatusAlert` |
| `src/client/dissection/detail.tsx` | 角色/状态/标签改 `Badge`，邻居/成员/建议改 `List`+`ListRow`，何时该读/别名/正文改 `Text`，错误改 `StatusAlert` |
| `src/client/graph/data.ts` | 角色色改为角色变量（`--text-2/--accent/--warn/--danger`），点亮色 `--accent`；布局算法未改 |
| `src/client/graph/view.tsx` | 过滤条改 `Field`/`Input`/`Select`/`Checkbox`；详情改 `Card`+`Badge`+`Button`+`StatusAlert`+`Text`；图例/统计保留 `.dshhw-graph-*` |
| `src/client/graph/canvas.tsx` | 空图/过滤空改 `EmptyState`；SVG 节点/连线/标签结构未改 |
| `src/client/kit/index.ts` | 入口套件只发布 `{ t, api, maintenanceRun, tokensOf, commandPreview, commandSummary, consoleApi }`，删掉 6 个 React 组件字段 |
| `src/client/kit/types.ts` | `HoronKit` 删组件字段；`FieldProps`/`TextFieldProps`/`TextAreaProps`/`SelectFieldProps` 保留给页面侧原子；新增共享原子/结果块说明 |
| `src/client/kit/atoms.tsx` | `Field`/`TextField`/`TextArea`/`SelectField`/`LocalStatus` 改为包 `ui-react` 的 `Field`/`Input`/`Textarea`/`Select`/`StatusAlert`（页面侧共享，不进入口） |
| `src/client/kit/result.tsx` | `MaintenanceResult` 改 `StatusAlert`+`Text`；保留 stdout/stderr/exit code 语义 |
| `src/client/maintenance/model.ts` | 去掉通过套件取 `Field`/`LocalStatus` 等组件字段的路径，改为直接 import 页面侧原子；命令口径未改 |
| `src/client/maintenance/panels.tsx` | `confirmPanel` / `writeFeedback` 改 `Button`/`StatusAlert`/`Text`；命令预览 `.dshhw-preview` 与危险提示保留 |
| `src/client/maintenance/sections-{manual,nodes,edit,tags,history,edges}.tsx` | 各段字段/按钮/徽标/提示改共享组件；保留 `dshhw-section`/`dshhw-actions`/`dshhw-pre`/`dshhw-history*`/`dshhw-rule-item` |
| `src/client/styles.ts` | 重写为「布局 + 角色变量」；删旧皮肤，颜色走角色变量、尺寸走 `--fs/--r/--sp`；图谱 hue 槽位；reduced-motion 块 |
| `test/_client-harness.mjs` | 假 React 补 `useId` / `forwardRef` / `cloneElement` / `isValidElement`；`react-dom` 保留；`hostRequire` 加 `@deepseek-ai/dsh-client-ui-primitives` 无副作用桩 |
| `test/pages.test.mjs` | 字段/提示/详情类断言改共享组件结构（`ds-field`、`ds-alert--ok`、`hasClass`）；行为断言未放宽 |
| `test/pages-review-dissection.test.mjs` | 审核/解剖选择器改 `ds-field`、`ds-alert--ok/--danger/--warn`、`ds-list__item`；行为断言未放宽 |
| `test/pages-a11y.test.mjs` | **新增 5 条**：字段 aria 关联、保存中/失败/成功反馈、审核同意中/成功反馈、维护确认写操作提交中/失败、reduced-motion 规则 |
| `README.md` | 更新 client 结构、共享组件、共享块、测试数与覆盖、设计系统迁移引用 |

## 3. 共享组件用法

| 页面/控件 | 迁移前（自造） | 迁移后（`@dsh-harness/ui-react`） |
| --- | --- | --- |
| 按钮（准备/刷新/保存/创建/同意/回滚/解剖/读取正文等） | `.dshhw-*` 按钮皮肤 + 手写禁用/加载文本 | `Button`（`variant` 默认 neutral / `primary` / `ghost`；`loading` 时 disabled + `aria-busy`） |
| 单行输入 / 多行输入 / 下拉 | `.dshhw-input` / `.dshhw-textarea` / 原生 `select` + `.dshhw-field` | `Field` + `Input` / `Textarea` / `Select`（label↔id、hint `aria-describedby`、`.ds-input`/`.ds-textarea`/`.ds-select`） |
| 复选框（图谱「显示 Tag hub 连线」/ 边选项） | 原生 `input[type=checkbox]` + `.dshhw-check` | `Checkbox`（`.ds-checkbox`） |
| 状态提示（就绪/失败/成功/警告） | `.dshhw-ok` / `.dshhw-warn` / `.dshhw-error` / `.dshhw-status` / `.dshhw-note` / `.dshhw-review-note*` | `StatusAlert tone="ok|danger|warn|info"`（`role=status`/`role=alert` 由组件按 tone 决定） |
| 空态 / 加载 | `.dshhw-placeholder*` / `.dshhw-search-empty*` / `.dshhw-graph-empty` / 手写 loading | `EmptyState` / `Loading` |
| 徽标（角色/状态/标签/历史退出码） | `.dshhw-*` 徽标 + 类拼接 | `Badge`（`.ds-badge`） |
| 卡片（图谱详情/审核待审项） | `.dshhw-graph-detail` / `.dshhw-review-item` 自带边框底色 | `Card`（页内类只留布局/间距） |
| 列表（解剖邻居/成员/建议、搜索结果） | 手写 `div`/`button` 列表 + `.dshhw-aliases` / `.dshhw-link-body` | `List` + `ListRow`（保留 `.dshhw-neighbor-item` / `.dshhw-search-item` 钩子） |
| 文本层级（标题说明/字段值/正文） | `.dshhw-muted` / `.dshhw-when-box` / `.dshhw-when-label` / 裸 `div` | `Text`（`as`、`variant="caption"` / `"heading"`、`muted`） |

**未使用**：`Dialog` / `ConfirmDialog` / `Tabs` / `Table` / `Switch` / `SettingsGroup` / `SettingsRow` / `Toast`。
原因：memory 六页**没有弹层**（写操作是维护页页内 `confirmPanel`，审核是卡片内按钮，解剖无抽屉/弹窗），
也没有标签页、表格、开关与设置行结构。因此「弹层焦点进入/恢复、Tab 循环、Esc、点遮罩、`aria-modal`」
在 memory 模块**不适用**；`pages-a11y.test.mjs` 不写这些场景，改测字段 aria、提交中/失败/成功反馈与
reduced-motion（§6）。`client.src.js` 仍因 `ui-react` 共享块静态 `require` 了
`@deepseek-ai/dsh-client-ui-primitives`（`useModalLayer` 等）；memory 未使用，测试假宿主提供无副作用桩。

**`createElement` 约定（TS）**：`Field` / `Badge` / `List` 的 `children` 是 required prop，用 `h(...)` 时
必须放在 props 对象里（`h(Field, { label, hint, children: h(Input, {...}) })`），不能作为第三个参数传入；
本次已把 `kit/atoms.tsx`、`graph/view.tsx`、`DissectionPage.tsx`、`ReviewPage.tsx`、`dissection/detail.tsx`、
`maintenance/sections-history.tsx` 的这类调用全部改到 props 对象。

## 4. 删掉的重复样式与保留的模块样式

**`styles.ts`（180 行 / 15 278 B → 159 行 / 12 609 B）**：

- 删除的旧皮肤（`no-custom-component` / `no-shared-override` 的来源）：
  `.dshhw-field`、`.dshhw-input`、`.dshhw-textarea`、`.dshhw-hint`、`.dshhw-note`、`.dshhw-ok`、
  `.dshhw-warn`、`.dshhw-error`、`.dshhw-status`、`.dshhw-check`、`.dshhw-placeholder`、
  `.dshhw-placeholder-error`、`.dshhw-search-empty`、`.dshhw-search-empty--error`、`.dshhw-link-body`、
  `.dshhw-review-note`、`.dshhw-review-note--ok`、`.dshhw-review-note--error`、`.dshhw-graph-empty`、
  `.dshhw-when-label` 的**外观规则**。
  - `.dshhw-muted` / `.dshhw-aliases` 的 CSS 规则删除，但类名仍由 `Text` 的 `className` 保留为 DOM 钩子
    （`dissection/detail.tsx`、`ReviewPage.tsx`；测试仍按 `hasClass` 断言），外观完全由 `Text muted` 提供。
  - `.dshhw-when-box` 是保留的布局类（何时该读的字段壳）。
- 保留的模块特有部分：页面骨架（`.dshhw-page` 及其 `max-width` 变体、`.dshhw-section`、`.dshhw-row`、
  `.dshhw-actions`、`.dshhw-spacer`、`.dshhw-tabs`）、图谱（`.dshhw-graph*` 的图例/画布/SVG/节点/连线/标签/
  详情网格/过滤条）、解剖（`.dshhw-dissection-*`、`.dshhw-concept-*`、`.dshhw-meta-grid`、`.dshhw-link-when`、
  `.dshhw-neighbor-item`、`.dshhw-search-results/item`）、审核（`.dshhw-review-*`、`.dshhw-diff*`）、
  维护（`.dshhw-history*`、`.dshhw-rule-item`、`.dshhw-pre`、`.dshhw-preview`）、阅读器
  （`.dshhw-when-box`）。
- 颜色只走角色变量（`--bg`、`--bg-elev`、`--border`、`--border-strong`、`--text`、`--text-2`、`--text-3`、
  `--accent`、`--ok`、`--warn`、`--danger`、`--new-chat`、`--dot-running`），字号/圆角/间距走
  `--fs-*`/`--r-*`/`--sp-*`；`--dsw-alias-*` 清零。只对 `.dshhw-graph-filters` 下的 `.ds-input`/`.ds-select`
  设 `width:100%` 的布局约束，不覆盖 `.ds-*` 外观。
- 图谱 7 个 hue 槽位定义在 `.dshhw-graph` 上：`--dshhw-graph-hue-0..6` = accent / ok / warn / new-chat /
  danger / text-2 / dot-running；节点形状色在 `graph/data.ts` 走角色变量（plain=text-2、sensor=accent、
  logic=warn、guard=danger、点亮=accent）。
- 动效：`.dshhw-graph-shape{transition:fill .12s,stroke .12s,opacity .12s;}`，并在
  `@media (prefers-reduced-motion: reduce)` 下关闭（`transition:none`）。

## 5. 构建与共享块

入口块不能 import `@dsh-harness/ui-react`：`packages/dsh-harness/test/entry.test.mjs` 要求 `dist/client.js`
只 `require` `react` / `react/jsx-runtime`。因此组件不进 `__dshMemoryKit`，而由页面块直接 import；
`kit/atoms.tsx` / `kit/result.tsx` 成为页面侧共享原子。构建产物（`TMPDIR=~/.cache/tmp node tools/harness-manifest/build.mjs`）：

| 产物 | 大小 | `require` / `deps` |
| --- | --- | --- |
| `client.js`（入口） | 478 702 B | 仅 `react`、`react/jsx-runtime` |
| `client.src.js`（ui-react 共享） | 54 593 B | `react`、`react/jsx-runtime`、`react-dom`、`@deepseek-ai/dsh-client-ui-primitives` |
| `client.atoms.js`（页面侧原子） | 4 227 B | `react`、`./client.src.js` |
| `client.result.js`（维护结果块） | 2 189 B | `react`、`./client.src.js` |
| `client.ConsolePage.js` | 3 676 B | `react`、`./client.src.js`、`./client.atoms.js`（`deps: ["./client.src.js","./client.atoms.js"]`） |
| `client.SettingsPage.js` | 10 943 B | `react`、`./client.src.js`、`./client.atoms.js`（同 deps） |
| `client.GraphPage.js` | 35 072 B | `react`、`./client.src.js`、`./client.result.js`（`deps: ["./client.src.js","./client.result.js"]`） |
| `client.MaintenancePage.js` | 52 839 B | `react`、`./client.src.js`、`./client.atoms.js`、`./client.result.js` |
| `client.ReviewPage.js` | 9 736 B | `react`、`./client.src.js`（`deps: ["./client.src.js"]`） |
| `client.DissectionPage.js` | 20 629 B | `react`、`./client.src.js`（同 deps） |

- `client.js` 不再有 React 组件字段；`HoronKit` 只剩 `{ t, api, maintenanceRun, tokensOf, commandPreview,
  commandSummary, consoleApi }`，页面仍从 `globalThis.__dshMemoryKit` 的字面量桥取函数（不 import 入口值）。
- `node --test packages/dsh-harness/test/entry.test.mjs` 14/14、`tools/harness-manifest/test/bundle.test.mjs`
  4/4 通过；构建输出仍满足「入口无共享块、页面块 deps 登记、无第二份 React」。
- 测试假宿主补 `@deepseek-ai/dsh-client-ui-primitives` 无副作用桩（`useModalLayer` / `useDismissOnOutsidePointer` /
  `focusWithoutRing`），因为 `client.src.js` 会静态 require 它；`react-dom` 的 `createPortal` 桩保留。

## 6. 行为与可访问性

- **无弹层**：memory 六页无 `Dialog` / `role="dialog"` / `createPortal` / `aria-modal` / `useModalLayer`
  （源码 grep 为空）。维护写操作走页内 `confirmPanel`（`确认执行写操作` + 命令预览 + 危险提示 + 确认/取消），
  审核是卡片内 `同意`/`回滚`，解剖无弹层。故弹层焦点进入/恢复、Tab 循环、Esc、点遮罩、`aria-modal`
  不适用于本模块，也不在本次 a11y 测试中。
- **表单字段**（`pages-a11y.test.mjs`）：
  - 配置页「数据目录」：label `for` = input `id`；input `aria-describedby` = `${id}-hint`；hint 节点存在；
    无 `aria-invalid`。
  - 图谱搜索字段无 hint 时不输出 `aria-describedby`（不指向空 id）。
- **提交中 / 失败 / 成功反馈**：
  - 配置保存 POST 挂起时按钮 `disabled` + `aria-busy="true"` + 文案「保存中…」；返回 500 `{error:'save boom'}`
    后出现 `role="alert"` 且含 `save boom`，按钮恢复；成功路径在 `role="status"` 显示「已保存，插件正在重载」。
  - 审核同意 POST 挂起时「同意」`disabled` + `aria-busy="true"`，备注「处理中」在 `role="status"`；
    成功后备注变成功态、按钮恢复。
  - 维护页确认写操作（`create_tag`）POST 挂起时「确认执行」文案变「执行中…」、`disabled` + `aria-busy="true"`，
    「取消」也 `disabled`；返回 500 `{error:'create boom'}` 后确认面板关闭、出现 `role="alert"` 且含
    `create boom`，写操作按钮恢复可点。
  - 这三条与既有行为测试（错误重试、写确认、命令预览、结果 stdout/stderr）互补，未删/放宽任何断言。
- **reduced-motion**：注入样式含
  `@media (prefers-reduced-motion: reduce){.dshhw-graph-shape{transition:none;}}`，正常规则
  `.dshhw-graph-shape{transition:...}` 仍在；`prefersReducedMotion` 无 `matchMedia` 时安全返回 false。
- **键盘/焦点**：本模块无自定义焦点陷阱；按钮/输入/下拉/复选框使用原生控件语义与 ui-react 行为。
- **类型约定**：`Field`/`Badge`/`List` 的 required `children` 放 props 对象（§3），`tsc` 0 错。

## 7. 测试命令与结果（2026-12-26 复跑）

| 命令 | 结果 |
| --- | --- |
| `node --test modules/memory/test` | **450 pass / 0 fail**（原 445 + `pages-a11y.test.mjs` 5 条） |
| `npx tsc -p modules/memory/tsconfig.json --pretty false` | exit 0 |
| `TMPDIR=~/.cache/tmp node tools/harness-manifest/build.mjs` | 成功（含 `client.atoms.js` / `client.result.js` / `client.src.js`） |
| `node tools/design/cli.mjs lint --project modules/memory --fail` | **exit 0，total 0**（baseline 仍 `{}`） |
| `node tools/design/cli.mjs lint --all --fail` | **exit 0，total 0** |
| `node --test packages/dsh-harness/test/entry.test.mjs` | 14/14 pass |
| `node --test tools/harness-manifest/test/bundle.test.mjs` | 4/4 pass |
| `pnpm -s nx run mod-memory:verify --skip-nx-cache` | 成功（typecheck + 450 tests） |
| `node --test modules/memory/test`（带 `TMPDIR=~/.cache/tmp`） | **不要这样跑**：`isolation.test.mjs` 的「a plugin without dataDir writes only under the temp home」会因 `os.tmpdir()` 落到真实 HOME 下的缓存目录而失败；`TMPDIR` 只用于 `tools/harness-manifest/build.mjs` |

新增/改写的测试：

- `pages.test.mjs`：`hasClass(node, token)` 替代精确整串类名；字段查 `ds-field`；`.dshhw-ok` → `ds-alert--ok`；
  `.dshhw-graph-detail` 用 `hasClass`；其余行为断言原样。
- `pages-review-dissection.test.mjs`：字段/提示/搜索空态/邻居项改共享组件结构（`ds-field`、`ds-alert--*`、
  `ds-list__item` + `dshhw-neighbor-item`、`dshhw-search-item`），行为断言原样。
- `pages-a11y.test.mjs`（5 条）：字段 aria 关联；保存中/失败/成功反馈；审核同意中/成功反馈；维护确认写操作提交中（确认/取消禁用 + aria-busy）与失败 `role=alert`；reduced-motion。
- `_client-harness.mjs`：`useId`（跨重渲染稳定）、`forwardRef`、`cloneElement`、`isValidElement`；
  `instance.id` 记录；`@deepseek-ai/dsh-client-ui-primitives` 桩。未加 `window.matchMedia`。

## 8. 3080 证据

- 环境：`dsh-dev` 容器（`http://127.0.0.1:3080`），真实驾驶舱（`/` → 驾驶舱 → 切页）；3080 上的工作树产物
  已包含本次迁移（页面根带 `.ds-*`、组件计数与计算样式全过）。
- 脚本：`node docs/plan/design-system/evidence/migrate-memory/capture.mjs`
  （可 `--designs stone --modes light` 缩范围）。输出 `evidence/migrate-memory/result.json` +
  `screens/<design>-<mode>/*.png`。
- 结果：**78 张截图、1 470 项检查全过、0 failures**；每个设计×明暗会话应用 console 错误 0。
- 设计矩阵：`stone / mist / paper × light / dark`，每个组合 **13 个状态**：
  `console-01-base`、`settings-01-base`、`graph-01-base`、`graph-02-selected`（点节点 4：详情 Card + 2 个 Tag 徽标）、
  `graph-03-read-body`（`POST maintenance/run {command:'read_concept'}` → 结果 pre）、
  `maintenance-01-base`（九段 + 说明书 pre）、`maintenance-02-confirm`（填「工作」→ 创建 Tag → 命令预览
  `horon create_tag 工作` + 确认/取消）、`maintenance-03-result`（确认执行 → `命令完成（exit 0）` + stdout）、
  `review-01-base`（2 条待审：新增节点 / 删除节点 + 差异 pre）、`review-02-approved`（同意后 `role=status`
  成功备注）、`review-03-audit`（审计报告 pre）、`dissection-01-detail`（按 ID 4 解剖：何时该读/别名/正文/
  元信息/成员/传感器钩子/邻居）、`dissection-02-search`（搜索「部署」→ 2 条结果）。
- 每个状态除截图外还比对（`result.json.checks`）：
  - 根标记 + `.dsh-ds`、`html[data-ds-design]` = 当前设计、`body[data-ds-dark-theme]`（深色会话）；
  - 页面根角色变量 `--bg/--text/--text-2/--accent/--danger/--border` 的计算值 = `expectedDesign(design, mode).roles`；
  - `.ds-btn` 高度/圆角/字号 = `expectedComponent(design,'button','md')`（三套设计各不相同：stone 28px / 999px / 11px，
    mist 30px / 4px / 12px，paper 34px / 999px / 12.5px）；`.ds-btn--primary` 底色 = `--accent`、前景 = `--on-accent`；
  - 共享组件计数下限（如维护页 `.ds-input` ≥ 4、`.ds-select` ≥ 3、`.ds-btn` ≥ 6、`.ds-alert` ≥ 1、`pre.dshhw-pre` ≥ 1；
    审核页 `.ds-card` ≥ 2、`.ds-badge` ≥ 4；解剖详情 `.ds-badge` ≥ 4、`.ds-list__item` ≥ 2；图谱画布 12 个节点）；
  - 页面文本/行为：就绪文案、字段值、`aria-describedby`、图例含 `sensor`/`logic`/`节点`、详情含「代码评审」/
    「传感器」、确认面板文案、结果「命令完成（exit 0）」、审核「新增节点/删除节点」、成功备注 `role=status`、
    解剖「何时该读」「提交 PR 前」「别名：CR、review」、搜索结果 2 条。
- 截图前把鼠标移出控件（点击后 Playwright 停在按钮上，`:hover` 会改主按钮底色），避免把悬停态记成默认态。
- 深色说明：会话通过 `document.body.setAttribute('data-ds-dark-theme','')` 模拟宿主暗色（与阶段 1 主题的
  `body[data-ds-dark-theme]` 选择器同一条）；浅色为默认。`result.json` 记录每个会话的 `bodyDark` 与 `htmlDesign`。
- **数据隔离**：脚本用 `page.route` mock 了 `/dsh-horon/_dsh/**` 与 `/dsh-horon/api/**` 的全部请求
  （status/config/graph/prepare/maintenance/manual/maintenance/run、reviews/approve/rollback/audit、sessions/
  concepts/search/neighborhood）；3080 容器的真实 `~/.horon` 只读、未被写入。mock 夹具为虚构的「工作/项目/
  代码评审/回滚预案」等 12 个概念。`/api/harness/registry` 等宿主路由放真实。
- 设计切换走 `storeDesign`（`localStorage['dsh-design-system:design']`）；每个 `withSession` 是独立浏览器
  context，不持久修改 3080 profile 的设计/主题设置。

## 9. 逐页迁移状态（供 guard 摘 `PENDING_MIGRATION`；20:4x 已摘除 → 六页均为 K13 硬断言）

六页均已完成迁移，K13 可从 `pendingMigration` 摘除；代表元素以 3080 实测计数为准（见 `result.json`）：

| 页面（key） | 已迁移代表元素（3080 实测） |
| --- | --- |
| Horon 记忆 `dsh-horon` | `.ds-alert`（就绪）、`.ds-btn--primary`（准备/重试） |
| Horon 配置 `horon-settings` | `.ds-input`（≥ 5）、`.ds-select`（≥ 3）、`.ds-btn`（≥ 3）、`.ds-alert`（就绪） |
| Horon 图谱 `horon-graph` | `.ds-input`、`.ds-select`（≥ 2）、`.ds-checkbox`、`.ds-btn`、`.ds-card`（详情）、`.ds-badge`（2 个 Tag） |
| Horon 维护 `horon-maintenance` | `.ds-input`（≥ 4）、`.ds-select`（≥ 3）、`.ds-btn`（≥ 6）、`.ds-alert`（状态/确认/结果）、`pre.dshhw-pre` |
| 审核 `horon-review` | `.ds-card`（≥ 2）、`.ds-badge`（≥ 4）、`.ds-btn`（≥ 4）、`.ds-alert`（同意后 `role=status`） |
| 解剖 `horon-dissection` | `.ds-input`（≥ 2）、`.ds-select`、`.ds-btn`（≥ 2）、`.ds-badge`（≥ 4）、`.ds-list__item`（≥ 2） |

K13 矩阵与 `pages` 测试由 guard 负责；本次未改 `packages/dsh-harness/tests/pages/**`，也未刷新
`design/lint-baseline.json`。当前 `design lint --all --fail` 为 0（其它模块的迁移也已清账，但 baseline 保持 `{}`）。

## 10. 缺口与遗留

1. **`modules/memory/AGENTS.md` 不存在**：本模块只有 `README.md`；本次按 `README.md` + 根 `AGENTS.md`
   约束工作，未新建 `AGENTS.md`（若后续要补，可把本文件的冻结面/测试口径并进去）。
2. **弹层项不适用**：memory 六页无 modal/dialog，故没有「焦点进入/恢复、Tab 循环、Esc、点遮罩、aria-modal」
   测试；写操作仍是页内确认面板（命令预览 + 危险提示 + 确认/取消）。若未来把维护确认改成 `Dialog`，
   需补上述弹层测试并更新 `pages-a11y.test.mjs`。
3. **K13 摘除与矩阵（已处理，2026-12-26 20:4x，guard）**：`PENDING_MIGRATION` 已清空（`= []`），
   六页代表元素已是 K13 硬断言；K13 全量 35 passed / 72 组合全过，证据
   [`evidence/constraints/k13/summary.md`](evidence/constraints/k13/summary.md)。本任务未改
   `packages/dsh-harness/tests/pages/**`。
4. **3080 证据是 mock 数据**：真实 `~/.horon` 未被读写；真实数据规模下的图谱性能/视觉（474 节点曾在探测时
   加载成功）未纳入 78 张证据；本次 12 节点夹具用于稳定覆盖选中/详情/读正文状态。
5. **深色为 `body[data-ds-dark-theme]` 模拟**：与阶段 1 主题选择器一致，未改 3080 profile 的真实明暗设置。
6. **共享块依赖 `registration.deps`**：`client.atoms.js` / `client.result.js` 由构建器写入各页面块 `deps`
   （见 §5），3080 实测加载成功；若未来 DSH loader 不认 `deps`，会与 pilot 的 `client.src.js` 同类风险
   （由 `packages/dsh-harness/test/entry.test.mjs` 与 bundle 测试兜底）。
7. **`styles.ts` 仍保留模块布局类**：`.dshhw-page` 的 `max-width:760px` 对四页生效，图谱/解剖用
   `max-width:none`；这是既有布局约定，未改成 `--ctl-*` 或共享页面容器。
8. **无 `SettingsGroup`/`SettingsRow`**：配置页仍是自写 `.dshhw-section` + 字段布局，未套用设置行组件；
   若后续 uikit 提供页面级设置容器，可再收敛（不阻塞本次迁移）。
9. **`@deepseek-ai/dsh-client-ui-primitives` 桩**：`client.src.js` 静态 require 它，memory 页面未用弹层；
   测试假宿主用无副作用桩，真实宿主由 `libs/ui-react` 的依赖解析提供。

## 11. 证据索引

- `docs/plan/design-system/evidence/migrate-memory/capture.mjs`：3080 采集脚本（route mock + 三设计 × 明暗 × 13 状态）。
- `docs/plan/design-system/evidence/migrate-memory/result.json`：1 470 项检查、78 张截图索引、失败列表（空）。
- `docs/plan/design-system/evidence/migrate-memory/screens/{stone,mist,paper}-{light,dark}/*.png`：78 张截图。
- 相关参考：`docs/plan/design-system/PILOT.md`（试点口径）、`docs/plan/design-system/evidence/pilot/capture.mjs`
  （采集脚本结构）、`docs/plan/design-system/CONSTRAINTS.md`（阶段 4 待清项与 K13 `pendingMigration`）。
