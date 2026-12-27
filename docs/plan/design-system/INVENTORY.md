# 设计系统改造 · 页面盘点（阶段 0）

> 本文件由 `node tools/design/system/inventory.mjs` 生成，**不要手改**；改扫描规则或 `module.json` 后重跑。
> 配套机器可读结果：`docs/plan/design-system/inventory.json`（同一次运行的完整信号、行号、文件图）。
> 这是**文本级静态盘点**，不是运行时验证；标「弱」的信号（Modal/Popover 组件名、状态变量名）只作排查线索，结论以阶段 4 逐页运行时核对为准。

## 1. 总览

- 页面：**12 页**（来自 `modules/<id>/module.json` 的 `pages[]`，按驾驶舱 order/key 排序）；页面浏览器文件（去重）：**80 个**；非页面浏览器贡献：**50 个文件**。
- 页面根标记 `data-harness-page="moduleId:key"`：**12/12 页**命中（无缺失）。
- 页面根带 `.dsh-ds`：**12/12 页**（全部带）。
- 浮层：强信号 **12** 处（`role=dialog` / `aria-modal` / `<dialog>` / `showModal()`），弱信号 **66** 处（组件名/标识符）；涉及 **4** 页。
- 非 React DOM 操作：**14** 处，涉及 **4** 页（design-system、archify-projects、credentials-vaultwarden、plugin-updater）。
- SVG **4** 处；iframe **3** 处（页面：`archify-projects`）。
- 加载/失败态：强信号 **69** 处、弱信号 **59** 处；样式注入（页面文件内）：**4** 处（页面：`design-system`、`archify-projects`、`credentials-vaultwarden`、`plugin-updater`）；另有非页面模块样式注入 **15** 处、非页面非 React DOM **60** 处（见第 3 节，页面样式常由这里注入）。

### 模块 → 页面

| 模块 | name | 页面数 | 页面 key（order） | 非页面 `src/client` 文件 |
| --- | --- | ---: | --- | ---: |
| `archify` | Archify | 1 | archify-projects (16) | 2 |
| `context-domains` | ContextDomains | 2 | context-domains (35)、context-domains-presets (36) | 4 |
| `credentials` | Credentials | 1 | credentials-vaultwarden (30) | 0 |
| `distribution` | Distribution | 1 | plugin-updater (40) | 0 |
| `memory` | Memory | 6 | dsh-horon (20)、horon-graph (22)、horon-settings (25)、horon-maintenance (30)、horon-review (31)、horon-dissection (32) | 11 |
| `shell` | Shell | 1 | design-system (5) | 33 |

### 页面清单（驾驶舱顺序）

| order | 标签 | key（`moduleId:key`） | 入口组件 | 文件数 | 根标记 | `.dsh-ds` | 插槽 | 浮层强/弱 | 非 React DOM | SVG | iframe | 状态强/弱 | 样式注入 |
| ---: | --- | --- | --- | ---: | --- | --- | ---: | --- | ---: | ---: | ---: | --- | ---: |
| 5 | 设计系统 | `shell:design-system` | `src/client/DesignSystemPage.tsx` | 1 | ✓ (1) | ✓ (2) | 0 | 0 / 0 | 3 | 0 | 0 | 0 / 0 | 1 |
| 16 | 架构建模 | `archify:archify-projects` | `src/client/ArchifyPage.tsx` | 13 | ✓ (2) | ✓ (2) | 0 | 6 / 10 | 3 | 4 | 3 | 1 / 11 | 1 |
| 20 | Horon 记忆 | `memory:dsh-horon` | `src/client/ConsolePage.tsx` | 2 | ✓ (1) | ✓ (1) | 0 | 0 / 0 | 0 | 0 | 0 | 2 / 0 | 0 |
| 22 | Horon 图谱 | `memory:horon-graph` | `src/client/GraphPage.tsx` | 6 | ✓ (2) | ✓ (2) | 0 | 0 / 0 | 0 | 0 | 0 | 2 / 0 | 0 |
| 25 | Horon 配置 | `memory:horon-settings` | `src/client/SettingsPage.tsx` | 2 | ✓ (2) | ✓ (2) | 0 | 0 / 0 | 0 | 0 | 0 | 2 / 0 | 0 |
| 30 | 凭证库 | `credentials:credentials-vaultwarden` | `src/client/CredentialsPage.tsx` | 15 | ✓ (1) | ✓ (1) | 0 | 2 / 43 | 6 | 0 | 0 | 23 / 31 | 1 |
| 30 | Horon 维护 | `memory:horon-maintenance` | `src/client/MaintenancePage.tsx` | 15 | ✓ (1) | ✓ (1) | 0 | 0 / 0 | 0 | 0 | 0 | 13 / 0 | 0 |
| 31 | 审核 | `memory:horon-review` | `src/client/ReviewPage.tsx` | 2 | ✓ (1) | ✓ (1) | 0 | 0 / 0 | 0 | 0 | 0 | 2 / 0 | 0 |
| 32 | 解剖 | `memory:horon-dissection` | `src/client/DissectionPage.tsx` | 4 | ✓ (1) | ✓ (1) | 0 | 0 / 0 | 0 | 0 | 0 | 4 / 0 | 0 |
| 35 | 技能 | `context-domains:context-domains` | `src/client/SkillsPage.tsx` | 13 | ✓ (1) | ✓ (2) | 0 | 2 / 7 | 0 | 0 | 0 | 6 / 6 | 0 |
| 36 | 技能预设 | `context-domains:context-domains-presets` | `src/client/SkillPresetManagerPage.tsx` | 9 | ✓ (1) | ✓ (2) | 0 | 2 / 6 | 0 | 0 | 0 | 5 / 6 | 0 |
| 40 | 插件更新 | `distribution:plugin-updater` | `src/client/PluginUpdaterPage.tsx` | 9 | ✓ (3) | ✓ (3) | 0 | 0 / 0 | 2 | 0 | 0 | 9 / 5 | 1 |

## 2. 每页信号明细

每页列：入口与浏览器文件、根标记命中位置、变量/组件的覆盖点。带「弱」的项是文本启发式（组件名、状态变量名、类名），需要人工确认；`files` 里的行号可直接跳到源码。

### 2.1 设计系统（`shell:design-system`，order 5）

- 入口：`modules/shell/src/client/DesignSystemPage.tsx`（export `DesignSystemPage`，slot `cockpit.page`）；浏览器文件 1 个：`modules/shell/src/client/DesignSystemPage.tsx`
- 根标记：`modules/shell/src/client/DesignSystemPage.tsx:70`
- `.dsh-ds`：2 处；插槽：call 0 / name 0
- 浮层（强/中）：无
- 非 React DOM：appendChild×1、createElement×1、dangerouslySetInnerHTML×1；例：`modules/shell/src/client/DesignSystemPage.tsx:49`、`modules/shell/src/client/DesignSystemPage.tsx:52`、`modules/shell/src/client/DesignSystemPage.tsx:78`
- SVG：无
- 加载/失败态：无强信号（需人工核对空态/错误态是否覆盖）
- 样式注入：createElement('style')×1；例：`modules/shell/src/client/DesignSystemPage.tsx:49`
- 模块级样式注入（**非页面文件**，随模块入口常驻；不在本页 import 图里）：`modules/shell/src/client/cockpit/install.ts:86`、`modules/shell/src/client/cockpit/install.ts:87` "data-dsh-harness-cockpit"、`modules/shell/src/client/leftpanel/constants.ts:43` "dsh-leftpanel"、`modules/shell/src/client/leftpanel/mount.ts:238`、`modules/shell/src/client/theme/install.ts:107`
- `data-dsh-*`：`data-dsh-design-system`、`data-dsh-design-system-page`

### 2.2 架构建模（`archify:archify-projects`，order 16）

- 入口：`modules/archify/src/client/ArchifyPage.tsx`（export `ArchifyPage`，slot `cockpit.page`）；浏览器文件 13 个：`modules/archify/src/client/ArchifyPage.tsx`、`modules/archify/src/client/api.ts`、`modules/archify/src/client/components.tsx`、`modules/archify/src/client/i18n.ts`、`modules/archify/src/client/locale.ts`、`modules/archify/src/client/messages-en.ts`、`modules/archify/src/client/messages-zh.ts`、`modules/archify/src/client/page.tsx`、`modules/archify/src/client/panel.tsx`、`modules/archify/src/shared/format.ts`、`modules/archify/src/shared/model-key.ts`、`modules/archify/src/shared/protocol.ts`、`modules/archify/src/shared/types.ts`
- 根标记：`modules/archify/src/client/page.tsx:347`、`modules/archify/src/client/page.tsx:424`
- `.dsh-ds`：2 处；插槽：call 0 / name 0
- 浮层（强/中）：`modules/archify/src/client/components.tsx:85`（aria-modal：`<div className="dap-dialog" role="dialog" aria-modal="true" aria-label={t('dialog.addTitle`）；`modules/archify/src/client/components.tsx:85`（role=dialog：`<div className="dap-dialog" role="dialog" aria-modal="true" aria-label={t('dialog.addTitle`）；`modules/archify/src/client/components.tsx:208`（role=dialog：`role="dialog"`）；`modules/archify/src/client/components.tsx:209`（aria-modal：`aria-modal="true"`）；`modules/archify/src/client/components.tsx:456`（aria-modal：`<div className="dap-dialog" role="dialog" aria-modal="true" aria-label={t('dialog.settings`）；`modules/archify/src/client/components.tsx:456`（role=dialog：`<div className="dap-dialog" role="dialog" aria-modal="true" aria-label={t('dialog.settings`）
- 浮层（弱，需人工）：component-name:SettingsDialog×4、component-name:NewDiagramDialog×3、component-name:NewProjectDialog×3
- 非 React DOM：appendChild×1、createElement×1、querySelector×1；例：`modules/archify/src/client/page.tsx:1067`、`modules/archify/src/client/page.tsx:1068`、`modules/archify/src/client/page.tsx:1071`
- SVG：<svg>×2、viewBox×2
- iframe：<iframe>×1、allow-same-origin×1、sandbox×1；位置：`modules/archify/src/client/page.tsx:752`、`modules/archify/src/client/page.tsx:756`、`modules/archify/src/client/page.tsx:756`
- 加载/失败态：强 1 / 弱 11；className:dap-empty__body×3、className:dap-notice dap-notice--error×3、className:dap-empty×2、className:dap-empty__title×2、className:dap-type-detail__empty×1、useState:busy×1
- 样式注入：createElement('style')×1；例：`modules/archify/src/client/page.tsx:1068`
- 模块级样式注入（**非页面文件**，随模块入口常驻；不在本页 import 图里）：`modules/archify/src/client/styles.ts:297`、`modules/archify/src/client/styles.ts:298` "dsh-archify-projects"

### 2.3 Horon 记忆（`memory:dsh-horon`，order 20）

- 入口：`modules/memory/src/client/ConsolePage.tsx`（export `ConsolePage`，slot `cockpit.page`）；浏览器文件 2 个：`modules/memory/src/client/ConsolePage.tsx`、`modules/memory/src/client/kit/types.ts`
- 根标记：`modules/memory/src/client/ConsolePage.tsx:71`
- `.dsh-ds`：1 处；插槽：call 0 / name 0
- 浮层（强/中）：无
- 非 React DOM：无
- SVG：无
- 加载/失败态：强 2 / 弱 0；useState:busy×1、useState:error×1
- 样式注入：无
- 模块级样式注入（**非页面文件**，随模块入口常驻；不在本页 import 图里）：`modules/memory/src/client/styles.ts:156` "dsh-horon/plugin.css"、`modules/memory/src/client/styles.ts:159` "dsh-horon"、`modules/memory/src/client/styles.ts:171`、`modules/memory/src/client/styles.ts:173` "<STYLE_PLUGIN>"

### 2.4 Horon 图谱（`memory:horon-graph`，order 22）

- 入口：`modules/memory/src/client/GraphPage.tsx`（export `GraphPage`，slot `cockpit.page`）；浏览器文件 6 个：`modules/memory/src/client/GraphPage.tsx`、`modules/memory/src/client/graph/canvas.tsx`、`modules/memory/src/client/graph/data.ts`、`modules/memory/src/client/graph/select.ts`、`modules/memory/src/client/graph/view.tsx`、`modules/memory/src/client/kit/types.ts`
- 根标记：`modules/memory/src/client/GraphPage.tsx:141`、`modules/memory/src/client/GraphPage.tsx:221`
- `.dsh-ds`：2 处；插槽：call 0 / name 0
- 浮层（强/中）：无
- 非 React DOM：无
- SVG：无
- 加载/失败态：强 2 / 弱 0；useState:error×1、useState:loading×1
- 样式注入：无
- 模块级样式注入（**非页面文件**，随模块入口常驻；不在本页 import 图里）：`modules/memory/src/client/styles.ts:156` "dsh-horon/plugin.css"、`modules/memory/src/client/styles.ts:159` "dsh-horon"、`modules/memory/src/client/styles.ts:171`、`modules/memory/src/client/styles.ts:173` "<STYLE_PLUGIN>"
- 宿主 token 引用（`--dsw-*`）：`--dsw-alias-bg-layer-1`、`--dsw-alias-brand-primary`、`--dsw-alias-label-primary`、`--dsw-alias-label-secondary`、`--dsw-alias-label-tertiary`、`--dsw-alias-state-business-primary`、`--dsw-alias-state-error-primary`、`--dsw-alias-state-warn-primary`

### 2.5 Horon 配置（`memory:horon-settings`，order 25）

- 入口：`modules/memory/src/client/SettingsPage.tsx`（export `SettingsPage`，slot `cockpit.page`）；浏览器文件 2 个：`modules/memory/src/client/SettingsPage.tsx`、`modules/memory/src/client/kit/types.ts`
- 根标记：`modules/memory/src/client/SettingsPage.tsx:108`、`modules/memory/src/client/SettingsPage.tsx:155`
- `.dsh-ds`：2 处；插槽：call 0 / name 0
- 浮层（强/中）：无
- 非 React DOM：无
- SVG：无
- 加载/失败态：强 2 / 弱 0；useState:busy×1、useState:error×1
- 样式注入：无
- 模块级样式注入（**非页面文件**，随模块入口常驻；不在本页 import 图里）：`modules/memory/src/client/styles.ts:156` "dsh-horon/plugin.css"、`modules/memory/src/client/styles.ts:159` "dsh-horon"、`modules/memory/src/client/styles.ts:171`、`modules/memory/src/client/styles.ts:173` "<STYLE_PLUGIN>"

### 2.6 凭证库（`credentials:credentials-vaultwarden`，order 30）

- 入口：`modules/credentials/src/client/CredentialsPage.tsx`（export `CredentialsPage`，slot `cockpit.page`）；浏览器文件 15 个：`modules/credentials/src/client/CredentialDialogs.tsx`、`modules/credentials/src/client/CredentialsPage.tsx`、`modules/credentials/src/client/CredentialsPanel.tsx`、`modules/credentials/src/client/Modal.tsx`、`modules/credentials/src/client/RecordDialog.tsx`、`modules/credentials/src/client/RecordsPanel.tsx`、`modules/credentials/src/client/SettingsDialog.tsx`、`modules/credentials/src/client/api.ts`、`modules/credentials/src/client/styles.ts`、`modules/credentials/src/client/translate.ts`、`modules/credentials/src/client/types.ts`、`modules/credentials/src/client/useVault.ts`、`modules/credentials/src/client/useVaultDialog.ts`、`modules/credentials/src/client/view.ts`、`modules/credentials/src/shared/messages.ts`
- 根标记：`modules/credentials/src/client/CredentialsPage.tsx:158`
- `.dsh-ds`：1 处；插槽：call 0 / name 0
- 浮层（强/中）：`modules/credentials/src/client/Modal.tsx:86`（role=dialog：`role="dialog"`）；`modules/credentials/src/client/Modal.tsx:87`（aria-modal：`aria-modal="true"`）
- 浮层（弱，需人工）：identifier:Modal×19、component-name:RecordDialog×6、component-name:SettingsDialog×6、component-name:CredentialDialogs×4、component-name:CreateDialog×2、component-name:DeleteDialog×2、component-name:EditDialog×2、component-name:ViewDialog×2
- 非 React DOM：querySelector×3、appendChild×1、createElement×1、querySelectorAll×1；例：`modules/credentials/src/client/CredentialsPage.tsx:41`、`modules/credentials/src/client/CredentialsPage.tsx:44`、`modules/credentials/src/client/CredentialsPage.tsx:47`、`modules/credentials/src/client/Modal.tsx:38`
- SVG：无
- 加载/失败态：强 23 / 弱 31；role=alert×11、className:dsh-cv-empty×10、className:dsh-cv-empty-hint×7、className:dsh-cv-empty-title×5、className:dsh-cv-banner dsh-cv-banner-error×4、className:dsh-cv-field-error×4、aria-busy×3、role=status×3、className:dsh-cv-error×1、useState:busy×1、useState:credsError×1、useState:recordsError×1、useState:refreshing×1、useState:settingsBusy×1、useState:stateError×1
- 样式注入：createElement('style')×1；例：`modules/credentials/src/client/CredentialsPage.tsx:44`
- `data-dsh-*`：`data-dsh-credentials-vaultwarden`
- 宿主 token 引用（`--dsw-*`）：`--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1`、`--dsw-alias-bg-layer-2`、`--dsw-alias-bg-layer-3`、`--dsw-alias-bg-mask-1`、`--dsw-alias-bg-module-platform`、`--dsw-alias-border-l1`、`--dsw-alias-border-l2`、`--dsw-alias-brand-primary`、`--dsw-alias-interactive-bg-hover`、`--dsw-alias-label-primary`、`--dsw-alias-label-secondary`、`--dsw-alias-label-tertiary`、`--dsw-alias-link`、`--dsw-alias-state-business-primary`、`--dsw-alias-state-error-primary`、`--dsw-alias-state-success-primary`、`--dsw-alias-state-warn-primary`、`--dsw-focus-ring-color`、`--dsw-focus-ring-width`、`--dsw-radius-lg`、`--dsw-radius-md`、`--dsw-radius-panel`、`--dsw-radius-sm`、`--dsw-shadow-lv1`、`--dsw-shadow-lv3`

### 2.7 Horon 维护（`memory:horon-maintenance`，order 30）

- 入口：`modules/memory/src/client/MaintenancePage.tsx`（export `MaintenancePage`，slot `cockpit.page`）；浏览器文件 15 个：`modules/memory/src/client/MaintenancePage.tsx`、`modules/memory/src/client/kit/types.ts`、`modules/memory/src/client/maintenance/actions.ts`、`modules/memory/src/client/maintenance/constants.ts`、`modules/memory/src/client/maintenance/fields.tsx`、`modules/memory/src/client/maintenance/model.ts`、`modules/memory/src/client/maintenance/panels.tsx`、`modules/memory/src/client/maintenance/sections-edges.tsx`、`modules/memory/src/client/maintenance/sections-edit.tsx`、`modules/memory/src/client/maintenance/sections-history.tsx`、`modules/memory/src/client/maintenance/sections-manual.tsx`、`modules/memory/src/client/maintenance/sections-nodes.tsx`、`modules/memory/src/client/maintenance/sections-tags.tsx`、`modules/memory/src/client/maintenance/state.ts`、`modules/memory/src/client/maintenance/writes.ts`
- 根标记：`modules/memory/src/client/MaintenancePage.tsx:46`
- `.dsh-ds`：1 处；插槽：call 0 / name 0
- 浮层（强/中）：无
- 非 React DOM：无
- SVG：无
- 加载/失败态：强 13 / 弱 0；useState:busy×1、useState:error×1、useState:manualError×1、useState:manualLoading×1、useState:nodeDetailBusy×1、useState:nodeDetailError×1、useState:nodeListBusy×1、useState:nodeListError×1、useState:pendingWrite×1、useState:tagsBusy×1、useState:tagsError×1、useState:writeBusy×1、useState:writeError×1
- 样式注入：无
- 模块级样式注入（**非页面文件**，随模块入口常驻；不在本页 import 图里）：`modules/memory/src/client/styles.ts:156` "dsh-horon/plugin.css"、`modules/memory/src/client/styles.ts:159` "dsh-horon"、`modules/memory/src/client/styles.ts:171`、`modules/memory/src/client/styles.ts:173` "<STYLE_PLUGIN>"

### 2.8 审核（`memory:horon-review`，order 31）

- 入口：`modules/memory/src/client/ReviewPage.tsx`（export `ReviewPage`，slot `cockpit.page`）；浏览器文件 2 个：`modules/memory/src/client/ReviewPage.tsx`、`modules/memory/src/client/kit/types.ts`
- 根标记：`modules/memory/src/client/ReviewPage.tsx:275`
- `.dsh-ds`：1 处；插槽：call 0 / name 0
- 浮层（强/中）：无
- 非 React DOM：无
- SVG：无
- 加载/失败态：强 2 / 弱 0；useState:busy×1、useState:error×1
- 样式注入：无
- 模块级样式注入（**非页面文件**，随模块入口常驻；不在本页 import 图里）：`modules/memory/src/client/styles.ts:156` "dsh-horon/plugin.css"、`modules/memory/src/client/styles.ts:159` "dsh-horon"、`modules/memory/src/client/styles.ts:171`、`modules/memory/src/client/styles.ts:173` "<STYLE_PLUGIN>"

### 2.9 解剖（`memory:horon-dissection`，order 32）

- 入口：`modules/memory/src/client/DissectionPage.tsx`（export `DissectionPage`，slot `cockpit.page`）；浏览器文件 4 个：`modules/memory/src/client/DissectionPage.tsx`、`modules/memory/src/client/dissection/detail.tsx`、`modules/memory/src/client/dissection/model.ts`、`modules/memory/src/client/kit/types.ts`
- 根标记：`modules/memory/src/client/DissectionPage.tsx:311`
- `.dsh-ds`：1 处；插槽：call 0 / name 0
- 浮层（强/中）：无
- 非 React DOM：无
- SVG：无
- 加载/失败态：强 4 / 弱 0；useState:error×1、useState:loading×1、useState:searchError×1、useState:sessionError×1
- 样式注入：无
- 模块级样式注入（**非页面文件**，随模块入口常驻；不在本页 import 图里）：`modules/memory/src/client/styles.ts:156` "dsh-horon/plugin.css"、`modules/memory/src/client/styles.ts:159` "dsh-horon"、`modules/memory/src/client/styles.ts:171`、`modules/memory/src/client/styles.ts:173` "<STYLE_PLUGIN>"

### 2.10 技能（`context-domains:context-domains`，order 35）

- 入口：`modules/context-domains/src/client/SkillsPage.tsx`（export `SkillsPage`，slot `cockpit.page`）；浏览器文件 13 个：`modules/context-domains/src/client/SkillsPage.tsx`、`modules/context-domains/src/client/Switch.tsx`、`modules/context-domains/src/client/kit/SkillReaderModal.tsx`、`modules/context-domains/src/client/kit/constants.ts`、`modules/context-domains/src/client/kit/index.ts`、`modules/context-domains/src/client/kit/markdown.ts`、`modules/context-domains/src/client/kit/request.ts`、`modules/context-domains/src/client/kit/types.ts`、`modules/context-domains/src/client/legacy-copy.ts`、`modules/context-domains/src/client/skills-controls.tsx`、`modules/context-domains/src/client/skills-kit.ts`、`modules/context-domains/src/client/skills-sections.tsx`、`modules/context-domains/src/client/skills-view.ts`
- 根标记：`modules/context-domains/src/client/SkillsPage.tsx:241`
- `.dsh-ds`：2 处；插槽：call 0 / name 0
- 浮层（强/中）：`modules/context-domains/src/client/kit/SkillReaderModal.tsx:107`（aria-modal：`<div className="cdx-modal cdx-modal-read" role="dialog" aria-modal="true" aria-label={`阅读 `）；`modules/context-domains/src/client/kit/SkillReaderModal.tsx:107`（role=dialog：`<div className="cdx-modal cdx-modal-read" role="dialog" aria-modal="true" aria-label={`阅读 `）
- 浮层（弱，需人工）：component-name:SkillReaderModal×7
- 非 React DOM：无
- SVG：无
- 加载/失败态：强 6 / 弱 6；className:cdx-empty×2、className:cdx-empty-text×2、className:cdx-error×2、role=status×2、role=alert×1、useState:busy×1、useState:error×1、useState:loading×1
- 样式注入：无
- 模块级样式注入（**非页面文件**，随模块入口常驻；不在本页 import 图里）：`modules/context-domains/src/client/styles.ts:217` "context-domains/plugin.css"、`modules/context-domains/src/client/styles.ts:220` "context-domains"、`modules/context-domains/src/client/styles.ts:234`、`modules/context-domains/src/client/styles.ts:237` "<STYLE_PLUGIN>"

### 2.11 技能预设（`context-domains:context-domains-presets`，order 36）

- 入口：`modules/context-domains/src/client/SkillPresetManagerPage.tsx`（export `SkillPresetManagerPage`，slot `cockpit.page`）；浏览器文件 9 个：`modules/context-domains/src/client/PresetEditor.tsx`、`modules/context-domains/src/client/SkillPresetManagerPage.tsx`、`modules/context-domains/src/client/kit/SkillReaderModal.tsx`、`modules/context-domains/src/client/kit/constants.ts`、`modules/context-domains/src/client/kit/index.ts`、`modules/context-domains/src/client/kit/markdown.ts`、`modules/context-domains/src/client/kit/request.ts`、`modules/context-domains/src/client/kit/types.ts`、`modules/context-domains/src/client/preset-kit.ts`
- 根标记：`modules/context-domains/src/client/SkillPresetManagerPage.tsx:135`
- `.dsh-ds`：2 处；插槽：call 0 / name 0
- 浮层（强/中）：`modules/context-domains/src/client/kit/SkillReaderModal.tsx:107`（aria-modal：`<div className="cdx-modal cdx-modal-read" role="dialog" aria-modal="true" aria-label={`阅读 `）；`modules/context-domains/src/client/kit/SkillReaderModal.tsx:107`（role=dialog：`<div className="cdx-modal cdx-modal-read" role="dialog" aria-modal="true" aria-label={`阅读 `）
- 浮层（弱，需人工）：component-name:SkillReaderModal×6
- 非 React DOM：无
- SVG：无
- 加载/失败态：强 5 / 弱 6；className:cdx-empty×2、className:cdx-empty-text×2、className:cdx-error×2、role=alert×1、role=status×1、useState:busy×1、useState:error×1、useState:loading×1
- 样式注入：无
- 模块级样式注入（**非页面文件**，随模块入口常驻；不在本页 import 图里）：`modules/context-domains/src/client/styles.ts:217` "context-domains/plugin.css"、`modules/context-domains/src/client/styles.ts:220` "context-domains"、`modules/context-domains/src/client/styles.ts:234`、`modules/context-domains/src/client/styles.ts:237` "<STYLE_PLUGIN>"

### 2.12 插件更新（`distribution:plugin-updater`，order 40）

- 入口：`modules/distribution/src/client/PluginUpdaterPage.tsx`（export `PluginUpdaterPage`，slot `cockpit.page`）；浏览器文件 9 个：`modules/distribution/src/client/PluginUpdaterPage.tsx`、`modules/distribution/src/client/UpdaterItem.tsx`、`modules/distribution/src/client/api.ts`、`modules/distribution/src/client/styles.ts`、`modules/distribution/src/client/translate.ts`、`modules/distribution/src/client/view.ts`、`modules/distribution/src/shared/constants.ts`、`modules/distribution/src/shared/messages.ts`、`modules/distribution/src/shared/types.ts`
- 根标记：`modules/distribution/src/client/PluginUpdaterPage.tsx:124`、`modules/distribution/src/client/PluginUpdaterPage.tsx:136`、`modules/distribution/src/client/PluginUpdaterPage.tsx:165`
- `.dsh-ds`：3 处；插槽：call 0 / name 0
- 浮层（强/中）：无
- 非 React DOM：appendChild×1、createElement×1；例：`modules/distribution/src/client/PluginUpdaterPage.tsx:98`、`modules/distribution/src/client/PluginUpdaterPage.tsx:101`
- SVG：无
- 加载/失败态：强 9 / 弱 5；className:dsh-pu-notice dsh-pu-notice-error×3、role=alert×3、role=status×3、aria-busy×1、className:dsh-pu-empty×1、className:dsh-pu-loading×1、useState:error×1、useState:refreshing×1
- 样式注入：createElement('style')×1；例：`modules/distribution/src/client/PluginUpdaterPage.tsx:98`
- `data-dsh-*`：`data-dsh-plugin-updater`

## 3. 非页面浏览器贡献（`src/client/**` 中不在任何页面 import 图里的文件）

这些文件随模块的浏览器入口一起加载，但不是某个驾驶舱页面的一部分。阶段 1 的「启动即主题」要覆盖它们：宿主侧栏/驾驶舱外壳不是 React 页面，最容易漏。

| 模块 | 非页面文件数 | `.dsh-ds` | 插槽 call/name | 浮层强/弱 | 非 React DOM | SVG | iframe | 状态强/弱 | 样式注入 |
| --- | ---: | ---: | --- | --- | ---: | ---: | ---: | --- | ---: |
| `archify` | 2 | 1 | 0 / 0 | 0 / 0 | 2 | 0 | 0 | 0 / 0 | 2 |
| `context-domains` | 4 | 3 | 4 / 2 | 1 / 3 | 3 | 2 | 0 | 4 / 0 | 4 |
| `memory` | 11 | 0 | 0 / 0 | 0 / 0 | 3 | 0 | 0 | 0 / 0 | 4 |
| `shell` | 33 | 7 | 8 / 2 | 0 / 0 | 52 | 6 | 0 | 1 / 9 | 5 |

### 3.1 archify

- 文件（2/11）：`install.ts`、`styles.ts`
- 关键信号：`.dsh-ds` 1；非 React DOM 2（appendChild×1、createElement×1）；样式注入 2（createElement('style')×1、setAttribute(data-plugin)×1）；宿主 token `--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1`、`--dsw-alias-bg-layer-2`、`--dsw-alias-bg-mask-1`、`--dsw-alias-border-l1`、`--dsw-alias-border-l2`、`--dsw-alias-border-l3`、`--dsw-alias-interactive-bg-hover`、`--dsw-alias-label-primary`、`--dsw-alias-label-secondary`、`--dsw-alias-label-tertiary`、`--dsw-alias-state-business-primary`、`--dsw-alias-state-error-primary`、`--dsw-alias-state-success-primary`、`--dsw-alias-state-warn-primary`、`--dsw-alias-state-warning-primary`、`--dsw-font-family`、`--dsw-radius-lg`、`--dsw-radius-md`、`--dsw-shadow-lv2`

### 3.2 context-domains

- 文件（4/20）：`install.ts`、`SkillDock.tsx`、`SkillPresetHeroOption.tsx`、`styles.ts`
- 关键信号：`.dsh-ds` 3；插槽 6；浮层 1 强 / 3 弱（component-name:SkillReaderModal×3）；非 React DOM 3（appendChild×1、createElement×1、querySelector×1）；SVG 2；状态 4 强 / 0 弱（useState:error×2、role=status×1、useState:busy×1）；样式注入 4（const STYLE_PLUGIN×1、const STYLE_TAG×1、createElement('style')×1、setAttribute(data-plugin const)×1）；宿主 token `--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1`、`--dsw-alias-bg-layer-2`、`--dsw-alias-border-l1`、`--dsw-alias-border-l2`、`--dsw-alias-brand-primary`、`--dsw-alias-interactive-bg-active`、`--dsw-alias-interactive-bg-hover`、`--dsw-alias-label-primary`、`--dsw-alias-label-secondary`、`--dsw-alias-label-tertiary`、`--dsw-alias-scrollbar-bg-l2`、`--dsw-alias-state-error-primary`、`--dsw-alias-state-warning-primary`

### 3.3 memory

- 文件（11/37）：`install.ts`、`kit/api.ts`、`kit/atoms.tsx`、`kit/commands.ts`、`kit/console-api.ts`、`kit/index.ts`、`kit/messages-en.ts`、`kit/messages-zh.ts`、`kit/result.tsx`、`kit/translate.ts`、`styles.ts`
- 关键信号：非 React DOM 3（appendChild×1、createElement×1、querySelector×1）；样式注入 4（const STYLE_PLUGIN×1、const STYLE_TAG×1、createElement('style')×1、setAttribute(data-plugin const)×1）；宿主 token `--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1`、`--dsw-alias-border-l1`、`--dsw-alias-border-l2`、`--dsw-alias-border-l3`、`--dsw-alias-brand-primary`、`--dsw-alias-label-primary`、`--dsw-alias-label-secondary`、`--dsw-alias-label-tertiary`、`--dsw-alias-link`、`--dsw-alias-state-business-primary`、`--dsw-alias-state-error-primary`、`--dsw-alias-state-idle-primary`、`--dsw-alias-state-success-primary`、`--dsw-alias-state-warn-primary`

### 3.4 shell

- 文件（33/34）：`cockpit/CockpitPanel.tsx`、`cockpit/constants.ts`、`cockpit/index.ts`、`cockpit/install.ts`、`cockpit/messages.ts`、`cockpit/pages.ts`、`cockpit/PanelIcon.tsx`、`cockpit/registry.ts`、`cockpit/store.ts`、`cockpit/styles.ts`、`install.ts`、`leftpanel/collection-card.ts`、`leftpanel/collection-row.ts`、`leftpanel/collection.ts`、`leftpanel/constants.ts`、`leftpanel/dom.ts`、`leftpanel/glyphs.ts`、`leftpanel/host-bridge.ts`、`leftpanel/index.ts`、`leftpanel/messages.ts`、`leftpanel/mirror.ts`、`leftpanel/mount.ts`、`leftpanel/overflow.ts`、`leftpanel/services.ts`、`leftpanel/settings.ts`、`leftpanel/state.ts`、`leftpanel/styles.ts`、`leftpanel/types.ts`、`theme/constants.ts`、`theme/DesignThemeSelector.tsx`、`theme/install.ts`、`theme/messages.ts`、`theme/state.ts`
- 关键信号：`.dsh-ds` 7；插槽 10；非 React DOM 52（createElement×24、querySelector×11、querySelectorAll×8、innerHTML×5、appendChild×3、insertBefore×1）；SVG 6；状态 1 强 / 9 弱（className:dwc-empty×3、className:dwc-empty-title×3、className:dwc-empty-hint×2、aria-live×1、className:dwc-missing×1）；样式注入 5（createElement('style')×3、const STYLE_PLUGIN_VALUE×1、setAttribute(data-dsh-*)×1）；宿主 token `--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1`、`--dsw-alias-bg-layer-2`、`--dsw-alias-bg-surface`、`--dsw-alias-border-l1`、`--dsw-alias-border-l2`、`--dsw-alias-border-l4`、`--dsw-alias-brand-primary`、`--dsw-alias-interactive-bg-hover`、`--dsw-alias-label-on-color`、`--dsw-alias-label-primary`、`--dsw-alias-label-secondary`、`--dsw-alias-label-tertiary`、`--dsw-alias-state-business-primary`、`--dsw-alias-state-error-primary`、`--dsw-alias-state-warn-primary`、`--dsw-elevation-prominent`、`--dsw-focus-ring-color`、`--dsw-focus-ring-width`、`--dsw-font-family`、`--dsw-radius-lg`、`--dsw-radius-md`、`--dsw-radius-sm`、`--dsw-radius-xs`、`--dsw-shadow-lv1`、`--dsw-specific-sidebar-fill`
- 说明：`leftpanel/**` 是**纯 DOM 挂载**（`createElement` / `appendChild` / 自注入 `<style data-plugin="dsh-leftpanel">`，见 `mount.ts`），驱动宿主左侧栏与「集合 / 驾驶舱」入口；它不在 React 页面树里，宿主换肤是否覆盖它必须单独核对。
- 说明：`cockpit/**` 是驾驶舱外壳（`CockpitPanel` / 页面清单 / 标签），自注入 `<style data-dsh-harness-cockpit>`；`[data-harness-page]` 根由各页面组件提供，外壳只负责 `renderSlot`。

## 4. 与 K13 页面目录的交叉核对

- 对照文件：`packages/dsh-harness/tests/pages/page-catalog.mjs`
- key 顺序一致：**是**；标签/order 一致：**是**
- 驾驶舱入口选择器（K13 `COCKPIT_ENTRY`）：`collectionRow`=`[data-dsh-leftpanel-collection]`、`flyItem`=`.lp-fly-item[data-id="cockpit"]`、`fly`=`.lp-fly`、`root`=`.dwc-root`、`tab`=`.dwc-tab`、`content`=`.dwc-content`、`slotWrapper`=`.dwc-content > [data-plugin][data-slot="cockpit.page"]`

| key | 标签 | order | K13 选择器 | K13 source |
| --- | --- | ---: | --- | --- |
| `design-system` | 设计系统 | 5 | `.dsg-root[data-dsh-design-system]` | modules/shell/module.json:22 |
| `archify-projects` | 架构建模 | 16 | `.dap-page` | modules/archify/module.json:16 |
| `dsh-horon` | Horon 记忆 | 20 | `.dshhw-page:has(h3:text-is("Horon 记忆"))` | modules/memory/module.json:16 |
| `horon-graph` | Horon 图谱 | 22 | `.dshhw-graph-page` | modules/memory/module.json:23 |
| `horon-settings` | Horon 配置 | 25 | `.dshhw-page:has(h3:text-is("Horon 配置"))` | modules/memory/module.json:30 |
| `credentials-vaultwarden` | 凭证库 | 30 | `.dsh-cv-page` | modules/credentials/module.json:22 |
| `horon-maintenance` | Horon 维护 | 30 | `.dshhw-page:has(h3:text-is("Horon 维护"))` | modules/memory/module.json:37 |
| `horon-review` | 审核 | 31 | `.dshhw-page:has(h3:text-is("审核"))` | modules/memory/module.json:44 |
| `horon-dissection` | 解剖 | 32 | `.dshhw-page:has(h3:text-is("解剖"))` | modules/memory/module.json:51 |
| `context-domains` | 技能 | 35 | `.cdx-page:has(.cdx-list)` | modules/context-domains/module.json:16 |
| `context-domains-presets` | 技能预设 | 36 | `.cdx-page:has(button:has-text("新建预设"))` | modules/context-domains/module.json:23 |
| `plugin-updater` | 插件更新 | 40 | `.dsh-pu-cockpit [data-plugin-tab="plugin-updater"]` | modules/distribution/module.json:16 |

## 5. 怎么用这份盘点（阶段 1/2/3 的检查清单）

- **根入口样式必须覆盖全部 12 页**：所有页面根都带 `.dsh-ds`（12/12），根入口的限定作用域样式直接命中；不再依赖「设计系统」页注入。
- **浮层/弹窗不能只靠普通后代选择器**：12 处强信号（多为 `role="dialog"` / `aria-modal` / `createPortal`，例如 archify `components.tsx`、context-domains `SkillDock.tsx`、credentials 对话框）可能挂在 / 挂到其他容器；它们也带 `.dsh-ds` 或需要 `data-ds-design` 继承，阶段 2 逐页核对时要专门看浮层里的 token 是否生效。
- **纯 DOM / 命令式挂载**：4 页有 `createElement` / `appendChild` / `querySelector` 等；非页面贡献里的 shell `leftpanel/**` 更是整套 DOM 挂载。根入口样式要能覆盖异步挂载的节点（或这些节点显式带 `.dsh-ds`），不能只在首次挂载时处理。
- **SVG / iframe**：SVG 由 `currentColor` 继承文字色为主；iframe 内容（archify-projects）是独立文档，设计 token 不跨边界，属于「少碰」清单，需在逐页核对时确认外框样式即可。
- **加载/失败态**：强信号集中在 `role="alert"/"status"`、`aria-busy` 与少数状态变量；阶段 2 要检查空态/错误态/加载态的底色与文字色（这些态常由 class 切换，弱信号需人工确认）。
- **样式注入**：页面文件内 4 处、非页面模块级 15 处（明细见各页与第 3 节）。页面/外壳自注入的 `<style data-plugin=...>` / `<style data-dsh-...>` 与设计系统样式是两条生命周期；设计系统基础样式由根入口常驻后，这些自注入样式可以继续存在，但要核对加载顺序与具体性（尤其在 `.ds-*` 与页面自有 class 同名时）。
