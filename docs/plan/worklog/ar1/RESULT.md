# AR1 · 结果（架构建模搬进 modules/archify）

分支 `wp/ar1`，基线 `858f5a2`；提交 `c38c3cb`（搬）→ `5b34e17`（改）→ `56a91d5`（忽略 coverage 产物）→ 工作记录提交（HEAD）。
一句话：旧包 `dsh-archify-projects` 的源码/测试/技能/文案原样搬进 `modules/archify`，
一行宿主 `harness-archify` + 一个页面 `archify-projects`（标签「架构建模」、order 16），
路由前缀、数据目录、locale 键、preset id、浏览器存储键全部冻结不变；217 条旧测试全绿，
新增 8 条 preset 单测 + 8 条 node 结构测试；隔离 DSH（13207）只装 `dsh-harness` 实测页面可开、
数据目录在隔离 `$DSH_HOME`、控制台 0 error。

## 1. 验收逐项（实际命令 + 输出）

### 1) `mod-archify:verify`（新模块）exit 0，测试 ≥ 217

```
$ pnpm -s nx run mod-archify:verify --skip-nx-cache            # exit=0
✔ tests 8（node --test：清单/生成物/K13 baseline/冻结标识/skills/preset 声明/安装器）
ℹ pass 8  ℹ fail 0
 Test Files  17 passed (17)
      Tests  225 passed (225)                                   # 217 搬来的 + 8 preset 单测
```
证据：`evidence/mod-archify-verify.log`。

**测试框架二选一结论**：搬来的 217 条用例是 vitest（jsdom + RTL + coverage），保留
`modules/archify/vitest.config.ts`（只为本模块；不在根 vitest projects 里），`mod-archify:test`
= `node --test test && pnpm exec vitest run --coverage`；结构契约 8 条用 `node --test`。
测试数：旧包 217 → 新模块 vitest **225** + node 结构 **8**（总 233），0 失败 0 跳过。
没有合并/删除任何旧断言；只修了测试里与类型不匹配的字面量（见 §5）。

### 2) 旧包与其它包基线

```
$ pnpm -s nx run dsh-archify-projects:verify --skip-nx-cache   # exit=0
 Test Files  16 passed (16)
      Tests  217 passed (217)
$ pnpm -s nx run dsh-harness:verify --skip-nx-cache            # exit=0
ℹ tests 30  ℹ pass 30  ℹ fail 0
harness typecheck ok: packages/dsh-harness/tsconfig.json / modules/archify/tsconfig.json / modules/memory / modules/shell
$ pnpm agent:verify                                           # exit=0
agent:verify → OK
摘要: 7/7 道门禁通过；9 个包 1035 个测试（fail=0, skipped=0）
  dsh-archify-projects 217 · dsh-context-domains 83 · dsh-credentials-vaultwarden 110 · dsh-harness 30 ·
  dsh-horon 360 · dsh-plugin-updater 34 · kernel 104 · mod-shell 84 · ui 13
```
证据：`evidence/old-archify-verify.log`、`evidence/dsh-harness-verify.log`、`evidence/agent-verify.log`。
（`mod-archify` 不在 agent 基线里：由主会话合并后加进 `tools/baseline/record.mjs` 的 `PACKAGES` 并重录；本轮没动 `tools/baseline/**`。）

### 3) 装配/边界/设计/守卫

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache    # exit=0
harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）
$ pnpm -s nx run dsh-harness:build --skip-nx-cache             # exit=0
harness build ok: lib/index.js + 4 个模块行入口；dist 入口 client.js + 块 client.ArchifyPage.js,
  client.DesignSystemPage.js, client.MemoryPage.js；页面 3 个，require.async 3 处
$ node libs/dsh-api/scripts/inventory.mjs --check              # exit=0
inventory:check ok
$ pnpm exec eslint modules                                     # exit=0
$ pnpm -s nx run workspace-tools:deps --skip-nx-cache          # exit=0
✔ no dependency violations found (1636 modules, 6525 dependencies cruised)
$ pnpm -s nx run mod-archify:lint:design --skip-nx-cache       # exit=0
{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0,...}
$ node tools/design/cli.mjs baseline --check                   # exit=0
基线检查：基线 0 条；当前 0 条；无变化
$ node tools/design/tokens.mjs audit                           # exit=0
✔ Token 审计通过
$ pnpm -s nx run contract-guard:verify --skip-nx-cache         # exit=0
contract-guard: 不可变 41 条（失败 0 条），允许变更 14 条，随 M4 搬走 8 条 → PASS
```
证据：`evidence/manifest-check.log`、`evidence/harness-build.log`、`evidence/inventory-check.log`、
`evidence/eslint-modules.log`、`evidence/deps.log`、`evidence/design-*.log`、`evidence/contract-guard.log`。

### 4) 删两个没用到的依赖（结论 + 依据）

旧包 `package.json` 只有 devDependencies。逐项 grep（排除 node_modules/lib/dist/coverage/skills）：
- **`@testing-library/dom`**：源码/测试/配置零直接引用（只是 `@testing-library/react` 的 peer）。
- **`@types/react-dom`**：源码/测试/tsconfig 零引用（同样只是 RTL 的 peer；JSX 类型靠 `@types/react`）。
- 其余都有引用：`@eslint/js`/`globals`（eslint.config.js）、`typescript-eslint`、`@testing-library/react`（2 个测试文件）、
  `@types/node`（tsconfig types）、`@types/react`（JSX）、`@vitest/coverage-v8`（coverage provider）、
  `dependency-cruiser`（deps:check）、`eslint`、`jsdom`（component 环境）、`prettier`、`react`（JSX）、`tsdown`（config）、
  `typescript`（build/typecheck）、`vitest`。
- **处理**：`packages/dsh-archify-projects/**` 本轮只读（AR1 地界），所以旧包那两行**没有**就地删；新模块
  `modules/archify/package.json` **不带任何 dependencies/devDependencies**（零依赖，这两项没有搬进模块）。
  删旧包两行留给收尾删包时完成（记在 BLOCKED.md #2）。若删完发现有用（peer 由 pnpm autoInstallPeers 兜底），
  回归验证也表明两个测试/参考配置都不需要显式声明。

### 5) 隔离 DSH 实测（只装 dsh-harness，端口 13207，DSH_HOME 隔离）

脚本：`docs/plan/worklog/ar1/iso-smoke.mjs`（开头无条件 `DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-ar1/home`
并让子进程回报校验；拒绝非隔离；只 `dsh plugin --profile web add` stage 里的 `dsh-harness`）。

```
$ node docs/plan/worklog/ar1/iso-smoke.mjs                      # exit=0
[iso] 已装：["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app","dsh-harness"]    # 无 dsh-archify-projects
[iso] DSH 已起：http://127.0.0.1:13207/?token=...
[iso] 驾驶舱标签：["设计系统","架构建模","Memory"]
[iso] 页面已打开：架构建模；health={"status":200,...,"value":{"name":"dsh-archify-projects","version":"0.2.3",
      "workspacePath":"/home/xirizhi/work/tmp/2026-12-23/iso-ar1/home/dsh-archify-projects/workspace",
      "hasGit":true,"hasSessionService":true,"presetId":"archify-projects",
      "archifySkillPath":"/home/xirizhi/work/tmp/2026-12-23/iso-ar1/stage/harness-root/modules/archify/skills/archify"}}
[iso] ArchifyPage 按需块请求数：1
[iso] 数据目录 /home/xirizhi/work/tmp/2026-12-23/iso-ar1/home/dsh-archify-projects exists=true；workspace exists=true
[iso] consoleErrors=0 pageErrors=0 failedResponses=0 requestFailures=0
[iso] 清理完成：DSH 已停止、端口 13207 空闲、隔离目录已删除
```
证据：`evidence/iso-smoke.json`、`evidence/dsh-web.log`。
- 页面来自模块清单（`/api/harness/registry` → 活跃模块 archify → `cockpit.page` key `archify-projects`），
  组件在按需块 `client.ArchifyPage.js`（实测请求 1 次）。
- 数据目录在隔离 `$DSH_HOME/dsh-archify-projects/workspace`（`$DSH_HOME` 由 DSH 进程 `/proc/<pid>/environ` 核对）。
- 跑完核对：`ss -ltnp | grep 13207` 为空；`pgrep -af "dsh.*13207|iso-ar1"` 为空；`iso-ar1` 目录已删除。

### 6) 反向验证（红 → 绿）

```
# A 改坏数据目录：config.ts 的 'dsh-archify-projects' → 'dsh-archify-projects-BROKEN'
$ pnpm -s nx run mod-archify:verify --skip-nx-cache            # exit=1
✖ 冻结标识（contract-guard）值不变：…  AssertionError: 数据目录必须仍是 $DSH_HOME/dsh-archify-projects（旧台账/产物要能原样读）
# 还原
# B 改坏路由前缀：protocol.ts ROUTE_PREFIX '/dsh-archify-projects' → '...-BROKEN'
$ pnpm -s nx run mod-archify:verify --skip-nx-cache            # exit=1
✖ 冻结标识（contract-guard）值不变：…  AssertionError
# 还原 → 
$ pnpm -s nx run mod-archify:verify --skip-nx-cache            # exit=0
ℹ pass 8  ℹ fail 0 ; Test Files 17 passed (17) ; Tests 225 passed (225)
```
证据：`evidence/reverse-red-data-dir.log`、`evidence/reverse-red-route.log`、`evidence/reverse-green.log`。

## 2. 冻结面核对

| 项 | 旧值 | 新位置 / 验证 |
| --- | --- | --- |
| 路由前缀 | `/dsh-archify-projects` | `modules/archify/src/shared/protocol.ts`（结构测试校验，反向验证红） |
| 数据目录 | `$DSH_HOME/dsh-archify-projects/` | `src/host/config.ts`（kernel `resolveDshHome` + `'dsh-archify-projects'`，回归测试校验） |
| 数据文件格式 | `projects.json` / `settings.json` / `workspace/<id>/` | 原样（kernel `writeJsonFile` 2 空格 + 换行，同旧） |
| 浏览器存储键 | 4 个 archify 生成物键 + `dsh-cockpit:active` | 未动（模板与驾驶舱代码原样） |
| locale key | `LOCALE_NS = dsh-archify-projects` + 全部文案键 | `locale.ts` 拆文件后仍同导出；contract 测试 76 键一致 |
| 页面 key / 标签 / order | `archify-projects` / 「架构建模」 / 16 | `modules/archify/module.json`（node 结构测试 + K13 baseline 核对） |
| preset id | `archify-projects` / `archify-projects-ask` | `src/host/presets.ts`（与旧 YAML 同值，8 条单测） |
| skill 名 | `archify` | `modules/archify/skills/archify/SKILL.md` 未改 |
| contract-guard | 41 条不可变 | 全绿；`source.file:line` 仍指旧包（本轮旧包还在，未改 tools/**，见 BLOCKED #4） |

## 3. 关键实现说明

- **preset 为什么不在 module.json**：模块清单只收 `hostRows` / `pages` / `client`（schema `additionalProperties: false`），
  没有任意补丁行的位置；所以在宿主行 `apply` 里用 `agentPresets.register()` 等价声明旧包 `cordis.patch.yml`
  的两行 preset。旧包同时存在时先 `list()` 查重，撞车只 warn（不失败）。
- **页面文案**：入口块 `install.ts` 注册 `DICT` 并把绑定好的 `t` 发布到 `globalThis.__dshArchifyTranslate`，
  按需块 `ArchifyPage.tsx` 读取（无 locale 服务时退回中文字典/原样 key）。走全局键是为了不让入口块与页面块
  共享模块 — 否则 rolldown 会多拆一个 `client.i18n.js` 公共块，`bundle.test.mjs` 会红（实测过：多块/入口同步 require）。
- **kernel 并入**：数据目录（`resolveDshHome`）、原子写（`writeJsonFile` / `readJsonFile`）已用上；
  **HTTP 鉴权闸没有替换** `makeFence`：旧语义是「DSH webServer 路由默认 required 准入 + 本插件只挡跨站/Origin 不一致」，
  kernel 的 `createHttpGate` 是默认拒绝（需要 peer/admission），直接套会把现有 `fence` 测试与行为改掉；本轮保留旧
  `makeFence`（4 条单测仍绿），把「并入鉴权闸」记作后续包的可选项（不是阻塞）。文案沿用旧包扁平字典（键冻结），
  页面标签本地化由 kernel 的 `page.archify-projects.title` + 驾驶舱标签 thunk 承担（未改）。
- **测试字面量修正**（不涉及断言）：`QaEntry` 补 `status:'done', todos:[], usage:null`（page/routes 测试），
  `RunRecord` 补 `diagramIds: [], todos: [], usage: null`（runner/shared 测试），`started.sessionId?.startsWith`
  非空断言，`routes.test.ts:184` `readFile(path.join(repo), 'nope')` → `readFile(path.join(repo, 'nope'))`（笔误）。
- **pnpm-lock.yaml**：新增 `modules/archify: {}` importer（模块带 `package.json` 供 `version.test.ts` 读与 Nx/ESLint 识别），
  并清掉 SH5 删旧包后残留的陈旧 importer 项（`packages/dsh-cockpit`、`packages/dsh-design-system` 等）；
  改后 `pnpm install --frozen-lockfile --offline` exit 0。

## 4. 交回时的状态

- 提交：`c38c3cb`（搬）、`5b34e17`（改）、`56a91d5`（chore：coverage 产物不入库）、工作记录提交（HEAD）。
- `git status --porcelain | wc -l` = 0（工作记录提交后）。
- 端口 13207：空；无 `iso-ar1` 残留进程；隔离目录已删。
- 没 push、没打标签、没全局安装、没碰 `~/.dsh` / dsh-dev / :13080 / :3080；没动 `tools/baseline/**` /
  `tools/agent/**` / `libs/kernel/**` / `libs/ui/**`；旧包 `packages/dsh-archify-projects/**` 未改。
- 本轮没改的文件：`packages/dsh-harness/test/entry.test.mjs` 仅按 lead 授权改 1 行（见 BLOCKED #1）。

---

# 复核轮（L1–L3 补修，2026-12-23 晚）

合并：`9277e1a`（`git merge refactor/harness`，主线 12 包 1409 基线、`mod-archify` 233 已入基线）。
提交：`5b126db`（L1–L3）→ 本轮文档/tsdown 提交（HEAD）。复核轮后工作树干净。

## 复核轮验收（命令 + 输出）

### 1) `mod-archify:verify`（exit=0）：230 vitest + 8 node = 238

```
$ pnpm -s nx run mod-archify:verify --skip-nx-cache       # exit=0
ℹ pass 8  ℹ fail 0
 Test Files  18 passed (18)
      Tests  230 passed (230)        # 217 搬来的 + 8 preset + 5 数据目录行为（L3）
```
证据：`evidence/mod-archify-round2.log`。

### 2) 锁文件

```
$ pnpm install --frozen-lockfile --offline                # exit=0（Lockfile is up to date）
```
`pnpm-lock.yaml` 新增 `modules/archify` importer（7 个 devDeps）与 `packages/dsh-harness` importer（`tsdown ^0.23.5`）。

### 3) M4 预演（删旧包后不再依赖它）

临时 worktree `/home/xirizhi/work/tmp/2026-12-23/ar1-m4`（detached HEAD = 本轮提交），
`rm -rf packages/dsh-archify-projects` → `pnpm install --offline`（exit 0）→：

```
$ pnpm -s nx run mod-archify:verify --skip-nx-cache       # exit=0
ℹ pass 8  ℹ fail 0
 Test Files  18 passed (18)
      Tests  230 passed (230)
$ pnpm -s nx run dsh-harness:build --skip-nx-cache        # exit=0（修 tsdown 归属后）
```
证据：`evidence/m4-rehearsal-mod-archify-verify.log`（230 + 8，exit 0）、`evidence/m4-rehearsal-harness-build.log`（exit 0）、`evidence/m4-rehearsal-dsh-harness-verify.log`（只在 `workspace-tools:selftest` 失败）。
- M4 副本里 `dsh-harness:verify` 仍会在 `workspace-tools:selftest` 失败：`tools/selftest/run.mjs` 第 5 组读旧包
  `packages/dsh-archify-projects/src/shared/model-key.ts`（tools/** 地界，记 BLOCKED #5）；`dsh-harness:build` 本身已过。
- 旧包里 `@testing-library/dom` 作为 RTL peer 被 pnpm `autoInstallPeers` 自动解析，M4 预演里 230 条全过（无需显式声明）。

### 4) L3 行为测试红→绿

```
# 把 config.ts 的 dshHome() 改成 return path.resolve('/tmp/ar1-WRONG-dsh-home')（保留 path.join(dshHome(), 'dsh-archify-projects') 字面量）
$ pnpm -s nx run mod-archify:verify --skip-nx-cache       # exit=1
 ❯ tests/unit/config.test.ts (5 tests | 4 failed)
 FAIL … 假 DSH_HOME 下 dataDir / ledger / workspace / project 路径逐项等于冻结目录
   AssertionError: expected '/tmp/ar1-WRONG-dsh-home' to be '/tmp/ar1-fake-home/isolated-dsh'
 FAIL … DSH_HOME 空 / 空白回落 ~/.dsh（只算字符串，不读盘）
 FAIL … DSH_HOME 的 `~` 展开与相对路径按 cwd 解析后仍落同一数据目录
 FAIL … DSH_HOME 带尾部斜杠 / 多余分段时规范化…
# 还原 config.ts
$ pnpm -s nx run mod-archify:verify --skip-nx-cache       # exit=0（230 + 8）
```
证据：`evidence/reverse-red-config-behavior.log`。旧版 233 条全绿、现在这 5 条能拦住 `dshHome()` 解析被改坏（L3 闭合）。

### 5) `pnpm agent:verify`（12 包 1414，exit 0）

```
agent:verify → OK
摘要: 7/7 道门禁通过；12 个包 1414 个测试（fail=0, skipped=0）
  …
  package      mod-archify          — tests=238 · 基线 233，+5（基线可更新）
  package      mod-context-domains  — tests=94 · 基线 94
  package      mod-distribution     — tests=47 · 基线 47
  baseline     [info] … 实际合计 1414 · 基线文件记的是 1409 · mod-archify 233→238 · 数字只许长不许退：比基线多即通过，
               基线 JSON 可另行重录（node tools/baseline/record.mjs，归 K1 地界）
```
证据：`evidence/agent-verify-round2.log`。`mod-archify` 从 233 → 238（新增 5 条 L3 行为测试），
`agent:verify` 按「只许长不许退」通过；基线 JSON 重录归主会话（tools/baseline 不在 AR1 地界）。

### 6) 其余门禁（复核轮复跑）

`dsh-harness:manifest:check` / `dsh-harness:verify`（30/30）/ `inventory:check` / `eslint modules` / `deps`（1698 模块 0 违规）/
设计三件 / `contract-guard:verify` / `dsh-archify-projects:verify`（217/217）/ `pnpm install --frozen-lockfile --offline`
全部 exit 0（`evidence/*-round2.log`、`evidence/frozen-install.log`）。

## 复核轮改了什么（与首轮的差异）

- **L1**：`modules/archify/README.md`、`AGENTS.md` 重写为真实实现（冻结值、目录职责、preset/skill 位置、测试命令）。
- **L2**：`modules/archify/package.json` 7 个 devDependencies；`pnpm-lock.yaml`；
  `packages/dsh-harness/package.json` 加 `tsdown ^0.23.5`（M4 发现它也只由旧包声明，删旧包后 `dsh-harness:build` 会挂）。
- **L3**：`tests/unit/config.test.ts`（5 条行为测试，假 `DSH_HOME`，不读真 `~/.dsh`）。
- **文档**：BLOCKED #3 后果改写（两个 preset 整组不注册）、#4 改为 **10 条**迁移表（逐条模块 `file:line`）、
  #2 注明旧包两行 devDeps 留删旧包时删、#5 记录 M4 发现的 tsdown 与 `tools/selftest` 旧包引用。
