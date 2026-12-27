# DSG4 · 阶段 2 试点：插件更新页 + 凭证库页迁到 `@dsh-harness/ui-react`

- 代理：`pilot`（2026-12-26）；范围：`modules/distribution/src/client/**`、`modules/credentials/src/client/**`
  及其 `test/**`、两份 `README.md` / `AGENTS.md`，外加本文件与 `evidence/pilot/**`。
- 状态：**两页迁移完成、重复皮肤删除、测试全绿、3080 证据落盘**；遗留与缺口见 §7、§8。

## 0. 结论（TL;DR）

- 插件更新页、凭证库页的按钮 / 徽标 / 卡片 / 输入 / 表格 / 标签页 / 弹窗 / 提示条 / 空态 / 加载态全部换成
  `@dsh-harness/ui-react`；页面样式只留布局与少量私有辅助类。凭证库 `styles.ts` **12 027 → 3 786 字节（−68.5%）**，
  删除自造弹窗 `Modal.tsx`（106 行）；插件更新页 `styles.ts` 4 420 → 3 452 字节（−21.9%）。
- 行为、对外标识（页面 key、`[data-harness-page]`、`.dsh-ds`、`data-plugin*`、8 条路由）、文案键、脱敏与
  内存擦除语义未改；`src/shared/messages.ts` 一个字未动。
- 产物：两页共用 `@dsh-harness/ui-react` 后构建器拆出共享块 `dist/client.src.js`（34 320 B）；
  **3080 实测宿主按 `registration.deps` 加载成功**（`200`，console 应用错误 0）。
- 3080 证据：**84 张截图 / 1 470 项检查 / 0 失败 / 0 异常**（三套设计 × 浅深色 × 14 个状态），见 §6。

## 1. 改了什么（文件清单）

| 文件 | 改动 |
| --- | --- |
| `modules/distribution/src/client/styles.ts` | 重写为「布局 + 角色变量」；删自造按钮/徽标/卡片/提示/空态/加载皮肤（§3） |
| `modules/distribution/src/client/UpdaterItem.tsx` | 包行改用 `Card` / `Badge` / `Button`；保留 `data-plugin` / `data-status` / `data-plugin-action` 与布局类 |
| `modules/distribution/src/client/PluginUpdaterPage.tsx` | 页头/工具栏/错误改用 `Button` / `EmptyState` / `Loading` / `StatusAlert`；检查失败保留重试按钮 |
| `modules/distribution/test/client-selfcheck.test.mjs` | 假宿主补 `react-dom`（portal 直通）与 `@deepseek-ai/dsh-client-ui-primitives`；加载共享块；查询适配 `Card`/`Badge`/`StatusAlert` 结构；重写「状态读取失败 → 重试恢复」为共享 Alert 断言 |
| `modules/distribution/{README,AGENTS}.md` | 样式/共享组件/共享块 `client.src.js` 与 `deps` 的现行说明（删掉「共享块被 harness 测试禁止」等过时描述） |
| `modules/credentials/src/client/styles.ts` | 全量重写为布局 + 角色变量（§3）；不再引用 `--dsw-alias-*` |
| `modules/credentials/src/client/view.ts` | 删 `stateClass` / `badgeClass`；新增 `StateTone` 与 `badgeTone()`（状态 → `Badge` tone 的纯函数） |
| `modules/credentials/src/client/CredentialsPage.tsx` | `Badge` / `Button` / `StatusAlert` / `Tabs`（pill）；横幅、通知、对话框分流保持原语义 |
| `modules/credentials/src/client/CredentialsPanel.tsx` | 工具条 `Input`/`Button`；空态 `EmptyState`；加载 `Loading`；错误 `StatusAlert`；列表 `Table`（列定义）；行内按钮 `Button` |
| `modules/credentials/src/client/RecordsPanel.tsx` | 同上（私有状态列表）；空态/加载/错误/表格/按钮 |
| `modules/credentials/src/client/CredentialDialogs.tsx` | 新增/编辑/查看/删除确认 → `Dialog` / `ConfirmDialog` / `Field` / `Input` / `Textarea` / `StatusAlert` / `Button`；字段错误走 `Field` 的 `aria-invalid`/`aria-describedby` |
| `modules/credentials/src/client/RecordDialog.tsx` | 记录详情 → `Dialog` + `Loading` + `StatusAlert` + `Button` |
| `modules/credentials/src/client/SettingsDialog.tsx` | 连接设置 → `Dialog` / `SettingsGroup` / `SettingsRow` / `Switch` / `Badge` / `StatusAlert` / `Button`；后端提示移出 `SettingsRow` 的 hint（避免旧断言文本混入行内） |
| `modules/credentials/src/client/Modal.tsx` | **删除**（自造遮罩/面板/焦点循环/挂载钩子，由 `Dialog` 接管；grep 确认无引用） |
| `modules/credentials/test/credentials.client-selfcheck.test.mjs` | 假宿主补 `useId`/`forwardRef`/`cloneElement`/`isValidElement`、`document.body`/`activeElement`/键盘监听、`useModalLayer` 真实契约、`react-dom` portal 直通、`react/jsx-runtime`、共享块 `client.src.js`；渲染后清理未访问实例副作用；**新增 4 条行为测试**（§5） |
| `modules/credentials/{README,AGENTS}.md` | 页面文件清单删 `Modal`、列共享组件、样式规则、共享块与 3080 实测引用、测试覆盖清单 |

未改：`useVault.ts` / `useVaultDialog.ts` / `api.ts` / `translate.ts` / `messages.ts` / `module.json` / 宿主行
（`modules/*/src/host/**`）、`libs/**`、`modules/shell/**`、`tools/**`、`packages/**`、`design/lint-baseline.json`。

## 2. 共享组件用法

| 页面/控件 | 迁移前（自造） | 迁移后（`@dsh-harness/ui-react`） |
| --- | --- | --- |
| 插件更新：检查更新 / 重试 / 更新 | `.dsh-pu-btn`、自写禁用/加载文本 | `Button`（`loading` 时 disabled + `aria-busy`） |
| 插件更新：状态徽标 | `.dsh-pu-status .dsh-pu-status-{update,current,local,ahead,missing,...}` | `Badge tone={statusTone}` |
| 插件更新：包行/卡片 | `.dsh-pu-item` + `.dsh-pu-card-head/main/actions` 布局 | `Card`（页内类只留间距与栅格） |
| 插件更新：空 / 加载 / 错误 | `.dsh-pu-empty` / `.dsh-pu-loading` / `.dsh-pu-notice-error` | `EmptyState` / `Loading` / `StatusAlert tone="danger"` + `action` 重试 `Button` |
| 凭证库：状态徽标 | `.dsh-cv-state .dsh-cv-state-*` + `stateClass()` | `Badge tone={badgeTone(stateName)}` |
| 凭证库：横幅/通知 | `.dsh-cv-banner(-warn/-error/-info)`、`.dsh-cv-notice(-ok/-error)` | `StatusAlert tone={danger,warn,info,ok}`（action=重试 / 关闭 `×`） |
| 凭证库：标签页 | `.dsh-cv-tabs` / `.dsh-cv-tab` + 手写 `onKeyDown`/ref | `Tabs variant="pill"`（`role=tablist/tab/tabpanel`、`aria-controls`、方向键、`aria-label`） |
| 凭证库：搜索/输入/多行 | `.dsh-cv-input` / `.dsh-cv-textarea` / `.dsh-cv-search` | `Input` / `Textarea` / `Field`（`aria-invalid` + `aria-describedby` + `role=alert` 错误） |
| 凭证库：只读开关 | `.dsh-cv-switch/.dsh-cv-track/.dsh-cv-knob` | `Switch`（`role=switch`、`aria-checked`、`aria-label`） |
| 凭证库：表格/行内操作 | `.dsh-cv-table` / `.dsh-cv-thead` / `.dsh-cv-trow` / `.dsh-cv-actions-cell` | `Table`（`TableColumn` 列定义；行内 `Button size="sm"`） |
| 凭证库：弹窗（设置/新增/编辑/查看/删除） | `Modal.tsx` + `.dsh-cv-overlay/.dsh-cv-dialog*` | `Dialog`（`aria-modal`、`aria-labelledby`、焦点进入/恢复、Tab 循环、Esc、遮罩、`busy` 禁用）、`ConfirmDialog`（危险确认） |
| 凭证库：设置行/后端徽标 | `.dsh-cv-row` + `.dsh-cv-label` + `.dsh-cv-hint` | `SettingsGroup` / `SettingsRow` / `Badge` |
| 凭证库：空 / 加载 / 错误 | `.dsh-cv-empty*` / `.dsh-cv-loading` / `.dsh-cv-error` | `EmptyState` / `Loading` / `StatusAlert` |

行为仍由原来的 `useVault` / `useVaultDialog` / `api.ts` 驱动；组件只换外观与交互契约（焦点、Esc、错误关联、busy）。
`useVault.ts` 的 `onTabKeyDown` / `setTabRef` 在 `Tabs` 接管键盘与 ref 后成了死代码（未删，见 §8）。

## 3. 删掉的重复样式

- **凭证库 `styles.ts`（119 行 / 12 027 B → 56 行 / 3 786 B，−68.5%）**：删除
  `.dsh-cv-actions`、`.dsh-cv-link` / `-danger`、`.dsh-cv-field*`、`.dsh-cv-input`、`.dsh-cv-textarea`、
  `.dsh-cv-switch/.dsh-cv-track/.dsh-cv-knob`、`.dsh-cv-banner*`、`.dsh-cv-notice*`、`.dsh-cv-tabs/.dsh-cv-tab*`、
  `.dsh-cv-table*/.dsh-cv-thead/.dsh-cv-trow/.dsh-cv-actions-cell`、`.dsh-cv-dialog*/.dsh-cv-overlay/.dsh-cv-mask`、
  `.dsh-cv-state*`、`.dsh-cv-empty*`、`.dsh-cv-error`、`.dsh-cv-button` 等既有皮肤；所有 `--dsw-alias-*` 引用清零。
  保留：页面骨架与列表布局（`.dsh-cv-page/.dsh-cv-inner/.dsh-cv-head*/.dsh-cv-toolbar/.dsh-cv-search/.dsh-cv-panel/
  .dsh-cv-row/.dsh-cv-stack/.dsh-cv-inline/.dsh-cv-cell-stack/.dsh-cv-key/.dsh-cv-mono/.dsh-cv-muted/.dsh-cv-hint/
  .dsh-cv-secret*`）、`@media (max-width:720px)` 响应式，以及 4 个私有辅助类
  `.dsh-cv-block`（ConfirmDialog 内分段说明，`<span>` 块化）、`.dsh-cv-row-actions`、`.dsh-cv-tab-label`、
  `.dsh-cv-count`。
- **凭证库 `Modal.tsx` 删除（106 行）**：遮罩/面板/标题/焦点循环/挂载副作用全部交给 `Dialog` / `ConfirmDialog`。
- **插件更新 `styles.ts`（65 行 / 4 420 B → 55 行 / 3 452 B，−21.9%）**：删除
  `.dsh-pu-status*`（8 个状态变体）、`.dsh-pu-empty*`、`.dsh-pu-loading`、`.dsh-pu-notice*`、
  `.dsh-pu-btn` 相关规则、`.dsh-pu-actions` 之外的按钮皮肤、`.dsh-pu-version-target`；保留页头、列表、卡片栅格、
  元信息、响应式与 `.dsh-pu-row`。
- 两份 `styles.ts` 均只使用角色变量（`--bg/--text/--text-2/--accent/--danger/--border/--sp-*/--fs-*/--r-*/--ctl-*`），
  不含字面色值（测试断言 + 3080 计算样式比对）。

## 4. 构建与共享块 `client.src.js`

两页都 import `@dsh-harness/ui-react`，tsdown 把共享实现拆成 `packages/dsh-harness/dist/client.src.js`：

| 产物 | `require` 的模块 |
| --- | --- |
| `client.CredentialsPage.js`、`client.PluginUpdaterPage.js` | `react`、`./client.src.js`、`react/jsx-runtime`（无 `@deepseek-ai/dsh-client-ui-primitives`，无内联 React） |
| `client.src.js`（34 320 B） | `react`、`react/jsx-runtime`、`react-dom`（`createPortal`）、`@deepseek-ai/dsh-client-ui-primitives`（`useModalLayer`） |
| 共享块登记 | `registration.deps = ['./client.src.js']`（由构建器写入） |

- **无第二份 React**：共享块只 `require` 宿主表模块；`node --test packages/dsh-harness/test/entry.test.mjs` 14/14 通过、
  `tools/harness-manifest` 产物检查通过（含 `reactImplMarkers`）。
- **3080 实测**：每个会话都观察到 `GET /plugins/dsh-harness/client.PluginUpdaterPage.js`、
  `client.CredentialsPage.js`、`client.src.js` 均 `200`（`?rev=431f3c845f84`），即宿主 loader 按 `deps` 加载共享块；
  另见 `evidence/constraints/k13/first-screen.json`（16:40 记录）：`client.src.js` 已计入 `sharedClientChunks`，
  `activePageKey=plugin-updater` 时 `ownChunk=client.PluginUpdaterPage.js`、`missingOwnChunk=false`、
  `loadedOtherPageChunks=[]`。
- 两个模块的 selfcheck 假宿主相应补丁：`hostRequire` 提供 `react-dom`（`createPortal` 直通）、
  `@deepseek-ai/dsh-client-ui-primitives`（`useModalLayer` 按真实契约实现：打开时记住 `document.activeElement`、
  挂 `keydown` 监听（Escape → preventDefault/stopPropagation/close）、卸载时解绑并 `previous.focus()`）；
  `loadShared()` 加载 `client.src.js`（缺文件时报错并提示先构建）。

## 5. 测试命令与结果（2026-12-26 复跑）

| 命令 | 结果 |
| --- | --- |
| `node --test modules/credentials/test` | **175 pass / 0 fail**（其中 `credentials.client-selfcheck.test.mjs` 19/19） |
| `node --test modules/distribution/test` | **59 pass / 0 fail**（其中 `client-selfcheck.test.mjs` 7/7） |
| `pnpm -s nx run mod-credentials:verify` | 成功（175 tests） |
| `pnpm -s nx run mod-distribution:verify --skip-nx-cache` | 成功 |
| `pnpm -s nx run mod-distribution:lint:design` | 成功（0 违规） |
| `pnpm -s nx run mod-credentials:lint:design` | 成功（0 违规） |
| `pnpm -s nx run contract-guard:verify --skip-nx-cache` | 成功 |
| `node --test packages/dsh-harness/test/entry.test.mjs` | 14/14 pass |
| `pnpm -s run lint:boundaries` | **失败 3 条**，全部在 `packages/dsh-harness/tests/pages/`（见下），**不是本任务文件** |

`lint:boundaries` 的 3 条 `@nx/enforce-module-boundaries`（`Projects cannot be imported by a relative or absolute path`）：
`packages/dsh-harness/tests/pages/matrix-targets.mjs:21`、`packages/dsh-harness/tests/pages/pages.spec.mjs:63,70`。
本任务未改 `packages/**`；请 lead / 该文件负责人处理。

新增/改写的测试（行为断言未放宽）：

- **distribution**（`client-selfcheck.test.mjs`，7 条总数不变）：
  - 重写「状态读取失败 → 共享 Alert + 重试按钮，点重试后恢复」（旧：只断言把错误交给 `setState`）；覆盖
    `StatusAlert` 危险态、`重试` 按钮、点击后重新 `GET /state` 并恢复列表。
  - 假宿主补共享块与 `react-dom`/`ui-primitives`；源码断言改为「只 require 宿主表模块与构建器共享块」；
    `registration.deps` 断言 `['./client.src.js']`。
- **credentials**（`credentials.client-selfcheck.test.mjs`，15 → 19 条）：
  1. `page: dialog focus returns to the opener on close (delete confirm)`——删除确认打开 → Esc 关闭 →
     `document.activeElement` 回到打开它的行内「删除」按钮；`keydown` 监听计数 1 → 0。
  2. `page: client validation errors mark the field (aria-invalid + aria-describedby) and render role=alert`——
     key 空 / value 空 / description 非法分别标记对应字段，错误 span `role=alert` 且 id 对应，`aria-describedby`
     指向它。
  3. `page: submit in flight disables save/cancel/close and ignores Escape`——create POST 挂起时对话框
     `aria-busy`、保存/取消/关闭全部 disabled、Esc 不关闭；完成后的提示与关闭保持原语义。
  4. `page: shared Dialog exposes role=dialog, aria-modal, aria-labelledby and a labelled title`——
     设置对话框 `role=dialog`、`aria-modal="true"`、`aria-labelledby` 指向 `h2` 且文本=标题。
  - 既有测试的选择器/假宿主更新：`tableRows()`（`tr` 且含 `td`，替代旧 `.dsh-cv-trow`）、
    `ds-settings-row` 行定位、Escape 改 `harness.pressEscape()`、tab 角色断言、`errorBanner` 改
    `role=alert + .ds-alert--danger`。行为断言（脱敏、明文只在内存、失败回退、并发、local 后端、read-only、
    copy、`Modal` 已删）全部保留。

## 6. 3080 证据

- 环境：`dsh-dev` 容器（3080），`~/Projects/dsh-docker/dev-url.sh --check` 报 `cookie valid`；`dist` 为
  16:25:12 构建（晚于所有源码 mtime），会话为真实驾驶舱（`/` → 驾驶舱 → 切页）。
- 脚本：`node docs/plan/design-system/evidence/pilot/capture.mjs`（可 `--designs stone --modes light` 缩范围）。
  输出 `evidence/pilot/result.json` + `evidence/pilot/screens/<design>-<mode>/*.png`。
- 结果：**84 张截图、1 470 项检查全过、0 failures**；应用 console 错误 0（故意 mock 的 503 只产生浏览器
  `Failed to load resource ... 503` 网络日志，脚本单列，不算页面错误）；6 个会话各观察到 3 个 chunk `200`
  （含 `client.src.js`）且 `[data-harness-page]` 存在。
- 设计矩阵：`stone / mist / paper × light / dark`，每个组合 14 个状态：
  `pu-01-ready`（有更新）、`pu-02-current`（无更新）、`pu-03-error`（检查失败）、`pu-04-recovered`（点重试恢复）、
  `cv-01-local-default`（真实 local 后端空态）、`cv-02-settings-local`（连接设置弹窗）、`cv-03-ready-table`
  （mock Vaultwarden 就绪 + 2 凭证）、`cv-04-revealed`（POST reveal 明文 + 另一行仍脱敏）、`cv-05-create-error`
  （新增校验错误）、`cv-06-delete-confirm`（删除确认）、`cv-07-records-tab`（私有状态标签页）、
  `cv-08-state-error`（state + 列表 503）、`cv-09-recovered`（状态重试 → 列表重试恢复）、`cv-10-create-busy`
  （提交中 disabled + Esc 被拦）。
- 每个状态除截图外还比对（`result.json.checks`）：
  - 根标记 + `.dsh-ds`、`html[data-ds-design]` = 当前设计、`body[data-ds-dark-theme]`（深色会话）；
  - 页面根角色变量 `--bg/--text/--text-2/--accent/--danger/--border` 的计算值 = `expectedDesign(design, mode).roles`；
  - `.ds-btn` 高度/圆角/字号 = `expectedComponent(design,'button','md')`（三套设计各不相同，正是设计切换生效的证据：
    stone 28px / 999px / 11px，mist 30px / 4px / 12px，paper 34px / 999px / 12.5px）；
    `.ds-btn--primary` 底色 = `--accent`、前景 = `--on-accent`（凭证库「新增凭证」、插件更新「更新到 0.2.0」）；
  - 行为/可访问性：tablist/tab/tabpanel 计数与面板 id、`aria-invalid`/`aria-describedby`/`role=alert`、
    焦点恢复（关闭 create 对话框后 `document.activeElement` = `aria-label="新增凭证"`）、busy 时
    `disabled`/`aria-busy` 且 Esc 不关、明文展示与其余行脱敏、状态徽标「已连接」且 `.dsh-cv-banner` 计数 0
    （K13 依赖的选择器）。
- 深色说明：会话通过 `document.body.setAttribute('data-ds-dark-theme','')` 模拟宿主暗色（与阶段 1 主题的
  `body[data-ds-dark-theme]` 选择器同一条；`libs/ui/test/data.test.ts` 已有该断言），未改 DSH 真实主题设置；
  浅色为真实默认。`result.json` 记录每个会话的 `bodyDark` 与 `htmlDesign`。
- 截图：`evidence/pilot/screens/{stone,mist,paper}-{light,dark}/<状态>.png`（如
  `screens/stone-light/cv-03-ready-table.png`、`screens/mist-dark/cv-10-create-busy.png`）。
- mock 数据只在浏览器 `page.route` 里（`/api/plugin-updater/state*`、`/api/credentials-vaultwarden/**`），不改宿主、
  不写磁盘；凭证列表/密钥均为 `demo` 占位值（`sk_live_demo_1234`、`API_TOKEN`/`DB_PASSWORD`）。

## 7. 共享组件缺口清单（交 uikit/theme，勿由本试点重造）

1. **`Tabs` 不暴露每个 tab 的 id**：面板只能 `aria-label` + `id` 与 `aria-controls` 配对，做不到
   `aria-labelledby` 指回 tab（tab id 由库内 `useId` 生成，页面拿不到）。建议 `Tabs` 暴露 `tabId(value)` /
   `tabPanelProps(value)`。
2. **`ConfirmDialog` 没有错误槽**：删除/危险操作失败时只能把错误（含「刷新列表」按钮）塞进 `description`；
   而 `description` 渲染在 `<p class="ds-dialog__text">` 里，只容得下 inline 元素（本页用 `<span class="dsh-cv-block">`）。
3. **`Table` 缺行/单元格级钩子**：无 `rowClassName`、无列对齐/宽度策略、无移动端卡片布局；「值」列需要
   「脱敏值 + 显示/复制」多行堆叠，只能在 cell render 里自写 `.dsh-cv-cell-stack` 与 `.dsh-cv-row-actions`。
4. **页头（`h1` + 说明 + 右侧操作）没有共享组件**：`.dsh-cv-head/.dsh-cv-title/.dsh-cv-intro` 仍自写，
   仅靠角色变量与 `--fs-*` 对齐；插件更新页头同理（`.dsh-pu-head/.dsh-pu-title`）。
5. **`StatusAlert` 无 dismiss 约定**：一次性提示的关闭用了 `×` 文本 `Button variant="ghost" aria-label="关闭"`，
   没有共享关闭样式；action 固定右侧，info/warn 的层级与旧 `.dsh-cv-banner` 略有差异。
6. **`Field` 要求单个 React 元素子节点**（`cloneElement` 注入 `id`/`aria-*`），组合控件（输入+「显示」按钮）
   无法整体作为被描述字段；`hint` 与 `error` 互斥（出错时 hint 隐藏），要同时提示只能另写 `<p>`。
7. **`Dialog` 的 `description` 是 `<p>`**：多段说明只能走 `children`；记录查看弹窗没有「摘要表」组件，
   用 `Dialog` + 文本行拼装。
8. **`Badge` 的 tone 集合与业务状态映射**：`stateName → tone`（`badgeTone`）和插件 `status → tone` 都留在页面里；
   若后续多页要状态徽标，建议在 ui-react 提供语义色映射表。

## 8. 遗留风险与待办

- **共享块依赖宿主 `deps` 支持**：`client.src.js` 由 `registration.deps` 驱动加载（3080 / K13 首屏均已验证）。
  若将来 DSH loader 改动不认 `deps` 或缺该文件，两个页面块会因 `require('./client.src.js')` 失败而白屏；
  `packages/dsh-harness/test/entry.test.mjs` 与构建产物检查已覆盖，但那是 `packages/**`（lead 范围）。
- **K13 选择器仍被页面结构牵制**：`.dsh-cv-page`、`.dsh-cv-head-actions .ds-badge`（含「已连接」）、连接就绪时
  `.dsh-cv-banner` 计数 0、`[data-harness-page=...]`、`.dsh-pu-cockpit [data-plugin-tab="plugin-updater"]` 均保留，
  3080 脚本已按这些断言；但 K13 整包页面测试（`packages/dsh-harness/tests/pages/pages.spec.mjs`）本试点未跑，
  且它当前有 3 条既有的 `lint:boundaries` 报错（非本任务引入）。
- `useVault.ts` 的 `onTabKeyDown` / `setTabRef` 已被 `Tabs` 取代，成了死代码（保留未删，避免动状态机）；
  后续可清理（约 15 行）。
- `style[data-dsh-credentials-vaultwarden]` / `style[data-dsh-plugin-updater]` 注入仍在（页面布局样式），
  卸载清理行为有测试；`data-dsh-*` 属性保留，未改成其他注入方式。
- `view.ts` 删除 `stateClass` / `badgeClass` 导出：仓库内 grep 无其它引用（仅本模块），但若有外部脚本按名引用会断。
- `--dsw-alias-*` 环节：两个页面的旧 `--dsw-alias-*` 引用已清零；宿主主题未加载时角色变量为空会失色，
  依赖阶段 1 的根入口与 `ui/theme` 常驻（3080 已验证）。
- 深色证据为 `body[data-ds-dark-theme]` 模拟；真实 DSH 深色设置切换未在 3080 上重拍（选择器与阶段 1 一致）。
- 3080 证据基于 mock 的 Vaultwarden 后端（真实 3080 当前是 `backend: local`、未配置）；真实 Vaultwarden 连接、
  写入冲突/并发路径只由模块单测覆盖（175 条）与既有 K13 路径覆盖，未在 3080 上实连。
