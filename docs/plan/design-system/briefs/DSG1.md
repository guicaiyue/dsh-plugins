# DSG1 · 阶段 1 全局主题（启动时使主题生效）

你是 `theme` 代理。开工前先读 `docs/plan/dsh-design-system.md` 全篇，重点 §「一套规范，两条
使用路径」第 1 条、§「已核实的缺口」与 §「如何证明已接管」，以及
`docs/plan/design-system/LEDGER.md`。`DSG0`（`stage0`）正在写 3080 测试台与失败用例，产物在
`tools/design/system/` 与 `docs/plan/design-system/`；如果它们已存在，改完用它复跑。

## 允许写的范围（与别的代理互斥）

- `libs/ui/**`
- `packages/dsh-harness/src/client/**`、`packages/dsh-harness/package.json`
- `modules/shell/module.json`、`modules/shell/src/client/**`、`modules/shell/test/**`
- `tools/contract-guard/identifiers.json`（只为本次改动对齐；改完跑 `node tools/contract-guard/report.mjs`）
- `docs/plan/design-system/THEME.md`、`docs/plan/design-system/evidence/theme/**`

不要改：其它模块（`modules/<other>`）、`modules/shell/src/host/**`、
`modules/shell/assets/**`、`libs/ui-react/**`、`tools/design/system/**`。
需要改生成物时走 `pnpm -s nx run dsh-harness:manifest:write`，不要手改生成文件。

## 要实现的内容（方案 §1 的逐条落地）

1. **轻量主题入口**：`libs/ui` 保持纯数据、CSS、类型、状态函数、零运行时依赖；拆出轻量主题入口
   （建议 `@dsh-harness/ui/theme` 子路径导出，不要破坏现有 `.` 导出）。
   同一份设计数据生成宿主覆盖（`HOST_TOKENS`）、插件变量、组件参数与示例颜色映射；
   **陈列 HTML（`GALLERY_HTML`）、图库索引和 demo 不进首屏依赖**——设计页（按需块）才能带大块数据。
   统一持久化键仍是 `dsh-design-system:design`；保留 stone/mist/paper，默认 stone；
   明暗由 DSH 决定，不新增明暗存储键。
2. **根入口启动即生效**：`packages/dsh-harness` 的浏览器根入口在业务页渲染前安装一次限定作用域
   的基础样式（`<style data-dsh-design-system...>`，卸载可移除），使浮层容器与非 React 插槽也有
   明确主题根（检查并补上遗漏：页面根 `.dsh-ds`、左栏 `.lp-*`、浮层/弹窗容器、Cockpit、`data-dsh-*`）。
   根入口启动就读取偏好，主题服务就绪即应用；不等待页面注册表、不监听模块启停、不轮询。
   特例：离开设计页只卸载该页专用内容（`PAGE_CSS`），不卸全局主题/基础样式。
3. **接宿主**：由根入口经 shell 浏览器安装器接入宿主。区分 `dsh.client.inject`（包模块加载依赖，
   在 `packages/dsh-harness/package.json` 的 `dsh.client.inject`，核验 theme/settings 包名，
   例如加 `@deepseek-ai/dsh-client-ui-theme`；`settings.general.item` 的归属见 settings 包）
   与 Cordis 服务依赖：`theme` **不进** `CLIENT_INJECT` 硬依赖，用 `ctx.inject(['theme'], scope => ...)`
   做可清理的延迟注入。缺 theme 服务时其它页面仍能启动，显示「仅插件内生效」，服务恢复后重连。
   宿主 React 与状态实例共用（不要第二套 React/第二份 module 状态）。
4. **宿主覆盖**：`ctx.theme.overrideTokens('dsh-harness', HOST_TOKENS[id])`（固定 source 用
   `dsh-harness`；每个值含 light/dark）。用 `getTheme().active.colorScheme` 与 `theme/change`
   事件同步显示（事件回调**不**反向写覆盖层）。只在设计改变或重新连接时替换本层；dispose 用
   返回的清理函数。切换失败（例如校验/调用异常）回到上一有效选择。存储不可用时保留会话选择；
   跨窗口监听同一键（`storage` 事件），避免回写循环。
5. **生命周期**：主题覆盖、基础样式、设置项、监听全部挂在根上下文可清理副作用上（`ctx.effect`
   或等价的 Cordis 清理）；禁用/卸载整个插件时统一释放，保留用户偏好；重新启用恢复选择。
   设计页只负责自身样式与订阅，不再 `initDesign`、不再注入/移除 `DESIGN_CSS`。
6. **设置 → 通用**：注册 `settings.general.item`（id `dsh-design-theme`、order 9、zh/en），
   设置页与设计页使用**同一个选择器组件 + 同一状态实例**（不要让两个组件各读各写 localStorage）。
   设置项布局尽量沿用现有 `.ds-*`/设置行样式；没有宿主 locale 时退回内核 `createTranslator`。
7. **收紧 kit**：`libs/ui/spec/kit.css` 的类选择器限定到 `.dsh-ds` 子树（含 reset/box-sizing 等
   `[class^="ds-"]` 选择器），`@keyframes` 动画名加前缀（如 `dsh-ds-`）并同步引用；
   在**第三方同名元素**（例如页面外放一个 `.ds-btn`）上做隔离反测：不被样式命中。
   仓库中现有 `.ds-*` 用法都在 `.dsh-ds` 根内（已抽查），但必须实测不遗漏。
8. **验证与证据**：在 3080 上验证至少：Paper 切换后会话/侧栏/设置/驾驶舱/已打开的业务弹窗联动；
   直接刷新进凭证库也拿到 Paper；保持浅色/深色/跟随系统与字体偏好；切主题不关弹窗、不重置草稿/
   滚动位置/当前标签；跨窗口；缺 theme 服务降级（可用注入 mock 或临时禁用主题服务的方式）；
   整包禁用/重新启用/卸载清理（3080 上可改 dev.patch 或 root patch，注意保存与恢复）。
   截图与关键计算样式写入 `docs/plan/design-system/evidence/theme/`。

## 参考

- 旧 `dsh-design-system` 客户端（只 312 行，前面是生成字符串；看 255–310 行）：
  `git show 1e992b0^:packages/dsh-design-system/client/client.js`
- DSH 0.3 主题服务 API 与源码：`/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh-client-ui-theme/src/client/index.ts`
  （容器内同款在 `/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/...`，
  注意容器是 0.3.0-rc.4、宿主 upstream 目录是 rc.1；以容器内实际为准）。
- 设置槽：`dsh-client-ui-settings/src/client/contract/slots.ts`（`settings.general.item`）；
  现有注册模式：`modules/shell/src/client/cockpit/install.ts`。
- Cordis `ctx.inject` 语义：`/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/cordis/src/registry.ts`。
- 构建：`node tools/harness-manifest/build.mjs`（0.5 s）；容器 HMR 会重载重建的 `dist`；
  cookie 与截图方法见 `LEDGER.md` 测试台现状。

## 交付与交接

- 跑：`pnpm -s nx run ui:verify`、`pnpm -s nx run mod-shell:verify`、`pnpm -s nx run dsh-harness:verify`、
  `pnpm -s nx run contract-guard:verify`（或等价命令；若因别人的半成品无关编译错误失败，只报告不修）。
- `docs/plan/design-system/THEME.md` 写清：改了哪些文件、架构、验证命令与结果、未做/风险。
- 走共享任务板 claim/complete `DSG1`，给 lead 发消息：完成度、证据路径、需要 lead 协调的事项。
- 不要顺手做阶段 2 组件库、阶段 3 资料库 UI、阶段 4 全量迁移——那些有独立任务书。
