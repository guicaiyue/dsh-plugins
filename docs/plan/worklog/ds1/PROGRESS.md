# DS1 · PROGRESS

工作树 `~/work/worktrees/dsh-plugins/ds1`，分支 `wp/ds1`，基于 `refactor/harness` 的 `858f5a2`。
只写 `modules/distribution/**`、`packages/dsh-harness` 三份生成物、`libs/dsh-api` 生成物、`docs/plan/worklog/ds1/**`。

## 步骤

1. **读输入**：`M2-RULES.md`、`DS1.md`、旧包 `README.md`/`AGENTS.md`、`lib/*`、`client/client.js`、6 个测试文件、
   页面基线 `packages/dsh-harness/tests/pages/baseline.json`（plugin-updater：key `plugin-updater`、标签「插件更新」、order 40）。
2. **依赖**：`pnpm install --frozen-lockfile --offline`（1.2s，锁文件未改）。
3. **建模块**：`pnpm -s nx g tools:add-module distribution`（生成 modules/distribution 骨架 + 三份装配产物 + 接口清单）。
4. **搬（commit 1）**：把旧包 `index.js`、`lib/*.js`、`client/client.js`、`version.js`、6 个测试文件原样搬进
   `modules/distribution/`；`pack.test.mjs` 换成模块版（模块不再是独立 npm 包）；`update-actions.test.mjs`
   里 `package.json` 自检换成 `module.json`（模块没有 package.json）。
   `pnpm -s nx run mod-distribution:verify --skip-nx-cache` → 38 tests / 0 fail / 0 skip（34 旧 + 4 生成器）。
5. **改（commit 2，进行中）**：改 TypeScript + 拆文件 + 受管清单只留 `dsh-harness` + 删「不更新自己」规则 +
   页面 key `plugin-updater`/标签「插件更新」/order 40 + 假 Release 本地 HTTP 实测 + 反向验证 + 隔离 DSH。
