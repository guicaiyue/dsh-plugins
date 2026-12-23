# K1 进度（wp/k1）

任务书：`docs/plan/briefs/K1.md`（规矩见 `docs/plan/briefs/M1-RULES.md`）。
工作树：`/home/xirizhi/work/worktrees/dsh-plugins/k1`，分支 `wp/k1`，基线 `aa56e3d`。

## 步骤

- [x] 1. 根 devDependencies 加 ts-morph / @ast-grep/cli / playwright / dependency-cruiser / vitest / @opentelemetry/api@1.9.1 / @opentelemetry/sdk-trace@2.11.0（另 pin typescript 6.0.3），`pnpm install`
- [x] 2. `tsconfig.harness.json`（不改 `tsconfig.base.json`）
- [x] 3. `tools/eslint.types.config.mjs`（类型感知三规则，projectService）
- [x] 4. 根 `vitest.config.ts`（projects 收集 `packages/*/vitest.config.ts`）
- [x] 5. `tools/selftest/` 五组自检（tsconfig / eslint-types / ast-grep / playwright / ts-morph）
- [x] 6. `tools/baseline/` 清缓存重跑 verify，录 `verify-baseline.json` + README
- [x] 7. `tools/project.json` + `nx.json`：`workspace-tools:selftest` 并挂进 verify dependsOn
- [x] 8. `gitnexus analyze . --index-only`，`.gitnexus/` 进 `.gitignore`

## 记录

### 1. 依赖安装（2026-12-23 上午）

- 现查版本（`npm view <pkg> version`）：ts-morph 29.1.0、@ast-grep/cli 0.51.4、playwright 1.66.1、
  dependency-cruiser 18.9.1、vitest 5.1.2、@opentelemetry/api 1.10.0、@opentelemetry/sdk-trace 3.2.0。
- 按任务书固定：`@opentelemetry/api@1.9.1`、`@opentelemetry/sdk-trace@2.11.0`；另 pin
  `typescript@6.0.3`（typescript-eslint 的 peer 上限 `<6.1.0`，不能升 7）。
- ts-morph 用 **28.0.0** 而不是最新的 29.1.0：29.1.0 依赖 `@ts-morph/common@~0.30.0`，本机默认
  registry（npmmirror）没有 0.30.0（npmjs 有），装不上；28.0.0 依赖 `@ts-morph/common@~0.29.0`，
  mirror 有。lead 已确认用 28.0.0。
- `@ast-grep/cli` 有 postinstall，pnpm 12 默认拒跑构建脚本，plain `pnpm install` 会以
  `ERR_PNPM_IGNORED_BUILDS` 退出 1。用 `pnpm install --allow-build @ast-grep/cli` 后，pnpm
  **自动**把 `'@ast-grep/cli': true` 写进根 `pnpm-workspace.yaml` 的 `allowBuilds`（不是手改）。
  lead 拍板保留这一行（否则以后任何工作树 plain `pnpm install` 都会失败）。详见 `BLOCKED.md`。
- 清掉 pnpm 之前因 ts-morph 29.1.0 自动加的 `minimumReleaseAgeExclude: ts-morph@29.1.0`（用 28.0.0 后不需要）。
- 验证：plain `pnpm install`（不带 `--allow-build`）退出 0；`node_modules/` 未入库（.gitignore 原有）。

### 2–4. 配置

- `tsconfig.harness.json`：extends `./tsconfig.base.json`（base 未改），加
  `noUncheckedIndexedAccess` / `exactOptionalPropertyTypes` / `verbatimModuleSyntax` /
  `isolatedModules` / `noEmit`。
- `tools/eslint.types.config.mjs`：typescript-eslint projectService，覆盖
  `packages/dsh-harness/**`、`libs/**`、`modules/**`、`tools/selftest/**`，三条规则 error：
  `no-floating-promises` / `no-misused-promises` / `await-thenable`；fixtures 在 ignores 里，
  selftest 用 `--no-ignore` 显式触发。根 `eslint.config.mjs` 组合了 boundaries + types 两套。
- 根 `vitest.config.ts`：`test.projects: ['packages/*/vitest.config.ts']`，不改 archify 配置。
  另在配置顶部固定 `process.env.NODE_ENV = 'test'`：本会话 shell 预设了 `NODE_ENV=production`，
  直接跑根 vitest 会让 React 走 production 构建、RTL 的 `act` 不可用（14 个 component 测试红）；
  各包 verify 目标本来也显式设 `NODE_ENV=test`。固定后
  `pnpm exec vitest run --project dsh-archify-projects` 不带环境变量也 216/216 全过。

### 5. selftest（五组，全部真调用）

`pnpm -s nx run workspace-tools:selftest` → 5/5 PASS（tsconfig 好/坏样例、ESLint 三条类型规则、
ast-grep 命中/不误报、Playwright 无头 Chrome 读 `file://` 标题、ts-morph 读真实文件 `modelKey`）。

反向验证（第 1 组 tsconfig 坏样例改成好样例）：
- 红：`pnpm -s nx run workspace-tools:selftest` 退出码 1，`[FAIL] 1. tsconfig 预设 ... 坏样例应当报错，实际通过`。
- 绿：恢复坏样例后 `pnpm -s nx run workspace-tools:selftest --skip-nx-cache` 退出码 0，5/5 PASS。

### 7. nx

- `tools/project.json` 新增 `selftest` target（`node tools/selftest/run.mjs`，inputs 含 selftest/**、
  两个 tsconfig、eslint.types 配置、package.json、pnpm-lock.yaml、model-key.ts，cache: true）。
- `nx.json` 的 `targetDefaults.verify.dependsOn` 追加 `workspace-tools:selftest`。

### 6. 基线

- `tools/baseline/record.mjs`：`pnpm -s nx reset` → `pnpm -s nx run-many -t verify -p <八包> --outputStyle=static`，
  解析每包计数写 `verify-baseline.json`，原始日志写 `verify-run.log`（已 gitignore）。
- 手跑一次观察：退出码 0；共 19 个任务（含 workspace-tools:selftest），Cache 0/19；
  计数 216+49+4+6+14+39+110 = 438，0 失败 0 跳过，与 M1-RULES 实测一致。
- 正式录制结果见 `tools/baseline/verify-baseline.json`：438/0/0，`matchesBaseline: true`。

### 8. GitNexus

- `gitnexus analyze . --index-only` 退出码 0：51,283 nodes | 184,470 edges | 1298 clusters | 935 flows，
  耗时 52.0s。`gitnexus status`：仓库已索引、索引提交 `aa56e3d`、状态「已是最新」。
- `.gitnexus/` 已进 `.gitignore`（`git check-ignore` 确认忽略）。

### 首次完整安装（mirror）

- 首次用默认 registry 跑 `pnpm install`：`ERR_PNPM_NO_MATCHING_VERSION`（ts-morph 29.1.0 要
  `@ts-morph/common@0.30.0`，mirror 没有）→ 改 pin ts-morph 28.0.0。
- 之后用 `pnpm install --allow-build @ast-grep/cli` 成功；pnpm 自动写入 `pnpm-workspace.yaml`
  的 `allowBuilds` 一行（lead 批准保留，见 BLOCKED.md）。
- 干净状态验收：`rm -rf node_modules` 后 **plain `pnpm install`**（不带 `--allow-build`）退出码 0，
  `Packages: +1409`，`Done in 905ms`，`ast-grep 0.51.4` 可用。
- `node_modules/` 未入库（.gitignore 原有）；`git status --porcelain` 未出现 node_modules。

### 最终验收复跑（全部改完之后）

- `pnpm -s nx reset && pnpm -s nx run-many -t verify -p <八包> --outputStyle=static` 退出码 0；
  `Cache: 0/19 hit (0%)`；`Successfully ran target verify for 8 projects and 11 tasks they depend on`；
  计数 216+49+4+6+14+39+110 = 438，0 失败 0 跳过；日志中可见 `workspace-tools:selftest` 5/5 PASS。
- `pnpm exec vitest run --project dsh-archify-projects`：`Test Files 16 passed (16)` /
  `Tests 216 passed (216)`，退出码 0（在 `rm -rf node_modules && pnpm install` 之后复跑）。
