# ME1 · 结果（记忆 · 宿主）

分支 `wp/me1`，工作树 `~/work/worktrees/dsh-plugins/me1`，基线 `3120693`（含 SH1–SH5、CT1、AR1、DS1）。
提交：`72a58b6`（宿主搬入 + TS 化 + 360 条测试 + 清单/接口清单重生成）+ 本工作记录提交。

## 交付了什么

- `modules/memory/` 从 K6 空壳变成真宿主：`/dsh-horon` prefix 路由（`_dsh/status|config|prepare|graph|
  maintenance/run|manual` 与 `/dsh-horon/` 控制台页面）、`horon` 工具、记忆策略提示词、生命周期钩子
  （fail-open）、`horon-cli` / `horon-project` 两个 skill、本地无服务运行时（uv + Python 3.12 +
  内置源码复制 / venv / `.env` / tag 插件播种）。占位页 `MemoryPage.tsx`（key `harness-memory`）保留。
- 资产原样进模块根：`console_api.py`、`graph.py`、`horon.lock.json`、`requirements.lock.txt`、
  `env.example`、`tag_plugins/记忆入库.py`、`horon-project/SKILL.md`、`locale/{zh,en}.json`、`web/`。
- 旧包 `tests/` 11 个文件 360 条逐条搬入 `modules/memory/test/`，**只改 import 路径**（`../x.js` →
  `../src/host/x.ts`），断言一条没改、没 skip。
- `mod-memory:verify` 新增（typecheck + `node --test modules/memory/test`）。
- `packages/dsh-harness/{src/generated/modules.ts}`、`libs/dsh-api/{api-inventory.json,dsh-api.md}`
  由工具重生成（`harness-manifest` / `inventory --write`），没有手改。
- 未动：`packages/dsh-horon/**`、`tools/**`（含 `tools/baseline/**`，没跑 `record.mjs`）、
  `libs/kernel/**`、`packages/dsh-harness/test/*`、`tools/harness-manifest/test/*`。

## 验收逐项（实际命令 + 输出）

### 1. `mod-memory:verify` exit 0，测试 > 0、0 失败 0 跳过

```
$ pnpm -s nx run mod-memory:verify --skip-nx-cache        # exit=0
> tsc -p modules/memory/tsconfig.json
ℹ tests 360   ℹ pass 360   ℹ fail 0   ℹ skipped 0   ℹ todo 0
 NX   Successfully ran target verify for project mod-memory and 2 tasks it depends on
```
证据：`evidence/reverse-green.out`（这是还原反向验证之后的同一条命令）。

### 2. 旧包与其余包的测试数不变

```
$ pnpm -s nx run dsh-horon:verify --skip-nx-cache          # exit=0
behaviour tests ok: tests 360, fail 0, skipped 0
package contents ok: 34 files
verify ok
```
证据：`evidence/horon-verify.log`。

`pnpm agent:verify`（下面第 4 项）逐包核过：dsh-horon 360、context-domains 83、plugin-updater 34、
credentials-vaultwarden 110、archify 217、dsh-harness 30、kernel 104、ui 13、mod-shell 84、
mod-context-domains 94、mod-archify 238、mod-distribution 47。

### 3. 其余门禁

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）
$ node libs/dsh-api/scripts/inventory.mjs --check
inventory:check ok        # 156 uses / 50 names（新模块 +15 处）
$ pnpm exec eslint modules libs packages/dsh-harness
eslint exit=0（0 problem）
$ pnpm -s nx run workspace-tools:deps --skip-nx-cache
✔ no dependency violations found (1744 modules, 6966 dependencies cruised)
$ pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache
DSH compatibility check ok: … 0 unguarded removed-API calls
$ pnpm -s nx run contract-guard:verify --skip-nx-cache
contract-guard: 不可变 41 条（失败 0 条）… contract-guard: PASS
$ node tools/design/cli.mjs lint --all --fail            # exit=0，基线 0/当前 0
$ node tools/design/cli.mjs baseline --check            # exit=0，无变化
$ node tools/design/tokens.mjs audit                    # exit=0，对比度 66/66
$ pnpm -s nx run dsh-harness:verify --skip-nx-cache      # exit=0，tests 30 / pass 30 / fail 0
```
证据：`evidence/harness-verify.log`、`evidence/gates.out`。

### 4. `pnpm agent:verify` exit 0（12 包 1414）

```
$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；12 个包 1414 个测试（fail=0, skipped=0）
  gate  agent:selftest 26/0；boundaries / dsh-compat / selftest / mobile-runtime / contract-guard 全 exit 0
  gate  nx-verify  — exit=0 · 12 个包 · 1414 tests / 0 fail / 0 skip / 0 todo / 0 cancelled
  baseline  tools/baseline/verify-baseline.json — 每个包的测试数都与基线一致
```
`mod-memory` 不在 `tools/baseline/record.mjs` 的 `PACKAGES` 里（`tools/baseline/**` 归主会话），
本轮没动基线；360 条新模块测试没有丢失（旧包同样 360 条仍全绿）。
证据：`evidence/agent-verify.log`。

### 5. 隔离 DSH 实测（端口 13212 / 隔离目录 `iso-me1/home`）

脚本 `docs/plan/worklog/me1/isolated-dsh.mjs`：开头无条件把 `DSH_HOME` 钉到
`/home/xirizhi/work/tmp/2026-12-23/iso-me1/home`，每次起子进程前复核（子进程回报 + `/proc/<pid>/environ`），
非隔离 `REFUSE` exit 2；端口被占用直接拒绝；只 `plugin add` stage 里的 `dsh-harness`，**不装旧包 dsh-horon**。

```
$ node docs/plan/worklog/me1/isolated-dsh.mjs            # exit=0
== 1. 在隔离 stage 构建 dsh-harness（packages/dsh-harness + modules + libs + 工具）
   PASS stage 构建产物 lib/index.js + dist/client.js 存在
   PASS stage 的 memory 宿主入口产物存在
   PASS memory 模块资产（Python/锁/web）随 stage 存在
== 2. 只装 dsh-harness（不装旧包 dsh-horon）
   PASS profile 依赖里只有 dsh-harness（没有旧包 dsh-horon）
== 3. 起隔离 DSH（端口 13212）
   PASS DSH 进程自己的 DSH_HOME 是隔离目录 —— /home/xirizhi/work/tmp/2026-12-23/iso-me1/home
== A. 装配：行 harness-memory / dsh-harness/memory ACTIVE
   PASS 行名是 dsh-harness/memory；fiberState=ACTIVE 且 active；memory 在 activeModules 里
== B. 鉴权：不带凭据 401，带 cookie 200
   PASS /_dsh/status、/dsh-horon/、/dsh-horon/api/sessions 均为 401；
        status 200 且 mode=local；/dsh-horon/ 200 html；local.dataDir 指向隔离数据目录
== C. 本地运行时：POST /_dsh/prepare → ready，数据写在隔离目录
   PASS ready=true（state=ready, step=3）；.env 从 env.example 播种；
        内置 tag 插件 seed 到 <dataDir>/tag_plugins/记忆入库.py
== D. 维护接口：maintenance/run 经本地 Python 真跑
   PASS list_tags → ok:true, stdout "TAG: alpha"；非法参数 400
== E. 图谱：GET /_dsh/graph 由 graph.py 返回 nodes/links
   PASS 200 且 nodes/links 是数组；非法 session 400
== F. 控制台页面：headless chromium
   PASS 控制台页面 HTTP 200；控制台 0 error / 0 未捕获异常（截图 evidence 里）
== G. 收尾：端口与进程
   PASS 端口 13212 已释放（ss -ltn 无 13212）；DSH 进程已退出（exit=0）
结果：PASS 33，FAIL 0
```
关于「工具注册（`ctx.tools`）」：DSH 的 HTTP 面不暴露工具清单，隔离实测能证明的是**这一行在真实
进程里 ACTIVE 且整条 `/dsh-horon` 路由真的应答**（也就是 `apply` 在真宿主里跑过）；`ctx.tools.register`
本身由搬入的 `tool.test.mjs`（`plugin.tools.get('horon')` 的 schema 与参数白名单）逐条断言。
本地运行时是「无服务」形态（没有常驻进程可停）：起 = `prepare` 后 ready、CLI/网关每次 spawn；
停 = DSH 退出后无残留进程（第 G 段）。

### 6. 反向验证（红 → 绿）

改坏两处冻结面（工具名 `horon` → `horon-broken`；API 前缀 `/dsh-horon/_dsh/` → `/dsh-horon/_broken/`）：

```
$ node --test modules/memory/test/tool.test.mjs modules/memory/test/routes-status-config.test.mjs
✖ the tool schema exposes the normal-model command surface only
✖ GET status reports the local runtime and hook counters
✖ POST prepare reports the local runtime status
✖ …（route/tool 相关 12+ 条全红，红退出码 1）
```
还原后：

```
$ pnpm -s nx run mod-memory:verify --skip-nx-cache
ℹ tests 360   ℹ pass 360   ℹ fail 0   ℹ skipped 0        # exit=0
```
证据：`evidence/reverse-red.out` / `evidence/reverse-green.out`。

## 收尾状态

- `git status --porcelain | wc -l` → 0（本工作记录提交后）。
- `ss -ltnp | grep 13212` → 空；隔离 DSH 已退出、端口释放、stage/临时目录清理（脚本第 G 段）。
- 没 push、没打标签、没全局安装；没碰 `~/.dsh`、`dsh-dev`、`:13080`、`:3080`；没读写 `~/.horon`
  （所有测试/实测都用隔离 HOME/dataDir）。

## 需要主会话裁决的偏差与冲突

1. **M2-RULES 的「两次提交（先搬再改）」合并成一次功能提交**：宿主半边是一次性 TS 化 + 拆文件的，
   拆成「先原样 JS 搬入」的前一个提交会是一个红提交（360 条测试找不到模块）或要额外维护一版 JS；
   折中做法是旧包原样保留、测试搬完**先跑绿**再提交（`72a58b6`），旧包 360 条同时仍绿。
   如果要求严格两次提交，可以在这个提交上手拆，但会重写历史。
2. **K6 匿名信息路由的注册条件**：`kernel.test.mjs`（只读）与搬入的 `routes-auth.test.mjs`（冻结）
   对「memory 行注册几条路由」的期望互相冲突，用 `typeof ctx.inject === 'function'` 分流（见
   `BLOCKED.md` #4 / PROGRESS「取舍」），没有改任何测试。
3. `contract-guard` 的 `source.file:line` 仍指旧包（旧包本轮不删，41 条全绿）；删旧包时由主会话改
   `tools/contract-guard/identifiers.json`。模块资产（Python/web/锁）进发布包的口径归
   `tools/harness-manifest`（同 SH1 BLOCKED）。
