# DSG6 · 阶段 4 全量迁移（页面 + 非页面贡献改用共享组件与主题）

本任务书拆给 4 个互斥写范围的代理执行（同一份规则，各自只改自己的模块）：

| 代理 | 写范围 | 页面 / 贡献 |
| --- | --- | --- |
| `migrate-context` | `modules/context-domains/**` | 技能（`context-domains`，order 35）、技能预设（`context-domains-presets`，36）；会话头 `SkillDock`、新会话 hero `SkillPresetHeroOption`、阅读弹层 `SkillReaderModal` |
| `migrate-archify` | `modules/archify/**` | 架构建模（`archify-projects`，16）；面板、内嵌预览与导出模板 |
| `migrate-memory` | `modules/memory/**` | Horon 记忆（`dsh-horon`，20）、图谱（`horon-graph`，22）、配置（`horon-settings`，25）、维护（`horon-maintenance`，30）、审核（`horon-review`，31）、解剖（`horon-dissection`，32） |
| `migrate-shell` | `modules/shell/src/client/**`（`DesignSystemPage.tsx` 与 `theme/**` 除外）、`modules/shell/src/client/leftpanel/**`、`modules/shell/test/**`、`modules/shell/README.md` | 驾驶舱外壳、左侧面板、设置页等（`design-system` 页与主题由 DSG5/DSG1 负责） |

`migrate-shell` 要等 DSG5（设计页四视图）与 DSG1 收尾后再派，避免与 `modules/shell/src/client/**` 撞车。

## 必读

- `docs/plan/dsh-design-system.md`：用户能看到的结果、阶段 4「全量迁移」与验收、特别验收（Archify 内嵌预览、非 React DOM 贡献、旧产物兼容）。
- `docs/plan/design-system/LEDGER.md`、`THEME.md`、`UIKIT.md`、`UPSTREAM-MAP.md`、`INVENTORY.md`（或 `inventory.json`）。
- `libs/ui-react/README.md`、`libs/ui-react/CONTRACTS.md`：43 个 ready 组件的 props/用法/行为、`/behavior` 子路径（非 React 页面的模态/焦点/外部点击/roving/reduced-motion）、`/styles` 只给根入口用、根入口不导出 styles。
- 阶段 2 试点（`docs/plan/design-system/PILOT.md`，若已落盘）与 `modules/distribution/src/client/**`、`modules/credentials/src/client/**`：页面迁移的范例；`PILOT.md` 未落盘时直接看代码。
- 自己模块的 `AGENTS.md`、`README.md`、`module.json`、`src/client/**`、测试。

## 共同规则（每个代理都适用）

1. **组件**：按钮、图标按钮、输入、文本域、下拉、复选、单选、开关、分段/切换组、字段（标签/说明/错误）、徽标、chip、卡片、列表/行、分隔线、tooltip、toast、进度、骨架、popover、菜单、对话框/确认框、抽屉、tabs、可折叠、文本、头像、表格、kbd、状态提示、加载/空态、面包屑、分页、布局（Stack/Row/Grid/Split/ListDetail/Surface）一律用 `@dsh-harness/ui-react`（页面只 import 根入口）。缺能力/缺变体先报给 lead（不要自己改 `libs/ui-react`）。
2. **页面根**：保留 `[data-harness-page="<module>:<key>"]`、`.dsh-ds`、页面 key/标签/order，以及所有被测试/宿主/契约冻结的 `data-*`、`id`、`class` 钩子。非页面贡献（会话头 dock、hero 选项、设置项、左侧面板、弹窗）的**根元素也要带 `.dsh-ds`**（token 与 kit 只作用于 `.dsh-ds` 子树；portal 由 `Dialog/Drawer` 自己包 `.dsh-ds`，自写 portal 要照做）。
3. **删重复皮肤**：模块 `styles.ts` / CSS 里与共享组件、`.ds-*` kit 重复的按钮、输入、开关、徽标、卡片、提示、弹窗、列表、tabs 皮肤删除或改用共享类；只保留模块特有布局与绘图（工具条、两栏、滚动区、画布、时间线、图例、响应式）。业务 CSS 不得局部覆盖 `.ds-*` 外观，也不得在局部重定义角色/阶梯变量（`no-shared-override` 新规则，见下）。模块特有的合理绘图（如图谱 SVG 节点/连线、时间线、markdown 阅读器）保留，但颜色/字号/圆角/间距只用角色与阶梯变量，不写死色值/尺寸字面量（`no-raw-color`/`fs-on-scale`/`radius-on-scale`/`ctl-on-scale`/`no-inline-style-literal`/`no-fixed-width`）。
4. **主题继承**：页面在任意当前设计（stone/mist/paper）× 明/暗下都从 `.dsh-ds` 继承；不要在页面里再注入 `DESIGN_CSS`/`HOST_TOKENS`/`UI_REACT_CSS`，不要读/写 `dsh-design-system:design`。切换主题不得重挂载页面或弹窗、不得丢表单草稿/滚动位置/当前视图（组件 key 稳定、状态在页面内）。
5. **行为与对外标识**：所有现有行为、路由/API 调用、消息文案键、locale、localStorage/storage 键、skill 名、宿主行 id、插槽 id/order、页面 key 必须保留。允许改的测试只有：因 DOM 结构/类名/样式注入方式合法改变而失效的选择器与断言；**不得删除或放宽行为断言**（焦点/键盘/Esc/错误关联/脱敏/并发/失败语义）。新增：对话框焦点进入与恢复、Tab 循环、Esc 关闭、点遮罩规则、`aria-modal`/标题关联、错误关联（`aria-invalid`/`aria-describedby`）、提交中禁用/失败提示、reduced-motion 的测试（按页面实际有弹窗/表单的项覆盖）。
6. **样式注入**：原先靠模块自己注入整页样式拿 kit 的做法（`data-plugin-css` 等）按现状保留但只留模块特有 CSS；共享 `.ds-*`/ui-react 外观由入口常驻基础样式提供。若某段样式只为旧自造控件存在，删掉并同步测试。
7. **构建与验证**：
   - `TMPDIR=~/.cache/tmp node tools/harness-manifest/build.mjs`（或 `node tools/harness-manifest/build.mjs`）重建 `packages/dsh-harness/dist`。
   - `node --test modules/<id>/test`（全绿）；`pnpm -s nx run mod-<id>:verify`（含 `lint:design`/`typecheck`/`test`）。
   - `node tools/design/cli.mjs lint --project modules/<id> --fail` 与 `node tools/design/cli.mjs lint --all --fail`；**不得**改 `design/lint-baseline.json` 或 `design/lint-allow.json` 来放过新增；guard 的新规则（含 `no-shared-override`）会陆续上线，若你的模块因新规则报错，按规则改代码；确属业务特有且应豁免的，记录在交接里报 lead（由 guard 统一处理 allow）。
   - 若页面块 require 了新的宿主模块（如 `@deepseek-ai/dsh-client-ui-primitives`、`react-dom`），同步更新该模块 `test/*selfcheck*`/`*entry*.test.mjs` 的 fake require 白名单（只改假加载器，不改断言意图）。
   - 不要动 `packages/dsh-harness/test/**`、`libs/**`、`tools/**`、`design/**`、其它模块；不要 commit。
8. **3080 实测**：`http://127.0.0.1:3080`（cookie `~/.local/state/dsh-dev/cookies.txt`）；Playwright 用仓库 `node_modules`，`/usr/bin/google-chrome-stable --no-sandbox`；可只读复用 `tools/design/system/lib/browser.mjs`（`withSession/gotoHome/openCockpit/switchPage/waitForPage/probePage`）。驾驶舱入口用 `[data-dsh-leftpanel-collection]` 按钮，`button[aria-label="驾驶舱"]` 是隐藏行别点；页面标签见 `TESTBED.md`。设计切换可在设计系统页用 `.dsg-set-card`，或在浏览器里写 `localStorage['dsh-design-system:design']` 后刷新（写前记下原值，测完恢复）。
   - 每页至少：三套设计 × 浅/深 各一张代表截图（12 页 × 3 × 2 的完整矩阵由 guard 的 visual/K13 负责；你负责自己模块页面的 3080 核对与关键状态截图）+ 代表元素计算样式与设计变量一致的证据（颜色/字号/圆角/控件高度），存 `docs/plan/design-system/evidence/migrate-<module>/**`，文件名写清页面/状态/设计/明暗。
   - 注意：guard 的 K13 会自起隔离实例（13187）并从工作树构建副本；它与你的构建互不影响，但并发重建 `packages/dsh-harness/dist` 时 3080 可能短暂读到半成品，重试即可。
9. **交付文档**：`docs/plan/design-system/MIGRATION-<MODULE>.md`（改了什么文件、用了哪些共享组件、删了哪些重复样式、测试命令与结果、3080 证据索引、缺口/风险）；更新模块 `README.md`/`AGENTS.md` 中过时的样式/组件描述。完成走共享任务板 claim → complete，并给 lead 发 ≤20 行交接。

## 各模块重点

### context-domains（`migrate-context`）

- 页面：`SkillsPage.tsx`（技能：目录、级别、分组开关、插件启停、压缩阈值计数）、`SkillPresetManagerPage.tsx`（预设列表/编辑器 `PresetEditor.tsx`）。
- 非页面：`SkillDock.tsx`（会话头右侧「项目技能」弹窗，插槽 `conversation.session.header.utilities` id `context-domains.skill-dock` order -20）、`SkillPresetHeroOption.tsx`（hero 下拉，插槽 `conversation.hero.options` id `context-domains.skill-preset` order 20）、`SkillReaderModal.tsx`（阅读弹层，当前不 portal 到 body，**保留这个行为**；弹窗改用 ui-react `Dialog` 时注意其 portal 会到 body 并自包 `.dsh-ds`，与旧「遮罩贴视口」效果一致；若改 portal 需验证定位/焦点/滚动锁）。
- `Switch.tsx`、`skills-controls.tsx`、`skills-kit.ts`、`preset-kit.ts`、`skills-sections.tsx`、`skills-view.tsx`：把自造控件换共享组件或 kit；`kit/*` 中 `constants/types/request/markdown` 保留。
- `styles.ts`（244 行）里的 `.cdx-*` 重复皮肤（按钮/输入/开关/徽标/卡片/空态/骨架/弹窗）删除或改用共享类；保留 `.cdx-page/.cdx-head/.cdx-list/.cdx-dock*/.cdx-hero-preset` 等布局。注意 `install.ts` 的样式注入属性（`data-plugin="context-domains"` 等）与可重入清理语义保留；`legacy-copy.ts`、`legacy-migration` 等行为不动。
- 测试：`node --test modules/context-domains/test`（现有 20+ 文件；`context-domains.pages.test.mjs`、`skills.test.mjs`、`preset-hide.test.mjs`、`skill-level.test.mjs` 等会因 DOM 变化需精确更新选择器）；新增弹层焦点/Esc/错误关联/提交中禁用测试。

### archify（`migrate-archify`）

- 页面：`ArchifyPage.tsx`、`page.tsx`、`panel.tsx`、`components.tsx`、`api.ts`、`i18n.ts`、`locale.ts`、`messages-*.ts`、`styles.ts`（302 行）。保留项目台账、Git 感知、受限 archify agent 出图、面板/预览行为、路由 `/dsh-archify-projects`、数据目录 `$DSH_HOME/dsh-archify-projects/`、全部文案键。
- 迁移控件到 ui-react；删 `dap-` 重复皮肤，保留布局与绘图（面板、代码/图表区域、响应式）。
- **内嵌预览与导出模板**：`modules/archify/skills/archify/assets/template.html`（约 728 KB，单文件图表模板）是「新导出模板」：保留独立回退（`archify-theme` localStorage、`?theme=` 参数、`prefers-color-scheme` 兜底，独立打开时的主题控制与存储键不变）；内嵌预览 iframe 要随宿主当前设计/明暗切换（由页面把当前主题/角色变量传入或同步 `data-theme`，保持原有主题切换按钮行为）；不改写用户历史产物文件、不破坏旧产物兼容（旧模板生成的 HTML 继续可打开）；模板改动只影响新产物；不新增资产文件（`tools/harness-manifest/assets.mjs` 的 archify 资产计数保持 106）。
- 测试：`node --test modules/archify/test`；新增面板/预览主题联动与弹窗行为测试（如页面有弹窗）。

### memory（`migrate-memory`）

- 六页：`ConsolePage.tsx`（Horon 记忆，20）、`GraphPage.tsx` + `graph/*`（图谱，22）、`SettingsPage.tsx`（配置，25）、`MaintenancePage.tsx` + `maintenance/*`（维护，30）、`ReviewPage.tsx`（审核，31）、`DissectionPage.tsx` + `dissection/*`（解剖，32）；共享 `kit/*`（atoms/commands/console-api/messages/result/translate/types）、`styles.ts`（180 行）、`install.ts`。
- 迁移控件到 ui-react；删 `dshhw-*` 重复皮肤，保留图谱画布/SVG（节点、连线、选中态、缩放/平移）、维护表单布局、结果面板等模块特有绘图；图谱 SVG 的颜色/字号用角色与阶梯变量（`no-raw-color` 含 SVG 属性/JS 字面量）。`/dsh-horon/` 宿主静态控制台页面与 `/dsh-horon/api/*` 路由、`harness-memory` 行、数据目录 `~/.horon`、六个页面 key/order、文案键、`modules/memory/skills/**` 不动。
- 测试：`node --test modules/memory/test`（含 `pages*.test.mjs`、`theme-key.test.mjs` 等；`mod-memory:test` 偶发既有 flake，单跑确认）；新增维护/审核/解剖页的弹窗焦点、Esc、错误关联、提交中禁用、reduced-motion 测试（按页面实际交互覆盖）。

### shell（`migrate-shell`，等 DSG5/DSG1 完成后派）

- 范围：`modules/shell/src/client/cockpit/**`、`leftpanel/**`、设置页/外壳其它页面（`DesignSystemPage.tsx`、`theme/**`、`design/**` 除外）、`modules/shell/src/client/install.ts` 中驾驶舱/左侧面板登记、`modules/shell/test/**`、`modules/shell/README.md`。
- 驾驶舱外壳（`.dwc-*`）与左侧面板（纯 DOM 非 React，用 `@dsh-harness/ui-react/behavior` 的 `mountDialog/getFocusable/focusInitial/trapTabKey/createFocusReturn/...` 与 `.ds-*` 类）迁移到共享组件/kit；保留左侧面板的 12 个入口、行 id、路由 `/api/left-panel/state`、数据 `$DSH_HOME/left-panel.json`、两个浏览器镜像键、驾驶舱页签机制与 `dsh-cockpit:active`、`dwc-*` 选择器（测试/脚本依赖）。
- 删 `.dwc-*`/`.lp-*` 重复皮肤，保留布局；左侧面板根与驾驶舱根带 `.dsh-ds`；弹窗/浮层行为用共享 behavior。
- 测试：`node --test modules/shell/test`、`pnpm -s nx run mod-shell:verify`；新增左侧面板/驾驶舱弹层的焦点/Esc/键盘测试。
