# K13 证据摘要（2026-12-26 20:39–20:46 完整重跑）

- 命令：`cd packages/dsh-harness && pnpm exec playwright test`（单 worker，未用 `--workers`；端口 13187；`DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-k13/home`；只装 `dsh-harness`）。日志 `/tmp/k13-guard-rerun2.log`。
- 结果：**35 passed / 0 failed，6.0m**（Playwright 输出；17 旧用例 + 6 矩阵 + 1 汇总 + 9 行为 + 2 首屏）。
- 分段耗时：矩阵 6 项 15.6–16.0s（合计约 94.9s）+ 汇总 12ms；行为 9 项合计约 118.3s（明暗 8.4s、冷启动 8.4s、离开设计页 9.0s、跨窗口 23.4s、弹窗内切 27.7s、键盘 8.8s、窄面板 14.4s、第三方 8.5s、503 9.7s）；首屏 8.7s + 8.7s；旧 17 项约 2m。
- 环境：`dsh-web` 隔离实例 + 本地 Horon 运行时（`modules/memory/horon-src`、`modules/memory/skills` 由 `assemble-horon.mjs --repo /tmp/horon-locked-99ae275` 组装，锁定 commit `99ae275`；缺它时 memory 页/宿主行准备失败）。K13 库是空的（`seedDatabase` 只建空库）、archify 无项目、context-domains 无预设。
- 基线：`tests/pages/baseline.json` 保持稳定锚（`[data-harness-page="…"]` + `module`，12 页；`allowedFailures: []` 保持）；**本轮未重录**；`design/lint-baseline.json` 保持 `{}`、`lint-allow.json` 仍空。

## 矩阵（12 页 × 3 设计 × 2 明暗 = 72 组合）

- `expectedCombos 72 / recordedCombos 72 / passedCombos 72`；designs `mist, paper, stone`，modes `light, dark`；失败组合 0。
- 硬断言：页根 `.dsh-ds` + `data-harness-page`、`html[data-ds-design]`、`body[data-ds-dark-theme]`、根 token 与 `expectedDesign()` 一致、宿主 `--dsw-*` 一致（**`skippedHostTokens` 18 个 `color-mix(...)` 跳过**，清单见 `matrix.json`）、无 console/未捕获/失败请求。
- 探针 12 个（`matrix-targets.mjs` 的 `REPRESENTATIVE_PROBES`）：button、button-primary、input、select、card、badge、chip、tabs-tab、list-item、switch、alert、checkbox。
  - 每个命中元素按 `expectedComponent(designId, componentId, size)` 现算 recipe 槽位（`ui-spec.json slots + designs/*.json recipes`）硬断言；`alert` 在 designs 无 recipe → 只做存在性；`checkbox` 探针指 `.ds-checkbox__box`（recipe 只有 radius）。
  - **阶段 4 已全部迁移**（`PENDING_MIGRATION = []`，结构保留）：12 页的命中元素全部是硬断言，没有「只记缺口」的待迁移分支。
  - 记录：12 探针 × 12 页 × 6 组合 = **864 条，命中 324 / 缺失 540**（每组合 54 / 90；`design-system` 12/12，其余 11 页部分命中，见下表）。
- 每页必需元素（`PAGE_ELEMENT_REQUIREMENTS`，12/12 页，**6 组合 276 条检查全过、缺失 0 条**）：`ready` 等数据回来（任一可见，8s 上限）→ 再量 `required`（探针名 → 最少命中数）；缺了即 `required-element` 硬失败并点名页 + 探针 + 期望/实际。命中数按**匹配元素总数**（`matching`，含 disabled/状态类）算，recipe 断言仍只对 clean 元素生效（`clean` 另记）。

| 页 key | 命中的探针（12 探针中） | required（最少命中） |
| --- | --- | --- |
| design-system | 全部 12 个 | button 1、button-primary 1、input 1、select 1、card 1、badge 1、chip 1、tabs-tab 1、list-item 1、switch 1 |
| archify-projects | button、button-primary | button 2、button-primary 1 |
| dsh-horon | button、button-primary、alert | button 1、button-primary 1、alert 1 |
| horon-graph | button、input、select、checkbox | input 1、select 2、checkbox 1、button 1 |
| horon-settings | button、button-primary、input、select、alert | input 5、select 3、button 3、alert 1 |
| credentials-vaultwarden | button、button-primary、input、badge、tabs-tab | button 1、button-primary 1、input 1、badge 1、tabs-tab 1 |
| horon-maintenance | button、button-primary、input、select、alert、checkbox | input 4、select 3、button 6、alert 1 |
| horon-review | button、button-primary、card、badge | button 2 |
| horon-dissection | input、select | input 2、select 1、button 1 |
| context-domains | button、input、badge、chip、switch | input 1、chip 5、switch 1、button 1、badge 2 |
| context-domains-presets | button、button-primary | button 1、button-primary 1 |
| plugin-updater | button、card、badge、alert | button 1、card 1、badge 1 |

- **`horon-dissection` 的 `button` 语义**（本轮口径修正）：空库下解剖页的「解剖」按钮无条件渲染但 `disabled: idInput.trim() === ''`（`DissectionPage.tsx:308`）；`CLEAN_ELEMENT_FILTER` 排除 `:disabled`，所以 `elements[button]` 是 `found:false / count:0 / matching:1 / statefulMatch:true`。required 按 `matching` 计 = 1（过），recipe 不拿 disabled 元素比样式。**不是产品缺口**；没有删 required、没有放宽 recipe、没有重录基线。
- 其他 11 页的 `matching > 0 且 clean = 0` 情况：0 条（只有解剖页 button 这 6 条 = 6 组合各 1）。
- `pendingMigration`：`pages: []`、`gaps: []`、`gapCount: 0`；`representativeElementGaps.noRepresentativeElements: []`（没有完全无代表元素的页）。
- 证据：`matrix.json`（1.58MB，72 组合全量 + `requiredElements`/`representativeElementGaps.detail`/`skippedHostTokens`）、`matrix/{mist,paper,stone}-{light,dark}.json`。

## 行为（9 场景，`behavior.json`，`recordedAt 2026-12-26T12:46:21Z`）

`system-color-scheme`、`cold-start-business-page`、`leave-design-page`、`cross-window-sync`、`theme-switch-in-dialog`、`keyboard`、`narrow-390px`、`third-party-token-override`、`design-library-503` 全部通过，0 未预期错误；与 `modules/shell/test/shell.theme.test.mjs` 单测互补。

- **`design-library-503`（本轮重写，已断言 503 错误态/重试/不残留旧 iframe）**：
  - 首屏（主题视图）资料库请求 **0 条**；切「设计库」恰发 1 条 `/api/harness/design-library/list?offset=0&limit=24`（不预取预览：`previewRequestsBeforePreviewClick: 0`）。
  - 注入 503（`text/plain` body `k13 induced design-library 503`）→「列表读取失败」+ 重试按钮 + 无 `[data-list-summary]`/`[data-list-scroll]`/iframe；放行重试恢复（`listRequestsAfterSwitch: 2`，**列表 24 行**，摘要「共 974 条匹配 / 库内 974 条 · 第 1 / 41 页」）。
  - 点首行 + `load-preview` → `iframe[data-preview-frame="sandbox"]`（`/get` 1 条）→ 预览翻 503 → **旧 iframe 从 DOM 移除** +「预览读取失败」+ 重试 → 放行重试 iframe 回来（`previewRequests: 3`）。
  - 设计页/业务页根与 token 正常（paper `--bg=#f6f1e8`、business `--text=#2a241c`）、无未捕获异常、无其它错误。
  - 放行集（如实记录）：`inducedFailuresFiltered 2`、`inducedConsoleErrorsFiltered 2`、`previewFrameConsoleFiltered 2`（预览 iframe 内第三方 demo HTML 的 `about:srcdoc` console error）。
- **`narrow-390px`**：`openPath` 为「先 1440 打开驾驶舱再缩到 390」（390 下宿主侧栏收成抽屉，集合行不可见）；硬断言 12 页根出现且可见、无 console error/未捕获异常/失败请求；**横向溢出如实记录不硬失败**：实测 `overflows: []`、`rootErrors: []`、`docScrollWidth` 最大 390 / `innerWidth` 390。
- 其余 7 场景断言要点见 `CONSTRAINTS.md` §3.1。

## 首屏网络（`first-screen.json`，paper，`recordedAt 2026-12-26T12:46:39Z`）

- `design-page`：**53** 请求；自身块 `client.DesignSystemPage.js`（`missingOwnChunk:false`）；`loadedOtherPageChunks []`；**`designLibrary []`、`detailRequests []`**（硬断言 `toEqual([])`）。
- `business-direct`：**54** 请求；自身块 `client.PluginUpdaterPage.js`；`loadedOtherPageChunks []`；设计页未挂载、资料库/详情请求均 0。
- 结论：按需分块成立，首屏不加载他页块、**不请求资料库接口**；切「设计库」后的列表/详情/预览/503 降级/重试由 `design-library-503` 行为场景覆盖。

## 本轮代码改动（`packages/dsh-harness/tests/pages/**`，在 guard 范围内）

- `matrix-targets.mjs`：`REPRESENTATIVE_PROBES` 12 条（新增 `alert`、`checkbox`）；`PENDING_MIGRATION = []`（保留结构与 `matrixPendingMigration` 导出；注释说明以后新未迁移页登记）；`PAGE_ELEMENT_REQUIREMENTS` 12/12 页（`required` 按 K13 空库默认渲染状态；数据驱动元素不进 required，由 `evidence/migrate-*/result.json` 与模块测试覆盖）。required 命中数按 `matching`（匹配总数，含 disabled/状态类）计；`ready` 反向等待数据。
- `pages.spec.mjs`：矩阵每页先切到页面，等 `ready` 合并选择器任一见（8s 上限）+ 移到鼠标静置 450ms 后再量；required 缺失硬失败（`required-element`）；`combos[].requirements` 记录 `{requiredElements:[{name,expectedMin,matching,clean,pass}]}`；汇总断言 `pendingPages === []`、`pendingGaps === []`、`requirementMisses === 0`；`design-library-503` 行为场景重写（标题与断言见上）；首屏网络资料库断言 `toEqual([])`；`readMatrixSnapshot` 增 `matching`（clean 过滤前总数）。
- `README.md`：根选择器表改为 `[data-harness-page="<模块>:<页>"]`；加「设计系统矩阵与行为场景（K13）」章节（hard 断言口径、required 口径含 `matching` 语义、503 场景、首屏网络）。
- 未改：`modules/*/src/**`、`libs/**`、`baseline.json`、`design/lint-baseline.json`、`design/lint-allow.json`、`tools/design/system/**`；未跑 `tools/harness-manifest/build.mjs`。

## 环境与验证

- K13 运行所需：Horon 运行时（见上）已组装；本轮与其它 3080/13187 测试无并发。
- 相邻门禁（20:5x）：`pnpm run lint:boundaries` exit 0（11.6s）；`node tools/design/cli.mjs entries --check` 12/12；`node tools/harness-manifest/pages-check.mjs` 12 页一致。
- 证据清理：K13 成功后自动清理临时目录；端口 13187 已空闲（`ss -ltnp | grep 13187` 为空）。
