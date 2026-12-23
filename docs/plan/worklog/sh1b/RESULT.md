# SH1b · 结果：设计门禁扫描面扩到 `libs/ui`、`modules/*/src/client`、`packages/dsh-harness/src/client`

一句话：`tools/design` 的「项目」从「`packages/*` 下有前端入口的包」扩成
**`packages|libs|modules` 的一级目录**（`packages/*` 的 glob 一个没动，旧包范围零变化），
`libs/ui`、`modules/*/src/client` 从此在 `lint:design` / `baseline --check` / `--affected` /
`--project` 里；扩容当场抓到的 2 条违规（`modules/memory` 的 M1 占位页）按主会话授权最小改掉，
基线仍是 **0 条**（没有用 `baseline --update` 吸收任何东西，`design/lint-baseline.json` 与
`design/lint-allow.json` 一个字节没动）。顺手让新模块「出生就过门禁」：生成器模板去行内样式 +
新模块带 `lint:design` target。

- 工作树：`/home/xirizhi/work/worktrees/dsh-plugins/sh1b`，分支 `wp/sh1b`。
- 基线：`refactor/harness` 的 `a0e1e2c`（先 `git merge refactor/harness` fast-forward 到它，再动手）。
- 提交：`0240af0`（tools/design 扩容）· `cc257b1`（memory 占位页 / 生成器模板 / 三个项目加 lint:design）·
  `382499b`（修 JSDoc 的 `*/`）· `61c7962`（worklog + evidence）· `1f09e01`（注释去 `§` 记号）· 本 worklog 回填提交（`git log -1`）。
- 旧包 8 个的行为测试 **902 条** 全过（`agent:verify` 摘要：archify 217 / cockpit 15 / context-domains 83 /
  credentials-vaultwarden 110 / design-system 14 / horon 360 / leftpanel 69 / plugin-updater 34 = 902）；
  `agent:verify` 整体 **12 包 1050 条 / fail=0 / skipped=0**，与基线一致（没涨没降）。
- 没起 DSH、没占端口、没读写 `~/.dsh`、没 `git push`、没全局安装；`ss -ltnp` 见文末。

---

## 1. 扫描面（改后）

| 项目（基线键） | 前端 glob | 实扫文件（当前） |
|---|---|---|
| `packages/<name>` | 原 `FRONTEND_GLOBS`（未改）：`client.js`、`web/**/*.{css,js}`、`client/**/*.{js,tsx}`、`src/client/**/*.{ts,tsx,js}` | 21 个（旧包）+ `packages/dsh-harness/src/client/{entry.tsx,virtual-harness-pages.d.ts}` |
| `libs/<name>`（只 `LIB_PROJECTS = ['libs/ui']`） | `LIB_FRONTEND_GLOBS`：`src/**/*.{ts,tsx,js,jsx}` | `libs/ui/src/{index,store,types}.ts` |
| `modules/<id>` | `MODULE_FRONTEND_GLOBS`：`src/client/**/*.{ts,tsx,js,jsx}` | `modules/shell/src/client/DesignSystemPage.tsx`、`modules/memory/src/client/MemoryPage.tsx` |

- `packages/dsh-harness/src/client` 本来就在 `packages/*` 的 `src/client/**` 里（早先只是
  `tools/design/test/extract.test.mjs` 的期望表没跟上 K6 新增的两个文件）；现在实测在册：
  `packages/dsh-harness/src/client/entry.tsx`、`packages/dsh-harness/src/client/virtual-harness-pages.d.ts`。
- **不扫**（有意，写进 `tools/design/README.md` 的「发现范围」）：`libs/kernel`、`libs/dsh-api`
  （宿主/类型库，`src/**` 是 node 代码）；`libs/ui/{design,spec,scripts}`（规范源与作者脚本）；
  模块根的宿主代码与 `shared/`；`/generated/` 与 `lib/**`、`dist/**`、`panel/index.html` 等生成物。
- `libs/ui/src/generated/design-data.ts`（228 KB，`libs/ui/scripts/build.mjs` 的产物）与
  `packages/dsh-harness/src/generated/modules.ts`（清单生成器产物）靠 `GENERATED_PATHS` /
  `OUTPUT_PATHS` 新增的 `/generated/` 排除——**排除的是产物，不是源码**。
- `packageOf()` 现在返回 `packages/x` / `libs/x` / `modules/x`，所以基线、例外清单、报告按项目分组，
  不再把 `libs/ui`、`modules/shell` 的违规记到 `other`；`baselineScope()` 改用 `isWorkspaceProject()`，
  新项目不再被当成「非工作区包 → 全部计入」。
- `--affected`：`affectedProjects()` 把改到的文件映射成项目键（`libs/ui`、`modules/shell`、`packages/x`…），
  另外把 `libs/<name>/{spec,design}/**` 的改动也算「配置变更 → 全量」（与旧包
  `packages/dsh-design-system/{spec,design}/` 同口径）。
- `--project`：`--project .` 从项目根解析（Nx target 就是这么调的），项目内按项目 kind 的 glob 匹配；
  `--project libs/ui` / `--project modules/shell` / `--project modules/memory` 直接给目录也行。

---

## 2. 改了什么（文件清单）

```
tools/design/lib/contracts.mjs       PROJECT_ROOTS / LIB_FRONTEND_GLOBS / LIB_PROJECTS /
                                     MODULE_FRONTEND_GLOBS / GENERATED_PATHS 加 /generated/ /
                                     packageOf 认三种项目目录 / isWorkspaceProject
tools/design/lib/discover.mjs        按 kind 选 glob；listProjects（取代 listPackages 的内部使用）；
                                     projectKindOf / isFrontendSource(file, kind)；OUTPUT_PATHS 加 /generated/
tools/design/cli.mjs                 顶部注释写清发现范围；entriesUnderDir 按项目 kind 匹配；
                                     affectedProjects 映射项目键 + libs/*/{spec,design} 配置路径；
                                     baselineScope 用 isWorkspaceProject；USAGE 补扫描面
tools/design/test/extract.test.mjs   工作区文件期望表更新到新的全量集合（顺手修掉基线就红的那条）
tools/design/README.md               「发现范围（扫描面）」一节 + 约束里的生成物清单
tools/design/docs/{RULES,CI}.md      管线图与 CI 门禁表跟上新项目 / 新 glob
modules/memory/src/client/MemoryPage.tsx   去掉行内 padding/fontSize 字面量（保留 data-harness-* 标记）
modules/memory/project.json          + lint:design target
modules/shell/project.json           + lint:design target
libs/ui/project.json                 + lint:design target
tools/generators/lib/templates.mjs   页面模板去行内样式；project.json 模板 + lint:design target
tools/generators/test/templates.test.mjs   期望的 target 集合加 lint:design
tools/generators/test/generators.test.mjs  撞名夹具改用 modules/memory（基线就红的修复）
tools/generators/README.md           产出清单里的 target 列表
docs/plan/worklog/sh1b/**            PROGRESS / RESULT / BLOCKED / evidence
```

`design/lint-baseline.json`（`{}`）、`design/lint-allow.json`、`packages/dsh-design-system/**`、
`packages/dsh-harness/**`、`modules/shell/module.json`、`pnpm-lock.yaml` **零改动**。

### 主会话授权的越界改动（都在这里点名）

| 文件 | 为什么必须动 | 改了什么 |
|---|---|---|
| `modules/memory/src/client/MemoryPage.tsx` | 扩容后它 2 条 `no-inline-style-literal`（`padding: '24px 28px'`、`fontSize: 18`），不在我的地界；不用基线/例外吸收 | 删掉两处 `style={{…}}`；`data-harness-page="memory"` / `data-harness-mark="memory"` / `data-harness-counter="memory"` 原样保留 |
| `tools/generators/lib/templates.mjs` | 生成器模板与 memory 占位页同形，新模块会一出生就红；且新模块缺 `lint:design` target | 页面模板去 `style={{…}}`；`renderProjectJson` 加 `lint:design`（`node ../../tools/design/cli.mjs lint --project . --fail`, `cwd: {projectRoot}`） |
| `tools/generators/test/{templates,generators}.test.mjs` | 模板 target 集合变了；撞名夹具在基线就红 | target 期望加 `lint:design`；撞名夹具改用 `modules/memory`（`harness-memory`）并加一条前置断言 |
| `tools/generators/README.md` | 产出清单里的 target 列表 | 补 `lint:design` |

---

## 3. 验收（命令 + 实际输出）

### 3.1 三道设计门禁（全 exit 0，基线 0 条）

```
$ pnpm -s run lint:design
$ node tools/design/cli.mjs lint --all --fail
{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0,"increased":[],"decreased":[]}
exit=0

$ node tools/design/cli.mjs baseline --check
基线检查：基线 0 条；当前 0 条；无变化
exit=0

$ node tools/design/tokens.mjs audit
Token 审计：3 个设计，20 个角色，66 项对比
✔ 主题/模式值齐全，阶梯名一致
✔ 对比度 66/66 项达标
✔ Token 审计通过
exit=0
```
（`evidence/design-gates.log`）

**基线仍是 0 条**：`design/lint-baseline.json` 还是 `{}`（`git diff a0e1e2c..HEAD -- design/` 为空）。
旧包 `packages/*` 的违规由它们自己的门禁管，本轮没动旧包一个字节；它们现在的计数也仍是 0。

### 3.2 反向验证：红 → 绿（主工作树，`modules/shell/src/client`）

植入 `style={{ color: '#fff' }}` 到 `DesignSystemPage.tsx:68` 的 `<div className="dsg-set-head">` 上：

```
$ pnpm -s run lint:design
{"type":"violation","file":"modules/shell/src/client/DesignSystemPage.tsx","line":68,"rule":"no-inline-style-literal","message":"行内样式 color 写死颜色 #fff",...}
{"type":"baseline","status":"increased","baselineTotal":0,"currentTotal":1,"increased":[{"package":"modules/shell","rule":"no-inline-style-literal","current":1,"baseline":0,"delta":1}],"decreased":[]}
✖ lint 失败：较基线新增 1 条（1 处）
exit=1

$ node tools/design/cli.mjs baseline --check
基线检查：基线 0 条；当前 1 条；新增 1 条（1 处）
✖ 新增违规（基线未收紧）：
  modules/shell no-inline-style-literal: 0 → 1
exit=1

$ node tools/design/cli.mjs lint --project modules/shell --fail
{"type":"baseline","status":"increased","baselineTotal":0,"currentTotal":1,...}
✖ lint 失败：较基线新增 1 条（1 处）
exit=1
```

`git checkout -- modules/shell/src/client/DesignSystemPage.tsx` 还原后：

```
$ pnpm -s run lint:design
{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0,...}   exit=0
$ node tools/design/cli.mjs baseline --check
基线检查：基线 0 条；当前 0 条；无变化                                     exit=0
$ node tools/design/tokens.mjs audit
✔ Token 审计通过                                                          exit=0
```
（`evidence/red-lint-design.log` / `red-baseline-check.log` / `red-project-shell.log` / `green-lint-design.log`）

### 3.3 反向验证：`--affected` 也抓得到（副本 `/tmp/sh1b-aff`）

主工作树里 `--affected` 现在会退化成「全量」——因为 `tools/design/**` 相对 `origin/main`（`4302eec`）
有改动，命中 `affectedProjects()` 的「配置变更 → all」规则。所以 `--affected` 的**项目选择**路径
在 `/tmp` 的共享克隆副本里验：`git update-ref refs/remotes/origin/main HEAD` 让 merge-base = HEAD，
再在 `libs/ui/src/index.ts`（硬编码颜色）和 `modules/shell/src/client/DesignSystemPage.tsx`（行内颜色）
各植一条：

```
$ node -e "import('./tools/design/cli.mjs').then(m=>console.log(JSON.stringify(m.affectedProjects())))"
["libs/ui","modules/shell"]                     # 改前（干净树）是 "all"

$ node tools/design/cli.mjs lint --affected --fail
{"type":"violation","file":"libs/ui/src/index.ts","line":24,"rule":"no-raw-color","message":"color: 写死颜色 #fff（ΔE-ok2 0；候选：bg-elev·light（exact，ΔE 0） / bg-input·light（exact，ΔE 0））",...}
{"type":"violation","file":"modules/shell/src/client/DesignSystemPage.tsx","line":68,"rule":"no-inline-style-literal","message":"行内样式 color 写死颜色 #fff",...}
{"type":"baseline","status":"increased","baselineTotal":0,"currentTotal":2,"increased":[{"package":"libs/ui","rule":"no-raw-color","current":1,"baseline":0,"delta":1},{"package":"modules/shell","rule":"no-inline-style-literal","current":1,"baseline":0,"delta":1}],"decreased":[]}
✖ lint 失败：较基线新增 2 条（2 处）
exit=1

$ node tools/design/cli.mjs lint --project modules/shell --fail   → exit=1
$ node tools/design/cli.mjs lint --project libs/ui --fail          → exit=1
$ node tools/design/cli.mjs baseline --check
基线检查：基线 0 条；当前 2 条；新增 2 条（2 处）
✖ 新增违规（基线未收紧）：
  libs/ui no-raw-color: 0 → 1
  modules/shell no-inline-style-literal: 0 → 1
exit=1

$ git checkout -- modules/shell/src/client/DesignSystemPage.tsx libs/ui/src/index.ts
$ node tools/design/cli.mjs lint --affected --fail   → exit=0
$ node tools/design/cli.mjs lint --all --fail        → exit=0
$ node tools/design/cli.mjs baseline --check         → exit=0（基线 0 条；当前 0 条）
```
（`evidence/affected-red.log` / `affected-green.log`；副本用完留在 `/tmp/sh1b-aff`，不进仓库）

### 3.4 Nx 验证（全 exit 0）

```
$ NX_DAEMON=false pnpm -s nx run ui:verify --skip-nx-cache
ℹ tests 13  ℹ pass 13  ℹ fail 0      → Successfully ran target verify for project ui and 3 tasks it depends on   exit=0

$ NX_DAEMON=false pnpm -s nx run mod-shell:verify --skip-nx-cache
ℹ tests 15  ℹ pass 15  ℹ fail 0      → Successfully ran target verify for project mod-shell and 4 tasks it depends on   exit=0

$ NX_DAEMON=false pnpm -s nx run dsh-harness:verify --skip-nx-cache
ℹ tests 16  ℹ pass 16  ℹ fail 0      → Successfully ran target verify for project dsh-harness and 10 tasks it depends on   exit=0

$ NX_DAEMON=false pnpm -s nx run ui:lint:design --skip-nx-cache          → exit=0
$ NX_DAEMON=false pnpm -s nx run mod-shell:lint:design --skip-nx-cache   → exit=0
$ NX_DAEMON=false pnpm -s nx run mod-memory:lint:design --skip-nx-cache  → exit=0
```
（`evidence/nx-verify.log`；测试数没变，我没改任何测试断言，只有生成器测试按授权同步）

`--project .` 在新项目模型下扫的确实是预期文件：

```
$ node tools/design/cli.mjs lint --project libs/ui --format=json        files ['libs/ui/src/index.ts','libs/ui/src/store.ts','libs/ui/src/types.ts']  total 0
$ node tools/design/cli.mjs lint --project modules/shell --format=json  files ['modules/shell/src/client/DesignSystemPage.tsx']  total 0
$ node tools/design/cli.mjs lint --project modules/memory --format=json files ['modules/memory/src/client/MemoryPage.tsx']  total 0
$ node tools/design/cli.mjs lint --project packages/dsh-harness --format=json
    files ['packages/dsh-harness/src/client/entry.tsx','packages/dsh-harness/src/client/virtual-harness-pages.d.ts']  total 0
```

`nx affected -t lint:design` 会带上新项目（用我的提交区间 `0240af0~1..HEAD` 实测）：

```
$ NX_DAEMON=false pnpm -s nx show projects --affected --base=0240af0~1 --head=HEAD --with-target=lint:design
dsh-credentials-vaultwarden  dsh-archify-projects  dsh-context-domains  dsh-plugin-updater
dsh-leftpanel  dsh-cockpit  dsh-horon  mod-memory  mod-shell  ui

$ NX_DAEMON=false pnpm -s nx affected -t lint:design --base=0240af0~1 --head=HEAD
→ 10 个 task 全成功，exit=0
```
（`evidence/nx-affected-lint-design.log`）

### 3.5 `pnpm agent:verify`（exit 0，12 包 1050 与基线一致）

```
$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；12 个包 1050 个测试（fail=0, skipped=0）
  gate  nx-verify — exit=0 · 12 个包 · 1050 tests / 0 fail / 0 skip / 0 todo / 0 cancelled · 30.7s
  package dsh-archify-projects 217 · dsh-cockpit 15 · dsh-context-domains 83 · dsh-credentials-vaultwarden 110
          dsh-design-system 14 · dsh-harness 16 · dsh-horon 360 · dsh-leftpanel 69 · dsh-plugin-updater 34
          kernel 104 · mod-shell 15 · ui 13
  baseline tools/baseline/verify-baseline.json — 每个包的测试数都与基线一致
exit=0
```
（`evidence/agent-verify.log`；8 个旧包 = 902 条，全过；没有改动任何包测试数）

### 3.6 eslint / depcruise

```
$ pnpm exec eslint libs/ui modules tools/design tools/generators
exit=0（无输出）
$ NX_DAEMON=false pnpm -s nx run workspace-tools:deps --skip-nx-cache
✔ no dependency violations found (1514 modules, 6106 dependencies cruised)
NX   Successfully ran target deps for project workspace-tools      exit=0
```
（`evidence/eslint.log` / `depcruise.log`）

### 3.7 设计工具自测（104/104）与生成器自测（22/22）

```
$ node --test tools/design/test/*.mjs
ℹ tests 104  ℹ pass 104  ℹ fail 0
```
（改前 103/104：`discover: the workspace frontend set` 期望表过期，见下）

```
$ NX_DAEMON=false pnpm -s nx run tools:test --skip-nx-cache
ℹ tests 22  ℹ pass 22  ℹ fail 0
```
（`evidence/tools-test.log`）

**`tools:test` 在基线 `a0e1e2c` 上就是 21/22**（不是我的改动引入）：

```
$ cd /tmp/sh1b-aff && git checkout a0e1e2c && node --test tools/generators/test
✖ add-page 拒绝不存在的模块、非法 page-id、与既有页面撞名
ℹ tests 22  ℹ pass 21  ℹ fail 1
```
（`evidence/tools-test-baseline-red.log`）根因：SH1 的 `dbcfa02` 把 `modules/shell/module.json`
的页面 key 从 `harness-shell` 改成 `design-system`，而测试写着「拿 modules/shell 的清单当夹具
（它的页面 key 是 harness-shell）」，`pageId: 'shell'` 不再撞车；而 `add-page` 算出的页面 key
永远是 `harness-<page-id>`，所以拿 shell 当夹具怎么取都撞不上。**我改的是
`tools/generators/test/generators.test.mjs` 的撞名夹具**：改用 `modules/memory`
（页面 key 仍是 `harness-memory`），碰撞 id 从清单里读（`memoryPageKey.slice('harness-'.length)`），
并加一条前置断言「夹具模块的页面 key 应是 harness-*」。不是放宽断言（仍要求 `/撞车/` 拒绝）。

### 3.8 生成器产出的新模块：出生即过门禁（probe，已删除）

```
$ NX_DAEMON=false pnpm -s nx g tools:add-module probe
CREATE modules/probe/{module.json,project.json,tsconfig.json,README.md,AGENTS.md}
CREATE modules/probe/src/host/index.ts
CREATE modules/probe/src/client/ProbePage.tsx
CREATE modules/probe/test/{probe.module,probe.host}.test.mjs

$ python3 -c 'import json;print(list(json.load(open("modules/probe/project.json"))["targets"].keys()))'
['lint:design', 'typecheck', 'test', 'verify']

$ grep -n "style=" modules/probe/src/client/ProbePage.tsx      → (无 style=)

$ NX_DAEMON=false pnpm -s nx run mod-probe:lint:design        → exit=0
$ node tools/design/cli.mjs lint --project modules/probe --format=json
files ['modules/probe/src/client/ProbePage.tsx'] total 0
$ pnpm -s run lint:design   # probe 在树里，全量仍 0 违规
{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0,...}

$ NX_DAEMON=false pnpm -s nx g tools:remove-module probe       → probe 已删除
$ git status --porcelain | wc -l                               → 0（无残留）
```
（`evidence/probe-module.log`；生成器重写的 `packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`
与 `libs/dsh-api/{api-inventory.json,dsh-api.md}` 在 `remove-module` 后全部复原，`git status` 为空）

### 3.9 交付卫生

```
$ git status --porcelain | wc -l        → 0
$ git log --oneline a0e1e2c..HEAD
61c7962 docs(SH1b): 设计门禁扫描面扩容的 worklog（PROGRESS/RESULT/BLOCKED + evidence）
382499b fix(memory): 占位页 JSDoc 里避开 `*/`，修 dsh-harness:typecheck
cc257b1 feat(design): 新模块出生即过设计门禁（memory 占位页、生成器模板、三个新项目的 lint:design 目标）
0240af0 feat(design): 设计门禁扫描面扩到 libs/ui、modules/*/src/client
1f09e01 docs(design): 注释里去掉 § 记号，改用普通措辞
<本提交> docs(SH1b): worklog 回填最终提交列表
```

---

## 4. 没做的事 / 边界

- 没动 `design/lint-baseline.json`、`design/lint-allow.json`（没用 `--update`、没加例外）。
- 没动旧包 `packages/**`（一个字节没改；`git diff --stat a0e1e2c..HEAD` 里没有它们）。
- 没动 `packages/dsh-harness/**`、`modules/shell/module.json`、`modules/shell/src/host/**`、
  `modules/shell/skills/**`、`tools/baseline/**`、`tools/agent/**`、`tools/harness-manifest/**`、
  `pnpm-lock.yaml`、`nx.json`、根 `eslint.config.mjs`。
- 没启动 DSH、没占端口、没读写 `~/.dsh`、没碰 `dsh-dev`、没 `git push`、没全局安装。
- 遗留/越界事项见 `BLOCKED.md`（3 条：规则对多值尺寸的 parseFloat 漏洞、`--affected` 的空选语义、
  `libs/ui` 与旧包两份设计数据 + `apps/` 不在扫描面）。
