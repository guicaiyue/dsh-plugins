# ME2 · 进度

- [x] 读 `M2-RULES.md` / `ME2.md` / `packages/dsh-horon/AGENTS.md` + `README.md`；摸清拆件与测试写法（`modules/context-domains/src/client/**`、`modules/shell/test/shell.page.test.mjs`）
- [x] `pnpm install --frozen-lockfile --offline`（exit 0；根 `.npmrc` 未动）
- [x] 拆 `packages/dsh-horon/client.js`（3172 行）进 `modules/memory/src/client/**`（单文件 ≤ 400 行）
- [x] `module.json` `pages` 去掉 `harness-memory`、换四页；`dsh-harness:manifest:write`；`build` 出现四个块 `client.{ConsolePage,GraphPage,SettingsPage,MaintenancePage}.js`
- [x] 占位页 `MemoryPage.tsx` 删除
- [x] 新测试 14 条（`pages.test.mjs` 9 + `pages-contract.test.mjs` 5）；`mod-memory:verify` 374/0/0
- [x] 共享测试最小更新（lead 授权）：`packages/dsh-harness/test/entry.test.mjs` 3 处、`modules/shell/test/shell.cockpit.test.mjs` 3 处
- [x] 维护页 model 再拆 `state.ts` / `actions.ts` / `panels.tsx`（单文件最大 377 行）；重构建 + 重跑页面测试 14/14
- [x] 隔离 DSH 实测（端口 13217 / `/home/xirizhi/work/tmp/2026-12-23/iso-me2/home`，只装 `dsh-harness`，在最终代码上重跑）：PASS 48 / FAIL 0（`evidence/isolated-dsh.txt`）
- [x] 反向验证红→绿三段：改坏 `data-harness-page`、改 `order` 不重生成、去掉样式卸载清理（`evidence/reverse.txt`）
- [x] 全量验收：`agent:verify` 7/7（10 包 1496，mod-memory 374）/ manifest:check / eslint modules / deps / design 三件 / contract-guard / inventory:check 全 exit 0
- [x] 工作记录：`PROGRESS.md` / `BLOCKED.md` / `RESULT.md` / `evidence/**`
- [x] 合入 `refactor/harness`（基线 1496 / K13 只装 dsh-harness+credentials / 四页 horon 归模块）；`check-isolated.mjs` 改现役装配（7 行 / 9 页 / 四页 Horon 块 / auth 状态路由 / 允许失败白名单），13219+iso-me2-chk 实跑 45 PASS 0 FAIL；README 同步；临时目录清理、端口释放
