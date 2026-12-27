# 设计系统重构 · 进度台账

方案：[`docs/plan/dsh-design-system.md`](../dsh-design-system.md)（2026-12-26 通过）。
任务书在 `briefs/`。状态说明：待派 / 开发中 / 待验收 / 已验收 / 退回。

分工：方案、决策、验收、合入由主会话（lead）做；分阶段实现由子代理并行做；
测试台与截图证据使用 3080 的 `dsh-dev` 容器。

## 测试台现状（2026-12-26 14:05 起）

- 3080 容器 `dsh-dev` 已由 lead 把 profile `web` 的 `dsh-harness` 依赖从
  `https://github.com/.../dsh-harness-v0.1.0/dsh-harness.tgz` 改为
  `link:/workspace/dsh-plugins/packages/dsh-harness`（容器内 `/workspace/dsh-plugins`
  是宿主本仓库的 rw 挂载）。备份：`/data/dsh/profiles/web/*.bak-20261226-before-link`。
- 本地构建：`node tools/harness-manifest/build.mjs`（约 0.5 s，落
  `packages/dsh-harness/lib` 与 `dist`）；容器 `dev.patch.yml` 的 `hmr` root 指向
  `/workspace/dsh-plugins/packages`，重建 `dist/client.js` 后页面热重载（失败可刷新）。
- 访问：cookie `~/.local/state/dsh-dev/cookies.txt`（Netscape 格式，`dsh-auth-*`），
  `~/Projects/dsh-docker/dev-url.sh --check`；`docker logs dsh-dev` 看启动日志和 token。
- 截图：仓库内 `playwright` + `/usr/bin/google-chrome-stable --no-sandbox`；最小示例
  `evidence/quick-shot.example.mjs`。
- 注意：容器日志里 `[dsh-horon] local runtime preparation failed` 是 Horon 数据目录的旧问题，
  与本次设计系统改造无关，不用处理。

## 分工与状态

| 任务书 | 内容 | 写入范围（互斥） | 状态 |
| --- | --- | --- | --- |
| `DSG0` | 测试台、阶段 0 盘点、失败用例（红）；后补 DSG0-fix（探针/按钮期望） | `tools/design/system/**`、`docs/plan/design-system/**` | 待验收（盘点+红基线已验；15:5x 阶段 1 后复跑发现测试台两处自身错误，task-7 修复中） |
| `DSG1` | 阶段 1 全局主题：轻量主题入口、主机换肤、设置项、作用域样式、生命周期 | `libs/ui/**`、`packages/dsh-harness/src/client/**`、`packages/dsh-harness/package.json`、`modules/shell/src/client/**`、`modules/shell/module.json`、`modules/shell/test/**`、`tools/contract-guard/identifiers.json` | 已完成（lead 接管收尾：`THEME.md` + `evidence/theme/verify/**` 65/65 绿；stage0 3/3 绿） |
| `DSG2` | 阶段 2 地基：`libs/ui-react` 共享生产组件库 + 51 项契约标注 | `libs/ui-react/**`、`tools/design/lib/contracts.mjs`（LIB_PROJECTS） | 已完成（uikit：43 ready/8 planned，README/CONTRACTS/UIKIT.md，`ui-react:verify` 5 tasks 绿，边界/类型/lint 绿） |
| `DSG3` | 阶段 3 资料库：上游固定源码融合、检索、只读库 + 用户数据、宿主服务、许可 | `modules/shell/src/host/design-library*`、`modules/shell/src/host/index.ts`（仅追加）、`modules/shell/assets/design-library/**`、`tools/harness-manifest/assets.mjs`、`modules/shell/test/design-library*`、`docs/plan/design-system/UPSTREAM-MAP.md` | 已完成（upstream：974 详情+检索+10 子路由+`design_library` 工具；`node --test modules/shell/test` 128/128） |
| `DSG4` | 阶段 2 试点：插件更新 + 凭证库迁移共享组件 | `modules/distribution/**`、`modules/credentials/**`、`PILOT.md`、`evidence/pilot/**` | 已完成（pilot：84 截图 / 1470 检查全过；credentials 175、distribution 59；删 `Modal.tsx`；共享块 `client.src.js` 34 KB） |
| `DSG5` | 阶段 3 设计页四视图 + 资料库 UI + 沙箱预览 + 个人条目管理 | `modules/shell/src/client/**`（设计页/design 子目录）、`modules/shell/test/**`、`tools/design/system/**`、`DESIGN-PAGE.md`、`evidence/design-page/**` | 已完成（designpage：四视图 + 资料库/沙箱/个人条目；`modules/shell/test` 161/161；verify 197/197、24 截图；修宿主信封解包 bug） |
| `DSG6` | 阶段 4 全量迁移（12 页 + 非页面贡献） | 按模块 4 个互斥代理：`context-domains`、`archify`、`memory`、`shell` | 已完成（四模块全部 complete：context 167 / archify 18+255 vitest / memory 450 / shell 168；lint 全仓 0；K13 72/72 硬断言、visual 5316 断言 0 失败） |
| `DSG7` | 阶段 5 持续约束：检查器/矩阵/K13/规则 | `tools/design/**`（除 `system/**`）、`design/lint-*.json`、`packages/dsh-harness/tests/pages/**`、`dsh-design` skill、`libs/{ui,ui-react}/README.md`、`CONSTRAINTS.md`、`evidence/constraints/**` | 已完成（guard：入口级豁免；lint 0/201；K13 35 passed/6.0m 72/72 + 0 缺口；visual 72 张/5316 断言/0 失败/缺口 180；tests 162；CONSTRAINTS.md） |

## 后续波次

- 波次 2：阶段 2 试点迁移（pilot 进行中）；阶段 3 设计页四视图（designpage 进行中）。
- 波次 3：阶段 4 全量迁移（DSG6：context-domains / archify / memory / shell 四个代理进行中）。
- 波次 3：阶段 4 全量迁移与阶段 5 持续约束均已完成（K13 `PENDING_MIGRATION = []`、72/72 硬断言；lint 0；visual 0 失败）。

## 已验收记录

### 阶段 0 基线（2026-12-26 15:00 左右，lead 独立复跑）

- 命令：`node tools/design/system/run-cases.mjs --out /tmp/lead-stage0`（对当前 14:30 构建，
  `git HEAD=5df8818`，`dist/client.js` sha256 前缀 `e92f26759d91b830`）。
- 结果：**退出码 1，passedCount=0 / failedCount=3**；三条用例失败断言数分别为
  `business-page-direct` 14、`leave-design-system-page` 14、`host-theme-not-applied` 12，
  与 `evidence/stage0/summary.json` 一致。证据：`evidence/stage0/<case>/result.json` + 截图。
- 盘点：`INVENTORY.md`（12 页 / 6 模块 / 80 页面浏览器文件 / 45 非页面贡献；12/12 页有根标记与 `.dsh-ds`）。
  机器可读：`inventory.json`。环境记录：`TESTBED.md`。
- 说明：`STAGE0.md` 记录 run1/run2 两次结果一致。此基线用于阶段 1/3 完成后同命令复跑（应 3/3 绿）。

### 阶段 0-fix 复跑（2026-12-26 16:03，stage0 task-7）

- 命令：`node tools/design/system/run-cases.mjs --out docs/plan/design-system/evidence/stage0/after-stage1`
  → **exit 0，3/3 绿**（business 17/17、leave 18/20+2 evidence、host 14/14），16:02/16:04/16:11 三次一致。
- 修法：`probePage(page,{selectors,scaleVars})` 把 `scaleVars` 只并入 `page.vars`（根），
  `ROLE_VARS`/`elements[].vars`/`HOST_VARS` 不动；`design-data.mjs` 新增 `expectedComponent(designId,componentId,size)`
  按 recipes 解析期望（stone button md → 999px/11px/28px/padx 32px）；检查项数量/ID 未变，未弱化断言。
- 关键绿值：根 `--bg #fcfcfb`、`--text #1d1c1a`；`.ds-btn` 999px/11px/28px/rgb(29,28,26)；离开后
  `style[data-dsh-design-base]` 仍在（130097 字符）；冷启动 paper 宿主 `--dsw-alias-bg-base #f6f1e8`、
  `--dsw-alias-border-l1 #e2d9ca`、`--dsw-radius-panel 26px`。旧红基线保留在 `evidence/stage0/` 根。
- 自证：临时摘掉基础样式后根变量全空、`.ds-btn` 回 0px/13.33px/25px，说明断言能拦住「缺样式」。

### 阶段 1 全局主题（2026-12-26 16:14，lead 接管 theme 收尾）

- `docs/plan/design-system/evidence/theme/verify-stage1.mjs` → **PASS 65/65**，报告
  `evidence/theme/verify/report.json`，9 张截图 `evidence/theme/verify/*.png`；命令与逐场景实测值见 `THEME.md` §四。
- 覆盖：初始 stone/light；设置 → 通用三卡与状态行；点纸本（存储/`html[data-ds-design]`/`.dsh-ds` 令牌/宿主
  `--dsw-*`/`.ds-btn` 计算样式）；宿主切深色（设计不变、明暗跟随、`--bg #1e1c19`）；跨窗口（第二窗口跟随、
  第二窗口切 stone 第一窗口同步且设置弹窗仍开）；首页草稿保留；设置弹窗滚动位置 240→240；业务页直达
  （不经设计页，paper 令牌与按钮正确）；进设计页→离开（页样式卸载、基础样式与业务页样式不变）；
  body 下 `.ds-btn` 不吃 kit、`.dsh-ds` 内吃 kit；全程无 console error。
- 测试：`node --test modules/shell/test` 142/142、`packages/dsh-harness/test` 30/30、
  `mod-shell:verify`/`ui:verify`/`contract-guard:verify` 绿；入口 `dist/client.js` 494299 B、sha16 `962a1bfdf5ccfc33`。
- 未在 3080 实测的两条（由 `shell.theme.test.mjs` 单测覆盖）：缺 `theme` 服务时「仅插件内生效」；
  根行卸载/重装清理。风险低，已写进 `THEME.md` §六。

### 阶段 2 地基 libs/ui-react（2026-12-26 15:2x，uikit task-3）

- 43 ready / 8 planned 契约（`src/contracts.json`）；7 个组件测试文件 73 vitest + 19 node tests；
  `pnpm -s nx run ui-react:verify` 5 tasks 绿、`workspace-tools:boundaries` 绿；`UI_REACT_CSS` 86 条选择器
  全部限域 `.dsh-ds`、动画 `dsh-ds-*`、`index.ts` 不导出 styles；portal 根带 `.dsh-ds[data-ds-portal]`。
  文档：`libs/ui-react/{README,CONTRACTS}.md`、`docs/plan/design-system/UIKIT.md`。

### 阶段 3 资料库宿主侧（2026-12-26 15:1x，upstream task-4）

- 974 详情+索引+同义词+guide（`modules/shell/design-library/`，979 文件约 12 MB，构建落点
  `lib/modules/shell/assets/design-library/`）；宿主路由 `/api/harness/design-library`（auth required，10 子路由）；
  工具 `design_library`（10 action）；用户数据 `$DSH_HOME/design-library/records/<id>.json`（version 1/0600/原子写/
  revision 乐观并发）；旧库导入 `$DSH_HOME/storages/ui-design-pro/`；`node --test modules/shell/test` 128/128；
  contract-guard 新增 4 条 immutable；`UPSTREAM-MAP.md`、`evidence/library/**`。删除语义=tombstone（见决策记录）。

### 阶段 2 试点（2026-12-26 17:11，pilot task-6）

- 两页迁移：`modules/distribution`（插件更新）、`modules/credentials`（凭证库）。`credentials/src/client/styles.ts`
  12027→3786 B（−68.5%，`--dsw-alias-*` 清零）；删重复皮肤与 `credentials/src/client/Modal.tsx`（106 行）。
- 共享块：两页共用 ui-react → tsdown 拆 `dist/client.src.js`（34 320 B，require `react`/`react/jsx-runtime`/`react-dom`/
  `@deepseek-ai/dsh-client-ui-primitives`）；页面块 `deps: ['./client.src.js']`，无第二份 React。3080 每会话
  `client.src.js` + 两页面块均 200、console error 0；K13 `first-screen.json` 记入 `sharedClientChunks`。
- 测试：credentials 175 pass（新增 4 条：删除确认焦点恢复、`aria-invalid`+`aria-describedby`+`role=alert`、
  提交中 disabled+Esc 被拦、Dialog `aria-modal`+`aria-labelledby`）；distribution 59 pass（重写失败→共享 Alert+重试）；
  `mod-credentials:verify`、`mod-distribution:verify`、`lint:design`×2、`contract-guard:verify` 绿。
- 3080 证据：`evidence/pilot/{capture.mjs,result.json,screens/<design>-<mode>/*.png}` —— **84 张截图 / 1470 项检查 /
  0 失败**（stone/mist/paper × 浅/深 × 14 状态）；深色用 `body[data-ds-dark-theme]` 模拟，mock 只在 `page.route`。
- 交接缺口（详见 `PILOT.md` §7，交 uikit/theme 后续）：`Tabs` 无 tab id、`ConfirmDialog` 无错误槽、`Table` 无行/单元格钩子、
  无共享 PageHeader、`StatusAlert` 无 dismiss 约定、`Field` 要求单元素子节点且 hint/error 互斥。
- 非本任务：`lint:boundaries` 当时报 3 条在 `packages/dsh-harness/tests/pages/{matrix-targets,pages.spec}.mjs`（guard 的
  K13 文件，17:12 复跑已不报，属编辑中瞬时失败；后续以 `pnpm run lint:boundaries` 复跑为准）。

## 决策记录

- 2026-12-26：宿主主题覆盖 source 固定用 `dsh-harness`，不计入对外契约。
- 2026-12-26：`theme` 服务不进 `CLIENT_INJECT` 硬依赖，用 `ctx.inject(['theme'], ...)`
  延迟注入；缺失时业务页仍能启动，只显示「仅插件内生效」。
- 2026-12-26：任何代理不得重刷 `tools/design` 历史基线来把新增违规放过去。
- 2026-12-26：`modules/<id>` 的资产源在**模块根**（`modules/shell/design-library/`、`modules/shell/skills/`），
  不是 `modules/<id>/assets/`；构建时拷到 `lib/modules/<id>/assets/`。DSG3 资产按此落位。
- 2026-12-26：`UI_REACT_CSS`（kit 缺少的 `.ds-alert/.ds-empty/.ds-drawer/.ds-table/...`）由 uikit 在
  `@dsh-harness/ui-react/styles` 维护并自行限域到 `.dsh-ds`、动画名 `dsh-ds-*`；根入口（shell install）
  只 import 这份纯字符串并入常驻 `<style data-dsh-design-base>`。`index.ts` 不 re-export styles，
  避免入口与页面共享模块（`entry.test` 入口只 require react）。
- 2026-12-26：ui-react 的 portaled 浮层（Dialog/Drawer/…）根必须带 `.dsh-ds`（kit 与 token 限定在
  `.dsh-ds` 子树；`html[data-ds-design]` 上的设计切换对 body 下 portal 同样生效）。
- 2026-12-26：`DSG0` 的 `run-cases` 三条用例在阶段 1 后应转绿；首次复跑 1/3 绿，
  `host-theme-not-applied` 已绿；另两案的 5 条失败经 lead 实测定位为**测试台自身错误**：
  `probePage` 的 page-root 只读 `ROLE_VARS`（漏阶梯变量 `--fs-*`/`--sp-*`），且用例把 `.ds-btn`
  期望写成通用阶梯 `--r-sm`/`--fs-xs`，而 stone 的 `recipes.button.md` 是 pill/2xs/md，
  kit 实际输出 999px/11px 才是对的。由 stage0 修 task-7（改期望助手与探针，不放宽断言）。
- 2026-12-26：`no-shared-override`（业务 CSS 不局部覆盖 `.ds-*` 共享控件、不局部重定义角色/阶梯变量）
  加入 `libs/ui/design/ui-spec.json` 的 rules 与 `tools/design/lib/contracts.mjs` 的 `RULES`。
- 2026-12-26：设计资料库无 restore 路由；内置条目删除=同 id tombstone 隐藏，恢复=同 id 再 create；
  DSG5 的「可恢复」按此实现（页面可在删除后当次会话用保留详情撤销）。
- 2026-12-26：入口级常驻贡献（从 `modules/*/src/client/install.ts` 静态闭包可达、非页面组件、打进
  `dist/client.js` 的文件，如 context-domains 的 `SkillDock/SkillPresetHeroOption/kit/SkillReaderModal`、
  memory 的 `kit/{atoms,result}`）**豁免 `no-custom-component`**：入口块只能 require react/react/jsx-runtime
  （冻结），不能 import ui-react；原生元素 + `.ds-*` kit 类即共享外观。由 guard 实现
  `tools/design/lib/entry-contributions.mjs`（树派生闭包 − module.json pages）；`.dsh-ds` kit 与
  `no-shared-override` 不豁免；页面块不豁免。不用 `lint-allow.json` 逐条放行。
- 2026-12-26：`dsg-set-*`/设计页自有 UI 用 `.dsg-*` 前缀，不覆盖 `.ds-*`，不触发 `no-shared-override`。
- 2026-12-26：K13 矩阵对阶段 4 未迁移页只硬断言「迁移无关事实」（根 `.dsh-ds`、html 设计、body 明暗、
  根/宿主 token、无错误），组件级代表元素差异记 `pendingMigrationGaps`；逐页迁移后从
  `packages/dsh-harness/tests/pages/matrix-targets.mjs` 的 `PENDING_MIGRATION` 摘除即升级为硬断言；
  不重录基线把错值记成期望。当前 `pendingMigration` 9 页（阶段 4 清）。
- 2026-12-26：guard 的 K13 页面选择器改用稳定锚 `[data-harness-page="<module>:<key>"]`（不再依赖
  `.dap-page` 等页面私有类名）；`baseline.json` 重录锚点与 `module` 字段，`allowedFailures` 保持 `[]`。

### 阶段 3 设计页四视图 + 资料库 UI（2026-12-26 18:47，designpage task-8）

- 四视图：主题（复用 `THEME_BRIDGE_KEY` 的选择器/快照/文案、局部试色只影响预览容器、「应用到 DSH」才 `select(id)`、
  读真实 token 展示角色/字号/圆角/间距/控件高度、明暗说明）、组件（51 项契约同源 `contracts.json`、可切设计/尺寸/
  状态、真实 Dialog/Drawer 焦点/Esc、切主题不关弹窗）、设计库（974 条只读 + 个人条目增改删/冲突/撤销/401/503、
  检索/标签/分页/详情按需、沙箱 iframe `sandbox="allow-scripts"` 无 same-origin + 限制性 CSP + 无网络断言）、
  规范与检查（`ui-spec.json` + usage 生成物）。usage/catalog 生成器：`inventory.mjs --write-usage` + `--check` 接入测试。
- **修的真实 bug**：资料库客户端原假设响应扁平 `{ok:true,...}`，真实宿主信封是 `{ok:true,value}`，3080 上打开
  设计库会 `undefined.map` 崩；已改 `design/api.ts` 解包 `value` 并兼容平铺，jsdom 假资料库对齐宿主信封与冲突文案。
- 结果：`node --test modules/shell/test` 161/161；`mod-shell:verify` 退出 0；`lint:design` 0 违规；
  `run-cases.mjs --out /tmp/dsg5-cases` 3/3；`inventory --check` 0；`evidence/design-page/verify.mjs` **197/197、
  24 截图、fingerprintStable**，报告 `evidence/design-page/verify/report.json`、`CHECK.md`、`DESIGN-PAGE.md`。
- 3080 关键证据：首屏 0 个资料库请求；首次进设计库只 1 个 `/list?offset=0&limit=24`；三设计×浅深 roles 一致；
  沙箱 `origin null`、localStorage/top 抛 SecurityError、fetch 被 CSP 拦、`window.open null`、外部请求/弹窗 0、
  主框架未跳转；503→无旧 iframe+重试恢复；真实无凭据 `POST /create`→401 且表单保留草稿；更新 409 保留草稿、
  重试成功、放弃不改库；删除 409、删除→撤销同 id（rev+2）；清理后 `userRecords 0`、`visibleTotal 974`。
- 遗留（见 `DESIGN-PAGE.md` §八）：`/import` 旧库无页面入口（宿主+工具可用）；401/409/503 页面行为为 HTTP 边界伪造
  （真实 401 另测）；宿主 CSP 含 Chromium 不支持的 `navigate-to`；390 无横向溢出自动断言；清理后宿主内存
  `deletions` 暂记 1（重启归零）。

### 阶段 4 全量迁移（2026-12-26 19:1x–20:37，migrate-context / migrate-archify / migrate-memory / migrate-shell）

| 模块 | 结果 | 证据与文档 |
| --- | --- | --- |
| context-domains（task-9） | 两页 + 编辑器迁 ui-react（Button/IconButton/Chip/Select/Switch/Input/Field/Checkbox/Card/Badge/StatusAlert/EmptyState/Skeleton）；删 `Switch.tsx`；`styles.ts` 重写为 166 行布局-only（无 hex/无 `--dsw-alias-*`）；入口级 4 文件（install/SkillDock/SkillPresetHeroOption/kit/SkillReaderModal）保留原生+`.ds-*`，`kit/focus.ts` 补焦点/Esc/`aria-labelledby`；`node --test modules/context-domains/test` **167/167**；`mod-context-domains:verify` 绿；lint 0；entry 14/14；contract-guard 绿 | `MIGRATION-CONTEXT-DOMAINS.md`；`evidence/migrate-context-domains/{capture.mjs,result.json,72 PNG}`（1320 检查 0 失败） |
| archify（task-10） | 页面/面板迁 ui-react（Dialog/Button/Field/Input/Select/Textarea/Chip/SegmentedControl/Tabs/Card/Badge/EmptyState/StatusAlert/Progress/Spinner/IconButton/StatusDot）；`styles.ts` 21609→13394 B，`--dsw-alias-*` 136→0，`.dap-*` 自造皮肤 15 选择器清零；新增 `preview-theme.ts`（经模板新出口 `Archify.theme.apply` 注入角色变量 `style[data-dsh-preview-theme]`，不动 `data-preset`、不传 `embed=1`，旧产物只翻 `data-theme`）；`template.html` 仅 1 行；资产计数不变；`mod-archify:verify` 绿（vitest 255/21 文件、node 18）；lint 0；contract-guard/manifest:check 绿 | `MIGRATION-ARCHIFY.md`；`evidence/migrate-archify/{capture.mjs,result.json,50 PNG}`（840 检查 0 失败） |
| memory（task-11） | 六页改 ui-react；`styles.ts` 15278→12609 B；`--dsw-alias-*` 清零；删旧皮肤（保留 `.dshhw-*` DOM 钩子）；入口 kit 原子保留原生+`.ds-*`；`client.atoms.js`/`client.result.js` 为独立块（deps 登记），入口仍只 require react/react/jsx-runtime；`node --test modules/memory/test` **450 pass**（原 445+5 a11y）；`mod-memory:verify` 绿；lint 0；entry 14/14；bundle 4/4 | `MIGRATION-MEMORY.md`；`evidence/migrate-memory/{capture.mjs,result.json,78 PNG}`（1470 检查 0 失败，API 全走 mock，未读写真实 `~/.horon`） |
| shell（task-12） | 驾驶舱 `CockpitPanel.tsx`+`cockpit/styles.ts`、左侧面板 `leftpanel/{behavior.ts(新),collection-card,collection-row,collection,constants,settings,styles}.ts` 改 `.ds-*` kit 类 + 角色/阶梯变量，删 `.dwc-*`/`.lp-*` 重复皮肤；`mount.ts`/`state.ts`/`install.ts` 未动（`installTheme` 仍首位）；**入口约束实测**：cockpit/leftpanel/install 闭包不 import `@dsh-harness/ui-react`（否则入口拆公共块、破「首屏只取 react」），行为用本地 `leftpanel/behavior.ts` + `CockpitPanel` 键盘（与 `ui-react/behavior` 语义对齐，文档 §0/§10.1 记明）；**修真 bug**：浮层卡片挂 body、kit `.ds-menu` 是后代选择器（`.dsh-ds .ds-menu`），同元素兼挂不匹配→无表面，改外层 `.lp-fly.dsh-ds` + 内层 `.lp-fly-menu.ds-menu`；`node --test modules/shell/test` **168/168**（+7 交互/结构测试）；`mod-shell:verify` 绿；lint 0；entry 14/14；`inventory --check` 0 | `MIGRATION-SHELL.md`；`evidence/migrate-shell/{capture.mjs,result.json,65 PNG}`（1505 检查 0 失败，route mock，未读写真实 `left-panel.json`） |

- 共享层既有不一致（archify 报，非本次引入）：kit `.ds-dialog` 圆角取 `--r-lg`（14px），`ui-spec.json` dialog 配方写 `--r-md`（10px）；证据按 kit 实际值断言并记入 result.json notes，待 libs/ui 侧统一。
- 迁移代理报的 ui-react/入口缺口（未自造，交后续）：`StatusAlert` 不透传 id；`Chip` 只支持 `aria-pressed`；`EmptyState` 固定 `role=status`；`Skeleton` block 64px 需布局钩子；`Badge` 无 small 尺寸；入口块无法复用宿主 `useModalLayer`（本地 `focus.ts` 语义重复 ~40 行）；`Tabs` 无 tab id；`ConfirmDialog` 无错误槽；`Table` 无行/单元格钩子；无共享 PageHeader。
- shell 遗留（`MIGRATION-SHELL.md` §10，11 条）：入口不能用 `ui-react/behavior`（换本地）；`aria-modal` 无遮罩（悬停不抢焦点为旧行为）；`collection.ts` 卡 399 行；卡片列含已隐藏面板（旧行为）；`ds-btn--sm` 在 stone 为 36px 配方；menu 圆角按 `--ds-menu-radius`；`ds-alert/empty/kbd` 来自 ui-react 补充样式；证据为 route mock。
- 集成侧 lead 已处理：`generated/{usage,catalog}.ts` 因其他模块迁移改了组件用量而过期 → 重生成（`--write-usage/--write-catalog`，`--check` exit 0，`shell.design-page.test.mjs` 10/10）。
- guard 收尾已完成（21:0x）：`matrix-targets.mjs` `PENDING_MIGRATION=[]` + 12 页 `PAGE_ELEMENT_REQUIREMENTS` → K13 硬断言；`design-library-503` 升级（详见下文）；复跑结果见「阶段 5」与「集成验收」。

### 阶段 5 持续约束（2026-12-26 18:0x 初版，21:0x 终版，guard task-5）

- 检查器：`tools/design/lib/entry-contributions.mjs`（入口级贡献豁免，见决策）；AST/JSX/createElement/DOM/SVG
  提取；新规则 `no-shared-override` 等；`tools/design/test` 162 passed；`tests` 证据
  `evidence/constraints/tests/design-tests.txt`。
- lint 轨迹：18:0x **97 / 199 文件**（cc 94 + override 3；archify 42 / context-domains 25 / memory 30；inline 0；fixable 0；
  `baseline --check` exit 1）→ 阶段 4 迁移清零 → 21:0x **0 / 201 文件**；`baseline --check` exit 0（基线 `{}`、allow 空，
  未 `update`）；`docs/constraints-debt.md`（97→0 轨迹）；`CONSTRAINTS.md` 全量重写；证据
  `evidence/constraints/lint/{report.md,lint-after.json,baseline-check.txt,entries.txt}`。
- K13 终版（20:5x 复跑，日志 `/tmp/k13-guard-rerun2.log`）：**35 passed / 0 failed / 6.0m**；矩阵 **72/72**、
  `PENDING_MIGRATION = []`；12 探针 → 864 条代表元素记录（命中 324/缺 540）；`PAGE_ELEMENT_REQUIREMENTS`
  12/12 页、每组合 46 条（共 276 条）**缺 0**；9 行为场景、2 首屏（design 53 请求 / business 54 / 资料库 **0** 条）；
  `design-library-503` 新断言全过（首屏资料库 0 → 切设计库 1 条 `/list?offset=0&limit=24` → 503「列表读取失败」+
  重试恢复 24 行/「共 974 条匹配 / 库内 974 条 · 第 1 / 41 页」→ 预览 iframe 起后 `/preview` 503 旧 iframe 移除+
  重试恢复）；`skippedHostTokens` 18、`overflows []`；证据 `evidence/constraints/k13/**`。
  条件：Horon 运行时由 `assemble-horon.mjs` 生成（gitignored）、自起 13187、约 6 分钟、勿并发。
- K13 口径修正（非产品缺口、非放宽）：`horon-dissection` required `button` 曾 0——「解剖」按钮空库下 `disabled`
  （`DissectionPage.tsx:308`），clean 过滤排除 `:disabled`；required 改按**匹配元素总数 `matching`** 计（含 disabled/
  状态类），recipe 样式断言仍只对 clean 元素生效并另记 `clean`。
- visual 终版（80.0s）：**72/72 张、5316 断言 0 失败、缺口 180**（240→180，每组合 30 且 6 组合一致）、
  `pageErrors 0`、`consoleErrors 0`、`targetsDrift ok`、exit 0；剩余缺口 = 该页首屏本来没有该控件
  （select 48 / card 48 / input 30 / badge 30 / button-primary 24；设计页 `.ds-select` 在隐藏面板）。
  工具修复：`visual/lib/session.mjs`「切页后等首屏内容」原先在整份文档找代表元素，shell 迁移后驾驶舱
  `.ds-tabs__tab` 立刻满足 → `plugin-updater` 4/6 组合误记 6 缺口（首跑 192）；改为只在当前页面根内等。
  证据 `evidence/constraints/visual/**`。
- 边界：`packages/dsh-harness/tests/pages/**` 内相对 import 改动态 import（boundaries 绿）；`install-targets.mjs`
  PROJECTS 加 `libs/ui-react`。
- 集成侧：`node libs/dsh-api/scripts/inventory.mjs --write` 已由 lead 重生成（新增 `theme` inject / `theme/change`
  event；`dsh-api:verify` 已绿）。
- 静态（20:5x 全绿）：`lint --all --json` 0 条/201 文件；`entries --check` 12/12；`tokens audit` exit 0（66/66，
  0 err/7 warn）；`install-targets --check` 8/8；`pages-check` 12 页一致；`node --test tools/design/test` 162 passed；
  `pnpm run lint:boundaries` exit 0。
- 真实遗留（不属本阶段修）：①`ArchifyPage.tsx:10` 注释还写「K13 用 `.dap-page`」（已过时，模块源码未改）；
  ②visual 缺口 180 是覆盖观察、不失败；③adoption 报 archify 0/1 页 = 薄包装 `ArchifyPage.tsx` 的启发式下限
  （本体 `page.tsx` 已迁移、K13 硬断言）；④K13 required 只钉空库默认态，数据驱动元素由 `evidence/migrate-*/result.json` 覆盖。

### 集成验收（2026-12-26 20:33–21:05，lead）

- 构建：`TMPDIR=~/.cache/tmp node tools/harness-manifest/build.mjs` → `lib/index.js` + 7 行入口；`dist` 32 文件 4.97 MB；
  入口 `client.js` **485113 B**（sha256 前 16 `7c2a7b8cd708e401`，20:33）；块：12 页面块 + `client.src.js` 54593 B +
  `client.atoms.js` 4231 B + `client.result.js` 2189 B；资产 1166 文件。
- 产物不变量（lead 自查）：入口 require 只 `react` + `react/jsx-runtime`；页面块 require 只宿主表模块 +
  `./client.src.js`/`./client.atoms.js`/`./client.result.js`；无第二份 React 实现；`entry.test` 14/14。
- 测试（lead 重跑）：`modules/shell` 168/168、`modules/distribution` 59/59、`modules/credentials` 175/175、
  `modules/context-domains` 167/167、`modules/archify` 18/18（+ `mod-archify:test` vitest 255）、`modules/memory` 450/450、
  `packages/dsh-harness/test` 30/30、`tools/harness-manifest/test` 21/21、`libs/ui/test` 18/18、`libs/kernel/test` 121/121、
  `tools/design/test` 162/162。
- `NODE_ENV=test pnpm -s nx run-many -t verify --skip-nx-cache` → **13 projects / 34 tasks 全绿**（含
  `dsh-api:verify`、`ui-react:verify`、`mod-*:verify`、`contract-guard:verify`、`workspace-tools:pages`、`tools:test`）。
- `pnpm run verify`（含 `lint:design`、`baseline --check`、`tokens audit`、`workspace-tools:tracer`）→ 退出 0。
- 3080 验收：`node tools/design/system/run-cases.mjs --out /tmp/lead-cases` → **3/3 通过**（business-page-direct 17/17、
  leave-design-system-page 20 项 0 失败、host-theme-not-applied）；`system/inventory.mjs --check` exit 0；
  重建后 `generated/{usage,catalog}.ts` 重生成（因三模块迁移改了组件用量），`shell.design-page.test.mjs` 10/10。
- 3080 视觉目视（lead）：设计页四视图、memory 图谱 paper-light、archify 工作台 paper-light（内嵌预览随宿主设计）
  与 pilot/迁移证据截图核对无异常。
- 证据：`evidence/{theme,stage0,pilot,design-page,constraints,migrate-*}/**` 全部在盘；`design/lint-baseline.json` 仍 `{}`、`lint-allow.json` 空。
- 未 commit（用户要求）；工作树 147 M / 61 ?? / 2 D；`docs/horon/**`（含新 `agent/`、`design/library.md`、
  `design/ui-react.md`、`plugins/leftpanel.md`）为**非本任务**的并行改动，本任务未触碰、未回退。
