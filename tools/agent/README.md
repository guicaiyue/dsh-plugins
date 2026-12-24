# tools/agent · 三条 agent 入口命令（M1/K7）

以后 agent 改代码，先问三句话，各有一条命令，输出同一种结构：

| 问题 | 命令 | 什么时候用 |
| --- | --- | --- |
| 这段代码的上下文是什么？ | `pnpm agent:context <路径>` | 动手前：它在哪个包、有哪些测试、谁 import 它、命中了哪些对外契约、该读哪篇文档 |
| 改了会影响谁？ | `pnpm agent:impact <路径或符号>` | 动手前：影响面、受影响的 Nx 项目与测试、会不会越模块边界 |
| 改完对不对？ | `pnpm agent:verify` | 动手后 / CI：所有门禁 + 每包测试数「只许长不许退」 |

三条命令只依赖 Node 内置模块（外加可选的 `rg`、`gitnexus`、`nx`、`pnpm` 命令行），
不装第三方依赖，不在 pnpm workspace 里（`tools/*` 不进 `pnpm-workspace.yaml`；例外是 `tools/generators`，它是 Nx 本地生成器插件，需要作为 workspace 包）。

```bash
pnpm agent:context modules/shell/src/client/DesignSystemPage.tsx
pnpm agent:impact  modules/context-domains/src/host/paths.ts
pnpm agent:verify
pnpm agent:verify --json            # 只打印 JSON，可接 jq
```

## 输出形状（三条命令一致）

```json
{
  "ok": true,
  "command": "context",
  "target": "modules/shell/src/client/DesignSystemPage.tsx",
  "summary": "一句话结论",
  "items": [{ "kind": "test", "name": "…", "status": "ok", "detail": "…", "data": {} }],
  "errors": [{ "code": "baseline-regression", "gate": "nx-verify", "message": "…" }],
  "meta": { "root": "…", "generatedAt": "…", "node": "v…" }
}
```

- `ok` 是唯一结论；`errors` 非空时一定 `ok=false`，进程退出码 1。
- `status` 取值：`ok` / `fail` / `skip` / `info` / `unavailable`（`unavailable` = 查不到，按规矩写 null，不算失败）。
- 不加 `--json` 时打印同样内容的人读摘要（每条 item 一行）。

### item 的 kind

| kind | 出现于 | 含义 |
| --- | --- | --- |
| `project` | context / impact | 所属（或受影响）的 Nx 项目 + tags + 影响面内文件数 |
| `test` | context / impact | 相关 / 受影响的测试文件，`detail` 说明依据（`via import`、`via reference`、`via basename`、`via same-dir`） |
| `importer` | context | 能解析到该文件的 import / require 边（谁 → 用哪个说明符） |
| `reference` | context | 正文里提到该文件的源码文件（`matchedOn=path/relative/basename`） |
| `identifier` | context | 命中的对外标识（`tools/contract-guard/identifiers.json`）：`declaration` = 清单里的声明位置，`usage` = 用到契约值；同一行只认匹配最长的那个标识（通用正则会被更具体的匹配压掉，例如数据目录 `path.join(dshHome(env), 'context-domains')` 不会误报成页面 key） |
| `dependency` | context | 它自己 import 了谁（最多 20 条） |
| `doc` / `skill` | context | 该读的说明文档与 `SKILL.md`（skill 认 `skills/<名字>/SKILL.md` 与 `.dsh/skills/<名字>/SKILL.md`；`.dsh` 下其它目录不扫，避免扫到用户数据） |
| `gitnexus` | context / impact | GitNexus 的符号 / 流程 / 影响面；不可用时 `status=unavailable` 且 `data=null` |
| `impacted` | impact | 影响面内的文件与深度（`depth=N`，`via` 说明它 import 了影响面里的哪个文件） |
| `boundary` | impact | 影响链上的跨项目依赖边，按 `tools/eslint.boundaries.config.mjs` 的 `depConstraints` 判 `allowed` / `violation` / `no-rule` |
| `gate` | verify | 一道门禁 |
| `package` | verify | 一个包的测试计数与基线比对 |
| `baseline` | verify | 基线文件本身的结论（是否可更新） |
| `note` | context | 被过滤掉的、不值得看的噪声（例如跨项目同名提及） |

## 口径（别把三件事混在一起）

`modules/shell/src/client/DesignSystemPage.tsx` 这个例子最能说明区别（SH5 起旧包 `dsh-cockpit`
已删，外壳的浏览器代码在 `modules/shell`）：

- **importer**：`import` / `require` 解析得到的边。它一个都没有——页面组件由装配包
  `dsh-harness` 的按需块加载器（构建期虚拟模块生成的字面量 `import()`）带起来，不是源码里的静态 import 边。
- **reference**：正文里提到它的文件。模块自己的测试与 `tools/design/test/extract.test.mjs`
  用路径提到它，属于这一档。
- **test**：上面两档里是测试的文件 + 同包同名/同目录的测试文件。

三类匹配强度：

| matchedOn | 判据 | 处理 |
| --- | --- | --- |
| `path` | 正文含仓库相对路径（`packages/x/client.js`） | 一律采信（跨项目也认） |
| `relative` | 正文含能解析到它的相对路径（`../lib/paths.js`、`./paths.js`） | 一律采信 |
| `basename` | 只提到文件名 | **只在同一 Nx 项目内**采信，跨项目丢弃并计入 `note`（避免把别人的 `client.js` 算进来） |

`agent:context` 的 import 边来自自己的解析器（`lib/imports.mjs`），不是 rg 字面量：
`'./paths.js'`、`'../lib/paths.js'`、`'@dsh-harness/kernel/lib/http-auth.js'`、TS 里写 `'./x.js'` 指向 `x.ts`
都会解析到同一个仓库内文件；`node:*`、第三方包、URL 记 external，解析不到记 `unresolved`（带 reason）。
文本引用优先用 `rg`，机器上没有 rg 时退回 Node 扫同一份文件清单，结果口径一致。

## agent:verify 的门禁

按「便宜的先跑，先挂早挂」的顺序：

| # | 门禁 | 内容 |
| --- | --- | --- |
| 1 | `agent:selftest` | 本工具的自测：`node --test`（cwd=`tools/agent`），要求 tests>0、fail=0、skipped=0 |
| 2 | `workspace-tools:boundaries` | `tools/check-workspace-protocol.mjs` + eslint 模块边界 |
| 3 | `workspace-tools:dsh-compat` | 插件 `engines.dsh` 与 DSH 0.3 已移除 API 扫描 |
| 4 | `workspace-tools:selftest` | M1 工具链自检（tsc / eslint / ast-grep / playwright / ts-morph，5 组） |
| 5 | `workspace-tools:mobile-runtime` | 移动端 runtime 清单与包元数据一致 |
| 6 | `workspace-tools:pages` | 静态页面接线（F3）：`modules/*/module.json` 的 pages ↔ K13 `page-catalog.mjs` / `baseline.json` 的 key/label/order；缺页/多页/顺序错直接点名要改的文件与命令（0.1s，不启动 DSH） |
| 7 | `workspace-tools:tracer` | 全仓「不许注册全局 tracer」扫描（`libs/kernel/scripts/check-no-global-tracer.mjs`；F3 从 `kernel:verify` 拆出，输入仍是全仓） |
| 8 | `contract-guard:verify` | 对外标识契约（`check.mjs` + `report.mjs --check`） |
| 9 | `design:lint` | `pnpm -s nx run-many -t lint:design --outputStyle=static`（设计系统 lint） |
| 10 | `design:baseline` | `node tools/design/cli.mjs baseline --check`（设计基线 0 变化） |
| 11 | `design:tokens` | `node tools/design/tokens.mjs audit`（设计 token 审计） |
| 12 | `nx-verify` | `pnpm -s nx run-many -t verify -p <范围> --outputStyle=static`，**真解析**每包测试汇总 |

**口径**：`agent:verify` 只跑「基线 9 包 + 工作区工具 + 设计三件」；**不跑** mobile / devtools
（`packages/dsh-mobile-plugin`、`packages/devtools`、`apps/mobile` 等，见下文 `--all-projects` 的已知红）。
全仓提交前以根 `pnpm run verify` 为准（它另外跑 mobile/tools/dsh-api/contract-guard/ui/kernel 等 18 个项目）。

`nx-verify` 解析的是输出里的汇总行，不是 nx 的退出码：

- node `--test`：`ℹ tests / pass / fail / skipped / todo / cancelled`
- vitest：`Tests  217 passed (217)`（含 `failed` / `skipped` / `todo` 混合写法）
- jest：`Tests:  692 passed, 692 total`

任何一包 `tests=0`、`fail>0`、`skipped>0`、`todo>0`、`cancelled>0` 都直接红——
**把测试 `test.skip` 掉，nx 的退出码仍是 0，但这里会红**。这是本命令存在的理由。

### 与基线的比对规则（重要）

基线文件是 `tools/baseline/verify-baseline.json`（K1 录制，归 K1 地界）。比对规则：

| 情况 | 结论 |
| --- | --- |
| 范围内任何包实际 **0** 个测试 | **红**：`verify-empty`（整包没跑出汇总：verify 被改成空操作 / 不再打印汇总）。**不看期望值**——旧基线里 `dsh-horon` 记 0，但它的 verify 现在跑 360 个测试，`0==0` 不能当成「正常」 |
| 实际 **<** 期望（且实际 > 0） | **红**：`baseline-regression`，写明「少了几个」 |
| 实际 **=** 期望 | 绿 |
| 实际 **>** 期望 | 绿，并提示「基线可更新」，列出 `包 旧→新` |
| 基线里没有这个包 | 只报计数，不做棘轮（新项目还没录基线） |
| 范围里有、但 Nx 找不到它的 `verify` 目标 | **红**：`verify-target-missing`（删掉 `scripts.verify` 不能变成「跳过」） |
| 范围里该跑却没解析到汇总 | **红**：`package-missing` |
| 整份基线范围都跑了，但合计 < 基线合计 | **红**：`baseline-total-regression`（`--affected` 只跑子集时不比合计） |

**先重录基线，再跑 `agent:verify`。** 本工具不写死任何期望数字——期望值只从
`tools/baseline/verify-baseline.json` 读（`rg -n '\b902\b|\b439\b' tools/agent -g '*.mjs'` 无匹配）：

```bash
node tools/baseline/record.mjs      # 清 Nx 缓存后真跑 PACKAGES 里的包，把基线更新到当前实际值（约 1–2 分钟，属主会话地界）
pnpm agent:verify                   # 此后棘轮才咬得住：删一个测试文件就会红
```

> 现状（ME4，2026-12-24）：八个旧插件包全部删除（最后一个是 `dsh-horon`），`tools/baseline/record.mjs`
> 的 `PACKAGES` 是现役 9 个包、`EXPECTED` 合计 **1179**：`kernel` 104、`dsh-harness` 31、`ui` 13、
> `mod-shell` 84、`mod-context-domains` 134、`mod-archify` 238、`mod-distribution` 49、
> `mod-memory` 383、`mod-credentials` 143。
> `verify-baseline.json` 仍由主会话重录；重录前 `agent:verify` 会因基线里已删的项目在 Nx 里找不到
> 而报 `verify-target-missing`（如实报告，不静默跳过）。

### 跑哪些包

- 默认：`verify-baseline.json` 里登记的包——「每包测试数」的比对范围。范围里的包如果
  **没有 `verify` 目标**（`scripts.verify` 被删或改名），直接红 `verify-target-missing`，
  不会退化成一条 `[info] 已跳过`。
- `--affected --base=<sha> --head=<sha>`：只跑 `nx show projects --affected` 命中的包（CI 的 PR 用）。
  受影响范围为空时跳过 `nx-verify`（其余门禁照跑），items 里留一条 `skip`；子集运行时不比合计，
  也不对没命中的包报 `package-missing`。
- `--all-projects`：仓库里所有带 `verify` 目标的项目。**它在当前仓库的任何 checkout 里都会红**，
  不是 worktree 特有：
  - `packages/remote-engine` 有 8 条用例需要仓库根 `lib/shared`（本仓没有），恒 `skipped=8`；
  - `packages/devtools/test/devtools.test.mjs` 断言仓库根**目录名**以 `dsh-plugins` 结尾，worktree 里必失败；
  - `packages/dsh-mobile-plugin` 在本机还会因环境（IPv6 环回 / 私网网卡）skip 若干条，并级联跑 devtools。

  所以它只用于手动全量体检，不进默认门禁；明细见 `docs/plan/worklog/k7/BLOCKED.md`。
- `contract-guard` 不在这里重复跑（它有专门的第 8 道门禁）。`agent` 自己也不在范围里：
  `tools/agent/package.json` 故意不写 `scripts`，否则 Nx 会把 `"verify"` 脚本推断成 `agent:verify` 目标，
  让根 `pnpm verify` / CI 的全仓 `nx run-many -t verify` 把工具自己再跑一遍。

## GitNexus 降级

`agent:context` / `agent:impact` 会调 `gitnexus context|query|impact`（每条命令 30s 超时）。
以下情况一律 `status=unavailable` + `data=null`，**不报错**：

- 机器上没装 `gitnexus`
- 当前工作树没索引（`gitnexus status` 输出「仓库尚未索引」）
- 当前目录不是 git 仓库（输出「当前目录不是 git 仓库」，例如从 tar 拷出来的副本）
- 查询无命中 / 符号有歧义

`gitnexus status` 在以上三种情况下退出码都是 0，只能看文本，所以 `lib/gitnexus.mjs` 同时认这三种文案。
影响面在 GitNexus 不可用时退回 import 图，照样给结论。要启用：在该工作树 `gitnexus analyze`
（索引落 `.gitnexus/`，已 gitignore）。

## Nx 项目与目标

`tools/agent` 是一个 Nx 项目（`name: agent`），`project.json` 里显式声明 4 个 target：
`agent-verify` / `context` / `impact` 都 `cache: false`（它们要跑真实门禁或查实时状态），`test`（本工具自测）`cache: true`：

```bash
pnpm -s nx run agent:agent-verify            # 等价于 pnpm agent:verify
pnpm -s nx run agent:test                    # 只跑本工具自测（node --test tools/agent/test）
pnpm -s nx run agent:context -- modules/shell/src/client/DesignSystemPage.tsx   # 参数用 -- 转发
```

`tools/agent/package.json` **不写 `scripts`**：Nx 会把 package.json 的脚本推断成同名 target
（`"verify"` → `agent:verify`、`cache: true`），那样根 `pnpm verify`、CI 的
`nx run-many -t verify`、`--all-projects` 都会把工具自己再跑一遍，默认范围一旦改大就会成环。
`nx show project agent --json` 的 targets 应只有 `test, context, impact, agent-verify`；
`nx show projects --with-target verify` 里不应出现 `agent`。

根 `package.json` 的三个脚本（`agent:context` / `agent:impact` / `agent:verify`）直接调 `cli.mjs`，
不经过 nx（省 1–2 秒 daemon 开销）。

## 自己做反向验证（改完这套工具后必做）

在仓库副本里做，不动本工作树。副本**用自己的一份 `node_modules`**（`pnpm install --offline`），
不要软链本工作树的——软链会让副本里的 pnpm 把本工作树的重链一遍：

```bash
TMP=/tmp/k7-reverse && rm -rf "$TMP" && mkdir -p "$TMP"
git ls-files -z | tar --null -T - -cf - | (cd "$TMP" && tar xf -)   # 只搬已跟踪文件（含 tools/agent）
cd "$TMP" && pnpm install --frozen-lockfile --offline

node tools/agent/cli.mjs verify; echo "exit=$?"                      # 绿

# A. 删一个测试文件 → baseline-regression（前提：该包实际数等于基线期望）
rm modules/archify/tests/unit/git.test.ts
node tools/agent/cli.mjs verify; echo "exit=$?"                      # 红

# B. 某个包的 verify 目标消失 → verify-target-missing
node -e "const f='packages/dsh-harness/project.json';const p=require('./'+f);delete p.targets.verify;require('fs').writeFileSync(f,JSON.stringify(p,null,2)+'\n')"
node tools/agent/cli.mjs verify; echo "exit=$?"                      # 红

# C. 把某个包 verify 换成空操作（0 个测试）→ verify-empty（不看期望值）
node -e "const f='modules/shell/project.json';const p=require('./'+f);p.targets.test.options.command='node -e \"process.exit(0)\"';require('fs').writeFileSync(f,JSON.stringify(p,null,2)+'\n')"
node tools/agent/cli.mjs verify; echo "exit=$?"                      # 红

# D. 把某个测试文件的 test( 全改 test.skip( → tests-skipped（nx 退出码 0，这里仍红）
```

`docs/plan/worklog/k7/RESULT.md` 里有 A/B/C/D 的实际输出。
