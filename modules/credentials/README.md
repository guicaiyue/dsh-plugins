# modules/credentials（凭证 · 宿主 + 页面）

旧包 `packages/dsh-credentials-vaultwarden` 的**宿主半边**（CR1）与「凭证库」页面（CR2）都搬进了本模块，
**旧包已在 CR2 删除**。模块现在同时包含：

- 一行常开的宿主行 `harness-credentials`，占据 DSH 的 `credentials` 服务名，按行配置把调用转给两个后端之一；
- 驾驶舱「凭证库」页（`cockpit.page` key `credentials-vaultwarden`，标签「凭证库」，order **30**）。

| 后端 | 实现 | 存储 |
| --- | --- | --- |
| `local`（**默认**） | DSH 内置 `LocalCredentialProvider`（`@deepseek-ai/dsh-credentials-local`），挂在 `ctx.isolate('credentials')` 子 fiber 上 | `$DSH_HOME/.credentials.yaml`（与内置行完全一致） |
| `vaultwarden`（默认关） | 旧包 `lib/provider.js` 的 `createProvider()`（原样搬迁） | 私有 Vaultwarden 账号；状态在 `$DSH_HOME/state/credentials-vaultwarden/state.json` |

**Vaultwarden 后端默认关（可验收口径）**：行配置留空（`config: {}`）时 `backend` 缺省 `local`，走 DSH 内置
provider，不连网、不需要 Vaultwarden 可达；**要切到 `vaultwarden` 后端，必须同时满足两件事：`backend` 配成
`vaultwarden`，且 `serverUrl` / `account` / `password` 三个字段都配上**（只配三个连接字段不写 `backend` 不会切，
因为后端的取舍只看 `backend` 这一个字段）。验收形状：
- `config: {}` → `GET /api/credentials-vaultwarden/state` 返回 `{ state: 'unconfigured', backend: 'local', writable: false }`，
  页面显示「Vaultwarden 后端未启用」（`backendOffTitle` / `backendOffHint`），凭证/私有状态列表为空；
- `backend: vaultwarden` + 三字段齐全 → 状态 `ready`（或 `degraded`/`error`），页面显示假/真 Vaultwarden 的连接状态；
- `backend: vaultwarden` 但缺字段 → 行仍 ACTIVE、服务仍在，后端建不起来的原因记在 `harnessStatus().backendError`，
  调用得到 `CREDENTIALS_NO_BACKEND` 的明确错误。

**回退**（三种动作，后果不同，实测口径）：

| 动作 | 结果 |
| --- | --- |
| 把 `backend` 改回 `local`（或删掉该字段） | 立刻回到 DSH 内置 local 凭证，**不重启这一行**（四个字段全 `.volatile()`）；配齐过的 `serverUrl`/`account`/`password` 被忽略，不再用就顺手删掉（别把明文密码留在 profile 里） |
| **卸载/移除装配包**（`dsh plugin --profile web remove dsh-harness`） | bundle 补丁随之失效 → DSH 自带的 `credentials` 行**恢复启用**，凭证 provider 回到 DSH 内置 local credentials（凭证库页面随装配包一起消失）；实测此时 DSH web 仍能启动并打印带 token 的地址 |
| **停用 `harness-credentials` 这一行**（用户层 `disabled: true`） | bundle 补丁仍在停用内置 `credentials` 行（`module.json` 的 `disableRows`）→ 这时**没有任何凭证 provider**（消费者得到 `CREDENTIALS_NO_BACKEND`）。要没有 provider 就走这条路；它不是回退到 local 的方式 |

为什么 bundle 补丁要停内置行：不停的话两行抢同一个 `credentials` 服务名，DSH 启动会报
`service "credentials" has been registered` 并有一行不激活（`did not activate`）。

设计来源与实测证据：`docs/plan/briefs/V6.md`（门面行方案）。行为契约（数据映射、错误码、加密约束、
只读与迁移语义都没变）已随搬迁继承到 `modules/credentials/AGENTS.md` 的硬约束清单；
旧包文档只在 git 历史里。

- 清单：`module.json`（单一真源）；宿主行 `harness-credentials`，`package.json` 子路径
  `dsh-harness/credentials`；页面 key `credentials-vaultwarden`（order 30），组件
  `src/client/CredentialsPage.tsx`，根元素类名 `.dsh-cv-page`、页面标记
  `data-harness-page="credentials:credentials-vaultwarden"`
- 宿主代码：`src/host/**`（`index.ts` 行入口 / `facade.ts` 门面 / `backends.ts` 两个后端 /
  `notifier.ts` 事件扇出 / `self-check.ts` 接口面自检 / `lib/**` 旧包原样搬迁的逻辑，含
  `/api/credentials-vaultwarden/*` 路由与凭据 codec、crypto、session、legacy 迁移）
- 页面代码：`src/client/**`（TSX：`CredentialsPage.tsx` 容器 + `CredentialsPanel`/`RecordsPanel`/
  `CredentialDialogs`/`RecordDialog`/`SettingsDialog` + `useVault`/`useVaultDialog` 控制器 +
  `view.ts`/`api.ts`/`styles.ts`/`translate.ts`）。对话框/标签栏/表单字段/开关/表格/徽标/空态/加载/
  错误条/设置行用 `@dsh-harness/ui-react` 的共享组件（不再有自造的 `Modal.tsx`）；`styles.ts` 只剩
  `.dsh-cv-*` 布局与响应式，颜色/间距/圆角/字号走设计系统角色变量（`--text`/`--accent`/`--danger`/`--sp-*` 等）。
  样式由页面 `useEffect` 注入 `<style data-dsh-credentials-vaultwarden>`、卸载移除；文案在
  `src/shared/messages.ts`。两页共用的 ui-react 由 tsdown 拆成同目录共享块 `client.src.js`，
  页面块 `deps: ['./client.src.js']`（见 `docs/plan/design-system/PILOT.md`）
- 测试：`test/*.test.mjs`（`node --test`，不需要启动 DSH；`mock-vault.mjs` 是本地假 Vaultwarden，
  K13 页面测试也从这里读它）。页面自检（旧 `ui-selfcheck` 10 条行为）与新页面测试都在 `test/` 里；
  新增的共享组件行为断言（字段错误关联、提交中禁用、焦点恢复、模态/标签栏 role 配对）在
  `test/credentials.client-selfcheck.test.mjs`

## 行配置

四个字段，**全部 `.volatile()`**（用户层补丁改它们时 Loader 原地更新配置引用，不重启这一行，
所以 `credentials` 的提供者全程不变）：

```yaml
- id: harness-credentials
  name: dsh-harness/credentials
  config:
    backend: local            # local | vaultwarden（缺省 local）
    serverUrl: https://vault.example.com
    account: you@example.com
    password: 'YOUR_VAULTWARDEN_PASSWORD'
```

- 默认（`config: {}`）就是 `local` 后端；要开 Vaultwarden 才填后三个字段。不配就是关，不会去连 Vaultwarden。
- `password` 是明文随 profile 的配置（旧包同样如此），`.role('secret')` 只保护设置页/客户端投影，
  `dsh --dump-config` 仍会显示原文；不要用真实生产账号做实验。
- 补丁里的 `config` 是整体替换（不深合并）：改一个字段也要把这一行的 config 写全。
- 切换后端 = 整体换一套 ref/record 存储（`local` 与 `vaultwarden` 不共享记录空间）。唯一的桥是旧
  `.credentials.yaml`：`vaultwarden` 后端启动时只读地把它导入 Vaultwarden（`legacyImported` 之后永不读），
  反向（vaultwarden → local）没有任何导入，local 后端只看自己的 `.credentials.yaml`。

## 页面（凭证库）

- 只登记到 `cockpit.page` 槽（`module.json.client.slot`），不注册侧栏入口或主面板；浏览器端没有自己的
  模块，页面挂在 `dsh-harness` 的根行浏览器模块下，按需块名为 `client.CredentialsPage.js`。
- 页面管凭证 CRUD、只读的插件私有状态，以及页内「连接设置」对话框（只**展示** profile 里配的
  `serverUrl` / `account`、状态、上次同步、legacy 导入与只读开关；连接字段本身只在 profile 的
  `cordis.patch.yml` 里改，页面不改密码）；
  所有请求走 `/api/credentials-vaultwarden/*`，列表/状态/错误/日志/URL/localStorage/sessionStorage
  永不包含 value、record payload、密码或 token。
- **页面标签本地化**：驾驶舱 tab 标签走内核共享文案表的 `page.credentials-vaultwarden.title`
  （`libs/kernel/src/locale.ts`：zh「凭证库」/ en「Credential vault」），由驾驶舱注册进 `dsh-harness:pages`
  命名空间、入口的标签 thunk 绑定同一命名空间 —— 实测 en-US 下 tab 是 `Credential vault`、页面内文案全英文
  （`src/shared/messages.ts` 的 `en`）；`module.json` 的 `label` 只是没注册词典时的兜底。
- 文案与状态体现「Vaultwarden 后端默认关」：状态里的 `backend` 是 `local` 时，凭证面板显示
  「Vaultwarden 后端未启用 + 怎么开」而不是「还没有凭证」，连接设置里也有一行「后端」；页面区分用户凭证
  （`Agent Credentials` + Secure Note + 文本 `value`/`description`）与只读插件私有状态。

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
6. **自检**：`test/credentials.self-check.test.mjs` 读 **DSH 运行时自带**那份 `@deepseek-ai/dsh-credentials`
   的类型声明（经 `src/host/dsh-modules.ts` 从 DSH 安装位置解析，不用工作树 `node_modules` 顶层 hoist 的旧版），
   核对抽象方法清单 = 门面转发的 9 个方法；DSH 加第 10 个抽象方法时该测试变红。
7. **页面 API**：`src/host/page-api.ts` 把 8 条 `/api/credentials-vaultwarden/*` 路由接到「当前后端的页面方法」上
   （只有 `vaultwarden` 后端有页面方法；`local` 时状态是 `unconfigured` + `backend: 'local'`、列表空、写操作 503）。

## 边界态（`backend` 字段）

`/api/credentials-vaultwarden/state`（以及 `refresh` / `setReadOnly` 的返回值）**每一条都带 `backend`**：
`'local'`（默认）、`'vaultwarden'`、或 `null`（行是 vaultwarden 但后端建不起来 → 没有可用后端）。vaultwarden
后端自己的 `status()` 是旧包原样（没有 `backend`），由 `src/host/page-api.ts` 统一补上；页面据此分三种面板：
「Vaultwarden 后端未启用」（local）、凭证表（vaultwarden）、「凭证后端不可用」（`null`，不拿空列表冒充空库）。

## 已知限制

- 页面在 en 下内容与 tab 标签都已本地化（见上）；但**模块清单里没有 `labelEn`**：`module.json` 的 `pages[].label`
  是单语（中文），en 标签靠内核词典 `KERNEL_MESSAGES` 的 `page.<key>.title` 命中。新加页面时若忘了往
  `libs/kernel/src/locale.ts` 加标题词条，en 下会退回清单里的中文 label（不崩，只是不本地化）。
- 页面的遗留窗口与旧包一致：只有 `/state` 读取失败、列表读取成功且为空时，仍显示空态（顶部有错误横幅）。
- 连接设置对话框只展示 `serverUrl`/`account`/状态，**不能**在页面上改连接字段（旧包同）；字段只在 profile 的
  `cordis.patch.yml` 里改。

## 内部约定

- `@deepseek-ai/dsh-credentials-local` 不在本仓依赖里（它在 DSH 安装目录），所以用
  `src/host/dsh-modules.ts` 按宿主入口动态解析后导入，而不是静态 import（静态 import 会被
  打包进产物、也会在插件作用域里解析失败）。
- `@deepseek-ai/schemastery` 是静态 import（只为声明 `Config` schema，被打包没有副作用）。
- `ctx.isolate('credentials')`：内置 provider 的 `super(ctx, 'credentials')` 只在这个隔离子作用域里
  注册，不会和门面抢同一个服务名。

## 怎么改 / 验证

```bash
pnpm -s nx run mod-credentials:verify          # 类型检查 + node --test（含宿主、门面与页面测试）
pnpm -s nx run mod-credentials:test            # 只跑测试
pnpm -s nx run dsh-harness:manifest:write      # 改 module.json 后重生成装配产物
pnpm -s nx run dsh-harness:build               # 构建宿主与浏览器产物（含 client.CredentialsPage.js）
pnpm -s nx run contract-guard:verify           # 对外标识契约（路由前缀 / 状态目录 / 页面 key）
```

- 页面级整包验证（K13 Playwright，`packages/dsh-harness/tests/pages/`）只装 `dsh-harness`：
  用户层补丁给 `harness-credentials` 配假 Vaultwarden 的 `serverUrl`/`account`/`password`。
- 删掉这个模块：`pnpm nx g tools:remove-module credentials`（会一并重生成装配产物）。
