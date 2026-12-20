# dsh-remote-engine

远程电脑的「客户端协议侧」独立包。把插件里与手机无关、启动器侧车可复用的配对、加密传输、选路、本机网页入口、绑定仓库和控制器收在一处，不依赖插件运行时，也不带服务端。

## 安装

```sh
npm install dsh-remote-engine
```

运行时依赖是 `ws@8.23.1`（已与仓库根 `dsh-mobile-plugin` 对齐）与 `@noble/ciphers` / `@noble/hashes`
（与宿主协议 E2EE 真源同一组纯 JS 实现）；其余只用 Node 内建模块。要求 Node 20.19 及以上（`engines.node: ">=20.19"`）。

## 用法

```js
const engine = require('dsh-remote-engine');

const store = engine.createRemoteStore({ file: '/path/to/remote-computers.json' });
const controller = engine.createRemoteController({
  store,
  transport: engine,
  name: 'my-launcher',
  tunnels: null, // 隧道候选由启动器自己接，包内不带 Go 助手
});
```

`transport` 传入实现了 `pairComputer` / `openRemoteStream` / `probeRemote` 的对象；直接传本包即可用内置实现。配对成功后返回的绑定不再带 `directory`（`baseUrl`、`token`、`historyKey`）；旧回包里即使留着这些字段也不会解析。

## 边界

包内只有客户端协议与本机入口，**不含**服务端（宿主、运行时、路由表、桌面壳、隧道助手、本地隧道），也不依赖本机 Go 助手。隧道候选通过 `createRemoteRouter` / `createRemoteController` 的 `tunnels` 参数注入。

## 与宿主的同步约定

本包是宿主 `lib/remote` 与 `lib/shared` 的独立发布副本；共享策略与 E2EE 的真源在 `packages/protocol`，
其余宿主文件是规范，改动宿主同名文件或 `lib/shared` 时必须同步这里。
`packages/protocol` 的导出面已拆为纯契约 `@dsh-mobile/protocol/contracts`（零加密依赖）与
legacy 兼容面 `@dsh-mobile/protocol/legacy`（E2EE 字节原语；移动配对已删除）；本包仍以生成的
`shared/*.cjs` 自包含副本消费，不直接依赖协议包，生成脚本读取的 `src/{runtime,bytes,e2ee}.js`
与 `src/policy/*.ts` 路径不变。

### 逐字节一致的共享副本

以下文件与宿主对应文件逐字节一致（保留 CommonJS 形态，扩展名改为 `.cjs`）：

| 本包 | 宿主 | 真源/同步 |
| --- | --- | --- |
| `shared/route-order.cjs` | `lib/shared/route-order.cjs` | `packages/protocol/src/policy/route-order.ts`（`scripts/sync-route-policy.mjs`） |
| `shared/route-channels.cjs` | `lib/shared/route-channels.cjs` | `packages/protocol/src/policy/route-channels.ts`（`scripts/sync-route-policy.mjs`） |
| `shared/paths.cjs` | `lib/shared/paths.js` | 宿主 `lib/shared/paths.js` |
| `shared/e2ee.cjs` | `lib/shared/e2ee.js` | `packages/protocol/src/{runtime,bytes,e2ee}.js`（`scripts/sync-protocol-e2ee.mjs`） |

`test/shared-parity.test.cjs` 在仓库内运行时逐字节比对共享副本，并断言 `verifiedWriteRoutes`、`relayStateFile`、通道表与 E2EE 导出的行为一致；独立 npm 包检出没有宿主目录时这些用例显式 skip。

### 有意保留的包适配差异

`browser-notice`、`controller`、`crypto`、`loading-page`、`local`、`local-headers`、`local-port`、`local-upstream`、`network`、`router`、`shortcut-bridge`、`store`、`transport` 与宿主 `lib/remote/*.cjs` 行为同步（包括首字节转发超时、对端 FIN 销毁半开流、远端首页探测、`MAX_INVITE_ROUTES` 与 `networkLost` 分流等）。差异只在包装层，均有意保留：

1. **包内路径**：所有内部 `require` 指向包内 `./shared/*.cjs`，不引用宿主 `../shared/*`。
2. **`transport.cjs`**：宿主 `./host.cjs` 不进包，协议路径常量直接内嵌，并额外导出 `PAIR_PATH`、`TUNNEL_PATH` 供调用方与测试使用。
3. **`controller.cjs`**：宿主 `./shell.cjs` 不进包，`shellCrashed` 判据（致命信号与非零退出码算异常退出）内联在同一文件。
4. **`index.cjs`**：包的统一入口，仅汇总本包导出；宿主没有对应文件。
5. **首行 `// 用途：` 头注释**：本包模块的用途说明，不改变运行行为。

`test/shared-parity.test.cjs` 同时对比上述根模块与宿主的导出集合（`transport` 的 `PAIR_PATH`/`TUNNEL_PATH` 为唯一允许的额外导出），防止再次出现导出漂移。

### 锁文件与 workspace 迁移

本包当前没有独立 `package-lock.json`：仓库正在向 pnpm workspace 迁移，届时由根 `pnpm-lock.yaml` 统一锁定依赖；在迁移落地前先保持 `ws` 声明与根一致并跑本包测试，避免提前生成嵌套锁文件造成多锁冲突。

## 发布

发布走 `dsh-mobile-plugin` 公开仓（WNLUO/dsh-mobile-plugin）的 OIDC 可信发布工作流，由主对话后续接入 workflow 并执行；本包自身不建 workflow、不本地 publish。

测试：`cd packages/remote-engine && node --test test/*.test.cjs`，只监听 127.0.0.1。
