# CR2 · 进展

- 分支 `wp/cr2`，起点 `2e08b36`（CR2 任务书）；工作树 `~/work/worktrees/dsh-plugins/cr2`。
- 2026-12-24 04:00 开工；`pnpm install --frozen-lockfile` 通过。提交：`08279b0`（mech 机械清理），其余见 `RESULT.md`。

## 计划与状态

| 步骤 | 状态 | 证据 / 备注 |
| --- | --- | --- |
| 0 读规矩与现状（M2-RULES / CR2 / V6 / 旧包 AGENTS / K13 / 旧 client.js） | 完成 | 旧 client.js 1764 行分块读；拷到 `/home/xirizhi/work/tmp/2026-12-23/cr2-ref/` 备查 |
| 1 页面搬进 `modules/credentials/src/client/`（TSX，单文件 ≤400 行；文案 `src/shared/messages.ts`；样式 `useEffect` 注入） | 完成 | 13 个文件；`module.json` 加页面（key `credentials-vaultwarden` / label 凭证库 / order 30）+ `disableRows` |
| 2 宿主页面 API 接线（`page-api.ts` + `registerStateRoute` + facade `pageDelegate`） | 完成 | CR1 只搬了函数没接线；不接线删旧包后 8 条路由没人注册 |
| 3 测试：旧 ui-selfcheck 10 条行为搬入 + 页面新测试（默认关/挂载/样式/按需块/错误态）+ page-api 测试 | 完成 | `mod-credentials` 124 → **143**（+19：6 自检 + 18 新测试文件） |
| 4 删旧包 `packages/dsh-credentials-vaultwarden` | 完成（mech `08279b0`） | git rm 57 文件；`pnpm-lock.yaml` 去 importer；`pnpm install --frozen-lockfile` exit 0 |
| 5 K13：只装 `dsh-harness`、补丁改 `harness-credentials`（backend=vaultwarden + 三字段）、mock 路径、page-catalog/baseline、**13 → 15** 条 | 完成 | 实测 `15 passed (1.8m)`，端口 13223 释放 |
| 6 契约守卫：credentials 4 条 source 改新家；重生成报告 | 完成 | `contract-guard:verify` exit 0（不可变 41 条 0 失败）；反向改坏 match → 红 → 还原绿 |
| 7 默认装配自洽（CR1 检查补充）：清单能力 `disableRows` 停用内置 `credentials` 行 | 完成 | `cordis.patch.yml` 顶层 `- id: credentials / disabled: true`；13222 实测启动日志 2 行无冲突；反向去掉 disableRows → 日志出 `did not activate: 1` + `has been registered: 1` |
| 8 `check-isolated.mjs` 加断言（启动日志、内置行 disabled、门面行 ACTIVE） | 完成 | `HARNESS_CHECK_PORT=13224` → **48 PASS / 0 FAIL** |
| 9 门面自检读 DSH 运行时声明（不是 hoist 0.1.1-rc.2） | 完成 | `resolveDshCredentialsDeclaration()`；测试钉住同版本且不是 hoist；6 条自检测试通过 |
| 10 `session.ts` 423 行 / `provider.ts` 545 行拆到 ≤400 | 完成（splitter） | 新 `session-lifecycle.ts`(189) / `provider-{internals,seam,page}.ts`；`session.ts` 280、`provider.ts` 97；行为逐字节等价 |
| 11 全仓现役引用清理 | 完成（mech） | 残留只剩历史注释/冻结标识值；`modules/shell` 注释与 `modules/memory` 硬编码 9 页清单已同步 |
| 12 文档：`modules/credentials/{AGENTS,README}.md` 重写/修订、根 README、`tools/harness-manifest/README.md`、`tools/baseline/README.md` | 完成 | 「默认关」写成可验收口径（`backend` 默认 local；vaultwarden 要 backend+三字段） |
| 13 基线数字：`record.mjs` + README | 完成 | dsh-harness 30→31、mod-credentials 124→143、删旧包 110 → 10 包 **1530**；`verify-baseline.json` 留主会话 |
| 14 验收实跑（verify / 门禁 / 设计三件 / 隔离 DSH / 反向验证） | 完成 | 见 `RESULT.md` |
| 15 提交 + 工作记录 | 完成 | 见 `RESULT.md` 提交段 |

## 返修轮（检查退回 5+1 条，合并 `refactor/harness` 后）

| 条 | 状态 | 证据 |
| --- | --- | --- |
| L1 默认关口径统一（页面 + module.json/AGENTS/dsh-0.3-compat） | 完成 | 单测 + check-isolated + en/zh 真实 DSH 探针 |
| L2 `/state` 必带 `backend`（page-api 补）+ 页面去兜底 + 无后端面板 | 完成 | page-core 5 条（含真实形状）、client-selfcheck 15 条 |
| L3 回退文案改事实（停用行/卸载包两种后果） | 完成 | README/AGENTS/根 README + README 断言 |
| L4 `disableRows` 快门禁（`missingDisableRows` + `--check` 点名 + 两个测试） | 完成 | manifest 测试 11 条、credentials.module 3 条；正反验证 |
| L5 默认 local 凭证页进 `check-isolated`（12 页）+ K13 README 分工 | 完成 | check-isolated **54 PASS / 0 FAIL**；K13 **17 passed** |
| L6 en 标签 | 核实无需改（`libs/kernel/src/locale.ts:48` 已有 en 标题；实测 en-US tab `Credential vault`） | `en-probe.mjs` 输出 |

## 分工

- `mech`（子代理）：契约守卫、全仓引用、删旧包 + 锁文件、README 首版、`mech.md`。
- `tester`（子代理）：`test/credentials.client-selfcheck.test.mjs`（14 条）与 `test/credentials.page-core.test.mjs`（4 条）。
- `splitter`（子代理）：`session.ts` / `provider.ts` 拆文件（≤400 行，行为等价）。
- `k13`（子代理）：K13 六个文件 + 13→15 条新测试 + 实跑 Playwright。
- 本代理：页面 13 个文件、宿主接线/`page-api.ts`/自检解析、`disableRows` 清单能力、`check-isolated` 断言、AGENTS/README、基线数字、集成验收与反向验证、提交。

## 已知遗留（详见 BLOCKED.md）

- `pnpm agent:verify` 报 `verify-target-missing: dsh-credentials-vaultwarden`（`verify-baseline.json` 未重录，任务书要求留给主会话）。
- `tools/agent/README.md:209` 示例路径仍指旧包（`tools/agent/**` 归主会话）。
- K13 补丁多了 `backend: vaultwarden`（门面默认 local，只配三字段不会切；口径已写进文档/页面）。
