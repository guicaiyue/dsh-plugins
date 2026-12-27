# DSG6 · 阶段 4：context-domains 模块迁到 `@dsh-harness/ui-react`

> 模块：`modules/context-domains`（`mod-context-domains`）· 任务 `task-9` · 2026-12-26
> 范围：驾驶舱两页「技能」（`context-domains`）与「技能预设」（`context-domains-presets`），
> 以及同模块的入口级常驻贡献（会话头 `SkillDock`、会话首条消息的 `SkillPresetHeroOption`、共享阅读弹层）。
> 证据：`docs/plan/design-system/evidence/migrate-context-domains/`。

## 0. 结论（TL;DR）

- 两页里的**按钮 / 图标按钮 / 级别 chip / 下拉 / 开关 / 输入 / 字段 / 勾选 / 卡片 / 徽标 /
  提示条 / 空态 / 骨架**全部改用 `@dsh-harness/ui-react` 根入口组件（`Button`、`IconButton`、`Chip`、
  `Select`、`Switch`、`Input`、`Field`、`Checkbox`、`Card`、`Badge`、`StatusAlert`、`EmptyState`、
  `Skeleton`）；本地 `src/client/Switch.tsx` 删除。
- `src/client/styles.ts` 整份重写为**只留布局 / 业务类**：不再有按钮、输入框、下拉、开关、复选、
  卡片、列表、徽标、提示条的皮肤；颜色全部走角色变量（`--bg/--text/--accent/--border/--danger/--warn…`），
  **不再引用宿主 `--dsw-alias-*`**，也没有任何 `#hex`。
- 入口级 4 个文件（`install.ts`、`SkillDock.tsx`、`SkillPresetHeroOption.tsx`、`kit/SkillReaderModal.tsx`）
  **保持原生元素 + `.ds-*` kit 类**（冻结的 `packages/dsh-harness/test/entry.test.mjs` 只允许入口块
  require `react` / `react/jsx-runtime`）。本轮只给阅读弹层补了焦点 / `Escape` / `aria-labelledby`
  （新增 `kit/focus.ts`），没改它们的 className。
- 设计 lint（`node tools/design/cli.mjs lint --project modules/context-domains`）**0 条**；入口块原先的
  8 条 `no-custom-component` 现在由阶段 5 的入口级豁免（`tools/design/lib/entry-contributions.mjs`
  的 `isEntryContributionFile`）覆盖，**没有**用 `lint-allow.json`。
- 验证：模块测试 167/167、`pnpm -s nx run mod-context-domains:verify` 通过、入口冻结测试 14/14、
  `contract-guard:verify` 通过；3080 实测 3 套设计 × 明暗 = 6 组、**72 张截图、1320 条检查全过**（0 失败）。

## 1. 改了什么（文件清单）

| 文件 | 改动 |
| --- | --- |
| `src/client/styles.ts` | 整份重写：只留 `.cdx-*` 布局/业务类（页面骨架、行、弹层、markdown、长文、`.cdx-check-row` / `.cdx-pick-label` 布局钩子、`.cdx-provider` / `.cdx-flag` 布局钩子）；颜色只引角色变量；删掉重复皮肤与 `--dsw-alias-*`；保留 `prefers-reduced-motion: reduce` 块（`.cdx-md{scroll-behavior:auto}`） |
| `src/client/skills-controls.tsx` | 本地 `IconButton` / `Chip` 换成共享组件：计数器 ± → `IconButton`；级别筛选 → `Chip`（`aria-pressed`、`ds-chip--sm`、选中 `is-selected`）；文案与 `aria-label`（`上调压缩阈值` / `下调压缩阈值`）不变，计数仍写 `.cdx-chip-n` |
| `src/client/skills-sections.tsx` | 阅读按钮 → `Button variant="ghost" size="sm"`（`title` 保留）；「指定插件…」→ `Select size="sm" className="cdx-fit-select"`；插件 / 预设级开关 → `Switch size="sm"`；来源与状态小标签（`cdx-provider` / `cdx-flag`，共 17 处）→ `Badge`（`className` 只挂布局钩子，`data-on="false"` 由本地 `.cdx-flag[data-on="false"]` 变淡 / 划掉） |
| `src/client/SkillsPage.tsx` | 错误 / 空态 / 加载 → `EmptyState` + `Skeleton variant="block"`（5 行 `.cdx-skel-row`）；旧开关 `conflicts` → `StatusAlert tone="warn" role="status"`（每 note 一个 `<p>`）；错误 → `StatusAlert tone="danger" role="alert"` + 重试；提示 → `StatusAlert tone="info" role="status"` + 知道了；文案与 `data-*` / `aria-*` 保留 |
| `src/client/PresetEditor.tsx` | 重写到 `Card` / `Field` / `Input` / `Checkbox` / `Badge` / `Button`；`PickRow` → `Checkbox className="cdx-check-row"` + `label=<span class="cdx-pick-label">`；新增 props `errorId?` / `nameInvalid?` 把校验态接到 `Input`（`aria-invalid`）与 `aria-describedby` |
| `src/client/SkillPresetManagerPage.tsx` | 新建 / 编辑 / 删除 → `Button`（`primary` / `sm` / `danger`）；错误条与提示条 → `StatusAlert`（错误容器带 `id=cdx-preset-error`）；空态 / 读取中 → `EmptyState`；预设行仍手写 `div.ds-list > div.ds-list__item.cdx-preset-item` 容器 + `Badge` + `Button`；导出 `PRESET_ERROR_ID` / `PRESET_NAME_EMPTY` |
| `src/client/kit/SkillReaderModal.tsx` | 只补无障碍与焦点：`useId` 给标题 `h3` 加 id、弹层用 `aria-labelledby`（不再只有 `aria-label`）、`tabIndex={-1}`、打开移焦点 / `Tab` 循环 / `Escape` 关闭 / 关闭还焦点；className 未改 |
| `src/client/kit/focus.ts`（新） | 入口块本地焦点工具：`FOCUSABLE_SELECTOR`、`focusablesIn`、`focusInitial`、`trapTabKey` |
| `src/client/Switch.tsx`（删） | 本地开关组件删除（入口块里仍有一个原生 `.ds-switch` 按钮，见 §4） |
| `test/_client-harness.mjs` | 假 DOM 升级（`getAttribute/hasAttribute/focus/contains/querySelector(All)/matches/scrollIntoView/className/disabled/tabIndex`、`attachRef`）；mini-react 增 `useId` / `forwardRef` / `cloneElement` / `isValidElement`；`createDocument` 增 `activeElement` / 事件派发；require 表增 `react-dom` 与 `@deepseek-ai/dsh-client-ui-primitives` 桩（共享块顶层 require 它） |
| `test/context-domains.pages.test.mjs` | 断言改到共享组件 DOM（`.ds-alert--*`、`.ds-skeleton`、`.ds-empty`、chip `aria-pressed`、`Field` 的 `aria-describedby` 等）；**新增 3 条**：阅读弹层焦点语义、预设提交中（`保存中…` + 禁用 + `aria-busy`）、迁移收口（两页控件均来自共享组件、旧皮肤类不再出现） |
| `test/context-domains.entry.test.mjs` | 入口 CSS 断言改为：只引 `var(--*)` 角色变量、不引 `--dsw-alias-*`、无 hex、有 `prefers-reduced-motion` 块与 `.cdx-md{scroll-behavior:auto}` |
| `test/context-domains.client.test.mjs` | 块级断言改成共享块模型：`client.src.js` 存在、两页块 require 恰为 `['./client.src.js','react','react/jsx-runtime']`、入口块只 require `['react','react/jsx-runtime']`、页面块不直接 require `react-dom`、无孤儿块 |
| `README.md` / `AGENTS.md` | 补浏览器侧结构、共享组件约束与入口限制，改掉旧的「`.ds-*` 内联 + `--dsw-alias-*`」描述 |

## 2. 组件映射（旧内联类 → 共享组件）

| 旧写法（本地重造） | 现在 |
| --- | --- |
| `.ds-btn` / `--primary` / `--ghost` / `--danger` / `--sm` | `Button`（`variant` / `size` / `loading`）+ `.cdx-*` 只做容器 |
| `.ds-icon-btn` | `IconButton`（`aria-label`、`disabled`、`onClick` 透传） |
| `.ds-chip` + `is-selected` | `Chip`（`aria-pressed`、`size="sm"`） |
| `.ds-select` | `Select`（`size="sm"`、`options`、`placeholder`、`className="cdx-fit-select"` 只限宽） |
| `.ds-switch`（本地 `Switch.tsx`） | `Switch`（`role="switch"`、`aria-checked`、`size="sm"`、`title`）；页面里传 `onChange(!checked)` |
| `.ds-input` | `Input`（`size="sm"`、`invalid`、`aria-*` 透传） |
| `.ds-field` / `__label` / `__hint` | `Field`（`label` / `hint` / `error`；label 里带「已选 N 条 · 标准会话可见 M 条」） |
| `.ds-checkbox` 手写 | `Checkbox`（`className="cdx-check-row"`、`label` 组合 `Badge`） |
| `.ds-card` | `Card`（编辑器面板，`className="cdx-panel"`） |
| `.ds-badge` | `Badge`（中性 / `tone="warn"`） |
| `.ds-alert` / `--warn` / `--danger` / `--info` | `StatusAlert`（`tone` + `role` + `title` + `action` + `children`） |
| `.ds-empty` 手写 | `EmptyState`（`title` / `description` / `action`） |
| `.ds-skeleton` 手写 | `Skeleton variant="block"` |
| `--dsw-alias-*` 别名 | 角色变量 `--bg/--bg-elev/--bg-hover/--bg-active/--border/--border-strong/--text/--text-2/--text-3/--accent/--danger/--warn/--ok/--shadow`（kit 自带） |

## 3. 保留面（为什么这些还是 `.cdx-*` / 原生）

1. **入口级常驻贡献（4 文件）**：`install.ts`、`SkillDock.tsx`、`SkillPresetHeroOption.tsx`、
   `kit/SkillReaderModal.tsx`（以及只被它们用到的 `kit/focus.ts`、`kit/markdown.ts`）。
   冻结的 `packages/dsh-harness/test/entry.test.mjs` 要求浏览器入口 `dist/client.js` 只从宿主模块表取
   `react` / `react/jsx-runtime`，所以这些文件**不能用 `@dsh-harness/ui-react`**（它会把 `client.src.js`
   和 `react-dom` 拉进入口）。它们保持原生元素 + `.ds-btn` / `.ds-icon-btn` / `.ds-input` / `.ds-select` /
   `.ds-switch` / `.ds-*` kit 类，`kit.css` 已经把外观给齐；`no-custom-component` 由阶段 5 的入口豁免
   （`tools/design/lib/entry-contributions.mjs`）覆盖。
2. **阅读弹层布局**：`.cdx-scrim` / `.cdx-modal` / `.cdx-modal-read` / `.cdx-read-grid` / `.cdx-toc*` /
   `.cdx-md*` 是入口块自己的弹层与 markdown 版式（不 portal，见 `SkillReaderModal.tsx` 顶部说明）。
3. **业务容器**：`.cdx-page` / `.cdx-head*` / `.cdx-list` / `.cdx-row` / `.cdx-name` / `.cdx-flags` /
   `.cdx-section*` / `.cdx-preset-*` / `.cdx-counter` / `.cdx-chips` / `.cdx-check-row` / `.cdx-pick-label`。
   共享组件不提供「一行一条 skill」这种业务排版，这些只做 flex / 间距 / 截断，不含颜色与控件皮肤。
4. **只留布局的覆盖类**：`.cdx-provider` / `.cdx-flag`（挂到 `Badge` 上：限宽截断 / `data-on="false"`
   变淡划掉）、`.cdx-fit-select`（挂到 `Select` 上：`width:auto; min-width:120px; max-width:220px`）、
   `.cdx-check-row` / `.cdx-pick-label`（挂到 `Checkbox` 上：撑满 + 标签 flex）。
   lint 的 `no-shared-override` 只看选择器**末段**的 `.ds-*`，这些末段都是 `.cdx-*`，且只写尺寸/布局。
5. **手写列表容器**：预设列表 `div.ds-list.cdx-preset-list > div.ds-list__item.cdx-preset-item`，
   内部是 `Badge` + `Button`；`.ds-list .cdx-preset-item` 这条选择器就是「共享容器里的业务行」。

## 4. 行为 / DOM 变化（有意为之，测试与证据都覆盖了）

| 变化 | 影响 |
| --- | --- |
| 级别 chip 选中态 `aria-selected` → `aria-pressed` | 共享 `Chip` 是可点击 chip（button + `aria-pressed`），语义更对；页内没有 `role="tab"` 语义了 |
| 弹层无障碍：`aria-label="阅读 <name>"` → `aria-labelledby=<h3 id>` + `aria-modal="true"` | 屏幕阅读器读标题而不是整段 label；标题 `h3` 仍在 |
| 弹层焦点：打开移入、`Tab`/`Shift+Tab` 循环、`Escape` 关闭、关闭还焦点 | 旧实现不设焦点、`Escape` 也是靠宿主；现在入口块自带（本地 `kit/focus.ts`，与宿主 `useModalLayer` 语义对齐） |
| 错误条 / 提示条包进 `StatusAlert` | `.ds-alert__title`（`旧开关提示` / `Legacy switch notice`）与 `.ds-alert__action`（`知道了`）是新增结构；错误条外层多一个 `<div id="cdx-preset-error">`（`StatusAlert` 不透传 `id`），`Input` 的 `aria-describedby` 指向它 |
| 预设编辑器校验态 | 空名保存：`Input` 带 `aria-invalid="true"` + `aria-describedby="cdx-preset-error"`，点「知道了」或改好名后清掉；提交中：`Button` 文案 `保存中…`、`disabled`、`aria-busy`，「取消」也禁用 |
| 空态结构：`EmptyState` 固定 `role="status"` | 无匹配 / 读取失败 / 无预设共用这一个组件，标题与说明文案不变，「清除筛选」 / 「重试」作为 `action` 传入 |
| 加载骨架：5 行 `<Skeleton variant="block" className="cdx-skel-row">` | `.ds-skeleton--block` 默认 64px 被 `.cdx-skel-row{height:var(--ctl-md)}` 压回 28px（布局钩子） |
| 小标签 `.cdx-flag` → `Badge` | 高 24px 左右（kit badge），`data-on="false"` 变淡 + 划掉仍在；`.cdx-provider` 同为 `Badge`，不再自己画边框 |
| 页面块拆分未变 | `SkillsPage` / `SkillPresetManagerPage` 各自只 require `./client.src.js` + react；入口块（`client.js`）不拉共享块 |

## 5. 构建与共享块

```
TMPDIR=~/.cache/tmp node tools/harness-manifest/build.mjs
```

| 产物 | 大小 | 顶层 require |
| --- | --- | --- |
| `dist/client.js`（入口，含 3 个入口级贡献 + 两页注册） | 478,702 B | `react`、`react/jsx-runtime` |
| `dist/client.src.js`（`@dsh-harness/ui-react` 共享块） | 54,593 B | `@deepseek-ai/dsh-client-ui-primitives`、`react`、`react-dom`、`react/jsx-runtime` |
| `dist/client.SkillsPage.js` | 36,944 B | `./client.src.js`、`react`、`react/jsx-runtime` |
| `dist/client.SkillPresetManagerPage.js` | 17,952 B | `./client.src.js`、`react`、`react/jsx-runtime` |

（`client.src.js` 是模块无关的公共块，其它模块也 require 它，大小随 ui-react / ui-primitives 变化。）

## 6. 测试、lint 与门禁（2026-12-26 复跑）

| 命令 | 结果 |
| --- | --- |
| `node --test modules/context-domains/test` | **167 / 167**（其中 `context-domains.pages.test.mjs` 23 条、`context-domains.entry.test.mjs` 7 条、`context-domains.client.test.mjs` 15 条） |
| `pnpm -s nx run mod-context-domains:verify` | 通过（typecheck + test） |
| `node --test packages/dsh-harness/test/entry.test.mjs` | 14 / 14（入口只许 `react` / `react/jsx-runtime` 的红线没破） |
| `pnpm -s nx run contract-guard:verify` | 通过（冻结标识未改：行 id、路由前缀、数据目录、页面 key、`/api/...` 路径） |
| `node tools/design/cli.mjs lint --project modules/context-domains --fail` | **0 条**，退出 0（重写前该模块 25 条，LEDGER 18:0x 快照；其中入口块那几条 `no-custom-component` 现由阶段 5 的入口豁免覆盖，其余随 `styles.ts` 重写清掉） |
| `node tools/design/cli.mjs lint --all --fail` | 全仓 **0 条**，退出 0（18:5x 快照；各模块阶段 4 迁移已收口） |

新增 / 强化的测试：

- `pages.test.mjs` 新增 ① **阅读弹层焦点**：打开焦点移入、`Tab` / `Shift+Tab` 回绕（`defaultPrevented`）、
  遮罩点击规则、`Escape` 关闭、焦点还回「阅读」按钮、document 监听 1 → 0；
  ② **预设提交中**：`保存中…` + 禁用 + `aria-busy`、取消禁用、失败时编辑器保留 + 错误条 +
  「知道了」后可再改名字；③ **迁移收口**：两页的按钮 / 输入 / 下拉 / 勾选都来自共享组件，
  `cdx-error` / `cdx-empty` / `cdx-warn` / `cdx-warn-title` / `cdx-skel` / `cdx-check-row` 不再单独当皮肤用。
- `entry.test.mjs` 增 `prefers-reduced-motion` 块与 `.cdx-md{scroll-behavior:auto}` 断言；
  CSS 颜色断言从 `--dsw-alias-*` 改成角色变量 + 禁 hex。
- `client.test.mjs` 从「产物没有公共块」改成「有共享块 `client.src.js`、两页只 require 它 + react、
  入口不 require 它、无孤儿块」。

## 7. 3080 证据（`evidence/migrate-context-domains/`）

- `capture.mjs`：Playwright + cookie jar（`~/.local/state/dsh-dev/cookies.txt`，不打印 cookie），
  `page.route` mock `/context-domains/api/**`（不读不写容器真实数据）；
  `screens/<design>-<mode>/<name>.png` + `result.json`。
- 覆盖 3 套设计 `stone` / `mist` / `paper` × 明 / 暗（深色用 `body[data-ds-dark-theme]`，与 host 暗色同一条选择器）
  = 6 组：**72 张截图、1320 条检查、0 失败、0 脚本错误**。
- 每组的 12 个状态：
  - **技能页**：就绪列表（共享 Switch / Chip / Select / IconButton / StatusAlert warn）、搜索空态
    （EmptyState + 清除筛选）、阅读弹层（原生 + `.ds-*` 入口块：`aria-modal` / `aria-labelledby` /
    焦点进入 / `Escape` 关闭 / 焦点还回）、预设级软隐藏（`role=status` 提示条）、级别 chip 过滤、
    目录读取失败（mock 500 → EmptyState + 重试）、重试恢复；
  - **技能预设页**：列表（Badge + Button）、编辑卡片（Card / Field / Input / Checkbox）、
    空名校验（danger 条 + `aria-invalid` + `aria-describedby=cdx-preset-error`）、提交中（`保存中…`
    + 禁用 + `aria-busy`）、保存成功（`role=status` 提示条）。
- 每条检查记：`[data-harness-page]` 标记、根 `.dsh-ds`、`html[data-ds-design]`、`body` 暗色标记、
  根角色变量（`--bg/--text/--text-2/--accent/--danger/--border`）与 `expectedDesign` 比对、
  `.ds-btn--sm` 高 / 圆角 / 字号与 `expectedComponent(button, sm)` 比对、主按钮底色 / 字色与
  `accent` / `on-accent` 比对、共享组件计数、按需块（`client.SkillsPage.js` /
  `client.SkillPresetManagerPage.js`）与共享块 `client.src.js` 的 HTTP 加载记录、控制台错误
  （目录失败那一步自己 mock 的 500 会有一条 `Failed to load resource`，单独计数，其它控制台错误必须 0）。

复跑：

```bash
node docs/plan/design-system/evidence/migrate-context-domains/capture.mjs
node docs/plan/design-system/evidence/migrate-context-domains/capture.mjs --designs stone,mist --modes light
```

## 8. 共享组件缺口 / 交回 uikit 与 theme（没有在本模块重造）

1. **`StatusAlert` 不透传 `id` / `data-*`**：错误条需要被 `aria-describedby` 指到，现在只能在外层包
   `<div id="cdx-preset-error">`。若 `StatusAlert` 透传 `id`，这层包装可以省掉。
2. **`Chip` 只有 `aria-pressed`**：原实现是 `aria-selected`（`role` 也不是 tab）；本模块按共享组件走，
   若上游要支持 tab 语义，得由 `Chip` 提供 `role` / `aria-selected` 变体。
3. **入口块无法复用 `useModalLayer`**：`SkillReaderModal` 的焦点圈定 / `Escape` / 还焦点是本地的
   `kit/focus.ts`（约 40 行，与宿主 `useModalLayer` 语义对齐）。根因是入口冻结规则不允许入口 require
   共享块；如果宿主把 `useModalLayer` 暴露在 `react` 之外的可 require 模块里，这 40 行可以删。
4. **`EmptyState` 固定 `role="status"`**：读取失败那种「错误空态」也希望是 `role="alert"`，
   目前只能靠外层 / 文案区分（本模块保留 `ErrorState` 的 `title` 说明，靠 `StatusAlert` 另行报错）。
5. **`Skeleton variant="block"` 默认 64px**：行骨架需要 28px，只能挂 `.cdx-skel-row{height:…}` 覆盖尺寸
   （布局钩子，不是颜色皮肤）。
6. **`Badge` 没有 small 尺寸**：列表行里的来源 / 状态小标签用 `Badge` 后比旧 `.cdx-flag` 高一些（约 23px：12px × 1.4 + 上下 2px 内边距 + 1px 边框），
   行仍然对齐；如果 kit 给 `size="sm"`，观感可以更贴近旧版。

## 9. 遗留 / 待办（不属于本模块改动范围）

- **已收口（2026-12-26 20:4x，guard）**：`packages/dsh-harness/tests/pages/matrix-targets.mjs` 的
  `PENDING_MIGRATION` 已清空（`= []`），`context-domains` 两页的组件级代表元素已是 K13 **硬断言**；
  K13 全量 35 passed / 72 组合全过（[`evidence/constraints/k13/summary.md`](evidence/constraints/k13/summary.md)）。
  本模块未改 `tests/pages/**`。
- `docs/plan/design-system/CONSTRAINTS.md`（§0/§2.1/§3）已于 20:5x 由 guard 重写：`context-domains` lint
  25 → **0**、`no-shared-override` 3 → 0、K13 硬断言已落地；`LEDGER.md` 状态由 lead 汇总更新。
- 其它模块（`archify` / `memory` / `shell`）的迁移与共享块大小变化不在本文范围。
- 入口级贡献（`SkillDock` 弹层、`SkillPresetHeroOption` 下拉）只在真实会话视图里出现；3080 无会话时
  它们不渲染，本模块用入口测试（DOM 结构、`Escape`、hero 下拉文案与 POST）覆盖，本轮未改它们的 className，
  故未为它们单拍截图。
