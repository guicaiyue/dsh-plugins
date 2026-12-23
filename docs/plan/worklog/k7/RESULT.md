# K7 结果：三条 agent 入口命令

- 工作树：`/home/xirizhi/work/worktrees/dsh-plugins/k7`，分支 `wp/k7`
- 实现提交：`6f6b583`（`feat(K7): 三条 agent 入口命令 context / impact / verify`）
- 结果提交：本文件所在提交（`git log --oneline -2` 可见）
- 只改了允许的路径：`tools/agent/**`（新增）、根 `package.json`（只加 3 条 scripts）、
  `.github/workflows/verify.yml`、`docs/plan/worklog/k7/**`。`tools/project.json` **未改**
  （agent 自己的 Nx 项目挂在 `tools/agent/project.json`，与 `tools/contract-guard/` 的既有做法一致）。

## 交付了什么

| 文件 | 作用 |
| --- | --- |
| `tools/agent/cli.mjs` | 统一入口：`context` / `impact` / `verify`，参数解析、退出码、`--json` |
| `tools/agent/lib/imports.mjs` | 自建 import 图：抽说明符（import / re-export / 动态 import / require）+ 解析到仓库内文件（扩展名补全、`.js`→`.ts`、目录 index、workspace 包名）+ 反向影响面 |
| `tools/agent/lib/search.mjs` | 文本引用：`rg` 优先，无 rg 退回 Node 扫同一份文件清单；三档匹配强度（path / relative / basename） |
| `tools/agent/lib/context.mjs` | `agent:context` 的六类答案 |
| `tools/agent/lib/impact.mjs` | `agent:impact`：影响面、受影响项目/测试、跨项目模块边界 |
| `tools/agent/lib/summary.mjs` | **真解析** `nx run-many -t verify` 输出（node --test / vitest / jest）+ 与基线比对 |
| `tools/agent/lib/verify.mjs` | 7 道门禁编排与结论 |
| `tools/agent/lib/{repo,files,projects,target,identifiers,docs,boundaries,gitnexus,result}.mjs` | 路径/文件枚举/项目地图/目标解析/契约清单/文档发现/边界规则/GitNexus 降级/输出形状 |
| `tools/agent/test/{summary,imports,identifiers,docs}.test.mjs` | 26 条自测（三种测试器汇总解析、基线五个分支、import 图解析、标识最长匹配、skill 发现） |
| `tools/agent/README.md` | 口径、基线规则（多了放行并提示可更新、少了才红）、GitNexus 降级、反向验证做法 |
| 根 `package.json` | 只加 `agent:context` / `agent:impact` / `agent:verify` 三条脚本，已有 scripts 未动 |
| `.github/workflows/verify.yml` | 「跑包」两步改成 `pnpm agent:verify`（PR 带 `--affected`），其余项目 verify 与 pack-check 的 nx 步骤保留 |

三条命令共用 `{ ok, summary, items, errors }`，`--json` 只打印该 JSON（`pnpm --silent agent:context <路径> --json | jq` 可直接接管道）。

## 验收 1：三条命令各跑一次

### `pnpm agent:context packages/dsh-cockpit/client.js`（exit 0）

```
$ node tools/agent/cli.mjs context packages/dsh-cockpit/client.js
agent:context packages/dsh-cockpit/client.js → OK
摘要: packages/dsh-cockpit/client.js；属于 Nx 项目 dsh-cockpit；3 个相关测试；0 个 import 方；3 处文本引用；3 条对外标识；3 篇文档 / 0 个 skill；GitNexus not-indexed（符号/流程写 null）

  project      dsh-cockpit  — packages/dsh-cockpit · tags: type:plugin, stack:javascript
  test         packages/dsh-cockpit/test/console.test.mjs  — via reference
  test         packages/dsh-cockpit/test/pages.test.mjs  — via reference
  test         tools/design/test/extract.test.mjs  — via reference
  reference    packages/dsh-cockpit/test/console.test.mjs  — matchedOn=basename
  reference    packages/dsh-cockpit/test/pages.test.mjs  — matchedOn=basename
  reference    tools/design/test/extract.test.mjs  — matchedOn=path
  note         [info] 跨项目同名提及 40 个未计入  — apps/panel/src/Console.tsx, apps/panel/src/lib/api.ts, …
  identifier   storage.cockpit.active  — declaration · localstorage-key · dsh-cockpit:active
  identifier   sidebar.panel.cockpit  — declaration · sidebar-panel-id · cockpit
  identifier   package.dsh-cockpit  — usage · npm-package-name · dsh-cockpit
  doc          packages/dsh-cockpit/README.md  — project-doc
  doc          packages/dsh-cockpit/AGENTS.md  — project-doc
  doc          packages/dsh-cockpit/docs/DETAIL.md  — project-doc
  gitnexus     [unavailable] null  — GitNexus 查不到（not-indexed）：符号与流程写 null
```

### `pnpm agent:impact packages/dsh-context-domains/lib/paths.js`（exit 0）

```
$ node tools/agent/cli.mjs impact packages/dsh-context-domains/lib/paths.js
agent:impact packages/dsh-context-domains/lib/paths.js → OK
摘要: packages/dsh-context-domains/lib/paths.js；影响面 8 个文件（maxDepth=3）；1 个 Nx 项目；4 个测试文件；0 条跨项目边界；GitNexus 写 null（退回 import 图）

  target       [info] packages/dsh-context-domains/lib/paths.js  — 文件；影响面按 import 图反向扩散，maxDepth=3
  gitnexus     [unavailable] null  — GitNexus 不可用（not-indexed）：影响面退回 import 图，GitNexus 字段写 null
  impacted     packages/dsh-context-domains/lib/runtime.js  — depth=1 · import 了 packages/dsh-context-domains/lib/paths.js（'./paths.js'）
  impacted     packages/dsh-context-domains/lib/skills.js  — depth=1 · import 了 packages/dsh-context-domains/lib/paths.js（'./paths.js'）
  impacted     packages/dsh-context-domains/test/store-version.test.js  — depth=1 · import 了 packages/dsh-context-domains/lib/paths.js（'../lib/paths.js'）
  impacted     packages/dsh-context-domains/index.js  — depth=2 · import 了 …/lib/runtime.js（'./lib/runtime.js'）
  impacted     packages/dsh-context-domains/lib/http.js  — depth=2 · import 了 …/lib/skills.js（'./skills.js'）
  impacted     packages/dsh-context-domains/test/skills.test.js  — depth=2 · import 了 …/lib/skills.js（'../lib/skills.js'）
  impacted     packages/dsh-context-domains/test/_http-harness.js  — depth=3 · import 了 …/lib/http.js（'../lib/http.js'）
  impacted     packages/dsh-context-domains/test/http-auth.test.js  — depth=3 · import 了 …/lib/http.js（'../lib/http.js'）
  project      dsh-context-domains  — packages/dsh-context-domains · tags: type:plugin, stack:javascript · 影响面内 8 个文件
  test         packages/dsh-context-domains/test/store-version.test.js  — depth=1 · …
  test         packages/dsh-context-domains/test/skills.test.js  — depth=2 · …
  test         packages/dsh-context-domains/test/_http-harness.js  — depth=3 · …
  test         packages/dsh-context-domains/test/http-auth.test.js  — depth=3 · …
```

边界判定也验过（`packages/devtools/src/repo-root.mjs`）：`dsh-mobile-plugin → devtools` 判 `允许：type:plugin 只允许依赖 type:shared`，
`devtools → dsh-mobile-plugin` 判 `[warn] 越界：type:shared 只允许依赖 type:shared`（这是兼容层守卫测试用
`eslint-disable` 豁免的那条 import，所以 impact 只 `warn` 不 `fail`，真正的拦截在 `workspace-tools:boundaries`）。

### `pnpm agent:verify`（exit 0）

```
$ node tools/agent/cli.mjs verify
agent:verify → OK
摘要: 7/7 道门禁通过；8 个包 902 个测试（fail=0, skipped=0）

  gate         agent:selftest  — exit=0 · tests=16 fail=0 skipped=0 · 0.2s
  gate         workspace-tools:boundaries  — exit=0 · 0.7s
  gate         workspace-tools:dsh-compat  — exit=0 · 0.4s
  gate         workspace-tools:selftest  — exit=0 · 0.3s
  gate         workspace-tools:mobile-runtime  — exit=0 · 0.3s
  gate         contract-guard:verify  — exit=0 · 0.8s
  gate         nx-verify  — exit=0 · 8 个包 · 902 tests / 0 fail / 0 skip / 0 todo / 0 cancelled · 0.3s
  package      dsh-archify-projects  — tests=217 · 基线 217
  package      dsh-cockpit  — tests=15 · 基线 4，+11（基线可更新）
  package      dsh-context-domains  — tests=83 · 基线 39，+44（基线可更新）
  package      dsh-credentials-vaultwarden  — tests=110 · 基线 110
  package      dsh-design-system  — tests=14 · 基线 6，+8（基线可更新）
  package      dsh-horon  — tests=360 · 基线 0，+360（基线可更新）
  package      dsh-leftpanel  — tests=69 · 基线 49，+20（基线可更新）
  package      dsh-plugin-updater  — tests=34 · 基线 14，+20（基线可更新）
  baseline     [info] tools/baseline/verify-baseline.json  — 当前实际合计 902 · 基线文件记的是 439 · 6 个包实际数大于基线（dsh-cockpit 4→15、dsh-context-domains 39→83、dsh-design-system 6→14、dsh-horon 0→360、dsh-leftpanel 49→69、dsh-plugin-updater 14→34） · 数字只许长不许退：比基线多即通过，基线 JSON 可另行重录（node tools/baseline/record.mjs，归 K1 地界）
```

`--affected` 模式也验过（PR CI 走这条）：

```
$ pnpm agent:verify --affected --base=4482d4e --head=HEAD
  gate         [info] nx-verify  — affected 模式：18 个受影响项目，其中 8/8 个在验证范围内
  gate         nx-verify  — exit=0 · 8 个包 · 902 tests / 0 fail / 0 skip / 0 todo / 0 cancelled
EXIT=0
```

**为什么默认只跑基线八包**：`packages/devtools/test/devtools.test.mjs:28` 断言仓库根目录名以
`dsh-plugins` 结尾，在任何 git worktree 里都红（既有问题，详见 `BLOCKED.md`）。把既有问题算进 K7 门禁
会让 `pnpm agent:verify` 在所有工作树里恒红。全仓库范围保留在 `--all-projects`，CI 里仍由
`nx ... -t verify pack-check` 步骤覆盖，没有丢门禁。

## 验收 2：输出与手工 `rg` 对得上

**(a) 相关测试 / 文本引用**——`agent:context` 列了 3 个引用文件，其中同项目内 2 个测试：

```bash
$ rg -l 'client\.js' packages/dsh-cockpit --glob '*.{js,mjs,cjs,jsx,ts,tsx}' | sort
packages/dsh-cockpit/test/console.test.mjs
packages/dsh-cockpit/test/pages.test.mjs
```

→ 与 `agent:context` 的 `reference … matchedOn=basename` 两条**逐字一致**。
第三个 `tools/design/test/extract.test.mjs` 是 `matchedOn=path`（正文含 `packages/dsh-cockpit/client.js`）：

```bash
$ rg -l 'packages/dsh-cockpit/client\.js' tools packages apps -g '*.{js,mjs,cjs,jsx,ts,tsx}'
tools/design/test/extract.test.mjs
```

（不加 `-g` 时还会命中 `tools/agent/README.md`、`tools/contract-guard/identifiers.json` 之类的 markdown/JSON；
`agent:context` 的引用搜索按设计只扫源码扩展名，与上面这条命令口径相同。）

`note` 里被丢掉的 40 个是跨项目**同名**提及（别的包也有 `client.js`），规则写进 README：
`basename` 只在同一 Nx 项目内采信，跨项目只认能解析到它的路径。

**(b) import 方**——`agent:context packages/dsh-context-domains/lib/paths.js` 报 3 个 importer：

```bash
$ rg -n "from '[^']*paths\.js'" packages/dsh-context-domains | sort
packages/dsh-context-domains/lib/runtime.js:6:import { stateFile, dataDir } from './paths.js'
packages/dsh-context-domains/lib/skills.js:9:import { dataDir, dshHome } from './paths.js'
packages/dsh-context-domains/test/store-version.test.js:17:import { dataDir, dshHome, stateFile } from '../lib/paths.js'
```

→ 3 个文件、3 条边、方向与说明符**完全一致**（`runtime.js` / `skills.js` / `store-version.test.js`）。

`client.js` 的 0 个 import 方也是真的：`rg -n "from '[^']*client\.(js|mjs|cjs)'" packages …` 只命中
`vault-client.js` 那两条（另一个文件），没有任何边指向 `dsh-cockpit/client.js`；它是被 DSH 直接加载的
client 入口，所以「相关测试」靠的是文本引用而不是 import 边。

**(c) 对外标识**——3 条都来自 `tools/contract-guard/identifiers.json`。其中 2 条是 `declaration`
（清单里的 `source.file` 就是这个文件）：

```bash
$ node -e "const j=require('./tools/contract-guard/identifiers.json'); for (const g of ['immutable','mutable','m4Relocate']) for (const e of j[g]) if (e.source?.file==='packages/dsh-cockpit/client.js') console.log(g, e.id, e.value)"
immutable storage.cockpit.active dsh-cockpit:active
immutable sidebar.panel.cockpit cockpit
```

第三条 `package.dsh-cockpit` 属 `mutable` 组，声明在 `packages/dsh-cockpit/package.json:2`，
`match` 是 `['\"]dsh-cockpit['\"]`——它在 `client.js` 里被**用到**，所以 `agent:context` 标成 `usage`
而不是 `declaration`（两种角色分开报，改契约值和改使用点不是一件事）。

## 验收 3：反向验证（副本里删测试文件 → 红 → 改回绿）

副本 `/tmp/k7-reverse`：`git ls-files` 搬已跟踪文件 + 补 `tools/agent`，`node_modules` 先软链后已摘除，
**本工作树没有被改**（`git status` 见文末）。

**绿（删之前）**：`node tools/agent/cli.mjs verify` → `EXIT=0`，`8 个包 902 个测试`。

**红（删掉 `packages/dsh-archify-projects/tests/unit/git.test.ts`）**：

```
$ rm packages/dsh-archify-projects/tests/unit/git.test.ts
$ node tools/agent/cli.mjs verify ; echo EXIT=$?
EXIT=1

  gate         [fail] nx-verify  — exit=1 · 8 个包 · 881 tests / 0 fail / 0 skip / 0 todo / 0 cancelled · 4.8s
  package      [fail] dsh-archify-projects  — tests=196 · 基线 217，-21（掉了）
  package      dsh-cockpit  — tests=15 · 基线 4，+11（基线可更新）
  …
  package      dsh-plugin-updater  — tests=34 · 基线 14，+20（基线可更新）

错误:
  - [baseline-regression] (nx-verify) dsh-archify-projects: 测试数 196 < 基线期望 217（少了 21 个）
```

**改回绿**：

```
$ cp …/git.test.ts packages/dsh-archify-projects/tests/unit/git.test.ts
$ node tools/agent/cli.mjs verify ; echo EXIT=$?
EXIT=0
agent:verify → OK
摘要: 7/7 道门禁通过；8 个包 902 个测试（fail=0, skipped=0）
  package      dsh-archify-projects  — tests=217 · 基线 217
```

（选 archify 是因为它的实际数 217 == 基线 217，删一个文件立刻掉到基线下。cockpit 等六个包的实际数
高于 439 那份旧基线，按 lead 交代的口径「实际 > 期望即通过」，删它们不会红——这正是 `baseline` item
提示「基线可更新」的原因。）

## 验收 4：`agent:verify` 真解析测试汇总（全量 skip 必红）

副本里把 `packages/dsh-cockpit/test/console.test.mjs` 的 4 条 `test(` 全改成 `test.skip(`：

```
$ grep -c '^test.skip(' packages/dsh-cockpit/test/console.test.mjs
4
$ pnpm -s nx run dsh-cockpit:verify ; echo 退出码=$?
ℹ tests 15
ℹ pass 11
ℹ fail 0
ℹ skipped 4
ℹ todo 0
 NX   Successfully ran target verify for project dsh-cockpit and 4 tasks it depends on
退出码=0                      ← nx 只看退出码会放行
```

```
$ node tools/agent/cli.mjs verify ; echo EXIT=$?
EXIT=1

  gate         [fail] nx-verify  — exit=0 · 8 个包 · 902 tests / 0 fail / 4 skip / 0 todo / 0 cancelled · 0.3s
  package      [fail] dsh-cockpit  — tests=15 · 基线 4，+11（基线可更新） · skipped=4

错误:
  - [tests-skipped] (nx-verify) dsh-cockpit: 4 个测试被 skip（tests=15）
```

改回后 `EXIT=0`（见 `/tmp/k7-rev-green3.log`）。

## 第二轮：检查报告（`docs/plan/checks/k7/CHECK.md`）之后的修补

检查报告的 6 条限定条件里，除「基线重录」（`tools/baseline/` 归 K1、主会话在 M1 收尾时做）外全部修完。

| 提交 | 内容 |
| --- | --- |
| `2ec6e07` | `verify-target-missing` 硬失败、`verify-empty`、`baseline-total-regression`、去掉 Nx 推断出的 `agent:verify`、`.dsh/skills` 发现、gitnexus 非 git 仓库、标识 usage 收紧、文档「还有 N 篇」、CI 缓存 key 补 `tools/agent/project.json` |
| `7aae176` | `tests=0` 一律 `verify-empty`（不看基线期望值：horon 旧基线记 0 也不放行） |
| 本提交 | 摘要一致性（挂在门禁上的错误也计入「未通过」）+ 工作记录 |

### 逐条对账

| 检查项 | 修法 | 实测 |
| --- | --- | --- |
| 限定条件 3 / GAP-3：基线包失去 `verify` 目标被静默跳过 | `projectsWithVerifyTarget()` 失败返回 `null` 而不是空集；基线范围内的包缺 target 直接 `verify-target-missing` 硬失败，不再 `[info] 已跳过` | 删 `dsh-leftpanel` 的 `scripts.verify` → **exit 1** |
| 限定条件 2 / GAP-2：期望 0 的包可静默消失 | 新增 `verify-empty`：**任何**范围内的包解析到 `tests=0` 就红（`tests>0` 是任务书验收口径，不看基线期望值）；再加 `baseline-total-regression`：整份基线范围都跑时合计 < 基线合计也红（`--affected` 子集不比合计） | `dsh-horon` 的 verify 换成 `node -e "process.exit(0)"` → **exit 1**（902→542） |
| 限定条件 4：Nx 把 `package.json` 的 `"verify"` 推断成 `agent:verify` 目标 | `tools/agent/package.json` 不再写 `scripts`（target 全部在 `project.json` 显式声明） | `nx show project agent --json` → `targets = test, context, impact, agent-verify`；`nx show projects --with-target verify` 里**没有** `agent` |
| 限定条件 6：`.dsh/skills` 被 `SKIP_DIR_NAMES` 跳过 | `docs.mjs` 新增 `findSkillFiles()`：认 `skills/<名字>/SKILL.md` 与 `.dsh/skills/<名字>/SKILL.md`，`.dsh` 下其它子目录仍不扫 | context-domains 目录 → `3 个 skill`（cdx-check / cdx-release / cdx-task） |
| 限定条件 7①：非 git 目录里 `gitnexus status` 被误判成「已索引」 | `gitnexus.mjs` 增认「当前目录不是 git 仓库」→ `not-a-git-repo`；summary 与 item 一致 | 无 `.git` 的副本 → `GitNexus not-a-git-repo（符号/流程写 null）` + item `[unavailable] null` |
| 限定条件 7②：`cockpit.page.context-domains` 的通用 `match` 误报 usage | `identifiersForFile` 改为「同一行只认匹配最长的标识」：`path.join(dshHome(env), 'context-domains')` 会被 `data.context-domains.dir` 的更具体匹配压掉 | `context packages/dsh-context-domains/lib/paths.js` → 只剩 1 条 `identifier data.context-domains.dir（declaration）` |
| 限定条件 7③：summary 说 11 篇文档、items 只印 10 条 | 超出 10 条时补一条 `note`：`…还有 N 篇文档未列出（共 M 篇）` | paths.js → `note …还有 1 篇文档未列出（共 11 篇）` |
| 限定条件 7④：README 说 targets 都 `cache:false`，推断出的 `verify` 是 `cache:true` | 推断目标已消失；README 改为「显式声明 4 个 target：`agent-verify`/`context`/`impact` 是 `cache:false`，`test`（自测）是 `cache:true`」并说明为什么 `package.json` 不写 `scripts` | `cache flags = test:true, context:false, impact:false, agent-verify:false`（与 README 一致） |
| 限定条件 5：`--all-projects` 归因不准 | 改写成「任何 checkout 都会红」：`remote-engine` 8 条预存 skip（缺仓库根 `lib/shared`）、`devtools` 目录名断言（worktree）、`dsh-mobile-plugin` 环境 skip 且级联 devtools | 见 `BLOCKED.md` §1 与 README「跑哪些包」 |
| 建议 4：给合计加兜底 | 见上 `baseline-total-regression` | 自测 `checkTotals` 用例覆盖 |
| 建议 2：`--all-projects` 把 `agent` 自己算进去 | `package.json` 去掉 `scripts` 后 `agent` 不再有 `verify` 目标，自然不在 scope 里 | `--with-target verify` 列表无 `agent` |

另一个顺手修掉的自相矛盾：`verify-target-missing` / `verify-empty` / `baseline-regression` 这些错误挂在
`nx-verify` 上（nx 退出码仍是 0），旧版 `summarizeVerify` 只数 gate item 的 fail，会出现
「7/7 道门禁通过」+ FAIL 的摘要。现在错误里的 gate 名也计入「未通过」，实测摘要是
`6/7 道门禁通过；…；未通过：nx-verify`。

### 实测（副本 `/tmp/k7-rev2`，用自己的一份 `node_modules`，不软链本工作树）

```
绿  $ node tools/agent/cli.mjs verify
    agent:verify → OK
    摘要: 7/7 道门禁通过；8 个包 902 个测试（fail=0, skipped=0）

红1 删 packages/dsh-leftpanel/package.json 的 scripts.verify
    $ node tools/agent/cli.mjs verify ; echo EXIT=$?
    EXIT=1
    agent:verify → FAIL
    摘要: 6/7 道门禁通过；8 个包 833 个测试（fail=0, skipped=0）；未通过：nx-verify
      package [fail] dsh-leftpanel — 没有 verify target（package.json 的 scripts.verify 被删或改名）：跑不出汇总，视为测试数掉了
    错误: [verify-target-missing] (nx-verify) dsh-leftpanel: 在验证范围内，但 Nx 找不到它的 verify target…

红2 把 packages/dsh-horon/package.json 的 scripts.verify 换成 node -e "process.exit(0)"
    EXIT=1
    摘要: 6/7 道门禁通过；8 个包 542 个测试（fail=0, skipped=0）；未通过：nx-verify
      package [fail] dsh-horon — tests=0 · 基线 0
    错误: [verify-empty] (nx-verify) dsh-horon: 没解析到任何测试汇总（tests=0）；验收口径要求每包 tests>0…

红3 删 packages/dsh-archify-projects/tests/unit/git.test.ts
    EXIT=1
    摘要: 6/7 道门禁通过；8 个包 881 个测试（fail=0, skipped=0）；未通过：nx-verify
      package [fail] dsh-archify-projects — tests=196 · 基线 217，-21（掉了）
    错误: [baseline-regression] (nx-verify) dsh-archify-projects: 测试数 196 < 基线期望 217（少了 21 个）

红4 把 packages/dsh-cockpit/test/console.test.mjs 的 4 条 test( 全改 test.skip(
    EXIT=1
    摘要: 6/7 道门禁通过；8 个包 902 个测试（fail=0, skipped=4）；未通过：nx-verify
      package [fail] dsh-cockpit — tests=15 · 基线 4，+11（基线可更新） · skipped=4
    错误: [tests-skipped] (nx-verify) dsh-cockpit: 4 个测试被 skip（tests=15）

绿  四份改动逐个还原后再次运行 → EXIT=0，8 个包 902
```

（红4 的 nx 直接跑 `pnpm -s nx run dsh-cockpit:verify` 退出码仍是 0、`ℹ skipped 4`——门禁不是只看退出码。

### 基线重录（未在 K7 做，写明顺序）

`tools/baseline/verify-baseline.json` 现在记 439，实际 902。要让八个包的棘轮全部咬住：

```bash
node tools/baseline/record.mjs      # K1 地界；清 Nx 缓存后真跑八包并重录 JSON（约 1–2 分钟）
pnpm agent:verify                   # 之后 leftpanel 69、cockpit 15… 少一个测试就红
```

`tools/agent/README.md` 的「与基线的比对规则」把这条写成了前置步骤；agent 里没有任何写死的期望数字
（`rg -n '\b902\b|\b439\b' tools/agent -g '*.mjs'` 无匹配）。

## 没做的事 / 已知限制

- `tools/project.json` 未改：agent 的 Nx 目标挂在 `tools/agent/project.json`（项目名 `agent`），
  target 叫 `agent-verify` / `context` / `impact` / `test`，且 `package.json` 不写 `scripts`
  （否则 Nx 会推断出 `verify` 目标，让根 `pnpm verify` 与 CI 把工具自己再跑一遍）。
- 设计系统那三道门（`lint:design` / design baseline / tokens audit）不在 `agent:verify` 里：
  K7 任务书列的门禁不含它们，CI 里仍是独立步骤。
- `agent:verify` 默认 nx 范围是基线八包；`--all-projects` 在当前仓库任何 checkout 都会红
  （`remote-engine` 8 条预存 skip、`devtools` 目录名断言、`dsh-mobile-plugin` 环境 skip +
  级联 devtools），只作手动全量体检，不进 CI。详见 `BLOCKED.md` §1。
- 基线重录前，六个包的棘轮只到 439 这个旧地板（见上）。
- `agent:impact <符号>` 的口径是「同名符号全仓取并集」（`dataDir` 在 horon / context-domains /
  archify 各有定义时会一起算），偏保守；README 已写明。
- `--json` 想直接接管道要用 `pnpm --silent`（`pnpm -s` 仍会打一行 `$ node …`）。

## 收尾

- 提交：`6f6b583` + `0e5fc8b`（第一轮）、`2ec6e07` + `7aae176` + 本提交（检查后修补）。
- 进程：起过的只有 `nx run-many` / `node --test` / `gitnexus status|context|query|impact`（都已退出）；
  k7 与副本的 Nx daemon 在收尾时停掉，副本 `/tmp/k7-rev2` 已删。
- `git status --porcelain | wc -l` 的结果见最后一条消息（提交后应为 0）。
