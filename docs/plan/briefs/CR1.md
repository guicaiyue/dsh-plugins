# CR1 · 凭证 · 宿主

工作树 `~/work/worktrees/dsh-plugins/cr1`，分支 `wp/cr1`，基于 `refactor/harness`。先读 `M2-RULES.md` 与 `V6.md`（凭证门面方案，方案已验证）。要起 DSH 时端口 **13218**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-cr1/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

旧 `packages/dsh-credentials-vaultwarden` 是最后一个还没搬的旧包（110 条测试、21 个测试文件）。它用私有 Vaultwarden 账号替换 DSH 的 `credentials` provider。CR1 搬**宿主**进 `modules/credentials`（新模块，id `credentials`），按 **V6 的门面方案** 落地：常开行占 `credentials` 服务名，后端用 `backend` `.volatile()` 字段切换，内置 local 后端挂 `ctx.isolate('credentials')` 子 fiber。页面与收尾留 CR2（凭证库页面、默认关、删旧包）。

## 现状（先读）

- `packages/dsh-credentials-vaultwarden/`：`AGENTS.md`、`README.md`（行为契约，以它们为准）、`index.js`、`lib/*.js`（`session.js` 1254 行、`vault-client.js` 288 行等，合计约 3807 行）、`client/`（页面，CR2 的活，本轮不搬）、`locale/`、`assets/`、`test/`（21 个测试文件、110 条）、`cordis.patch.yml`（**两条无条件补丁**：`credentials` 与 `credentials-vaultwarden` 行）。
- 配置只有 `serverUrl`/`account`/`password`（明文随 profile 配置，`--dump-config` 可见）；回退必须停用整个 bundle；首次启动要求 Vaultwarden 可达。`test/mock-vault.mjs` 是本地假 Vaultwarden（K13 也在用：`test/mock-vault.mjs` 路径被 `packages/dsh-harness/tests/pages/start-dsh.mjs` 依赖——**不要动它**，保持原位）。
- V6 门面要点（以 `briefs/V6.md` 为准）：常开行 `harness-credentials`（`dsh-harness/credentials`）占 `credentials` 服务名，`ctx.provide('credentials', ...)` 转发 9 个接口方法；`backend` 字段 `.volatile()`；内置 local 后端在 `ctx.isolate('credentials')` 子 fiber 里提供真实实现；`await` 后端初始化后再转发；写请求串行化并排空；切换后端时整体换 record 空间（在设置页文案写明）；DSH 将来加第 10 个抽象方法时门面没兜底要自检（加测试）。
- 模块写法参考 `modules/shell`、`modules/context-domains`、`modules/memory`（宿主行 + `src/host` TS + `libs/kernel` 的鉴权闸/原子写/数据目录）。
- **不要**动 `packages/dsh-credentials-vaultwarden/**`（旧包只读、本轮不删），它的 110 条测试继续过。`test/mock-vault.mjs` 与旧 `test/` 不改。

## 做什么

1. **建模块**：`modules/credentials`（id `credentials`；`pnpm -s nx g tools:add-module credentials` 起手；宿主行 `harness-credentials`，`subpath: credentials`；`pages: []` 留 CR2）。
2. **搬宿主 + V6 门面**：把旧宿主逻辑改 TypeScript 进 `src/host/**`（单文件 ≤ 400 行；拆 `session.js` 1254 行为多文件）；按 V6 实现门面行与 local 后端、`backend` `.volatile()`、`ctx.isolate`、写串行化、初始化等待、切后端换 record 空间与自检。
3. **测试**：旧 21 个测试文件的 110 条逐条迁到 `modules/credentials/test/`（vitest，参考 `modules/archify` 的 vitest 配置写法；或按旧 runner，写进 RESULT），断言强度只能升；再加门面行为测试（9 方法转发、volatile 切后端、隔离、串行化、第 10 方法自检）。`mod-credentials:verify` 要跑到，测试数 ≥ 110 + 新增；旧包 110 条仍全过。
4. **隔离 DSH 实测**：只装 `dsh-harness`（**不装旧 `dsh-credentials-vaultwarden`**；若同装会两边都提供 `credentials` 服务/同路由，`harness-credentials` 在 K13 里由主会话先用用户层补丁关掉，你不用管 K13）。用 `test/mock-vault.mjs`（在旧包只读路径）起假 Vaultwarden 验证：行 ACTIVE、`credentials` 服务由门面提供、读写/切换后端走通、未配置时降级；控制台 0 error。
5. **反向验证**：改坏门面转发（如漏一个方法）或 volatile/隔离或串行化 → 测试红；还原绿。

## 地界

只许改：`modules/credentials/**`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`（生成物）、`libs/dsh-api/{api-inventory.json,dsh-api.md}`（生成物）、`libs/ui/**`（最小）、`pnpm-lock.yaml`（确需加依赖才动）、`docs/plan/worklog/cr1/**`。`packages/dsh-credentials-vaultwarden/**` 只读；`packages/dsh-harness/test/*`、`packages/dsh-harness/tests/**`、`tools/**`、`libs/kernel/**`、`tools/harness-manifest/test/*` 只读（要动写 BLOCKED）。

## 验收

1. `pnpm -s nx run mod-credentials:verify --skip-nx-cache` 退出码 0，测试数 ≥ 110 + 新增、0 失败 0 跳过（vitest 配置经主会话确认后进基线）。
2. 旧包 `dsh-credentials-vaultwarden:verify` 仍 110/0/0；其余包不降（`dsh-horon` 360、kernel 104、dsh-harness 30、ui 13、mod-shell 84、mod-context-domains 134、mod-archify 238、mod-distribution 49、mod-memory 360）；`dsh-harness:verify` 30 条 exit 0。
3. `manifest:check`、`dsh-harness:build`、`inventory:check`、`eslint modules`、`deps`、设计三件、`contract-guard:verify` 全 exit 0。
4. `pnpm agent:verify` exit 0（10 包 1482；新模块由主会话合并后加进 `tools/baseline/record.mjs`）。
5. 隔离 DSH 实测、端口 13218 释放、反向验证红→绿两段。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/cr1/`。
