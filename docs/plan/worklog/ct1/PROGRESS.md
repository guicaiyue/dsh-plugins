# CT1 进度（环境调控 · 宿主进模块）

工作树 `~/work/worktrees/dsh-plugins/ct1`，分支 `wp/ct1`（基于 `refactor/harness` 30ed8c5 `/` 8601e4b 之后）。

## 步骤

- [x] 读任务书 + 旧包 `AGENTS.md` / `README.md` / `index.js` / `lib/*.js`(12) / 测试清单
- [x] `pnpm -s nx g tools:add-module context-domains`
- [x] module.json 改成一行宿主：`subpath: context` / `id: harness-context`（行名 `dsh-harness/context`），`pages: []`
- [x] **搬（commit 1）**：旧 `index.js` + `lib/*.js` 原样进 `src/host/**`，13 个测试 + `_http-harness` 进 `test/*.mjs`
      （模块目录没有 package.json、仓库根不是 `type: module`，所以逐字搬家时只把扩展名 `.js` → `.mjs` 并改 import 路径）
- [x] 模块契约测试 `test/context-domains.module.test.mjs`（4 条：清单 / 装配产物 / 冻结标识 / 模块边界）
- [x] 授权修 `packages/dsh-harness/test/entry.test.mjs` 两处写死「除 shell 外只剩一个模块」的断言（lead 授权，见 RESULT）
- [x] 门禁：`mod-context-domains:verify` 87 tests（83 旧 + 4 新）；`dsh-harness:verify` 30/30；`manifest:check`、
      `dsh-harness:build`、`eslint modules`、`workspace-tools:deps`、`inventory --check`、`mod:lint:design` 全 exit 0
- [ ] **改（commit 2）**：`src/host/**` 转 TypeScript + `libs/kernel`（鉴权闸 / 原子写 / DSH_HOME / 包内文件）+ `http.ts` 拆文件（≤400 行）
- [ ] 隔离 DSH 实测（13204，`/home/xirizhi/work/tmp/2026-12-23/iso-ct1/home`，只装 `dsh-harness`）
- [ ] 反向验证（响应字段/存储键改坏 → 红；`required` → `anonymous` → 鉴权测试红；还原绿）
- [ ] `pnpm agent:verify`（9 包 1035）

## 环境笔记（给下一个人）

- 仓库根 `package.json` 没有 `"type": "module"`：`modules/**` 下的 `.js` 会被当 CJS。ESM 用 `.mjs` 或 `.ts`。
- `modules/context-domains/src/host/lib/*.js` 里的相对 import 搬家后一律是 `.mjs`（commit 2 改 `.ts` 时变回 `.js`/无后缀）。
- 旧包 `packages/dsh-context-domains/**` 只读，未动；旧包 verify 仍 83。
- 旧包的数据目录是 `$DSH_HOME/context-domains/`（**不是** `resolveModuleDataDir` 给的 `$DSH_HOME/dsh-harness/modules/context-domains/`），冻结不改。
