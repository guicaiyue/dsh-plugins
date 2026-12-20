# 给接手这个仓库的 agent

本目录是 DSH 插件 `@xirizhi/dsh-credentials-vaultwarden`：用私有 Vaultwarden 账号替换 DSH 内置凭证 provider。

设计与验收基线来自仓库外的任务文档；实现与现役行为以本目录 `README.md`、`lib/**`、`test/**` 为准。

## 硬约束

1. **不得把密码写进代码、测试、日志、错误、状态文件或文档。** 测试只用固定假密码/哨兵值；真实凭据只从环境变量读取。README 只展示占位符。
2. **只支持 PBKDF2-SHA256（KDF 0）**。不得为了兼容 Argon2id 而静默降级；`VAULTWARDEN_KDF_UNSUPPORTED` 是预期行为。
3. **EncString 必须是 type 2**（AES-256-CBC + HMAC-SHA256，先验 MAC 再解密）。不得使用 `crypto.hkdfSync`（它带 extract，和 Bitwarden 的 HKDF-Expand 不同）；必须保留手写 `hkdfExpand`。
4. **软删除只能调用 `PUT /api/ciphers/{id}/delete`**。Vaultwarden 1.37.5 里 `POST /api/ciphers/{id}/delete` 与 `DELETE /api/ciphers/{id}` 是永久删除；`client.js` 不提供这些方法，测试会断言只出现 PUT。
5. **冲突升级策略是固定的**：冲突时重新 GET 最新 revision、重跑 `mutate`，最多 3 次重试；耗尽抛 `VAULTWARDEN_CONFLICT`。不得改成 last-write-wins。
6. **旧 `.credentials.yaml` 只读，且 `legacyImported=true` 之后永不读取**（包括离线、重启、外部删除 Vaultwarden 项之后）。不得写/删旧文件，不得提供「重新导入」按钮或把旧值当 fallback 复活。首次导入（`legacyImported !== true`）必须写**新用户凭证格式**（`Agent Credentials` 文件夹的 Secure Note），不是旧 Login 格式；已存在的 Vaultwarden 值优先，不覆盖。
7. **只读判定先于 `ensureReady`/网络**：`set`/`unset`/`modifyRecord`/`deleteRecord` 在 readOnly 时一律 `VAULTWARDEN_READ_ONLY`；`setReadOnly` 路由本身不受影响。
8. **sync 单飞 + revision/epoch 守卫**。晚到的 sync 响应不得覆盖已提交写入或复活已删除项。写前必须按已知 itemId GET 最新 revision；快照缺 itemId 时先 fresh sync。
9. **自动导入必须先更新内存快照再置 marker**。`ensureReady` ready 后，`host-authentication-token` 的 `browser-session` 记录必须立即可见，不能重复创建。
10. **配置只有 `serverUrl`/`account`/`password`**。`normalizeConfig` 必须拒绝未知 key；密码字段 schema 必须 `.role('secret')`。必须诚实说明：密码明文在 profile `cordis.patch.yml` 且 `dsh --dump-config` 会显示；`.role('secret')` 只保护设置页/客户端投影。
11. **回退必须停用/卸载整个 bundle**。bundle 补丁同时禁用内置 `credentials` 行并插入本插件行；只停用本行会导致没有 provider。不得改成「自动回退内置」。
12. **Client 只 `require('react')`**，不 import `@deepseek-ai/*` 内部模块；只通过 Host 路由访问数据。列表/状态/describe/错误/日志/URL/localStorage/sessionStorage 永不包含 value、record payload、Vaultwarden 密码或 access token；只有显式 reveal 才把明文放进组件内存，关闭弹窗/切换标签/刷新/卸载即清除。样式只用 `.dsh-cv-*` 前缀和宿主 `--dsw-*` token。
13. **Host 路由注册在 `connection.fetch.register` 的 owner 栅栏内**，所有响应 `cache-control: no-store`。列表/describe/state/错误/日志/URL 永不返回 refs/records 值或配置密码；唯一允许返回明文的是 `POST /api/credentials-vaultwarden/credentials/reveal`（只读模式也允许），写路由 `create/update/delete` 接受 value/description。私有状态只读：列表/详情只返回 `key/kind/updatedAt?` 与非秘密 `summary`（`hasKey`/`hasEnv`/`envNames`），永不返回 payload、key 值或 env 值，也不提供写路由。
14. 无构建步骤；不要添加编译产物。运行时依赖只能有 `yaml`（纯 JS）。DSH 自带的 `@deepseek-ai/*` 只写在 `peerDependencies`（DSH linked 解析器依赖这些声明；运行时由 DSH 提供），不要写进 `dependencies`。
15. **用户凭证的新 Vaultwarden 映射**：文件夹 `Agent Credentials`；Secure Note (type 2)；item 名 = `key`；文本自定义字段 (type 0) `value`、`description`；不添加任何 `dsh-*` 隐藏字段；只按“文件夹 + type 2 + 文本字段 `value`”识别，重复 key 报错不覆盖。插件私有状态（record）本迭代保持旧映射：`DSH` 文件夹、`DSH record: <key>`、隐藏 `dsh-id`/`dsh-ns`/`dsh-kind`/`dsh-payload`。旧 ref Login 迁移遵循“先创建新 Secure Note、确认成功后软删除旧 Login；目标已存在则以新格式为准；失败/只读/离线不写 marker 并保留旧项；`credentialFormatVersion: 1` 全部成功后写入”。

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
- `lib/item-codec.js`：新用户凭证（`Agent Credentials`、Secure Note、`value`/`description`）与旧 `dsh-id`/`dsh-ns`/`dsh-kind`/`dsh-payload` 记录/旧 ref 映射；旧项无 `key` 回退。
- `lib/provider.js`：DSH seam 语义、env 回退、legacy 可读条件、写事件只发一次；页面 CRUD/reveal、私有状态只读元数据。
- `lib/http.js`：状态 + 凭证 CRUD/reveal + 私有状态只读路由；owner 栅栏、`cache-control: no-store`、页面稳定错误码。
- `client/client.js` 与 `locale/{en,zh}.json`：驾驶舱页面（含页内「连接设置」弹窗）文案必须保持键集一致（测试会查）；只登记 `cockpit.page`，不要注册 `sidebar.panellist` / `main` / `settings.section`。

改动涉及数据结构、配置、回退语义或兼容性时，同步更新 `README.md` 和本文件。
