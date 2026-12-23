# CR2 · 凭证 · 页面与收尾

工作树 `~/work/worktrees/dsh-plugins/cr2`，分支 `wp/cr2`，基于 `refactor/harness`（已含 CR1 的 `modules/credentials` 与 V6 门面）。先读 `M2-RULES.md` 与 `V6.md`。要起 DSH 时端口 **13222**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-cr2/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

CR1 搬了凭证宿主（124 条测试）。CR2 收尾：把旧 `packages/dsh-credentials-vaultwarden/client/client.js`（1764 行）的「凭证库」页搬进 `modules/credentials/src/client/`、在模块清单里加该页、**删掉最后一个旧包** `dsh-credentials-vaultwarden`，并把 K13 装配、契约守卫、基线、文档里所有旧包引用清干净。做完 `packages/` 下就没有旧插件包了（只剩 `dsh-harness` + 移动端相关 + 共享包）。

## 现状（先读）

- 旧 `packages/dsh-credentials-vaultwarden/`：`client/client.js`（1764 行，页面 key `credentials-vaultwarden`、标签「凭证库」、order **30**、选择器 `.dsh-cv-page`、locale、`ensureStyles` 之类）；`test/mock-vault.mjs`（**K13 的 `packages/dsh-harness/tests/pages/mock-vaultwarden.mjs` 现在从旧包路径读它**）；`test/` 里 CR1 没搬的 11 条：`ui-selfcheck` 10 条（页面自检，CR2 搬）、`pack` 1 条（旧 npm 包产物，随包删）。
- `modules/credentials/`：CR1 的宿主（`src/host/**`、`module.json`：`hostRows` 一行 `harness-credentials`、`pages: []`、`project.json` 的 verify、124 条测试）。V6：常开行占 `credentials` 服务名，`backend` `.volatile()`，默认 `local`（vaultwarden **默认关**，配了 `serverUrl`/`account`/`password` 才切过去——这就是「默认关」的落地口径，写清在页面与 README）。
- K13（`packages/dsh-harness/tests/pages/`）：装配只装 `dsh-harness` + `dsh-credentials-vaultwarden`（旧包），用户层补丁里配 `credentials-vaultwarden` 的假 Vaultwarden 并**关掉 `harness-credentials`**；`baseline.json`/`page-catalog` 里凭证页 `plugin` 还指旧包。
- 契约守卫：`tools/contract-guard/identifiers.json` 里 credentials 的 source 仍指旧包（`value`/`match` 冻结、只改 `source.file:line`；mutable 的 `package.*` 按规则删或改）。
- 旧包里 `test/mock-vault.mjs` 与 `docs/`、`assets/` 等文档性内容：搬走需要的（mock 到模块内 `modules/credentials/test/mock-vault.mjs`），随旧包删的记在 RESULT。

## 做什么

1. **页面**：`client.js` 1764 行拆进 `modules/credentials/src/client/`（TypeScript、单文件 ≤ 400 行、样式走设计系统、`install.ts` 可清理注入）；`module.json` 的 `pages` 加 `{key:'credentials-vaultwarden', label:'凭证库', order:30, ...}`（en 照旧 locale；根元素带 `data-harness-page="credentials:credentials-vaultwarden"` 之类，选择器 `.dsh-cv-page` 保持）。默认关：页面/文案/行为体现 vaultwarden 后端默认关、门面用 local 后端。
2. **测试**：旧 `ui-selfcheck` 10 条行为搬进 `modules/credentials/test/`（+ 页面新测试：挂载/渲染/开关与保存/错误态/样式注入卸载/块按需加载），`mod-credentials:verify` 124 → 124+N，0 失败 0 跳过。
3. **删旧包**：`git rm -r packages/dsh-credentials-vaultwarden`；把 `test/mock-vault.mjs` 先搬到 `modules/credentials/test/mock-vault.mjs` 并改 `packages/dsh-harness/tests/pages/mock-vaultwarden.mjs` 的路径（归你改，主会话授权）；`pnpm-lock.yaml` 去 importer；`record.mjs` 删 `dsh-credentials-vaultwarden`（110）并更新 `mod-credentials` 数字；README 同步。
4. **K13**（授权你改 `packages/dsh-harness/tests/pages/{start-dsh.mjs,page-catalog.mjs,baseline.json}`）：
   - 装配只装 `dsh-harness`（`PACKAGES = ['dsh-harness']`）；
   - 用户层补丁改成给 `harness-credentials` 配假 Vaultwarden 的 `serverUrl`/`account`/`password`（行 id `harness-credentials`，不再有 `credentials-vaultwarden` 行；不再需要关任何行）；
   - 凭证页 `plugin` → `dsh-harness`、`source` → `modules/credentials/module.json:<行号>`；其余九页不动。`K13_PORT=13223` 跑 playwright → **13 passed**。
5. **契约守卫**：credentials 的 source 改 `modules/credentials/**`（`value`/`match` 不动；mutable 的 `package.dsh-credentials-vaultwarden` 按规则删或改），`report.mjs` 重生成；`contract-guard:verify` 不可变 0 失败。
6. **全仓现役引用清干净**：`tools/design/install-targets.mjs`、`tools/eslint.boundaries.config.mjs`、`tools/mobile/check-mobile-runtime.mjs`、`.github/workflows/*`、`tools/harness-manifest/check-isolated.mjs`（若行/页期望含 credentials）、`libs/kernel/README.md`、`docs/dsh-0.3-compat.md`、`CODEOWNERS`、各 README（`packages/dsh-harness/README.md`、`modules/credentials/README.md`）、根 `package.json`/`nx.json` 若有。旧包名在 `docs/plan/**`、历史文档、冻结标识值（路由/存储键/服务名/页面 key）里保留。
7. **反向验证**：改坏契约一条 `match` → 守卫红；或改页面 key/order → 测试或 manifest 检查红；还原绿。

## 地界

只许改：`modules/credentials/**`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`（生成物）、`packages/dsh-harness/tests/pages/**`（授权改 K13）、`tools/contract-guard/**`、`tools/baseline/**`（`record.mjs`+README，`verify-baseline.json` 留主会话重录）、`tools/design/install-targets.mjs`、`tools/eslint.boundaries.config.mjs`、`tools/mobile/check-mobile-runtime.mjs`、`tools/harness-manifest/check-isolated.mjs`、`.github/workflows/**`、`libs/dsh-api` 生成物、`pnpm-lock.yaml`、`docs/plan/worklog/cr2/**`、其余现役引用文件。`packages/dsh-credentials-vaultwarden/**` 是要删的对象（先搬后删）。`packages/dsh-harness/test/*` 只读（要改写 BLOCKED）；`libs/kernel/**` 只读。

## 验收

1. `pnpm -s nx run mod-credentials:verify --skip-nx-cache` 退出码 0，测试数 > 124，0 失败 0 跳过。
2. `ls packages/` 没有 `dsh-credentials-vaultwarden`；`pnpm install --frozen-lockfile` exit 0；其余包不降（`dsh-horon` 360、kernel 104、dsh-harness 30、ui 13、mod-shell 84、mod-context-domains 134、mod-archify 238、mod-distribution 49、mod-memory 374、mod-credentials >124）。
3. `manifest:check`、`dsh-harness:build`、`inventory:check`、`eslint modules`、`deps`、设计三件、`contract-guard:verify` 全 exit 0；`tools/harness-manifest/check-isolated.mjs` 实跑 PASS（`HARNESS_CHECK_PORT=13224`）。
4. `pnpm agent:verify` exit 0（`record.mjs` 已改、`verify-baseline.json` 待主会话重录时可报 verify-target-missing，如实写）。
5. K13 `K13_PORT=13223` → 13 passed；隔离 DSH 实测（只装 `dsh-harness`）；端口 13222/13223/13224 释放；反向验证红→绿。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/cr2/`。
