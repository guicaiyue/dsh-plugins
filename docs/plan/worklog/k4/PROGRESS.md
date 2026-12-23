# K4 进度（wp/k4）

任务书：`docs/plan/briefs/K4.md`（规矩见 `docs/plan/briefs/M1-RULES.md`）。
工作树：`/home/xirizhi/work/worktrees/dsh-plugins/k4`，分支 `wp/k4`，基线 `afa8c1e`
（已含 K1 工具链、K2 目录边界、K3 `libs/dsh-api`、K7 agent 入口）。
工作记录：本文件与同目录 `BLOCKED.md`、`RESULT.md`。

## 步骤

- [x] 1. 装 `node_modules`：`pnpm install --frozen-lockfile`（exit 0）
- [x] 2. 读 `M1-RULES.md` / `K4.md` / `libs/dsh-api/README.md` + `src/*.ts` / `libs/README.md` /
      `tools/eslint.boundaries.config.mjs` / 两份根 eslint 配置 / `tools/agent/lib/verify.mjs` /
      `tools/depcruise.config.mjs` / `tools/check-dsh-compat.mjs` / 现有路由注册
      （`packages/dsh-plugin-updater/lib/http.js`、`packages/dsh-leftpanel/index.js`、
      `packages/dsh-context-domains/lib/http.js` + 它的 `http-auth.test.js`）/ M0 V1、V6 的 spike 证据
- [x] 3. 建 `libs/kernel/`：`package.json`（`@dsh-harness/kernel`，private，`type: module`，
      各入口 exports 指向 `src/*.ts`）+ `project.json`（Nx 项目 `kernel`，tag `type:shared` +
      `stack:typescript`，`typecheck`/`test`/`verify`）+ `tsconfig.json`（extends 根
      `tsconfig.harness.json`，只加 `rootDir`、`types: ["node"]`、`allowImportingTsExtensions`）+ `README.md`
- [x] 4. 写 `src/`：`registry.ts`、`data-dir.ts`、`atomic-json.ts`、`http-auth.ts` + `http-types.ts`、
      `locale.ts`、`package-files.ts`，以及 `index.ts` / `host.ts` / `browser.ts` 三个入口
- [x] 5. 写测试：`test/*.test.ts` 六个文件 + `http-types.test.ts`，共 **51** 条 `node:test`
      （Node 26 原生跑 `.ts`，测试也进 tsconfig 受类型检查）；`test/fixtures/sample-pkg/` 夹具
- [x] 6. 跑：`kernel:verify`、`kernel:typecheck`、`kernel:test`、`eslint libs`、
      `workspace-tools:boundaries`、`workspace-tools:dsh-compat`、`workspace-tools:deps`、
      `dsh-api:typecheck`、`dsh-api:inventory:check`、八包 verify、`agent:verify`
- [x] 7. 反向验证：鉴权闸 / 原子写 / 数据目录 / 注册表 / 文案 / 包内文件 / 模块匿名路由 /
      模块边界 八组红→绿（临时改坏→测试红→还原→绿）
- [x] 8. 写 `PROGRESS.md` / `BLOCKED.md` / `RESULT.md`，提交到 `wp/k4`

## 开工基线（2026-12-23，`afa8c1e`）

- 八包 verify（`docs/plan/LEDGER.md` 12:30 记录）：退出码 0，**902 通过 / 0 失败 / 0 跳过**：
  archify 217、horon 360、vaultwarden 110、context-domains 83、leftpanel 69、updater 34、
  cockpit 15、design-system 14。
- `agent:verify`：7/7 道门禁，902 测试。
- `workspace-tools:boundaries`：exit 0，`0 errors, 11 warnings`；`dsh-compat` exit 0；
  `dsh-api:typecheck` exit 0；`dsh-api:inventory:check` exit 0（102 条）。
- 工作树初始无 `node_modules`；`git status --porcelain` 为 0。

## 设计决定（写进 README）

1. **内核不写 `ctx.get('loader')`**：loader 由宿主模块传进 `getActiveModules(loader, registry)` /
   `createModulesRoute({ getLoader })`。理由：`libs/dsh-api/api-inventory.json` 由脚本扫 `libs/**`
   生成，而它不在 K4 地界；内核源码里出现 DSH 服务名字面量会让 `dsh-api:inventory:check` 变红。
   宿主（M2 模块）写 `ctx.get('loader')`，清单自然会记上。
2. **不声明 `@dsh-harness/dsh-api` 依赖**：加 `workspace:*` 需要改 `pnpm-lock.yaml`（K4 禁止），
   实测 `pnpm install --frozen-lockfile` 报 `Cannot install with "frozen-lockfile" because
   pnpm-lock.yaml has no importers["libs/kernel"] entry`。内核公开类型是结构化的，宿主可直接传
   DSH 对象。零依赖时新包不需要锁文件 importer，`frozen-lockfile` 实测仍 exit 0。
3. **鉴权闸默认 fail-closed**：匿名白名单必须显式（精确路径或 `/*` 前缀）；DSH 0.3 认准入 peer，
   DSH 0.2 认 `connection.requestRejection(req)`，没这两样时只认显式 `verify`（Bearer）；都没有 → 401。
   模块列表路由 `auth: 'anonymous'` 写死（V1：浏览器读列表必须显式匿名），是内核唯一匿名路由。
4. **模块活跃判定**：至少一行 ACTIVE；`rows[0]` 约定为根行，视图另给 `rootRow/rootActive`
   （V1：根行是浏览器侧总开关；子行单独关不影响模块存在）。
5. **原子写**：`open(temp, 'wx', 0o600)` → write → `fsync` → `rename`；失败清临时文件、旧文件不动；
   `beforeRename` 作为故障注入钩子只用于测试。
6. **浏览器入口**：`browser.ts` 只再导出不引 node 内置模块的 `registry` + `locale`；宿主入口
   `host.ts` 才含 fs/os/path/crypto。

## 记录

- 12-23 14:00 读任务书与现有代码；确认 `pnpm install --frozen-lockfile` 在 worktree 跑通。
- 14:20 实测「新包无依赖」不破坏 `--frozen-lockfile`；加 `@dsh-harness/dsh-api: workspace:*` 则必红
  （见设计决定 2）。
- 14:30 写完六个共享件与 51 条测试；首次 `eslint libs` 报 46 条 `no-floating-promises`（`test(...)`
  返回 Promise 未 `void`）→ 所有顶层 `test(` 改成 `void test(`；`boundaries` 当时因同一份 eslint 报错
  变红，改完即绿。
- 14:57 `kernel:verify` exit 0（46 条）→ 补 `http-types.test.ts` 与 fetch 405 用例后 **51 条**。
- 15:00 八包 verify exit 0（902/0/0）；`agent:verify` 7/7；`dsh-api:inventory:check` 仍 0（102 条）；
  `deps` 0 违规；`dsh-compat` 0 未守卫调用；`eslint libs` 0。
- 15:05 反向验证八组（见 `RESULT.md` 的反向验证节，日志 `/tmp/k4-reverse.log`、
  `/tmp/k4-reverse2.log`）；每组还原后 `node --test` 绿。
- 15:10 提交代码 `4776e18`。

## 检查返修（第二轮，2026-12-23 16:12 起）

独立检查（`docs/plan/checks/k4/CHECK.md`）结论：六条验收全成立、无功能性缺陷；
报 3 处事实不准 + 1 处安全相关的测试覆盖缺口 + 2 条行为记录 + 1 条注释建议。

- [x] 1. 合并集成分支：`git merge refactor/harness --no-edit` → 合并提交 `ceb5db7`
      （含 K5 埋点/自检/诊断；`pnpm install --frozen-lockfile` exit 0）；
      合并后 `kernel:verify` 基线 **94** 条（0 失败 0 跳过）。
- [x] 2. 补大小写断言（安全缺口）：`http-auth.test.ts` 新增
      「匿名白名单大小写敏感」——`/api/PUBLIC/x` 401、`/api/public/x` 200、`/api/publicity` 401，
      精确白名单 `/api/HARNESS/modules` 也 401；**反正向验证**：把 `matchesAnonymous` 的
      pathname 改成 `.toLowerCase()` → 该测试红（`actual 200 expected 401`）；还原 → 绿。
- [x] 3. peer 约定写清：`http-auth.ts` 文件头 + `GateAdmission` + `authorize`/`wrapNode`
      注释说明「第三参 `!== undefined` 即已准入，`null`/`false`/`0`/`''` 也算」是约定不是校验
      （DSH 0.3 `required` 在 undefined 时自己 503、`anonymous` 给不带 peer 的 allow，
      HTTP 侧不可伪造）；README 同步；新增测试钉住 `undefined` → 401、
      `null`/`false`/`0`/`''` → 200。
- [x] 4. 三处文档/事实漂移：
      README 测试条数不再写死（以 `kernel:verify` 输出为准，K5 后是 97）；
      RESULT「15 条 common.*」→ common 16 + page 10 = 26；
      `KERNEL_MESSAGES` 的 archify 英文标签 `Archify Projects` → `Archify`（对齐包内
      `packages/dsh-archify-projects/src/client/locale.ts` 的 `panel.title`），测试同步。
- [x] 5. 行为记录写进 README / RESULT / BLOCKED：
      `loader.entries()` 抛错被吞成 `loaderAvailable:false` + HTTP 200（「不吞」只对
      `getLoader` / `readJsonFile` 成立）；根行关掉时模块仍在 `modules`、只给
      `rootActive:false`（M2 消费方必须看 `rootActive`）。
- [x] 6. `requestRejection` 只保留给 DSH 0.2 的说明写进注释/README；新增测试钉住
      「requestRejection 优先于 verify（恒放行会短路 verify）」，行为未改。
- [x] 7. 跑门禁：`kernel:verify` exit 0（**97/0/0**）、`eslint libs` 0、`boundaries` 0、
      `dsh-compat` 0、`agent:verify` 7/7（10 个包 1014 测试，kernel 97 = 基线 94 + 3）。
- [x] 8. 提交代码 `0c67392`，更新本目录三份工作记录并提交。
