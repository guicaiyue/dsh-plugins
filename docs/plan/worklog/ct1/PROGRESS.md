# CT1 进度（环境调控 · 宿主进模块）

工作树 `~/work/worktrees/dsh-plugins/ct1`，分支 `wp/ct1`（基于 `refactor/harness` 的 `8637895`）。

## 状态：全部完成（两个提交 + 工作记录提交）

- [x] 读任务书（`M2-RULES.md` / `CT1.md`）+ 旧包 `AGENTS.md` / `README.md` / `index.js` / `lib/*.js`(12) / 14 个测试文件清单
- [x] `pnpm -s nx g tools:add-module context-domains`
- [x] `module.json`：一行宿主 `subpath: context` / `id: harness-context`（行名 `dsh-harness/context`、exports `./context`），`pages: []`
- [x] **搬（提交 `1971891`）**：旧 `index.js` + `lib/*.js` 原样进 `src/host/**`，13 个测试 + `_http-harness` 进 `test/*.mjs`
      （模块目录没有 package.json、仓库根不是 `type: module`，逐字搬家时只把扩展名 `.js` → `.mjs` 并改 import 路径）
- [x] 模块契约测试 4 条（清单 / 装配产物 / 冻结标识 / 模块边界）
- [x] 授权修 `packages/dsh-harness/test/entry.test.mjs` 两处写死「除 shell 外只剩一个模块」的断言（见 `RESULT.md`「改动清单」）
- [x] **改（提交 `220c921`）**：`src/host/**` 全量 TypeScript + `libs/kernel`（`createGuardedRoutes` / `writeNodeJson` /
      `writeJsonFile` / `readJsonFile` / `resolveDshHome` / `packageRootOf`）+ `http.js` 拆成 `http/{types,router,catalog,presets,skills}.ts`；
      新增 `test/context-domains.host.test.mjs` 7 条（行形状 / 路由与鉴权冻结面 / 响应信封与错误码 / apply 可重入 /
      数据目录冻结 / state.json 落盘形状）
- [x] 门禁：`mod-context-domains:verify` **94/94**（类型检查过）；`dsh-harness:verify` **30/30**；
      旧包 `dsh-context-domains:verify` **83/83**；四旧包 360/217/110/34 不变；
      `manifest:check`、`dsh-harness:build`、`eslint modules`、`workspace-tools:deps`、`inventory --check`、
      设计三件（lint --all / baseline --check / tokens audit）全 exit 0；
      `pnpm agent:verify` **7/7 门禁、9 包 1035 tests**
- [x] 隔离 DSH 实测（端口 **13204**、`/home/xirizhi/work/tmp/2026-12-23/iso-ct1/home`，只装 `dsh-harness`）：
      **64 PASS / 0 FAIL**，脚本 `isolated-dsh.mjs`、输出 `isolated-dsh.out`、证据 `iso-ct1/evidence/`
- [x] 反向验证：`reverse-verify.mjs`，M1 存储键 8 红 / M2 响应字段 3 红 / M3 鉴权 required→anonymous 6 红，还原全绿，
      输出 `reverse-verify.out`
- [x] `PROGRESS.md` / `BLOCKED.md` / `RESULT.md` 写完并提交；端口 13204 释放、无残留进程、工作树干净

## 环境笔记（给下一个人）

- 仓库根 `package.json` 没有 `"type": "module"`：`modules/**` 下的 `.js` 会被当 CJS，ESM 用 `.mjs` 或 `.ts`。
- 本模块 tsconfig 需要 `allowImportingTsExtensions`（`src/host/**` 里 import 都带 `.ts` 后缀，Node 26 直接跑源码）+ `types: ["node"]`。
- 旧包数据目录是 `$DSH_HOME/context-domains/`，**不是** `resolveModuleDataDir('context-domains')` 给的
  `$DSH_HOME/dsh-harness/modules/context-domains/`；`AGENTS.md` 模板里那条默认说明在本模块被否掉了（冻结面）。
- `inject` 从 `['webServer','connection']` 收窄成 `['webServer']`；DSH 0.3 有 `connection` 服务但没有 `requestRejection`，
  0.2 兼容路径仍在（`ctx.connection.requestRejection` / `ctx.get('connection')` 可选读取），6 条旧鉴权测试在守。
- 旧包 `packages/dsh-context-domains/**` 只读，未动。contract-guard 的 `source.file:line` 仍指向旧包（旧包还在，绿），
  CT3 删旧包时由主会话改，落点写在 `BLOCKED.md`。
- 隔离 DSH 实测里 `plugin add` 把 bundle 记在 profile 的 `package.json`（`dependencies` + `dsh.profile.bundles`），
  不是 `cordis.patch.yml`；插件行来自 bundle 自带的 `cordis.patch.yml`。
- 拿 `/context-domains/api/*` 的凭据：`GET /?token=<启动 URL 的 token>` 换 `Set-Cookie`，之后带 `cookie` 头即可
  （`/api/harness/registry` 是匿名的，可以直接 fetch）。
