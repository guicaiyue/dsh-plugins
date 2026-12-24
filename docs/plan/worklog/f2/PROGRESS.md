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
