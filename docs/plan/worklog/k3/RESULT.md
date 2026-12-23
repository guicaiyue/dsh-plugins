# K3 · RESULT

## 一句话

`libs/dsh-api`（`@dsh-harness/dsh-api`，private，Nx 项目 `dsh-api`，tag `type:shared`）第一轮建好后，
按独立检查（`docs/plan/checks/k3/CHECK.md`）返修：清单补上 `serviceOf(ctx, '…')` 的 15 处 / 7 个名字与
注入子 ctx 的 `scope.on('credentials/reference-updated')`；口径拆成 **118 处使用 / 50 个名字**（JSON
`schemaVersion: 2` 的 `uses` / `names`）；`--check` 只认默认扫描根；补钉
`@deepseek-ai/dsh-attachment@0.3.0-rc.1` 让类型解析落到 0.3 线；devDependencies 统一为 **18 个
`@deepseek-ai/*`**。八包 verify 仍 **902 / 0 / 0**，`pnpm agent:verify` **7/7 门禁 exit 0**，
boundaries 0 errors，`eslint libs` 0。提交 `87c9c8d`（代码 + 锁文件）+ 本工作记录提交。

## 本轮返修（检查退回后）

| 检查发现 | 处理 |
| --- | --- |
| 清单漏 `serviceOf(ctx, '…')` 15 处 / 7 个名字 | 扫描器加「服务 helper」识别：函数体里用参数查 `ctx.get(param)` 的函数（`serviceOf`）按调用处字面量记 service；`serviceOf` 同时作约定名兜底。补进 `workspaceRegistry`、`sessionController`、`sessionProjections`、`agentDefaultModel`、`agents`、`agentPresets`、`connection` |
| 清单漏 `scope.on('credentials/reference-updated')` | 事件识别放宽到「上下文接收者」：`ctx.inject([...], (scope) => …)` 的回调参数名会被收集，`ctx`/`scope`/`scoped`/`context`/`*Ctx` 上的 `.on`/`.once` 都算；子进程/流/`process` 等非 ctx 接收者仍不算 |
| `102` 被当成接口数 | JSON 升 `schemaVersion: 2`，`uses`（使用处）与 `names`（去重名字）分开；md/README 写清「118 处使用 / 50 个名字」，并解释一次 `cockpit.page` 注册 = 3 条使用（slot inject + slot register + page key） |
| `--check` 配自定义 `--roots` 会假红 | 明确报「`--check` 只支持默认扫描根（packages,modules,libs）」退出 1；`--json` / `--write` 不受限 |
| `dsh-llm` 的 `.d.ts` 把 `dsh-attachment` 解析到 mobile 旧线 | 补钉 `@deepseek-ai/dsh-attachment@0.3.0-rc.1`，`--traceResolution` 确认解析到 0.3 线 |
| worklog 的 devDependencies 口径不一致 | 统一为 **18 个，全部以 `@deepseek-ai/` 开头**（首轮 17 + `dsh-attachment`） |
| 先合并集成分支（为了 `agent:verify`） | `git merge refactor/harness` → `ec1842f`；`pnpm install` 顺带补上 `packages/dsh-harness` 的 lockfile importer（见 `BLOCKED.md` §9） |

## 验收逐项（返修后最终状态）

### 1. `pnpm -s nx run dsh-api:typecheck` 退出 0；清单能生成/校验；uses / names 口径

```
$ cd /home/xirizhi/work/worktrees/dsh-plugins/k3
$ node libs/dsh-api/scripts/inventory.mjs --write
dsh-api inventory: 118 uses / 50 names (uses: service 26, inject 33, event 13, slot 36, page 10; names: service 12, inject 12, event 9, slot 7, page 10); roots=packages,modules,libs
inventory:write ok: libs/dsh-api/api-inventory.json, libs/dsh-api/dsh-api.md
exit=0

$ node libs/dsh-api/scripts/inventory.mjs --check
dsh-api inventory: 118 uses / 50 names (…同上…); roots=packages,modules,libs
inventory:check ok
exit=0

$ pnpm -s nx run dsh-api:typecheck --skip-nx-cache
> tsc -p libs/dsh-api/tsconfig.json
 NX   Successfully ran target typecheck for project dsh-api
exit=0

$ pnpm -s nx run dsh-api:verify --skip-nx-cache
> node libs/dsh-api/scripts/inventory.mjs --check && tsc -p libs/dsh-api/tsconfig.json
inventory:check ok
 NX   Successfully ran target verify for project dsh-api and 5 tasks it depends on
exit=0
```

`dsh-api.md` 概览（第 10–13 行）：

```
- 扫描根：`packages/`、`modules/`、`libs/`
- 使用处总数：**118**（service 26 · inject 33 · event 13 · slot 36 · page 10）
- 去重后名字数：**50**（service 12 · inject 12 · event 9 · slot 7 · page 10；按 kind 分别去重，同名跨 kind 各算一次）
```

JSON 顶层（`schemaVersion: 2`）：

```
uses  {"total":118,"counts":{"service":26,"inject":33,"event":13,"slot":36,"page":10}}
names {"total":50,"counts":{"service":12,"inject":12,"event":9,"slot":7,"page":10}}
```

### 2. 漏项已补：「假绿」转红（副本 `/home/xirizhi/work/tmp/2026-12-23/k3-reverse2`）

修复前：`serviceOf(ctx, 'ghostSvc')` 与 `scope.on('ghost/event')` 加进源码，`--check` 仍然 **exit 0**。
修复后（原始日志 `/tmp/k3-reverse2.log`）：

```
=== 0) 干净副本 --check
dsh-api inventory: 118 uses / 50 names (…) ; roots=packages,modules,libs
inventory:check ok
exit=0

=== 1) 红：serviceOf(ctx,'ghostSvc') + scope.on('ghost/event')（修复前这两条是假绿）
inventory:check: libs/dsh-api/api-inventory.json: 与源码生成结果不一致，第 32 行
    - 期望:     "total": 120,
    + 实际:     "total": 118,
inventory:check: libs/dsh-api/dsh-api.md: 与源码生成结果不一致，第 12 行
    - 期望: - 使用处总数：**120**（service 27 · inject 33 · event 14 · slot 36 · page 10）
    + 实际: - 使用处总数：**118**（service 26 · inject 33 · event 13 · slot 36 · page 10）
inventory:check FAILED
exit=1

=== 2) 红：注入回调别名 + 泛型 helper
    - 期望: - 使用处总数：**121**（service 27 · inject 34 · event 14 · slot 36 · page 10）
    + 实际: - 使用处总数：**118**（…）
inventory:check FAILED
exit=1

=== 3) 绿（负向对照）：非 ctx 接收者、注释与字符串、动态参数都不该进清单
inventory:check ok
exit=0

=== 4) 还原绿
inventory:check ok
exit=0
```

探针 1（修复前假绿的两条）：

```js
export function probe(ctx, scope) {
  serviceOf(ctx, 'ghostSvc')
  scope.on('ghost/event', () => {})
}
```

探针 2（注入回调别名 + 泛型 helper）：

```js
export function probe(ctx, serviceOf) {
  ctx.inject(['credentials'], (scoped) => {
    scoped.on('ghost/injected-event', () => {})
  })
  serviceOf(ctx, 'ghostGenericSvc')
}
```

探针 3（负向对照，必须绿）：`child.on('data')`、`child.stdout.on('data')`、`process.on('SIGTERM')`、
注释里的 `ctx.get('ghostInComment')`、字符串里的 `"ctx.get('ghostInString')"`、动态参数
`serviceOf(ctx, name)`——`--check` 仍 exit 0，没有被新规则带出误报。

清单里现在实际收录（可对照）：

```
connection           packages/dsh-archify-projects/src/host/http.ts:146
sessionController    packages/dsh-archify-projects/src/host/index.ts:45
agents               packages/dsh-archify-projects/src/host/index.ts:45
sessionController    packages/dsh-archify-projects/src/host/models.ts:34
sessionController    packages/dsh-archify-projects/src/host/runner.ts:314
agents               packages/dsh-archify-projects/src/host/runner.ts:342
agents               packages/dsh-archify-projects/src/host/runner.ts:382
agentPresets         packages/dsh-archify-projects/src/host/runner.ts:383
agents               packages/dsh-archify-projects/src/host/runner.ts:818
sessionProjections   packages/dsh-archify-projects/src/host/runner.ts:979
sessionProjections   packages/dsh-archify-projects/src/host/runner.ts:1006
agents               packages/dsh-archify-projects/src/host/runner.ts:1207
agentPresets         packages/dsh-archify-projects/src/host/runner.ts:1208
agentDefaultModel    packages/dsh-archify-projects/src/host/runner.ts:1237
workspaceRegistry    packages/dsh-archify-projects/src/host/workspace.ts:34
credentials/reference-updated  packages/dsh-horon/index.js:1206
```

（15 处 service + 1 处 event 全部进清单；行号是「字面量所在行」，所以和检查报告里「调用起始行」差 1–6 行，
如 `runner.ts:336` → 清单 `:342`、`http.ts:144` → 清单 `:146`。）

### 3. 反向验证：DSH 0.3 不存在的接口名 → typecheck 必红；还原绿

```
$ cd /home/xirizhi/work/tmp/2026-12-23/k3-reverse2
$ cat > libs/dsh-api/src/zz-reverse-probe.ts <<'EOF'
import type { Context } from './host.js'
export function probe(ctx: Context): unknown {
  return ctx.sessionArchiver
}
EOF
$ node_modules/.bin/tsc -p libs/dsh-api/tsconfig.json
libs/dsh-api/src/zz-reverse-probe.ts(3,14): error TS2339: Property 'sessionArchiver' does not exist on type 'Context'.
exit=2
$ rm libs/dsh-api/src/zz-reverse-probe.ts && node_modules/.bin/tsc -p libs/dsh-api/tsconfig.json
exit=0
```

（`sessionArchiver` 是检查用的、DSH 0.3 树里 0 处出现的名字；第一轮的 `apiProxy`（DSH 0.2 已删服务）
与 `ApiProxyService`（不存在类型名，TS2305）两种红也仍然成立。）

### 4. `--check` 只认默认扫描根（不再因 roots 元数据假红）

```
$ node libs/dsh-api/scripts/inventory.mjs --check --roots packages,no-such-root
inventory: --check 只支持默认扫描根（packages,modules,libs）：清单里的 roots / skippedRoots 随清单固化，
换根重算不是「校验」而是「另一份清单」。看其它根请用 --json；确实要换根请 --write 后单独提交新清单。
exit=1

$ node libs/dsh-api/scripts/inventory.mjs --json --roots packages,no-such-root
{"roots":["packages","no-such-root"],"skippedRoots":["no-such-root"],"uses":118,"names":50}
exit=0
```

### 5. `@deepseek-ai/dsh-attachment` 解析到 0.3 线（`tsc --traceResolution`）

```
$ npm view @deepseek-ai/dsh-attachment@0.3.0-rc.1 version
0.3.0-rc.1
$ node_modules/.bin/tsc -p libs/dsh-api/tsconfig.json --traceResolution | grep -A2 dsh-attachment | head
======== Resolving module '@deepseek-ai/dsh-attachment' from
  '…/libs/dsh-api/node_modules/@deepseek-ai/dsh-llm/lib/types/index.d.ts' ========
Found 'package.json' at '…/libs/dsh-api/node_modules/@deepseek-ai/dsh-attachment/package.json'.
… was successfully resolved to
  '…/libs/dsh-api/node_modules/@deepseek-ai/dsh-attachment/lib/types/index.d.ts'
  with Package ID '@deepseek-ai/dsh-attachment/lib/types/index.d.ts@0.3.0-rc.1+@deepseek-ai/cordis@4.2.0'.
```

安装位置对照：根 `node_modules` 仍是 mobile 旧线 `0.1.1-rc.2`，`libs/dsh-api/node_modules` 是
`0.3.0-rc.1`，类型解析优先取后者。devDependencies 现在是 **18 个，全部 `@deepseek-ai/` 开头**：

```
$ node -e "const p=require('./libs/dsh-api/package.json'); console.log(Object.keys(p.devDependencies).length,
  Object.keys(p.devDependencies).every(k=>k.startsWith('@deepseek-ai/')))"
18 true
```

### 6. 八包 verify ≥ 902；`agent:verify` 0；boundaries 0；`eslint libs` 0

```
$ NODE_ENV=test pnpm -s nx run-many -t verify \
    -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects \
    --outputStyle=static
      Tests  217 passed (217)          # dsh-archify-projects
ℹ tests 15   ℹ pass 15   ℹ fail 0   ℹ skipped 0      # dsh-cockpit
ℹ tests 69   ℹ pass 69   ℹ fail 0   ℹ skipped 0      # dsh-leftpanel
ℹ tests 14   ℹ pass 14   ℹ fail 0   ℹ skipped 0      # dsh-design-system
ℹ tests 34   ℹ pass 34   ℹ fail 0   ℹ skipped 0      # dsh-plugin-updater
ℹ tests 83   ℹ pass 83   ℹ fail 0   ℹ skipped 0      # dsh-context-domains
ℹ tests 360  ℹ pass 360  ℹ fail 0   ℹ skipped 0      # dsh-horon
ℹ tests 110  ℹ pass 110  ℹ fail 0   ℹ skipped 0      # dsh-credentials-vaultwarden
 NX   Successfully ran target verify for 8 projects and 12 tasks they depend on
exit=0
```

合计 **902 通过 / 0 失败 / 0 跳过**（217+15+69+14+34+83+360+110），与基线一致；没有测试被跳过、
删除或改松。

```
$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；8 个包 902 个测试（fail=0, skipped=0）
  gate  agent:selftest                    — exit=0
  gate  workspace-tools:boundaries        — exit=0
  gate  workspace-tools:dsh-compat        — exit=0
  gate  workspace-tools:selftest          — exit=0
  gate  workspace-tools:mobile-runtime    — exit=0
  gate  contract-guard:verify             — exit=0
  gate  nx-verify                         — exit=0 · 8 个包 · 902 tests / 0 fail / 0 skip / 0 todo / 0 cancelled
exit=0

$ pnpm -s nx run workspace-tools:boundaries --skip-nx-cache
workspace protocol check ok: 14 packages
✖ 11 problems (0 errors, 11 warnings)
 NX   Successfully ran target boundaries for project workspace-tools
exit=0

$ pnpm exec eslint libs
exit=0
```

11 条 warning 与 K2 基线相同（全在 `apps/*` 与 `packages/dsh-mobile-plugin` 的预存 `eslint-disable` 指令上），
`libs/dsh-api` 无新增 warning。

### 7. 清单真实：118 条逐条核对 + 5 条服务名 grep

逐条核对（每条 `file:line` 那一行含 `name` 或 `via` 的常量名；`via` 7 条）：

```
$ node -e "…读 api-inventory.json，逐条核对 file:line…"
entries: 118 uses.total: 118 names.total: 50 sum(uses.counts): 118 via: 7 line-mismatch: 0
```

抽查 5 条服务名（三种写法都用能覆盖的 grep；`grep -v packages/dsh-mobile-plugin` 与清单范围一致）：

```
$ for name in agentPresets configEditor credentials llm workspaceRegistry; do
    grep -rnE "ctx\??\.get\??\.?\('$name'\)" packages | grep -v node_modules | grep -v packages/dsh-mobile-plugin; done
packages/dsh-context-domains/lib/catalog.js:57:  const presets = ctx.get?.('agentPresets')
packages/dsh-horon/index.js:259:  const editor = ctx.get('configEditor')
packages/dsh-horon/index.js:1210:    refreshModelCredentials(ctx.get('credentials'))
packages/dsh-context-domains/lib/compaction.js:64:      return ctx.get('llm')
$ grep -rnE "serviceOf(<[^>]*>)?\([^)]*'workspaceRegistry'" packages | grep -v node_modules | grep -v packages/dsh-mobile-plugin
packages/dsh-archify-projects/src/host/workspace.ts:34:  const registry = serviceOf<WorkspaceRegistryLike>(ctx, 'workspaceRegistry')
```

清单里这 5 条的条目（`kind/name/file/line`）：

```
agentPresets      packages/dsh-context-domains/lib/catalog.js:57
configEditor      packages/dsh-horon/index.js:259
credentials       packages/dsh-horon/index.js:1210
llm               packages/dsh-context-domains/lib/compaction.js:64
workspaceRegistry packages/dsh-archify-projects/src/host/workspace.ts:34
```

## 其他说明

- **依赖**：18 个 `@deepseek-ai/*` 全在 `devDependencies`，无 `dependencies` / `peerDependencies`，
  全部钉死（无 `^`/`~`）；`pnpm-lock.yaml` 本轮只增 16 行（`dsh-attachment` 与
  `packages/dsh-harness` importer）。
- **清单范围**：默认扫 `packages`、`modules`、`libs`；排除 `packages/dsh-mobile-plugin`
  （lead 指定，M4 搬走；新扫描器下若纳入会多 **60 处使用 / 32 个文件**，总数 118 → 178 使用、
  50 → 74 名字，见 `BLOCKED.md` §3）、`packages/dsh-archify-projects/lib`（tsdown 产物）、
  `packages/dsh-design-system/client`（build 生成物），以及 test/scripts/skills/locale/design/docs 等。
- **口径**：`uses` 是使用处（含一次 `cockpit.page` 注册产生的 3 条：slot inject + slot register + page key），
  `names` 是按 kind 去重后的名字数；要回答「依赖多少 DSH 接口」看 `names`。
- **地界**：本轮只改 `libs/dsh-api/**`、`pnpm-lock.yaml`（安装产生）、`docs/plan/worklog/k3/**`；
  根 `package.json` / `nx.json` / `tsconfig*` / `eslint*` / `tools/**` / 八个包都没动。
  合并 `refactor/harness` 是把集成分支带进 `wp/k3`（提交 `ec1842f`），没有反向改集成分支。
- `dsh-invariants` 不钉、`schemastery` 钉 3.20.0、`dsh-attachment` 补钉的原因分别见 `BLOCKED.md` §1、§2、§2b。

## 交付

- 提交：`87c9c8d fix(K3): 清单补 serviceOf 与注入子 ctx 事件，uses/names 分开，钉 dsh-attachment`
  （`libs/dsh-api/**` + `pnpm-lock.yaml`）；合并提交 `ec1842f`；
  随后一笔只加 `docs/plan/worklog/k3/{PROGRESS,BLOCKED,RESULT}.md`。
- 工作树干净：提交后 `git status --porcelain | wc -l` → `0`。
- 没有起常驻进程：没启动 DSH，没起服务；临时副本 `k3-reverse` / `k3-reverse2` 的探针文件已删
  （保留副本本体与 `node_modules` 软链，未提交）；Nx daemon 已停。
