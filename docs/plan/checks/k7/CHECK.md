# K7 检查报告

**总判断：要加限定条件（三条入口与 CI 接线是真的，门禁真会红、不是只看退出码；但有 3 处可以放行的缺口、基线过旧让 8 个基线包里 6 个的棘轮失效、1 个 Nx 目标推断问题、2 处口径小问题）。**

限定条件（逐条见正文）：

1. **基线 439 与实际 902 不一致**（`tools/baseline/verify-baseline.json`，归 K1 地界，K7 未改）。按「实际 > 期望即通过」的口径，8 个基线包里只有 `dsh-archify-projects`（217==217）和 `dsh-credentials-vaultwarden`（110==110）的「删测试必红」成立；**leftpanel 实测删掉 12 个测试（69→57）仍 7/7 绿**。要让 K7 验收 3 对所有包成立，必须先重录基线。
2. **期望为 0 的包可以静默消失**：把 `dsh-horon` 的 `verify` 脚本换成 `node -e "process.exit(0)"`，360 个测试没了（902→542），`agent:verify` 仍 7/7 绿（`tests=0 · 基线 0`）。`summary` 里的总数也不和基线比。
3. **基线包失去 `verify` target 会被静默跳过**：删掉 `dsh-leftpanel/package.json` 的 `scripts.verify` 后，`agent:verify` 只在 nx-verify 上留一条 `[info] 这些包没有 verify target，已跳过：dsh-leftpanel`，7 个包 833 测试 exit 0。`package-missing` 不触发——`lib/verify.mjs:150-158` 在比对前就把缺 target 的包从 scope 过滤掉了。这条与基线是否重录无关，是实现缺口。
4. **Nx 仍推断出 `agent:verify` 目标**：`tools/agent/package.json:10` 有 `"verify": "node cli.mjs verify"`，`nx show project agent --json` 的 targets 里有 `verify`（`nx:run-script`、`cache:true`）。`tools/agent/README.md:154` 写「target 名不能叫 verify，否则 nx run-many -t verify 会自己调自己」——实际已经能自己调自己；根 `pnpm verify`、CI 余下的 `nx run-many -t verify pack-check`、`--all-projects` 都会把 `agent` 自己再跑一遍（`--all-projects` 的汇总里确实有 `package agent — tests=0`）。只因嵌套的 `cli.mjs verify` 用默认八包才没无限递归；默认范围一旦改成全仓就会成环。
5. **`--all-projects` 的说明不准确**：`BLOCKED.md` 说「在 worktree 里会因 devtools 而红」，实际**任何 checkout 都会红**：`remote-engine` 的 8 条 skip 依赖仓库根 `lib/shared`（本仓不存在，主工作区同样 skip 8 条），而 `compareWithBaseline` 对非基线包也按 `skipped>0` 报错。worktree 里还多两条：`devtools` 根目录名断言失败（`dsh-mobile-plugin` 的 verify 会 `pnpm --filter devtools test`，被级联成 `fail=1`）。
6. **`.dsh/skills` 发现缺失**：`packages/dsh-context-domains/.dsh/skills/cdx-*/SKILL.md` 有 3 个，`agent:context` 报 `0 个 skill`。`tools/agent/lib/files.mjs:26` 的 `SKIP_DIR_NAMES` 含 `.dsh`，与 `tools/agent/lib/docs.mjs:5` 注释声称的「`.dsh/skills/` 下的 SKILL.md」矛盾（`skills/` 布局正常，archify 能发现 1 个）。
7. **小口径问题**：① 非 git 目录里 `gitnexus status` 打印「当前目录不是 git 仓库」，`lib/gitnexus.mjs:27` 只认「尚未索引 / not indexed」，于是 `lib/context.mjs:222-224` 的 summary 写「GitNexus 已索引，符号/流程见 items」，items 却是 `[unavailable] null`（不报错，exit 0）；② `cockpit.page.context-domains` 的 `match` 是通用正则 `["']context-domains['"]`，在 `paths.js:13` 的 `'context-domains'` 数据目录字面量上误报成 `usage`；③ `agent:context` 的 summary 报 11 篇文档，items 只印 10 条（`slice(0,10)`，没有「还有 1 篇」）；④ `tools/agent/README.md:146` 说 targets 都 `cache: false`，推断出的 `verify` 是 `cache: true`。

检查方式：本报告所有「我跑的输出」来自 `bash docs/plan/checks/k7/check/run-check.sh`，完整输出在 `check/last-run.txt`（**PASS=111 / FAIL=0 / GAP=6 / NOTE=2，退出码 0**）。工作树只读；会改文件的探测都在 `/home/xirizhi/work/tmp/2026-12-23/chk-k7/run-check/{copy1,copy2}` 副本里做（`cp -a` 含 `node_modules` 副本、不用软链，探测后从工作树拷回原文件），脚本结束时已删除。开发的文件一个字节没改（脚本断言：除本报告与 `check/` 外无未提交改动）。检查对象：`wp/k7` 提交 `6f6b583`（实现）+ `0e5fc8b`（工作记录）。

---

## 一、每个包都要做的三件事

### 1. 读脚本找假检查

| 文件 | 实际做法 | 判断 |
| --- | --- | --- |
| `tools/agent/lib/summary.mjs` | 按 `> nx run <项目>:<目标>` 分块；真解析 node `--test` 的 `ℹ tests/pass/fail/skipped/todo/cancelled`、vitest 的 `Tests N passed (N)`、jest 的 `Tests: N passed, N total`（ANSI 剥离）；skip/todo/cancelled 任一 >0 就 `errors.push`（`summary.mjs:175,194-202`）；与基线逐包比（`204-213`）；范围内没解析到汇总报 `package-missing`（`217-225`）。 | **不是假检查**。全量 `test.skip` 时 nx 退出码 0，`agent:verify` 红并报 `[tests-skipped]`（实测见 3.1-B）。 |
| `tools/agent/lib/verify.mjs` | 7 道门禁；nx 门禁 `gateOk = runResult.status === 0 && comparison.errors.length === 0`（`208`）；工作区工具 / contract-guard 门禁（`runGate`，`70-94`）只看各自命令退出码——这些是既有独立门禁，不是 K7 造的新判定。 | 真门禁。**缺口**：`150-158` 把没有 verify target 的基线包当 `[info]` 过滤掉；`249-259` 的总数只作提示、不与基线合计比。 |
| `tools/agent/test/summary.test.mjs` / `imports.test.mjs` | 16 条 `node --test` 自测：解析三种汇总、ANSI、缓存回放、Failed tasks、基线三分支（少了红 / 多了绿+提示 / 无汇总红 / 新包不棘轮）、import 图解析与真实仓库冒烟（`files>500`、`edges>500`）。 | 自测有真实断言；`agent:selftest` 门禁要求 `tests>0/fail=0/skipped=0`（`verify.mjs:113-118`），删空测试会红。 |
| `tools/agent/lib/imports.mjs` / `search.mjs` | 自写 import 图（ESM / re-export / 动态 import / require，解析相对、workspace 包名、`.js`→`.ts`、目录 index）；`rg` 优先、无 rg 退回 Node 扫同一清单；三档匹配强度，`basename` 只同项目采信。 | 不是文本 grep 假解析。`agent:context` / `agent:impact` 的结果与手工 `rg` 逐条对得上（见 3.4、3.5）。 |
| `tools/agent/lib/gitnexus.mjs` | 所有 GitNexus 失败返回 `null` / `{available:false}`，不抛错；查不到写 `data:null`。 | 降级符合要求；**缺口**：`27` 的文案识别漏了「当前目录不是 git 仓库」。 |
| `tools/agent/package.json` + `project.json` | `project.json` 里目标叫 `agent-verify` / `context` / `impact` / `test`；但 `package.json:10` 的 `"verify"` 脚本被 Nx 推断成 `agent:verify`。 | **问题**：README 说避免了「自己调自己」，实际没避免（见限定条件 4）。 |

逐条判断：

- `tools/agent/**` 的 `.mjs` 里**没有** `|| true`、`process.exit(0)`、`set +e`、硬编码 `902` / `439`（`rg -n '\|\|\s*true|process\.exit\(0\)|\bset \+e\b|\b902\b|\b439\b' tools/agent -g '*.mjs'` → 空；`902`/`439` 只出现在 `README.md:114-115` 的说明文字里）。
- `agent:verify` 不是「只调 pnpm verify 转发」：它自己解析 nx 输出并做基线比对；`nx-exit` 分支（`verify.mjs:243-248`）只在没有具体计数错误时兜底用退出码。
- 三条命令的 `--json` 输出是合法 JSON：`pnpm --silent agent:verify --json | jq -e '.ok == true and (.errors|length==0)'` → `true`（exit 0）；`agent:context ... --json`、`agent:impact ... --json` 同样 `jq` 通过。

### 2. 对照 `K7.md` 验收（每条重跑/核证据）

| 验收 | 实测 | 结论 |
| --- | --- | --- |
| 1. 三条命令各跑一次 | 干净副本 `node tools/agent/cli.mjs verify` → `agent:verify → OK`；`7/7 道门禁通过；8 个包 902 个测试`；`agent:context packages/dsh-cockpit/client.js` → exit 0；`agent:impact packages/dsh-context-domains/lib/paths.js` → exit 0。 | 过 |
| 2. 输出与手工 `rg` 对得上 | `client.js`：3 个相关测试 = 手工 `rg` 的 2 个同包 `client.js` + 1 个跨包全路径引用；0 个 import 方 = 手工无指向它的 import 边；3 条标识（2 declaration + 1 usage）、3 篇文档。`paths.js`：3 个 importer 与手工 `rg -n "from '[^']*paths\.js'"` 三条逐字一致；`impact` 影响面 8 个文件与手工逐层核对一致（depth1=3、depth2=3、depth3=2）。 | 过（含 3 处小口径：见限定条件 5-7） |
| 3. 删测试文件必红 | **archify** 删 `tests/unit/routes.test.ts`（217→182）→ exit 1，`[baseline-regression] dsh-archify-projects: 测试数 182 < 基线期望 217（少了 35 个）`。**leftpanel** 删 `test/client-boundaries.test.mjs`（69→57）→ **exit 0 绿**（`tests=57 · 基线 49，+8`）。 | 部分过：只在「实际==基线」的包成立；dev 在 RESULT.md:209-211 已披露这一点，但它意味着验收 3 作为通用门禁不成立，需重录基线 |
| 4. 全量 `test.skip` 必红 | 把 leftpanel `test/host-state.test.mjs` 的 8 条 `test(` 改 `test.skip(`：直接 `pnpm -s nx run dsh-leftpanel:verify` → exit 0（`skipped 8`）；`agent:verify` → exit 1，`[tests-skipped] (nx-verify) dsh-leftpanel: 8 个测试被 skip（tests=69）`。 | 过 |

### 3. 分给 K7 的探测（任务书重点 1–6）

#### 3.1 门禁是不是真门禁（5 个小探针）

| 探针（副本里） | 期望（任务书） | 实测 | 结论 |
| --- | --- | --- | --- |
| 删一个测试文件（leftpanel） | 红并指出掉了 | exit 0；`dsh-leftpanel — tests=57 · 基线 49，+8`；汇总 890 | **GAP-1**（基线过旧） |
| 删一个测试文件（archify `routes.test.ts`） | 红 | exit 1；`baseline-regression: 182 < 217（少了 35 个）` | OK |
| 某包测试全 `test.skip`（leftpanel host-state 8 条） | 红 | nx 退出 0；`agent:verify` exit 1；`tests-skipped: 8 个测试被 skip` | OK |
| 某包 verify 脚本改成 `exit 0`（leftpanel） | 红 | exit 1；`baseline-regression: 测试数 0 < 基线期望 49` | OK |
| 同上，换 `dsh-horon`（基线记录 0） | 红 | **exit 0；7/7 绿；`8 个包 542 个测试`；`dsh-horon — tests=0 · 基线 0`** | **GAP-2** |
| contract-guard `identifiers.json` 改坏一条（`route.left-panel.state` 的 `source.line` 36→999） | 红 | `check.mjs` exit 1：`声明行 999 超出文件行数 263`；`agent:verify` exit 1：`[gate-failed] (contract-guard:verify)` | OK |
| 跨模块 import（`packages/dsh-cockpit/index.js` 加 `import '../dsh-leftpanel/index.js'`） | 红 | `workspace-tools:boundaries` exit 1（eslint `@nx/enforce-module-boundaries: Projects cannot be imported by a relative or absolute path…`）；`agent:verify` exit 1（`[gate-failed] (workspace-tools:boundaries)`；其余 7 包因 `verify` 的 `dependsOn: boundaries` 级联未跑，额外报 `package-missing`）；`agent:impact packages/dsh-leftpanel/index.js` 在反向边上报 `[warn] dsh-cockpit → dsh-leftpanel 越界：type:plugin 只允许依赖 type:shared` | OK |
| 另外：删掉基线包的 `scripts.verify`（leftpanel） | 红（范围内该跑没汇总） | **exit 0；7 个包 833 测试；只留 `[info] 这些包没有 verify target，已跳过：dsh-leftpanel`** | **GAP-3** |

原始输出节选（`check/last-run.txt`）：

```
  [OK]   删 leftpanel client-boundaries.test.mjs（69→57）后 agent:verify（exit=0）
  [GAP]  删 leftpanel 的测试文件掉了 12 个测试仍绿（57 > 旧基线 49）…
  [OK]   删 archify routes.test.ts（217→182）后 agent:verify（exit=1）
  [OK]   指出 archify 182 < 217（baseline-regression）
  [OK]   直接跑 nx dsh-leftpanel:verify（全 skip）仍 exit 0 …
  [OK]   全 skip 后 agent:verify（exit=1）
  [GAP]  dsh-horon 的 verify 被换成 exit 0，360 个测试消失（902→542），agent:verify 仍 7/7 绿…
  [GAP]  基线包被删掉 verify target 后 agent:verify 只留一条 [info] 就放行（7 个包 833 测试，exit 0）…
```

#### 3.2 边界口径：默认八包 vs 全仓

- 默认范围：`verify.mjs:146` `scope = baseline.packageOrder`，基线 JSON 的 `expectedPerPackage` 正好 8 个旧包；`nx-verify` 汇总行也写 `8 个包`。**与任务书「默认只含基线八包」一致**。
- `--all-projects` 存在（`cli.mjs:28`、`verify.mjs:147`），行为：`scope = allVerifyProjects`（`nx show projects --with-target verify` 给 16 个：八包 + devtools / dsh-mobile-plugin / dsh-mobile-app / protocol / remote-engine / test-fixtures / contract-guard / agent），过滤掉 `contract-guard`（自己第 6 道门禁）后实际跑 **15 个**，包含 `agent` 自己。
- 实测 `--all-projects`（副本，exit 1）：`15 个包 5530 个测试（fail=2, skipped=13）`，错误四条：
  - `[tests-failed] devtools: 1 个测试失败（tests=3）`
  - `[tests-failed] dsh-mobile-plugin: 1 个测试失败（tests=3893）`（其 `test:packages` 里跑了 devtools）
  - `[tests-skipped] dsh-mobile-plugin: 5 个测试被 skip`（本机无 IPv6 环回 / 私网网卡）
  - `[tests-skipped] remote-engine: 8 个测试被 skip`
- `devtools` 必红的原因核实：`packages/devtools/test/devtools.test.mjs:28` `assert.ok(paths.root.endsWith('dsh-plugins'), \`root=${paths.root}\`)`；副本里直接跑 `devtools:verify` exit 1，`AssertionError: root=…/run-check/copy1`。**说法属实**。
- 但 `BLOCKED.md` 把它说成只是 worktree 问题：`remote-engine` 的 8 条 skip 条件是 `packages/remote-engine/test/shared-parity.test.cjs:20-29` 检查仓库根 `lib/shared`、`lib/remote`（本仓没有 `lib/`），**主工作区也一样 skip 8 条**（我在主工作区 `packages/remote-engine` 直接 `node --test test/*.test.cjs`：`tests 25 / pass 17 / skipped 8`）。因为 `compareWithBaseline` 对非基线包也把 `skipped>0` 判错，`--all-projects` 在**任何 checkout** 都红。
- CI 里全仓步骤还在：`verify.yml` 保留了 PR 的 `pnpm nx affected -t verify pack-check --base=… --head=…` 和 main/手动的 `pnpm nx run-many -t verify pack-check`（见 3.6）。**没有丢门禁**。

#### 3.3 基线比对的三个分支 + 基线文件未被 K7 改

| 分支 | 实测 |
| --- | --- |
| 实际 < 期望 → 红 | archify 删测试（182 < 217）→ `[baseline-regression] … 少了 35 个`，exit 1；leftpanel no-op（0 < 49）→ `少了 49 个`，exit 1 |
| 实际 > 期望 → 绿 + 提示 | 基线 439 对实际 902：`baseline [info] … 当前实际合计 902 · 基线文件记的是 439 · 6 个包实际数大于基线（…）`，exit 0；leftpanel 57 > 49 同样绿+提示 |
| 范围内该跑没汇总 → 红 | 跨模块 import 导致 boundaries 先挂时，`package-missing` 对 7 个包逐条报出（`在期望范围内，但输出里没有它的测试汇总（没跑或没解析到）`）；但**删掉 verify target 的基线包在比对前被过滤掉，只留 info，不红**（GAP-3） |

基线文件本身没被 K7 动过：`git diff --stat 4482d4e..HEAD -- tools/baseline tools/contract-guard tools/project.json tools/eslint.boundaries.config.mjs packages/devtools` → 空。K7 的 diff 只在 `tools/agent/**`、`docs/plan/worklog/k7/**`、根 `package.json`（+3 行 scripts、0 行删除）、`.github/workflows/verify.yml`。

#### 3.4 `agent:context` 抽查两处

**(a) `packages/dsh-cockpit/client.js`**（工作树实测，exit 0）

```
摘要: …属于 Nx 项目 dsh-cockpit；3 个相关测试；0 个 import 方；3 处文本引用；3 条对外标识；3 篇文档 / 0 个 skill；GitNexus not-indexed（符号/流程写 null）
  test         packages/dsh-cockpit/test/console.test.mjs  — via reference
  test         packages/dsh-cockpit/test/pages.test.mjs  — via reference
  test         tools/design/test/extract.test.mjs  — via reference
  identifier   storage.cockpit.active  — declaration · localstorage-key · dsh-cockpit:active
  identifier   sidebar.panel.cockpit  — declaration · sidebar-panel-id · cockpit
  identifier   package.dsh-cockpit  — usage · npm-package-name · dsh-cockpit
  doc          packages/dsh-cockpit/README.md  — project-doc
  doc          packages/dsh-cockpit/AGENTS.md  — project-doc
  doc          packages/dsh-cockpit/docs/DETAIL.md  — project-doc
  gitnexus     [unavailable] null  — GitNexus 查不到（not-indexed）：符号与流程写 null
```

手工对照：

```bash
$ rg -l 'client\.js' packages/dsh-cockpit -g '*.{js,mjs,cjs,jsx,ts,tsx}' | sort
packages/dsh-cockpit/test/console.test.mjs
packages/dsh-cockpit/test/pages.test.mjs
$ rg -l 'packages/dsh-cockpit/client\.js' packages apps modules libs tools -g '*.{js,mjs,cjs,jsx,ts,tsx}'
tools/design/test/extract.test.mjs
$ rg -n "from ['\"][^'\"]*client\.js['\"]|require\(['\"][^'\"]*client\.js['\"]\)" packages apps modules libs tools
（无输出；只有 vault-client.js 的两条，是另一个文件）
```

- 相关测试 / 引用 / import 方：**与手工一致**（`tools/design/test/extract.test.mjs` 是跨包全路径引用，`matchedOn=path`，采信正确）。
- 对外标识：`identifiers.json` 里 `source.file === packages/dsh-cockpit/client.js` 的正是 2 条 declaration；`package.dsh-cockpit` 在 `mutable` 组、`match` 命中 `client.js:1/21/…` 的 `dsh-cockpit`，标 `usage` 正确。
- 文档：`packages/dsh-cockpit` 下正好 3 个 md（README / AGENTS / docs/DETAIL.md），一致。
- GitNexus：`gitnexus status` 在 k7 工作树输出「仓库尚未索引」，`agent:context` 写 `[unavailable] null`、exit 0、无 error。**符合「写 null，不报错」**。

**(b) `packages/dsh-context-domains/lib/paths.js`**（exit 0）

```
摘要: …1 个相关测试；3 个 import 方；0 处文本引用；2 条对外标识；11 篇文档 / 0 个 skill；GitNexus not-indexed…
  importer     packages/dsh-context-domains/lib/runtime.js  — './paths.js' (esm) → packages/dsh-context-domains/lib/paths.js
  importer     packages/dsh-context-domains/lib/skills.js  — './paths.js' (esm) → packages/dsh-context-domains/lib/paths.js
  importer     packages/dsh-context-domains/test/store-version.test.js  — '../lib/paths.js' (esm) → …
  identifier   data.context-domains.dir  — declaration · data-dir · $DSH_HOME/context-domains/
  identifier   cockpit.page.context-domains  — usage · cockpit-page-key · context-domains
```

手工 `rg -n "from '[^']*paths\.js'" packages/dsh-context-domains` 正好 3 行（runtime.js:6、skills.js:9、store-version.test.js:17），与 importer 的 3 个文件、说明符、方向逐字一致。文档 11 篇 = `find` 出 14 个 md，去掉 3 个 `SKILL.md` 后剩 11 篇（`README/AGENTS/SPEC/DESIGN/CHANGELOG` + `docs/` 下 6 篇）；summary 报 11，items 因 `slice(0,10)` 只列 10 条。

**发现**：

- `identifier cockpit.page.context-domains — usage` 是**误报**：该条 `source.file` 是 `packages/dsh-context-domains/client.js:1817`，`match` 为通用正则 `["']context-domains['"]`，而 `paths.js:13` 有数据目录字面量 `'context-domains'`（它属于 `data.context-domains.dir`）。`identifiersForFile`（`lib/identifiers.mjs:62-79`）对每个文件跑全部 `match`，会把同名字符串算成 usage。
- `0 个 skill` 是**漏报**：该包有 `packages/dsh-context-domains/.dsh/skills/cdx-check/SKILL.md`、`cdx-release/SKILL.md`、`cdx-task/SKILL.md` 三个；`lib/files.mjs:26` 的 `SKIP_DIR_NAMES` 含 `.dsh`，`docsForFile` 用 `listFiles` 走同一套跳过规则。反证：`agent:context packages/dsh-archify-projects/src/host/config.ts` 报 `1 个 skill`（`skills/archify/SKILL.md` 能被发现）。

#### 3.5 `agent:impact` 抽查两处

**(a) `packages/dsh-context-domains/lib/paths.js`**：exit 0；`影响面 8 个文件（maxDepth=3）；1 个 Nx 项目；4 个测试文件；0 条跨项目边界；GitNexus 写 null（退回 import 图）`。手工逐层核对：

```
depth1: runtime.js、skills.js、store-version.test.js（rg 直接命中 3 个）
depth2: index.js（import runtime.js）、http.js（import skills.js）、skills.test.js（import skills.js）
depth3: http-auth.test.js、_http-harness.js（import http.js）
```

8 个文件逐个对得上。

**(b) 符号 `dataDir`**：`node tools/agent/cli.mjs impact dataDir` → exit 0；`影响面 23 个文件（maxDepth=3）；3 个 Nx 项目；13 个测试文件`；target 行写「定义在 13 个文件（packages/dsh-horon/local.js, …）」。语义正确但**口径是「同名符号全仓取并集」**（`tools/agent/lib/impact.mjs:31-56` 用 rg 正则找所有同名 `function/class/const/...` 定义，不限定包）：`dataDir` 在 horon / context-domains / archify 各有定义，会被一起算进来。README 未写这条口径，使用时要知道它偏保守。

**GitNexus 降级**：k7 工作树 `gitnexus status` → `仓库尚未索引。`；`agent:impact` 输出 `gitnexus [unavailable] null — GitNexus 不可用（not-indexed）：影响面退回 import 图，GitNexus 字段写 null`，exit 0，无 error。**符合要求**。

但换到没有 `.git` 的副本，`gitnexus status` 输出「当前目录不是 git 仓库。」（exit 0），`gitnexus.mjs:27` 的正则没覆盖 → 被误判为 `available:true`：`agent:impact` 写 `GitNexus status=not-found` 而不是 null；`agent:context` 的 summary 写**「GitNexus 已索引，符号/流程见 items」**而 item 是 `[unavailable] null`（exit 0）。这是一个**实话不实的 summary**，只在非 git 目录出现。

#### 3.6 CI 改动与 YAML

`.github/workflows/verify.yml` 的 diff（`git diff 4482d4e..HEAD -- .github/workflows/verify.yml`）：

- + `Agent verify (PR, affected)`：`if: github.event_name == 'pull_request'`，`run: pnpm agent:verify --affected --base="${{ steps.base.outputs.base }}" --head="${{ github.sha }}"`。
- + `Agent verify (main / manual)`：`if: github.event_name != 'pull_request'`，`run: pnpm agent:verify`（merge_group / push / workflow_dispatch 都走这条 = 默认八包全量）。
- 原来的两条改名保留：`Verify remaining projects and pack-check (PR)` → `pnpm nx affected -t verify pack-check …`；`(main / manual)` → `pnpm nx run-many -t verify pack-check`。**全仓 verify 没被替换掉**。
- `steps.base.outputs.base`：`id: base` 的 `Compute affected base (PR)` 步骤在 agent 步骤之前（`verify.yml:166-172`），`if: pull_request` 与引用它的步骤条件一致；`yaml.safe_load` 等价物（`js-yaml`）解析通过，脚本核到 `steps` 共 23 个、`ids = design-base,base`、`use base.base stepExists true`。**不存在引用不存在的 step output**。
- 参数转发实测：`pnpm --silent agent:verify --affected --base=4482d4e --head=HEAD --json` → exit 0，`affected 模式：18 个受影响项目，其中 8/8 个在验证范围内`，JSON 合法。
- 小问题（不影响正确性）：`actions/cache` 的 Nx cache key `hashFiles('pnpm-lock.yaml', 'nx.json', 'packages/*/project.json', 'tools/project.json')` 没含 `tools/agent/project.json`（与 `tools/agent/**` 的 inputs 变化不匹配）；`agent` 的 `verify` 目标 `cache:true`，CI 的 `Verify remaining` 步骤会再跑一次 `agent:verify`（八包缓存命中，不重算测试）。

#### 3.7 假检查扫描

- `rg -n '\|\|\s*true|process\.exit\(0\)|\bset \+e\b|\b902\b|\b439\b' tools/agent -g '*.mjs'` → **无匹配**。
- `tools/agent` 里没有 `test.skip` / `todo` / 放宽断言；自测是 `assert.equal/deepEqual/ok`（`summary.test.mjs`、`imports.test.mjs`）。
- `agent:verify` 看汇总行，不只看 nx 退出码（全 skip 探针 exit 0 的 nx 被 agent:verify 判红，是直接证据）。
- 没有发现「只 grep 文本 / 只看文件存在 / 写死当前数字」的假检查。真实缺口是覆盖面的三条（GAP-1/2/3）与文档口径，不是造假。

---

## 二、K7 任务书与「不许」逐条

- 「三条命令共用输出形状 + `--json`」：`{ ok, summary, items, errors, meta, command, target }`；`--json` 只打印 JSON（`result.mjs:79-85`）。实测三条 `--json | jq` 均通过。
- 「`agent:verify` 真解析每包测试数并与基线比」：真解析（三种测试器），三分支成立；但受 GAP-1/2/3 影响。
- 「不等同于只调 `pnpm verify` 转发 / 不写死数字 / 不为跑通跳过门禁」：没有违反。
- 地界：只动了允许路径；`tools/project.json` 未改（agent 项目挂在 `tools/agent/project.json`，和 `contract-guard` 的做法一致）。
- 提交：`6f6b583` + `0e5fc8b` 在 `wp/k7`；`git status --porcelain` 检查除本报告与 `check/` 外为空。
- 工作记录：`PROGRESS.md` / `BLOCKED.md` / `RESULT.md` 在 `docs/plan/worklog/k7/`；`RESULT.md` 里贴的输出与我重跑的数字一致（902、217→196、skips 等）。`BLOCKED.md` 的 `--all-projects` 归因不完整（见限定条件 5）。

---

## 三、给主会话的建议

1. **合入前先重录基线**：在 K1 地界跑 `node tools/baseline/record.mjs`，把 `verify-baseline.json` 从 439 更新到当前实际 902（cockpit 15、leftpanel 69、design-system 14、context-domains 83、horon 360、updater 34、vaultwarden 110、archify 217）——否则 8 个基线包里 6 个的「只许长不许退」棘轮无效、horon 的 verify 被置空也绿。
2. **修 `agent:verify` 的 scope 过滤**（`tools/agent/lib/verify.mjs:150-158`）：基线包没有 `verify` target 时应当报红（或把 `missing` 当错误），不要先 `[info]` 再过滤掉；同时把 `agent` 从 `--all-projects` 的 scope 里排除（`scope.filter(name => name !== 'contract-guard' && name !== 'agent')`）。
3. **消除 Nx 推断出的 `agent:verify` 自调用**：把 `tools/agent/package.json` 的 `"verify"` 脚本改名（如 `agent-verify`）或删掉，否则根 `pnpm verify` / CI 的全仓 `nx run-many -t verify` / `--all-projects` 都会把 agent 自己跑一遍；默认范围一旦改成全仓会成环。
4. **给基线「总数」加一道兜底**：`verify.mjs:249-259` 只把 439 vs 902 当提示；建议在「范围内应有 N 个包」之外，再断言「解析到的汇总里含全部预期包」（GAP-2/3 都是被 per-package 期望 0 或 scope 过滤绕过的）。
5. **改 `--all-projects` 的文档**：`BLOCKED.md`/`README.md` 写明它在任何 checkout 都会红（`remote-engine` 8 条预存 skip；worktree 里另有 devtools 目录名断言 + 级联的 dsh-mobile-plugin fail），不要写「只在 worktree 红」。
6. **修 `.dsh/skills` 发现或改口径**：`lib/files.mjs:26` 去掉 `.dsh`（或 `docsForFile` 单独扫 `.dsh/skills/**/SKILL.md`），否则 `agent:context` 的「相关 skill」对 context-domains 恒为 0，且与 `docs.mjs:5` 注释矛盾。
7. **GitNexus 状态识别补一句**：`lib/gitnexus.mjs:27` 把「当前目录不是 git 仓库」也判 `not-indexed`；或 `lib/context.mjs:222` 只在 `gitnexus !== null` 时说「已索引」。
8. **小修补**：`identifiers.mjs` 的 usage 匹配对通用正则（如 `context-domains`）会跨标识误报，建议 usage 匹配限定在「值不同且非本文件声明的标识」或收紧 `match`；`slice(0,10)` 的文档列表补一句「还有 N 篇」；`README.md:146` 的「targets 都 cache:false」与推断出的 `verify`（cache:true）对齐。
9. **K7 本身可合入**：核心三条入口与 CI 接线成立、证据真实，没有假检查；上面 1–3 是合入后必须跟进的项，4–8 是收尾修补。
