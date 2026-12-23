# modules/credentials —— 给接手这个模块的 agent

`Credentials` 模块。先读 `../../AGENTS.md`、`../../modules/README.md`、`../../skills/harness/SKILL.md`。

## 边界

- 只许依赖 `type:shared`（`libs/*`，例如 `@dsh-harness/kernel`）；**不许** import 旧插件包
  （`packages/dsh-*`）、别的模块或应用。模块之间也不许互相 import。
- 装配不写代码：宿主行与页面只登记在 `module.json`，由 `tools/harness-manifest/generate.mjs`
  写进 `packages/dsh-harness/cordis.patch.yml`、`package.json` 的 `exports`/`files`、
  `src/generated/modules.ts`。**不要手改那三份产物**；改完清单跑
  `pnpm -s nx run dsh-harness:manifest:write`，用 `manifest:check` 验。
- 页面只登记到 `cockpit.page` 插槽（`module.json.client.slot`）；不要注册侧栏入口或主面板。
- 浏览器端没有自己的模块：`dsh-harness` 只有一个浏览器入口（包根行），页面各自拆成
  `client.<组件文件名>.js` 按需块。组件文件名（不含扩展名）全仓唯一，改名要连清单一起改。
- 宿主入口可重入：初始化放在 `apply` 里、副作用包在 `ctx.effect`，模块顶层只放常量。

## 数据目录

- 运行时数据写 `$DSH_HOME/dsh-harness/modules/credentials/`（一个模块一个子目录，不写仓库内、不写 profile）。
- 路径不要自己拼：用共享内核 `@dsh-harness/kernel` 的 `resolveModuleDataDir('credentials')`
  （见 `libs/kernel/src/data-dir.ts`）。骨架现在不落盘任何数据。
- 测试不许读写真实的 `~/.dsh`；需要目录就传显式 `{ env, home }` 或用 `os.tmpdir()` 下的临时目录。

## 对外标识（发布后不能改）

| 标识 | 值 | 在哪 |
| --- | --- | --- |
| 行 id | `harness-credentials` | `module.json` `hostRows[].id`（`cordis.patch.yml` 里用户按它单行开关） |
| 行名 | `dsh-harness/credentials` | `module.json` `hostRows[].subpath`（`package.json` exports 的 `./<subpath>`） |
| 页面 key | `harness-credentials` | `module.json` `pages[].key`（`cockpit.page` 插槽 key） |
| 匿名信息路由 | `/api/harness/credentials/info` | `src/host/index.ts` 的 `INFO_PATH` |
| 数据目录 | `$DSH_HOME/dsh-harness/modules/credentials/` | `resolveModuleDataDir('credentials')` |

改这些就是改对外契约：M2 迁移必须保持旧值；`pnpm agent:verify` 里的 `contract-guard:verify`
会扫 `modules/**`（`tools/contract-guard/identifiers.json`）。

## 测试命令

```bash
pnpm -s nx run mod-credentials:verify            # 类型检查 + 本模块测试（node --test，不起 DSH）
pnpm -s nx run mod-credentials:test              # 只跑测试
pnpm -s nx run dsh-harness:build           # 清单 check → tsdown 宿主/浏览器构建 → 产物检查
pnpm -s nx run dsh-harness:manifest:check  # 生成物与模块清单一致
pnpm agent:verify                          # 全仓库 7 道门禁 + 基线 10 包的测试数（含 dsh-harness）
```

- 测试只断言「清单 ↔ 文件 ↔ 装配产物」的契约与宿主行行为，**不启动 DSH**、不连网络、不写 `~/.dsh`。
- 驾驶舱整包页面测试（Playwright，K13）在 `packages/dsh-harness/tests/pages/`，需要起隔离 DSH；
  它只装八个旧插件包（`start-dsh.mjs` 的 PACKAGES）、且 `page-catalog.mjs` 要手写条目，
  所以**新加的页面不在那套基线里**，现在也录不到；等 M2 把模块真正装进驾驶舱再一起改。
- 删掉这个模块：`pnpm nx g tools:remove-module credentials`（会一并重生成装配产物）。

## 这个模块的硬约束（从旧包 `packages/dsh-credentials-vaultwarden/AGENTS.md` 继承）

宿主逻辑是旧包 `lib/**` 的 1:1 搬迁（数据映射、错误码、加密约束都没变），下面这些不许在搬迁/改造里松动：

1. **不得把密码写进代码、测试、日志、错误、状态文件或文档。** 测试只用固定假密码/哨兵值。
2. **只支持 PBKDF2-SHA256（KDF 0）**；`VAULTWARDEN_KDF_UNSUPPORTED` 是预期行为，不许为兼容 Argon2id 静默降级。
3. **EncString 必须是 type 2**（AES-256-CBC + HMAC-SHA256，先验 MAC 再解密）；不许用 `crypto.hkdfSync`，
   必须保留手写 `hkdfExpand`（`lib/crypto/`）。
4. **软删除只能 `PUT /api/ciphers/{id}/delete`**；`lib/vault-client.ts` 不提供永久删除方法。
5. **冲突升级策略固定**：冲突时重新 GET 最新 revision、重跑 `mutate`，最多 3 次，耗尽抛 `VAULTWARDEN_CONFLICT`；
   不许改成 last-write-wins。
6. **旧 `.credentials.yaml` 只读，且 `legacyImported=true` 之后永不读取**（离线/重启/外部删除都不复活）；
   不写、不删旧文件，不提供「重新导入」。
7. **只读判定先于 `ensureReady`/网络**：`set`/`unset`/`modifyRecord`/`deleteRecord` 在 readOnly 时一律
   `VAULTWARDEN_READ_ONLY`。
8. **sync 单飞 + revision/epoch 守卫**：晚到的 sync 响应不得覆盖已提交写入或复活已删除项。
9. 门面的行配置只有 `backend`/`serverUrl`/`account`/`password` 四个字段，**四个都必须 `.volatile()`**；
   `password` 的 schema 必须 `.role('secret')`（它只保护设置页/客户端投影，磁盘仍是明文 —— 文档要诚实写）。
10. **不要再加「停用内置 credentials 行」的补丁**：门面行自己占住 `credentials` 服务名，
    内置 provider 只在 `ctx.isolate('credentials')` 子作用域里被实例化（`local` 后端）。
11. 页面与客户端的一半在 CR2：页面只登记到 `cockpit.page`，Client 只 `require('react')`、只走 Host 路由；
    列表/状态/describe/错误/日志/URL/localStorage/sessionStorage 永不包含 value、record payload、密码或 token。
