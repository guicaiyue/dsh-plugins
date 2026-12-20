# @xirizhi/dsh-credentials-vaultwarden

DeepSeek Harness（DSH）凭证插件：用一个**私有 Vaultwarden 账号**（Bitwarden 客户端协议，按 Vaultwarden 1.37.5 实现）替换 DSH 内置的 `credentials` provider。

- **用户凭证**（页面管理、也可给其他 agent CLI 按约定读取）：文件夹 `Agent Credentials` 里的 **Secure Note**（type 2），item 名 = `key`，文本自定义字段（type 0）为 `value` 和 `description`；不加任何 `dsh-*` 隐藏字段；
- **插件私有状态**（records，本迭代页面只读）：仍为 `DSH` 文件夹里的 **Secure Note**，`dsh-payload` 保存 JSON；
- 旧 ref（`DSH` 文件夹的 Login 项）在启动后自动迁移到新用户凭证格式；legacy 首次导入也写新格式；
- 全部字段在客户端用**逐项密钥（per-item key）**加密（EncString type 2，AES-256-CBC + HMAC-SHA256）；
- 删除只走软删除 `PUT /api/ciphers/{id}/delete`，永不调用永久删除接口。

> 这是单账号、固定文件夹/命名空间的 provider，不是 Vaultwarden 通用客户端。本迭代只保证用户凭证在 Vaultwarden 中的数据形态可被约定读取，不承诺其他 CLI 的写入协议，也不提供 CLI/导出工具。

## 安装

仅在**测试 profile / 临时 `DSH_HOME`** 中先试装，不要直接装进正在使用的真实 profile：

```bash
# 本地开发（link 安装）
dsh plugin --profile web add link:/absolute/path/to/dsh-plugins/packages/dsh-credentials-vaultwarden

# 或从 GitHub Release 稳定别名安装
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-credentials-vaultwarden-latest/dsh-credentials-vaultwarden.tgz
```


## 配置（务必先读安全须知）

插件只有三个配置项，缺一不可：

```yaml
- id: credentials-vaultwarden
  name: '@xirizhi/dsh-credentials-vaultwarden'
  config:
    serverUrl: https://vault.example.com
    account: you@example.com
    password: 'YOUR_VAULTWARDEN_PASSWORD'
```

配置写在 profile 的 `cordis.patch.yml` 里。**`password` 是明文存储的，并且会被 `dsh --dump-config` 原样显示。**

- `password` 在 schema 上标了 `.role('secret')`，这只保护设置页/客户端配置投影的展示，**不加密磁盘上的 profile**。
- 插件不做系统钥匙串、密码管理器或无交互解锁；同一用户下的其它进程/agent 仍可能读到 profile 文件，`dsh --dump-config` 也会输出原始密码。建议把 profile 文件权限设为 `600`，避免把 profile、日志或崩溃转储交给不可信方。profile 的权限与备份按你自己的 DSH 安全模型管理。
- 不要用真实生产账号做实验。测试与验证必须使用临时 profile/独立测试账号。

`serverUrl` 必须是 `https://`，不允许带用户名密码、query 或 hash。`account` 会 trim；用于 PBKDF2 salt 时转小写。`password` 不做 trim。

## 首次启动、旧数据与迁移

- **首次启动要求 Vaultwarden 可达**。DSH 启动早期就会读取凭证（例如 `host-authentication-token` 的 browser-session），provider 必须完成登录与同步后才会 ready。
- 旧的内置文件 `$DSH_HOME/.credentials.yaml` 只在**首次成功迁移前**作为只读回退：
  - 首次成功连接后，插件把旧文件里的 refs 自动导入为**新格式**（`Agent Credentials` 文件夹的 Secure Note），records 仍写旧记录格式；不覆盖 Vaultwarden 已有项；刷新内存快照后再把 `legacyImported=true` 写进状态文件；
  - 从此以后**永不**再读取旧文件——包括 Vaultwarden 宕机、DSH 重启、Vaultwarden 里对应项被删掉时；
  - 只读开关打开时跳过自动导入，此时旧文件仍可只读回退，状态页会显示「未迁移」；关闭只读后插件会尝试补迁移；
  - 插件从不写、从不删旧文件。确认迁移与备份无误后，由你手动处理旧文件。
- **旧 ref Login 自动迁移**：启动/ensureReady 后（非只读、非离线）扫描 `DSH` 文件夹里 `dsh-id=ref:<NAME>` 的 Login 项：
  - 若 `Agent Credentials` 中还没有同名凭证：创建新 Secure Note（item 名 = key，字段 `value` = 旧值，`description` 为空）；
  - 创建成功后才软删除旧 Login；若目标已存在则跳过创建（以新格式为准，不覆盖），并软删除旧 Login；
  - 迁移 marker 为 `state.json` 里的 `credentialFormatVersion: 1`，**全部成功后**才写入；只读/离线/失败不写 marker，下次刷新/轮询重试；
  - 迁移幂等；任何失败都保留旧 Login，不会丢值；旧 `.credentials.yaml` 不受影响。
- 自动导入失败（例如中途网络错误）不会写 `legacyImported=true`；provider 进入降级并按退避重试，已导入项保留在快照里，下次重试按 identity 跳过。若状态文件写入失败只记录 warning，下次启动可能重新检查旧文件；在 marker 尚未持久化时删除的项理论上可能被重新导入。
- 状态文件在 `$DSH_HOME/state/credentials-vaultwarden/state.json`，只含 `readOnly`、`legacyImported`、`legacyImportAt`、`credentialFormatVersion`，不含秘密。

## 回退与卸载

Bundle 补丁同时做两件事：停用内置的 `credentials` 行（`@deepseek-ai/dsh-credentials-local`），并插入本插件行。Cordis 只允许一个 `credentials` provider。

- 要恢复内置凭证行为，必须**停用或卸载整个 bundle**；
- **只停用/删除 `credentials-vaultwarden` 这一行会导致没有任何凭证 provider**，DSH 启动会失败。

## 能力与限制

- **只支持密码登录**：先 prelogin，PBKDF2-SHA256 派生 master key，再以 `serverHash` 走 `grant_type=password` 获取 access/refresh token；只接受 KDF type 0（PBKDF2-SHA256），Argon2id 报 `VAULTWARDEN_KDF_UNSUPPORTED`。
- **不支持两步验证**：遇到 2FA 报 `VAULTWARDEN_TWO_FACTOR_REQUIRED`，没有交互式 2FA 提示。
- **不支持组织/Collection/多账号/API key**：只用个人账号的 `ciphers`；固定文件夹 `Agent Credentials`（用户凭证）与 `DSH`（私有状态/迁移源）。
- **单账号 + 固定文件夹 + 一个全局只读开关**，没有按 key/ref 的 ACL。只读开关只是防误操作/协作开关：`state.json` 对同一 UID 可写，不是对恶意同 UID 进程或 agent 的安全隔离。
- **key 规则**：创建后不可修改（重命名 = 新建 + 软删除旧项）；trim 后使用，大小写敏感精确匹配；长度 1–128；正则 `^[A-Za-z_][A-Za-z0-9._-]*$`；不含 `/`、空白、控制字符。只有满足 DSH ref 子集 `^[A-Za-z_][A-Za-z0-9_]*$` 的 key 会暴露给 `CredentialProvider` 的 `resolve/describe/set/unset`；其他通用 key 只存在于页面/Vaultwarden。
- **value/description**：`value` 必填、非空、可多行，上限 64 KiB（按 UTF-8 字节）；`description` 可选、单行、≤500 字符。重复 key 创建报错，不覆盖。
- 64 KiB 的 value 上限已在本地 mock Vaultwarden 上验证；未对真实 Vaultwarden 实例做写入测试，真实部署前应确认服务端请求体限制。
- **私有状态本迭代只读**：页面只列 `key/kind/updatedAt?`，详情只给 `hasKey`/`hasEnv`/`envNames` 摘要；不返回 payload/key 值/env 值，不提供新增/编辑/删除。Vaultwarden 中私有状态仍是旧 `DSH record:` 格式；去 DSH 前缀/统一文本迁移放到后续阶段。
- **跨 CLI**：只约定用户凭证在 Vaultwarden 中的可读形态（文件夹 `Agent Credentials`、Secure Note、item 名 = key、文本字段 `value`/`description`）；不扫描该文件夹之外的条目；不承诺其他 CLI 的写入协议，不提供 CLI/导出。
- 用户 key 与逐项 key 只在内存中；`dispose` 时清零并丢弃。访问 token/refresh token 只存在内存。
- 写操作：同一 identity 的进程内队列 + 同机 PID 存活检查的锁文件；`ensureReady` 通过后才加锁；等待上限 30s。Vaultwarden revision 冲突时重新 GET 并重跑 mutate，最多重试 3 次，仍冲突报 `VAULTWARDEN_CONFLICT`，绝不覆盖。
- 同步每 60s 一次，且写前会按已知 item id 强制 GET 最新 revision；同步结果用 revision + epoch 守卫，迟到的响应不会回滚刚提交的写，也不会复活刚删掉的项。
- 外部对 Vaultwarden 的改动（网页/另一台 DSH）最迟在下一个同步周期被看到；DSH 本进程内的写入立即反映。
- 写锁只协调**本机**进程；多台机器同时用同一账号写同一项只受 Vaultwarden revision 冲突保护（其检查容忍约 1 秒），建议同一账号同一时间只由一台 DSH 写入。
- `state.json`（`readOnly`/迁移标记）按进程在首次加载时读取；状态页的只读开关会写盘并立即影响当前进程，其它正在运行的 DSH 进程需要重启或重新加载插件后才会读到新值，不会热轮询该文件。
- 加密项使用 type 2 EncString；遇到 type 0/4/7 或不支持的字段会报 `VAULTWARDEN_UNSUPPORTED_ENCRYPTION` / `VAULTWARDEN_CORRUPT_ITEM`，不会降级。

## 数据映射

### 用户凭证（新模型）

固定文件夹：`Agent Credentials`（文件夹名本身用 user key 加密）。

| 对象 | Vaultwarden 类型 | 字段 |
| --- | --- | --- |
| 用户凭证 `key` | Secure Note (type 2) | item 名 = `key`；文本自定义字段 (type 0) `value`、`description`；无 `dsh-*` 隐藏字段 |

- 只识别 `Agent Credentials` 文件夹中 **Secure Note 且带文本字段 `value`** 的项；不扫描其他文件夹；
- 同文件夹中重复 item 名（key）报 `VAULTWARDEN_DUPLICATE_ITEM`，不会猜一个来用；
- `description` 为空时仍以空文本字段保存/读取；旧数据中缺少 `description` 时按空串处理；
- 新建/修改一律生成新的 per-item key 并重新加密全部字段；`cipher.key` 用 user key 包裹，字段用 item key 加密。

### 插件私有状态（record，本迭代保持旧映射）

固定文件夹：`DSH`。

| DSH 对象 | Vaultwarden 类型 | 字段 |
| --- | --- | --- |
| record `<scope>/<id>` | Secure Note (type 2) | 隐藏字段 `dsh-id=record:<scope>/<id>`、`dsh-ns=dsh-credentials-vaultwarden`、`dsh-kind`、`dsh-payload=<JSON>` |

- record 的 JSON 校验与内置 provider 相同：`api-key`（`key?`、`env?`，env 名/值非空）与 `grant`（`payload`，严格 JSON 值）。api-key 允许空记录。
- 修改记录时 `modifyRecord` 的 `mutate` 返回 `undefined` 表示不写；重新签名/轮换 token 的既有逻辑无需改变。

### 旧 ref Login（迁移源，迁移完成后软删除）

| 对象 | Vaultwarden 类型 | 字段 |
| --- | --- | --- |
| 旧 ref `NAME` | Login (type 1) | 隐藏字段 `dsh-id=ref:<NAME>`、`dsh-ns=dsh-credentials-vaultwarden`；`login.password=<value>` |

- 迁移期间 `resolve` 优先读新用户凭证，未迁移时回退旧 Login；迁移完成后旧 Login 已软删除。
- 读取兼容没有 `cipher.key` 的旧项：此时字段用 user key 解密。

## 显示层 / 状态页 / Host API

### 驾驶舱页面

- 页面登记到 `dsh-cockpit` 的 `cockpit.page` 子插槽，标签名「凭证库」/「Credential vault」；本插件不再注册自己的 `sidebar.panellist` / `main` / `settings.section`，不是 iframe；
- 两个标签页：`凭证`（默认）和 `插件私有状态`；
- 凭证：列表、搜索（key/description，不搜 value）、新增、编辑、显示/隐藏、复制、删除（软删除）；只读模式下仍可查看/复制，但写操作被服务端拒绝；
- 私有状态：只读元数据列表 + 详情摘要，无编辑/删除/原始 payload。

DSH Settings 中不注册 **Vaultwarden 凭证** 区块；连接状态、服务器/账号、上次同步、counts、legacy、刷新/重连和只读开关集中在页面右上角的「连接设置」弹窗里。

### Host 路由

全部通过 `connection.fetch.register` 注册在 owner 栅栏内；固定精确路径；所有响应 `cache-control: no-store`；统一 `{ ok: true, value }` / `{ ok: false, error: { code, message } }`。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET/POST | `/api/credentials-vaultwarden/state` | 状态（保留）；POST `{"action":"refresh"}` 或 `{"action":"setReadOnly","readOnly":true\|false}` |
| GET | `/api/credentials-vaultwarden/credentials` | 元数据列表 `[{key, description, hasValue, updatedAt?}]`，无 value |
| POST | `/api/credentials-vaultwarden/credentials/reveal` | 请求 `{key}` → `{key, value}`；只读模式允许；仅 POST |
| POST | `/api/credentials-vaultwarden/credentials/create` | 请求 `{key, value, description}` → 新元数据 |
| POST | `/api/credentials-vaultwarden/credentials/update` | 请求 `{key, value?, description?}`；key 不可改；空 value 拒绝；description 可改/清空 |
| POST | `/api/credentials-vaultwarden/credentials/delete` | 请求 `{key}` → 软删除（新凭证 + 可能存在的旧 ref Login） |
| GET | `/api/credentials-vaultwarden/private-records` | `[{key, kind, updatedAt?}]`，无 payload |
| POST | `/api/credentials-vaultwarden/private-records/get` | 请求 `{key}` → `{key, kind, updatedAt?, summary}`；`summary` 仅 `hasKey`/`hasEnv`/`envNames` |

- 页面稳定错误码：`invalid-request`、`invalid-key`、`invalid-value`、`invalid-description`、`credential-exists`、`credential-not-found`、`read-only`、`vaultwarden-unavailable`、`vaultwarden-conflict`、`vaultwarden-auth-failed`；不返回原始 Vaultwarden 响应、堆栈或秘密。
- 列表/状态/describe/错误/日志/URL 永不包含 value、record payload、Vaultwarden 密码或 access token；`reveal` 是唯一返回明文的接口（POST-only），Client 只在组件内存保留，关闭弹窗/切换标签/刷新/卸载即清除。
- `updatedAt` 来自 Vaultwarden item 的 `revisionDate`，缺失时省略，不伪造。
- 写路由在服务端先检查 `readOnly`；`reveal` 只读允许（只阻止写）；列表搜索由客户端做（key/description，不搜 value）。

## 测试

```bash
cd packages/dsh-credentials-vaultwarden
npm run verify                  # 语法检查 + node --test "test/**/*.test.mjs"
pnpm nx run dsh-credentials-vaultwarden:verify
pnpm nx run dsh-credentials-vaultwarden:pack-check
```

单元测试使用本地 mock Vaultwarden（临时目录 + 随机端口），不接触真实账号。测试覆盖新凭证映射、旧 ref 迁移（6 refs + 3 records、幂等、只读跳过、失败重试、目标优先）、Host API（校验/只读/reveal/私有状态摘要/无泄漏）、并发写与冲突重试等。

真实 Vaultwarden 集成测试**默认跳过**，只在显式提供环境变量时运行：

```bash
VAULTWARDEN_TEST_URL=https://vault.example.com \
VAULTWARDEN_TEST_ACCOUNT=you@example.com \
VAULTWARDEN_TEST_PASSWORD='YOUR_PASSWORD' \
node test/integration.vaultwarden.mjs
```

默认只做登录、同步、读取等非破坏性检查。只有同时设置 `VAULTWARDEN_TEST_ALLOW_WRITES=1` 时才会写入一个专用测试 ref；**只允许在一次性/专用测试实例上打开**。日志不会打印密码或 token。

## 开发

- Host：`index.js`（`CredentialProvider` 子类、`static Config`、bundle 补丁）、`lib/**`（config/errors/mask/records/crypto/client/session/codec/legacy/policy/provider/http）。
- Client：`client/client.js`（`window.__ModuleLoader__.load`，只 `require('react')`，向 `dsh-cockpit` 的 `cockpit.page` 注册页面；不注册 `sidebar.panellist` / `main` / `settings.section`）。
- 无构建步骤；`scripts/syntax-check.mjs` 对全部 JS/MJS 做 `node --check`。
- 运行时 npm 依赖只有 `yaml`（解析旧 `.credentials.yaml`，纯 JS）。DSH 自带的 `@deepseek-ai/*` 包只写入 `peerDependencies`（供 DSH 的 linked-plugin 解析器识别并由 DSH 运行时提供），不写入 `dependencies`、不会随包安装副本。
- 锁文件仅在仓库根 `pnpm install` 时更新；不要手改。

## License

MIT
