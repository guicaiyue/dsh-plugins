# DSG7 · 阶段 5 持续约束：检查器升级、矩阵测试、K13/视觉、作者规则

你是 `guard` 代理。先读：`docs/plan/dsh-design-system.md`（尤其「如何证明已接管」与阶段 5）、
`docs/plan/design-system/LEDGER.md`、`THEME.md`、`UIKIT.md`、`UPSTREAM-MAP.md`、
`docs/plan/design-system/INVENTORY.md`、`docs/plan/design-system/TESTBED.md`、
`tools/design/README.md`、`tools/design/docs/RULES.md`、`tools/design/visual/README.md`、
`packages/dsh-harness/tests/pages/README.md`。
背景：阶段 1–3 已完成并验收（全局主题、`libs/ui-react`、资料库、设计页四视图）；阶段 4 全量页面迁移
在另一批代理并行进行（12 页已迁移/正在迁移，试点插件更新与凭证库已有范例）。你负责**工具与门禁**，
不迁移页面；发现页面违规只记录并报告，不代改业务页（属于阶段 4 代理的范围）。

## 允许写的范围

- `tools/design/**`（**除 `tools/design/system/**` 外的全部**：`lib/`、`cli.mjs`、`tokens.mjs`、`test/`、`docs/`、`visual/`、`second-opinion/`）
- `design/lint-baseline.json`、`design/lint-allow.json`（基线只减不增；例外须有范围与理由）
- `packages/dsh-harness/tests/pages/**`（K13：`pages.spec.mjs`、`page-catalog.mjs`、`baseline.json`、`start-dsh.mjs` 等）
- `modules/shell/skills/dsh-design/**`（skill 说明更新）
- `libs/ui/README.md`、`libs/ui-react/README.md`（只补「检查器/规则/skill 入口」的段落，不碰代码）
- `docs/plan/design-system/CONSTRAINTS.md`、`docs/plan/design-system/evidence/constraints/**`

不要改：`libs/ui/src/**`、`libs/ui/spec/**`、`libs/ui/design/**`（规范真源）、`libs/ui-react/src/**`、
`modules/*/src/**`、`modules/shell/src/**`、`tools/design/system/**`、`tools/contract-guard/**`、
`tools/harness-manifest/**`。若发现规则需要改规范真源/组件，先发消息给 lead。

## 1. 扩展 `tools/design` 检查器（AST / token / 基线）

在**不推翻现有接口契约**（`lib/contracts.mjs` 的 `RULES`、`Baseline`、报告格式）的前提下：

1. **扫描面补全**：现有提取器覆盖 CSS/模板字符串/JSX/行内样式；补上方案点名的：
   - JSX 属性与文本里的颜色/尺寸字面量（如 `style={{ color: '#fff' }}`、`fill="#123456"`、`stroke="rgb(...)"`）；
   - `createElement` / `h(` 调用里的样式对象与 class 名；
   - DOM 命令式写入（`el.style.color = '#fff'`、`style.setProperty('--x', '...')`、`setAttribute('fill', ...)`、`innerHTML` 里的样式串）；
   - 模板字符串/数组 `join` 拼的 CSS（已有，确认覆盖 `cssText`）；
   - SVG 属性与 `<style>` 内颜色。
   - `no-custom-component` 要能认出**业务自造按钮/输入/开关/弹窗**（raw `<button>`/`<input>`/`<select>`/`role="dialog"` 等页面壳与 `.xxx-btn` 类），并给出正确修法提示（换 `@dsh-harness/ui-react`）；
   - 新增/强化规则：`no-raw-color`（含 SVG/JS 属性）、`fs-on-scale`/`radius-on-scale`、`no-inline-style-literal`、`no-fixed-width`（按现有置信度模型），以及**「局部覆盖共享控件」**检查（业务 CSS 给 `.ds-*` 写覆盖规则/重定义 `--bg` 等角色变量到局部作用域；需给出 scope 与例外机制）；
   - **新入口漏登记**：`modules/*/module.json` 的 `pages[]` 与 `data-harness-page` 根标记、K13 `page-catalog` / `visual/targets.json` 三处一致性（可由检查器/单独脚本报错，并纳入 Nx 目标）。
   注意白名单：`libs/ui/spec/**`、`libs/ui/design/**`、`libs/ui/src/generated/**`、`libs/ui-react` 自身的 `.ds-*` 样式、`modules/*/src/host/**` 不参与页面样式规则（现有 `discover` 已有部分）；别把 `libs/ui-react` 的类名当违规。
2. **反例测试**（`tools/design/test/`，`node --test tools/design/test/*.mjs`）：用 fixture 证明能拦住：
   - 业务自造按钮（`<button>` / `createElement('button')` / `.xxx-btn`）；
   - 绕过主题写死颜色（CSS、JSX style、SVG fill、DOM style、模板字符串）；
   - 局部覆盖共享控件（`.ds-btn { ... }` / `.dsh-ds { --text: #... }` 在业务文件里）；
   - 新入口漏登记（module.json 页面未进 K13 catalog/targets）。
   每个反例断言「检出 + 规则 id + 位置」，并加正例（用 `@dsh-harness/ui-react`、角色变量）不误报。
3. **基线门禁加固**：`baseline --check` 已只拦新增；确认 CI/PR 必跑（`pnpm run verify` 已含 `baseline --check`）；
   在 `tools/design/README.md`/`docs/CI.md` 写明「禁止刷新基线放过新增项」；基线当前 `{}`（或新增后由阶段 4
   迁移清零）。`design/lint-allow.json` 只允许有范围+理由的业务专用绘制，不得放通用控件旧实现；
   若阶段 4 代理需要临时例外，由 lead 统一决定，你不要替他们加。
4. **组件引用与渲染结果**：检查不能只看类名出现次数；在报告/矩阵中统计 `@dsh-harness/ui-react` 的
   实际 import/使用（从 `contracts.json` 映射）与未迁移页；对「使用了共享组件但本地又覆盖其样式」给告警。
5. **token 审计**：`tools/design/tokens.mjs audit` 已做主题/模式 parity 与对比度；补：
   角色/阶梯在 `ui-spec.json` 与 `designs/*.json`、`dsh-map.json`、`kit.css` 的一致性；
   新增 token（如发现 kit 缺类、`UI_REACT_CSS`）时纳入检查；确保 `UI_REACT_CSS`/`kit.css` 无颜色字面量
   （uikit 已有 contracts.test，可复用其逻辑或调用其导出，不复制两份）。

## 2. 72 组合矩阵 + 行为场景（真实安装包 K13 与视觉测试）

按方案「用真实安装包扩展 K13 与视觉测试」：

1. **K13（`packages/dsh-harness/tests/pages/**`，真实 link 安装包）**：
   - 三设计（stone/mist/paper，经 `localStorage['dsh-design-system:design']` + 刷新/或设计页设置）×
     两明暗（宿主 `theme` 偏好或 `prefers-color-scheme` + `data-ds-dark-theme` 校验）× 12 页（来自
     `module.json`，页面增加自动扩展，不硬编码 12）共 72 个基础组合。
   - 每个组合：打开页面，断言根 `.dsh-ds` 存在、关键 token 值（`--bg`/`--text`/`--accent` 等）等于
     `tools/design/system/lib/design-data.mjs` 的期望（从 `libs/ui/design/**` 计算，不手写第二份）；
     对代表元素（页面根/主按钮/输入/卡片/标签等，按页配置或启发式）断言计算样式（颜色/字号/圆角/高度）
     与期望一致；无未捕获异常/失败请求/页面错误。
   - 行为场景（可复用/扩展 K13）：系统明暗变化（`emulateMedia` 或设置切换）、冷启动直达业务页
     （不经设计页）、离开设计页样式不消失、跨窗口同步、窄面板（390px）、键盘（Tab/Esc/焦点恢复）、
     弹窗内切主题、整包禁用与重新启用（保留偏好）、卸载、缺 `theme` 服务降级、其他插件覆盖共存
     （第三方 `--dsw-*` 覆盖叠加/顺序）、资料服务异常（503）不影响主题与页面。
   - 首屏网络记录：断言打开业务页/设计页首屏未请求资料库详情（`/preview`、`/get`），设计页首屏
     不加载 974 条详情（列表分页）；`dist/client.*` 各页按需。
   - 更新 `baseline.json`（选择器/标签/顺序仍与 `module.json` 一致）；页面选择器若因阶段 4 迁移变化，
     以 `data-harness-page="<module>:<key>"` 为稳定锚，不依赖内部类名。
2. **`tools/design/visual/check.mjs`**：目标从 7 扩到从 `module.json`/inventory 自动生成的 12 页；
   支持 `--designs stone,mist,paper`、`--themes light,dark`（主题切换用页面 API/store + `emulateMedia`；
   不要只改 `dataset.dsDesign` 模拟），输出 72 张截图 + 期望样式表/差异报告到 `out/`；
   README 说明「真实安装包以 K13 为准，本工具用于 3080 迭代」。
3. 运行证据（写 `evidence/constraints/**`）：
   - `node --test tools/design/test/*.mjs`（含反例）；
   - `node tools/design/cli.mjs lint --all --fail`、`node tools/design/cli.mjs baseline --check`、
     `node tools/design/tokens.mjs audit`；
   - 3080 上矩阵/视觉（若某些页阶段 4 未完成，记录哪些页仍红、与 lead 对齐后重跑）；
   - K13：`cd packages/dsh-harness && pnpm exec playwright test`（若 Horon 运行时缺，先
     `node tools/harness-manifest/assemble-horon.mjs` 或说明环境缺口；不要改 K13 隔离/装包机制）；
   - 若 K13 全量 72 组合耗时过长（> ~10 分钟），拆成独立 test 但保持默认命令覆盖全矩阵，并在
     `CONSTRAINTS.md` 记录耗时与命令。

## 3. 作者规则、skill、模板与迁移清单

- 更新 `modules/shell/skills/dsh-design/SKILL.md`：先查生产组件目录（`libs/ui-react` / contracts），
  再查资料库（页面 `/api/harness/design-library` 或 `design_library` 工具）；页面根 `.dsh-ds`；用
  `@dsh-harness/ui-react` 而不是自造；新增变体要补行为/主题测试并登记对应关系；资料提示词只作参考；
  主题/宿主换肤/设置项/portal 根/`UI_REACT_CSS` 的新事实；旧的「宿主换装暂时没有搬过来」等过期段落必须改。
- `libs/ui/README.md`、`libs/ui-react/README.md` 补检查器/规则/测试入口链接（不重写正文）。
- 更新 `tools/design/README.md`、`tools/design/docs/RULES.md`（新规则、反例、基线政策、Nx/PR 门禁说明），
  并在 `docs/plan/design-system/CONSTRAINTS.md` 写：
  - 新增/强化规则清单与反例测试；
  - 检查器扫描面（JSX/createElement/DOM/SVG）与已知盲区；
  - 基线/例外政策与当前状态（应为 0 或只剩有理由的白名单）；
  - 72 矩阵与行为场景的执行命令、耗时、证据路径、覆盖缺口；
  - 页面新增时如何自动扩展（module.json → inventory → targets/K13 → 检查）；
  - PR/Nx 门禁：哪些命令必跑（`pnpm run verify`、`baseline --check`、`tokens audit`、
    `contract-guard:verify`、清单检查、K13/矩阵触发条件：主题/组件变更跑全矩阵，PR 跑受影响页）；
  - 迁移清单/页面模板入口（若需要新增 `docs/plan/design-system/PAGE-TEMPLATE.md`，可写在该目录）。
- 走共享任务板：claim → complete；给 lead 发 ≤20 行：完成项/命令结果/基线数字/K13 条件（Horon 运行时是否具备）/证据路径/阶段 4 未完成导致的红项。
