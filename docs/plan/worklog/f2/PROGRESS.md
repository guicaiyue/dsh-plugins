# F2 工作记录（PROGRESS）

分支 `wp/f2`（基于 `99e287f`）；工作树 `/home/xirizhi/work/worktrees/dsh-plugins/f2`。
隔离坐标：`/home/xirizhi/work/tmp/2026-12-23/iso-f2/…`，端口 13338–13341。不 push。

## 基线（改动前实测）

- `pnpm install --frozen-lockfile --offline`：ok。
- `pnpm -s nx run mod-credentials:verify --skip-nx-cache`：**163 tests / 163 pass / 0 fail**。
- `any` 量法 `grep -c "\bany\b"`：`modules/credentials/src` 合计 **432**；session 家族
  （`session*.ts`）177（session.ts 84、write 29、sync 17、lifecycle 16、legacy 14、state 9、auth 4、shared 4）。
- 原型拼装：`session.ts` 末尾 `Object.assign(VaultSession.prototype, …)`；方法签名 `this: any` 50 个、
  类内 `declare x: any` 字段 33 个 + 构造函数 `: any` 参数。

## 已钉住的行为（现有 163 条里的会话/原型相关）

- `test/session.test.mjs`：单飞 ensureReady 与调用者超时、瞬态初始化失败退避重试、401 刷新/回退登录、
  过期 token 预刷新、同步单飞与只对外部变化发事件、dispose 清密钥/快照/token/定时器。
- `test/conflict.test.mjs`：同 identity 进程内串行、活 PID 锁不抢占、死 PID 回收、stale revision
  CONFLICT 重试、重试有界、写路径先对齐远端、迟到同步不回滚写/不复活删除。
- `test/mapping.test.mjs`：未标记项/别的文件夹忽略、旧项无 cipher.key 可读、重复 dsh-id 报重复错误。
- `test/migration.test.mjs`：6 个旧 ref 迁到 Agent Credentials、私有 record 保留、幂等、目标优先、
  readOnly 跳过与恢复、失败保留旧 Login 并重试、Agent Credentials 重复 key 报错、旧 Login 迁移前后可读。
- `test/legacy.test.mjs`：旧 `.credentials.yaml` 解析、自动导入先于 ready、失败不写标记可重试、
  迁移后不再读旧文件、readOnly 跳过、只补缺失、后出现的旧文件不读、KDF/认证失败不回退旧文件、降级只读。
- `test/provider.test.mjs` / `credentials.facade.test.mjs`：状态与 refresh/readOnly、后端切换（拆旧后端、
  失败保留旧后端）、冷启动降级、写串行、9 方法转发。

## 已完成

1. **行为契约补测**（`test/session-contract.test.mjs`，7 条；改前即绿 = characterization）
   - 冷启动（无配置/无缓存）：unconfigured、不触网、status/refresh 安全、快照为空。
   - refresh：就绪态同步外部变更只发一次事件；同步失败降级（lastError=NETWORK、writable=false）；
     下一次 refresh 恢复并读到新外部项。
   - 损坏 `state.json` 回落默认值，下一次写修回合法 JSON。
   - 同步遇损坏 DSH 项 → 状态 error + `VAULTWARDEN_CORRUPT_ITEM`，不猜、计数不变；移除后 refresh 恢复。
   - 写请求 500 → 不污染快照、`VAULTWARDEN_UNAVAILABLE`；下一次写重试成功。
   - 旧 `state.json`（无 `credentialFormatVersion`、带未知键）读入旧字段、升级到 version 1、未知键被丢弃。
   - dispose 幂等；之后写被拒（INTERNAL）、refresh 不再触网。

2. **结构重构**（提交 `a8b03cb`、`58a6463`）
   - 选型：**显式类 + 显式 `session` 参数的操作函数**（组合，而非「类里堆 1300 行」也不是「继续 mixin」）。
     `VaultSession` 是状态的唯一 owner（依赖、token/key/快照/epoch/单飞 promise/退避/轮询定时器都在它的字段上，
     字段全部显式类型）；操作实现拆在 `session-{auth,snapshot,sync,write,legacy,lifecycle}.ts`，每个都是
     `(session: SessionCore, …) => …` 的普通函数；类体只留构造与对外方法面（provider / page / 测试只认这一面）。
   - `session-state.ts`（旧「state 方法组」）删除；`_applyRemote/_markChanged/_entryFromCipher/_commit*` 拆进新
     `session-snapshot.ts`，`_refreshOrRelogin` 归 `session-auth.ts`。旧 mixin 文件不再导出 `*Methods`。
   - `session-shared.ts` 定义 `SessionCore`（依赖 + 状态 + 内部助手）：操作模块只依赖接口、不 import `session.ts`，
     消除类↔操作与操作↔操作的 import 环（depcruise 13 条 no-circular → 0）。
   - 外部数据边界：vault 响应按 `unknown` 进入，`requireRecord`/`asRecord` 收窄；`item-codec` 导出
     `Entry`/`RefEntry`/`CredentialEntry`/`RecordEntry`/`ParsedIdentity`，`records` 导出 `CredentialRecord`/`JsonValue`，
     `config` 导出 `VaultwardenConfig`，`policy` 导出 `PolicyState`/`CredentialPolicy`，`legacy` 导出
     `LegacyDocument`/`LegacyStore`，`errors` 的 `VaultwardenError` 字段显式（code/status/transient/retryAfterMs）。
   - 写计划/写结果改成可判别类型（noop/delete/upsert）；`_writeWithConflictRetries` 的 `result` 只承载 record
     （原 `plan.result ?? entry` 的 entry 兜底没有消费者，删除；updateCredential 改由 `entry ?? existing` 得出同一结果）。
   - 新增 `test/session-shape.test.mjs`：21 个公开方法都在 `VaultSession.prototype`；`session*.ts` 不得出现
     `Object.assign(VaultSession.prototype…` / `this: any` / `Record<string, any> = {`。
   - `any` 量法：session 家族 177 → 1（仅注释里提到 `any`）；`modules/credentials/src` 合计 432 → 243。
   - `contract-guard` 的 `identifiers.json` 两处 `config.ts` 行号 104→112、109→117，并重生成 `docs/contracts/external-identifiers.md`。

## 验收实跑（`wp/f2`）

- `pnpm -s nx run mod-credentials:verify --skip-nx-cache`：**171 tests / 171 pass / 0 fail**（基线 163，+8）。
- `pnpm -s nx run contract-guard:verify`：41 条不可变 0 失败、允许变更 11、M4 搬走 8；PASS。
- `pnpm -s nx run dsh-harness:manifest:check`：通过。
- `pnpm -s nx run dsh-api:inventory:check`：通过（无行号漂移）。
- `pnpm -s nx run workspace-tools:deps`：1687 模块 / 6832 依赖 / **0 违规**（重构中曾 13 条 no-circular，已消除）。
- `pnpm exec eslint modules libs packages/dsh-harness`：exit 0。
- 设计三件：`lint --all --fail` 0 违规、`baseline --check` 0/0 无变化、`tokens audit` 通过。
- `pnpm agent:verify`：7/7 门禁；9 包 1324 tests / 0 fail；mod-credentials 171（基线 163，+8）。
- 隔离 DSH 冒烟（iso-f2，端口 13338–13340）：
  - `HARNESS_CHECK_PORT=13338 node tools/harness-manifest/check-isolated.mjs` → **81 PASS / 0 FAIL**
    （12 页含「凭证库」页渲染、`/state` = `{backend: local, state: unconfigured, writable: false}`、匿名 401、no-store）。
  - `K13_PORT=13339 pnpm exec playwright test`（packages/dsh-harness）→ **17 passed**（含凭证库页连上假 Vaultwarden）。
  - 自写探针（`iso-f2/probe-503.mjs`，端口 13340）：杀掉假 Vaultwarden 后 `POST /state {action:refresh}` →
    `{backend: vaultwarden, state: degraded, lastError: VAULTWARDEN_NETWORK, writable: false}`；写接口 503
    `vaultwarden-unavailable`；读列表走缓存 200；凭证页显示「降级（仅缓存）」+「Vaultwarden 未就绪，无法写入」。
  - 注：`horon-src` 是发布生成物（`.gitignore`），checkout 里没有；按 `tools/harness-manifest/assemble-horon.mjs`
    从锁定 commit `99ae275`（`~/work/upstream/horon` 的 worktree 副本，落在 iso-f2）生成到 `modules/memory/horon-src`，
    未改任何跟踪文件（`git status` 干净）。`modules/memory` 源码未动。

3. **反向证明**（破坏不变量 → pin 红 → 还原绿；均 `git checkout -- <file>` 还原）
   - RP1 `sameEntry` 恒 false（事件去重）：`session-contract.test.mjs` 6 pass / 1 fail → 还原 7/7。
   - RP2 关掉 CONFLICT 重试：`conflict.test.mjs` 6 pass / 2 fail → 还原 8/8。
   - RP3 删 `unsetRef` 原型方法：`session-shape.test.mjs` 0 pass / 1 fail → 还原 1/1。
   - RP4 `dispose` 不清快照：`session.test.mjs` 5 pass / 1 fail → 还原 6/6。

4. **worklog**：`RESULT.md`（目标形状/选型、行为清单、结构前后、any 分布、删行数、等价证明、验收表）、`BLOCKED.md`（无）。
