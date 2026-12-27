# 阶段 3 · 设计系统页四视图 + 设计资料库 + 沙箱预览（DSG5）实现与验证

> 状态（2026-12-26 18:55 CST）：**实现已落盘并通过 3080 端到端核对**。
> `verify.mjs` 197/197 检查全绿，24 张截图在 `evidence/design-page/verify/`；`node --test modules/shell/test`
> 161/161；`pnpm -s nx run mod-shell:verify` 退出 0；`lint:design` 基线 0 违规；
> `run-cases.mjs --out /tmp/dsg5-cases` 3/3（stage0 回归未破）。
> 方案依据：`docs/plan/dsh-design-system.md` 阶段 3；任务书：`briefs/DSG5.md`；
> 前置：`THEME.md`（阶段 1）、`UIKIT.md`（阶段 2）、`UPSTREAM-MAP.md`（资料库服务）。

## 一、这一阶段改变了什么

`modules/shell` 的「设计系统」页从单页陈列升级为**四视图**（主题 / 组件 / 设计库 / 规范与检查），
页面 key `design-system`、标签「设计系统」、order 5、根 `.dsh-ds.dsg-root[data-dsh-design-system]`
与 `data-harness-page="shell:design-system"` 全部保留。四个视图**一次渲染、用 `hidden` 切换**，
切走再切回保留列表筛选、选中项、表单草稿、组件示例的尺寸/状态与打开的对话框。
设计页只装自己的外壳样式（`data-dsh-design-system-page`，离开即卸载），不再注入全局 kit；
基础样式与主题状态仍由根入口（阶段 1）负责。

页面是**按需块** `dist/client.DesignSystemPage.js`（283,690 B）：只 `require("react")`、
`require("react/jsx-runtime")` 与包内共享块 `./client.src.js`（共享块再 require 宿主
`react` / `react-dom` / `@deepseek-ai/dsh-client-ui-primitives`），**不内联第二份 React**。
`client.js` 与页面块都不含图库 HTML / 974 条资料库数据（`grep GALLERY_HTML|kbtip-…|纸本示例` 为 0）；
资料库数据只在页面可见后经 HTTP 拉取。

## 二、四视图

| 视图 | 实现 | 要点 |
| --- | --- | --- |
| 主题 | `design/views/ThemeView.tsx` | 当前设计 / 明暗 / 宿主连接状态（来自桥快照，明暗跟 DSH）；经桥复用设置页**同一个** `DesignThemeSelector`；「局部试色」候选只改预览容器的 `data-preview-*` 与 token 读数，**不写** `html[data-ds-design]`、不写 `localStorage`；点「应用到 DSH」才调用统一状态实例的 `select`，成功后按钮禁用并出现「已应用」提示；颜色角色 / 字号 / 圆角 / 间距 / 控件高度表读真实 token |
| 组件 | `design/views/ComponentsView.tsx` + `ComponentDemos.tsx` | 操作 `@dsh-harness/ui-react` 的**真实组件**（Button / IconButton / Field+Input / Select / Switch / Dialog / ListRow / StatusAlert / Loading / EmptyState / Tabs / Menu / Drawer / Table / Filter / Pagination / 危险确认等）；可切尺寸（sm/md）与状态（默认/悬停/按下/聚焦/禁用/忙碌/错误）；对话框/抽屉真实焦点陷阱、Esc、焦点恢复；51 项契约全部可见（43 ready + 8 planned，未实现的不假装有组件），使用条件 / 无障碍 / import / 引用位置 / 替代关系来自生成物 `catalog.ts`，不手写第二份 |
| 设计库 | `design/views/LibraryView.tsx` | 检索（关键词 / 标签 / 分页 24 条）、详情（prompt、适用/不适用、交互示例、关联项、状态徽标）、已审 demo 在沙箱 iframe 内执行、未审内容只读源码、复制 prompt/JSON、指南、个人条目新建/编辑/删除/撤销与冲突处理、503 可重试降级；详见下节 |
| 规范与检查 | `design/views/SpecView.tsx` | 规则 15 条（程序检查 / 评审准则）、20 角色、刻度阶梯、6 模式、维护流程；各页使用情况表（12 页）、自造控件/样式注入/旧皮肤线索/待迁移项、生成命令与检查命令；读取 `generated/usage.ts`、`generated/catalog.ts`，**运行时不扫源码**；生成时间超过 7 天（`USAGE_STALE_AFTER_MS`）显示「数据可能过期」与重新生成命令 |

页面内切换用共享 `Tabs`（`role="tablist"`，`aria-label="设计系统视图"`；面板 `section[role="tabpanel"][data-dsg-panel]`），
键盘可达；根上的 `data-dsg-view` 反映当前视图。

## 三、代码落点

| 位置 | 职责 |
| --- | --- |
| `src/client/DesignSystemPage.tsx` | 页面入口：根标记、Tabs、四视图常驻 + `hidden`、页样式注入/卸载、订阅桥快照、页头状态（暖石墨 / 浅色 / 已连接） |
| `src/client/design/constants.ts` | 视图清单、桥 key、`PAGE_STYLE_ATTR`、`LIBRARY_PAGE_SIZE=24`、`USAGE_STALE_AFTER_MS=7 天`、超时 |
| `src/client/design/bridge.ts` | 页面侧只读桥：`Selector` / `getSnapshot` / `subscribe` / `select` / `translate`；桥缺失时退回静态快照（stone / 浅色 / 未连接）并正常渲染 |
| `src/client/design/state.ts` | 纯判断：`usageFreshness`（7 天阈值、非法时间按过期）、契约推断、库列表/标签/分页等 |
| `src/client/design/api.ts` | 资料库客户端：`/api/harness/design-library/{list,get,preview,guide,create,update,delete}`，同源凭据，超时中止，错误映射（401 未授权 / 403 无权限 / 404 未找到 / 409 冲突 / 503 服务不可用 / 网络 / 超时 / 坏响应）；宿主信封 `{ ok: true, value }` 的 `value` 解包（并兼容平铺载荷） |
| `src/client/design/sandbox.ts` | 预览文档组装：CSP meta 注入到 `<head>` 最前、`html:root{--ui-*…}` 注入当前设计展示变量；`injectIntoHead` 大小写/属性保留；**不**把宿主对象/凭据传进 iframe |
| `src/client/design/tokens.ts` | 角色 token、设计名、`CONTRACTS`（来自生成物）、`designName` |
| `src/client/design/styles.ts` | 页面外壳 CSS（`DESIGN_PAGE_CSS`，全部 `.dsg-*` 限域；规则徽标 `align-self:flex-start`） |
| `src/client/design/views/*` | 四个视图 + 组件交互示例（见上表） |
| `src/client/generated/usage.ts`、`catalog.ts` | 生成物（页面清单/使用情况/待迁移项；契约 + 规范摘要 + 三套设计 token + kit 缺口） |
| `src/host/design-library/**` | 上游资料服务（阶段 3 已完成，本阶段未改）：prefix 路由 `auth: 'required'`、`design_library` 工具、`$DSH_HOME/design-library/records/<id>.json` |
| `tools/design/system/inventory.mjs` | 扩展的生成器：`--write-usage` / `--write-catalog` / `--check` / `--check-usage` / `--check-catalog`；`--stdout` 等原有能力保留 |
| `tools/design/system/run-cases.mjs` | stage0 三条回归用例（业务页直达 / 设计页 / 设置行），本阶段保持 3/3 |
| `test/shell.design-page.test.mjs` | API 客户端、状态判断、沙箱组装、生成器 `--check`/篡改/缺文件/确定性、usage 过期阈值、组件视图/资料库视图单元块 |
| `test/shell.library.test.mjs` | 资料库视图的 jsdom 交互：首屏/懒加载、筛选/检索/详情、沙箱 iframe 属性与 CSP、未审源码、503 降级、401、创建/编辑/冲突（重试/放弃）/删除冲突/删除/撤销、状态保留、过期提示 |
| `test/shell.page.test.mjs` | 四视图真实浏览器块（`dist/client.DesignSystemPage.js`）：根标记、Tabs、主题候选/应用/失败、组件真实交互与焦点、切主题不关弹窗、切视图状态保持 |
| `test/design-page-harness.mjs` | jsdom 夹具：假资料库（响应形状已对齐宿主 `{ ok: true, value }` 信封与冲突文案）、`@deepseek-ai/dsh-client-ui-primitives` 桩（仅测试用） |
| `evidence/design-page/verify.mjs` | 3080 端到端脚本（本文件「六」）；输出 `verify/report.json` + 24 张 PNG |

## 四、复用关系

1. **主题选择器与状态**：浏览器入口（`theme/install.ts`）把
   `{ Selector, getSnapshot, subscribe, select, translate }` 放到
   `globalThis[Symbol.for('dsh-harness.theme.bridge')]`；设置 → 通用、设计页页头与主题视图拿的是
   **同一个组件函数、同一份状态实例**。页面不 import `@dsh-harness/ui/theme` 或入口模块
   （入口只允许同步 require react；共享模块会破坏这一约束）。桥缺失时页面仍可渲染，显示「未连接」。
2. **组件**：全部来自 `@dsh-harness/ui-react` 根入口（外观走 `.ds-*` kit，行为复用宿主 primitives）；
   不写死颜色/尺寸，不重造按钮、弹窗、表格。
3. **规范与契约数据**：`catalog.ts` 由 `inventory.mjs` 从 `libs/ui/design/ui-spec.json`、
   `libs/ui-react/src/contracts.json`、kit 缺口等生成；`usage.ts` 由 `modules/*/module.json` +
   源码静态扫描 + `contracts.json` 生成。页面只读生成物，无手写第二份。
4. **资料服务**：宿主 `/api/harness/design-library/*`（`auth: 'required'`），客户端同源 `fetch`；
   写路由（create/update/delete）走宿主鉴权；页面不落盘、不读写 `localStorage`、不改 `html[data-ds-design]`。

## 五、usage / catalog 生成器与 `--check` 接线

```bash
# 重新生成（页面与测试读的生成物）
node tools/design/system/inventory.mjs \
  --write-usage modules/shell/src/client/generated/usage.ts \
  --write-catalog modules/shell/src/client/generated/catalog.ts

# 校验（重算 digest 并与生成物比对；过期/缺文件退出 1，stderr 给出重跑命令）
node tools/design/system/inventory.mjs --check
# 只查指定文件
node tools/design/system/inventory.mjs --check-usage <file> --check-catalog <file>
```

- 生成物头部带 `generatedAt`、`gitHead`、`digest`（对除这两项外的全部数据取 sha256）；
  两次生成除 `generatedAt`/`gitHead` 外逐字一致（确定性）。
- **接线**：`shell.design-page.test.mjs` 默认跑 `inventory.mjs --check`，并覆盖「篡改 digest → 退出 1」
  「缺文件 → 退出 1」「两次输出确定」「`--check-usage`/`--check-catalog` 局部检查」；
  `node --test modules/shell/test` 与 `mod-shell:verify` 因此会在生成物过期时失败。
  本次收尾前已重新生成并确认 `--check` 退出 0（digest：usage `4447765b…`、catalog `903e4dfe…`）。
- **生成物目录跳过信号扫描**：`generated/` 下的文件仍保留在页面文件清单里，但不参与
  「自造控件 / 样式注入 / 旧皮肤线索」扫描——生成物里带 `<button>` 等字符串，扫进来会造成
  写入 → 下次扫描多出假信号 → `--check` 立刻过期。
- **旧皮肤启发式调整**：`data-dsh-design-system*` 根标记不再算旧皮肤线索（设计页自己的根标记会被
  误判）；页面布局 CSS 的样式注入仍单独统计（允许），旧图库 `GALLERY_HTML`、
  `dangerouslySetInnerHTML=`、`@dsh-harness/ui/theme|gallery` 导入、`--dsw-*`、`localStorage`
  仍逐条报告；注释里的字样不算。
- 页面读 `USAGE_GENERATED_AT` 判断是否超过 7 天；过期时显示「数据可能过期」与重跑命令，
  并带 `[data-usage-stale="true"]`。3080 浏览器无法拨时钟，**过期态由 jsdom 注入 `Date.now`
  的测试覆盖**（`shell.library.test.mjs` 末尾）；正常态在 e2e 断言 `data-usage-stale="false"`。

## 六、3080 端到端证据（`evidence/design-page/verify/`）

脚本：`node docs/plan/design-system/evidence/design-page/verify.mjs`（需 3080 测试台已起、
登录 cookie 在 `~/.local/state/dsh-dev/cookies.txt`；会临时改全局设计/明暗并在结尾恢复
stone + 浅色；会创建并清理 `e2e-dsg5-*` 条目）。
结果：`verify/report.json`（`passedCount: 197, total: 197`，`fingerprintStable: true`）。

### 首屏与懒加载

- 首屏（打开驾驶舱 → 设计系统页，默认主题视图）**没有任何** `/api/harness/design-library/*` 请求
  （`firstScreen.noLibraryRequests: []`）；根标记、四个标签、`data-dsg-view="theme"`、
  复用选择器 `[data-dsh-theme-row="page"]`、基础样式 `data-dsh-design-base` 与页样式
  `data-dsh-design-system-page` 均在。
- 第一次切到「设计库」只发 1 个 `/list?offset=0&limit=24`（不预取 `/get`、`/preview`、`/guide`）；
  点标签筛选只发 `/list?tag=…`；搜索只发 `/list?q=…`；点列表行才发 `/get?id=…`；
  点「加载预览」才发 `/preview?id=…`；详情加载不自动建 iframe。
- 切走再切回设计库不重复请求、保留列表与选中（e2e `library.statePreserved`；jsdom 另断言筛选/选中保留）。
- 资料库首次 `/list` 返回 974 条、分页 24；页面不一次拉 974 条详情。

### 三设计 × 浅/深色

在设置弹窗切 `stone`/`paper`/`mist` 与浅/深色，回设计页读：
`data-current-design` / `data-current-scheme` / `data-preview-design` / `data-preview-mode`、
预览容器计算值 `--bg` / `--text` / `--accent`、`[data-token-name="--bg"]` 读数、
`html[data-ds-design]`、`localStorage['dsh-design-system:design']`；与
`tools/design/system/lib/design-data.mjs` 的 `expectedDesign(id, mode).roles` 逐项比对
（`colorsEqual`）。stone 为默认设计：没写过存储时键为空，测试允许 `null` 或 `'stone'`。
6 张截图 `design-<id>-<mode>.png`。

### 局部试色 / 应用

候选「纸本」→ 预览 `data-preview-design="paper"`、预览 `--bg` 为 paper 浅色；
`html[data-ds-design]` 与 localStorage 仍是 `stone`；点「应用到 DSH」后两者变 `paper`、
出现「已应用」提示、按钮禁用；再经设置恢复 `stone` + 浅色。

### 沙箱与网络记录（已审内置 demo，`btn-neo-sticker`）

- `iframe[data-preview-frame="sandbox"]` 的 `sandbox` 属性恰为 `allow-scripts`（无
  `allow-same-origin` / `allow-popups` / `allow-top-navigation`）；`srcdoc` 含
  CSP meta（`default-src 'none'`、`script-src 'unsafe-inline'`、`style-src 'unsafe-inline'`、
  `connect-src 'none'`、`form-action 'none'`、`frame-src 'none'`、`base-uri 'none'`）、
  `html:root{--ui-bg:…}` 展示变量，且 `srcdoc` 不含 `allow-same-origin`。
- 沙箱内探针（`report.frameProbe`）：`origin === 'null'`、`location.href === 'about:srcdoc'`、
  `localStorage` 抛 `SecurityError`、`fetch('https://example.com/dsg5-probe')` 被 CSP 拦
  （`connect-src 'none'`，未发到网络）、`window.open(...)` 返回 `null`、
  `window.top.location` 读抛 `SecurityError`。
- 网络记录（`report.network`）：`externalRequests: []`、`externalResponses: []`、
  `externalFailed: []`、`popups: []`、主框架导航次数前后不变（1 次，即初始加载）。
  外部请求不是「失败」，而是被 CSP 在发出前拦下；没有 iframe 自导航、弹窗或顶层跳转。
- 宿主 CSP 常量含 `navigate-to 'none'`；Chromium 不支持该指令，控制台会记一条
  「Unrecognized Content-Security-Policy directive 'navigate-to'」告警（无害；顶层导航由
  `sandbox` 无 `allow-top-navigation` 拦截）。其余控制台日志只来自我们主动伪造的 401/409/503
  与探针的 CSP/allow-popups 拦截；`unexpectedConsole: []`。

### 资料库异常与个人条目

- **503 降级**：对 `/preview` 伪造一次 503 纯文本 `authentication unavailable` → 旧 iframe 被移除
  （不保留旧内容）、`[data-lib-preview]` 显示「预览读取失败」+ 服务端消息、出现
  `[data-action="retry-preview"]`；撤销拦截后点重试，iframe 恢复。
- **未授权**：① 真实探针——无 cookie 直接 `POST /api/harness/design-library/create` → `401`、
  正文 `unauthorized`（宿主 `auth: 'required'` 鉴权闸，`report.unauthProbe`）；
  ② 页面内对 `/create` 伪造一次 401 → 表单**不关**、草稿保留、`[data-form-error]` 同时含
  「未授权」与「登录凭据」、列表没有新条目；再次提交（真实路由）成功。
- **新建**：`已新建「…」（id …，rev 1）`，详情选中，`revision=1`、`reviewStatus=unreviewed`。
- **未审不执行**：个人条目的预览不建 iframe，`[data-preview-source]` 展示源码文本
  （含 `<script>window.__dsgE2eExecuted = true</script>`），页面 `window.__dsgE2eExecuted` 仍为
  `undefined`；`[data-lib-preview]` 显示「未审内容只读」。
- **编辑**：保存成功 `已保存「…」（rev N+1）`，列表名称更新。
- **冲突（更新）**：对 `/update` 伪造一次 409 JSON
  `{ ok:false, error:{ code:'revision-conflict', message:'版本冲突：期望 revision X，当前是 Y；请刷新后重试' } }`
  （与宿主 `checkRevision` 同形状）→ 表单不关、`[data-form-conflict]` 含「当前是 Y」、草稿保留、
  库里 revision 不变；「刷新版本并重试」→ `/get` + 真实 `/update` 成功
  （`已用最新版本保存`）；「放弃」→ 关表单、重读最新详情、不发 `/update`、库名不变。
  重试时若再次被别人抢先，仍会再得 409 并留在同一表单（同一套处理）。
- **删除**：先取 `/preview` 准备详情，弹确认框；必须勾选「我确认删除这条设计」才可点「删除」。
  成功后列表隐藏、详情清空、出现撤销横幅（`[data-undo-banner]`）。
  **删除冲突**：伪造 `/delete` 409 → 确认框关闭、显示「未删除：… 已重新读取最新版本，可再试一次。」、
  条目仍在、revision 已刷新。**撤销**：用保留的详情按同一 id 重新创建，`已撤销删除：用相同 id 恢复「…」（rev 删除前+2）`；
  同一 id 删除后可再新建。
- 清理：e2e 临时条目 `e2e-dsg5-*` 先经 UI 删除（成墓碑），再用
  `docker exec dsh-dev rm -f /data/dsh/design-library/records/<id>.json` 删记录文件
  （`report.cleanup.recordFileRemoved: true`）；`/status` 回到 `userRecords: 0`、`visibleTotal: 974`。
  宿主内存索引仍记着本次墓碑（`deletions: 1`），重启后归零——不是残留文件。

> 401/409/503 在浏览器里用 Playwright `context.route` 在 HTTP 边界伪造（这样不必制造并发写者、
> 也不必让测试台登出）；真实 401 另用无凭据请求验证；真实 409/503 的宿主分支由
> `design-library.host.test.mjs` / `design-library.library.test.mjs` 覆盖。

### 截图（24 张）

`view-{theme,components,library,spec}-{1440,390}.png`（四视图 × 1440×900 / 390×844）、
`design-{stone,paper,mist}-{light,dark}.png`、`theme-local-preview-paper.png`、
`library-{tag-filter,search,detail,sandbox-preview,preview-503,create-401,unreviewed-source,edit-conflict,undo-banner}.png`。
390px 下页头状态与标签换行、资料库标签条换行占用首屏，列表从折叠线下方开始（可滚动）；
截图未见横向溢出。

## 七、测试命令与结果

```bash
node tools/harness-manifest/build.mjs                       # TMPDIR=~/.cache/tmp；重建 dist
node --test modules/shell/test                              # 161 tests, 161 pass, 0 fail
pnpm -s nx run mod-shell:verify                             # 退出 0（typecheck + 上述测试）
node tools/design/cli.mjs lint --project modules/shell --fail   # 基线 0 违规，退出 0
node tools/design/system/run-cases.mjs --out /tmp/dsg5-cases    # 3/3（stage0 回归）
node tools/design/system/inventory.mjs --check              # 退出 0（生成物未过期）
node docs/plan/design-system/evidence/design-page/verify.mjs    # 197/197，24 截图
```

`shell.page.test.mjs` 用真实 `dist/client.DesignSystemPage.js` 块；`shell.library.test.mjs` 用
jsdom + 假资料库（`design-page-harness.mjs`，响应形状与宿主信封/冲突文案一致）。假宿主只在测试里
提供 `@deepseek-ai/dsh-client-ui-primitives` 桩；真实浏览器走宿主模块表。

## 八、遗留与风险

1. **导入旧库（`/import`）没有页面入口**：宿主 `/import` 与 `design_library` 工具已可用；本阶段
   页面只做新建/编辑/删除/撤销，不提供「导入 ui-design-pro 旧数据」按钮（任务书未要求）。
2. **并发编辑**：冲突后「刷新版本并重试」先 `/get` 再 `/update(expectedRevision=最新)`；若两步之间
   又被别人改，会再次 409 并留在表单（不会覆盖）。删除冲突后重读详情，再点删除仍带最新
   `expectedRevision`；仍可能再次冲突，按同一路径重试即可。
3. **401/409/503 的浏览器验证是 HTTP 边界伪造**（见上）；真实 401 已用无凭据探针验证，
   真实 409/503 的宿主分支在 host/library 单测里。没有做真实并发写者的浏览器用例。
4. **宿主 CSP 的 `navigate-to`**：Chromium 不支持，控制台有一条无害告警；要消除需改
   `modules/shell/src/host/**`（不在本阶段写范围）。顶层导航已由 `sandbox` 无
   `allow-top-navigation` 拦住，探针里 `window.top.location` 读取也抛 `SecurityError`。
5. **`client.src.js` 共享块**：设计页按需块 require 包内共享块（ui-react + 页面共享工具），
   共享块 require 宿主 `react-dom` / primitives；这是同一份宿主 React，不是第二份 React。
6. **390px 布局**：四视图截图通过；资料库标签条在 390 下换行占屏，列表需下滚；
   未写横向溢出自动断言（截图目检）。
7. **jsdom 夹具的 `@deepseek-ai/dsh-client-ui-primitives` 桩**只在测试里；真实浏览器由宿主提供。
   部分宿主行为（焦点陷阱、滚动锁）在 jsdom 里由桩模拟，最终以 3080 证据为准。
8. **浏览器 e2e 依赖测试台**：需 3080 已起、cookie 可用、`docker exec dsh-dev` 可清理记录文件；
   不进 `node --test`，按需手动跑。若测试台不可用，报告里对应项会失败并给出现场信息。
9. **e2e 临时墓碑**：清理文件后宿主内存索引仍记一次 `deletions`（`visibleTotal` 已回到 974、
   `userRecords: 0`），DSH 重启后归零；没有残留记录文件。
10. **`usage` 过期态**：浏览器无法拨时钟，过期提示由 jsdom 注入 `Date.now` 覆盖；
    3080 只验证了正常态（`data-usage-stale="false"`）。

## 九、证据索引

- `evidence/design-page/verify.mjs` —— 3080 端到端脚本（197 检查）
- `evidence/design-page/verify/report.json` —— 检查明细、网络记录、frameProbe、cleanup、构建指纹
- `evidence/design-page/verify/*.png` —— 24 张截图（四视图 1440/390、三设计浅深、局部试色、资料库全流程）
- `evidence/design-page/CHECK.md` —— 本次核对摘要（命令、结果、截图清单、未做项）
- 生成器与回归：`tools/design/system/inventory.mjs`、`tools/design/system/run-cases.mjs`
- 阶段 1/2 证据：`evidence/theme/`、`evidence/uikit/`（见 `THEME.md`、`UIKIT.md`）
