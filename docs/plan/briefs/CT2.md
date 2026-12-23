# CT2 · 环境调控 · 页面

工作树 `~/work/worktrees/dsh-plugins/ct2`，分支 `wp/ct2`，基于 `refactor/harness`（已含 CT1 的宿主）。先读 `M2-RULES.md`。要起 DSH 时端口 **13211**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-ct2/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

CT1 把宿主搬完了（`modules/context-domains`，94 条测试）。CT2 搬**页面**：旧 `packages/dsh-context-domains/client.js` 有 1839 行单文件，按职责拆成组件进 `modules/context-domains/src/client/`，并补上该模块的两个驾驶舱页面与两个会话插槽。

## 现状（先读）

- 旧 `packages/dsh-context-domains/client.js`：`ensureStyles()` + 一大段 React `h(...)` 组件 + 注册段：
  - `conversation.hero.options` id `context-domains.skill-preset` order 20（新会话 hero 行「技能预设」下拉，选后写 session → preset）；
  - `conversation.session.header.utilities` id `context-domains.skill-dock` order -20（会话头右侧技能弹窗：列表 + token 估算 + 阅读）；
  - `cockpit.page` key `context-domains` order 35 标签「技能」；
  - `cockpit.page` key `context-domains-presets` order 36 标签「技能预设」。
- `modules/context-domains/`：CT1 的宿主（`src/host/**`、`module.json` 的 `hostRows` 一行 `harness-context`、`pages: []`、`project.json` 的 `verify`、测试 94 条）。
- `modules/shell/` 的驾驶舱与 `libs/ui` 的设计系统（`.dsh-ds` / `.ds-*` / CSS 变量）；旧包 `AGENTS.md` 的硬约束 3：样式走设计系统、禁止硬编码颜色、按钮/输入/开关/下拉/复选/卡片/列表/标签用 `.ds-*` 与 `--fs-*`/`--r-*`/`--sp-*`/`--ctl-*`。
- 旧包的 14 个测试文件是宿主侧的（CT1 已搬）；浏览器侧目前没有可搬的测试文件——你要为页面写新测试（`node:vm` 跑真实产物块，参考 `modules/shell/test/shell.page.test.mjs` / `shell.cockpit.test.mjs`）。
- 装配：`module.json` 的 `pages` → `manifest:write` → `dist/client.SkillsPage.js` 之类懒加载块；页面组件导出名要在 `module.json` 的 `export` 里对上。
- K13 页面基线装的是旧包 `dsh-context-domains`（+ `dsh-harness`）；旧包页面经旧 `cockpit.page` 槽注册、同 key 时插槽优先，所以 CT2 加页面不会让 K13 变红（跑一遍确认）。

## 做什么

1. **拆**：1839 行 `client.js` 搬进 `modules/context-domains/src/client/`，按职责拆文件（单文件 ≤ 400 行；建议：入口/注册、样式、共享 UI 原子、技能页 `SkillsPage`、预设页 `SkillPresetManagerPage`、hero 下拉、技能弹窗、数据请求与状态）。TypeScript；可用 `libs/ui` 的设计系统类与 `libs/kernel/browser` 的 translator。
2. **加页面**：`module.json` 的 `pages` 加两条：`{key:'context-domains', label:'技能', order:35, component:..., export:...}`、`{key:'context-domains-presets', label:'技能预设', order:36, ...}`。标签与 order 对旧值冻结；en 标签可照旧包 locale（查 `packages/dsh-context-domains/locale`）。
3. **加插槽**：`install.ts`（SH2 约定）或 `src/client/install.ts` 里注册 `conversation.hero.options`（id `context-domains.skill-preset`、order 20）与 `conversation.session.header.utilities`（id `context-domains.skill-dock`、order -20），要可清理（`ctx.effect`/dispose）；DOM 类名与既有行为保持一致。
4. **测试**：为页面写测试（`modules/context-domains/test/` 新文件）：两个页面挂载渲染、关键交互（阈值输入、技能目录开关/搬运调 POST、插件启停、预设新建/编辑/删除、hero 下拉写 `session → preset`）、样式注入与卸载、块按需加载。`mod-context-domains:verify` 测试数要涨（现 94）。
5. **隔离 DSH 实测**：只装 `dsh-harness`（**不要**装旧 `dsh-context-domains`，同 key 冲突旧包会赢）；核对驾驶舱出现「技能」与「技能预设」两个标签（与旧包页面文案/布局对照）、能开、关键交互走通、控制台 0 error；再验证只装旧包时页面仍正常（旧包不能被改坏）。
6. **反向验证**：把某个页面渲染改坏或把 `module.json` 的 key 改错（不重生成）→ 测试/manifest 检查红；还原绿。

## 地界

只许改：`modules/context-domains/**`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`（生成物）、`libs/dsh-api/{api-inventory.json,dsh-api.md}`（生成物）、`libs/ui/**`（确实需要共享样式时最小改动）、`docs/plan/worklog/ct2/**`。`packages/dsh-context-domains/**` 只读；`tools/**`、`libs/kernel/**`、`packages/dsh-harness/test/*`、`tools/harness-manifest/test/*` 只读（要动写 BLOCKED）。

## 验收

1. `pnpm -s nx run mod-context-domains:verify --skip-nx-cache` 退出码 0，测试数 > 94、0 失败 0 跳过。
2. 旧包 `dsh-context-domains:verify` 仍 83/0/0；`dsh-harness:verify` 30 条 exit 0；`manifest:check`、`dsh-harness:build`（新页面块出现）、`inventory:check`、`eslint modules`、`deps`、设计三件、`contract-guard:verify` 全 exit 0。
3. `pnpm agent:verify` exit 0（12 包 1409；`mod-context-domains` 数字变大 → 允许「基线可更新」，主会话合并后重录）。
4. 隔离 DSH 实测；端口 13211 释放；反向验证红→绿两段。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/ct2/`。
