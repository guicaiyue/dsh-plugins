# AR1 检查报告（架构建模搬进 `modules/archify`）

**总判断：要加限定条件。** AR1 的产物、验收数字与冻结面本身站得住：`mod-archify:verify` 233 条（225 vitest + 8 `node --test`）、旧包 `dsh-archify-projects:verify` 217 条、`dsh-harness:verify` 30 条、`pnpm agent:verify` 12 包 1409 全绿；旧包 217 条用例逐条都在模块里跑到；路由前缀 / 数据目录 / locale 键 / preset id / 页面 key / 标签 / order / 4 个浏览器存储键 / skill 名 / skills 106 个文件逐个在位；我另做的三段反向验证（数据目录字面量、preset 工具面、`dshHome()` 解析行为）红→绿成立；隔离 DSH（13209，只装 `dsh-harness`）实测页面可开、按需块 1 次、health 200、数据目录在隔离 `$DSH_HOME`、注册表里 archify 活跃、控制台 0 error；旧包自基线起一行未改、工作树干净。**但有 5 条必须交接的限定/缺陷**（①模块 README/AGENTS 还是生成器骨架，写错的正是冻结值；②模块测试工具链只由旧包声明，M4 删旧包 + clean install 后 `mod-archify:verify` 会红；③冻结数据目录只有源码形状正则，改 `dshHome()` 行为 233 条仍全绿；④`BLOCKED.md §4` 说 8 条 archify contract-guard 源指旧包，实际 10 条；⑤`skills/` 未进发布 tarball 的后果是**两个 preset 整体不注册**，不只是 skill 找不到）。

本报告所有数字来自我自己的运行。检查对象是主会话合入后的 `refactor/harness`（我这一轮里它从 `d3530c3`「11 包 1362」推进到 `ea01921`「12 包 1409」；两次 `mod-archify` 都是 233、旧包 217、`dsh-harness` 30）。AR1 工作树 `/home/xirizhi/work/worktrees/dsh-plugins/ar1`（`wp/ar1`，HEAD `369ed83`）只读；我没有写过被检查的代码，只新增 `docs/plan/checks/ar1/**`。我的提交里不含任何被检查文件。

复跑：`bash docs/plan/checks/ar1/check/run-check.sh`（最后一次 **42 PASS / 0 FAIL / 5 GAP**，exit 0；完整输出 `check/evidence/last-run.txt`，原始输出 `check/evidence/*.txt`）。环境：端口 **13209**、隔离在 `/home/xirizhi/work/tmp/2026-12-23/chk-ar1/`；脚本只在临时副本里改坏/还原，AR1 工作树一个字节没动（脚本只把证据抄进 `docs/plan/checks/ar1/check/evidence/`）。

---

## 一、限定条件与缺陷（按重要度）

| # | 限定条件 | 证据 |
| --- | --- | --- |
| L1 | **模块 README/AGENTS 仍是生成器骨架，且写错的正是本轮冻结值。** `modules/archify/README.md:3`「生成器骨架…真实内容在后续工作包迁入」；`:6` 写不存在的匿名路由 `/api/harness/archify/info`；`:7` 页面 key 写 `harness-archify`（实际冻结值 `archify-projects`）；`:8` 测试只写 `test/*.test.mjs（node --test）`（实际还有 225 条 vitest）。`AGENTS.md:20-22`、`:33` 数据目录写 `$DSH_HOME/dsh-harness/modules/archify/` + `resolveModuleDataDir('archify')`（实际是 `$DSH_HOME/dsh-archify-projects/`、走 `resolveDshHome`；`resolveModuleDataDir` 在 kernel 里存在，但模块 `src/` 0 调用）并称「骨架现在不落盘任何数据」（实际写 `projects.json`/`settings.json`/`workspace/`）；`AGENTS.md:31` 页面 key 也写 `harness-archify`；`:45` 仍写「基线 10 包」；`:50` 的 K13 说明（「只装八个旧插件包…新加页面不在基线里」）也已过期。同目录 `modules/shell/README.md` 是更新过的，说明这不是约定而是漏改。 | `grep -n` 行号见左；`git show refactor/harness:modules/archify/README.md` 与工作树一致（合入后没被修） |
| L2 | **模块测试工具链只由旧包声明，M4 删旧包后会断。** `modules/archify/package.json` 零依赖；`jsdom`、`@testing-library/react`、`@vitest/coverage-v8` 只声明在 `packages/dsh-archify-projects/package.json`（`@types/node`、`@types/react`、`react`、`react-dom` 也只有旧包 + `apps/*` 声明，根与模块都没声明）。**实测 M4 预演**（副本里删 `packages/dsh-archify-projects` + clean install）：`mod-archify:verify` exit=1，`tests/support/setup.ts` 起 `Failed to resolve import "@testing-library/react"`，17 个 vitest 文件全挂，`tsc` 报 2 处 `TS2307: Cannot find module '@testing-library/react'`（`check/evidence/m4-archify-verify.txt`）。clean install 后 `@testing-library/react` 确实从 `node_modules` 消失（`jsdom`、`@vitest/coverage-v8` 仍在——vitest 的 peer 自动装；`@types/*` 仍在——`apps` 声明）。旧包现在还在，所以 AR1 当前验收绿；**M4 删包前必须把 `@testing-library/react`（以及 `jsdom`/`@vitest/coverage-v8`/`@types/node`/`@types/react` 的显式归属）搬到根 devDependencies 或模块 package.json**。 | `run-check.sh` §1 静态探测与 §3；`check/evidence/m4-archify-verify.txt`、`check/evidence/m4-install.txt`；`check/evidence/parity-probe.txt` 的两条 GAP |
| L3 | **「数据目录冻结」只有源码形状断言，没有行为测试。** `modules/archify/test/archify.module.test.mjs:77-80` 只用正则匹配 `config.ts` 里的 `path.join(dshHome(), 'dsh-archify-projects')`。我把 `dshHome()` 改成 `return path.resolve('/tmp/chk-ar1-WRONG-dsh-home')`（保留那行字面量）→ `mod-archify:verify` exit=0、225+8 全绿、`contract-guard` 也绿（它的 source 还指旧包）。同一次改坏下我加的一条行为探针（`resolveConfig(undefined, []).dataDir === $DSH_HOME/dsh-archify-projects`）立刻红、还原绿，证明行为确实变了。旧包也没有 `dshHome()` 的测试；`$DSH_HOME` 空/空白回落、相对路径等解析行为目前全仓无回归网。 | `run-check.sh` §4C；`check/evidence/reverse-C-broken-green.txt`、`reverse-C-probe-red.txt`、`reverse-C-probe-green.txt` |
| L4 | **contract-guard 的 archify 迁移清单是 10 条，不是 `BLOCKED.md §4` 写的 8 条。** `tools/contract-guard/identifiers.json` 的 `immutable` 里 `source.file` 指向 `packages/dsh-archify-projects/` 的条目实测 **10 条**（`route.archify.prefix`、`data.archify.dir`、4 个 `storage.archify.*`、`cockpit.page.archify-projects`、`skill.archify`、`preset.archify-projects`、`preset.archify-projects-ask`）。M4 预演删旧包后 `contract-guard:verify` exit=1、**10 条 FAIL**（`声明源码文件不存在`）。各条在模块侧的可迁移位置见下表。另外 contract-guard 只校验「声明源行 + 全仓至少 1 处命中」，**不校验模块值**；当前 10 条源都在旧包，所以模块值漂移只有模块自己的结构测试拦（覆盖 6 条：路由前缀、数据目录字面量、页面 key、2 个 preset、skill 存在；4 个 storage 键与 SKILL.md frontmatter 只靠模板/文件逐字节拷贝兜底）。 | `run-check.sh` §3；`check/evidence/m4-contract.txt`；`identifiers.json` 统计 |
| L5 | **`skills/` 未进发布 tarball 的后果比 `BLOCKED.md §3` 写的重。** `packages/dsh-harness/package.json` 的 `files` 是 `["lib","dist","cordis.patch.yml","README.md"]`；`npm pack --dry-run` 当前 32 个文件、**不含任何 `skills/`**。从 npm 安装后 `resolveBundledSkillRoot()` 的两个候选（`dsh-harness/lib/skills`、项目根 `modules/archify/skills`）都不存在 → 返回 `null` → `registerArchifyPresets` 直接 warn 并 **跳过两个 preset 的注册**（不是只有 skill 目录缺失）。`BLOCKED.md §3` 只说「`bundledSkillDir` 会找不到」，主会话修发布层时按「preset 整组不注册」评估影响。 | `run-check.sh` §2 `npm pack` 行；`check/evidence/npm-pack.txt`；`modules/archify/src/host/presets.ts:142-145` |
| L6 | **验收第 4 条「删两个没用到的依赖」只闭合了一半。** 旧包 `package.json:83`（`@testing-library/dom`）、`:87`（`@types/react-dom`）两行仍在（AR1 地界旧包只读，`BLOCKED.md §2` 记了）。两个依赖确实零引用：旧包 `src/`、`tests/`、`tsconfig*.json`、`vitest.config.ts`、`eslint.config.js` 里 grep 0 命中，模块也没搬它们。但「删掉」这个动作要等删旧包时由主会话做完；现在不能算已闭合（`@testing-library/dom` 是 RTL 的 peer，删行后 pnpm `autoInstallPeers` 会兜底，不影响任何测试）。 | `grep -n` 见左；`check/evidence/parity-probe.txt` |

**迁移清单（给主会话删旧包时改 `source`；10 条，`value` 不改）**

| id | 旧 source（现指旧包） | 模块侧对应行 |
| --- | --- | --- |
| `route.archify.prefix` | `packages/dsh-archify-projects/src/shared/protocol.ts:19` | `modules/archify/src/shared/protocol.ts:19` |
| `data.archify.dir` | `packages/dsh-archify-projects/src/host/config.ts:61` | `modules/archify/src/host/config.ts:64` |
| `storage.archify.theme` | `.../skills/archify/assets/template.html:26` | `modules/archify/skills/archify/assets/template.html:26` |
| `storage.archify.motion` | 同上 `:7136` | 同上 `:7136` |
| `storage.archify.rail-collapsed` | 同上 `:9386` | 同上 `:9386` |
| `storage.archify.rail-placement` | 同上 `:9387` | 同上 `:9387` |
| `cockpit.page.archify-projects` | `packages/dsh-archify-projects/src/client/entry.tsx:17`（该文件模块里已不存在） | `modules/archify/module.json:16` |
| `skill.archify` | `packages/dsh-archify-projects/skills/archify/SKILL.md:2` | `modules/archify/skills/archify/SKILL.md:2` |
| `preset.archify-projects` | `packages/dsh-archify-projects/src/host/config.ts:64` | `modules/archify/src/host/presets.ts:46` |
| `preset.archify-projects-ask` | `packages/dsh-archify-projects/src/host/config.ts:65` | `modules/archify/src/host/presets.ts:48` |

（K13 baseline 的 archify 页 `plugin`/`source` 仍指旧包 `entry.tsx:50`，与 `BLOCKED.md §4` 一致；删旧包时同样要改到 `modules/archify/module.json`。）

**已核过、不算问题的两点**

- **合入后的 `pnpm-lock.yaml` 丢了 `modules/archify: {}` importer**（`git diff ba802fb^2 ba802fb -- pnpm-lock.yaml` 显示是合并时取了主线版）。我实测 `pnpm install --frozen-lockfile --offline` 在合入态 exit=0、pnpm 报 up to date；该模块零依赖、没人 import `@dsh-harness/mod-archify`，不需要处理。
- **`dsh-harness:verify` 的 30 条、`kernel.test.mjs` / `bundle.test.mjs` 的清单断言都没被 AR1 改**（`git diff 858f5a2..369ed83 -- tools/harness-manifest packages/dsh-harness/test/kernel.test.mjs` 为空）；这两处现在都是从 `generated/modules.ts` 推导的，新增模块自动覆盖，所以 M2-RULES 里「要同步改」的两处在 AR1 上不需要动，AR1 也没动。

---

## 二、逐项探测（我要查的 7 条）

### 1. 搬迁保真：旧包 217 ↔ 模块 225+8

- **文件与用例逐条对得上**：旧包 16 个 `<x>.test.ts(x)` 文件全部在模块里（只多 `tests/unit/presets.test.ts`）；静态抽 `test()/it()` 标题 217 条，**217 条全部在模块对应文件里出现**（0 条丢失、0 条改名）；实际运行 225 = 217 共享 + 8 preset，加 8 条 node 结构 = 233（与主会话确认一致，我复跑一致）。
- **逐文件条数**（模块运行输出；旧包共享文件同数——`tests/` 的 5 处差异只加了类型字段，见下）：`page.test.tsx 14`、`locale.test.ts 8`、`integration/runner 10`、`integration/subagent 8`、`components 3`、`git 21`、`http 14`、`models 7`、`policy 10`、`routes 35`、`runner 15`、`settings 9`、`shared 38`、`skill-workspace 16`、`store 8`、`version 1`（=217）；`presets 8`（新增）。
- **旧包测试文件 vs 模块测试文件逐个 diff**：只有 5 处改动，且**没有一条断言被放宽**——
  - `component/page.test.tsx`、`unit/routes.test.ts`：给 `QaEntry` 字面量补 `status:'done', todos:[], usage:null`（类型必填字段）；
  - `unit/runner.test.ts`、`unit/shared.test.ts`：给 `RunRecord` 字面量补 `diagramIds:[], todos:[], usage:null`；
  - `integration/subagent.test.ts:165`：`started.sessionId.startsWith` → `started.sessionId?.startsWith`（`undefined?.startsWith` 仍是 falsy，`toBe(true)` 仍红）；
  - `unit/routes.test.ts:184`：`readFile(path.join(repo), 'nope')` → `readFile(path.join(repo, 'nope'))`（修笔误；两种写法都 reject，断言 `rejects.toThrow()` 不变）。
  - `tests/support/*` 逐字节未改。
- **源码**：旧包 `src/` 25 个文件里 9 个有差异（`api.ts`、`locale.ts`、`page.tsx`、`styles.ts`、`archify-skill.ts`、`config.ts`、`index.ts`、`settings.ts`、`store.ts`），`entry.tsx` 被 `install.ts`/`ArchifyPage.tsx`/`i18n.ts`/`messages-*.ts` 替换，`presets.ts` 新增（模块 `src/` 共 30 个文件）；其余 15 个文件逐字节同。差异都是接线（kernel `resolveDshHome`/`readJsonFile`/`writeJsonFile`、`agentPresets.register`、`globalThis.__dshArchifyTranslate`、`data-harness-page` 标记、`bundledSkillRoot` 回退）或类型适配（`exactOptionalPropertyTypes`）。
- **文案**：zh/en 两张表抽块比对**逐字节一致**（6038/8951 字节）；`LOCALE_NS` 不变；`locale/zh.json`、`locale/en.json` 一致。
- **skills**：106 个文件逐文件一致；4 个生成物存储键出现次数旧/新相同（`archify-theme` 2/2、`archify-motion` 1/1、`archify-rail-collapsed` 1/1、`archify-rail-placement` 1/1）。
- **冻结面逐项**：路由前缀 `protocol.ts:19`；数据目录 `config.ts:64` 仍 `path.join(dshHome(), 'dsh-archify-projects')`（`dshHome()` 现在走 kernel `resolveDshHome` 再 `path.resolve`，数据目录字符串不变；行为缺口见 L3）；preset id `presets.ts:46/48` 常量 + 定义；页面 `module.json`（key `archify-projects`、label「架构建模」、order 16）；skill `skills/archify/SKILL.md` frontmatter；样式 `data-plugin='dsh-archify-projects'`；生成物 `modules.ts`/`cordis.patch.yml` 与清单一致（`manifest:check ok`）。
- **页面标签本地化没丢**：旧包用 `t('panel.title')`（zh 架构建模 / en Archify）；新链路走 `dsh-harness:pages` 的 `page.archify-projects.title`（`libs/kernel/src/locale.ts:45` = 架构建模 / Archify），与旧值一致。
- **preset 声明**：与旧 `cordis.patch.yml` 逐项对照（id、name、description、order 20/21、8/6 个插件行、`applyPatch:false`/`readImage:false`、`sampleOverCapGlobResults:true`、`allowParallelInProgress:false`、`disabled` 按 `process.platform`、`providerName`、`includeDefaultRoots:false`、`bundledSkillDir` 指向模块 `skills/`）一致；旧包共存时 `list()` 查重跳过、注册抛错只 warn（`presets.test.ts` 8 条真调函数覆盖）。

### 2. 删两个依赖 + 模块零依赖对不对

- `@testing-library/dom`、`@types/react-dom`：旧包 `src/`、`tests/`、`tsconfig*.json`、`vitest.config.ts`、`eslint.config.js` **零直接引用**（grep 只有 `package.json:83/87` 自己；仓库里另一处 `@types/react-dom` 是 `apps/panel/package.json:23`，与本包无关）。判断：**确实没用**。
- 但两行**还在旧包 `package.json`**（地界只读）→ 见 L6。
- **模块 package.json 零依赖现在能跑，依赖解析链是**：`vitest` ← 根 `devDependencies`（`package.json:49`）；`jsdom`、`@testing-library/react`、`@vitest/coverage-v8` ← **只有 `packages/dsh-archify-projects/package.json`**（`nodeLinker: hoisted`，落到根 `node_modules/` 真目录）；`@types/node`、`@types/react`、`react`、`react-dom` ← 旧包 + `apps/mobile`/`apps/panel`。所以「零依赖」**现在对、M4 删旧包后不对** → 见 L2（实测 verify 红）。

### 3. 测试真假

- **skip/todo/only**：模块 `tests/`、`test/`、`vitest.config.ts` 和旧包 `tests/` 里 `.skip`/`.todo`/`.only`/`xit`/`xdescribe` **均 0 命中**；运行输出 `ℹ skipped 0`、vitest `225 passed (225)` 无 skipped。
- **vitest 配置只为本模块**：`modules/archify/vitest.config.ts` 与旧包 `packages/dsh-archify-projects/vitest.config.ts` **逐字节相同**（阈值 lines 70 / branches 60 / functions 70，git/store/prompt 三条收紧值、exclude、include 都没动）；只被 `mod-archify:test`（cwd=模块根）使用；根 `vitest.config.ts` 的 `projects` 仍只收 `packages/*/vitest.config.ts`，不会把模块测试重复收集或漏掉。`test/*.mjs` 只被 `node --test test` 跑。**没有偷偷放宽阈值或排除用例。**
- **结构测试是「源码形状」断言**（`archify.module.test.mjs` 5 条、`archify.host.test.mjs` 3 条）：读 `module.json`、生成物、`protocol.ts` 字符串、`config.ts` 正则、`presets.ts` 字符串、文件存在。它不触发运行时行为，文件里也写明是「契约」；preset 的真行为由 `presets.test.ts` 8 条覆盖。判断：不是假检查，但「数据目录」只到形状层面（L3），`install.ts` 也只有源码 grep。
- **反向验证（我自己重做，没复用开发的两段）**：
  - **A** 改坏数据目录字面量 `'dsh-archify-projects'` → `'-BROKEN'`：`mod-archify:verify` exit=1，`✖ 冻结标识（contract-guard）值不变… AssertionError: 数据目录必须仍是 $DSH_HOME/dsh-archify-projects（旧台账/产物要能原样读）`；还原。
  - **B** 删掉问答 preset 的 `tool-todo` 行（行为）：exit=1，`FAIL tests/unit/presets.test.ts > … 只读问答 preset 没有 shell / 写工具… AssertionError: expected [ '@deepseek-ai/dsh-persona', …(4) ] to deeply equal […(5) ]`、`Tests 1 failed | 224 passed`；还原。
  - **C** 改坏 `dshHome()` 解析行为（保留字面量）：**233 条仍全绿**（gap，L3）；加行为探针后红→还原绿；删除探针、还原文件后 `225+8` 绿。
  - 开发自己的两段红日志我也核过是真红（`worklog/ar1/evidence/reverse-red-{route,data-dir}.log` 有 `AssertionError` 与 `ℹ fail 1`），不是只贴退出码。

### 4. 隔离 DSH（我的 13209，只装 `dsh-harness`）

脚本 `check/iso-check.mjs`（检查方自写）：开头无条件 `DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/chk-ar1/iso/home` 并让子进程回报校验、拒绝非隔离；stage 从合入态副本构建 `dsh-harness`；`dsh plugin --profile web add` 只装 `dsh-harness`。实测输出（`check/evidence/last-run.txt` §5）：

```
[iso] PASS bundles=["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app","dsh-harness"]（无 dsh-archify-projects）
[iso] PASS DSH 已起于 127.0.0.1:13209；/proc/<pid>/environ DSH_HOME=…/chk-ar1/iso/home
[iso] PASS 驾驶舱标签=["设计系统","架构建模","插件更新","Memory"]
[iso] PASS 点开前块=0；点开后 client.ArchifyPage=1；页面块请求=[…client.DesignSystemPage.js…, …client.ArchifyPage.js…]
[iso] PASS health=200 workspacePath=…/chk-ar1/iso/home/dsh-archify-projects/workspace skillPath=…/modules/archify/skills/archify
[iso] PASS registry activeModules=["archify","context-domains","distribution","memory","shell"]；harness-archify.active=true
[iso] PASS 数据目录在隔离 DSH_HOME：…/iso/home/dsh-archify-projects（workspace 存在）
[iso] PASS consoleErrors=0 pageErrors=0 failedResponses=0 requestFailures=0
[iso] PASS 清理完成：DSH 已停止、端口 13209 空闲、隔离目录已删除
```

补充：`health` 还核了 `name=dsh-archify-projects`、`version=0.2.3`、`presetId=archify-projects`；页面是模块清单 + `require.async` 按需块来的（点开前 0 次、点开后恰好 1 次）；失败响应 / 请求失败 / 控制台 error / 未捕获异常都断言为 0。证据完整 JSON：`check/evidence/iso-check.json`。

### 5. 构建 / 门禁（合入态副本里我自己跑）

| 命令 | exit | 关键输出 |
| --- | --- | --- |
| `pnpm -s nx run mod-archify:verify --skip-nx-cache` | 0 | `ℹ tests 8 / pass 8 / fail 0`；`Test Files 17 passed (17)`；`Tests 225 passed (225)`；typecheck ok |
| `pnpm -s nx run dsh-archify-projects:verify --skip-nx-cache` | 0 | `Test Files 16 passed (16)`；`Tests 217 passed (217)` |
| `pnpm -s nx run dsh-harness:verify --skip-nx-cache` | 0 | `ℹ tests 30 / pass 30 / fail 0` |
| `pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache` | 0 | `harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）` |
| `pnpm -s nx run dsh-harness:build --skip-nx-cache` | 0 | `harness build ok: lib/index.js + 6 个模块行入口；… 块 client.ArchifyPage.js, client.DesignSystemPage.js, client.MemoryPage.js, client.PluginUpdaterPage.js；页面 4 个，require.async 4 处`；`dist/client.js` 里确有 `require.async("./client.ArchifyPage.js")` |
| `node libs/dsh-api/scripts/inventory.mjs --check` | 0 | `inventory:check ok`（141 uses / 50 names；roots=packages,modules,libs；数字随主线合入变） |
| `pnpm -s nx run workspace-tools:deps --skip-nx-cache` | 0 | `✔ no dependency violations found`（合入态 1697 modules / 6770 deps；数字随主线合入变） |
| `pnpm -s nx run contract-guard:verify --skip-nx-cache` | 0 | `contract-guard: 不可变 41 条（失败 0 条），允许变更 14 条，随 M4 搬走 8 条 → PASS` |
| `pnpm -s nx run mod-archify:lint:design --skip-nx-cache` | 0 | `{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0,…}` |
| `node tools/design/cli.mjs baseline --check` / `tokens.mjs audit` | 0/0 | `基线 0 条；当前 0 条；无变化` / `Token 审计通过` |
| `pnpm exec eslint modules` | 0 | 无输出 |
| `pnpm -s agent:verify` | 0 | `7/7 道门禁通过；12 个包 1409 个测试（fail=0, skipped=0）`；`mod-archify  — tests=233 · 基线 233`；基线 JSON 一致 |

（同一套命令在合入态还是 `d3530c3`「11 包 1362」时我也跑过一遍，全绿、`mod-archify 233`；主线后来涨到 12 包 1409 是别的模块加入，与 AR1 无关。）

### 6. 大文件与设计

- **>400 行的 src 文件 4 个，全部与旧包逐行同长（纯搬移）**：`host/runner.ts 1313`、`client/page.tsx 1246`、`host/routes.ts 933`、`client/components.tsx 521`。本轮只把 `locale.ts`(420) 拆成 `locale.ts 20` + `messages-zh.ts 202` + `messages-en.ts 213`，没有拆其它。
- >400 行的**测试**文件 3 个（`routes.test.ts 547` 旧 541、`shared.test.ts 544` 旧 538、`page.test.tsx 461` 旧 458）：只是上面那些类型字段补齐多了几行，不是新测试堆出来的。
- **设计 lint 确实扫到模块 client，不是空跑**：`lint --project modules/archify --json` 的 `files` 列出 `modules/archify/src/client/` 下 **11 个文件**（含 `ArchifyPage.tsx`、`page.tsx`、`styles.ts`、`messages-*.ts`），`total: 0`。`design baseline --check` / `tokens audit` 也过。扫描面来自 `modules/<id>/src/client/**`（`tools/design/cli.mjs:21`）。
- **`skills/` 未进发布 `files` 的缺口仍在**（`files: ["lib","dist","cordis.patch.yml","README.md"]`；`npm pack --dry-run` 32 个文件、`skills` 0 个）→ 后果见 L5。

### 7. 地界与残留

- AR1 提交 `858f5a2..369ed83` 只动：`modules/archify/**`、`docs/plan/worklog/ar1/**`、`libs/dsh-api/{api-inventory.json,dsh-api.md}`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts,test/entry.test.mjs}`、`pnpm-lock.yaml`。都在 AR1 地界内；`entry.test.mjs` 那 1 行是 lead 授权的 `.find` → `.filter().flatMap()`（期望页面集不变，不是放宽；`BLOCKED.md #1` 写了）。
- 旧包 `packages/dsh-archify-projects/**` 一行未改（`git diff --name-only 858f5a2..369ed83 -- packages/dsh-archify-projects` 为空）。
- AR1 工作树 `git status --porcelain` 在本次检查新增 `docs/plan/checks/ar1/**` 之前为空。
- 我的端口/进程：最后一次运行后 `ss -ltnp | grep :13209` 空；没有 `iso-check.mjs`/`dsh --port 13209` 残留；测试起的每个 DSH 都在 `finally` 里 SIGTERM→等待→（必要时）SIGKILL，并断言端口释放。
- 开发自己的 `/home/xirizhi/work/tmp/2026-12-23/iso-ar1` 不存在、13207 空、无 `iso-ar1` 进程（核过）；我没有碰过别人的临时目录与 `~/.dsh`（全程 `DSH_HOME` 隔离、未读写 `~/.dsh`）。

---

## 三、每个包都要做的三件事

1. **读脚本找假检查**：`test/*.mjs` 是源码/清单契约（明文说明，非假检查）；`tests/**` 225 条都真调函数/路由/临时目录/React 渲染，没有只 `assert.ok(x)` 放过的；`tests/support/http.ts` 真造 Request/Response 驱动 dispatcher；无 `|| true`、无写死输出；`check/run-check.sh` 的门禁断言全部匹配真实输出串（不是只看 exit code）。
2. **对照任务书逐条**：AR1 验收 1–5 全部有实测证据（见 §5、§4、§3）；第 4 条「删两个未用依赖」只闭合一半（L6）；其余通过。
3. **分包探测**（本轮指定 7 条）：见 §二；新增发现 5 条（L1–L5），另有 1 条半闭合（L6）。

**另一个观察（不是 AR1 的问题，供参考）**：我检查期间 `refactor/harness` 从 1362 推进到 1409（`mod-distribution` 47、SH5 第二轮），`mod-archify` 的 233 与旧包 217 都没变；后续给别的包做检查时，硬编码「几包/几测试」的断言会因为主线推进变红，建议按 `mod-<x>` 与基线 json 对齐即可。

---

## 四、给主会话的建议（每条一句）

1. **删旧包（M4）前先搬测试工具链**：把 `@testing-library/react`（以及显式 `jsdom`/`@vitest/coverage-v8`、`@types/node`、`@types/react`、`react`）放到根 devDependencies 或 `modules/archify/package.json`，不然删旧包 + clean install 后 `mod-archify:verify` 直接红（实测 17 个 vitest 文件挂、tsc TS2307）。
2. **删旧包时按 10 条改 contract-guard 的 `source`**（见 §一迁移表），并同步 K13 baseline 的 archify 页 `plugin`/`source`；`BLOCKED.md §4` 的「8 条」是笔误、顺带改一下。
3. **让 `modules/archify/README.md` 与 `AGENTS.md` 与实现对齐**（页面 key `archify-projects`、数据目录 `$DSH_HOME/dsh-archify-projects/`、删掉不存在的 `/api/harness/archify/info` 与 `resolveModuleDataDir`、补 vitest 225 条；`modules/shell/README.md` 是现成样板）。
4. **给数据目录补一条行为断言**（`resolveConfig(undefined, [])` 的默认 `dataDir` 应等于 `$DSH_HOME/dsh-archify-projects`），或在 kernel 层给 `resolveDshHome` 补 `DSH_HOME` 空/空白/相对路径的测试——现在 `dshHome()` 改错路径 233 条仍全绿。
5. **发布层修 `files`/skills**：`modules/*/skills` 随 `dsh-harness` tarball 走（或复制进 `lib/`），否则 npm 安装后两个 archify preset 根本不注册（不是只缺 skill）。
6. **旧包 `package.json:83/87` 两行在删包时一并删**，闭合「删两个未用依赖」；`@testing-library/dom` 由 RTL peer 自动装，删了不影响。
7. 以后交接别再把「`modules/archify` 骨架」的默认值当真：模块清单/代码是事实，`AGENTS.md:20-33` 那张表过期了。

---

## 五、证据与复跑

- 复跑：`bash docs/plan/checks/ar1/check/run-check.sh`（从零：删临时目录也能跑；42 PASS / 0 FAIL / 5 GAP）。
- 我在这次检查里新增/修改的只有：`docs/plan/checks/ar1/CHECK.md`、`docs/plan/checks/ar1/check/{run-check.sh,parity-probe.mjs,iso-check.mjs}`、`docs/plan/checks/ar1/check/evidence/**`。
- 证据文件：`check/evidence/last-run.txt`（最后运行完整输出）、`check/evidence/parity-probe.txt`、`check/evidence/iso-check.json`、`check/evidence/git.txt`、`check/evidence/*.txt`（各门禁原始输出、M4 预演、反向红绿）、`check/evidence/iso-check.txt`。
- 端口与进程：最后运行末尾 `PASS 端口 13209 / 13207 空闲`、`PASS 没有检查起过的 DSH/检查脚本残留进程`。
