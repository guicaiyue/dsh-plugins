# DSG2 · 阶段 2 地基：共享生产组件库（`libs/ui-react`）

你是 `uikit` 代理。先读 `docs/plan/dsh-design-system.md` 的 §「一套规范，两条使用路径」第 2 条、
§「实施次序与验收」阶段 2，以及 `docs/plan/design-system/LEDGER.md`。
`theme` 代理正在改 `libs/ui` 与 `modules/shell/src/client`（阶段 1 全局主题），所以本轮你只建
**共享组件库本身**，不迁移业务页、不改 `libs/ui/**`。

## 允许写的范围

- `libs/ui-react/**`（新建；包名建议 `@dsh-harness/ui-react`，Nx 项目 `ui-react`，`type:shared`，
  零 Cordis 依赖，peer react 由宿主供给）
- `tools/design/lib/contracts.mjs`（把新前端库加进 `LIB_PROJECTS`，让 design lint 扫它）
- 需要的根配置：`tsconfig.base.json`、根 `package.json`（只加必要的 script/dev 依赖；不升级依赖）、
  `pnpm-workspace.yaml`（通常不用改）、`libs/ui-react/package.json`、`project.json`、`tsconfig.json`
- 文档 `libs/ui-react/README.md`、`libs/ui-react/CONTRACTS.md`、`libs/ui-react/src/contracts.json`
- 测试 `libs/ui-react/test/**`

不要改：`libs/ui/**`、`modules/**`、`packages/**`、`tools/design/visual/**`、`tools/contract-guard/**`。
若发现必须在 `libs/ui/spec/kit.css` 或 `modules/shell/src/client` 加东西，先把需求清单发给 lead。

## 要做的事

1. **建库与构建**：`libs/ui-react` 是一个纯前端共享库；`react`/`react-dom` 由宿主提供（在
   `@dsh-harness/ui-react` 里作为 peer/import external），最终由 `dsh-harness` 的客户端 tsdown
   打包进页面块时内联，不得打第二份 React 实现。先按仓库现有 `libs/ui` 的 `package.json`/`project.json`
   模式建；`pnpm install --offline`（若必须）后确认 `node_modules/@dsh-harness/ui-react` 链接可用。
2. **优先包装宿主控件**：DSH 有 `@deepseek-ai/dsh-client-ui-primitives`（`Button`、`Modal`、
   菜单、输入等，见 `/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh-client-ui-primitives`；
   客户端构建的 `BASELINE_EXTERNALS` 已外部化它）。尽量包装它，不要重造轮子；保留 DSH
   宿主的键盘/焦点/可达性行为；纯 DOM（非 React）路径给出同源的适配与行为函数。
3. **第一批组件**（按方案）：Button、IconButton、Field、Input、Select、Switch、Dialog、
   ListRow、StatusAlert、Loading、EmptyState。行为必须补齐：焦点进入与恢复、Tab 循环、Esc、
   错误关联（`aria-invalid`/`aria-describedby`）、忙碌禁用、`prefers-reduced-motion`。
4. **第二梯队**（尽量）：Tabs、Menu、Drawer、Table、Filter、Pagination，以及设置分组、
   列表详情、危险操作确认等组合。
5. **51 项契约标注**：读 `libs/ui/design/ui-spec.json` 的 `components`（当前 51 项），逐项在
   `CONTRACTS.md` + `contracts.json` 标「可直接使用（组件导出名）/ 待实现 / 弃用」，
   并写清对应关系。不要手改 `libs/ui/design/ui-spec.json`（那是规范源）。
6. **样式**：组件样式用 `libs/ui` 现有 `.ds-*` kit 类和角色变量（`--bg`/`--text` 等）与尺寸阶梯；
   新样式只写组件专用、最小、语义化的类，不写死颜色。如果 kit 缺关键类，列出需要补进
   `libs/ui/spec/kit.css` 的清单交给 lead 转给 `theme` 代理，不要自己改 `libs/ui`。
7. **测试**：`node --test`（参考 `modules/shell/test/` 的真实浏览器块/ SSR 模式；
   需要 DOM 时可评估 jsdom 是否已在依赖里，不要为此引入新依赖；没有就做纯行为函数/SSR/真实 Chrome
   via playwright 测试）。至少覆盖焦点管理、键盘、错误关联、busy/disabled、reduced-motion。
8. **验收**：`pnpm -s nx run ui-react:verify`（typecheck + test + lint:design 若配了）；
   `node tools/design/cli.mjs lint --project libs/ui-react --fail`（先确认项目名/路径参数）；
   单独验证客户端构建能内联：不改别的包的前提下，可用一个最小临时入口试打包（用完删），
   或等 lead 在集成时验证 `dist` 不含 React 实现；把验证方法写进 README。

## 交付与交接

- 交付：库源码 + 测试 + `CONTRACTS.md`/`contracts.json` + README（使用条件、无障碍要求、
  项目用法、引用位置、替代关系可从 contracts 读）。
- `docs/plan/design-system/UIKIT.md`：导出清单、每个契约状态、测试命令/结果、未完成项、风险。
- 走共享任务板 claim/complete `DSG2`，给 lead 发消息。不要顺手改业务页面（波次 2 由 lead 派）。
