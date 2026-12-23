# K2 进度（wp/k2）

任务书：`docs/plan/briefs/K2.md`（规矩见 `docs/plan/briefs/M1-RULES.md`）。
工作树：`/home/xirizhi/work/worktrees/dsh-plugins/k2`，分支 `wp/k2`，基线 `3803a3f`（已含 K1）。
工作记录：本文件与同目录 `BLOCKED.md`、`RESULT.md`。

## 步骤

- [x] 1. 装 `node_modules`（`pnpm install --offline --frozen-lockfile --ignore-scripts`，不改锁文件）
- [x] 2. `pnpm-workspace.yaml` 加 `modules/*`、`libs/*`，各放 README 说明用途与标签约定
- [x] 3. 重写 `tools/eslint.boundaries.config.mjs`：范围加 modules/libs、收窄 `**/lib/**`、
      `type:module` 约束、`type:app`/`type:plugin`/`type:shared` 保持
- [x] 4. 反向验证（临时副本）：modules 跨模块 import 红、leftpanel/lib 跨包 import 红、清掉转绿
- [x] 5. 删 `apps/mobile/runtime/plugins.json` 及全部引用：check 脚本、verify-runtime、
      build.gradle、ProfileBootstrap.kt、DshRuntimeManager.kt、mobile 测试
- [x] 6. 跑验收：boundaries / 八包 verify / mobile-runtime / verify-runtime --help / mobile 测试
- [x] 7. 写 RESULT/BLOCKED/PROGRESS 并提交

## 基线（2026-12-23 开工）

- `pnpm install --offline --frozen-lockfile --ignore-scripts` 退出码 0（装根 devDependencies）。
- 八包 verify（改动前）：退出码 0，**902 通过、0 失败、0 跳过**：
  archify 217、horon 360、vaultwarden 110、context-domains 83、leftpanel 69、updater 34、
  cockpit 15、design-system 14。
- `workspace-tools:boundaries` 改动前：退出码 0（10 warnings，0 errors）。
- `workspace-tools:mobile-runtime` 改动前：`publishable=9 install=8 exclude=1 ... errors=0`。
- `node tools/mobile/test/check-mobile-runtime.test.mjs` 改动前：34 tests / 34 pass。
- `workspace-tools:selftest` 改动前：5/5 组 PASS。

## 记录

### 1. 工作区与目录

- `pnpm-workspace.yaml` 的 `packages` 追加 `modules/*`、`libs/*`。
- 新建 `modules/README.md`、`libs/README.md`：写清用途、Nx 标签（`type:module` / `type:shared`）、
  依赖方向、边界入口；M1 只立目录，业务模块/共享库在后续工作包搬入。

### 2. 边界规则

`tools/eslint.boundaries.config.mjs`：

- `files` 增加 `modules/**/*.{js,mjs,cjs,jsx,ts,tsx}`、`libs/**/*.{js,mjs,cjs,jsx,ts,tsx}`。
- `ignores` 的 `**/lib/**` 改为只排除 `packages/dsh-archify-projects/lib/**`（tsdown 构建产物）。
  其它包的 `lib/` 是手写宿主源码，现在全部进入检查。
- `depConstraints`：保留 `type:app` / `type:plugin` / `type:shared`，新增
  `type:module` → 只能依赖 `type:shared`（模块之间不能互相 import）；
  `type:shared` 只依赖 `type:shared`（不能依赖 module/plugin）；
  `type:app` 只依赖 `type:shared`（`packages/dsh-harness` 只声明依赖、不 import 模块，装配靠补丁行）。
- 收窄后暴露两个预存相对导入（mobile-plugin 的 devtools 兼容入口），在 `allow` 里精确放行两条
  import 串（文件仍在检查范围）；详见 `BLOCKED.md`。
- 同一原因：`tools/eslint.types.config.mjs` 的全局 `ignores` 也把 `**/lib/**` 收窄成
  `packages/dsh-archify-projects/lib/**`（flat config 全局 ignore 会盖过后面的配置）。
- `tools/project.json`：`boundaries` command 加 `modules libs`（空目录用
  `--no-error-on-unmatched-pattern` 兜住），inputs 加 modules/libs glob。

### 3. 删手机插件清单

- 删除 `apps/mobile/runtime/plugins.json`。
- `tools/mobile/check-mobile-runtime.mjs`：删 `checkPluginsManifest`、`REPO_SLUG_RE`、
  对清单的读取、summary 的 `install`/`exclude`、输出里的 `install=/exclude=`；头部说明同步。
  保留 tier 校验（`dsh.mobile.tier` / `requires`）等其余检查。
- `tools/mobile/test/check-mobile-runtime.test.mjs`：删 fixture 的 `plugins` 状态与写盘、
  `--plugins` 参数、summary.install/exclude 断言，删掉 2 条清单用例（见 RESULT）。
  结果 32 tests / 32 pass（原 34）。
- `apps/mobile/runtime/verify-runtime.mjs`：删 `DEFAULT_PLUGINS_PATH`、`--plugins` 参数与默认值推导、
  `validatePlugins`、清单读取与输出行；`--help` 不再提 `--plugins`。
- `apps/mobile/android/app/build.gradle`：删 Phase 5 清单复制任务（`stageRuntimePluginsAsset`）、
  `generatedRuntimeAssetsDir`、assets srcDirs 追加、`preBuild` / merge 的依赖。
- 删除 `apps/mobile/android/app/src/main/java/com/dsh/mobile/runtime/ProfileBootstrap.kt`
  （整份文件只服务该清单：解析清单 → 逐包从 GitHub Release 安装）。
- `DshRuntimeManager.kt`：删 `runPluginBootstrap` 调用与实现、`bootstrapLog`（Phase 5 整段）。
  「清单缺失」的降级路径随清单和引导一起删掉，没有留半条路。

### 4. 反向验证（临时副本 `/home/xirizhi/work/tmp/2026-12-23/k2-reverse`）

副本用 tar 复制工作树（排除 node_modules/.nx/.git/docs），`node_modules` 软链回工作树，`NX_DAEMON=false`。

- 基线（副本干净）：boundaries exit 0（0 errors / 11 warnings）。
- 红 A（modules 跨模块）：`modules/control/index.js` 写 `import '../memory/index.js'`，
  `modules/control`、`modules/memory` 各带 `project.json`（tags `type:module`）→
  `eslint` 报 `Projects cannot be imported by a relative or absolute path, and must begin with a npm scope`
  （`@nx/enforce-module-boundaries`），exit 1。
- 红 B（同一约束的包名形态）：`modules/memory/package.json` name `@dsh-harness/mod-memory`，
  control 改为 `import '@dsh-harness/mod-memory'` → 报
  `A project tagged with "type:module" can only depend on libs tagged with "type:shared"`，exit 1。
- 红 C（`packages/dsh-harness` 是 `type:app`）：harness `import '@dsh-harness/mod-memory'` →
  报 `A project tagged with "type:app" can only depend on libs tagged with "type:shared"`，exit 1。
- 红 D（旧宿主代码进检查）：`packages/dsh-leftpanel/lib/bad-cross.js` 写
  `import '../../dsh-cockpit/index.js'` → 报
  `Projects cannot be imported by a relative or absolute path...`，exit 1（证明 `**/lib/**`
  的排除确实被收窄；改动前该文件会被 ignore）。
- 绿：删掉 `modules/control`、`modules/memory`、`packages/dsh-harness`、
  `packages/dsh-leftpanel/lib` 后，boundaries exit 0（0 errors / 11 warnings）。

### 5. 最终验收数字

- `pnpm -s nx run workspace-tools:boundaries`：exit 0。
- 八包 `nx run-many -t verify`：exit 0，**902 通过 / 0 失败 / 0 跳过**（与基线一致）。
- `pnpm -s nx run workspace-tools:mobile-runtime`：exit 0，
  `mobile-runtime ok: ... publishable=9 tiers=full:6,partial:2,desktop-only:1 managed=8 compatTargets=3 errors=0 warnings=0`。
- `node apps/mobile/runtime/verify-runtime.mjs --help`：exit 0，无 `--plugins`。
- `node tools/mobile/test/check-mobile-runtime.test.mjs`：exit 0，32 tests / 32 pass / 0 fail / 0 skipped。
- `pnpm -s nx run workspace-tools:selftest`：5/5 组 PASS（K1 的 5 组未被改坏）。

## 第二轮：K2 独立检查两个缺口的修复

检查报告：`docs/plan/checks/k2/CHECK.md`（主验收全部复现；两个真缺口 + 两条留给后续）。

### 1. boundaries 的 Nx inputs 缺 project.json/package.json

- `tools/project.json` 的 `boundaries.inputs` 补：
  `{workspaceRoot}/modules/*/project.json`、`{workspaceRoot}/modules/*/package.json`、
  `{workspaceRoot}/libs/*/project.json`、`{workspaceRoot}/libs/*/package.json`。
  `packages/*/project.json` 已在 `nx.json` 的 `workspaceBoundaries` 里，无需重复。
- 副本复验（`/home/xirizhi/work/tmp/2026-12-23/k2-fix-check`，`NX_DAEMON=false`，**不带
  `--skip-nx-cache`**）：
  - `libs/a`（type:shared）import `@dsh-harness/lib-b`（libs/b，type:shared）→ 首次跑
    `Cache: 0/1 hit`、exit 0；再跑 `Cache: 1/1 hit`、exit 0（写入缓存）。
  - 只把 `libs/b/project.json` 的 tag 改成 `type:plugin`，同命令（不 skip）→ **未命中缓存、
    重新执行**，报 `A project tagged with "type:shared" can only depend on libs tagged with
    "type:shared"`，exit 1（修复前这里会回放旧缓存返回 exit 0）。
  - 把 tag 改回 `type:shared` → 命中之前缓存的绿态，exit 0。

### 2. 模块按包名 import 旧插件不触发 depConstraints

- `tools/eslint.boundaries.config.mjs` 给 `modules/**/*.{js,mjs,cjs,jsx,ts,tsx}` 增加
  `no-restricted-imports`：
  - `paths`：9 个旧插件包名（8 个旧插件 + `@xirizhi/dsh-mobile-plugin`）精确禁；
  - `patterns`：上述包名的 `/**` 子路径，以及 `**/packages/dsh-*`、`**/packages/dsh-*/**`
    （相对/绝对路径指向旧插件包也禁）；
  - 共享件（`@dsh-harness/*`、`@dsh-mobile/devtools`、libs/*）不在禁列。
- 副本复验（命令同上，不 skip；新文件使缓存失效）：
  - `modules/x/index.js` 写 `import 'dsh-horon'` → 报
    `'dsh-horon' import is restricted from being used. modules 不能依赖旧插件包...`
    （`no-restricted-imports`），exit 1。
  - 写 `import '@xirizhi/dsh-mobile-plugin'` → 同类报错，exit 1。
  - 写 `import '../../packages/dsh-horon/index.js'` → 同时报 Nx 相对路径错 + `no-restricted-imports`
    模式错，exit 1。
  - 改写 `import '@dsh-harness/lib-b'`（`libs/b` 的共享库）→ exit 0（0 errors）。
- 副本夹具清理后回到 baseline：exit 0（0 errors / 11 warnings）。Nx 会为临时夹具在
  `node_modules` 建软链，测试完已删悬空链（`node_modules/@dsh-harness/{lib-a,lib-b,mod-x}`），
  `node_modules/@dsh-harness` 空目录也删掉。

### 3. 第二轮最终数字（工作树）

- `pnpm -s nx run workspace-tools:boundaries`：exit 0（0 errors / 11 warnings）。
- 八包 `nx run-many -t verify`：exit 0，**902 通过 / 0 失败 / 0 跳过**。
- mobile-runtime / mobile 测试 / selftest 未受本轮改动影响（verify 依赖链里都会跑）。
