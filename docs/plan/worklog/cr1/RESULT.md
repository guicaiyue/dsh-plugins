# CR1 · 结果

**结论：旧 `packages/dsh-credentials-vaultwarden` 的宿主半边已搬进 `modules/credentials` 并改成 TypeScript，V6 门面行落地：一行常开 `harness-credentials` 占住 `credentials` 服务名，`backend`（`.volatile()`）切换 `local`（DSH 内置 provider，挂 `ctx.isolate('credentials')` 子 fiber）/ `vaultwarden`（旧 `createProvider()`）；模块 124 条测试（旧 99 逐条迁入 + 新增 25）0 失败 0 跳过，旧包 110 条仍 0 失败，隔离 DSH 43 条断言全过，反向验证 13 条全过，`pnpm agent:verify` 7/7（10 包 1482）。**

提交：`e652ba4`（搬）、`7033be6`（改：TS + 门面）、`git log -1`（文档与实测脚本）。

## 验收逐条（命令 + 实际输出）

### 1. `pnpm -s nx run mod-credentials:verify --skip-nx-cache`

```
ℹ tests 124
ℹ pass 124
ℹ fail 0
 NX   Successfully ran target verify for project mod-credentials and 2 tasks it depends on
```
exit=0（`docs/plan/worklog/cr1/mod-verify.out`）。测试构成：旧 99 条（codec 12 / concurrency 4 / config 7 /
conflict 8 / crypto 11 / enc-string 6 / leak 3 / legacy 9 / mapping 2 / migration 6 / page-api 7 / provider 8 /
session 6 / vault-client 10）+ 新增 25 条（facade 12 / backends 6 / self-check 5 / 清单 2）。
`tsc -p modules/credentials/tsconfig.json` 0 error（含在 verify 里）。

### 2. 旧包与其它包不降

```
### dsh-credentials-vaultwarden:verify --skip-nx-cache   exit=0   （tests 110 / pass 110 / fail 0）
### dsh-harness:test --skip-nx-cache                     exit=0   （tests 30 / pass 30 / fail 0）
```
`pnpm -s agent:verify` → exit=0，7/7 门禁，10 个包 1482 条：`dsh-credentials-vaultwarden 110`、
`dsh-harness 30`、`dsh-horon 360`、`kernel 104`、`mod-archify 238`、`mod-context-domains 134`、
`mod-distribution 49`、`mod-memory 360`、`mod-shell 84`、`ui 13`，全部与基线一致
（`docs/plan/worklog/cr1/agent-verify.out`）。新模块不在 `tools/baseline/record.mjs` 里（归主会话合入后添加）。

### 3. 静态门禁（`docs/plan/worklog/cr1/gates.out`，全部 exit=0）

| 命令 | exit |
| --- | --- |
| `pnpm -s nx run dsh-harness:manifest:check` | 0 |
| `pnpm -s nx run dsh-api:inventory:check` | 0 |
| `pnpm -s nx run dsh-harness:build --skip-nx-cache` | 0（`harness build ok: lib/index.js + 7 个模块行入口；… 页面 6 个`） |
| `pnpm -s nx run workspace-tools:deps`（dependency-cruiser） | 0 |
| `pnpm exec eslint --no-error-on-unmatched-pattern modules` | 0（0 error / 0 warning） |
| `node tools/contract-guard/check.mjs` | 0（`contract-guard: PASS`，不可变 41 条失败 0） |
| `node tools/design/cli.mjs lint --all --fail` | 0 |
| `node tools/design/cli.mjs baseline --check` | 0（基线 0 条 / 当前 0 条） |
| `node tools/design/tokens.mjs audit` | 0（对比度 66/66） |

### 4. `pnpm agent:verify` → exit=0（摘要见上）

### 5. 隔离 DSH 实测：`node docs/plan/worklog/cr1/isolated-dsh.mjs` → exit=0，**43 通过 / 0 失败**

端口 13218，`DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-cr1/home`（脚本开头无条件 export + 子进程复核，
非隔离直接 `REFUSE` 退出 2）。隔离 profile 只装 `dsh-harness` 与观察者包 `cr1-probe`（`docs/plan/worklog/cr1/probe/`），
**不装旧 `dsh-credentials-vaultwarden`**；假 Vaultwarden 用 `packages/dsh-harness/tests/pages/mock-vaultwarden.mjs`
（内部复用旧包只读路径 `packages/dsh-credentials-vaultwarden/test/mock-vault.mjs`，本次没动它）。

第一轮（`backend: local` 起，用户层补丁依次改 vaultwarden → local → 坏配置），关键证据（`isolated-dsh.out`）：

```
PASS --dump-config 里有 harness-credentials 行
PASS --dump-config 里内置 credentials 行是 disabled
PASS credentials 服务由门面提供（harnessStatus 存在、9 个方法齐全）
PASS 启动后当前后端是 local —— {"backend":"local","generation":1,...}
PASS loader：内置 credentials 行已停用 —— {"id":"credentials","disabled":true,"fiber":null}
PASS loader：harness-credentials 行 ACTIVE（fiber=2，未停用）
PASS local 后端读到种子值（source=file） —— {"value":"cr1-local-secret","source":"file"}
PASS set + resolve 走通 · unset 后 resolve 为空 · 写事件扇出（reference-updated ≥2）
PASS 切到 vaultwarden 成功（volatile 原地更新，不重启门面行） —— {"backend":"vaultwarden","generation":2,...}
PASS 旧 .credentials.yaml 的 ref 在 vaultwarden 后端仍可读（首次导入语义）
PASS vaultwarden set + resolve / modifyRecord + readRecord / listRecords 走通
PASS record 事件扇出（record-updated ≥2）
PASS 切回 local 成功 —— {"backend":"local","generation":3,...}
PASS 切回 local 后 vaultwarden 的 ref 读不到 · 切回 local 后 local 专有 ref 又读得到
PASS 坏配置不换委托指针：仍保留 local 后端 + backendError 说明缺什么 + 降级后仍读得到值（无空窗）
PASS loader（切换之后）：credentials 行仍停用、门面行仍 ACTIVE
PASS DSH 日志里没有 credentials 相关的激活失败
PASS 第一轮 DSH 退出后端口 13218 释放
```

第二轮（`backend: vaultwarden` 且缺配置的冷启动）：

```
PASS 冷启动坏配置：门面仍提供 credentials 服务（9 方法）
PASS 冷启动坏配置：没有后端（backend=null） / backendError 可读
PASS 冷启动坏配置：resolve 给 CREDENTIALS_NO_BACKEND 明确错误（不静默回退到启动环境）
        {"code":"CREDENTIALS_NO_BACKEND","message":"credentials: no backend is active for row \"harness-credentials\": credentials backend \"vaultwarden\" needs serverUrl, account and password"}
PASS 冷启动坏配置：门面行 ACTIVE、内置 credentials 行停用
 ..  第二轮 web 是否就绪 —— 否（与旧包「首次启动要求 Vaultwarden 可达」同性质；见 BLOCKED.md 第 5 条）
PASS 第二轮 DSH 退出后端口 13218 释放 · 收尾：端口 13218 已释放、没有本次实测的残留进程
```

### 6. 反向验证：`node docs/plan/worklog/cr1/reverse-verify.mjs` → exit=0，**13 通过 / 0 失败**

（逐项：改坏 → 相关测试红 → 逐字节还原 → 绿；`docs/plan/worklog/cr1/reverse-verify.out`）

| 改坏的地方 | 结果 |
| --- | --- |
| 门面漏转发一个方法（`deleteRecord` 不转发） | `credentials.facade.test.mjs` exit=1 fail=2 → 还原 exit=0 fail=0 |
| `backend` 不再是 `.volatile()` | exit=1 fail=1 → 还原 exit=0 |
| 写方法不走串行队列 | exit=1 fail=2 → 还原 exit=0 |
| 本地后端不挂 `ctx.isolate('credentials')` | `credentials.backends.test.mjs` exit=1 fail=1 → 还原 exit=0 |
| 接口面自检退回 8 个方法（漏 DSH 的抽象方法） | `credentials.self-check.test.mjs` exit=1 fail=3 → 还原 exit=0 |

收尾：整包 124 条全绿；`git status --porcelain -- modules/credentials/src` 为空（没有残留源码改动）。

## 交付物

- `modules/credentials/**`：`src/host/{index,facade,backends,notifier,self-check,dsh-modules,types}.ts` +
  `src/host/lib/**`（旧包逻辑 1:1 TS 搬迁；`session.js` 拆 7 个 ≤400 行的文件）+ `test/**`（124 条）+ `README.md` / `AGENTS.md`
- 生成物：`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`、`libs/dsh-api/{api-inventory.json,dsh-api.md}`
- 实测与证据：`docs/plan/worklog/cr1/{isolated-dsh.mjs,isolated-dsh.out,probe/,reverse-verify.mjs,reverse-verify.out,gates.out,agent-verify.out,mod-verify.out}`
- 需要主会话裁决的事：`docs/plan/worklog/cr1/BLOCKED.md`（重点是第 1 条「合包时谁停用内置 `credentials` 行」和第 2 条「旧包 110 条里 11 条的归属」）

## 没做（按任务书留给 CR2）

凭证库页面（`pages: []`）、`/api/credentials-vaultwarden/*` 路由接线（`src/host/lib/http.ts` 已搬好未注册）、
模块默认关、删旧包、`ui-selfcheck` 那 10 条客户端断言。
