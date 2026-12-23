# K6 · PROGRESS

工作树 `~/work/worktrees/dsh-plugins/k6`，分支 `wp/k6`（基于 `refactor/harness` `afa8c1e`）。
任务书：`docs/plan/briefs/K6.md` + `M1-RULES.md`。要起 DSH 时端口 13189，
隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-k6/home`。

## 步骤（按时间）

1. **读规矩与前置结论**：`M1-RULES.md`、`K6.md`、`../LEDGER.md`（M0 V1/V3 定稿结论）、
   其他 K* 任务书（K1/K2/K3/K4/K5/K8/K13）、K2/K3 工作记录、V3 spike（`tsdown.config.ts`、
   `RESULT.md`、`CHECK.md` 里守卫缺陷的修法与建议）。
2. **装依赖**：`pnpm install --frozen-lockfile --offline` 成功（1.3s）。根 `node_modules` 是
   hoisted 布局，`tsdown`/`typescript`/`react`/`@types/react`/`playwright`/`rolldown` 都从根解析。
3. **定了结构**：
   - 单一真源 `modules/<id>/module.json`（schema 在 `tools/harness-manifest/module.schema.json`）。
     字段 `id` / `name` / `hostRows[{subpath,id,entry,config}]` / `pages[{key,label,order,component,export}]`
     / `client{slot,inject}`。生成器在 `lib.mjs` 里做完整校验（未知字段、唯一性、文件存在、
     相对路径不得越界、组件文件名全仓唯一——块名按组件文件名生成 `client.<名字>.js`）。
   - 生成器写三份产物：`packages/dsh-harness/cordis.patch.yml`、`package.json` 的 `exports`+`files`、
     `packages/dsh-harness/src/generated/modules.ts`（宿主与浏览器共用的元数据）。
     `--check` 逐字节比对，指出哪个文件不同。**任何清单字段变化都会落进 generated modules.ts**，
     所以 `--check` 对清单是全覆盖的。
   - 行名统一 `dsh-harness/<subpath>`；根行 `dsh-harness` 带唯一 `dsh.client`；模块行只带宿主入口。
   - 宿主构建：`tsdown.host.config.mjs`（entry 由清单算出：`src/index.ts`→`lib/index.js`，
     每行 `modules/<id>/<subpath>.js`）。浏览器构建：`tsdown.client.config.mjs`，
     `renderChunk` + `RolldownMagicString` 套 `__ModuleLoader__.load` 壳、块名 `client.[name].js`、
     `require.async` 改写、React 等 11 个 baseline externals。守卫按 V3 检查的修法：
     只在「某个动态块一次都没被改写」时报错（`rewrittenFiles` 集合），不和去重块数比次数。
   - 页面 loader 用 tsdown 内存虚拟模块 `virtual:harness-client-pages`（`resolveId`/`load`），
     代码里不出现对 `modules/*` 的静态 import，守住 `type:app` 只依赖 `type:shared` 的边界；
     源码要 import 虚拟 id 的类型声明放 `src/client/virtual-harness-pages.d.ts`。
   - 浏览器端按 `GET /api/harness/registry`（根行注册的匿名路由，`Cache-Control: no-store`）
     返回的 `activeModules` 只登记仍活跃的模块页面；页面组件用 React `useState` 验证用的是宿主 React。
   - 根行 `src/index.ts` 提供最小 kernel：`ctx.provide('harness', kernel)`，kernel 读
     `ctx.get('loader').entries()` 算行状态（`disabled` / `fiber.state` 映射，`ACTIVE=2`），
     模块活跃 = 该模块所有宿主行都 ACTIVE。
   - 构建/类型检查/隔离验证脚本放 `tools/harness-manifest/`（`tools` 不在 boundaries 的扫描范围内，
     避免 `packages/dsh-harness` 反向 import `tools` 触发项目边界；tsdown 配置只读 fs，不 import 模块）。
4. **写模块空壳**：`modules/shell`、`modules/memory` 各一行宿主（匿名信息路由
   `/api/harness/<id>/info`）+ 一个页面（`cockpit.page` key `harness-shell`/`harness-memory`）。
   Nx `project.json` 标 `type:module`（Nx 项目 `mod-shell`/`mod-memory`）。
5. **写生成器并生成**：`node tools/harness-manifest/generate.mjs` → 三份生成物；
   检查 `cordis.patch.yml` 三行、`package.json` exports（`.`/`./client`/`./memory`/`./shell`/`./package.json`）
   与 files（`lib`/`dist`/`cordis.patch.yml`/`README.md`）、generated modules.ts。
6. **构建**：`npm run build` 两次 tsdown：宿主 3 个入口（index + 2 行）、浏览器入口 + 2 个页面块
   （`client.ShellPage.js`/`client.MemoryPage.js`，没有 rolldown-runtime 块——页面用的是命名导入）。
7. **typecheck**：补 `lib: ["ES2022","DOM","DOM.Iterable"]` 给 harness 与两个模块的 tsconfig；
   kernel 的 `getActiveModules` 改返回 `readonly string[]`。三项 tsc 通过。
8. **写测试**（15 个，`node --test`）：
   - `tools/harness-manifest/test/manifest.test.mjs`（6）：合法清单归一化、校验报错（id 不一致、
     重复 key、缺文件、重名组件、未知字段、越界路径、重复 subpath/行 id）、patch/exports/files、
     `--check` 缺失→生成→改 label→加模块→再生成全绿、手改 exports 也会被抓。
   - `tools/harness-manifest/test/bundle.test.mjs`（3）：唯一入口 client.js（唯一不带 chunk 的
     产物）、每页一个块 + 入口用 `require.async`、入口不含页面专有内容、无 React 实现串且各文件
     `require("react")`。
   - `packages/dsh-harness/test/kernel.test.mjs`（6）：根行导出/provide/路由字段；全开行状态；
     关 shell 行；关根行（activeModules 照常、selfCheck 报根行不在活跃行）；行缺失/无 loader/非 ACTIVE；
     两个模块宿主行各注册匿名信息路由。
9. **Nx 接入**：`packages/dsh-harness/project.json` 的 `manifest:check`/`manifest:write`/`build`/
   `typecheck`/`test`/`verify`（verify dependsOn build/typecheck/test + workspace-tools 五门禁）。
   `pnpm -s nx run dsh-harness:verify` 退出 0（15 tests）。
10. **清单红→绿**：改 `modules/shell/module.json` 的 `hostRows[0].subpath` 为 `shell-ui`
    不重生成 → `manifest:check` exit=1，指出 `cordis.patch.yml` / `package.json` /
    `src/generated/modules.ts` 三个文件；`manifest:write` 后 check exit=0；还原清单再生成，check exit=0。
11. **隔离 DSH 验证脚本** `tools/harness-manifest/check-isolated.mjs`：
    无条件 `process.env.DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-k6/home`，子进程核对；
    每次起 DSH 前复核；`plugin add` harness + cockpit；`--dump-config` 三行；起 13189；
    查注册表/两条信息路由；Playwright（`channel: 'chrome'`，根已装 playwright）关掉首启弹窗后
    点驾驶舱，检查引导图唯一 dsh-harness、Shell/Memory 标签与页面、useState 计数 0→1、
    页面块按需请求、console 0 error；写用户层补丁关 `harness-shell` → 不重启 Loader 重合成、
    注册表只剩 memory、Shell 标签与块消失、Memory 与根行照常；进程组 kill + 端口已释放。
    实跑 **33 PASS / 0 FAIL**；结束 `ss -ltnp | grep 13189` 为空。
12. **门禁**：boundaries exit 0（0 errors）；dsh-compat exit 0（14 packages / 558 files /
    0 unguarded）；八包 verify exit 0（15/69/14/34/83/110/360/217 = 902/0/0）；
    `pnpm agent:verify` exit 0（7/7 门禁，8 包 902）。
13. **发现跨包问题**（未动手，写 BLOCKED）：
    - 新增包若写 `devDependencies` 会让 `pnpm install --frozen-lockfile` 报
      `ERR_PNPM_PACKAGE_MANAGER_NO_IMPORTER`（当前的新包全部不写依赖，靠根 hoisted 解析）。
    - `dsh-api` 接口清单因 K6 新源码而过期；且清单脚本当前会扫 `packages/dsh-harness/lib`
      （gitignored 构建产物），导致清单随是否 build 漂移。`dsh-api:verify` 现在红，需在
      `libs/dsh-api`（K6 地界外）加一条排除并重生成。
14. **提交**：`fc2d689 feat(K6): 装配包 dsh-harness 与模块清单生成器`；本工作记录后一提交 `docs(K6)`。

## 未做 / 已知限制（M1 范围内）

- kernel 只做「读行状态 + 快照」（M2/K4 的 `libs/kernel` 会补数据目录、原子写、鉴权、文案等）。
- 页面只登记到 `cockpit.page`；未装 dsh-cockpit 时登记休眠。
- `dsh.client.inject` 照抄 cockpit/archify 的三个客户端模块（locale/layout/sidebar）。
- 浏览器端每次页面加载只取一次注册表（no-store）；运行中关行页面要刷新才消失（页面缓存不会
  自动更新是 M0 V1 的已知结论）。
- 两个模块的 `package.json` 未建（只有 `project.json`）；pnpm 工作区对无 `package.json` 的
  `modules/*` 直接忽略，`pnpm install --frozen-lockfile` 仍通过。
