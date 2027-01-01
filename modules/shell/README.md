# modules/shell（外壳 · 驾驶舱 + 设计系统）

`dsh-harness` 的外壳模块：一行宿主（`harness-shell` / `dsh-harness/shell`）+ 「设计系统」页面
（`cockpit.page` key `design-system`，标签「设计系统」，order 5，**主题 / 组件与规范 / 设计库**
三个顶层标签；「组件与规范」内左目录 **组件浏览 / 基础规范 / 页面检查**）+ `dsh-design` skill + **驾驶舱**（侧栏入口 `cockpit` + 标签页，页面清单来自各模块
`module.json` 的 `pages`）+ **设计资料库**（宿主路由前缀 `/api/harness/design-library`，`auth: 'required'`；
上游 974 条只读数据 + 用户记录 `$DSH_HOME/design-library/records/<id>.json`），另有「GitNexus 索引」页（`gitnexus-watch`）。
设计数据与 `.ds-*` kit 在共享件 `libs/ui`（`@dsh-harness/ui`），生产组件在 `libs/ui-react`。

## 结构

- `module.json`：清单（单一真源；字段见 `tools/harness-manifest/module.schema.json`）。
  行 id `harness-shell` / 行名 `dsh-harness/shell` 保持旧值；页面 key 是旧包的值 `design-system`；
  `client.inject` 是 `slots` + `locale`（驾驶舱注册中英文案）。
- `src/host/index.ts`：宿主行 —— 匿名信息路由 `/api/harness/shell/info`（M1 装配验证用，
  K6 的 kernel 测试按它断言补丁行装上了）+ 注册 `dsh-design` skill（`src/host/skill.ts`）+
  设计资料库 prefix 路由与可选 `design_library` 工具（`src/host/design-library.ts`，见下）。
- `src/{host,client}/gitnexus-watch/`：驾驶舱 → GitNexus 索引 → 首页。仅宿主所有者可检测和安装。
  先探测 `$DSH_HOME/gitnexus-cli/current/node_modules/.bin/gitnexus`，再探测 DSH 进程 PATH。
  缺少可用命令时，点击「一键安装 GitNexus」才用 npm 安装固定版 `gitnexus@1.6.12`，
  需要网络、npm 和可写的数据目录；容器请持久化 DSH_HOME。私有安装不改全局 PATH 或项目依赖。
  安装前并发测速 `registry.npmmirror.com`（淘宝镜像）与 `registry.npmjs.org`，选更快的 npm 源；
  可用 `GITNEXUS_NPM_REGISTRY` 或宿主的 `npm_config_registry` 显式覆盖，弹窗显示实际下载源。
  安装期间弹出进度弹窗，按宿主 `phase` 展示「准备环境 → npm 安装 → 校验接入」与已用时；
  完成后在弹窗内显示版本、工具与技能数量。安装中重新进入页面会继续跟踪并重新打开弹窗。
  「文件变更监听」只操作已注册仓库，默认关闭，不接管外部监听。新仓库需先在仓库中用首页对应的
  GitNexus 可执行文件执行 `analyze . --index-only`，私有安装请使用首页展示的绝对路径。
- `src/host/gitnexus.ts`：启动及检测到安装后，由可选 `mcpManager` 注册 `gitnexus mcp`，保留既有同名配置。
  首页工具名取自宿主当前可见的 `mcp__gitnexus__*`；技能从同一安装包的 `skills/gitnexus-*.md` 与
  `skills/gitnexus-*/SKILL.md` 读取，不复制上游正文。具体会话可用性还取决于 Preset 和工具权限。
- `src/client/install.ts`：**模块的浏览器贡献入口**（约定 `modules/<id>/src/client/install.ts`
  导出 `install(ctx)`）。构建期由 `packages/dsh-harness/tsdown.client.config.mjs` 的虚拟模块
  `virtual:harness-client-modules` 静态收进唯一浏览器入口 `dist/client.js`，入口按生成的
  `MODULES` 顺序调用。为什么不走 `pages`：清单的每个页面会拆成一个按需块，而驾驶舱是
  页面容器（自己声明 `cockpit.page` 子插槽），必须随入口加载。
- `src/client/cockpit/`：驾驶舱（搬自旧包 `packages/dsh-cockpit/client.js`，按职责拆开）
  - `constants.ts`：对外标识（`cockpit` / `cockpit.page` / `dsh-cockpit:active`，K10 冻结）；
  - `pages.ts`：页面清单的纯逻辑 —— 模块清单 + 活跃模块 → 标签栏页面（order 升序、同 order 按 key 升序；排序跨语言环境稳定，不依赖 `localeCompare` 对中文标签的排序）；「活跃模块 → 页面」的遍历用共享内核的 `activePagesOf`；
  - `registry.ts`：驾驶舱侧的状态机（`createCockpitSources`）与页面标题查找；注册表载荷的解析（`readActiveModules` / `readRootActive` / `readModules`）与读取（`fetchRegistryPayload`）在共享内核 `@dsh-harness/kernel/browser`（`libs/kernel/src/registry-payload.ts`），入口与驾驶舱共用同一份实现；
  - `store.ts`：可订阅快照（`loading` / `ready` / `error`，内容去重）；
  - `CockpitPanel.tsx` / `PanelIcon.tsx`：面板与侧栏图标（DOM 与旧包一致：`.dwc-root` /
    `.dwc-tabs` / `.dwc-tab` / `.dwc-content` / `.dwc-empty`，K13 入口选择器描述的就是这套）；
    DSG6 阶段 4 起标签栏/标签/空态同挂共享 kit 类名（`ds-tabs` / `ds-tabs__tab` /
    `ds-empty`），roving tabindex 与方向键/Home/End 在本文件里按 WAI-ARIA tabs
    实现（入口闭包不能 import `@dsh-harness/ui-react`，见 `docs/plan/design-system/MIGRATION-SHELL.md`）；
  - Horon 保留六项清单，只展示一个顶层标签。记住的子页 key 会选中 `dsh-horon` 并由工作台打开对应视图。
    浏览器自动化通过 `[data-cockpit-page]` 定位顶层，通过 `[data-horon-view]` 切换子页，窄屏先打开 `[data-horon-menu]`。
  - 「Preset」列表中的「环境管理」按钮通过 `[data-profile-view="context-domains"]` 打开环境管理页。
    原页面 key 继续用于按需加载和恢复上次打开的页面，恢复时选中「Preset」顶层标签。
    浏览器自动化可在 Preset 页根派发冒泡的 `dsh-cockpit:profile-view` 事件，以 `context-domains-presets` 为 detail 打开旧技能名单迁移兼容页。
  - `messages.ts` / `styles.ts`：中英文案与样式（`styles.ts` 迁移后只留布局与页面自有排版，
    颜色/阶梯只用角色变量与 `--fs-*`/`--sp-*`）；`install.ts`：装进宿主客户端。
- `src/client/leftpanel/`：左侧面板（宿主行 `harness-leftpanel` 的浏览器侧）
  - `index.ts` / `mount.ts` / `state.ts`：入口、宿主行对接（读行列表、注入「集合」行与挂到
    body 的浮层卡片、溢出菜单 harvest）与状态机（`hidden` + `collection`，读
    `/api/left-panel/state`）；
  - `collection-row.ts` / `collection-card.ts` / `collection.ts`：集合行（`.lp-coll`）、
    浮层卡片（外层 `.lp-fly.dsh-ds`，内层 `.lp-fly-menu.ds-menu`；条目 `.lp-fly-item.ds-menu__item`）
    与打开/关闭/指针/键盘语义（悬停不抢焦点、无选中点击只开卡、Tab 圈、↑↓ 环、Esc 还焦点）；
  - `behavior.ts`：弹层行为（焦点守卫/归还、Tab 圈、首项聚焦、滚动可见、减少动效）；入口
    闭包不能 import ui-react，所以这些在模块内实现；
  - `settings.ts` / `styles.ts`：设置 → 左栏菜单节（`ds-switch` / `ds-btn--sm` / `ds-badge` /
    `ds-card` / `ds-alert` / `ds-empty`）与模块样式（角色变量；外壳拥有的钉住节点用
    「角色变量 → 宿主 token」回退链）；`constants.ts`、`dom.ts`、`glyphs.ts`、`messages.ts`、
    `mirror.ts`、`host-bridge.ts`、`overflow.ts`、`services.ts`、`types.ts` 为常量/小工具。
- `src/client/DesignSystemPage.tsx`：驾驶舱「设计系统」页（按需块 `client.DesignSystemPage.js`）——
  三个顶层视图一次渲染、用 `hidden` 切换（切走再切回保留筛选 / 草稿 / 示例状态）；「组件与规范」内
  三段（组件浏览 / 基础规范 / 页面检查）同样常驻、`hidden` 切换，各自保留搜索、筛选、选中契约、
  分页与详情状态；**没有独立页头**：
  视图标签栏一行，当前设计 / 明暗 / 宿主连接三个状态胶囊挂在同一行最右（窄屏换行到下一行）；
  主题选择器在主题视图里经运行时桥复用设置页同一个组件与状态；只装本页外壳样式
  （`data-dsh-design-system-page`），不再注入全局 kit。
  - `src/client/design/`：视图与纯逻辑 —— `api.ts`（资料库客户端，解包宿主 `{ ok, value }` 信封、
    映射 401/403/404/409/503/超时）、`bridge.ts`（页面侧只读主题桥）、`sandbox.ts`（预览 CSP 与
    `--ui-*` 展示变量注入）、`preview-store.ts`（`/preview` 的 `id@revision` 缓存 + 并发闸懒加载队列）、
    `state.ts`（usage 7 天过期判断等）、`tokens.ts`、`styles.ts`、`component-styles.ts`、`spec-styles.ts`、
    `constants.ts`（顶层 `VIEWS`、二级 `COMPONENT_SECTIONS`、契约中文名与分页/引用折叠常量）、
    `views/{Theme,Components,Library,Spec,Usage}View.tsx` + `views/ComponentCatalog.tsx`（51 项契约目录、
    筛选分页与契约详情）+ `views/ComponentDemos.tsx`（按选中契约渲染真实交互示例）
    + `views/LibraryGallery.tsx`（画廊卡片与缩略图）+ `views/use-fit-scale.ts`（固定设计视口等比缩放）；
  - `src/client/generated/{usage,catalog}.ts`：生成物（页面使用情况/待迁移项；契约 + 规范摘要 +
    kit 缺口 + 设计 token），由 `tools/design/system/inventory.mjs` 生成，`--check` 接线进测试。
- `design-library/`：上游资料库只读数据（974 条，构建拷到 `lib/modules/shell/assets/design-library/`）
  与 `design-guide.zh.md` 移植版；宿主 `src/host/design-library/` 提供路由、工具、记录读写与校验。
  页面是**画廊 + 详情弹窗**：首屏卡片网格（实际演示缩略图，IntersectionObserver 进视口才请求 `/preview`，
  并发闸 + `id@revision` 缓存，离开视口卸载 iframe），点卡片打开左右分栏弹窗（左大尺寸演示：缩略图与
  详情共用 480×360 固定设计视口，`views/use-fit-scale.ts` 按容器等比缩放（scale 可 >1，缩略图不可交互、
  详情可交互），关闭按钮固定在弹窗右上角；右独立滚动信息栏：名称/来源与审核徽章、id/rev/时间、tags、
  编辑/删除、摘要与用法、相关设计、可能对应的生产组件、prompt 与复制），打开即加载演示；另做检索 / 标签筛选 / 分页 / 指南 / 个人条目增改删+撤销。写路由需
  登录，冲突按 `expectedRevision` 提示并保留草稿；删除是标记墓碑，同一 id 可再新建；未审内容只读源码、
  不建 iframe（iframe 恒为 `sandbox="allow-scripts"`）。
- `skills/dsh-design/SKILL.md`：配套 skill（`name: dsh-design` 不变）。
- `test/*.test.mjs`：`node --test`，不需要启动 DSH：
  - `shell.module.test.mjs` —— 清单 ↔ 文件 ↔ 装配产物 ↔ K13 页面基线 ↔ K10 契约守卫；
  - `shell.host.test.mjs` —— 宿主信息路由 + skill provider；
  - `shell.page.test.mjs` —— 设计系统页真实浏览器块（`dist/client.DesignSystemPage.js`）：
    三个顶层标签、主题候选/应用；「组件与规范」二级目录（组件浏览 / 基础规范 / 页面检查）默认段与
    `hidden` 切换；51 项契约目录的检索（中文名/英文名/导出名）、状态与分类筛选、分页；选中即换
    详情与示例、引用折叠弹窗、kit 缺类、待实现替代；示例真实交互与焦点（对话框 / 抽屉、切主题
    不关弹窗）；二级目录与顶层视图切走再切回保留检索 / 筛选 / 选中 / 示例状态；
  - `shell.design-page.test.mjs` —— 资料库 API 客户端、状态/沙箱/生成器（`--check`、篡改、缺文件、
    确定性）、usage 过期阈值、预览懒加载队列（并发闸 / 缓存 / 失败不缓存 / 失效）、
    顶层 `VIEWS` / 二级 `COMPONENT_SECTIONS` 常量与资料库视图单元块；
  - `shell.library.test.mjs` —— 资料库视图 jsdom 交互：画廊缩略图懒加载与离开卸载、详情弹窗（左右分栏、
    打开即加载、相关设计在弹窗内切换、焦点与 Escape）、检索/标签、沙箱 CSP、未审源码、503 降级、401、
    创建/编辑/冲突（重试 / 放弃）/删除冲突/撤销、状态保留；「组件与规范」的两个二级页：基础规范的
    规则分级/检索/空态/折叠资料、页面检查的 totals/问题筛选/每页 6 条分页/file:line 详情/快照过期提示，
    以及切走二级页只关详情弹窗、筛选与页码保留；
  - `design-page-harness.mjs` —— 上述两个测试共用的 jsdom 夹具与假资料库（响应形状对齐宿主信封/冲突文案；
    含手动触发的 IntersectionObserver 替身 `intersect` / `intersectAll`，以及二级目录/契约目录的
    `openComponentsSection` / `componentItems` / `pickContract` 等定位助手）；
  - `design-library.host.test.mjs` / `design-library.library.test.mjs` / `design-library.search.test.mjs` /
    `design-library.validate.test.mjs` —— 资料库宿主服务：路由/鉴权/信封、记录版本与墓碑、中文分词/同义词检索、
    上游 974 条资产校验；
  - `shell.cockpit.test.mjs` —— 驾驶舱：页面清单来自模块清单 / 关行后标签消失 / 当前页 /
    locale / 卸载清理（跑真实入口 `dist/client.js`）；DSG6 阶段 4 起另断言
    `ds-tabs`/`ds-tabs__tab`/`ds-badge`/`ds-empty`、roving tabindex 与键盘切换；
  - `shell.leftpanel-client.test.mjs` —— 左侧面板浏览器侧（假 DOM）：集合行/浮层卡片/设置节
    的行为与 `ds-*` 结构/样式（卡片内层 `ds-menu`、条目 `ds-menu__item`、键帽、开关/按钮/
    徽标/卡片/提示条/空态、键盘与焦点归还、悬停不抢焦点、集合模式开关、错误与空态）；
  - `shell.leftpanel-host.test.mjs` / `shell.leftpanel.module.test.mjs` —— 宿主行与清单/构建口径
    （后者守 `collection.ts` ≤ 399 行与冻结标识）。
- Nx：`project.json`（项目名 `mod-shell`，`type:module`，只能依赖 `type:shared`）。

## 页面清单从哪里来（SH2 的改动）

旧包靠运行时字符串插槽 `cockpit.page` 收集页面：谁登记了带 `key` 的条目，谁出现在标签栏。
现在清单来自**模块清单**：根行的匿名路由 `/api/harness/registry` 带回生成的 `MODULES`
（各 `modules/<id>/module.json` 的 `pages`）与 `activeModules`，驾驶舱据此算标签栏：

- 只显示活跃模块的页面（行被 `disabled` 或 fiber 非 ACTIVE 就不在 `activeModules` 里）；
- 根行不活跃（`rootActive:false`，`libs/kernel` 的语义）时一页都不显示；
- 页面 key / 标签 / 顺序仍来自 `module.json`（对现役十二个页面保持不变：K10 / K13 冻结）；
- 组件仍由 `dsh-harness` 的浏览器入口登记进 `cockpit.page`（按需块），驾驶舱按当前页的
  `key` 让宿主 `renderSlot` 渲染；清单说页面在、组件还没到时显示一条可读占位。

## 边界

- 只依赖 `@dsh-harness/ui`、`@dsh-harness/kernel/browser`（`type:shared`）与 `react`
  （宿主模块表提供）；不 import 旧插件包，不 import 别的模块。
- 浏览器代码不读写 `left-panel.json`；驾驶舱唯一持久化键是 `dsh-cockpit:active`，
  设计系统的唯一持久化键是 `dsh-design-system:design`（都在契约守卫里冻结）。
- GitNexus 检测不会触发安装。私有安装和逐仓监听配置分别落在 `$DSH_HOME/gitnexus-cli/` 与 `$DSH_HOME/gitnexus-watch.json`。

## 仍然缺的部分与相关现状

- 旧包的**宿主级换装** `ctx.theme.overrideTokens(...)` 与设置页「外观主题」卡片已由阶段 1 接回
  （根入口 `@dsh-harness/ui/theme` + 宿主 `theme` 服务覆盖 + 设置 → 通用 `dsh-design-theme`；
  见 `docs/plan/design-system/THEME.md`）。
- 资料库旧库导入（`/import`）只有宿主路由与 `design_library` 工具，没有页面入口。
- 驾驶舱的页面标签是清单里的单个字符串（`module.json` 的 `label`），不再随 locale 变；
  驾驶舱自己的界面文案仍走 `ctx.locale`（zh / en）。多语言页面标签需要清单支持。
- 入口与驾驶舱读同一份注册表（`no-store` 的小 JSON）：F1b 起走共享内核的 `fetchRegistryPayload`，同一路径的并发读取只发一次请求；载荷解析与「活跃模块 → 页面」的遍历也在共享内核，两个消费者不再各抄一份。

## 迁移到共享组件（DSG6 阶段 4 · migrate-shell）

驾驶舱、左侧面板（集合行 + 浮层卡片）与设置 → 左栏菜单节已迁到共享 `.ds-*` kit：外观用
kit 类名（`ds-tabs` / `ds-badge` / `ds-menu` / `ds-menu__item` / `ds-kbd` / `ds-switch` /
`ds-btn` / `ds-card` / `ds-alert` / `ds-empty`），模块样式只留布局、本模块特有排版与少数
外壳拥有节点的回退规则；冻结的 `.dwc-*` / `.lp-*` / `data-dsh-*` 钩子、文案、API、镜像键与
持久化键未变。**入口约束**：`cockpit/**`、`leftpanel/**`、`install.ts` 的闭包不 import
`@dsh-harness/ui-react`（入口块首屏只取 `react` / `react/jsx-runtime`），所以弹层/键盘行为
留在 `leftpanel/behavior.ts` 与 `CockpitPanel.tsx` 本地实现（共享行为入口
`@dsh-harness/ui-react/behavior` 语义对齐，入口约束解除后可换用并删本地文件）。**作用域坑**：kit 的菜单规则是
后代选择器 `.dsh-ds .ds-menu`，挂在 body 的浮层卡片必须「外层 `lp-fly dsh-ds` + 内层
`.lp-fly-menu.ds-menu`」，同元素兼挂两者不匹配。行为、证据与遗留见
`docs/plan/design-system/MIGRATION-SHELL.md`。

## 命令

```bash
pnpm -s nx run mod-shell:verify           # typecheck + node --test（会先 build dsh-harness 出浏览器块）
pnpm -s nx run dsh-harness:manifest:write # 改 module.json 后重生成装配产物
pnpm -s nx run dsh-harness:manifest:check
pnpm -s nx run dsh-harness:build
node tools/design/system/inventory.mjs \
  --write-usage modules/shell/src/client/generated/usage.ts \
  --write-catalog modules/shell/src/client/generated/catalog.ts   # 页面数据 / 契约摘要生成物
node tools/design/system/inventory.mjs --check                    # 生成物过期即退出 1
node tools/design/cli.mjs lint --project modules/shell --fail     # 设计规则基线检查
TMPDIR=~/.cache/tmp node tools/design/system/run-cases.mjs --out /tmp/dsg-cases  # stage0 3 条回归
node docs/plan/design-system/evidence/design-page/verify.mjs      # 3080 端到端（197 检查，24 截图）
node docs/plan/design-system/evidence/migrate-shell/capture.mjs   # 3080 外壳证据（1505 检查，65 截图）
```
