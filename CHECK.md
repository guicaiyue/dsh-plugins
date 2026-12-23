结论：要加限定条件

检查对象：`/home/xirizhi/work/worktrees/dsh-plugins/k1`（分支 `wp/k1`，K1 提交 `c787aa1`）。本检查子代理未参与 K1 开发；以下命令与输出均为本次实际运行（完整复现见 `check/run-check.sh`，最后一次运行输出见 `check/last-run.txt`）。

主验收（依赖安装、`tsconfig.harness.json`、类型感知 ESLint、根 vitest、五组 selftest、438/0/0 基线、216 个 archify 测试、GitNexus 索引）都能复现，**没有发现假通过或伪造输出**。要加限定条件的原因是下面这几条真实缺口：`dsh-archify-projects` 的显式 `verify` 目标覆盖了 `nx.json` 的 `targetDefaults`，单独跑它时不会触发 `workspace-tools:selftest`；selftest 不检验根 `eslint.config.mjs` 的接线与作用范围；另有一条**预存**的 flaky 测试会让 438/0/0 不是确定性的。

## 一、每个包都要做的三件事

### 1. 读脚本找假检查

| 脚本/配置 | 实际做法 | 判断 |
| --- | --- | --- |
| `tools/selftest/run.mjs` | 五组都用 `spawnSync` 真调 `tsc` / `eslint` / `ast-grep` / Playwright 无头 Chrome / `ts-morph`；好样例断言退出 0，坏样例用 `allowFailure` 但**仍断言非 0** 且校验具体错误码/规则名/命中数/标题/函数名；没有 `\|\| true`。 | 不是文本 grep 式假检查；五组都能被改坏样例打红（见第三节）。缺口：第 2 组用 `--config tools/eslint.types.config.mjs`，不经过根 `eslint.config.mjs`；不测作用范围；第 1 组只断言 3/5 个严格项；第 5 组注释称“ts-morph 自带 TypeScript”，实测自带的是 6.0.2，不是根 6.0.3。 |
| `tools/baseline/record.mjs` | 先 `pnpm -s nx reset`，再 `nx run-many -t verify -p <八包>`，解析真实输出（ANSI 剥离、`> nx run` 分块、`ℹ tests` 与 `Tests N passed (N)`），与硬编码的 `EXPECTED`（来自 M1-RULES）比较；verify 非 0 或计数不符仍写 JSON，但 `process.exit(1)`；无 `\|\| true`。 | 不是假检查；减测试会报不一致（见下）。缺口：`const reset = run('pnpm', ['-s','nx','reset'])` 后不检查 `reset.status`（`record.mjs:132`）。当前缓存回放头带 `[existing outputs match the cache...]`，解析器会把计数算成 0，反而 exit 1，所以没出现“缓存假过”；这是靠输出格式偶然兜住的。 |
| `tools/eslint.types.config.mjs` | 只覆盖 `packages/dsh-harness/**`、`libs/**`、`modules/**`、`tools/selftest/**`；`projectService: true`，`tsconfigRootDir` 为仓库根；三条规则 error。 | 规则本身工作（见第四节）；`projectService` 要求文件落在某个 tsconfig 的 include 里，`libs`/`modules` 没 tsconfig 时会报解析错误。 |
| `vitest.config.ts` | 顶部固定 `process.env.NODE_ENV = 'test'`；`test.projects: ['packages/*/vitest.config.ts']`。 | 环境修正，不是放宽断言（见第四节第 5 项）；根全量仍是 216，未重复/漏收。 |
| `nx.json` + `tools/project.json` | `workspace-tools:selftest` 目标；`verify` 的 `targetDefaults.dependsOn` 追加它；selftest inputs 包含 selftest/**、eslint.types 配置、两个 tsconfig、package.json、pnpm-lock.yaml、model-key.ts。 | 目标本身可用；但 `packages/dsh-archify-projects/project.json` 的 `verify` 有项目级 `dependsOn`，Nx 解析时覆盖 `targetDefaults`，见发现 F1。 |

逐条判断：

- **没有 `\|\| true`、没有把期望值写成永远成立、没有只看退出码不核对输出**。selftest 的坏样例都是“先断言退出码非 0，再断言输出里出现特定错误码/规则名”。
- 真正的缺口在**覆盖范围**：selftest 第 2 组直接加载 `tools/eslint.types.config.mjs`，不经过根的 `eslint.config.mjs`；把根配置里的 types 组合删掉，selftest 仍然 5/5 绿。详见发现 F2。
- `record.mjs` 的 `EXPECTED` 是硬编码，但那是 M1-RULES 给定的基线，且不符时真的报错/退出 1；没发现它把不符当通过。
- 第 5 组 ts-morph 读的是仓库真实源文件 `packages/dsh-archify-projects/src/shared/model-key.ts`；这既是真调用，也带来一个未来的脆弱点：该文件若在后续重构中改名/搬家，selftest 会红。当前不是问题。

### 2. 对照 `K1.md` 验收（每条重跑/核证据）

1. **依赖安装与版本**：`pnpm-lock.yaml` 在 K1 的 diff 为 `1 file changed, 270 insertions(+), 3 deletions(-)`；根 `package.json` 的 8 个版本与提交声明一致（`@ast-grep/cli 0.51.4`、`dependency-cruiser 18.9.1`、`playwright 1.66.1`、`vitest 5.1.2`、`@opentelemetry/api 1.9.1`、`@opentelemetry/sdk-trace 2.11.0`、`ts-morph 28.0.0`、`typescript 6.0.3`）。`node -e "import('ts-morph').then(m=>console.log(typeof m.Project))"` → `function`；`ast-grep --version` → `ast-grep 0.51.4`；`playwright --version` → `Version 1.66.1`；`depcruise --version` → `18.9.1`；`vitest --version` → `vitest/5.1.2 linux-x64 node-v26.13.1`；`tsc --version` → `Version 6.0.3`。在**副本**里 plain `pnpm install`（保留 `allowBuilds`）exit 0；删掉 `allowBuilds` 行则 exit 1 `ERR_PNPM_IGNORED_BUILDS: @ast-grep/cli@0.51.4`（见第四节第 6 项）。证据够。
2. **selftest**：副本里 `node tools/selftest/run.mjs` 与 `pnpm -s nx run workspace-tools:selftest --skip-nx-cache` 都是 5/5 通过、exit 0。
3. **反向验证**：我自己对五组分别做了破坏，五组都变红，改回后恢复 5/5（见第三节表）；另外把 `eslint.types` 的 rules 删掉、把 ast-grep 规则文件清空也都红。
4. **438/0/0 基线**：副本里 `node tools/baseline/record.mjs` 得到 `总计: tests=438 passed=438 failed=0 skipped=0`、`基线一致。`、exit 0；副本 `verify-run.log` 有 `Cache: 0/19 hit (0%)` 且没有 `existing outputs match the cache` 行。工作树 `verify-baseline.json` 是 438/0/0、`matchesBaseline: true`、无 mismatches；工作树 `verify-run.log` 也有 `Cache 0/19`。
5. **216 个 archify 测试**：副本根 vitest 全量 `Test Files 16 passed (16)` / `Tests 216 passed (216)`；`--project dsh-archify-projects` 同样 216。通过。
6. **GitNexus**：检查开始、写 `check/` 之前跑 `gitnexus status` 得到 `索引提交: c787aa1`、`当前提交: c787aa1`、`索引内容：与覆盖的全部 1791 个文件一致`、`状态: ✅ 已是最新`；`.gitnexus/` 被 `.gitignore:26` 忽略，`git ls-files .gitnexus` 为空。写 `check/` 之后 status 显示“已过期”，是因为工作树多了未提交的 `check/`（脚本输出里已注明）；不是 K1 产物问题。本次检查提交后 HEAD 会前进到检查提交，`.gitnexus/` 仍指向 K1 提交，尚未重跑索引（它是本地忽略产物；需要最新可再 `gitnexus analyze . --index-only`）。

### 3. K1 五条探测

**3.1 selftest 每条是否真能失败**（副本里逐组破坏，日志见 `check/last-run.txt` 第 3 节）：

| 组 | 破坏方式 | 结果 |
| --- | --- | --- |
| 1 tsconfig | `tsconfig-bad/bad.ts` 换成 `tsconfig-good/good.ts` | `[FAIL] 1.`，exit 1，`坏样例应当报错，实际通过` |
| 2 ESLint | `floating.ts` 换成 `clean.ts` | `[FAIL] 2.`，exit 1，`坏样例应当报错，实际通过` |
| 2 ESLint | 把 `eslint.types.config.mjs` 的 `rules` 清空 | `[FAIL] 2.`，exit 1，`坏样例应当报错，实际通过` |
| 3 ast-grep | `bad.ts` 换成 `good.ts` | `[FAIL] 3.`，exit 1，`坏样例应命中 1 处，实际 0 处` |
| 3 ast-grep | 清空 `rule.yml` | `[FAIL] 3.`，exit 1，`坏样例应命中 1 处，实际 0 处` |
| 4 Playwright | 页面标题 `selftest-ok` 改 `selftest-bad` | `[FAIL] 4.`，exit 1，`页面标题应为 selftest-ok，实际 "selftest-bad"` |
| 5 ts-morph | 真实源文件里 `modelKey` 改名 | `[FAIL] 5.`，exit 1，`应读出 modelKey，实际 ["modelKeyRenamed"]` |

全部改回后 `selftest 全部通过：5/5 组`、exit 0。**没有发现假通过。**

**3.2 基线数字与缓存**：见上。额外做了两个反向探测：

- 把副本里 `dsh-cockpit` 的 test 从跑 4 个减到只跑 1 个（`--test-name-pattern "registers the sidebar entry"`）：record 输出 `dsh-cockpit tests=1`、`总计: tests=435 ...`，并报 `dsh-cockpit: 测试数 1 ≠ 期望 4`、`总计 tests: 435 ≠ 期望 438`，exit 1。**会报不一致。**
- 模拟 `nx reset` 失败（PATH 里放一个只让 `nx reset` 失败的 `pnpm` 包装）+ 缓存已热：record 的 verify 输出确实来自 Nx 缓存（含 `existing outputs match the cache`），但解析器把带缓存后缀的任务头当成未知行，计数算成 0，最终 `与基线不一致`、exit 1。**没有靠缓存假装通过**；不过原因是解析器不认缓存回放头，而不是脚本检查了 reset 状态（见 F5）。

**3.3 新配置有没有影响不该影响的东西**：

- 根 `eslint.config.mjs` 加了 types 配置后，`pnpm exec eslint packages apps` 仍然 exit 0（10 条原有 warning，0 error）；旧包 `packages/dsh-cockpit` 下放浮动 Promise 文件，根 eslint 对它 exit 0、不报 `no-floating-promises`。旧包未被新规则误伤。
- 根 `vitest.config.ts` 全量运行 16 files / 216 tests，与 `--project dsh-archify-projects` 一致；未把 archify 测试重复收集或漏掉。archify 自己的 `vitest.config.ts` 未被改动。
- `tsconfig.base.json` 未被 K1 修改；archify 的 `tsconfig.json` / `tsconfig.host.json` / `vitest.config.ts` 未被修改；`pnpm --dir packages/dsh-archify-projects run typecheck` exit 0。

**3.4 GitNexus**：见上；索引存在、提交 c787aa1、`.gitnexus/` 被忽略且未被 git 跟踪。

**3.5 反向验证**：五组破坏均红；最后恢复绿。规则失效（删 rules）和 ast-grep 规则清空也都红。**另外发现根配置失效不会红**（删掉 `eslint.config.mjs` 的 types 组合后 selftest 仍 5/5），见 F2。

## 二、额外重点探测（按主会话补充清单）

### 1. 规则是否真的在管（ESLint 作用范围）

在副本里造文件（工作树未动）：

- `libs/probe/bad.ts`（浮动 Promise），**没有** `libs/probe/tsconfig.json` 时，`pnpm exec eslint libs` exit 1，但报的是：
  ```
  Parsing error: .../libs/probe/bad.ts was not found by the project service.
  ```
  这是 projectService 的解析错误，不是规则命中 → **GAP**：`libs`/`modules` 新建时必须带 tsconfig。
- 加上 `libs/probe/tsconfig.json`（extends `tsconfig.harness.json`）后，同一条命令报：
  ```
  5:1  error  Promises must be awaited, ...  @typescript-eslint/no-floating-promises
  ```
  exit 1。规则确实在管。
- `modules/probe` 和 `packages/dsh-harness/probe` 各放同样的 bad.ts + tsconfig，`pnpm exec eslint modules` / `pnpm exec eslint packages/dsh-harness` 都命中 `no-floating-promises`，exit 1。
- 旧包负例：`packages/dsh-cockpit/probe-floating.ts`（同样的浮动 Promise），`pnpm exec eslint packages/dsh-cockpit/probe-floating.ts` **exit 0**，不报类型规则（只有既有的 `@nx/enforce-module-boundaries` 直接运行时的 skip warning）。**旧包不被新规则影响。**

**根配置接线缺口（F2）**：只在副本里删掉 `eslint.config.mjs` 的 types 组合后：

- `node tools/selftest/run.mjs` 仍然 `selftest 全部通过：5/5 组`、exit 0；
- `pnpm exec eslint libs` exit 2，报 “You are linting "libs", but all of the files matching the glob pattern "libs" are ignored.”（根配置没匹配到 libs，没有静默通过，但 selftest 本身没红）。
- 恢复根配置后 `pnpm exec eslint libs` 重新报 `no-floating-promises`，exit 1。

结论：规则本身有效、旧包不被误伤；但 selftest 和 `verify` 目前都不能保证根配置把 types 组合一直带上。另：`workspace-tools:boundaries` 只跑 `eslint packages apps`，不覆盖 `libs`/`modules`，所以这些目录目前没有 verify 里的 lint 入口（`packages/dsh-harness` 会被 `packages` 覆盖，将来存在时会经过根配置）。

### 2. `tsconfig.harness.json` 预设

副本里造 `tsprobe/sample.ts`：`const items: string[] = ['alpha']; const first: string = items[0]`。

- 只 extends `tsconfig.base.json`：exit 0，且**产出** `sample.js`（说明 base 没有 noEmit/严格项）。
- extends `tsconfig.harness.json`：exit 2，报 `sample.ts(2,7): error TS2322: Type 'string | undefined' is not assignable to type 'string'.`；删除 `sample.js` 后再跑，**没有**重新产出 `sample.js` → `noEmit` 生效。
- `isolatedModules`/`verbatimModuleSyntax`：类型 re-export 样例在 harness 下报 `TS1205`，exit 2；base 下 exit 0。生效。
- `pnpm --dir packages/dsh-archify-projects run typecheck` → exit 0，命令仍是 `tsc --noEmit && tsc -p tsconfig.host.json --noEmit`。
- `git diff c787aa1^ c787aa1 -- tsconfig.base.json packages/dsh-archify-projects/tsconfig.json packages/dsh-archify-projects/tsconfig.host.json packages/dsh-archify-projects/vitest.config.ts` → 空；`K1` 未改 archify 任何文件。

**小缺口**：selftest 第 1 组只断言 `TS1484` / `TS2322` / `TS2375`，没有断言 `isolatedModules`（TS1205）和 `noEmit`。我手动验证两者生效；若以后有人删掉这两个开关，selftest 不会红。

### 3. selftest 会不会假过

除了它自己演示的“把 tsconfig 坏样例改好”，我另外做了两个主会话指定的破坏：

- 把 `tools/eslint.types.config.mjs` 的 `rules` 清空：selftest 第 2 组红，exit 1（`坏样例应当报错，实际通过`）。
- 把 `tools/selftest/fixtures/ast-grep/rule.yml` 清空：selftest 第 3 组红，exit 1（`坏样例应命中 1 处，实际 0 处`）。
- 以及第 1 节表格里的五组各自破坏：都红；恢复后 5/5 绿。

**没有发现 selftest 的坏样例能被放过的假过**。但**根配置接线**是一个不被 selftest 守住的盲区（F2）。

### 4. 基线录制

- `record.mjs` 取数方式：先 `nx reset`，再真跑 `run-many`，解析实际输出；不是读取已有 `verify-baseline.json`。
- `verify-baseline.json` 的数字与实际一致：总和 438（216+49+4+6+14+39+110），0 failed / 0 skipped；`matchesBaseline: true`。副本重录也是 438/0/0。
- 故意少跑：见 3.2，会报“与基线不一致”，exit 1。
- 缓存：正常路径 `Cache 0/19`；模拟 reset 失败 + 缓存热时 record 反而因解析为 0 而失败（没有假过）；`record.mjs:132` 不检查 `reset.status`，建议加固（F5）。

### 5. `NODE_ENV=test` 那段

- 在副本里把根 `vitest.config.ts` 顶部那行 `process.env.NODE_ENV = 'test'` 去掉，`NODE_ENV=production pnpm exec vitest run --project dsh-archify-projects tests/component/page.test.tsx` → `Test Files 1 failed (1)` / `Tests 14 failed (14)`，exit 1。
- 把那行恢复，同样命令（仍带 `NODE_ENV=production`）→ `Test Files 1 passed (1)` / `Tests 14 passed (14)`，exit 0。
- 根 `NODE_ENV=production pnpm exec vitest run`（不传 `--project`）→ 16 files / 216 tests 通过。
- `git diff c787aa1^ c787aa1 -- packages/dsh-archify-projects` 为空：K1 没有改 archify 的测试/源码/断言。

结论：这是**环境修正**（测试进程固定为 test 环境，让 React 走 test 构建、RTL 的 `act` 可用），不是放宽断言；同样的测试在 production 下会红，固定后绿。

### 6. 依赖版本

- `ts-morph@28.0.0` 与根 `typescript@6.0.3`：`node -e "import('ts-morph')..."` → `function`；在内存工程里 `getPreEmitDiagnostics()` 能返回两条 `TS2322`，`getReturnType().getText()` 返回 `number`。**能用**。
- 但 `ts-morph` 自带/打包的 TypeScript 是 **6.0.2**（selftest 第 5 组也打印 `ts-morph 自带 TypeScript 6.0.2`），它不消费根 `typescript@6.0.3`；所以“ts-morph 28.0.0 + 根 TypeScript 6.0.3”实际是两条版本线，兼容性结论来自“两个各自能跑”，不是 ts-morph 跑在 6.0.3 上。属观察项，不是阻塞。
- `typescript-eslint@8.76.0` 的 peer 是 `typescript >=4.8.4 <6.1.0`，根 6.0.3 在范围内。
- `@ast-grep/cli` 的 `allowBuilds` 行是**必须的**：在副本里删掉 `'@ast-grep/cli': true` 后 plain `pnpm install` exit 1 `ERR_PNPM_IGNORED_BUILDS: @ast-grep/cli@0.51.4`；恢复后 plain `pnpm install` exit 0，`./node_modules/.bin/ast-grep --version` → `ast-grep 0.51.4`。
- 该行位于 `pnpm-workspace.yaml`，不在 K1 白名单；dev 在 `BLOCKED.md` 记录、称 lead 批准。合入时需保留并在集成记录里确认。

## 三、发现与限定条件

**F1（中高，需修）`dsh-archify-projects:verify` 不依赖 `workspace-tools:selftest`。**
证据：`nx show project dsh-archify-projects --json` 解析出的 `verify.dependsOn` 是
`["build","artifact:check","typecheck","lint","format:check","deps:check","test","workspace-tools:boundaries","workspace-tools:dsh-compat"]`，没有 selftest；`nx run-many -t verify -p dsh-archify-projects`（缓存热）输出 `Running target verify for project dsh-archify-projects and 9 tasks it depends on`，任务列表里没有 selftest。对照 `dsh-cockpit:verify` 有 4 个依赖，包含 `workspace-tools:selftest`（`Cache: 5/5 hit`）。原因：`packages/dsh-archify-projects/project.json:86-98` 的项目级 `dependsOn` 覆盖了 `nx.json` 的 `targetDefaults.verify.dependsOn`。八包 `run-many` 验收之所以能看到 selftest，是因为其它七个包触发了它；**只跑 archify、或 `nx affected -t verify` 只命中 archify 时不会跑 selftest**。`BLOCKED.md` 里“任何工作包新增 verify 都会自动带上”对 archify 不成立。

**F2（中，需修或明确接受）selftest 不守根 `eslint.config.mjs` 接线与作用范围。**
第 2 组直接 `--config tools/eslint.types.config.mjs`；把根 `eslint.config.mjs` 的 types 组合删掉后 selftest 仍 5/5 绿。`tools/project.json` 的 selftest inputs 也不含 `{workspaceRoot}/eslint.config.mjs`。同时 `workspace-tools:boundaries` 只 lint `packages apps`，`libs`/`modules` 目前没有 verify 里的 lint 入口。建议补一条“经根配置”的 selftest（libs 正例 + 旧包负例）并纳入 inputs，同时把 `libs`/`modules` 接进 lint 目标。

**F3（中，预存问题，不是 K1 引入）`newProjectId` 测试不稳定，会让 438/0/0 与 216/216 偶发红。**
`packages/dsh-archify-projects/src/host/routes.ts:81-83`：`newProjectId` 用 `now.getTime().toString(36)` 拼 `Math.random().toString(36).slice(2, 6)`（4 位 base36，36^4=1,679,616）。`tests/unit/routes.test.ts:421-423` 一次生成 200 个 id 并要求全不撞；同一毫秒内约 1% 概率撞。本次第一次跑 `run-check.sh` 时，恢复 NODE_ENV 后的全量 vitest 就真实失败了一次：
```
FAIL  |dsh-archify-projects| tests/unit/routes.test.ts > newProjectId > 可重复且不撞
AssertionError: expected 199 to be 200 // Object.is equality
 ❯ tests/unit/routes.test.ts:423:22
Tests  1 failed | 215 passed (216)
```
紧接着的根全量 vitest 重跑 216/216 通过。**K1 没有改 archify（git diff 为空），所以这是预存 flake；但它直接影响“基线 438/0/0”作为尺子的确定性。**

**F4（低，需注意）`record.mjs` 不检查 `nx reset` 退出码。**
`record.mjs:132` 只调用不判 `reset.status`；当前 Nx 缓存回放的任务头带 `[existing outputs match the cache, left as is]`，解析器不认，计数为 0 → exit 1，所以当前没有假过；但这是依赖 Nx 输出格式的偶然保护。建议检查 reset 状态并断言 `Cache: 0/N`。

**F5（低，覆盖缺口）selftest 第 1 组没断言 `isolatedModules` 与 `noEmit`。**
只断言 TS1484/TS2322/TS2375；我手动验证 TS1205 与“不产出 JS”都生效。删掉这两个开关 selftest 不会红。建议补样例。

**F6（环境事实/白名单例外）`pnpm-workspace.yaml` 的 `'@ast-grep/cli': true` 是必需的，但在 K1 白名单外。**
删掉它 plain `pnpm install` 失败（exit 1 `ERR_PNPM_IGNORED_BUILDS`），保留后成功（exit 0、ast-grep 可执行）。dev 已在 `BLOCKED.md` 写清、称 lead 批准；合入时需保留并确认批准记录。

**F7（观察）`ts-morph@28.0.0` 自带 TypeScript 6.0.2，不消费根 6.0.3。**
能用（诊断/返回类型都正常）；只是“与 typescript 6.0.3 组合”这个说法要理解成两条版本线都工作。selftest 第 5 组打印 6.0.2 已经暴露这一点。

**F8（前置条件）`libs/**`、`modules/**` 必须有 tsconfig。**
没有 tsconfig 时根 `pnpm exec eslint libs` 报 projectService 解析错误（exit 1），不是规则命中；新建这些目录时需带 tsconfig，并给它们接上 verify/lint 目标。

**F9（观察）selftest 第 5 组依赖 archify 的真实文件 `model-key.ts`。**
现在可用；若后续重构移动/改名该文件，selftest 会红，需要更新目标路径或改用 fixture。

## 四、给主会话的建议

1. 合并 K1 前（或紧接着）在 `packages/dsh-archify-projects/project.json` 的 `verify.dependsOn` 补 `workspace-tools:selftest`（并补 `workspace-tools:mobile-runtime`，或删掉显式 `dependsOn` 让 `nx.json` 的 `targetDefaults` 生效），否则只跑 archify / `nx affected` 只命中 archify 时 selftest 不跑。
2. 给 selftest 增加“经根 `eslint.config.mjs` 的 lint”探测（`libs` 正例 + `dsh-cockpit` 负例），并把 `{workspaceRoot}/eslint.config.mjs` 加进 `workspace-tools:selftest` 的 inputs；否则根配置被删回 old 状态也没人红。
3. 把 `libs`、`modules` 接进某个 `verify` 会跑的 lint 目标（当前 `workspace-tools:boundaries` 只 `eslint packages apps`），并规定 `libs`/`modules` 必须带 tsconfig（projectService 需要）。
4. 修掉或登记 `newProjectId` 的 flake（200 个 id 的 4 位随机 base36 约 1% 撞）；否则 438/0/0 与 216/216 会偶发红，后面几十个包的“基线不变”会被误判。
5. 合入时保留 `pnpm-workspace.yaml` 的 `'@ast-grep/cli': true`，并在集成提交/PR 里写明这是 K1 白名单外、lead 已批准的必需改动。
6. 可选加固：`record.mjs` 检查 `nx reset` 退出码并断言 `Cache: 0/N`；selftest 第 1 组补 `isolatedModules`(TS1205) 与 `noEmit` 样例；在 selftest/README 或 BLOCKED 里注明 ts-morph 自带 TS 6.0.2。
7. 本报告与 `check/` 提交后 HEAD 会前进，`.gitnexus/` 仍指向 K1 提交 `c787aa1`（本次未重跑索引；它是本机忽略产物）；需要索引与最新 HEAD 对齐时再跑 `gitnexus analyze . --index-only`。

## 五、复现与清理

- 复现：`bash check/run-check.sh`（只读工作树；临时副本建在 `/home/xirizhi/work/tmp/2026-12-23/chk-k1/run-check`，默认结束删除；`KEEP_TMP=1` 可保留）。
- 最后一次运行：exit 0；`PASS=50 FAIL=0 GAP=5 NOTE=8`；`已删除临时目录：/home/xirizhi/work/tmp/2026-12-23/chk-k1/run-check`。完整输出见 `check/last-run.txt`。
- 检查子代理没有启动 DSH、没有读 `~/.dsh`、没有访问 127.0.0.1:13080/3080、没有 `git push`/打标签/全局安装；没有修改 K1 开发者的任何文件（所有破坏性探测都在 `/home/xirizhi/work/tmp/2026-12-23/chk-k1/run-check/copy` 与 `install-probe` 副本里做）。
- 结束时已停掉本次副本起的 Nx daemon（`NX_DAEMON=false` 之后不再起）并清理 `chk-k1` 临时目录；`ps`/`pgrep` 确认无本次检查路径相关进程。
