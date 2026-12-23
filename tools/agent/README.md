# tools/agent · 三条 agent 入口命令（M1/K7）

以后 agent 改代码，先问三句话，各有一条命令，输出同一种结构：

| 问题 | 命令 | 什么时候用 |
| --- | --- | --- |
| 这段代码的上下文是什么？ | `pnpm agent:context <路径>` | 动手前：它在哪个包、有哪些测试、谁 import 它、命中了哪些对外契约、该读哪篇文档 |
| 改了会影响谁？ | `pnpm agent:impact <路径或符号>` | 动手前：影响面、受影响的 Nx 项目与测试、会不会越模块边界 |
| 改完对不对？ | `pnpm agent:verify` | 动手后 / CI：所有门禁 + 每包测试数「只许长不许退」 |

三条命令只依赖 Node 内置模块（外加可选的 `rg`、`gitnexus`、`nx`、`pnpm` 命令行），
不装第三方依赖，不在 pnpm workspace 里（`tools/*` 不进 `pnpm-workspace.yaml`）。

```bash
pnpm agent:context packages/dsh-cockpit/client.js
pnpm agent:impact  packages/dsh-context-domains/lib/paths.js
pnpm agent:verify
pnpm agent:verify --json            # 只打印 JSON，可接 jq
```

## 输出形状（三条命令一致）

```json
{
  "ok": true,
  "command": "context",
  "target": "packages/dsh-cockpit/client.js",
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
| `identifier` | context | 命中的对外标识（`tools/contract-guard/identifiers.json`）：`declaration` = 清单里的声明位置，`usage` = 用到契约值 |
| `dependency` | context | 它自己 import 了谁（最多 20 条） |
| `doc` / `skill` | context | 该读的说明文档与 `SKILL.md` |
| `gitnexus` | context / impact | GitNexus 的符号 / 流程 / 影响面；不可用时 `status=unavailable` 且 `data=null` |
| `impacted` | impact | 影响面内的文件与深度（`depth=N`，`via` 说明它 import 了影响面里的哪个文件） |
| `boundary` | impact | 影响链上的跨项目依赖边，按 `tools/eslint.boundaries.config.mjs` 的 `depConstraints` 判 `allowed` / `violation` / `no-rule` |
| `gate` | verify | 一道门禁 |
| `package` | verify | 一个包的测试计数与基线比对 |
| `baseline` | verify | 基线文件本身的结论（是否可更新） |
| `note` | context | 被过滤掉的、不值得看的噪声（例如跨项目同名提及） |

## 口径（别把三件事混在一起）

`packages/dsh-cockpit/client.js` 这个例子最能说明区别：

- **importer**：`import` / `require` 解析得到的边。它一个都没有——没有代码 import 它，DSH 直接加载它。
- **reference**：正文里提到它的文件。两个测试用 `path.join(HERE, '..', '<文件名>')` 读源码，属于这一档。
- **test**：上面两档里是测试的文件 + 同包同名/同目录的测试文件。

三类匹配强度：

| matchedOn | 判据 | 处理 |
| --- | --- | --- |
| `path` | 正文含仓库相对路径（`packages/x/client.js`） | 一律采信（跨项目也认） |
| `relative` | 正文含能解析到它的相对路径（`../lib/paths.js`、`./paths.js`） | 一律采信 |
| `basename` | 只提到文件名 | **只在同一 Nx 项目内**采信，跨项目丢弃并计入 `note`（避免把别人的 `client.js` 算进来） |

`agent:context` 的 import 边来自自己的解析器（`lib/imports.mjs`），不是 rg 字面量：
`'./paths.js'`、`'../lib/paths.js'`、`'@xirizhi/dsh-leftpanel/lib/paths.js'`、TS 里写 `'./x.js'` 指向 `x.ts`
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
| 6 | `contract-guard:verify` | 对外标识契约（`check.mjs` + `report.mjs --check`） |
| 7 | `nx-verify` | `pnpm -s nx run-many -t verify -p <范围> --outputStyle=static`，**真解析**每包测试汇总 |

`nx-verify` 解析的是输出里的汇总行，不是 nx 的退出码：

- node `--test`：`ℹ tests / pass / fail / skipped / todo / cancelled`
- vitest：`Tests  217 passed (217)`（含 `failed` / `skipped` / `todo` 混合写法）
- jest：`Tests:  692 passed, 692 total`

任何一包 `fail>0`、`skipped>0`、`todo>0`、`cancelled>0` 都直接红——
**把测试 `test.skip` 掉，nx 的退出码仍是 0，但这里会红**。这是本命令存在的理由。

### 与基线的比对规则（重要）

基线文件是 `tools/baseline/verify-baseline.json`（K1 录制，归 K1 地界）。比对规则：

| 情况 | 结论 |
| --- | --- |
| 实际测试数 **<** 基线期望 | **红**：`baseline-regression`，写明「少了几个」 |
| 实际测试数 **=** 基线期望 | 绿 |
| 实际测试数 **>** 基线期望 | 绿，并提示「基线可更新」，列出 `包 旧→新` |
| 基线里没有这个包 | 只报计数，不做棘轮（新项目还没录基线） |
| 范围内该跑却没解析到汇总 | **红**：`package-missing` |

> 当前仓库的实际情况：`verify-baseline.json` 里记的是 **439**（K1 录的八包旧口径），
> 而 M1 集成后八包实际是 **902**（cockpit 15、leftpanel 69、design-system 14、
> context-domains 83、updater 34、vaultwarden 110、horon 360、archify 217）。
> 按上面的规则，**实际比基线上多就通过**，所以现在会绿并在 `baseline` item 里提示基线可更新。
> 想让棘轮咬得更紧，就重录基线：`node tools/baseline/record.mjs`（会先 `nx reset` 再真跑，
> 约 1–2 分钟；那个脚本和它的 README 属 K1 地界，改它要说明原因）。

### 跑哪些包

- 默认：`verify-baseline.json` 里的包（八个旧包）——这就是「每包测试数」的比对范围。
- `--all-projects`：仓库里所有带 `verify` target 的项目（`nx show projects --with-target verify`）。
  注意 `packages/devtools` 的用例断言「仓库根目录名以 `dsh-plugins` 结尾」，
  在 `~/work/worktrees/dsh-plugins/k<N>` 这类 git worktree 里会红（既有问题，已记进
  `docs/plan/worklog/k7/BLOCKED.md`），所以默认不把它算进门禁。
- `--affected --base=<sha> --head=<sha>`：只跑 `nx show projects --affected` 命中的包（CI 的 PR 用）。
  受影响范围为空时跳过 `nx-verify`（其余门禁照跑），并在 items 里留一条 `skip`。
- `contract-guard` 不在这里重复跑（它有专门的第 6 道门禁）。

## GitNexus 降级

`agent:context` / `agent:impact` 会调 `gitnexus context|query|impact`（每条命令 30s 超时）。
以下情况一律 `status=unavailable` + `data=null`，**不报错**：

- 机器上没装 `gitnexus`
- 当前工作树没索引（`gitnexus status` 输出「仓库尚未索引」；退出码仍是 0，只能看文本）
- 查询无命中 / 符号有歧义

影响面在 GitNexus 不可用时退回 import 图，照样给结论。要启用 GitNexus：在该工作树
`gitnexus analyze`（索引落 `.gitnexus/`，已 gitignore）。

## Nx 项目与目标

`tools/agent` 是一个 Nx 项目（`name: agent`），targets 都 `cache: false`：

```bash
pnpm -s nx run agent:agent-verify            # 等价于 pnpm agent:verify
pnpm -s nx run agent:test                    # 只跑本工具自测
pnpm -s nx run agent:context -- packages/dsh-cockpit/client.js   # 参数用 -- 转发
```

注意 target 名 **不能** 叫 `verify`：`nx run-many -t verify` 会把它一起跑起来，造成自己调自己。
根 `package.json` 的三个脚本（`agent:context` / `agent:impact` / `agent:verify`）直接调 `cli.mjs`，
不经过 nx（省 1–2 秒 daemon 开销）。

## 自己做反向验证（改完这套工具后必做）

在仓库副本里做，不动本工作树：

```bash
TMP=/tmp/k7-reverse && rm -rf "$TMP" && mkdir -p "$TMP"
git ls-files -z | tar --null -T - -cf - | (cd "$TMP" && tar xf -)   # 只搬已跟踪文件
ln -s "$PWD/node_modules" "$TMP/node_modules"
cd "$TMP"

node ../../home/…/tools/agent/cli.mjs verify; echo "exit=$?"        # 绿
rm packages/dsh-archify-projects/tests/unit/git.test.ts              # 删一个测试文件
node tools/agent/cli.mjs verify; echo "exit=$?"                      # 红：baseline-regression
```

两条关键反向用例（`docs/plan/worklog/k7/RESULT.md` 里有实际输出）：

1. 删掉一个测试文件 → `baseline-regression`（测试数掉了）
2. 把某个测试文件的 `test(` 全改成 `test.skip(` → `tests-skipped`（nx 退出码 0，这里仍红）
