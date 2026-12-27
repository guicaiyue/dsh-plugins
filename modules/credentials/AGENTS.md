# modules/credentials —— 给接手这个模块的 agent

`Credentials` 模块：旧包 `packages/dsh-credentials-vaultwarden` 的**宿主**（CR1）与「凭证库」**页面**
（CR2）都在这里，**旧包已在 CR2 删除**。仓库级规矩见 `../../AGENTS.md`、`../../modules/README.md`；
设计来源与实测证据见 `docs/plan/briefs/V6.md`（门面行方案）、`docs/plan/briefs/CR1.md`、`docs/plan/briefs/CR2.md`。

## 这个模块长什么样

| 半边 | 位置 | 是什么 |
| --- | --- | --- |
| 宿主行 `harness-credentials` | `src/host/index.ts` | 常开的一行，自己 `ctx.provide('credentials', …)`，按行配置把 9 个接口方法转给 `local` / `vaultwarden` 后端 |
| 门面 | `src/host/facade.ts` | 后端切换（volatile）、写串行队列、事件扇出、`harnessStatus()` |
| 后端 | `src/host/backends.ts` | `local` = DSH 内置 `LocalCredentialProvider`（`ctx.isolate('credentials')` 子 fiber）；`vaultwarden` = 旧包 `provider.js` 原样搬迁 |
| 页面 API | `src/host/page-api.ts` | 8 条 `/api/credentials-vaultwarden/*` 路由背后的 `status/refresh/setReadOnly/listCredentials/revealCredential/createCredential/updateCredential/deleteCredential/listPrivateRecords/getPrivateRecord`；只有 `vaultwarden` 后端有这些方法 |
| 旧包逻辑 | `src/host/lib/**` | 配置、加密（PBKDF2 / EncString type 2）、session（登录/sync/冲突重试/legacy 迁移）、codec、policy、record、vault client、http 路由（原样搬迁，行为契约不变） |
| 页面 | `src/client/**` | `CredentialsPage.tsx` 容器 + `CredentialsPanel` / `RecordsPanel` / `CredentialDialogs` / `RecordDialog` / `SettingsDialog` + `useVault` / `useVaultDialog` + `view.ts` / `api.ts` / `styles.ts` / `translate.ts`；交互件用 `@dsh-harness/ui-react`（自造 `Modal.tsx` 已删） |
| 文案 | `src/shared/messages.ts` | `zh`（键集真源）/`en`（`Record<MessageKey, string>`，TS 检查键集一致）；旧 `locale/*.json` 随旧包删除，这里成了唯一真源 |

## 边界

- 只许依赖 `type:shared`（`libs/*`，例如 `@dsh-harness/kernel`）与 DSH 运行时自带的 `@deepseek-ai/*`
  （`@deepseek-ai/schemastery` 静态 import；`@deepseek-ai/dsh-credentials-local` 必须经
  `src/host/dsh-modules.ts` 动态解析后导入，它在 DSH 安装目录里，不在本仓依赖里）；**不许** import 旧插件包、
  别的模块或应用。
- 清单是单一真源：`module.json`。改完跑 `pnpm -s nx run dsh-harness:manifest:write`，**不要手改**
  `packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`。
- 页面只登记到 `cockpit.page` 插槽（`module.json.client.slot`）；不要注册侧栏入口、主面板或
  `settings.section`（连接设置在页内对话框里，和旧包一致）。
- 浏览器端没有自己的模块：页面挂在 `dsh-harness` 根行的浏览器模块下，按需块 `client.CredentialsPage.js`。
  页面代码用 `@dsh-harness/ui-react` 的共享组件（不手写 role/aria-modal/键盘循环，不自己造按钮/弹窗/表单）；
  页面块只 require 宿主模块表（`react` / `react/jsx-runtime`）与构建器声明的同目录共享块
  `./client.src.js`（两页共用的 ui-react；`deps` 字段声明），共享块再 require 宿主表里的
  `react-dom` / `@deepseek-ai/dsh-client-ui-primitives`；不内联第二份 React，也不引 kernel。
  共享块在 3080 实测可用，记录在 `docs/plan/design-system/PILOT.md`。
- 宿主入口可重入：初始化在 `apply` 里、副作用包在 `ctx.effect`，模块顶层只放常量。

## 对外标识（发布后不能改；`tools/contract-guard/identifiers.json` 守着）

| 标识 | 值 | 在哪 |
| --- | --- | --- |
| 行 id | `harness-credentials` | `module.json` `hostRows[0].id`（用户按它单行开关/配置） |
| 行名 | `dsh-harness/credentials` | `module.json` `hostRows[0].subpath`（`package.json` 的 `./credentials`） |
| 页面 key | `credentials-vaultwarden` | `module.json` `pages[0].key`（`cockpit.page` 插槽 key，order 30，标签「凭证库」） |
| 路由前缀 | `/api/credentials-vaultwarden` | `src/host/lib/http.ts` 的 `STATE_PATH` 等 8 条常量（owner-fenced，全部 `cache-control: no-store`） |
| 数据目录 | `$DSH_HOME/state/credentials-vaultwarden/` | `src/host/lib/config.ts` 的 `resolveStateDir` |
| 旧凭证文件 | `$DSH_HOME/.credentials.yaml` | `src/host/lib/config.ts` 的 `resolveLegacyPath`（只读；`legacyImported=true` 后永不读） |
| 页面根元素 | `.dsh-cv-page` + `data-harness-page="credentials:credentials-vaultwarden"` | `src/client/CredentialsPage.tsx`（K13 选择器 `.dsh-cv-page`） |

## 默认关（可验收口径）

门面行默认 `backend: local`（DSH 内置本地凭证，`$DSH_HOME/.credentials.yaml`）；**Vaultwarden 后端默认关**：
只有把 `backend` 配成 `vaultwarden` **并且** `serverUrl`/`account`/`password` 三个字段都配上，才会切到 Vaultwarden。
`config: {}` 时 `/api/credentials-vaultwarden/state` 返回 `{ state: 'unconfigured', backend: 'local', writable: false }`，
页面显示「Vaultwarden 后端未启用」（`backendOffTitle`/`backendOffHint`），**不再**同时显示旧的 `unconfiguredHint`。

回退的三条路径（事实，别写反）：改 `backend: local`/删字段 → 回到内置 local 凭证（不重启行）；**卸载/移除装配包**
→ bundle 补丁失效、DSH 内置 `credentials` 行恢复启用，回到 DSH 内置 local credentials；**停用 `harness-credentials`
这一行**（bundle 补丁仍在停用内置行）→ 没有任何凭证 provider（`CREDENTIALS_NO_BACKEND`）。详见 `README.md`。

`/state`（含 `refresh`/`setReadOnly` 的返回）**每条都带 `backend`**（`local` / `vaultwarden` / `null`）：vaultwarden
后端自己的 `status()` 没有这个字段，由 `src/host/page-api.ts` 统一补；页面按它分三种面板（默认关 / 凭证表 /
「凭证后端不可用」），不做「缺字段就不是 local」的兜底。

## 行配置

`backend` / `serverUrl` / `account` / `password` 四个字段**全部 `.volatile()`**（改配置不重启这一行，服务提供者不变）；
`password` 明文在 profile 的 `cordis.patch.yml` 里，`.role('secret')` 只保护设置页/客户端投影，`dsh --dump-config` 仍会显示
原文 —— 文档要诚实写。`config` 是整体替换（不深合并），改一个字段也要把整行 config 写全。

## 页面（凭证库）的硬约束

1. 列表/状态/describe/错误/日志/URL/文案注释里**永不**出现 value、record payload、Vaultwarden 密码或 access token；
   唯一返回明文的路径是 `POST /api/credentials-vaultwarden/credentials/reveal`，明文只留在组件内存
   （`revealed` / `dialog.revealed`），切标签/刷新列表/开关对话框/卸载就清掉。
2. 明文永不落 `localStorage` / `sessionStorage` / `document.cookie` / 控制台 / URL 查询串（测试会扫）。
3. 私有状态只读：列表只给 `key/kind/updatedAt`；详情只给非秘密摘要 `hasKey`/`hasEnv`/`envNames`；没有写按钮与写路由。
4. 页面只走 `/api/credentials-vaultwarden/*`（`src/client/api.ts` 的 8 条路径）：`callApi` 一律
   `credentials: 'same-origin'`、`cache: 'no-store'`、`accept: application/json`。永不 `fetch` 别的路径。
5. 本地校验与错误码映射在 `src/client/view.ts`（`validateKey/Value/Description`、`ERROR_KEYS` → 文案键、
   `errorText` 带 code 后缀）；服务端的错误码映射在 `src/host/lib/http.ts` 的 `mapPageError`。
6. 文案走 `createCredentialsTranslate()`（按 `<html lang>` / `navigator.language` 取语，缺省中文），
   `.tsx` 里不写死中文；样式在 `src/client/styles.ts`（`.dsh-cv-*` 只剩布局 + 设计系统角色变量
   `--text`/`--text-2`/`--accent`/`--danger`/`--sp-*`/`--fs-*`/`--r-*`，不再用宿主 `--dsw-alias-*` 别名；
   按钮/卡片/徽标/弹窗/表单/表格/设置行的皮肤来自 `@dsh-harness/ui-react`），
   页面 `useEffect` 注入 `<style data-dsh-credentials-vaultwarden>`、卸载移除。
7. 搜索只匹配 `key`/`description`（永不匹配值）；只读/后端未就绪时新增/编辑/删除禁用并带 `title` 说明，
   显示/复制不受影响；列表读取失败给错误 + 重试，不伪装空状态。

## 宿主逻辑的硬约束（从旧包 AGENTS.md 继承，搬迁/改造里不许松动）

1. **不得把密码写进代码、测试、日志、错误、状态文件或文档。** 测试只用固定假密码/哨兵值。
2. **只支持 PBKDF2-SHA256（KDF 0）**；`VAULTWARDEN_KDF_UNSUPPORTED` 是预期行为，不许为兼容 Argon2id 静默降级。
3. **EncString 必须是 type 2**（AES-256-CBC + HMAC-SHA256，先验 MAC 再解密）；不许用 `crypto.hkdfSync`，
   必须保留手写 `hkdfExpand`（`src/host/lib/crypto/`）。
4. **软删除只能 `PUT /api/ciphers/{id}/delete`**；`src/host/lib/vault-client.ts` 不提供永久删除方法。
5. **冲突升级策略固定**：冲突时重新 GET 最新 revision、重跑 `mutate`，最多 3 次，耗尽抛 `VAULTWARDEN_CONFLICT`；
   不许改成 last-write-wins。
6. **旧 `.credentials.yaml` 只读，且 `legacyImported=true` 之后永不读取**（离线/重启/外部删除都不复活）；
   不写、不删旧文件，不提供「重新导入」。
7. **只读判定先于 `ensureReady`/网络**：`set`/`unset`/`modifyRecord`/`deleteRecord` 在 readOnly 时一律
   `VAULTWARDEN_READ_ONLY`。
8. **sync 单飞 + revision/epoch 守卫**：晚到的 sync 响应不得覆盖已提交写入或复活已删除项。
9. 门面的行配置只有 `backend`/`serverUrl`/`account`/`password` 四个字段，四个都必须 `.volatile()`；
   `password` 的 schema 必须 `.role('secret')`。
10. **不要再加「停用内置 credentials 行」的用户层/模块内补丁**：内置行由 `module.json` 的 `disableRows`
    在 bundle 补丁里停用；内置 provider 只在 `ctx.isolate('credentials')` 子作用域里被实例化（`local` 后端）。
11. **门面一装好就 provide，再 await 后端初始化**；初始化失败不摘行，消费者得到 `CREDENTIALS_NO_BACKEND` 的
    明确错误，不静默回退到启动环境里的同名变量。
12. **自检读 DSH 运行时自带那份 `@deepseek-ai/dsh-credentials` 声明**（`src/host/dsh-modules.ts` 的
    `resolveDshCredentialsDeclaration()`；不要读 `node_modules` 顶层 hoist 的旧版本）。

## 测试命令

```bash
pnpm -s nx run mod-credentials:verify            # 类型检查 + node --test（宿主/门面/页面测试，不起 DSH）
pnpm -s nx run mod-credentials:test              # 只跑测试
pnpm -s nx run dsh-harness:build                 # 清单 check → tsdown 宿主/浏览器构建 → 产物检查（页面测试要 dist）
pnpm -s nx run dsh-harness:manifest:check        # 生成物与模块清单一致
pnpm -s nx run contract-guard:verify             # 对外标识契约（路由前缀/状态目录/页面 key）
pnpm agent:verify                                # 全仓库门禁 + 基线
```

- 测试不启动 DSH、不连网络、不写 `~/.dsh`；Vaultwarden 用 `test/mock-vault.mjs`（纯 HTTP，假账号），
  K13 页面测试也从这里读它。
- 页面测试分两类：纯逻辑直接 import `src/client/*.ts`；行为用 `node:vm` 跑构建产物
  `packages/dsh-harness/dist/client.CredentialsPage.js`（旧 `ui-selfcheck` 10 条行为的搬迁 + 新页面测试）。
  共享组件的行为由假宿主补：`useModalLayer` 的 keydown/Escape 与焦点恢复、`react-dom` 的 portal、
  共享块 `dist/client.src.js` 的 require 表；新增覆盖：字段错误关联（`aria-invalid` + `aria-describedby`
  + `role=alert`）、提交中禁用（保存/取消/关闭 + Escape 被拦）、对话框关闭后焦点回到打开前元素、
  模态与标签栏的 role/aria 配对。
- K13 整包页面测试（Playwright，`packages/dsh-harness/tests/pages/`）只装 `dsh-harness`；用户层补丁给
  `harness-credentials` 配假 Vaultwarden（`backend: vaultwarden` + 三字段）。需要 `packages/dsh-harness` 构建产物。
- 删掉这个模块：`pnpm nx g tools:remove-module credentials`（会一并重生成装配产物）。

## 数据目录

- 运行时状态写 `$DSH_HOME/state/credentials-vaultwarden/`（`resolveStateDir`，旧包原路径）；
  不要写仓库内、不要写 profile。测试用 `os.tmpdir()` 下的临时目录或显式 `{ home }`。
