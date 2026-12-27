# DSG5 · 阶段 3 原设计页四视图 + 资料库 UI + 沙箱预览 + 个人条目管理

你是 `designpage` 代理。先读：`docs/plan/dsh-design-system.md` 的「用户能看到的结果」「上游源码融合」
「实施次序与验收」阶段 3、`docs/plan/design-system/LEDGER.md`、`THEME.md`、`UIKIT.md`、
`UPSTREAM-MAP.md`、`libs/ui-react/CONTRACTS.md`，以及上游资料库宿主服务的实际路由（见 UPSTREAM-MAP.md）。
阶段 1/2/3 的宿主侧（全局主题、`libs/ui-react`、资料库服务与 974 条数据）都已完成并验收；
你负责把 `modules/shell` 的「设计系统」页升级成四视图，并接入资料库。

## 允许写的范围

- `modules/shell/src/client/**`（`DesignSystemPage.tsx`、新增 `design/**`、生成的 usage 数据等）
- `modules/shell/test/**`（页面测试；不要动 `shell.host.test.mjs` 除非确因新增路由计数而需改，
  改前先看 upstream 已改到哪）
- `tools/design/system/**`（在 stage0 工具上扩展：usage 报告生成、资料库/沙箱浏览器用例；
  三条阶段 0 回归用例必须继续全绿）
- `docs/plan/design-system/DESIGN-PAGE.md`、`docs/plan/design-system/evidence/design-page/**`
- `modules/shell/README.md`（只更新设计系统页/资料库相关段落）

不要改：`libs/ui/**`、`libs/ui-react/**`、`modules/shell/src/host/**`（资料服务由 upstream 提供；
缺接口先发消息给 lead/upstream）、其它模块、`tools/contract-guard/**`、`tools/design/visual/**`。

## 页面约束

- 保留页面 key `design-system`、标签「设计系统」、order 5、根
  `[data-harness-page="shell:design-system"]` + `.dsh-ds` + `data-dsh-design-system`；`dsh-design` skill 不动。
- 设计页只负责自身样式与订阅；**不得**再注入全局 `DESIGN_CSS`/`HOST_TOKENS`（阶段 1 已由根入口接管）。
  离开设计页只卸载本页内容。
- 页面 chunk 只能 `require` 宿主表外部依赖（react、react/jsx-runtime、
  `@deepseek-ai/dsh-client-ui-primitives` 等）；不得内联第二份 React。
- 组件一律用 `@dsh-harness/ui-react`；颜色/尺寸用角色变量与 `.ds-*` kit；不写死颜色。
- 懒加载：陈列/资料库详情/示例不进首屏；用动态 import 或按视图加载，断言首屏不请求资料库详情。

## 四个视图

顶部用共享 Tabs（或等价可达组件）切换，四个视图都要有可访问名称、键盘可达、状态保留（切回来不丢）。

### 1. 主题

- 显示当前生效设计、明暗（来自宿主 `getTheme()`/`theme/change`，跟随系统时不写死）、宿主连接状态
  （已连接 / 缺失 theme 服务时显示「仅插件内生效」并说明）。
- 复用设置页同一个选择器组件（见 `THEME.md`；如它在 `libs/ui-react` 或 `modules/shell/src/client`，
  直接复用，不要复制第二份 UI）。
- **局部试色**：在页面内选择候选设计做预览（只影响本页预览容器里的示例表单/列表/卡片，不写全局键），
  对比当前生效设计；点「应用到 DSH」才调用统一状态实例写 `dsh-design-system:design` 并全局生效。
  取消预览恢复当前生效设计。切换主题不关弹窗、不重置本页表单草稿/滚动/当前视图。
- 展示颜色角色、字号、圆角、间距、控件高度阶梯（可保留现有陈列内容但改为真实 token 读取），
  并明确「由 DSH 决定明暗，不新增明暗键」。

### 2. 组件

- 操作**真实生产组件**（`libs/ui-react` 导出的组件，不是 CSS 示例）：至少覆盖第一批组件
  （Button/IconButton/Field/Input/Select/Switch/Dialog/ListRow/StatusAlert/Loading/EmptyState）
  与第二梯队已实现的（Tabs/Menu/Drawer/Table/Filter/Pagination/设置分组/列表详情/危险确认）。
- 可切尺寸、状态（default/hover/press/focus/disabled/busy/error）、当前主题；交互真实可用
  （焦点、键盘、Esc、焦点恢复、错误关联）。弹窗示例可开关，且切主题时不被关闭。
- 每个组件展示：使用条件、无障碍要求、项目用法（import/示例）、引用位置（`contracts.json` 的
  refs，或标注「暂无业务引用」）、替代关系；与 `libs/ui-react/src/contracts.json` 同源，
  不要手写第二份数据（可 import 或生成）。
- 51 项契约里未实现/弃用的要在页面上可见（不假装都有组件）。

### 3. 设计库

- 接宿主资料服务（`/api/harness/design-library/**`，以 UPSTREAM-MAP.md 为准）：
  - 检索：关键词/中文分词/同义词/标签/场景，列表按页取元数据（分页/无限滚动，不要一次拉 974 条详情）；
  - 详情：按 ID 取 prompt、适用/不适用场景、交互示例、JSON、关联项、已对应生产组件；
  - 交互示例：已审 demo 在**沙箱 iframe** 内交互（`sandbox` 不含 `allow-same-origin`、限制性 CSP
    `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; ...`
    禁止外联/表单提交/弹窗/顶层导航/嵌入）；只注入允许的展示变量（`--ui-*` 映射与当前主题），
    不传宿主对象与凭证；无隔离保证或未审内容降级为静态源码/纯文本预览，不自动执行。
  - 复制（prompt/JSON）、标签筛选、指南（`设计规范.md` 的移植版）查看；
  - 个人条目管理：新建/编辑/删除（走宿主写路由，需登录鉴权）、显示内置/已修改/已删除状态、
    冲突（版本/revision，`expectedRevision`）时提示并保留用户输入；删除内置条目是「标记删除」
    （重启后仍隐藏；同一 id 可再新建，页面在删除后的当次会话里可提供「撤销」= 用保留的详情按同一 id
    重新创建）；未授权写入被拒时给出明确提示。
  - 资料服务异常（503/超时）不影响主题、组件视图和其它页面，给出可重试提示。
- 在 `tools/design/system` 加浏览器用例：资料库检索/详情/沙箱预览的网络记录（断言无外部请求、
  无 iframe 自导航/弹窗/顶层跳转）、未审内容不执行、首屏不加载详情、资料服务异常降级。

### 4. 规范与检查

- 展示布局与交互规则（来自 `libs/ui/design/ui-spec.json` 的 rules/patterns/roles/scales 等，
  可生成摘要）、组件新增与替换流程（来自 `libs/ui-react/CONTRACTS.md`/contracts.json 与方案流程）、
  各页使用情况与待迁移项。
- **数据带构建版本，由检查工具生成，不线上扫源码**：在 `tools/design/system` 增加生成器
  （例如 `inventory.mjs --write-usage modules/shell/src/client/generated/usage.ts`），
  从 `modules/*/module.json` + 源码静态扫描 + `contracts.json` 产出：
  页面清单（12 页）、每页引用的共享组件/自造控件/样式注入/旧皮肤线索、待迁移项、生成时间与 git HEAD、
  检查命令。页面只读这份生成物；生成物有 `--check` 模式并纳入验证（过期即失败）。
  生成物过期时页面显示「数据可能过期」提示。不要在页面运行时扫描源码。

## 测试与验证

1. `modules/shell/test/shell.page.test.mjs`（及新增测试）覆盖：四视图渲染、主题选择器复用与预览/应用、
   组件视图真实组件交互、资料库视图状态（加载/空/错误/详情/未审降级）、沙箱 iframe 属性与 CSP、
   切视图/切主题不丢状态、离开页面清理。
2. `node --test modules/shell/test` 全绿；`pnpm -s nx run mod-shell:verify`；
   `pnpm -s nx run mod-shell:lint:design`；`node tools/design/system/run-cases.mjs` 三条阶段 0 用例全绿。
3. `node tools/harness-manifest/build.mjs`（`TMPDIR=~/.cache/tmp`）后 3080 实测 + 截图：
   四视图各 1440×900 与 390×844、三设计×浅/深色代表截图；资料库检索/详情/沙箱预览；
   个人条目新增/编辑/删除/冲突/未授权；资料服务 503 降级；首屏网络记录无详情请求。
   证据存 `docs/plan/design-system/evidence/design-page/**`。
4. 检查 `packages/dsh-harness/dist/client.DesignSystemPage.js` 及按需块：无第二份 React、
   首屏块不含图库 HTML/详情；宿主路由鉴权与 CSRF/来源校验按上游实现验证。

## 交付与交接

- 代码 + 测试 + 生成器 + 3080 证据。
- `docs/plan/design-system/DESIGN-PAGE.md`：四视图实现说明、复用关系（选择器/组件/资料服务）、
  usage 生成与检查命令、沙箱安全说明与网络记录证据、首屏与懒加载数据、测试命令与结果、遗留风险。
- 更新 `modules/shell/README.md` 设计页段落。
- 走共享任务板：claim → complete，并给 lead 发消息（≤20 行）：完成项/测试结果/证据路径/缺口。
