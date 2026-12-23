# ME2 · 记忆 · 页面

工作树 `~/work/worktrees/dsh-plugins/me2`，分支 `wp/me2`，基于 `refactor/harness`（HEAD 已含 ME1 宿主与 OLD3 清理）。先读 `M2-RULES.md`。要起 DSH 时端口 **13217**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-me2/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

ME1 把 Horon 宿主搬进了 `modules/memory`（360 条测试），但页面还是 K6 的占位页（`harness-memory`，order 91，标签 Memory）。ME2 把旧 `packages/dsh-horon/client.js`（3172 行、四页）拆成组件搬进 `modules/memory/src/client/`，在模块清单里换成四个真页面。

## 现状（先读）

- 旧 `packages/dsh-horon/client.js`（3172 行）：四个驾驶舱页 + 共享组件/样式/请求层。注册段（约 3110-3170 行）：
  - `cockpit.page` key `dsh-horon` order 20 标签「Horon 记忆」
  - `cockpit.page` key `horon-graph` order 22 标签「Horon 图谱」
  - `cockpit.page` key `horon-settings` order 25 标签「Horon 配置」
  - `cockpit.page` key `horon-maintenance` order 30 标签「Horon 维护」
  另有**旧控制台页**（审核/解剖控件，`packages/dsh-horon/web/` 或 console 路由）——**不归 ME2**，那是 ME3/ME4。
- `modules/memory/`：ME1 的宿主（`src/host/**`、`src/client/MemoryPage.tsx` 占位页、`module.json` 里 `pages` 只有 `harness-memory`、`project.json` 的 verify、360 条测试）。
- 页面 DOM 类名是 `.dshhw-*`（`dshhoron` 里的 `dshhw`），K13 基线用这些选择器：`.dshhw-page:has(h3:text-is("Horon 记忆"))`、`.dshhw-graph-page`、`.dshhw-page:has(h3:text-is("Horon 配置"))`、`.dshhw-page:has(h3:text-is("Horon 维护"))`——**必须原样保留**。旧 `locale/` 的中英文 key 与原文案也要保。
- 模块写法参考 `modules/context-domains/src/client/**`（CT2 拆件、`kernel` 的 `install.ts`、全局键共享、样式 `setAttribute`）与 `modules/shell`。
- `module.json` 的 `pages` → `manifest:write` → `dist/client.*.js` 懒加载块；页面组件导出名与 `export` 对上。

## 做什么

1. **拆**：3172 行 `client.js` 搬进 `modules/memory/src/client/`（单文件 ≤ 400 行；TypeScript；建议：入口/注册、样式、共享原子、四个页面各自文件、请求与数据层）。四页的组件、交互、文案、类名、降级态逐条保留；样式走设计系统（`libs/ui` 的 `.dsh-ds` / `.ds-*` / CSS 变量，设计门禁 0 违规），临时 `ensureStyles()` 之类的做法改成可清理的注入。
2. **换页**：`module.json` 的 `pages` 去掉 `harness-memory`，加四条（key/label/order 照上表，en label 照旧 `locale`）；组件导出名对上。占位页 `MemoryPage.tsx` 删掉（或只留共享壳）。
3. **测试**：为四页写新测试（`modules/memory/test/` 新文件，参考 `modules/shell/test/shell.page.test.mjs` 的 node:vm 跑真实产物块）：四页挂载渲染、标签/order、数据请求与错误态、至少两个关键交互（配置页保存、维护页动作、图谱页选中节点、记忆页检索/展示——按旧实现的实际功能挑）、样式注入与卸载清理、块按需加载。`mod-memory:verify` 从 360 涨到 360+N，0 失败 0 跳过。
4. **隔离 DSH 实测**：**只装 `dsh-harness`**（不要装旧 `dsh-horon`，同前缀路由/同页面会撞）；核对驾驶舱出现四个 horon 标签（顺序 20/22/25/30 与其它页的相对顺序），四页都能开、能点、控制台 0 error / 未捕获异常 0 / ≥400 响应 0；数据目录在隔离 `$DSH_HOME`；`horon` 宿主联动可用（挑一条：会话列表/图谱数据/维护动作）。
5. **反向验证**：改坏某页的 `data-harness-page` 或 key/order（不重生成）或一个样式注入清理 → 测试/manifest 检查必须红；还原绿。

## 地界

只许改：`modules/memory/**`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`（生成物）、`libs/dsh-api/{api-inventory.json,dsh-api.md}`（生成物）、`libs/ui/**`（最小）、`docs/plan/worklog/me2/**`。`packages/dsh-horon/**` 只读；`packages/dsh-harness/tests/**`、`packages/dsh-harness/test/*`、`tools/**`、`libs/kernel/**`、`tools/harness-manifest/test/*` 只读（要动写 BLOCKED；K13 装配与 baseline 由主会话合并后改）。**别装旧 `dsh-horon` 进隔离 DSH**，也别改旧包。

## 验收

1. `pnpm -s nx run mod-memory:verify --skip-nx-cache` 退出码 0，测试数 > 360，0 失败 0 跳过。
2. 旧包 `dsh-horon:verify` 仍 360/0/0；其余包不降（`dsh-credentials-vaultwarden` 110、kernel 104、dsh-harness 30、ui 13、mod-shell 84、mod-context-domains 134、mod-archify 238、mod-distribution 49）；`dsh-harness:verify` 30 条 exit 0。
3. `manifest:check`、`dsh-harness:build`（四个块出现）、`inventory:check`、`eslint modules`、`deps`、设计三件、`contract-guard:verify` 全 exit 0。
4. `pnpm agent:verify` exit 0（10 包 1482；`mod-memory` 数字变大允许「基线可更新」，主会话合并后重录）。
5. 隔离 DSH 实测、端口 13217 释放、反向验证红→绿两段、残留清干净。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/me2/`。
