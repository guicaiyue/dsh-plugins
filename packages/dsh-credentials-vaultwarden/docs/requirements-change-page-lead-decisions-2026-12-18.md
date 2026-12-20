# Lead 裁决（页面需求 v2，2026-12-18）

本文件是需求 v2 + review 之后的开发最高优先级裁决；与 `requirements-change-page-2026-12-18.md` / review 冲突时以本文件为准。

## P0 裁决

### P0-1 安全边界（新模型）

- 用户明确要求页面支持“查看 / 编辑 / 修改”，批准新的安全边界：
  - 列表 / describe / state / 错误 / 日志 / URL / localStorage / sessionStorage **永不包含 value、record payload、Vaultwarden 密码或 access token**；
  - 仅 owner 认证栅栏内提供最小明文接口：
    - `POST /api/credentials-vaultwarden/credentials/reveal`（body `{key}` → `{key, value}`）；
    - `POST .../credentials/create`、`.../credentials/update`（接受 value/description）；
  - 所有响应 `cache-control: no-store`；服务端不记录明文；Client 只把明文放在组件内存，关闭弹窗/切换标签/刷新/卸载即清除；
  - 明文只通过 POST，不进 URL/GET query。
- 同步修改 `AGENTS.md` 第 12/13 条、`README.md`、旧 `test/ui-selfcheck.test.mjs`（不再断言没有 input）与 `test/leak.test.mjs`（改为断言列表/describe/错误/日志不泄露，并新增 reveal 的 no-store/不落日志测试）。

### P0-2 插件私有状态

- 本迭代 **只读**：仅列表/详情查看元数据，**不返回 payload / key 值 / env 值 / grant 内容**；不提供新增/编辑/删除。
- 列表项：`{ key, kind, updatedAt? }`；详情：`{ key, kind, updatedAt?, summary }`，其中 summary 只含 `hasKey`/`hasEnv`/`envNames` 等非秘密摘要。
- 页面显示说明：“这些记录由 DSH 插件自动维护；本版本只读查看。”
- 不提供“显示原始内容”；`updatedAt` 缺失显示「未知」或省略，不伪造。

### P0-3 跨 CLI 契约（本迭代只保证数据形态可读）

- 本迭代只定义并保证 Vaultwarden 中用户凭证的通用可读形态；**不承诺其他 CLI 的写入协议/双向互操作，也不提供 CLI/导出工具**；不从整个个人库扫描无标记条目。
- 通用约定（写入 README）：
  - 文件夹：`Agent Credentials`（新通用文件夹，不再用 `DSH`）；
  - item 类型：Secure Note（type 2）；
  - item 名：直接等于 `key`（无 DSH 前缀）；
  - 可见自定义字段（type 0 文本）：`value`、`description`（description 可为空/省略）；
  - 本插件只把 `Agent Credentials` 文件夹中带文本字段 `value` 的 Secure Note 视为用户凭证；不扫描该文件夹外条目；同文件夹中重复 item 名（key）视为错误/冲突。
  - 其他 CLI 如按此约定读取即可；本插件不识别 `Agent Credentials` 之外的“无标记通用条目”。
- 验收删除“其他 CLI 可以读取/写入、本插件识别约定条目”的双向承诺；只验证 Vaultwarden 数据形态可读、可被约定读取。

### P0-4 Vaultwarden 新映射与迁移（可执行契约）

- 用户凭证（新模型）：
  - 文件夹 `Agent Credentials`；
  - Secure Note type 2，item 名 = `key`；
  - 自定义字段（type 0 文本）：`value`、`description`（空 description 可省略或存空串，统一按空串处理）；
  - **不添加 `dsh-*` 隐藏字段**（用文件夹 + 类型 + 字段名识别）；`key` 即 item 名，key 不可改；
  - 继续客户端逐项密钥加密（EncString type 2）。
- 插件私有状态（record）：
  - 本迭代保持旧映射（`DSH` 文件夹、`DSH record: <key>`、隐藏 `dsh-id`/`dsh-ns`/`dsh-kind`/`dsh-payload`）；其 Vaultwarden 去前缀/统一文本迁移放后续，不在本迭代。
- 旧 ref 迁移（必须可执行、可重试、可回滚）：
  - 启动/ensureReady 后（非只读、非离线）扫描旧 `DSH` 文件夹中 `dsh-id=ref:<NAME>` 的 Login items；
  - 对每个旧 ref：若 `Agent Credentials` 中尚无同名凭证，创建新 Secure Note（item 名=NAME，字段 value=旧值，description 空）；创建成功后软删除旧 Login item；若目标已存在则跳过创建并软删除旧 item（以新格式为准，不覆盖已有新凭证）；
  - 迁移 marker 写入 `state.json`（例如 `credentialFormatVersion: 1`），全部成功后写入；失败/只读/离线不写 marker，下次重试；迁移幂等；不修改旧 `.credentials.yaml`；
  - 迁移前保留旧 item，创建成功后才软删；任何失败保留旧 item，不能丢值；
  - legacy 首次导入（`legacyImported !== true`）写入新格式凭证（Secure Note + value/description，folder `Agent Credentials`），不是旧 Login 格式；host 已 `legacyImported=true`，不要重新读旧文件。
- 9 个 CredentialProvider 方法兼容：
  - `resolve`/`describe`/`set`/`unset` 对合法 DSH ref key 仍工作：优先读新凭证；未迁移期间可回退旧 ref Login（迁移后应已删除）；`set(ref, value)` 写新格式（更新或创建 `Agent Credentials` Secure Note）；`unset(ref)` 软删除新凭证以及可能存在的旧 ref item；`resolve` 的 stored source 仍为 `'file'`；空值仍视为未配置；
  - `readRecord`/`describeRecord`/`listRecords`/`modifyRecord`/`deleteRecord` 只操作私有状态旧映射，不操作新凭证；
  - 事件：页面/`set`/`unset` 对合法 DSH ref 的变化发 `credentials/reference-updated`（只发一次）；私有状态无写操作；
  - 页面通用 key（不满足 POSIX ref 规则）只存在于凭证页/Vaultwarden，不暴露给 DSH seam。
- 迁移/新映射测试必须覆盖：旧 6 refs 迁移、旧 3 records 保持、legacy 文件不被修改、幂等、重复 key、只读跳过、离线重试、失败保留旧项、`resolve` 在迁移前后都能读到值。

### P0-5 三字段/类型（Lead 采纳假设，用户可后续纠正）

- 用户凭证数据模型：`{ key, value, description }` 三字段；
- “类型划分” = 页面上的「凭证 / 插件私有状态」两类，**不设每凭证的 type 字段**；
- 规则：
  - `key`：创建后不可修改（重命名=新建+软删除旧项）；trim；大小写敏感精确匹配；长度 1–128；正则 `^[A-Za-z_][A-Za-z0-9._-]*$`；不含 `/`、空白、控制字符；
  - DSH ref 子集继续满足 POSIX `^[A-Za-z_][A-Za-z0-9_]*$`，只有该子集暴露给 DSH seam；
  - `value`：必填、非空、可多行；上限 64 KiB（开发时用 mock 验证 Vaultwarden 字段/请求限制，若有限制则取安全值并记录）；
  - `description`：可选、单行、≤500 字符；
  - 重复 key 创建报错，不覆盖。
- 若用户之后要求每个凭证加 `type` 字段，再另开需求；本迭代按上述三字段实现。

### P0-6 私有状态旧格式

- 明确写入文档和最终汇报：本迭代 Vaultwarden 中插件私有状态仍为旧 `DSH record:` 格式；页面只读展示；私有状态去 DSH 前缀/统一文本迁移放后续阶段。不要把原始观感问题标记为完全解决。

## 页面与 API 裁决

- 独立页面：`sidebar.panellist` + 同 key `main` 面板（参照 `dsh-horon/client.js:1218-1228`），不用 iframe；Client 只能 `require('react')`，不 import `@deepseek-ai/*`；样式只用 `.dsh-cv-*` 前缀 + `--dsw-*` token，不写字面色值。
- 菜单文案：中文「凭证库」/ 英文「Credential vault」；icon 用插件已有图标/简洁内联 SVG。
- **2026-12-19 更新（用户决定）**：Settings 中不再注册 `settings.section`（移除「Vaultwarden 凭证」菜单/区块）；连接状态、服务器/账号、上次同步、counts、legacy、刷新/重连、只读开关集中到独立页面右上角的「连接设置」弹窗。
- 页面两个标签页：`凭证`、`插件私有状态`，默认凭证；列表/搜索/新增/编辑/查看/显示隐藏/复制/删除（软删除）按需求 v2；私有状态只读元数据列表/详情。
- Host API（owner 栅栏，精确 path）：
  - 保留 `GET/POST /api/credentials-vaultwarden/state`（refresh/setReadOnly）；
  - `GET /api/credentials-vaultwarden/credentials` → 元数据 `[{key, description, hasValue, updatedAt?}]`，无 value；
  - `POST /api/credentials-vaultwarden/credentials/reveal` → `{key, value}`；
  - `POST /api/credentials-vaultwarden/credentials/create` → `{key, value, description}`；
  - `POST /api/credentials-vaultwarden/credentials/update` → `{key, value?, description?}`；
  - `POST /api/credentials-vaultwarden/credentials/delete` → `{key}`；
  - `GET /api/credentials-vaultwarden/private-records` → `[{key, kind, updatedAt?}]`；
  - `POST /api/credentials-vaultwarden/private-records/get` → 只返回 `{key, kind, updatedAt?, summary}`（summary 仅 hasKey/hasEnv/envNames，无值）；
  - 统一 `{ok:true,value}` / `{ok:false,error:{code,message}}`、`cache-control: no-store`；错误码用页面稳定码（invalid-request/credential-exists/credential-not-found/invalid-key/invalid-value/invalid-description/read-only/vaultwarden-unavailable/vaultwarden-conflict/vaultwarden-auth-failed）。
- `readOnly` 在服务端写路由最先检查；`reveal`/复制在只读模式下允许（只阻止写）；列表搜索客户端做（key/description，不搜 value）。
- 现有 `client.js` 的 settings section 保留并精简；`ui-selfcheck`、`leak`、`pack` 测试需更新；新增 Host 路由测试、迁移测试、新映射测试、Client 页面自检。
- 验证：`pnpm nx run dsh-credentials-vaultwarden:verify --skip-nx-cache`、`pnpm run verify:all`、`pnpm run lint:boundaries`、`pnpm run check:dsh-compat`；必要时临时 DSH profile + mock Vaultwarden 启动验证独立页面/菜单/接口（不破坏 host 当前 profile 的会话；host 插件是 link 安装，改文件后不重启可能不生效）。

## 开发范围

本迭代实现：独立页面 + 凭证 CRUD/reveal + 私有状态只读元数据 + 新映射/旧 ref 迁移 + Host API + 文档/测试更新。
本迭代不做：私有状态编辑/删除/去 DSH 前缀迁移、跨 CLI 写入协议、key 重命名、批量操作、审计、导出/CLI。
