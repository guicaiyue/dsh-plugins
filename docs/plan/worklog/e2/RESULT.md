# E2 RESULT · 凭证 DSH 依赖控制 + R3 升级后 Horon 复验 + distribution 单包收敛

分支 `wp/e2`（基于 `189dab4`），工作树 `/home/xirizhi/work/worktrees/dsh-plugins/e2`。
隔离坐标 `/home/xirizhi/work/tmp/2026-12-23/iso-e2/…`，端口 13314（A1 预检）/13315（A2 K13）/13316（B）。
提交：`877ff2f`、`0209890`、`c12acf6`、`e2-drill`（见文末哈希表）。

## 1. credentials · DSH 依赖控制（缺口 1）

**做法**：把「DSH 装在哪」收敛成一条解析路径，并让测试能**钉住缺依赖**。

- `src/host/dsh-modules.ts` 新增 `resolveDshInstall(env)` / `resolveRoots(env)`：
  - 来源：`DSH_BIN` → `K13_DSH_BIN` → PATH 上的 `dsh`（进程自身 `argv[1]` 只作解析根兜底）；
  - 每个来源都认四种形态：直接 `lib/bin.js`、npm 软链（`realpath`）、npm 垫片 `<prefix>/bin/dsh`、
    包装脚本（从正文里取 `lib/bin.js`，不执行它）；全部归一到同一个 `lib/bin.js` + 包目录 + `node_modules` 根；
  - `DSH_MODULE_ROOT` = **权威根**：设了就只认它那一份，不再回落 `argv[1]`/PATH/hoist。
- `importDshModule` 解析不到时抛「点名模块名 + 试过的根」的错误（门面记进 `backendError`）。
- `src/host/backends.ts` 的 `requireIsolate()`：把 `deps.ctx.isolate is not a function` 换成明确错误；
  顺序上放在**导入模块之后**，所以「缺依赖」仍然先报模名。
- 测试：`test/credentials.dsh-runtime.test.mjs`（新 5 条）+ facade 冷启动用例把 `DSH_MODULE_ROOT`
  钉到空桩目录并反向断言错误点名桩根；`test/credentials.self-check.test.mjs` 改用手抄改为共用 `resolveDshInstall`。

**反向验证（红 → 绿，同一命令、同一环境）**

```
# 改动前（189dab4）+ 真 DSH
$ DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js \
    node --test modules/credentials/test/credentials.facade.test.mjs
✖ 行入口 apply：provide credentials、注册 volatile 监听、冷启动失败降级、卸载反注册
  AssertionError: The input did not match /dsh-credentials-local/. Input: 'deps.ctx.isolate is not a function'
ℹ tests 12 / pass 11 / fail 1

# 改动后（wp/e2）
$ DSH_BIN=<同上> node --test modules/credentials/test/credentials.facade.test.mjs
ℹ tests 12 / pass 12 / fail 0
```

**数字**

| 命令 | 结果 |
| --- | --- |
| `pnpm nx run mod-credentials:verify` | **163 tests / 163 pass / 0 fail**（基线 158，+5） |
| `npx tsc -p modules/credentials/tsconfig.json` | 通过 |

三种来源覆盖（`credentials.dsh-runtime.test.mjs`）：

- `✔ 四种来源统一解析到同一个 DSH 安装（直接 lib/bin.js / K13_DSH_BIN 软链 / PATH 垫片 / 垫片本身）`
- `✔ 解析不到 DSH 时点名每个来源、明确失败（不猜路径、不静默换一份）`
- `✔ Shebang 之外的普通文件不是 DSH：明确报错而不是当入口用`
- `✔ DSH 依赖解析：DSH_MODULE_ROOT 是权威根，缺依赖不会去加载真实 DSH 的模块`
  （缺 DSH 时这条**明确失败不 skip**；真模块能在真根下解析到、在桩根下解析不到，对照成立）
- `✔ 本地后端：假 ctx 没有 isolate() 时给明确错误（不是 TypeError）`

## 2. release drill · 升级后 Horon 复验（缺口 2）

`tools/release/check-release-drill.mjs`：B 段升到 0.2.0 重启后新增 **B25–B35 十一条**真断言
（原页面 12 页那组顺延为 B36–B41）：

| 检查 | 断言 |
| --- | --- |
| B25 | `/dsh-horon/_dsh/status` 200 + `local.ready=true`（uv 建 venv 实测 98s，轮询上限 120s） |
| B26 | `/dsh-horon/api/reviews` 200 且返回数组 |
| B27 | 旧静态控制台 `/dsh-horon/` → 404（不是 200 的 HTML） |
| B28 | `horon` 工具定义：`name=horon`、`parameters.required=["args"]`、`output.schema=string`、`render` 是函数 |
| B29 | 命令面：`compile` 被拒（`Unknown command: compile`），`login`/`create_concept`/`read_concept` 被接受 |
| B30 | `horon` 工具 `login` 真跑（有输出、无 Traceback） |
| B31 | `create_concept` → `read_concept` 真写读（读回正文含刚写哨兵） |
| B32 | 技能 `horon-cli` + `horon-project` 都注册，正文来自运行时手册（5246 / 3065 字符） |
| B33 | 种一条真快照 → `/dsh-horon/api/reviews` 出现该概念 |
| B34 | `POST /reviews/<id>/approve` 200 + 消息点名概念 + 该概念从待审列表消失 |
| B35 | `POST /reviews/<id>/rollback` 200 + 概念正文回到 `original_value`（真回退） |

工具/技能的执行方式：子进程跑**真实模块代码**（`modules/memory/src/host/{tool,skills}.ts`），只替身
`ctx.tools.register` / `ctx.skills.registerProvider` 两个连接；Horon CLI 与运行时环境
（`HORON_DB`/`HORON_ROOT`/venv python）来自同一份 `settings()`/`localEnv()`，数据库是隔离 DSH 里那一份。
审核快照用 `node:sqlite` 种进隔离库（上游只在 remote 模式写快照，local 终端没有别的造快照入口）。
**不连真 GitHub**：`apiBase` 指向本地桩（127.0.0.1），`B40/B41` 断言请求确实只打在桩上。

**结果**：见文末「最终验收实跑」。

## 3. distribution · 单包收敛（缺口 3）

- `src/host/updater.ts`：`selfEntry()` 取归一化后唯一受管条目；`state()` 用单条候选 + 单条 bundle，
  `packages` 一条（数组形状不变）；`resolveEntry` 只认本合包 `name`/`dir`/`pack`；
  `updatePackage` 直接从 `state.packages[0]` 取。
- `src/host/http.ts`、`src/host/tool.ts`：`all=true` 与点名本合包归一成同一个 selector，删除
  `config.managed.map(...)` 遍历与 for 循环。
- 对外契约不变：`plugin_updater` 工具（`check`/`update`+`all`/`name`/`refresh`）、
  `GET /api/plugin-updater/state`、`POST /api/plugin-updater/update` 形状与 GitHub Release 更新行为
  由原有 58 条测试 + `contract-guard:verify` 守着；新增 1 条测试反向验证「多包清单也不遍历」。

| 命令 | 结果 |
| --- | --- |
| `pnpm nx run mod-distribution:verify` | **59 tests / 59 pass / 0 fail**（基线 58，+1） |
| `npx tsc -p modules/distribution/tsconfig.json` | 通过 |

## 4. credentials · any / 原型拼装收敛（缺口 4）

量法：`grep -c "\bany\b"`（改前 = `189dab4`，改后 = 当前工作树）。

| 范围 | 改前 | 改后 |
| --- | --- | --- |
| `modules/credentials/src` 合计 | 440 | **432** |
| 宿主顶层 `src/host/*.ts`（不含迁移来的 `lib/**`） | 24 | **16** |
| 其中 `dsh-modules.ts` | 2 | 0 |
| 其中 `backends.ts` | 1 | 0 |
| 其中 `notifier.ts` | 2 | 0 |
| 其中 `facade.ts` | 7 | 3 |
| 其中 `types.ts` | 10 | 10（保留：`CredentialProvider` 9 个方法返回值是有意 `any`，DSH 内置类与旧 provider 各自演进，门面只转发不改解释，文件里已写明） |

原型拼装：`grep -rn "Object.defineProperty|Object.create|Object.assign|prototype"` 14 行不变，真正的拼装仍是
`src/host/lib/session.ts:278` 的 `Object.assign(VaultSession.prototype, …)`——这是迁移期把 `VaultSession`
方法拆到 6 个文件的装法（原型链与 `this` 绑定不变，有行为测试钉着），本轮不动它（会同时动
`session-{lifecycle,auth,sync,write,state,legacy}.ts` 与全部 session 行为测试）。

**删掉重复路径**：`test/credentials.self-check.test.mjs` 里手抄的 DSH 入口解析（含 realpath / npm 垫片 /
包装脚本三种形态，75 行）删除，改用 src 的 `resolveDshInstall`——一条解析路径、两处共用，断言不减。

## 5. 门禁与清理

见文末「最终验收实跑」与「清理」。

## 6. 门禁（全量实跑）

| 门禁 | 命令 | 结果 |
| --- | --- | --- |
| 清单一致性 | `pnpm nx run dsh-harness:manifest:check` | Successfully ran（1/1 缓存命中） |
| 构建 | `pnpm nx run dsh-harness:build` | Successfully ran（2/2） |
| 类型入口清单 | `pnpm nx run dsh-api:inventory:check` | Successfully ran，exit=0 |
| 契约守卫 | `pnpm nx run contract-guard:verify` | Successfully ran |
| ESLint | `npx eslint modules libs packages/dsh-harness` | 无输出（0 error / 0 warning） |
| 依赖边界 | `pnpm nx run workspace-tools:deps` | Successfully ran |
| 设计三件 | `node tools/design/cli.mjs lint --all --fail` / `baseline --check` / `tools/design/tokens.mjs audit` | `status=ok baselineTotal=0 currentTotal=0`；基线 0 条无变化；Token 审计 3 设计 20 角色 66 项全达标 |
| agent 门禁 | `pnpm agent:verify` | `agent:verify → OK`：7/7 门禁、9 包 1301 tests / 0 fail / 0 skip；`mod-credentials 158→163`、`mod-distribution 58→59`（基线 JSON 归 K1 地界，未改） |

## 7. 清理与地界

- 只改了：`modules/credentials/**`、`modules/distribution/**`、`tools/release/check-release-drill.mjs`、
  `docs/plan/worklog/e2/**`。`libs/kernel`、`packages/dsh-harness/src`、`tools/baseline/**`、`tools/agent/**` 未动。
- `git status --porcelain | wc -l`：见文末。
- 演练端口 13314–13316 收尾全放（drill 自己断言）；`ss -ltnp` 里 13080 是主会话的 GUI（未碰）。
- 演练隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-e2/release-drill` 由 drill 自动清理（成功时删）。
- 打包前置：`node tools/harness-manifest/assemble-horon.mjs --repo /home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo`
  → `assemble-horon ok: 99ae275e37b1`（`modules/memory/horon-src`、`skills/` 是生成物，不入库）。

## 8. 最终验收实跑（提交后、隔离执行）

```
$ RELEASE_DRILL_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-e2/release-drill \
  RELEASE_DRILL_PORT_A1=13314 RELEASE_DRILL_PORT_A2=13315 RELEASE_DRILL_PORT_B=13316 \
  node tools/release/check-release-drill.mjs
PASS A1–A12（按 Release 地址装 0.1.0 / 起 DSH / K13 整包页面测试 17 passed）
PASS B1–B24（0.1.0→0.2.0 更新链路、降级态/资产坏/资产 404、重启后 0.2.0 + 12 页）
PASS B25 升级后 Horon 运行时 ready — status=200 ready=true … 等待 98s
PASS B26 /dsh-horon/api/reviews 200 且返回待审快照数组 — status=200 items=1
PASS B27 旧静态控制台 /dsh-horon/ 已删（404）— status=404
PASS B28 `horon` 工具定义 — required=["args"]
PASS B29 命令面：compile 被拒 / login·create·read 被接受 — rejected=Unknown command: compile
PASS B30 login 真跑通 — ════════ [1/2] Startup nodes …（232 chars）
PASS B31 create_concept → read_concept 真写读 — create=70 chars read=162 chars
PASS B32 技能 horon-cli + horon-project — skills=["horon-cli","horon-project"] cli=5246 project=3065
PASS B33 种真快照后 reviews 出现该概念 — concept=2 hits=1 total=2
PASS B34 approve — status=200 msg=Success. Approved changes for concept '…' left=0
PASS B35 rollback — status=200 content=seeded-original-…
PASS B36–B41（12 页标签/逐页/0 未预期错误、端口释放、桩请求断言）
PASS 收尾：演练端口全部释放（13314/13315/13316）
PASS 收尾：本地桩已关闭
结果：57 PASS / 0 FAIL      ← 基线 46，新增 11 项
隔离目录已清理…  release drill 通过（演练 A + 演练 B）
```

`pnpm nx run mod-credentials:verify`：`ℹ tests 163 / pass 163 / fail 0 / skipped 0`。
`pnpm nx run mod-distribution:verify`：`ℹ tests 59 / pass 59 / fail 0 / skipped 0`。
`pnpm agent:verify`：`agent:verify → OK`（7/7 门禁、9 包 1301 tests / fail=0 / skipped=0）。

## 9. 提交

| 哈希 | 内容 |
| --- | --- |
| `877ff2f` | credentials：DSH 根解析统一 + `DSH_MODULE_ROOT` 权威根 + isolate 明确错误（158→163 tests） |
| `0209890` | distribution：受管清单单包收敛，删多包遍历/分支（58→59 tests） |
| `c12acf6` | credentials：any 收敛（src 440→432、宿主顶层 24→16）+ 删重复解析路径 |
| `dac913a` | release：演练 B 段补升级后 Horon 复验（B25–B35），收尾端口标签改实参 |
| 本提交 | `docs/plan/worklog/e2/{PROGRESS,RESULT,BLOCKED}.md` |
