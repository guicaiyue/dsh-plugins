# modules/credentials（凭证 · 宿主）

旧包 `packages/dsh-credentials-vaultwarden` 的**宿主半边**搬进合包后的模块（M2 / CR1）。
一行常开的宿主行占据 DSH 的 `credentials` 服务名，按行配置把调用转给两个后端之一：

| 后端 | 实现 | 存储 |
| --- | --- | --- |
| `local`（默认） | DSH 内置 `LocalCredentialProvider`（`@deepseek-ai/dsh-credentials-local`），挂在 `ctx.isolate('credentials')` 子 fiber 上 | `$DSH_HOME/.credentials.yaml`（与内置行完全一致） |
| `vaultwarden` | 旧包 `lib/provider.js` 的 `createProvider()`（原样搬迁） | 私有 Vaultwarden 账号；状态在 `$DSH_HOME/state/credentials-vaultwarden/state.json` |

设计来源与实测证据：`docs/plan/briefs/V6.md`（门面行方案）。行为契约来自旧包
`packages/dsh-credentials-vaultwarden/{AGENTS,README}.md`，冲突时以那边为准（数据映射、
错误码、加密约束、只读与迁移语义都没变）。

- 清单：`module.json`（单一真源）；宿主行 `harness-credentials`，`package.json` 子路径
  `dsh-harness/credentials`
- 宿主代码：`src/host/**`（`index.ts` 行入口 / `facade.ts` 门面 / `backends.ts` 两个后端 /
  `notifier.ts` 事件扇出 / `self-check.ts` 接口面自检 / `lib/**` 旧包原样搬迁的逻辑）
- 测试：`test/*.test.mjs`（`node --test`，不需要启动 DSH；`mock-vault.mjs` 是本地假 Vaultwarden）
- 页面（凭证库）：**CR2**，本模块目前 `pages: []`

## 行配置

四个字段，**全部 `.volatile()`**（用户层补丁改它们时 Loader 原地更新配置引用，不重启这一行，
所以 `credentials` 的提供者全程不变）：

```yaml
- id: harness-credentials
  name: dsh-harness/credentials
  config:
    backend: local            # local | vaultwarden
    serverUrl: https://vault.example.com
    account: you@example.com
    password: 'YOUR_VAULTWARDEN_PASSWORD'
```

- `password` 是明文随 profile 的配置（旧包同样如此），`.role('secret')` 只保护设置页/客户端投影，
  `dsh --dump-config` 仍会显示原文；不要用真实生产账号做实验。
- 补丁里的 `config` 是整体替换（不深合并）：改一个字段也要把这一行的 config 写全。
- 切换后端 = 整体换一套 ref/record 存储（`local` 与 `vaultwarden` 不共享记录空间）。

## 行为（门面）

1. **服务提供者不变**：`apply()` 先 `ctx.provide('credentials', service)`，再 `await` 后端初始化；
   9 个接口方法（`resolve`/`describe`/`set`/`unset`/`readRecord`/`describeRecord`/`listRecords`/
   `modifyRecord`/`deleteRecord`）全部转给当前后端。
2. **切换**：收到 `loader/volatile-update` 且路径命中本行字段时重建后端；**先换委托指针、再拆旧后端**，
   所以任何一次调用要么走旧后端、要么走新后端，没有空委托窗口。
3. **失败降级**：新后端建不起来时**保留旧后端**并把原因记进 `harnessStatus().backendError`；
   冷启动失败时门面行仍 ACTIVE、服务仍在，调用得到 `CREDENTIALS_NO_BACKEND` 的明确错误
   （不会静默回退到启动环境里的同名变量）。
4. **写串行化**：`set`/`unset`/`modifyRecord`/`deleteRecord` 与后端切换共用一条串行队列 ——
   切换不会撞上「正在写的旧后端已被 dispose」；读方法不排队（包一层 async，失败是 rejected promise）。
5. **事件**：`credentials/reference-updated` / `credentials/record-updated` 由门面扇出，
   语义与 DSH 基类一致（监听者失败被收容，`code: 'INVARIANT'` 重抛）。
6. **自检**：`test/credentials.self-check.test.mjs` 直接读 `@deepseek-ai/dsh-credentials` 的类型
   声明，核对抽象方法清单 = 门面转发的 9 个方法；DSH 加第 10 个抽象方法时该测试变红。

## 内部约定

- `@deepseek-ai/dsh-credentials-local` 不在本仓依赖里（它在 DSH 安装目录），所以用
  `src/host/dsh-modules.ts` 按宿主入口动态解析后导入，而不是静态 import（静态 import 会被
  打包进产物、也会在插件作用域里解析失败）。
- `@deepseek-ai/schemastery` 是静态 import（只为声明 `Config` schema，被打包没有副作用）。
- `ctx.isolate('credentials')`：内置 provider 的 `super(ctx, 'credentials')` 只在这个隔离子作用域里
  注册，不会和门面抢同一个服务名。

## 怎么改 / 验证

```bash
pnpm -s nx run mod-credentials:verify          # 类型检查 + node --test
pnpm -s nx run dsh-harness:manifest:write      # 改 module.json 后重生成装配产物
```

CR2 剩余：凭证库页面（`pages: []` 待填）、`/api/credentials-vaultwarden/*` 路由接线（`src/host/lib/http.ts`
已经搬好，尚未注册）、默认关、删旧包。
