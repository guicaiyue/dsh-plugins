# 给接手这个仓库的 agent

本目录是 DSH 插件 `@xirizhi/dsh-credentials-vaultwarden`：用私有 Vaultwarden 账号替换 DSH 内置凭证 provider。

设计与验收基线来自仓库外的任务文档；实现与现役行为以本目录 `README.md`、`lib/**`、`test/**` 为准。

## 硬约束

1. **不得把密码写进代码、测试、日志、错误、状态文件或文档。** 测试只用固定假密码/哨兵值；真实凭据只从环境变量读取。README 只展示占位符。
2. **只支持 PBKDF2-SHA256（KDF 0）**。不得为了兼容 Argon2id 而静默降级；`VAULTWARDEN_KDF_UNSUPPORTED` 是预期行为。
3. **EncString 必须是 type 2**（AES-256-CBC + HMAC-SHA256，先验 MAC 再解密）。不得使用 `crypto.hkdfSync`（它带 extract，和 Bitwarden 的 HKDF-Expand 不同）；必须保留手写 `hkdfExpand`。
4. **软删除只能调用 `PUT /api/ciphers/{id}/delete`**。Vaultwarden 1.37.5 里 `POST /api/ciphers/{id}/delete` 与 `DELETE /api/ciphers/{id}` 是永久删除；`client.js` 不提供这些方法，测试会断言只出现 PUT。
5. **冲突升级策略是固定的**：冲突时重新 GET 最新 revision、重跑 `mutate`，最多 3 次重试；耗尽抛 `VAULTWARDEN_CONFLICT`。不得改成 last-write-wins。
6. **旧 `.credentials.yaml` 只读，且 `legacyImported=true` 之后永不读取**（包括离线、重启、外部删除 Vaultwarden 项之后）。不得写/删旧文件，不得提供「重新导入」按钮或把旧值当 fallback 复活。
7. **只读判定先于 `ensureReady`/网络**：`set`/`unset`/`modifyRecord`/`deleteRecord` 在 readOnly 时一律 `VAULTWARDEN_READ_ONLY`；`setReadOnly` 路由本身不受影响。
8. **sync 单飞 + revision/epoch 守卫**。晚到的 sync 响应不得覆盖已提交写入或复活已删除项。写前必须按已知 itemId GET 最新 revision；快照缺 itemId 时先 fresh sync。
9. **自动导入必须先更新内存快照再置 marker**。`ensureReady` ready 后，`host-authentication-token` 的 `browser-session` 记录必须立即可见，不能重复创建。
10. **配置只有 `serverUrl`/`account`/`password`**。`normalizeConfig` 必须拒绝未知 key；密码字段 schema 必须 `.role('secret')`。必须诚实说明：密码明文在 profile `cordis.patch.yml` 且 `dsh --dump-config` 会显示；`.role('secret')` 只保护设置页/客户端投影。
11. **回退必须停用/卸载整个 bundle**。bundle 补丁同时禁用内置 `credentials` 行并插入本插件行；只停用本行会导致没有 provider。不得改成「自动回退内置」。
12. **Client 只 `require('react')`**，不 import `@deepseek-ai/*` 内部模块；只通过 Host 路由拿状态，不拿任何秘密。样式只用 `.dsh-cv-*` 前缀和宿主 `--dsw-*` token。
13. **Host 路由只返回状态/计数/错误码**，且注册在 `connection.fetch.register` 的 owner 栅栏内。不得新增返回 refs/records 值或配置密码的接口。
14. 无构建步骤；不要添加编译产物。运行时依赖只能有 `yaml`（纯 JS）。DSH 自带的 `@deepseek-ai/*` 只写在 `peerDependencies`（DSH linked 解析器依赖这些声明；运行时由 DSH 提供），不要写进 `dependencies`。

## 验证

```bash
cd packages/dsh-credentials-vaultwarden
npm run verify
pnpm nx run dsh-credentials-vaultwarden:verify
pnpm nx run dsh-credentials-vaultwarden:pack-check
```

- 默认测试使用 `test/mock-vault.mjs` 起本地 HTTP mock，不碰真实账号；`integration.vaultwarden.mjs` 与 `integration.dsh.mjs` 不在默认测试 glob 内。
- 真实 Vaultwarden 集成测试默认 skip，只在 `VAULTWARDEN_TEST_URL/ACCOUNT/PASSWORD` 都存在时运行；写入还需 `VAULTWARDEN_TEST_ALLOW_WRITES=1`，只允许专用测试实例。
- 不要在仓库里留 `.credentials.yaml`、真实 profile 配置、token 或运行日志。

## 修改前先看

- `lib/session.js`：登录/token 刷新、sync 合并、写前 reconcile、冲突重试、自动导入。
- `lib/policy.js`：状态文件与 per-identity 队列/文件锁（PID 存活检查，绝不按 mtime 抢占活锁）。
- `lib/item-codec.js`：`dsh-id`/`dsh-ns`/`dsh-kind`/`dsh-payload` 映射与旧项无 `key` 回退。
- `lib/provider.js`：DSH seam 语义、env 回退、legacy 可读条件、写事件只发一次。
- `client/client.js` 与 `locale/{en,zh}.json`：状态页文案必须保持键集一致（测试会查）。

改动涉及数据结构、配置、回退语义或兼容性时，同步更新 `README.md` 和本文件。
