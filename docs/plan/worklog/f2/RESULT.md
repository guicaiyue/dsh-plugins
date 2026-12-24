# F2 RESULT · credentials 会话深度重构（原型拼装 / 宽泛 this 与 any / 状态归属）

分支 `wp/f2`（基于 `99e287f`），工作树 `/home/xirizhi/work/worktrees/dsh-plugins/f2`。
隔离坐标 `/home/xirizhi/work/tmp/2026-12-23/iso-f2/…`，端口 13338（check-isolated）/13339（K13）/13340（503 探针）。
提交：`3d9544b`（行为契约补测）、`a8b03cb`（会话结构重构）、`58a6463`（SessionCore 消环 + 契约守卫行号）、本结果提交。

## 1. 目标形状与选型理由

**选型：显式类 + 显式 `session` 参数的操作函数（组合）。** 不是「把 1250 行方法体塞回一个类」，也不是继续用 mixin。

- `VaultSession`（`src/host/lib/session.ts`，227 行）是**状态的唯一 owner**：依赖（config/client/policy/legacy/codec/
  logger/now/emitRef/emitRecord/超时）与全部可变状态（`_state`、token、user key、快照、folder id、mutation epoch、
  三个单飞 promise、退避/重试计数、轮询定时器、`_disposed`）都是类字段，**每个字段都有显式类型**；
  构造函数把默认值收口；类体只留构造、`state` getter、三个内部断言/告警助手和**对外方法面**（21 个方法，
  每个一行转发）。`provider` / 页面 API / 测试只认这一面。
- 操作实现拆在 6 个模块里，全部是 `(session: SessionCore, …) => …` 的普通函数：
  `session-auth`（登录/刷新/`withAuth`）、`session-snapshot`（远端合并/变更归属/提交/解码单条 cipher）、
  `session-sync`（单飞同步/拉取解析/快照读取）、`session-write`（冲突重试/文件夹/写计划）、
  `session-legacy`（旧文件导入/旧 ref 迁移/`status()`）、`session-lifecycle`（start/ensureReady/initialize/
  退避/refresh/轮询/dispose）。**不再有 `this` 接收者**（`this: any` 0 处），方法签名与返回类型显式。
- `session-shared.ts` 定义 `SessionCore`（依赖 + 状态 + 内部助手契约）；操作模块只依赖接口、不 import `session.ts`，
  类 `implements SessionCore`。这样既消掉「类 ↔ 操作」「操作 ↔ 操作」的 import 环（depcruise 13 条
  `no-circular` → 0），也让「状态归谁」在类型上写死。
- **外部数据在边界 parse**：vault 响应按 `unknown` 进入，`requireRecord` / `asRecord` 收窄后交给 codec；
  `item-codec` 导出 `Entry = RefEntry | CredentialEntry | RecordEntry` 与 `ParsedIdentity`，
  `records` 导出 `CredentialRecord = ApiKeyRecord | GrantRecord` 与 `JsonValue`，`config` 导出 `VaultwardenConfig`，
  `policy` 导出 `PolicyState` / `CredentialPolicy` / `LockHandle`，`legacy` 导出 `LegacyDocument` / `LegacyStore`，
  `errors` 的 `VaultwardenError` 字段显式（`code: string`、`status?`、`transient`、`retryAfterMs?`）。
  写计划/写结果是可判别类型（`noop` / `delete` / `upsert`，`mode`、`build`、`result` 各自只在合法分支出现）。
- **不为减 any 而减**：`item-codec` / `vault-client` / `http` / `provider-*` 的入参仍是 `any`（JSON 解析、DSH 互操作接缝），
  本轮没动；减掉的 any 都换成了具体类型或 `unknown`+收窄，没有新增 `as any`；会话模块里唯一一处 `as Record<…>`
  收窄集中在 `session-shared` 的 `asRecord/requireRecord` 两个边界函数。
- 为什么不是「继续拆 mixin」：mixin 的 `this: any` 让状态归属、参数、返回都无类型可查，且必须运行时
  `Object.assign` 拼原型（构造顺序/原型链靠人记）；为什么不是「单类 1300 行」：违反单文件 ≤400 行约定，
  且 6 个职责（auth/sync/write/legacy/lifecycle/snapshot）本来就可以只通过 session 状态协作。

## 2. 钉住的行为契约

### 现有 163 条里与会话/原型相关的（已确认，未改动断言）

- `session.test.mjs`（6）：单飞 `ensureReady` 与调用者超时；瞬态初始化失败退避后按需重试；401 刷新/坏 refresh
  回退登录；过期 token 预刷新；同步单飞且只对外部变化发事件；`dispose` 清密钥/快照/token/定时器。
- `conflict.test.mjs`（8）：同 identity 进程内串行；活 PID 锁不抢占；死 PID 锁回收；stale revision →
  CONFLICT → 重 GET → 重跑 mutate；重试有界且耗尽不覆盖；写路径先对齐远端；迟到同步不回滚写/不复活删除。
- `mapping.test.mjs`（2）：未标记项/别的文件夹忽略、旧项无 `cipher.key` 可读；**重复 dsh-id** 报重复错误。
- `migration.test.mjs`（6）：6 个旧 ref 迁移、私有 record 保留、幂等、目标优先、readOnly 跳过与恢复、
  迁移失败保留旧 Login 并重试、**Agent Credentials 重复 key** 报错、旧 Login 迁移前后可读。
- `legacy.test.mjs`（9）：旧 `.credentials.yaml` 解析、自动导入先于 ready、失败不写标记可重试、迁移后不读旧文件、
  readOnly 跳过、只补缺失、后出现的旧文件不读、KDF/认证失败不回退旧文件、降级只读。
- `provider.test.mjs` / `credentials.facade.test.mjs`：状态与 refresh/readOnly、**后端切换**（拆旧后端、失败保留旧后端）、
  冷启动降级、写串行、9 方法转发。`page-api.test.mjs`：页面路由、只读、软删旧 Login。

### 新增（`test/session-contract.test.mjs`，7 条，改前即绿 = characterization；`test/session-shape.test.mjs` 1 条）

| 行为 | 断言 |
| --- | --- |
| 冷启动（无配置/无缓存） | `session.state=unconfigured`；`ensureReady` → `VAULTWARDEN_UNCONFIGURED`；`status` 安全（counts 0、writable false）；`refresh` 不抛；**fake client 0 次调用** |
| 同步/refresh | 就绪态外部变更 `refresh` 只发一次事件；值未变再 `refresh` 不重复发；同步失败 → `degraded` + `lastError=VAULTWARDEN_NETWORK` + `writable=false`；下一次 `refresh` 恢复并读到新外部项 |
| 损坏数据 | 坏 `state.json` 回落默认值，下一次写修回合法 JSON；同步遇损坏 DSH 项 → `error` + `VAULTWARDEN_CORRUPT_ITEM`，不猜、计数不变，移除后恢复 |
| 失败恢复 | 写请求 500 → `VAULTWARDEN_UNAVAILABLE`、快照不污染、不重复；下一次写成功 |
| 旧数据迁移 | 旧 `state.json`（无 `credentialFormatVersion`、带未知键）读出旧字段、`ready` 后升到 version 1、未知键丢弃 |
| dispose 边界 | 幂等；之后写被拒（`INTERNAL`）、`refresh` 不再触网、快照清空 |
| 形状守卫 | 21 个公开方法都在 `VaultSession.prototype`；`session*.ts` 无 `Object.assign(VaultSession.prototype…)`、无 `this: any`、无 `Record<string, any> = {` |

## 3. 结构前后

| | 之前（`99e287f`） | 之后 |
| --- | --- | --- |
| 类 | `session.ts` 280 行：33 个 `declare x: any` 字段 + 构造函数 `: any` 参数 + `export interface VaultSession` 里 50 个 `(this: any, ...args: any[]) => any` | `session.ts` 227 行：字段全部显式类型（无 `declare`、无 any）；`implements SessionCore`；21 个一行转发方法 |
| 方法组 | 6 个 `export const xMethods: Record<string, any>` 对象字面量 + 末尾 `Object.assign(VaultSession.prototype, …)` | 6 个模块的导出函数，签名 `(session: SessionCore, …)`；无原型拼装 |
| 文件 | `session.ts` + `session-{shared,auth,state,sync,write,legacy,lifecycle}.ts`（8） | `session.ts` + `session-{shared,auth,snapshot,sync,write,legacy,lifecycle}.ts`（8）；删 `session-state.ts`（175 行），新增 `session-snapshot.ts`（128 行） |
| 状态 | 字段散在 `declare any`，靠 `this` 隐式约定 | 全部字段在 `VaultSession`；`SessionCore` 把依赖/状态/内部助手写进类型；操作模块只依赖 `SessionCore` |
| 边界 | vault 响应 `any` 直接点属性 | `unknown` → `requireRecord`/`asRecord` → 类型化 `Entry`/`RemoteView`/`WritePlan`/`WriteOutcome` |
| 环 | 无（单文件 mixin） | 无（`SessionCore` 解环；depcruise 0） |

**删行数**：`modules/credentials/src` 净 +189（新增 1646 / 删除 1457）；其中删除整文件 `session-state.ts` 175 行，
6 个 mixin 文件里未使用的 ~45 行 import 块与 `this: any` 签名全部删除；`session.ts` 280 → 227。
新增行主要是显式类型/接口与 `session-snapshot.ts`（128 行，原 `session-state.ts` 中的快照方法）。

**any 分布**（`grep -c '\bany\b'`）：

| 范围 | 之前 | 之后 |
| --- | --- | --- |
| `session*.ts` 合计 | **177** | **1**（仅注释提到 `any`；实际代码 0） |
| session.ts | 84 | 0 |
| session-write / sync / lifecycle / legacy / state / auth / shared | 29 / 17 / 16 / 14 / 9 / 4 / 4 | 0 / 0 / 0 / 0 / —（删除）/ 0 / 0 |
| `modules/credentials/src` 合计 | **432** | **243** |
| 未动（入参/互操作接缝） | — | `http` 38、`provider-internals` 33、`vault-client` 28、`policy` 22、`item-codec` 19、`records` 17、`provider-seam` 15、`provider-page` 12、`types` 10、`enc-string` 9、`config` 8、`legacy` 7、`keys` 6、`kdf` 5、`facade` 3、`index` 2、`hkdf` 2、`api`/`backends`/`fallbacks`/`mask`/`provider`/`errors` 各 1 |

## 4. 等价证明

### 4.1 测试

- `pnpm -s nx run mod-credentials:verify --skip-nx-cache`：**171 tests / 171 pass / 0 fail**（基线 163，+8）。
- `npx tsc -p modules/credentials/tsconfig.json`：通过（strict + `exactOptionalPropertyTypes` + `noUncheckedIndexedAccess`）。
- 方法体逐条对照原 mixin（`this.` → `session.`）；行为差异只在三处，均不改可观察结果：
  1. `writeWithConflictRetries` 的 upsert 分支不再把 `entry` 兜进 `result`（`plan.result ?? entry` → 仅 `plan.result`）；
     唯一读 `result` 的 `modifyRecord` 始终自己给 `result: record`；`updateCredential` 改用
     `entry ?? existing` 得到与原 `result.result` 相同的对象；`createCredential` 仍返回 `entry`。
  2. `updateCredential` 的 noop 分支不再带 `result`（返回值改为 `{ entry: existing, changed: false }`，与原来同值）。
  3. `requireRecord` 把「null / 非对象 / 数组」统一成 `RESPONSE_INVALID`（与原三处显式判断同一结果码）。

### 4.2 反向证明（破坏不变量 → pin 红 → 还原绿）

| # | 破坏 | 命令 | 红 | 还原后 |
| --- | --- | --- | --- | --- |
| 1 | `sameEntry` 恒 `false`（事件去重失效） | `node --test modules/credentials/test/session-contract.test.mjs` | `✖ refresh：就绪态同步外部变更并只发一次事件…`，6 pass / 1 fail | 7/7 |
| 2 | 关掉 `CONFLICT` 重试（`retry < MAX_CONFLICT_RETRIES` → `false && …`） | `node --test modules/credentials/test/conflict.test.mjs` | `✖ a stale revision returns CONFLICT…`、`✖ conflict retries are bounded…`，6 pass / 2 fail | 8/8 |
| 3 | 删掉 `VaultSession.prototype.unsetRef`（公开面/形状） | `node --test modules/credentials/test/session-shape.test.mjs` | `✖ 会话公开面都在类原型上…`，0 pass / 1 fail | 1/1 |
| 4 | `dispose` 不清 `_snapshot`（状态归属） | `node --test modules/credentials/test/session.test.mjs` | `✖ dispose clears key material, snapshot, tokens, and the poll timer`，5 pass / 1 fail | 6/6 |

（RP1/RP2 合并还原后 `session-contract + conflict` 15/15；RP3/RP4 还原后 `session + session-shape` 7/7。
四处改动均用 `git checkout -- <file>` 还原，`git status --porcelain` 仅剩 worklog。）

### 4.3 隔离 DSH 冒烟（link 装配；全部 `DSH_HOME` 钉在 `iso-f2`，端口 13338–13340）

- `HARNESS_CHECK_PORT=13338 HARNESS_CHECK_ISO_ROOT=…/iso-f2/iso-check node tools/harness-manifest/check-isolated.mjs`
  → **81 PASS / 0 FAIL**（`结果：81 PASS / 0 FAIL`、`隔离 DSH 验证通过`）：
  12 页逐个打开；「凭证库」页 `.dsh-cv-page` + `data-harness-page="credentials:credentials-vaultwarden"` 命中 1 次、
  按需块 `client.CredentialsPage.js` 请求到、0 未捕获异常；默认装配显示「Vaultwarden 后端未启用」（无旧 `unconfiguredHint`）；
  带 cookie `/api/credentials-vaultwarden/state` = `{backend: local, state: unconfigured, writable: false}` + `no-store`；
  匿名 `/state` 401。
- `K13_PORT=13339 K13_ISO_ROOT=…/iso-f2/k13 pnpm exec playwright test`（`packages/dsh-harness`）→ **17 passed**
  （含「凭证库页（默认装配 + 假 Vaultwarden）：状态已连接，连接设置显示假账号与地址」、默认装配自洽、12 页）。
- 503 降级探针（`iso-f2/probe-503.mjs`，端口 13340；起 link 装配后杀掉假 Vaultwarden）→ **6 PASS / 0 FAIL**：
  - `POST /api/credentials-vaultwarden/state {action:"refresh"}` → 200 `{backend:"vaultwarden", state:"degraded", lastError:{code:"VAULTWARDEN_NETWORK"}, writable:false}`；
  - `POST /credentials/create` → **503** `{code:"vaultwarden-unavailable"}`（写不静默成功）；
  - `GET /credentials` → 200 空数组 + `cache-control: no-store`（降级读缓存，页面显示「降级（仅缓存）」）；
  - 匿名 `/state` 仍 401；
  - 凭证页渲染：`.dsh-cv-page` + 页面标记命中 1 次、0 pageerror，文本含「降级（仅缓存）」「操作失败（VAULTWARDEN_NETWORK）」
    「Vaultwarden 未就绪，无法写入」。
  - 探针结束 `portFree=true errors=[]`。

### 4.4 验收命令

| 命令 | 结果 |
| --- | --- |
| `pnpm -s nx run mod-credentials:verify --skip-nx-cache` | **171 / 171 pass**（+8） |
| `pnpm -s nx run contract-guard:verify` | 不可变 41 条 0 失败、允许变更 11、M4 搬走 8；PASS（`identifiers.json` 的 `config.ts` 行号 104→112、109→117，`external-identifiers.md` 同步） |
| `pnpm -s nx run dsh-harness:manifest:check` | 通过（清单未变） |
| `pnpm -s nx run dsh-harness:build` | 通过（随 `mod-credentials:verify` 依赖执行） |
| `pnpm -s nx run dsh-api:inventory:check` | 通过（无需 `--write`） |
| `pnpm -s nx run workspace-tools:deps` | 1687 模块 / 6832 依赖 / 0 违规（重构中 13 条 no-circular → 0） |
| `pnpm exec eslint modules libs packages/dsh-harness` | exit 0 |
| 设计三件：`node tools/design/cli.mjs lint --all --fail` / `baseline --check` / `node tools/design/tokens.mjs audit` | 0 违规 / 0→0 无变化 / 审计通过 |
| `pnpm agent:verify` | 7/7 门禁；9 包 1324 tests / 0 fail；mod-credentials 171（基线 163，+8） |
| 隔离 DSH | check-isolated 81/0；K13 17 passed；503 探针 6/0 |

## 5. 需要说明的环境动作

- `modules/memory/horon-src/` 与 `modules/memory/skills/` 是 `.gitignore` 的**发布生成物**，checkout 里没有；
  没有它 `check-isolated` / K13 的 Horon 六页会因缺运行时源码而失败（首轮实测 71 PASS / 9 FAIL、K13 1 failed）。
  按 `tools/harness-manifest/assemble-horon.mjs` 从锁定 commit `99ae275`（`horon.lock.json`）在 `~/work/upstream/horon`
  的临时 worktree（落在 `iso-f2/horon`，已移除）生成后，两项都全绿。**`modules/memory` 的跟踪源码一个字节未改**，
  `git status` 不含它们；生成物留在工作树（gitignored），如不需要可删。
- 没有接触真实凭证 / 真实 `~/.dsh` / `~/.horon` / 主工作区；没有 push。

## 6. 提交与清理

- `3d9544b` test(credentials)：行为契约补测（+7）
- `a8b03cb` refactor(credentials)：去原型拼装，显式类 + 操作函数；类型化状态与边界；+session-shape 守卫
- `58a6463` refactor(credentials)：SessionCore 解环（depcruise 0）+ contract-guard 行号/报告同步
- 本结果提交：worklog（PROGRESS/RESULT）
- `git status --porcelain | wc -l` = 0（提交后）；`ss -ltnp` 无 13338–13341 / 13187 / 13189 监听；
  自起的 DSH / 假 Vaultwarden / Chromium 均已退出（K13、check-isolated、探针各自 `portFree=true`）。
