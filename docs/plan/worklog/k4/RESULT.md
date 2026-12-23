# K4 · RESULT

## 一句话

建了 `libs/kernel`（`@dsh-harness/kernel`，private，Nx 项目 `kernel`，tag `type:shared`，
**零依赖**、不改锁文件）：
六个共享件全部落地并带 **51 条** `node:test`（`.ts`，Node 26 原生类型剥离）——
模块注册表 + 匿名列表路由 / 数据目录 / 原子 JSON 写（0600）/ HTTP 鉴权闸（fail-closed）/
中英文案表 / 包内文件定位（`import.meta.url`，不依赖 cwd）。
`pnpm -s nx run kernel:verify` 退出码 0（51/0/0）；`eslint libs` 0；
`boundaries`、`dsh-compat`、`deps`、`dsh-api:typecheck`、`dsh-api:inventory:check` 全 0；
八包 verify 仍 **902 / 0 / 0**；`agent:verify` 7/7。代码提交 `4776e18`。

## 文件清单

```
libs/kernel/
  package.json / project.json / tsconfig.json / README.md
  src/
    registry.ts       模块注册表 + getActiveModules + 匿名列表路由 createModulesRoute
    data-dir.ts       resolveDshHome / resolvePackageDataDir / resolveModuleDataDir
    atomic-json.ts    readJsonFile / writeJsonFile / writeTextAtomic / JsonFileError
    http-auth.ts      createHttpGate / wrapNode / wrapFetch / createGuardedRoutes / createBearerVerifier
    http-types.ts     Node/Fetch handler 类型、writeNodeText / writeNodeJson / jsonResponse / messageOf
    locale.ts         KERNEL_MESSAGES / normalizeLocale / createTranslator / mergeCatalogs
    package-files.ts  packageRootOf / resolvePackageFile
    index.ts / host.ts / browser.ts   三个入口（browser 不含 node 内置模块）
  test/
    registry.test.ts / data-dir.test.ts / atomic-json.test.ts / http-auth.test.ts
    http-types.test.ts / locale.test.ts / package-files.test.ts
    fixtures/sample-pkg/{package.json,skills/demo.md}
```

## 验收逐项

### 1. `pnpm -s nx run kernel:verify` 退出码 0；测试数 > 0、0 失败 0 跳过

```
$ cd /home/xirizhi/work/worktrees/dsh-plugins/k4
$ pnpm -s nx run kernel:verify --skip-nx-cache

> nx run kernel:verify

> tsc -p libs/kernel/tsconfig.json && node --test libs/kernel/test/*.test.ts

ℹ tests 51
ℹ pass 51
ℹ fail 0
ℹ skipped 0
ℹ todo 0
ℹ cancelled 0

 NX   Successfully ran target verify for project kernel and 5 tasks it depends on
exit=0
```

- 51 条分布：registry 10、http-auth 10、atomic-json 9、locale 6、package-files 6、
  http-types 5、data-dir 5（合计 51；`node --test libs/kernel/test/*.test.ts` 单跑也是 51/0/0）。
- `project.json`：`typecheck`（`tsc -p libs/kernel/tsconfig.json`）、`test`（`node --test test/*.test.ts`，
  cwd=projectRoot）、`verify`（两者串起，cwd=workspaceRoot）；tag `type:shared` + `stack:typescript`。
- `tsconfig.json` extends 根 `tsconfig.harness.json`（`strict` + `noUncheckedIndexedAccess` +
  `exactOptionalPropertyTypes` + `verbatimModuleSyntax` + `isolatedModules` + `noEmit`），
  只加 `rootDir: "."`、`types: ["node"]`、`allowImportingTsExtensions: true`，没有放宽任何一项。
  测试文件也进 tsconfig，受同一套严格设置检查。
- 没动根 `package.json` / `pnpm-lock.yaml` / `nx.json` / `tsconfig.base.json` / `eslint.config.mjs`；
  `pnpm install --frozen-lockfile --offline` 仍 exit 0，锁文件无改动。

### 2. 鉴权闸真拦：无凭据 401、正确凭据 200、匿名白名单无凭据也过

```
$ node --test --test-name-pattern "鉴权闸真拦|匿名白名单|显式凭据|匿名前缀|createGuardedRoutes" \
    libs/kernel/test/http-auth.test.ts
✔ 鉴权闸真拦：无凭据 401，带 DSH 0.3 准入 peer 得 200
✔ 匿名白名单：明确标了的路径无凭据也过；其它路径一律 401
✔ 匿名前缀：/api/public/* 覆盖整个子树，不误伤 /api/publicity
✔ 显式凭据（Bearer）：无 / 错头 401，正确凭据 200
✔ wrapFetch：无凭据 401，显式凭据 / peer / 匿名 200
✔ createGuardedRoutes：required 默认、匿名路由自动进白名单、前缀路由覆盖子树
ℹ tests 6  ℹ pass 6  ℹ fail 0  ℹ skipped 0
```

闸的放行条件（按顺序）：匿名白名单（精确路径或 `/*` 前缀）→ DSH 0.3 准入 peer →
DSH 0.2 `connection.requestRejection(req)` 返回 `undefined` → 显式 `verify` 返回 `true`；
其余一律 401（0.2 明确拒绝回它给的状态码；`requestRejection` 抛错 → 503；没有任何鉴权来源
→ 401，不 fail-open）。测试里「正确凭据」覆盖三种真实来源：`peer`（DSH 0.3）、
`Authorization: Bearer ...`（`createBearerVerifier`，常量时间比较）、0.2 `requestRejection` 放行。
拒绝响应 `unauthorized` / `forbidden` / `authentication unavailable` + `cache-control: no-store`，
被拒请求不会进 handler（测试断言 `called === 0`）。
匿名白名单测试还断言了「只有明确标了的才匿名」：`/api/harness/modules` 过，
`/api/harness/modules/extra` 和 `/api/harness/private` 仍 401；`/api/public/*` 不误伤 `/api/publicity`。

模块列表路由（验收 1 的匿名路由）：

```
✔ createModulesRoute：匿名路由，GET 返回 {ok,value}，非 GET 405
✔ createModulesRoute：fetch 入口与 node 入口返回同一份快照
✔ createModulesRoute：getLoader 抛错 → 500 明确错误，不吞
```

`createModulesRoute({ registry, getLoader })` 返回 `{ kind: 'exact', path: '/api/harness/modules',
auth: 'anonymous', handler, fetch }`，`GET` → `{ ok: true, value: ActiveModulesSnapshot }`，
非 GET（node 与 fetch 两个入口都）→ 405，`getLoader` 抛错 → 500 `modules-failed`。
`getActiveModules` 读 `entry.disabled` 与 `entry.fiber.state`（ACTIVE = 2）：禁用行、非 ACTIVE
fiber、缺行、无 loader、loader 抛错都进 `inactive`；`rows[0]` 为根行，另给 `rootActive`（V1 结论）。
**注意（检查返修更正）**：只有 `getLoader` 抛错是 500；`loader.entries()` 抛错在
`getActiveModules` 里被吞成 `loaderAvailable: false`，路由仍回 `200`
（`{ ok: true, value: { loaderAvailable: false, … } }`）；「不吞」只对 `getLoader` 与
`readJsonFile` 成立。另外，模块只要有一行 ACTIVE 就仍在 `modules` 里，根行关掉只给
`rootActive: false`——M2 消费方必须看 `rootActive`。

### 3. 原子写：并发 20 写不损坏、最终合法；写一半抛错旧文件仍在；权限 0600

```
$ node --test --test-name-pattern "并发 20|写一半抛错|权限 0600|round|覆盖旧文件" libs/kernel/test/atomic-json.test.ts
✔ writeJsonFile / readJsonFile：往返、2 空格缩进 + 换行、权限 0600
✔ writeJsonFile：覆盖旧文件，并把它从 0644 收紧到 0600
✔ 并发 20 个 writeJsonFile 写同一文件：不损坏、最终内容完整合法、无临时文件残留
✔ 写一半抛错（beforeRename 失败）：旧文件原样保留、临时文件被清掉
ℹ tests 4  ℹ pass 4  ℹ fail 0  ℹ skipped 0

$ node --test libs/kernel/test/atomic-json.test.ts
ℹ tests 9  ℹ pass 9  ℹ fail 0  ℹ skipped 0
```

- 并发：`Promise.all` 20 个 `writeJsonFile` 写同一文件（每个文档 50 条 items）；最终能解析、
  `writer` 在 0..19、`items.length === 50`、等于某一次完整 payload；目录里 0 个 `.tmp` 残留；
  再跑一轮同样成立。
- 写一半失败：`beforeRename` 抛错（模拟 temp 写好、rename 前失败）→ 旧文档 `{version:1}`
  原样可读、临时文件被清掉；`writeTextAtomic` 同样验证。
- 失败不碰旧文件：BigInt / `undefined` / 函数序列化失败时旧文件不动。
- 权限：新文件与覆盖 0644 旧文件后都是 `0o600`；读取损坏（非 JSON、空文件）、缺失、
  目录当文件分别得到 `JsonFileError` 的 `invalid-json` / `not-found` / `unreadable`，
  带 `file` 路径与原始 `cause`（`SyntaxError` 等），不吞。

### 4. 数据目录：DSH_HOME 设了就用、空字符串回落 ~/.dsh（只断言路径字符串）

```
$ node --test libs/kernel/test/data-dir.test.ts
✔ DSH_HOME 设了就用它（不碰真实目录）
✔ DSH_HOME 为空字符串 / 空白 / 未设置 → 回落 ~/.dsh
✔ 不硬编码 ~/.dsh：home 取 os.homedir()
✔ DSH_HOME 的 ~ 展开到 home
✔ packageDir 可覆盖；非法 packageDir / moduleId 拒绝（防越界）
ℹ tests 5  ℹ pass 5  ℹ fail 0  ℹ skipped 0
```

- `DSH_HOME=/tmp/k4-dsh-home` → `resolveDshHome = /tmp/k4-dsh-home`；
  `resolvePackageDataDir = /tmp/k4-dsh-home/dsh-harness`；
  `resolveModuleDataDir('cockpit') = /tmp/k4-dsh-home/dsh-harness/modules/cockpit`。
- `DSH_HOME=''` / `'   '` / 未设置 → `join(home, '.dsh')`（测试传 `home: '/home/tester'`，
  只比字符串）；不传 home 时断言 `join(os.homedir(), '.dsh')`，没有硬编码用户目录。
- `DSH_HOME=~/custom-home` 展开到 home；`../evil`、`a/b`、`..`、`/abs`、`a\\b` 等
  moduleId / packageDir 被拒绝。

### 5. `boundaries` / `dsh-compat` exit 0；八包 verify exit 0（≥ 902）

```
$ pnpm -s nx run workspace-tools:boundaries --skip-nx-cache
workspace protocol check ok: 13 packages
✖ 11 problems (0 errors, 11 warnings)     # 与基线相同的 11 条既有 warning，kernel 未新增
 NX   Successfully ran target boundaries for project workspace-tools
exit=0

$ pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache
DSH compatibility check ok: 13 packages accept 0.3.0-rc.1, 0.3.0-rc.3, 0.3.0-rc.4;
566 source files scanned by ast-grep, 0 unguarded removed-API calls
 NX   Successfully ran target dsh-compat for project workspace-tools
exit=0

$ pnpm -s nx run workspace-tools:deps --skip-nx-cache
 NX   Successfully ran target deps for project workspace-tools
exit=0

$ NODE_ENV=test pnpm -s nx run-many -t verify \
    -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects \
    --outputStyle=static
      Tests  217 passed (217)                # dsh-archify-projects
ℹ tests 15   ...   # dsh-cockpit
ℹ tests 69   ...   # dsh-leftpanel
ℹ tests 14   ...   # dsh-design-system
ℹ tests 34   ...   # dsh-plugin-updater
ℹ tests 83   ...   # dsh-context-domains
ℹ tests 360  ...   # dsh-horon（behaviour tests ok: tests 360, fail 0, skipped 0）
ℹ tests 110  ...   # dsh-credentials-vaultwarden
 NX   Successfully ran target verify for 8 projects and 12 tasks they depend on
exit=0
```

各包 `ℹ fail 0` / `ℹ skipped 0` / `ℹ todo 0`（7 组 node:test）+ archify vitest 217 passed；
合计 **902 通过 / 0 失败 / 0 跳过**（217+15+69+14+34+83+360+110），与基线一致。

```
$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；8 个包 902 个测试（fail=0, skipped=0）
  gate  agent:selftest — exit=0 · tests=16 fail=0 skipped=0
  gate  workspace-tools:boundaries — exit=0
  gate  workspace-tools:dsh-compat — exit=0
  gate  workspace-tools:selftest — exit=0
  gate  workspace-tools:mobile-runtime — exit=0
  gate  contract-guard:verify — exit=0
  gate  nx-verify — exit=0 · 8 个包 · 902 tests / 0 fail / 0 skip / 0 todo / 0 cancelled
```

`pnpm exec eslint libs`（类型感知规则）exit 0。

### 6. `dsh-api:typecheck` 仍 0（内核未用 dsh-api 类型，前提不成立但照跑）

```
$ pnpm -s nx run dsh-api:typecheck --skip-nx-cache
 NX   Successfully ran target typecheck for project dsh-api
exit=0

$ pnpm -s nx run dsh-api:inventory:check --skip-nx-cache
 NX   Successfully ran target inventory:check for project dsh-api
exit=0
```

为什么内核不依赖 `libs/dsh-api` 的类型入口、也不写 `ctx.get('loader')`：见 `BLOCKED.md` §1、§2
（加 workspace devDependency 要改锁文件，K4 禁止；内核里写 DSH 服务名字面量会让
`api-inventory.json` 过期，而清单文件不在 K4 地界）。

## 反向验证（红→绿）

临时改坏 → 跑测试/门禁变红 → 还原 → 再跑变绿。日志 `/tmp/k4-reverse.log`、
`/tmp/k4-reverse2.log`；每次还原后 `node --test` 都是 0 失败，最终 `git status` 只有预期的
工作记录改动。探针文件（`forbidden-probe.ts`）已删。

| # | 改坏什么 | 红（改坏后） | 绿（还原后） |
| --- | --- | --- | --- |
| R1 | `http-auth.ts` 默认拒绝改默认放行（fail-open） | `http-auth.test.ts` exit=1：`tests 10 / pass 5 / fail 5`，鉴权闸/匿名白名单/匿名前缀/authorize/createGuardedRoutes 5 条红 | exit=0，10/10 |
| R2 | `atomic-json.ts` 失败时连目标旧文件一起删 | `atomic-json.test.ts` exit=1：`tests 9 / pass 7 / fail 2`（「写一半抛错旧文件原样保留」「writeTextAtomic 错误路径」红） | exit=0，9/9 |
| R3 | `data-dir.ts` 忽略 `DSH_HOME` 强制回落 `~/.dsh` | `data-dir.test.ts` exit=1：`tests 5 / pass 2 / fail 3`（DSH_HOME 设了就用 / ~ 展开 / packageDir 红） | exit=0，5/5 |
| R4 | `registry.ts` disabled 行也算 ACTIVE | `registry.test.ts` exit=1：`tests 10 / pass 7 / fail 3` | exit=0，10/10 |
| R5 | `locale.ts` 去掉占位符插值 | `locale.test.ts` exit=1：`tests 6 / pass 5 / fail 1`（AssertionError `共 3 项` ≠ `共 {count} 项`） | exit=0，6/6 |
| R6 | `package-files.ts` 改成从 `process.cwd()` 起找包根 | `package-files.test.ts` exit=1：`tests 6 / pass 1 / fail 5` | exit=0，6/6 |
| R7 | `registry.ts` 模块列表路由 `auth` 从 `anonymous` 改 `required` | `registry.test.ts` exit=1：`tests 10 / pass 9 / fail 1`（createModulesRoute 匿名路由红） | exit=0，10/10 |
| R8 | `libs/kernel/src/forbidden-probe.ts` 从 shared 内核 import `../../packages/dsh-cockpit/index.js` | `eslint libs/kernel/src/forbidden-probe.ts` exit=1：`@nx/enforce-module-boundaries: External resources cannot be imported using a relative or absolute path` | 删探针后 `eslint libs` exit=0 |

R1–R7 的红段（节选）：

```
=== R1 auth gate: fail-open
red_exit=1
✖ 鉴权闸真拦：无凭据 401，带 DSH 0.3 准入 peer 得 200
✖ 匿名白名单：明确标了的路径无凭据也过；其它路径一律 401
✖ 匿名前缀：/api/public/* 覆盖整个子树，不误伤 /api/publicity
✖ authorize 直接调用：默认 fail-closed；anonymous 优先；admission.rejection 归一化
✖ createGuardedRoutes：required 默认、匿名路由自动进白名单、前缀路由覆盖子树
ℹ tests 10  ℹ pass 5  ℹ fail 5
green_exit=0  ℹ tests 10  ℹ pass 10  ℹ fail 0

=== R2 atomic write: destroy old file on failure
red_exit=1
✖ 写一半抛错（beforeRename 失败）：旧文件原样保留、临时文件被清掉
✖ writeTextAtomic：写文本、0600、原子替换；错误路径清理临时文件
ℹ tests 9  ℹ pass 7  ℹ fail 2
green_exit=0  ℹ tests 9  ℹ pass 9  ℹ fail 0

=== R3 data dir: ignore DSH_HOME
red_exit=1
✖ DSH_HOME 设了就用它（不碰真实目录）
✖ DSH_HOME 的 ~ 展开到 home
✖ packageDir 可覆盖；非法 packageDir / moduleId 拒绝（防越界）
ℹ tests 5  ℹ pass 2  ℹ fail 3
green_exit=0  ℹ tests 5  ℹ pass 5  ℹ fail 0

=== R4 registry: disabled row counted active
red_exit=1
✖ getActiveModules：禁用行 / 非 ACTIVE fiber / 缺行 → 模块进 inactive
✖ getActiveModules：子行关掉不影响模块存在；根行状态单独给出 rootActive
✖ createModulesRoute：匿名路由，GET 返回 {ok,value}，非 GET 405
ℹ tests 10  ℹ pass 7  ℹ fail 3
green_exit=0  ℹ tests 10  ℹ pass 10  ℹ fail 0

=== R5 locale: interpolation dropped
red_exit=1
✖ 占位符插值：{name} 替换，缺的占位符原样保留；数字转字符串
ℹ tests 6  ℹ pass 5  ℹ fail 1
green_exit=0  ℹ tests 6  ℹ pass 6  ℹ fail 0

=== R6 package files: resolve from cwd
red_exit=1
✖ packageRootOf：从模块 URL 向上找到最近的 package.json（内核自己的包根）
✖ packageRootOf：夹具包的模块 URL（嵌套目录）定位到夹具包根
✖ resolvePackageFile：默认按内核包根定位；可传调用方 import.meta.url 定位到它自己的包
✖ resolvePackageFile：不依赖 cwd
✖ packageRootOf / resolvePackageFile：非 file: URL、坏 URL、目录上没有 package.json 给明确错误
ℹ tests 6  ℹ pass 1  ℹ fail 5
green_exit=0  ℹ tests 6  ℹ pass 6  ℹ fail 0

=== R7 modules route: anonymous -> required
red_exit=1
✖ createModulesRoute：匿名路由，GET 返回 {ok,value}，非 GET 405
ℹ tests 10  ℹ pass 9  ℹ fail 1
green_exit=0  ℹ tests 10  ℹ pass 10  ℹ fail 0

=== R8 boundaries: shared imports plugin
red_exit=1
  2:1  error  External resources cannot be imported using a relative or absolute path  @nx/enforce-module-boundaries
✖ 1 problem (1 error, 0 warnings)
green_exit=0
```

## 其他说明

- **未改地界外文件**：只动 `libs/kernel/**`、`docs/plan/worklog/k4/**`；根 `package.json`、
  `pnpm-lock.yaml`、`nx.json`、`tsconfig.base.json`、`eslint.config.mjs` 与八个旧包都没动。
  提交后 `git diff --stat HEAD~2` 只应出现这两块。
- **没有起常驻进程**：没启动 DSH、没起服务（只跑命令行的 tsc / node --test / nx / eslint）；
  临时探针文件已删，`/tmp` 里的日志与脚本不是进程。`job_list` 无运行中的后台任务。
- 依赖：`libs/kernel/package.json` 没有任何 `dependencies` / `devDependencies` / `peerDependencies`；
  `@types/node` 用的是仓库根已装的（hoisted），没有新增依赖。
- 中英文案覆盖：`page.<key>.title` 覆盖现有 10 个 `cockpit.page` key（archify-projects、
  context-domains、context-domains-presets、credentials-vaultwarden、design-system、dsh-horon、
  horon-graph、horon-maintenance、horon-settings、plugin-updater），加 16 条 `common.*`
  （`KERNEL_MESSAGES` 共 26 条：common 16 + page 10）。

## 检查返修（第二轮，2026-12-23）

独立检查结论：六条验收全成立、无功能性缺陷；报 3 处事实不准 + 1 处安全相关的测试覆盖缺口。
本轮全部修完，代码提交 **`0c67392`**。

### 本轮改了什么

| 检查意见 | 处理 | 文件 |
| --- | --- | --- |
| ① 匿名白名单大小写不敏感时 51 条测试全绿（安全缺口） | 新增大小写断言：`/api/PUBLIC/x` 401、`/api/public/x` 200、`/api/publicity` 401；精确白名单 `/api/HARNESS/modules` 也 401 | `test/http-auth.test.ts` |
| ② peer「第三参 !== undefined 就算已准入」是约定不是校验 | `http-auth.ts` 文件头 + `GateAdmission` + `authorize`/`wrapNode` 内注释写明依据（0.3 `required` 在 undefined 时自己 503、`anonymous` 给不带 peer 的 allow，HTTP 侧不可伪造）；README 同步；新增测试钉住 `undefined` → 401、`null`/`false`/`0`/`''` → 200 | `src/http-auth.ts`、`README.md`、`test/http-auth.test.ts` |
| ③ README 写「46 条」实际 51（K5 合入后 93/94） | 不写死数字：改成「条数以 `pnpm -s nx run kernel:verify` 输出为准」 | `README.md` |
| ③ RESULT 写「15 条 common.*」实际 common 16 + page 10 = 26 | 更正为 16 条（`KERNEL_MESSAGES` 共 26 条：common 16 + page 10） | `docs/plan/worklog/k4/RESULT.md` |
| ③ archify 英文标签写 `Archify Projects`，包内实际 `Archify` | `KERNEL_MESSAGES` 改为 `Archify`，测试期望同步 | `src/locale.ts`、`test/locale.test.ts` |
| ④ `loader.entries()` 抛错被吞成 `loaderAvailable:false` + HTTP 200（RESULT 的「不吞」只对 `getLoader` 成立） | README 与 RESULT 写清「不吞」只对 `getLoader` / `readJsonFile` 成立；消费方看 `loaderAvailable` 区分 | `README.md`、`RESULT.md` |
| ④ 根行关掉时模块仍在 `modules`、只给 `rootActive:false`（M2 必须看 `rootActive`） | README / RESULT / BLOCKED 写明 M2 消费方必须看 `rootActive` | `README.md`、`RESULT.md`、`BLOCKED.md` |
| ⑤ `requestRejection` 恒放行会短路 `verify`、在 0.3 上是死代码 | 注释写清保留原因（0.2 兼容）；README 写明 0.3 宿主不要传；新增一条测试钉住「requestRejection 优先于 verify（短路）」 | `src/http-auth.ts`、`README.md`、`test/http-auth.test.ts` |

### 测试数

- K4 第一轮（分支基线 `afa8c1e`）：**51** 条。
- 本轮先 `git merge refactor/harness`（合并提交 `ceb5db7`，含 K5 埋点/自检/诊断）：基线 **94** 条。
- 本轮新增 3 条（大小写敏感、falsy peer 约定、requestRejection 短路 verify）：
  **94 → 97** 条（`node --test libs/kernel/test/*.test.ts` 与 `kernel:verify` 都是 97/0/0）。

```
$ pnpm -s nx run kernel:verify --skip-nx-cache
ℹ tests 97
ℹ pass 97
ℹ fail 0
ℹ skipped 0
ℹ todo 0
 NX   Successfully ran target verify for project kernel and 5 tasks it depends on
exit=0
```

### 大小写断言反向验证（红→绿）

把 `matchesAnonymous` 的 pathname 改成 `.toLowerCase()`（即大小写不敏感）→ 新测试立刻红；
还原 → 绿。

```
$ cp libs/kernel/src/http-auth.ts /tmp/k4-http-auth-backup.ts
$ perl -0pi -e 's/const path = normalizePathname\(pathname\)/const path = normalizePathname(pathname).toLowerCase()/' \
    libs/kernel/src/http-auth.ts
$ node --test --test-name-pattern "大小写敏感" libs/kernel/test/http-auth.test.ts
✖ 匿名白名单大小写敏感：/api/PUBLIC/x 401、/api/public/x 200、/api/publicity 401
ℹ tests 1  ℹ pass 0  ℹ fail 1
  AssertionError [ERR_ASSERTION]: /api/PUBLIC/x
    actual: 200,
    expected: 401
exit=1

$ cp /tmp/k4-http-auth-backup.ts libs/kernel/src/http-auth.ts
$ node --test --test-name-pattern "大小写敏感" libs/kernel/test/http-auth.test.ts
✔ 匿名白名单大小写敏感：/api/PUBLIC/x 401、/api/public/x 200、/api/publicity 401
ℹ tests 1  ℹ pass 1  ℹ fail 0
exit=0
```

### 本轮门禁

```
$ pnpm -s nx run kernel:verify --skip-nx-cache                → exit=0（97/0/0）
$ pnpm exec eslint libs                                      → exit=0
$ pnpm -s nx run workspace-tools:boundaries --skip-nx-cache  → exit=0（0 errors, 11 warnings）
$ pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache  → exit=0（14 packages，597 文件，0 未守卫调用）
$ pnpm agent:verify                                          → exit=0
agent:verify → OK
摘要: 7/7 道门禁通过；10 个包 1014 个测试（fail=0, skipped=0）
  package kernel — tests=97 · 基线 94，+3（基线可更新）
  package dsh-harness — tests=15 · 基线 15
  （其余八包：archify 217 / cockpit 15 / context-domains 83 / credentials-vaultwarden 110 /
    design-system 14 / horon 360 / leftpanel 69 / plugin-updater 34，均与基线一致）
```

## 交付

- 代码提交：`4776e18 feat(K4): libs/kernel —— 共享内核（模块注册表/数据目录/原子写/鉴权闸/文案/包内文件）`
  （只含 `libs/kernel/**`）。
- 检查返修提交：`0c67392 fix(K4): 鉴权闸大小写敏感与 peer 约定（检查返修）`
  （`libs/kernel/README.md`、`src/http-auth.ts`、`src/locale.ts`、`test/http-auth.test.ts`、`test/locale.test.ts`）。
- 工作记录提交：本目录 `PROGRESS.md` / `BLOCKED.md` / `RESULT.md`（随后一笔提交）。
- 提交后 `git status --porcelain | wc -l` → `0`。
- 无阻塞（`BLOCKED.md` 里有 6 条给 lead / 后续包的记录，不是阻塞）。
