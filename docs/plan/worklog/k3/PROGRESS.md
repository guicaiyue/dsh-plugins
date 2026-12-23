# K3 进度（wp/k3）

任务书：`docs/plan/briefs/K3.md`（规矩见 `docs/plan/briefs/M1-RULES.md`）。
工作树：`/home/xirizhi/work/worktrees/dsh-plugins/k3`，分支 `wp/k3`，基线 `4482d4e`（已含 K1、K2）。
工作记录：本文件与同目录 `BLOCKED.md`、`RESULT.md`。

## 步骤

- [x] 1. 装 `node_modules`：`pnpm install --frozen-lockfile`（1.6s，exit 0）
- [x] 2. `npm view <包>@0.3.0-rc.1 version` 逐个核版本；`dsh-invariants@0.3.0-rc.1` 不存在 → 报 lead，
      确认不装、不改钉 `0.2.0-rc.2`（见 `BLOCKED.md` §1）
- [x] 3. 建 `libs/dsh-api/`：`package.json` + `project.json`（Nx 项目 `dsh-api`、tag `type:shared`）+ `tsconfig.json`
      （extends 根 `tsconfig.harness.json`）+ `README.md`
- [x] 4. 写 `src/`：`index.ts`（公共）/ `host.ts`（宿主）/ `browser.ts`（浏览器）/ `inventory.ts`（清单形状）；
      全部 `export type`，没有运行时代码
- [x] 5. `package.json` 的 `devDependencies` 首轮钉 17 个 `@deepseek-ai/*`（含 `schemastery`）；
      返修轮补 `dsh-attachment`，共 **18 个**；`pnpm install` 更新 `pnpm-lock.yaml`
- [x] 6. 写 `scripts/inventory.mjs`：用 TypeScript 编译器 API 扫 `packages/`、`modules/`、`libs/`；
      `--write` / `--check` / `--json` / `--roots`
- [x] 7. 生成 `api-inventory.json` 与 `dsh-api.md`（首轮 102 处使用；返修后 **118 处使用 / 50 个名字**）；
      `--check` 通过
- [x] 8. 反向验证（临时副本 `/home/xirizhi/work/tmp/2026-12-23/k3-reverse`）：typecheck 红→绿（两种红）、
      清单 `--check` 红→绿、`--roots` 跳过不存在的根、模拟 K4 的消费者探针
- [x] 9. 跑验收：`dsh-api:typecheck` / `dsh-api:verify` / boundaries / 八包 verify / `eslint libs` / selftest
- [x] 10. 写 `RESULT.md` / `BLOCKED.md` / `PROGRESS.md`，提交到 `wp/k3`

## 基线（2026-12-23 开工，`4482d4e`）

- 八包 verify（改动前，见 `docs/plan/worklog/k2/RESULT.md`）：退出码 0，**902 通过 / 0 失败 / 0 跳过**：
  archify 217、horon 360、vaultwarden 110、context-domains 83、leftpanel 69、updater 34、
  cockpit 15、design-system 14。
- `workspace-tools:boundaries`：退出码 0，`0 errors, 11 warnings`。
- `workspace-tools:selftest`：5/5 组。
- 工作树初始无 `node_modules`；`git status --porcelain` 为 0。

## 记录

### 1. 版本核对（2026-12-23 12:53）

- `npm view` 逐个核：`dsh-credentials` / `dsh-home-paths` / `dsh-tools` / `dsh-launch-environment` /
  `dsh-tools` / 各 `dsh-client-*` / `dsh-api-remotes` 的 `0.3.0-rc.1` 都存在；`@deepseek-ai/cordis` 用
  `4.2.0`（DSH 0.3.0-rc.1 的 `~4.2.0`）；`@deepseek-ai/schemastery` 用 `3.20.0`（DSH 0.3.0-rc.1 的
  `~3.20.0`，本机 DSH 树里装的就是 3.20.0）。
- **`@deepseek-ai/dsh-invariants@0.3.0-rc.1` 不存在**：`npm view @deepseek-ai/dsh-invariants versions`
  最高 `0.2.0-rc.2`（dist-tags `latest=0.0.1-rc.1`、`next=0.2.0-rc.2`）；体测的 DSH 0.3.0-rc.1 依赖闭包里
  也没有它（`/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai` 下无此包，`@deepseek-ai/dsh@0.3.0-rc.1`
  的 `dependencies` 里也没有）。仓库里唯一引用是 `packages/dsh-mobile-plugin/package.json` 的
  `devDependencies` `0.1.1-rc.2`（旧线，且 mobile-plugin 不在八个包内）。
  **报 lead，lead 确认：不装、不改钉 `0.2.0-rc.2`**，写进 `BLOCKED.md` §1。
- 实际钉的 18 个（17 个 `@deepseek-ai/dsh-*`/`cordis`/`schemastery` + 返修轮补的 `dsh-attachment`，
  全部以 `@deepseek-ai/` 开头）见
  `libs/dsh-api/package.json` 与 `libs/dsh-api/dsh-api.md` 最后一节。选包依据：八个包源码里
  `import` / `require` 的 DSH 包（`cordis`、`schemastery`、`dsh-credentials`、`dsh-home-paths`、
  `dsh-launch-environment`）、`dsh.client.inject` / tsdown externals 里的浏览器包、任务书点名的
  `dsh-tools`；`dsh-attachment` 是 `dsh-llm` 的 `.d.ts` 间接 import 的类型依赖（返修轮补）。
  `dsh-llm` / `dsh-app-boot` / `dsh-cmdline` 只被 mobile-plugin 用（不在八个包内），没钉。

### 2. 包与入口

- 包名 `@dsh-harness/dsh-api`（`private`，Nx 项目名 `dsh-api`，tag `type:shared`，另加 `stack:typescript`）。
- `exports`：`.`（公共：`Context`/`Service` + 清单类型）、`./host`、`./browser`、`./inventory`、
  `./api-inventory.json`、`./dsh-api.md`、`./package.json`。`types` 都指向 `src/*.ts`（消费者用
  `moduleResolution: Bundler` 直接取源类型，不用构建；K4 可用）。
- `@deepseek-ai/*` 全部只在 `devDependencies`，没有 `dependencies` / `peerDependencies`；`private: true`。
- `tsconfig.json`：extends `../../tsconfig.harness.json`，`rootDir: src`、`types: []`、`include: src/**/*.ts`；
  `noUncheckedIndexedAccess` / `exactOptionalPropertyTypes` / `verbatimModuleSyntax` / `isolatedModules` 全部继承，未放宽。
- Nx targets：`typecheck`（`tsc -p libs/dsh-api/tsconfig.json`）、`inventory:check`、`inventory:write`、
  `verify`（inventory:check + typecheck）；`inventory:*` 的 inputs 含 `packages/modules/libs` 源码 glob，
  改源码会让缓存失效。

### 3. 接口清单脚本（`libs/dsh-api/scripts/inventory.mjs`）

- 用 `typescript` 编译器 API 解析（`ts.createSourceFile` + AST 遍历），不用正则：
  注释/字符串里的 `ctx.get('…')`、`slots.register(...)` 不会误报，跨行调用与跨行注册对象也能读。
- 五种 kind：`service`（`ctx.get('…')`，含 `ctx.get?.('…')` / `ctx?.get?.('…')`）、
  `inject`（`ctx.inject([...])`、`inject: [...]`、`export const inject = [...]`）、`event`（`ctx.on('…')`）、
  `slot`（`ctx.slots.inject|register|subscribe|entriesOfSlot('…')`）、`page`（注册进 `cockpit.page` 的 `key`）。
- 实参是简单常量时按同文件 `const` 解析（`SLOT`、`PAGE_SLOT`、`PANEL_ID` 等 7 条），JSON 里多记可选
  `via`（常量名），`dsh-api.md` 用「（via `常量名`）」标出（见 `BLOCKED.md` §5）。
- 扫描根默认 `packages,modules,libs`（`--roots` 可改，不存在的根记进 `skippedRoots` 不报错）。
- 路径排除都写进清单的 `excluded` 与 `dsh-api.md` 的「范围」：`packages/dsh-mobile-plugin`（lead 指定，
  M4 搬走）、`packages/dsh-archify-projects/lib`（tsdown 产物）、`packages/dsh-design-system/client`
  （`scripts/build.mjs` 从 `src/client.js` 生成的单文件产物），以及 `test/tests/scripts/skills/locale/design/docs`、
  `node_modules/dist/coverage/.nx/.git`、`*.test.*`、`*.spec.*`、`*.d.ts`。
  - 发现并排除 design-system 的生成物：`client/client.js` 与 `src/client.js` 内容不同但都注册同样的
    `cockpit.page`/`settings.general.item`，不排除会双计（实测 design-system 页 2 条、slot 多 4 条）。
- 输出固定排序（kind → name → file → line）并去重同位置同接口；JSON 顶层 `total`、`counts` 与 md 概览一致。
- `--check` 不一致时打印第一个差异行的期望/实际，退出 1；`--write` 重新生成。

### 4. 临时副本反向验证

副本：`/home/xirizhi/work/tmp/2026-12-23/k3-reverse`（tar 复制工作树，`node_modules` 与
`libs/dsh-api/node_modules` 软链回工作树）。结果见 `RESULT.md` 验收 2 与 5 的贴图。

### 5. 验收命令（最终状态）

见 `RESULT.md`；八包 verify 仍为 **902 / 0 / 0**，boundaries 退出 0，selftest 5/5，`eslint libs` 退出 0。

## 返修轮（2026-12-23 15:06 起，独立检查退回后）

依据：`docs/plan/checks/k3/CHECK.md`（总判断「要加限定条件」）与 lead 的 5 条返修要求。
返修提交 `87c9c8d`（代码 + 锁文件），工作记录随下一笔提交。

- [x] 0. 把集成分支 `refactor/harness` 合进 `wp/k3`（`ec1842f`），拿到 K7 的 `pnpm agent:verify`
      与 K9/K13/K2 的当前接线；`pnpm install` 同步（并补上 refactor/harness 缺的
      `packages/dsh-harness` lockfile importer，见 `BLOCKED.md` §9）
- [x] 1. 扫描器补两类漏项：服务 helper（函数体里用参数查 `ctx.get(param)` 的函数，如 `serviceOf`）
      + 注入子 ctx 的 `.on`/`.once`（`ctx.inject([...], (scope) => …)` 回调参数、`ctx`/`scope`/
      `scoped`/`context`/`*Ctx` 接收者）
- [x] 2. 清单口径：`api-inventory.json` 升 `schemaVersion: 2`，`uses`（使用处）与 `names`
      （去重名字）分开计数；`dsh-api.md`/README 写清「118 处使用 / 50 个名字」，
      并解释一次 `cockpit.page` 页面注册 = 3 条使用
- [x] 3. `--check` 只支持默认 roots：自定义 `--roots` 时明确报错退出 1（`--json` / `--write` 不受限）
- [x] 4. 补 `@deepseek-ai/dsh-attachment@0.3.0-rc.1`（`npm view` 已确认存在）：
      `tsc --traceResolution` 从根 hoist 的 `0.1.1-rc.2` 改为
      `libs/dsh-api/node_modules/@deepseek-ai/dsh-attachment@0.3.0-rc.1`
- [x] 5. devDependencies 口径统一：**18 个，全部以 `@deepseek-ai/` 开头**（首轮 17 + `dsh-attachment`）
- [x] 6. 反向验证（新副本 `/home/xirizhi/work/tmp/2026-12-23/k3-reverse2`）：
      `serviceOf(ctx,'ghostSvc')` + `scope.on('ghost/event')` → `--check` 红（修复前是假绿）；
      注入回调别名 + 泛型 helper → 红；非 ctx 接收者 / 注释 / 字符串 / 动态参数 → 绿；
      typecheck（`ctx.sessionArchiver`）红→绿
- [x] 7. 跑验收：`dsh-api:verify`、八包 verify 902、boundaries、`eslint libs`、`pnpm agent:verify`（7/7 门禁）
- [x] 8. 更新 `RESULT.md` / `BLOCKED.md` 并提交
