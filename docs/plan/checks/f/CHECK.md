# F 轮（F1a / F1b / F2）独立复核 · CHECK

**总判断：带限定** —— F1a 隐私修复、F1b 注册表解析收敛、F2 凭证会话重构三块结论都站得住（缺陷我自己复现了；真实上游 + 真实 tarball + 真实隔离 DSH 都跑过；两组反向红→绿自己重做了）。限定 4 条，都在 F 三包之外或任务书坐标上：① `check-runtime` 端口白名单不含任务书给的 **13350–13353**（改用白名单内 13330/13331 才跑出 65 PASS）；② 全仓 `pnpm run verify` 仍红 1 条（`dsh-mobile-plugin` 既有 flake，包自 `99e287f` 未改）；③ `dsh-harness` / `mod-shell` 的 Nx test inputs 不含 `libs/kernel/src`（F1b 已披露，本轮新 clone 无缓存污染，但改 kernel 后可能假绿）；④ 真实 `~/.dsh` 被 `dsh-mobile-plugin` 测试写入 update 日志（既有问题；F 三包与我的探针全部隔离）。

- 复核对象：`refactor/harness` 当前 HEAD **`3955928`**。任务书写的 `19d4997` 之后又有两笔：`74414b6`（基线 1337）与 `3955928`（F 轮台账）；`git diff --stat 19d4997..3955928` 只有 `docs/plan/LEDGER.md`、`tools/baseline/{README.md,record.mjs,verify-baseline.json}`，**无源码变化**。F1a `0a61904`、F1b `9d00da6`/`677c3df`、F2 `3d9544b`/`a8b03cb`/`58a6463` 全部 `merge-base --is-ancestor` OK。
- 干净克隆：`/home/xirizhi/work/tmp/2026-12-23/chk-f/dsh-plugins`；`pnpm install --frozen-lockfile --offline` → `Done in 990ms ... EXIT=0`。真实锁定上游 `iso-h1/horon-repo` = `99ae275e37b1`（`assemble-horon ok: 99ae275e37b1`）。
- 隔离：所有 DSH 起在 `DSH_HOME`/`HOME` = `chk-f/iso/...`（脚本自己钉并核对子进程）；HORON_DB/LOCAL_DIR 也钉在 `chk-f/iso`。端口 13330/13331（check-runtime）、13350（F2 503 探针）、13352（K13）、13353（check-isolated）；**13350/13351 被 check-runtime 白名单拒绝**（见 §1.2）。
- 复跑脚本：`out/check/run-check.sh`（删掉 `chk-f/iso` 后可从零重跑）；探针：`out/check/probe-f1a.mjs`、`probe-dedupe.mjs`、`probe-f2-503.mjs`；证据：`out/check/evidence/`。

---

## 1. F1a 隐私（Horon 嵌入 off 的代理外发）

### 1.1 独立复现（真实锁定上游 `frontend/cli.py` + 真实子进程 + 自起监听代理）

我自己写了 `out/check/probe-f1a.mjs`（不 import 测试、不 import dev 的 repro；只 import 仓库的 `localSettings`/`runLocalCli`/`embeddingSettings`/`applyEmbeddingPolicy`/`takeEmbeddingFailures`），Python 用真实 3.12.16 + `requirements.lock.txt` 环境（从 `iso-f1a/repro/venv` 复制到 `chk-f/iso/repro/venv`，`numpy 2.5.5`、sqlite 真实落库）。**24 PASS / 0 FAIL**（`evidence/f1a-probe.json` + `f1a-probe.log`）：

- **修复前假设（旧常量 `http://127.0.0.1:1` + 六代理变量、无 no_proxy）**：代理真的收到 1 条，URL 是绝对 URL、正文是完整 `when_to_read`：
  `{"code":0,"proxyRequests":1,"firstUrl":"http://127.0.0.1:1/embeddings","firstBody":"{\"model\": \"qwen/qwen3-embedding-8b\", \"input\": [\"旧常量外发：完整 when_to_read 文本\"], \"dimensions\": 1024}"}`；旧常量 + `no_proxy` 排除回环 → 0 条且 `Errno 111`（对照）；旧常量 + `no_proxy` 不含回环 → 1 条（用户实测的缺陷路径）。
- **修复后 off 矩阵（12 组：`http_proxy`/`HTTP_PROXY`/`https_proxy+HTTPS_PROXY`/`all_proxy`/`ALL_PROXY`/六变量无 `no_proxy`/六变量 + `no_proxy` 不含回环/六变量 + `NO_PROXY` 不含回环/`NO_PROXY` 含 `/`/`no_proxy=*`/`No_Proxy` 混写/`no_proxy` 已排除回环）**：每组都 `写成功(code 0)、代理 0 条、stderr = Post-commit hook failed: <urlopen error unknown url type: off>、无 Errno 111|Connection refused|127.0.0.1:1`，耗时 155–437ms；12 组概念全部本地落库 `{"concepts":12,"concept_embeddings":0}`。`OFF_BASE_URL === 'off://embedding.invalid'`；models 钉子 `{dsh.embedding.mode:off, base:off://embedding.invalid, HORON_EMBEDDING_API_KEY:'', OPENROUTER_API_KEY:''}`。
- **双保险**：把旧常量塞进 models（无 marker）经**新**宿主 → 代理 0 条、`Errno 111`（`embeddingEnvOf` 对回环 base 也补 no_proxy）。
- **remote + 本地回环端点（宿主六代理、无 no_proxy）**：受控端点直连收到 1 条且 `Authorization: Bearer probe-key`，代理 0 条；`concept_embeddings=1`（真实 sqlite）。
- **remote 失败**：`takeEmbeddingFailures(err,'remote')` → `degraded=true`、`lastError=<urlopen error [Errno 111] Connection refused>`、`note=向量未写入：<…>（本地读写已提交；嵌入为 remote 模式…）`；代理 0 条。
- **off 失败**：`suppressed=1`、`degraded=false`、`lastError=null`、无「向量未写入」提示。

### 1.2 发布态隔离 DSH + tarball（`check-runtime`）

任务书给的 `--port 13350 --k13-port 13351` **被脚本直接拒绝**（`evidence/check-runtime-port13350-rejected.log`）：
`check-runtime failed: 端口必须在 13264–13267、13310–13313 或 13330–13333（实际 13350）`（`tools/release/check-runtime.mjs:69`）。改用白名单内 13330/13331 后 **65 PASS / 0 FAIL，EXIT=0**（`evidence/check-runtime.log`；`build/release/runtime-evidence/embedding-requests.json` = `{offModeRequests:0, offModeProxyRequests:0, upstreamControlRequests:1, legacyLoopbackProxyControlRequests:1, offSchemeProxyControlRequests:0, remoteModeRequests:2, remoteModeProxyRequests:0, remoteFailProxyRequests:0}`）：

- `/status.embedding`：`{"mode":"off","configured":false,"degraded":false,"lastError":null,"suppressed":0}`（suppressed 是数字）。
- off 零外发：受控端点 `requests=0`；宿主设 `http_proxy/https_proxy/all_proxy` 且无 `no_proxy` → `proxyRequests=0`；写 `when_to_read` 的进程 `elapsed=672ms`（<15s，不建 socket）；工具输出无 `Post-commit hook failed`、无「向量未写入」。
- 反向对照（真实上游）：旧回环钉子 + 宿主代理 → 代理 1 条、正文完整文本；off scheme + 代理 → 0 条、`unknown url type: off`。
- remote：端点 2 条（带 `Bearer check-runtime-key`）、代理 0 条、`concept_embeddings=2`、语义检索命中刚写节点、成功路径无「向量未写入」。
- remote 失败：写仍成功、输出含「向量未写入 + 原因」、warning 行被收走、代理 0 条。
- 审核 approve 200、rollback 200 且数据回到已批准版本；K13 发布态 **17 passed**（12 页，白名单 0 条）；端口 13330 已释放。

### 1.3 `mod-memory:verify`

`pnpm -s nx run mod-memory:verify --skip-nx-cache` → `Successfully ran target verify for project mod-memory and 4 tasks it depends on`；直跑 `node --test modules/memory/test` → `tests 422 / pass 422 / fail 0`（`evidence/mod-memory-verify.log`）。

**结论：F1a 站得住**（off 0 条 + 无 127.0.0.1:1 连接、off 写不阻塞、`/status.embedding` 形状对、remote 直连落库可检索、remote 失败降级、审核回退可用；限定见总判断①）。

---

## 2. F1b 注册表解析收敛

- **唯一实现**：`export (async )?function (readActiveModules|readRowActive|readRootActive|readModules|activePagesOf|fetchRegistryPayload)` 全仓只命中 `libs/kernel/src/registry-payload.ts` 的 6 个定义（`evidence/f1b-structure.log`）；`libs/kernel/src/browser.ts:10` `export * from './registry-payload.ts'`。entry `pages.ts:17` / `apply.ts:26` 与 shell `cockpit/install.ts:17-21` / `cockpit/pages.ts:23` 都从 `@dsh-harness/kernel/browser` import；`modules/shell/src/client/cockpit/registry.ts` 只剩 `createCockpitSources`/`createPageTitleLookup`（注释提到共享内核，无第二份实现）。
- **旧实现已删**：全仓 `active === true` 只剩 `libs/kernel/src/registry-payload.ts:57`（旧形状兜底）与 `modules/shell/src/host/harness-self-check.ts:110`（宿主侧自检，不是注册表解析路径）；entry/shell 无手写判定。
- **只 fetch 一次**：`evidence/f1b-dedupe.log` → `twoConcurrentSamePathFetchCalls: 1, sharedResult: true`；settle 后再调 → `2`（不缓存）；不同路径 → `3`；非 2xx → `registry HTTP 503`。`fetchRegistryPayload` 的 `inflight` 是模块级、请求 settle 即清（`registry-payload.ts:162-187`）。
- **单测数**：`node --test libs/kernel/test/*.test.ts` → **121/121**；`node --test tools/harness-manifest/test packages/dsh-harness/test` → **44/44**；`node --test modules/shell/test` → **95/95**（`evidence/f1b-tests-clean.log`）；`credentials` 171/171（同轮）。
- **反向红→绿（自己重做）**：
  1. `readRowActive` 改回 `return candidate.active === true` → kernel **5/7（2 fail：readRowActive、readRootActive）**、shell **94/95（1 fail：注册表载荷解析）**；还原 → 7/7、95/95（`evidence/f1b-reverse1.log`）。
  2. `PAGE_REPLACES_SLOT_PRIORITY` `-1 → 0` 并 rebuild → entry **12/14（2 fail：注册表优先、跨包耦合）**、shell cockpit **20/21（1 fail：跨包耦合）**；还原 rebuild → 14/14、21/21（`evidence/f1b-reverse2.log`）。
- **K13（link 模式，13352）**：`17 passed (2.1m)`，`EXIT=0`；汇总「控制台 error 0 / 未捕获异常 0 / 失败请求 0（白名单命中 0 条）」；端口 13352 空闲（`evidence/k13.log`）。
- **check-isolated（13353）**：**81 PASS / 0 FAIL**，`隔离 DSH 验证通过`，`13353 端口已释放：true`，`残留进程（13353）：无`（`evidence/check-isolated.log`）。
- **contract-guard**：`不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条` + `PASS`（`evidence/contract-guard.log`）。

**结论：F1b 站得住**（唯一实现、双消费者单次 fetch、三个包计数 121/44/95、K13 17、check-isolated 81、两组反向红绿都复现）。限定③：`dsh-harness`/`mod-shell` 的 `test` inputs 未含 `libs/kernel/src/**`（`packages/dsh-harness/project.json` inputs = `default, modules/*/src/**, tools/harness-manifest/**`；`modules/shell/project.json` inputs 只列了具体产物），F1b 已披露；本轮新 clone 无缓存污染（agent:verify 25.4s 真算 1337），但改 kernel 后不 `--skip-nx-cache` 有假绿风险。

---

## 3. F2 凭证会话重构

- **结构（自己 grep，`evidence/f2-structure.log`）**：`modules/credentials/src/host/lib/session*.ts` 8 个文件（`session.ts` + auth/legacy/lifecycle/shared/snapshot/sync/write）；`Object.assign(VaultSession.prototype` → **(none)**；`this: any|declare …: any|: any` → **(none)**；`\bany\b` 计数 = 0（7 个文件）+ `session-write.ts:1`（注释「不再靠 `any` 传递 plan 与 result」）；`session-state.ts` 已不存在；`session.ts:43 export class VaultSession implements SessionCore`；`modules/credentials/src` 的 `any` 总数 243。
- **测试**：`node --test modules/credentials/test` → **171/171 pass**；只跑会话/契约相关 10 个文件（session-contract / session / session-shape / conflict / migration / legacy / credentials.facade / mapping / provider / page-api）→ **66/66**（`evidence/f2-tests.log`）。
- **对外契约未变**：`/api/credentials-vaultwarden*`、`credentials-vaultwarden`、`.credentials.yaml`、`state.json`、`VAULTWARDEN_*` 这 35 个标识在 `99e287f` 与 HEAD 的 `modules/credentials/src` 里**集合完全一致**（`IDENTIFIERS IDENTICAL (35)`）；`contract-guard` 41/0 PASS；`package.json`/`project.json`/`api.ts` 无改动（`git diff --stat 99e287f..HEAD` 里只有 src 的 15 个文件 +1646/-1457）。
- **隔离 DSH 凭证页 + `/state`（无真实 vaultwarden）**：
  - 默认装配（`evidence/check-isolated.log:100-113`）：「凭证库」页打开、标记 `credentials:credentials-vaultwarden` 唯一、按需块 `client.CredentialsPage.js` 请求到、本页 0 未捕获异常；文本含「Vaultwarden 后端未启用」「Vaultwarden 未就绪，无法写入」，无旧 `unconfiguredHint`；带 cookie `/api/credentials-vaultwarden/state` = `{"status":200,"backend":"local","state":"unconfigured","writable":false}` + `no-store`；匿名 `/state` → **401**。
  - **503 降级**（我自己写的 `probe-f2-503.mjs`，link 装配，杀掉假 Vaultwarden，端口 13350；`evidence/f2-503-probe.log`）：**6 PASS / 0 FAIL**，`清理：portFree=true errors=[]`：`POST /state {action:refresh}` → 200 `{backend:vaultwarden, state:degraded, lastError:{code:VAULTWARDEN_NETWORK}, writable:false}`；`GET /credentials` → 200 空数组 + `no-store`；`POST /credentials/create` → **503 `vaultwarden-unavailable`**（不静默成功）；匿名 `/state` 401；凭证页渲染 `marker=1 degradedText=true pageErrors=0`，文本含「降级（仅缓存）」「VAULTWARDEN_NETWORK」「Vaultwarden 未就绪，无法写入」。

**结论：F2 站得住**（无原型拼装、session*.ts 零 any、171 条绿、行为契约测试复跑 66/66、对外标识不变、隔离 DSH 的 unconfigured 与 503 降级两条路径都实测）。

---

## 4. 门禁

| 门禁 | 命令 | 结果 |
|---|---|---|
| agent:verify | `pnpm run agent:verify` | **OK**；`7/7 道门禁通过；9 个包 1337 个测试（fail=0, skipped=0）`；9 包计数与基线逐一相等（`dsh-harness 44 / kernel 121 / archify 248 / context-domains 164 / credentials 171 / distribution 59 / memory 422 / shell 95 / ui 13`）；`evidence/agent-verify.log` |
| eslint | `pnpm exec eslint modules libs packages/dsh-harness` | exit 0，无输出 |
| deps | `pnpm -s nx run workspace-tools:deps --skip-nx-cache` | `✔ no dependency violations found (1689 modules, 6843 dependencies cruised)` |
| 设计三件 | `design cli lint --all --fail` / `baseline --check` / `tokens.mjs audit` | `baselineTotal:0,currentTotal:0`；`基线 0 条；当前 0 条；无变化`；`对比度 66/66 项达标` |
| manifest:check | `pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache` | exit 0 |
| build | `pnpm -s nx run dsh-harness:build --skip-nx-cache` | exit 0（反向 2 里各 rebuild 一次） |
| inventory:check | `node libs/dsh-api/scripts/inventory.mjs --check` | `71 uses / 37 names … inventory:check ok` |
| 全仓 verify | `pnpm run verify` | **44 任务成功 / 1 失败**：仅 `dsh-mobile-plugin:verify`（`ℹ tests 3893 / fail 2`：`test/mirror-push-recovery.test.cjs:270`、`test/mirror-tick-budget.test.cjs:306`）；`evidence/full-verify.log` |

**归因（自己查过，不是听报告）**：`git diff --stat 99e287f..HEAD -- packages/dsh-mobile-plugin` 为**空**（自基线未改）。单跑这两文件 → 33/34（`mirror-tick-budget` 仍红在「没变的会话也要照推一帧，pushedAt 不能冻结」）；再单跑 `mirror-tick-budget.test.cjs` 三次 → `23/24`、`22/24`、`23/24`（**同文件失败数在变 = 计时 flake**）。该测试用 `Date.now` 偏移驱动 tick，失败在 `pushed.length > settled.pushes` 断言。`devtools:verify` 在本 clone（目录名 `dsh-plugins`）**通过**，印证了工作树目录名导致的那条既有红。

**结论：门禁成立**（7/7、1337；全仓仅既有 mobile flake，且不在 F 三包）。

> 注：全仓 `pnpm run verify`（`evidence/full-verify.log`）是单独跑的，**不在 `run-check.sh` 里**——它固定会红在既有 mobile flake，放进复跑脚本只会让脚本恒红；脚本用 `agent:verify`（7/7、1337）覆盖同一批 9 包门禁。

---

## 5. 边界

- **主工作区**：`/home/xirizhi/Projects/dsh-plugins` HEAD `63ba330` + `git status --short | sha256sum` 前后都是 `fec4a48e…d17ade`（`evidence/main-ws-before.txt` / `main-ws-after.txt`）→ **未动**。
- **`~/.dsh` / `~/.horon`**：run-check 最后一次运行的快照 `4793d5a5…`（03:39:13）→ `0bad34b0…`（03:45:35），条目数都是 2620（更早一轮 03:20→03:34 是 `58b9fa67…` → `7053a90a…`；两次都只有下面这些活服务/测试写入），改动逐条归因（`evidence/home-snapshot-after.txt`）；最后一次 run-check 窗口（03:39–03:45）内 `~/.dsh` 只有 `file-activity.json`（本会话自己的工具活动）变化，没有 mobile 测试写入（run-check 不跑全仓 verify）：
  - `~/.dsh/logs/mobile-plugin-update-2026-12-25.log`（03:32）——**是 `dsh-mobile-plugin` 测试写的**，不是 F 三包。实证：单跑 `node --test packages/dsh-mobile-plugin/test/update-install.test.cjs`（60/60 pass）后该日志 `455 → 520` 行；根因 `lib/update-install.cjs:118-120` 的 `updateLogDir` 读 `env.DSH_HOME || ~/.dsh`，而 `test/update-install.test.cjs:143-145` 的 `isolatedEnv()` 不带 `DSH_HOME`。**既有问题，包自 `99e287f` 未改**（日志从 18:44Z 起已有 98 条 result，早于本轮）。
  - `~/.dsh/storages/mobile-plugin/session-delivery-receipts.json`（03:35:32）——内容 28 条全是 mobile 测试 id（`s-1:cm-*`、`s-2:cm-4`），不是 F 三包；但我 03:33–03:37 只跑了 `stat`/`grep`/`sed`，**这次写入不是我本轮命令产生的**（单跑 `send-idempotency.test.cjs` 11/11 pass 后文件 mtime 不变）——应是并行其它检查代理的 mobile 测试或活着的 mobile 宿主写的。
  - `~/.dsh/file-activity.json`、`~/.dsh/storages/session_projcache/sessions`、`~/.horon/docker/horon.db`——**活着的 DSH 会话 / Horon docker 服务（uvicorn :8710）自己写的**：我只跑 `stat` 的 15 秒内 `horon.db` mtime 又从 03:34:43 变到 03:34:57；我的探针 HORON_DB/HORON_LOCAL_DIR 全钉在 `chk-f/iso`，F 三包测试/check-isolated/K13/503 探针的 `DSH_HOME`+`HOME` 都在 `chk-f/iso`。
  - 结论：**F 三包与我的全部探针没有写真实 `~/.dsh`/`~/.horon`**；写者是我跑的全仓 `verify` 里 `dsh-mobile-plugin` 的既有测试（update 日志，限定④）+ 并行进程/活服务。
- **清理**：`chk-f/iso` 已删（run-check.sh 末尾 `rm -rf`，之前 142M：venv/数据/隔离 DSH）；`ss -ltn | grep -E ':(133[0-9][0-9]) '` → 只剩 `13307`（别人的 DSH：`/home/xirizhi/work/upstream/dsh/.../bin.js web --port 13307`，不是我的）；`pgrep -af "chk-f"` → **无**（自己起的 nx daemon 已 kill；`pgrep -af "mock-vaultwarden|start-dsh|pages.spec"` 只剩 chk-m1 的进程，不是我的，没碰）。clone 保留（1007M，含 node_modules 与 gitignored 的 `modules/memory/horon-src` 生成物；`git status --short` = 0 行）。
- 未提交、未 push、未打标签；未全局安装；未访问 13080/3080；未碰 `dsh-dev`。

---

## 6. 发现与限定（按严重度）

1. **（任务书坐标 / 工具）`check-runtime` 端口白名单不含 13350–13353**。`tools/release/check-runtime.mjs:69` 只允许 `13264–13267 / 13310–13313 / 13330–13333`，任务书的 `--port 13350 --k13-port 13351` 会 `exit 1`。本轮用 13330/13331 跑出 65 PASS。建议：把 13350–13353 加进白名单（一行）或把任务书坐标改回 13330–13333。`check-isolated` 与 K13 接受任意端口，13352/13353 正常。
2. **（既有，F 三包外）全仓 verify 的 `dsh-mobile-plugin:verify` 红**：2 个计时 flake（`mirror-tick-budget.test.cjs:306`、`mirror-push-recovery.test.cjs:270`），同文件重复跑失败数 1→2→1；包未改。若要全绿，应单独修这两个测试的计时依赖。
3. **（既有，F 三包外）`dsh-mobile-plugin` 测试写真实 `~/.dsh`**：`update-install.test.cjs` 的 `isolatedEnv()` 缺 `DSH_HOME`（+ `session-delivery-receipts.json` 在 verify 里也被写）。修法：`isolatedEnv` 里加 `DSH_HOME: path.join(TMP, 'home')`（或各用例 env 显式带）。
4. **（工具链）Nx 缓存键缺口**：`dsh-harness:test` / `mod-shell:test` 的 inputs 不含 `libs/kernel/src/**`，改 kernel 后不加 `--skip-nx-cache` 可能命中旧结果（F1b RESULT §6 已披露；本轮新 clone 未受影响，`agent:verify` 实算 1337）。
5. **（小观察，非缺陷）**：`pageTitleKey`/`PAGE_TITLES_NAMESPACE` 仍在 entry `labels.ts` 与 shell `constants.ts`/`pages.ts` 各一份（F1b 已披露）；`modules/shell/src/host/harness-self-check.ts:110` 仍读 `row.active === true`（宿主自检，不是注册表解析路径）；`readRowActive` 只被 `readRootActive` 内部用（entry/shell 只 import `readRootActive`），符合「一份实现」。
6. **（观察）`embeddingEnvOf` 对无 marker 的 models 也会给回环 base 补 `no_proxy`**（探针 A4 证实）：旧常量即使被别处塞进 models 也发不出去。是双保险，不是副作用。

---

## 7. 未验项（不伪造）

- **真实 Vaultwarden 服务端**（任务书要求不接）：503/降级/迁移用假 Vaultwarden（K13 mock + 我的 503 探针），真实服务端的并发/证书/限流未验。
- **真实外部 remote 嵌入端点**（OpenRouter）：用受控本地 `/v1/embeddings` 端点代替；公网 DNS/TLS/超时未验。
- **namer / Jev 外发**：F1a 只做审计（同一 `_post_json` 缺陷类），未实测外发、未改产品决策（F1a RESULT 已列「需新产品决策」）。`no_proxy` 回环判断只按 embedding base URL（F1a RESULT §6 自述缺口）未验。
- **浏览器层请求计数**：K13 断言页面/控制台/失败请求，不数 `/api/harness/registry` 请求数；「两个消费者共享一次 fetch」由单测 + 我的模块级并发探针证明（`evidence/f1b-dedupe.log`），未在真实浏览器网络面板里数。
- **跨标签页 / 多次 apply / 弱网**下的 registry 重读；60+ 分钟 soak；Windows。
- `pnpm run verify:affected` 未跑。
- 我**没有**独立复核 F1a 审计里 namer/Jev 的源码行号（`llm.py:199-213`、`content_scope_audit.py:299` 等），只读了 RESULT；不在本轮 1–5 项验收内。

---

## 8. 复跑与证据

- `out/check/run-check.sh`：从零重跑全部（克隆→install→assemble-horon→F1a 探针→check-runtime→mod-memory→F1b 结构/单测/反向→F2 结构/测试/契约→K13/check-isolated/503→门禁→边界→清理 iso）。**最后一次运行（删掉 `iso` 后从零）：`RUN_CHECK_EXIT=0`**（03:39:13 → 03:45:35，日志 `out/check/evidence/run-check.log`），关键行：
  ```
  == f1a probe: 24 PASS / 0 FAIL ==
  check-runtime failed: 端口必须在 13264–13267、13310–13313 或 13330–13333（实际 13350）
  结果：65 PASS / 0 FAIL / 发布态 Horon 运行时验收通过 / EXIT=0
  ℹ tests 422 / pass 422 / fail 0
  kernel 121/121 · harness 44/44 · shell 95/95 · credentials 171/171
  twoConcurrentSamePathFetchCalls: 1 ... afterSettleFetchCalls: 2 ... differentPathFetchCalls: 3 ... non2xxError: registry HTTP 503
  反向1: kernel 5/7(2 fail) shell 94/95(1 fail) → 还原 7/7；反向2: entry 12/14(2 fail) shell 20/21(1 fail) → 还原 14/14, 21/21
  ℹ tests 66 / pass 66 / fail 0（F2 会话相关 10 文件）
  17 passed (2.1m) / EXIT=0（K13）
  结果：81 PASS / 0 FAIL / 隔离 DSH 验证通过 / EXIT=0（check-isolated）
  结果：6 PASS / 0 FAIL / EXIT=0（F2 503 探针）
  eslint EXIT=0；design baseline 0→0；tokens 66/66；manifest exit 0；inventory ok；deps no violations (1689/6843)
  agent:verify → 7/7 道门禁通过；9 个包 1337 个测试；每包与基线一致；EXIT=0
  no chk-f ports listening；== done ==；RUN_CHECK_EXIT=0
  ```
  注：脚本最后那行 `pgrep -af "chk-f"` 会把自己这条 bash 和 Nx daemon 列出来（脚本内做清理自检时的必然产物），我在脚本外 kill 掉 daemon 后复查 `pgrep -af "chk-f"` → 无。
- 证据目录 `out/check/evidence/`：`f1a-probe.{json,log}`、`check-runtime.log`、`check-runtime-port13350-rejected.log`、`mod-memory-verify.log`、`f1b-structure.log`、`f1b-tests-clean.log`、`f1b-reverse1.log`、`f1b-reverse2.log`、`f1b-dedupe.log`、`k13.log`、`check-isolated.log`、`f2-structure.log`、`f2-tests.log`、`contract-guard.log`、`f2-503-probe.log`、`agent-verify.log`、`full-verify.log`、`gates-light.log`、`home-snapshot-{before,after}.txt`、`main-ws-{before,after}.txt`、`clone-head.txt`、`assemble-horon.log`、`pnpm-install.log`、`run-check.log`。
- 运行坐标：clone HEAD `3955928`；上游 `99ae275e37b1`；node v26.15.1 / pnpm 12.16.1；Python 3.12.16（uv 环境）。
