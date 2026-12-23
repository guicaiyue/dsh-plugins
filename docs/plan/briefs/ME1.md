# ME1 · 记忆 · 宿主

工作树 `~/work/worktrees/dsh-plugins/me1`，分支 `wp/me1`，基于 `refactor/harness`。先读 `M2-RULES.md`。要起 DSH 时端口 **13212**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-me1/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

`packages/dsh-horon` 是剩下最大的旧包：`index.js` 1233 行宿主、`client.js` 3172 行四页界面、`harness.js` 597、`local.js` 660、`console_api.py`+`graph.py`（本地 Horon 控制台接口）、`horon.lock.json`、`horon-project/`（skill 等）、`tests/` 360 条。ME1 只搬**宿主**（含本地运行时/控制台接口/工具/行）进 `modules/memory`（K6 占位模块，现有占位页 `harness-memory`）；页面留 ME2；审核/解剖进驾驶舱留 ME3；删旧控制台与旧包留 ME4。

## 现状（先读）

- `packages/dsh-horon/`：`AGENTS.md`、`README.md`（行为契约，先读）、`index.js`（1233 行：行注册/路由/工具/本地运行时装配）、`harness.js`、`local.js`、`env.js`、`model-env.js`、`paths.js`、`console_api.py`、`graph.py`、`horon.lock.json`、`horon-project/`、`locale/`、`scripts/{assemble,verify}.mjs`、`tests/`（`node --test`，360 条）、`test/host-smoke.mjs`。
- `modules/memory/`：K6 占位模块（`module.json`：页面 key `harness-memory`、label Memory、order 91；`src/host/index.ts` 一行匿名信息路由；`src/client/MemoryPage.tsx`；`test/`）。ME1 把宿主换成真实现，**占位页保留**（ME2 再换成四页）。
- 装配与模块写法参考 `modules/shell/`、`modules/context-domains/`、`modules/distribution/`；`libs/kernel`（鉴权闸/原子写/数据目录/文案/包内文件定位）。
- 冻结面（在旧包 `AGENTS.md`/`README.md` 与 `tools/contract-guard/identifiers.json` 里找）：路由前缀与路由、工具名与参数、本地运行时/控制台端口与协议、数据与锁文件（`horon.lock.json`）、locale 键、`horon-project/` 与 skill 位置、页面 key（ME2 冻结）。
- K13 页面基线装的是旧包 `dsh-horon`（四个 horon 页面由旧包注册）；旧包不删，360 条测试继续过。

## 做什么

1. **搬宿主**：把 `index.js`、`harness.js`、`local.js`、`env.js`、`model-env.js`、`paths.js`、`console_api.py`、`graph.py`、`horon.lock.json`、`horon-project/`、`locale/` 等宿主侧资产搬进 `modules/memory/`（TS 化你能改的部分；Python 文件与锁文件原样搬并调好路径解析；单文件 ≤ 400 行，`index.js` 1233 行按职责拆）。旧包文件只读、**本轮不删**。
2. **测试**：旧包 `tests/` 360 条里**宿主侧**的用例逐条搬到 `modules/memory/test/`（`node --test` `.mjs` 或保留原 runner 并让 `mod-memory:verify` 跑到；断言强度只能升；旧包 360 条仍全过）。`modules/memory` 现在没有 `verify` 目标（K6 占位），要补（typecheck + node --test / 你的 runner）。`mod-memory:verify` 测试数要涨。
3. **数据与运行时兼容**：`$DSH_HOME` 下的数据目录/文件、`horon.lock.json`、本地运行时装配路径、控制台接口（`console_api.py`/`graph.py`）路径解析都要在隔离目录下工作；**不要**读/写真 `~/.dsh`（测试用假 DSH_HOME）。
4. **隔离 DSH 实测**：只装 `dsh-harness`（不要同时装旧 `dsh-horon`，同名路由/工具会撞）；核对宿主行 ACTIVE、工具注册（`ctx.tools`）、路由 401→200、horon 本地运行时能起/停（若依赖宿主机 Python/进程，写清实测到哪一步）、控制台 0 error。
5. **反向验证**：改坏一条冻结路由或工具参数 → 对应测试必须红；还原绿。

## 地界

只许改：`modules/memory/**`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`（生成物）、`libs/dsh-api/{api-inventory.json,dsh-api.md}`（生成物）、`libs/ui/**`（最小）、`pnpm-lock.yaml`（确需加依赖才动）、`docs/plan/worklog/me1/**`。`packages/dsh-horon/**` 只读；`tools/**`、`libs/kernel/**`、`packages/dsh-harness/test/*`、`tools/harness-manifest/test/*` 只读（要动写 BLOCKED）。

## 验收

1. `pnpm -s nx run mod-memory:verify --skip-nx-cache` 退出码 0，测试数 > 0、0 失败 0 跳过。
2. 旧包 `dsh-horon:verify` 仍 360/0/0；其余四旧包 83/34/110/217 不变；`dsh-harness:verify` 30 条 exit 0（要改期望写 BLOCKED）。
3. `manifest:check`、`dsh-harness:build`、`inventory:check`、`eslint modules`、`deps`、设计三件、`contract-guard:verify` 全 exit 0。
4. `pnpm agent:verify` exit 0（12 包 1414；`mod-memory` 由主会话合并后加进 `tools/baseline/record.mjs`）。
5. 隔离 DSH 实测、端口 13212 释放、反向验证红→绿两段。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/me1/`。