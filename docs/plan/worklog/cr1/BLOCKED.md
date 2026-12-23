# CR1 · BLOCKED / 需要主会话裁决的事

没有「干不下去」的阻塞项（本工作包的验收全绿）；下面 5 条是**越出 CR1 地界**、需要主会话拍板的事，
以及 2 条实测里踩到的现象。

## 1（重要）合包时谁停用 DSH 内置的 `credentials` 行？

门面行 `harness-credentials` 自己 `ctx.provide('credentials', …)`；DSH 内置的 `credentials` 行
（`@deepseek-ai/dsh-credentials-local`）如果还开着，两个 provider 抢同一个服务名 —— cordis 会直接
`service "credentials" has been registered`。

- `modules/<id>/module.json` 的 `hostRows` 只能 **insert** 行，表达不了「停用另一行」；
  `tools/harness-manifest/**` 与 `tools/baseline/**` 都不在 CR1 地界。
- 本次实测的做法：在**隔离 profile 的用户层补丁**里停用（`- id: credentials / disabled: true`），
  门面行配置也写在同一份用户层补丁里 —— 见 `isolated-dsh.mjs` 的 `profilePatch()`。
- 需要裁决：**(a)** 给模块清单加「禁用的内置行」能力（改 `module.schema.json` + `lib.mjs`，tools/** 归主会话），
  让 `cordis.patch.yml` 自动带上 `- id: credentials / disabled: true`；或 **(b)** K13/用户 profile 自带这条用户层补丁，
  模块 README 写清「装 dsh-harness 后要停用内置 credentials 行」。
  倾向 **(a)**：门面方案的前提是「内置行停用 + 本行常开」，这属于装配契约，不该靠用户手工配置。

## 2 旧包 110 条里有 11 条没有搬进 `modules/credentials`

| 没搬的 | 条数 | 原因 | 建议 |
| --- | --- | --- | --- |
| `test/ui-selfcheck.test.mjs` | 10 | 断言的是 `client/client.js`（凭证库页面 / 稳定 key 集 / 明文只进内存 / 无 hex 颜色）；CR1 按任务书**不搬 client**，页面与客户端自检属于 CR2 | CR2 搬页面时把这 10 条一起搬进 `modules/credentials/test/`（路径改成 `src/client/**`） |
| `test/pack.test.mjs` | 1 | 断言旧 **npm 包产物**（`npm pack --dry-run` 的文件清单、`peerDependencies`、`exports`）；M2 收尾会删旧包，这条对新模块无对应物 | 由主会话裁决：删掉，或改写成「模块产物检查」（`packages/dsh-harness/lib/modules/credentials/credentials.js` 存在且不打包 React/cordis） |

因此 `mod-credentials` 现在 **124 条**（旧 99 + 新 25），`≥ 110 + 新增` 达标；若要求「旧 110 条逐条都在
`modules/credentials/test/` 下」，需要等 CR2（10 条）+ 第 2 条裁决（1 条）。旧包自己的 110 条**仍然全绿**，
一条没删、没 skip、没放宽。

## 3 生成器模板的 bug（tools/**，只读）

`tools/generators/lib/templates.mjs` 生成的模块测试模板断言
`package.json` 的 `exports['./<id>']` 等于 `'./lib/modules/<id>/<id>.mjs'`，而清单生成器写的是 `.js`。
新模块一出生就有 1 条红。我在**自己的副本**（`modules/credentials/test/credentials.module.test.mjs`）
改成 `.js` 并顺手把「`pages` 至少一个」改成「`pages` 是数组」（CR1 的 `pages: []` 是刻意的）。
所谓「模板 bug」指 `templates.mjs` 本身没改 —— 建议主会话修一次，以后新模块不再一出生就红。

## 4 `@deepseek-ai/dsh-credentials-local` 不在仓库依赖里

门面要 `new`/`plugin()` 内置 provider，但仓库根 `package.json` 没有这个包（它在 DSH 安装目录）。
CR1 的做法：`src/host/dsh-modules.ts` 在运行时按宿主入口（`process.argv[1]`，即 DSH 的 `lib/bin.js`）用
`createRequire(...).resolve()` 解析出真实文件 URL 再动态导入 —— 拿到的是 DSH 自己那一份实例。

- 副作用：`@deepseek-ai/schemastery`（只为 `Config` schema）与 `@deepseek-ai/dsh-launch-environment`
  （env 快照）会被 tsdown **打进模块产物**；`cordis` 没有被打进去（门面不 import 它，用 `ctx.provide` +
  自己复刻的事件扇出）。实测隔离 DSH 里工作正常。
- 如果主会话更希望静态 import：需要在根 `package.json` 的 devDependencies 加
  `@deepseek-ai/dsh-credentials-local@0.3.0-rc.1`（不在 CR1 地界），并把 `dsh-modules.ts` 换回静态 import。

## 5 冷启动坏后端仍然会拦住 DSH 就绪（V6 限定条件 2）

实测（`iso-cr1/evidence/boot-run2.log`）：`backend: vaultwarden` 但 `serverUrl/account/password` 缺失时，
门面行 ACTIVE、`credentials` 服务在、调用拿到 `CREDENTIALS_NO_BACKEND`（错误里写明缺什么，**不静默回退到
启动环境**）—— 但 DSH 的 `deepseek-account` / `authentication-token` / `remote-connection` 三条
`did not activate`，web 不进入就绪、不打印带 `?token=` 的地址。这与旧包「首次启动要求 Vaultwarden 可达」
同性质，不是 CR1 引入的退化；V6 建议的三种解法（先给空/只读后端、延迟初始化、启动前校验配置）都要在
**合包/产品层**决定。

## 6 实测里看到的两个现象（不是 bug，写清免得下一个人踩）

- `$DSH_HOME/.credentials.yaml` 必须是 `0600`：内置 local provider 的 `assertOwnerOnly` 会拒绝
  可被他人读的文件（第一次实测就因此 `no backend` + 3 条 `did not activate`）。种子文件要按 0600 落盘。
- `local` 与 `vaultwarden` 两个后端**共用同一个 `.credentials.yaml` 作为迁移源**：切到 vaultwarden 首次就绪时，
  会把该文件里的 refs 导入 Vaultwarden（旧包 README 的 legacy 导入语义，本工作包不许改）。所以
  「换后端换 record 空间」在 **vaultwarden → local** 方向成立（vaultwarden 写的 ref/record 在 local 读不到），
  反方向被 legacy 导入桥接一次。CR2 的页面文案要写准这一点。
- 另：隔离装配里会打 `[dsh-horon] local runtime source not found …`（`harness-memory` 找 horon 源），
  与凭证无关（本次没装 horon 的源），别当成凭证的报错。

## 7 没做的事（按任务书留给 CR2）

- 凭证库页面（`pages: []`）、`/api/credentials-vaultwarden/*` 路由接线（`src/host/lib/http.ts` 已搬好但未注册）、
  模块默认关、删旧包。
