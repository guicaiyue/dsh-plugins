# K1 BLOCKED（卡点 / 边界外改动 / 需要知道的环境事实）

没有做到一半卡住的任务。以下是必须记录的环境事实与「白名单外但被批准」的唯一改动。

## 1. ts-morph 固定在 28.0.0（不是最新的 29.1.0）——lead 已拍板

- 现查 `npm view ts-morph version` = 29.1.0，但它依赖 `@ts-morph/common@~0.30.0`。
- 本机默认 registry 是 `https://registry.npmmirror.com/`：有 ts-morph 29.1.0，但**没有**
  `@ts-morph/common@0.30.0`（npmjs 有）。用默认 registry 装 29.1.0 直接
  `ERR_PNPM_NO_MATCHING_VERSION`。
- 为它加 scoped registry 不值得（lead 已定），因此根 `devDependencies` 用
  **`ts-morph: 28.0.0`**（依赖 `@ts-morph/common@~0.29.0`，mirror 有）。
- lead 本机验证：ts-morph 28.0.0 在 typescript 6.0.3 下能 `new Project()`、`getFunctions()`
  返回 `['f']`，`require('typescript').version` = 6.0.3。
- 已加 `tools/selftest/` 第 5 组：用 ts-morph 打开仓库真实文件
  `packages/dsh-archify-projects/src/shared/model-key.ts` 并断言能读出 `modelKey`。
  以后若升级 ts-morph 后与 TypeScript 不兼容，selftest 会立刻红。
- 若以后 npmmirror 同步了 `@ts-morph/common@0.30.0`，可再评估升 29.x；升级前先跑
  `pnpm -s nx run workspace-tools:selftest`。

## 2. `pnpm-workspace.yaml` 的 ``'@ast-grep/cli': true`——lead 已批准保留（白名单外）

- K1 白名单里没有 `pnpm-workspace.yaml`（只列了 package.json / pnpm-lock.yaml /
  tsconfig.harness.json / vitest.config.ts / eslint.config.mjs / tools/* / nx.json / .gitignore）。
- 但 `@ast-grep/cli` 带 postinstall，pnpm 12 默认拒绝依赖构建脚本，plain `pnpm install`
  会以 `ERR_PNPM_IGNORED_BUILDS` 退出 1。
- 处理过程：`pnpm install --allow-build @ast-grep/cli` 后，pnpm **自己**把
  `'@ast-grep/cli': true` 追加进根 `pnpm-workspace.yaml` 的 `allowBuilds`（不是手改）。
- 若不保留，合入 K1 后任何人在任何工作树跑 plain `pnpm install` 都会失败（影响全队）。
  lead 明确拍板 **A：保留这一行**，要求在提交信息 / PROGRESS / BLOCKED 里写清原委。
- 另外：首次试装 ts-morph 29.1.0 时 pnpm 还自动往该文件加过
  `minimumReleaseAgeExclude: ts-morph@29.1.0`；换成 28.0.0 后已清掉，最终只有
  `allowBuilds` 这一行改动。
- 验收：`rm -rf node_modules` 后在干净状态跑 **plain `pnpm install`（不带 `--allow-build`）**
  退出码 0（见 PROGRESS / 最终汇报）。

## 3. 宿主 shell 预设 `NODE_ENV=production`

- 本会话 shell 里 `NODE_ENV=production`，直接从根跑 vitest 时 React 会走 production 构建，
  React Testing Library 的 `act` 不可用，archify 的 14 个 component 测试会红（当时
  `Tests 14 failed | 202 passed (216)`）。
- 各包自己的 verify 目标本来就显式设 `NODE_ENV=test`；所以只在根 `vitest.config.ts` 顶部
  固定 `process.env.NODE_ENV = 'test'`，不改 archify 配置、不改测试。之后
  `pnpm exec vitest run --project dsh-archify-projects` 不带环境变量也 216/216 全过。

## 4. 未改动 / 只读确认

- `tsconfig.base.json`、`packages/dsh-archify-projects/vitest.config.ts` 与 archify 其它配置均未改。
- 主工作区 `/home/xirizhi/Projects/dsh-plugins` 未写任何东西；未启动 DSH、未用端口、
  未读 `~/.dsh`、未碰 `dsh-dev`、未访问 `127.0.0.1:13080` / `:3080`。
- 未 `git push`、未打标签、未全局安装。

## 5. 其它工作包需要知道

- 根 `package.json` / `pnpm-lock.yaml` / `nx.json` / `tsconfig.base.json` / `eslint.config.mjs`
  按 M1-RULES 归 K1；其它工作包要加依赖或改根配置请写进你们的 `BLOCKED.md`，由集成时处理。
- 根已装好可供工作区配置使用的工具：`typescript@6.0.3`、`vitest@5.1.2`、`ts-morph@28.0.0`、
  `@ast-grep/cli@0.51.4`、`playwright@1.66.1`（用本机 Chrome `channel: 'chrome'`，未下载浏览器）、
  `dependency-cruiser@18.9.1`、`@opentelemetry/api@1.9.1`、`@opentelemetry/sdk-trace@2.11.0`。
- `nx.json` 的 `verify` 现在统一 `dependsOn` `workspace-tools:selftest`。**注意**：项目级
  `targets.verify.dependsOn` 会覆盖 `targetDefaults`（独立检查 F1）。K1 已把
  `dsh-archify-projects:verify` 的显式依赖补上 `workspace-tools:selftest` 与
  `workspace-tools:mobile-runtime`；以后哪个包在 `project.json` 里显式写了 `verify.dependsOn`，
  也必须自己带上这两个（或干脆不写，交给 targetDefaults）。
- `libs/**`、`modules/**` 若以后加源码：类型感知 ESLint 的 projectService 要求它们各自有
  tsconfig（`E8` 同款注意）；另外 `workspace-tools:boundaries` 目前只跑 `eslint packages apps`，
  还没把 `libs` / `modules` 接进 lint 入口（CHECK F2 的建议，K1 未在退回清单里，未改动）。
  在此之前，根 config 接线由 selftest 第 2 组守着。
- 第二轮结果（独立检查 F1–F5 已修）：`newProjectId` flake 在单独提交 `87edfff` 修掉，
  archify 测试 216 → 217、八包基线 438 → **439**；selftest 第 2 组改走根 `eslint.config.mjs`；
  `record.mjs` 检查 `nx reset` 退出码与缓存回放；selftest 第 1 组补 `TS1205` 与 `noEmit`。
