# 需求变更文档：@xirizhi/dsh-credentials-vaultwarden

- 日期：2026-12-18
- 状态：**待确认，尚未开发**
- 来源：用户在查看本机 DSH 设置页和 Vaultwarden 后台后提出的变更方向
- 关联实现：`packages/dsh-credentials-vaultwarden`
- 已安装环境：本机 `~/.dsh/profiles/web`（`link:` 安装），已迁移 6 个 refs + 3 个 records

> 本文档只记录需求变更与待确认问题，不代表已修改代码；确认后再进入开发。

## 1. 背景与当前实现

当前插件是一个透明的凭证 provider：替换 DSH 内置 `credentials` 服务，所有通过 `ctx.credentials` 读写的 refs 和 records 都存进私有 Vaultwarden。

当前可见形态与存储方式：

| 项目 | 当前实现 |
| --- | --- |
| 页面入口 | 只有 Settings → `Vaultwarden 凭证` 一个 `settings.section` 区块；没有独立页面或独立菜单入口 |
| 模块 | Host：`index.js` + `lib/**`；Client：`client/client.js`（只有状态、刷新/重连、只读开关） |
| Vaultwarden 文件夹 | 固定文件夹 `DSH` |
| ref 存储 | Login item（type 1），item 名 `DSH ref: <REF>`，value 存在 `login.password`，隐藏字段 `dsh-id=ref:<REF>`、`dsh-ns=dsh-credentials-vaultwarden` |
| record 存储 | Secure Note（type 2），item 名 `DSH record: <key>`，JSON 放在隐藏字段 `dsh-payload`，另有 `dsh-id=record:<scope>/<id>`、`dsh-kind`、`dsh-ns` |
| 加密 | 客户端逐项密钥加密；EncString type 2（AES-256-CBC + HMAC-SHA256） |
| 删除 | 只走 Vaultwarden 软删除 `PUT /api/ciphers/{id}/delete` |
| 旧数据 | 首次连接时从 `$DSH_HOME/.credentials.yaml` 只读导入；成功后 `legacyImported=true`，之后永不读旧文件 |

用户观察到的具体问题：

1. 界面只有设置页里的一个小节，没有像 `dsh-horon` 那样独立的页面，也没有页面上做凭证的增删改查/管理维护。
2. Vaultwarden 后台中凭证名称都以 `DSH ref:` / `DSH record:` 开头（文件夹也是 `DSH`），看起来强绑定 DSH；但这些凭证以后可能交给其他 agent CLI 使用。
3. 有些条目显示像文本、有些像密码（Login item 的 password 字段与 Secure Note 的自定义字段混用），格式不统一；用户更倾向于统一用文本。
4. 用户预期凭证是 `key` + `value` 的形式：`key` 是索引，`value` 是值；如果再加描述和类型划分，在数据上应该只有三个字段。

## 2. 变更需求（草案）

### R1 独立页面与菜单入口（类似 dsh-horon）

- 插件需要有**独立页面**（不是仅 Settings section），并带有独立的菜单入口；参照 `dsh-horon` 的做法（Host/Client 同仓库）：
  - `sidebar.panellist` 注册左侧面板入口；
  - `main` 以同一个 `key` 注册独立页面组件；
  - 具体是否同时保留 Settings 里的 `Vaultwarden 凭证` 区块（作为状态/配置入口）待确认。
- 独立页面用于**凭证的管理维护**，而不是只显示连接状态。候选项：
  - 列表 / 搜索 / 筛选；
  - 新增凭证：key、value、描述、类型；
  - 编辑 / 删除凭证（删除是否沿用 Vaultwarden 软删除待确认）；
  - 显示 / 隐藏 value、复制到剪贴板等交互（是否允许、是否需要二次确认待确认）；
  - 连接状态、刷新/同步、只读开关等现有状态操作是否保留在页面内待确认。
- 页面只通过 Host 路由与凭证服务交互；不得在 Client 直接持有 Vaultwarden 密码或访问 token。

### R2 通用凭证数据模型（key / value / 描述 / 类型）

- 用户预期：**key 是索引，value 是值**；另加**描述**和**类型划分**。
- 用户原话：“如果再加一个描述和类型划分，那么在数据体现上就应该只有三个字段。”
  - 这句话与“key + value + 描述 + 类型”的四项存在歧义，见 Q1。
- 约束/方向：
  - 凭证应当是通用数据，不再只以 DSH 内部 `ref`（字符串）和 `record`（JSON payload）两种形态呈现；
  - 需要明确 key 的命名规则、唯一性、允许字符、是否区分大小写、是否即页面上的索引；
  - value 目前既有简单字符串，也有 JSON 结构（例如浏览器会话、OAuth 授权记录、设备凭据等）；哪些内部记录属于用户可管理凭证、哪些是 DSH 私有内部状态，需要分开（见 Q3）。

### R3 Vaultwarden 侧呈现：去 DSH 绑定、统一文本

- **命名**：
  - 不再使用 `DSH ref:` / `DSH record:` 前缀作为用户可见 item 名；
  - 用户凭证的 item 名建议直接使用凭证 key（或 key + 描述），具体映射待确认；
  - 文件夹 `DSH`、隐藏字段 `dsh-id` / `dsh-ns` / `dsh-kind` / `dsh-payload` 是否保留/改名/移除待确认（见 Q2/Q4）。
- **统一文本形式**：
  - 所有凭证值在 Vaultwarden 中统一按文本形式保存与展示，不再一部分是 Login password、一部分是隐藏自定义字段；
  - “文本”指 Vaultwarden 字段展示类型与加密后字段的组织方式统一，**不改变**客户端端到端加密；服务端仍然只保存密文；
  - 是否完全取消 Login item 而统一使用 Secure Note / 自定义字段，或统一使用其他 item 类型，待确认（见 Q5）。
- **类型划分**：
  - 用户希望有类型划分，但倾向所有值都用文本形式；类型用于分类/展示/筛选还是影响存储/掩码，待确认（见 Q6）。

### R4 供其他 agent CLI 使用

- 这些凭证可能会被其他 agent CLI 使用，因此 Vaultwarden 中的数据结构不能只有本插件看得懂的 DSH 私有格式。
- 需要确定：
  - 其他 CLI 如何访问这些凭证（直接访问 Vaultwarden 后台/API，还是通过本插件暴露的接口/CLI）；
  - 通用字段约定（例如 key、value、description、type 分别落在 Vaultwarden 的哪些可见字段）；
  - 其他 CLI 写入的、没有 `dsh-ns` 标记的条目是否应被本插件识别（当前实现只识别带本插件命名空间标记的 item）；
  - 其他 CLI 是否需要共享同一个 Vaultwarden 账号和文件夹。
- 以上均见 Q4。

### R5 现有数据与兼容迁移

- 本机 Vaultwarden 账号里已有本插件迁移出的数据：6 个 refs + 3 个 records（目前仍是旧的 `DSH ref:` / `DSH record:` 格式）。
- 新格式确定后需要明确：
  - 是否提供一次性迁移，把旧条目转换为新的 key/value/description/type 形式；
  - 迁移期间旧读取路径要兼容多久；
  - DSH 内部 records（browser-session、OAuth、device 等）是否也迁移，还是只迁移用户凭证；
  - 其他 agent CLI 已写入的条目如何避免冲突。

### R6 明确不在本次变更中（除非确认改变）

- 仍为单 Vaultwarden 账号；
- 配置仍只有 `serverUrl` / `account` / `password` 三项，不加 keyring/交互解锁（沿用原决定，待确认是否随数据模型变化调整）；
- 仍保留主机 profile 明文密码的现状说明（原安全取舍）；
- 仍需验证 Vaultwarden 可达；PBKDF2-SHA256（KDF 0）密码登录，不支持 2FA；
- 不出售/不发布新版本，仅完成需求确认后再开发。

## 3. 当前数据与期望数据对比

| 维度 | 当前 | 变更方向（草案） |
| --- | --- | --- |
| 页面 | Settings 内单个 `settings.section` | 独立页面 + 菜单入口（类似 dsh-horon） |
| 用户可见操作 | 状态、刷新/重连、只读开关 | 凭证列表/搜索/新增/编辑/删除等管理维护（详见 R1） |
| 凭证数据 | ref 字符串 / record JSON payload | key-indexed value + description + type（字段数量见 Q1） |
| Vaultwarden item 名 | `DSH ref: <name>` / `DSH record: <key>` | 去掉 DSH 前缀，使用通用 key/描述（待确认） |
| 文件夹 | 固定 `DSH` | 待确认（是否保留/改名/不用文件夹） |
| item 类型/字段 | Login password 与 Secure Note 隐藏字段混用 | 统一文本形式（保留客户端加密；具体 item 类型待确认） |
| 其他 CLI 可读性 | 依赖 `dsh-ns`/`dsh-id` 私有标记 | 通用 key/value/description/type 约定（待确认） |
| 身份/权限 | 单账号 + 固定 folder/namespace + 全局只读 | 不变或按新模型确认（见 Q8） |

## 4. 待确认问题

- **Q1（字段数量）**：用户说“key 是索引，value 是值；再加一个描述和类型划分，数据上就只有三个字段”。请确认三字段具体是：
  - A. `key` + `value` + `description`（type 不作为独立字段，或由 value 自动判定）；
  - B. `key` + `value` + `type`（description 放到别处/可省略）；
  - C. `key` + `value` + 一个包含描述与类型信息的字段；
  - D. 实际允许四个字段：`key`、`value`、`description`、`type`。
- **Q2（命名与文件夹）**：Vaultwarden 中是否完全去掉 `DSH` 前缀和 `DSH` 文件夹？用户凭证的 item 名是否就是 key？现有 `dsh-id`/`dsh-ns`/`dsh-kind`/`dsh-payload` 隐藏字段是否保留？
- **Q3（DSH 内部 records）**：`browser-session`、`client-connection/...`、OAuth 授权、设备凭据等 DSH 内部 records 是否也在新页面/通用模型里管理？还是只把用户配置的凭证（API key 等 refs）暴露为新模型，内部 records 保留 DSH 私有存储？
- **Q4（其他 agent CLI）**：其他 CLI 具体怎样读取/写入这些凭证？是否需要约定一套与 DSH 无关的 Vaultwarden item 字段结构（例如 item name=key、字段 value/description/type）？其他 CLI 写入的无命名空间条目是否要自动识别？
- **Q5（统一文本的落点）**：是否所有用户凭证统一为文本字段展示（仍客户端加密）？Vaultwarden item 类型是改用 Secure Note、还是统一用 Login 但把值放文本字段？是否还要在 UI 提供显示/隐藏明文、复制？
- **Q6（类型划分）**：类型有哪些枚举（例如 text / password / token / api_key / other）？类型只用于分类筛选，还是影响展示/掩码/复制行为？如果所有值都按文本保存，类型是否只是元数据？
- **Q7（旧数据迁移）**：现有 6 refs + 3 records（旧 `DSH ref:`/`DSH record:` 格式）需要新格式迁移吗？是自动迁移、手动静默兼容，还是要求清空重来？
- **Q8（页面入口与权限）**：独立页面是否按 `dsh-horon` 那样放左侧 `sidebar.panellist` + `main`？Settings 里的现有状态区是保留、精简还是删除？全局只读开关是否保留并在页面里如何体现？删除操作是否继续只做 Vaultwarden 软删除？
- **Q9（页面管理范围）**：是否只需要列表 + 新增/编辑/删除 + 搜索？是否需要导入/导出、批量操作、显示 value、一键复制、测试连通性等？
- **Q10（配置与安全边界）**：是否仍坚持“只有 serverUrl/account/password 三项、不加锁、密码明文在 profile”的原约定？页面是否允许写入/删除 Vaultwarden 中由其他 CLI 创建的条目？

## 5. 验收标准（草案，待 Q 项确认后细化）

1. DSH 主界面有独立菜单入口和独立凭证管理页面，页面可完成凭证列表、搜索、新增、编辑、删除；不在设置页才看得到。
2. 新建的凭证在 Vaultwarden 后台中命名清晰、无 `DSH` 前缀，格式统一为文本字段，所有 DSH 内部字段不再干扰阅读；仍为客户端端到端加密。
3. 数据模型符合确认后的字段定义（key/value/description/type 的数量与含义），key 唯一且可作为索引。
4. 用户凭证与其他 agent CLI 约定的通用格式一致，其他 CLI 可以按约定读取/写入；本插件能识别约定条目。
5. 现有 6 refs + 3 records 按确认后的迁移策略处理，DSH 凭证解析、模型调用、Web 搜索、MCP、浏览器登录在迁移后正常。
6. 原有只读开关、软删除、冲突重试、legacy 迁移等安全/并发行为不回退。

## 6. 附录：当前插件替换了哪些 DSH 能力（现状记录）

- 只替换了一个 Cordis 服务 provider：`credentials` 服务
  - bundle patch 禁用 `@deepseek-ai/dsh-credentials-local`（row id `credentials`）
  - 插入 `@xirizhi/dsh-credentials-vaultwarden`（row id `credentials-vaultwarden`）
- 未逐个替换 DSH 工具；所有依赖 `ctx.credentials` 的功能透明改为读写 Vaultwarden。
- 当前 DSH 0.3.0-rc.1 中直接/间接受影响的消费者：
  - `@deepseek-ai/dsh-api-settings-controller`：设置页 credentials Remote 命名空间（describe/set/unset）
  - `@deepseek-ai/dsh-deepseek-auth` 及 `llm-deepseek-api-key`、`web-search-deepseek`、`web-deepseek-api`、`speech-to-text-deepseek`、`text-to-speech-deepseek`：DeepSeek API key / 账号凭据
  - `@deepseek-ai/dsh-llm-pi-ai`：自定义模型 provider 的 API key / credential records
  - `@deepseek-ai/dsh-mcp-client`、`@deepseek-ai/dsh-mcp-manager`、`@deepseek-ai/dsh-client-ui-connectors`：MCP 模板凭据、自定义 MCP token、OAuth records
  - `@deepseek-ai/dsh-authorization`、`@deepseek-ai/dsh-deepseek-account`：授权流程 record / DeepSeek 账号 key/device records
  - `@deepseek-ai/dsh-host-authentication-token`：Web UI browser session 签名 secret
  - `@deepseek-ai/dsh-client-remote-connection`：远程登录 browser session/device records
  - `@deepseek-ai/dsh-tool-web` 等监听 `credentials/reference-updated`、`credentials/record-updated` 事件的消费者
- 实现分层：
  - `index.js`：`CredentialProvider` 子类，实现 9 个 seam 方法并通过 `notifyUpdated` / `notifyRecordUpdated` 发事件
  - `lib/provider.js`：DSH seam 语义、env fallback、legacy 回退、写事件
  - `lib/session.js`：登录、token 刷新、sync、写前按 itemId 对账、冲突重试、自动导入 legacy
  - `lib/vault-client.js`：prelogin / token / sync / folders / ciphers，软删除只发 `PUT /api/ciphers/{id}/delete`
  - `lib/item-codec.js`：ref/record 与 Vaultwarden item 的映射和加密编解码
  - `lib/policy.js`：状态文件、进程内队列、跨进程锁
  - `lib/legacy.js`：`.credentials.yaml` 只读解析与导入
  - `client/client.js`：目前仅注册 `settings.section` 状态区块；没有独立页面
