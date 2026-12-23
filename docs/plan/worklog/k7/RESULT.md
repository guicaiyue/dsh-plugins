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
| `tools/agent/test/{summary,imports}.test.mjs` | 16 条自测（解析器 + 基线比对 + 解析器） |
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

## 没做的事 / 已知限制

- `tools/project.json` 未改：agent 的 Nx 目标挂在 `tools/agent/project.json`（项目名 `agent`）。
  target 故意不叫 `verify`（否则 `nx run-many -t verify` 会自己调自己），叫 `agent-verify`。
- 设计系统那两道门禁（`lint:design` / `design baseline` / `tokens audit`）没有塞进 `agent:verify`：
  K7 任务书列的门禁里没有它们，且它们要 `--base` 参数；CI 里仍是独立步骤，没有丢。
- `agent:verify` 的 nx 范围默认是基线八包，原因见上（`devtools` 既有 worktree 失败）。
- `--json` 想直接接管道要用 `pnpm --silent`（`pnpm -s` 仍会打一行 `$ node …`）。
- 反向验证用的副本先软链了 `node_modules`，导致副本里跑 pnpm 时把本工作树的 `node_modules` 重链了一次；
  已在本工作树重跑 `pnpm install`（隐式）+ `agent:verify` 复核为绿，`node_modules` 里无指向 `/tmp` 的链接，
  `pnpm-lock.yaml` 无改动。副本的 `node_modules` 软链已摘除。

## 收尾

- 提交：`6f6b583`（实现）+ 本文件所在提交（工作记录）
- 进程：起过的只有 `nx run-many` / `node --test` / `gitnexus status|context|query|impact`（都已退出）；
  k7 的 Nx daemon 在收尾时停掉（见最后一条消息）。
- 工作树里 `git status --porcelain | wc -l` 的结果见最后一条消息（提交后应为 0）。
