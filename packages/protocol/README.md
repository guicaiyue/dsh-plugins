# @dsh-mobile/protocol

`dsh-mobile-plugin` 的协议单一真源包。

## 导出面

| 子路径 | 内容 | 依赖边界 |
| --- | --- | --- |
| `@dsh-mobile/protocol/contracts` | 纯契约：`constants.js`、`errors.js`、`routes.js`、`bytes.js` | **零加密依赖**：不加载 `@noble/ciphers` / `@noble/hashes`、`e2ee.js` |
| `@dsh-mobile/protocol/contracts/api` 与 `.../contracts/api/<domain>` | 移动 API wire DTO 类型（仅类型导出，无运行时） | 零依赖；App 以 `import type` 消费 |
| `@dsh-mobile/protocol/legacy` | 兼容层：`runtime.js`、`e2ee.js` 的合并导出 | 需要 E2EE 字节原语；属于 legacy 冻结面 |
| `@dsh-mobile/protocol`（`.`） | 兼容入口：`{ ...contracts, ...legacy }` | 含 E2EE 字节原语 |
| `./e2ee`、`./bytes`、`./errors`、`./routes` | 既有子路径，供宿主、remote-engine 生成脚本继续消费 | 各自原样 |

`contracts` 的类型声明在 `src/contracts.d.ts`，`legacy` 的类型声明在 `src/legacy.d.ts`。
新客户端代码只应消费 `contracts`；`legacy` 只做兼容维护，不再扩展能力。

## 当前阶段包含

- `src/policy/route-order.ts` / `src/policy/route-channels.ts`：自动选路策略与通道性格表的**真源**。
  宿主与 remote-engine 的 `.cjs` 运行时代码由 `scripts/sync-route-policy.mjs` 从这两份 TS 转译生成，
  `--check --strict` 会校验两份副本逐字节一致。包内 `tsconfig.json` 对这些 TS 开启严格检查，
  用 `pnpm --filter @dsh-mobile/protocol typecheck` 验证；补充的类型标注只存在于编译期，转译产物保持逐字节一致。
- `src/runtime.js` / `src/bytes.js` / `src/e2ee.js`：bytes 与 E2EE 字节原语**真源**
  （AES-256-GCM / HKDF-SHA256 / HMAC-SHA256，使用 `@noble/ciphers` 与 `@noble/hashes`）。
  宿主 `lib/shared/e2ee.js` 与 `packages/remote-engine/shared/e2ee.cjs` 由 `scripts/sync-protocol-e2ee.mjs`
  生成自包含副本（`--check --strict` 校验逐字节一致）。
  这些原语现在只服务 remote computer / mirror；移动端配对与 E2EE 信封已删除。
- `src/constants.js`：协议版本、E2EE 字节尺寸、API 前缀与 `X-Dsh-*` 头名常量。
- `src/errors.js`：从宿主/App/remote-engine 现有 `code` / `errorCode` 字面量提取的已知错误码快照。
- `src/routes.js`：由 `scripts/sync-route-table.mjs` 从宿主 `lib/routes/mobile-api.js` 生成的移动路由表
  （仅 `path` 与 `auth`，稳定排序；`--check --strict` 纳入根 `quality`）。
- `src/contracts/api/*.ts`：移动 API wire DTO 单一真源（sessions/chat/files/host-settings 等全部分域的
  请求/响应类型；仅类型导出、零运行时依赖）。App `apps/mobile/src/types/api/*.ts` 只做 re-export，
  宿主 JS 以 `docs/mobile-api-contract.md` 与 JSDoc 对齐，不引入运行时依赖。

## 尚未迁移（后续阶段）

- **完整路由 manifest**：`src/routes.js` 已由宿主路由表生成并与宿主/App/文档自动对账，但仍只有
  path/auth，尚未补齐 HTTP method 与 `since`。
- **错误码类型**：`src/errors.js` 仍是字符串常量列表，尚未收敛为 TS `ErrorCode` 联合类型与穷尽映射。
- 宿主 `lib/shared/route-{order,channels}.cjs` 与 `packages/remote-engine/shared/*` 目前仍是生成物；
  等宿主/remote-engine 的包依赖接入完成后再改为从本包消费。

## 约束

- 不得静态依赖 `node:*`、`TextEncoder`、`process`、React、React Native 或 DOM；Node 下仅通过
  `src/runtime.js` 检测全局 `Buffer` 来保持返回值类型兼容（无 `Buffer` 的 Hermes 返回 `Uint8Array`）。
- `contracts` 入口不得间接加载 `e2ee.js` 或任何 `@noble/*`；只允许依赖
  `constants.js`、`errors.js`、`routes.js`、`bytes.js` / `runtime.js`。`test/exports.test.cjs` 守卫该边界。
- 修改选路策略只改 `src/policy/*.ts`，然后运行 `node scripts/sync-route-policy.mjs` 并提交生成物。
- 修改 E2EE/bytes 只改 `src/{runtime,bytes,e2ee}.js`，然后运行 `node scripts/sync-protocol-e2ee.mjs` 并提交宿主/remote-engine 生成物。
- 独立包检出时测试会按可用路径加载 TS 源码或已同步生成物；不伪造缺失依赖。
