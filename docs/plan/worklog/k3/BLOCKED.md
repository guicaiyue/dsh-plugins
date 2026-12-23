# K3 BLOCKED（卡点 / 事实冲突 / 地界外建议 / 需要后续包接手的事）

没有做到一半卡住的任务（没有验收连败 3 次，也没有「不改地界外文件就过不了」的验收）。
以下是任务书与 registry 事实的冲突、lead 已确认的处理，以及需要后续工作包接手的事。

## 1. `@deepseek-ai/dsh-invariants` 不装（任务书点名要钉，但 `0.3.0-rc.1` 不存在；lead 已确认）

任务书说「至少包括 `cordis`、`dsh-credentials`、`dsh-home-paths`、`dsh-tools`、`dsh-invariants`，
版本钉死在 `0.3.0-rc.1`；装之前用 `npm view <包>@0.3.0-rc.1 version` 逐个核版本存在」。核对结果是它不满足：

```
$ npm view @deepseek-ai/dsh-invariants@0.3.0-rc.1 version
npm error code E404
$ npm view @deepseek-ai/dsh-invariants versions --json | tail
  "0.1.7-rc.1", "0.1.7-rc.2", "0.2.0-rc.1", "0.2.0-rc.2"
$ npm view @deepseek-ai/dsh-invariants dist-tags --json
{ "alpha": "0.1.7-alpha.2", "latest": "0.0.1-rc.1", "next": "0.2.0-rc.2" }
```

体测的 DSH 0.3.0-rc.1 依赖闭包里也没有它：

- `/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/` 下没有 `dsh-invariants`（390 个包）；
- `@deepseek-ai/dsh@0.3.0-rc.1` 的 `package.json` 的 `dependencies` 里没有它；
- 仓库里唯一引用是 `packages/dsh-mobile-plugin/package.json:149` 的 `devDependencies` `0.1.1-rc.2`（旧线），
  而 mobile-plugin 不在这八个合包目标里。

**处理（lead 已确认）**：不装；不为了凑任务书改钉 `0.2.0-rc.2`（那和体测的 DSH 不是一条线，会让类型入口失真）。
以后 DSH 0.3 真的需要它（或出了兼容 0.3 的版本）再加，加时钉与当时体测 DSH 一致的版本。
其余四个「至少项」已 `npm view` 核实存在并钉上：`cordis@4.2.0`、`dsh-credentials@0.3.0-rc.1`、
`dsh-home-paths@0.3.0-rc.1`、`dsh-tools@0.3.0-rc.1`。

## 2. `@deepseek-ai/schemastery` 钉 `3.20.0`（不是 `0.3.0-rc.1`，它不是 `dsh-*` 服务包）

`@deepseek-ai/schemastery` 是 DSH 也在用的通用 schema 库（DSH 0.3.0-rc.1 声明 `~3.20.0`，本机树装的
`3.20.0`），版本线不是 `0.3.0-rc.1`。八个包里 `dsh-credentials-vaultwarden` 直接 `import z from
'@deepseek-ai/schemastery'`，所以钉 `3.20.0`（与体测 DSH 树一致）。`@deepseek-ai/cordis` 同理由任务书
指定为 `4.2.0`（DSH 0.3.0-rc.1 的 `~4.2.0`）。

## 2b. 补钉 `@deepseek-ai/dsh-attachment@0.3.0-rc.1`（返修轮，检查发现）

检查的 `tsc --traceResolution` 发现：`@deepseek-ai/dsh-llm@0.3.0-rc.1` 的 `.d.ts` 里间接 import
`@deepseek-ai/dsh-attachment`，而根 `node_modules` 里被 mobile 旧线占着 `0.1.1-rc.2`（`dsh-llm` 没把
它声明成 dependency，靠 hoist 兜底，`skipLibCheck` 又让漂移不报错）。

处理：在 `libs/dsh-api` 的 `devDependencies` 直接钉 `@deepseek-ai/dsh-attachment@0.3.0-rc.1`
（`npm view @deepseek-ai/dsh-attachment@0.3.0-rc.1 version` → `0.3.0-rc.1`，存在）。钉完
`tsc -p libs/dsh-api/tsconfig.json --traceResolution | grep dsh-attachment` 实测解析到：

```
Found 'package.json' at '…/libs/dsh-api/node_modules/@deepseek-ai/dsh-attachment/package.json'
… was successfully resolved to '…/libs/dsh-api/node_modules/@deepseek-ai/dsh-attachment/lib/types/index.d.ts'
  with Package ID '@deepseek-ai/dsh-attachment/lib/types/index.d.ts@0.3.0-rc.1+@deepseek-ai/cordis@4.2.0'
```

这是「类型 oracle 纯度」的补丁，不是八个包运行时依赖；根 hoist 的旧线仍在，但 `libs/dsh-api` 的解析
优先取到 0.3 线。`dsh-attachment` 现在是 18 个 devDependencies 之一。

## 3. 清单排除 `packages/dsh-mobile-plugin`（lead 指定）

主清单不扫 mobile-plugin。若把它算进去会多 **60 处使用 / 32 个文件**（service 42、inject 7、event 5、slot 6；
总数 118 → 178 处使用 / 50 → 74 个名字），在临时副本里去掉那条排除实测得到（返修轮的新扫描器）：

```
{ "usesWithMobile": 178, "namesWithMobile": 74, "mobileUses": 60,
  "byKind": {"service":42,"inject":7,"event":5,"slot":6}, "files": 32 }
```

**留给 M4**：mobile-plugin 搬走 / 合入后，如果要把它的接口使用并进主清单，只需删掉
`libs/dsh-api/scripts/inventory.mjs` 的 `EXCLUDED_PATH_NOTES['packages/dsh-mobile-plugin']` 一项
（`--roots` 不用改，`packages` 根本来就在扫），然后 `--write` 重生成。
另外 mobile-plugin 的 `package.json` 还钉着一批旧线 DSH 包（如 `dsh-tools@0.1.1-rc.2`、
`dsh-invariants@0.1.1-rc.2`），那是它自己的 pin，不在 K3 地界，没动。

## 4. 验收 3 的 grep 形式：源码里 service 有三种写法，字面 `ctx.get('…')` 只占 3/26 处

清单里的 `service` 来自 `ctx.get('…')`、可选调用 `ctx.get?.('…')` / `ctx?.get?.('…')`，以及服务 helper
`serviceOf(ctx, '…')`（源码三种都有，是真实调用，不是误报）。返修后共 26 处 / 12 个名字：

- 3 处是 `ctx.get('…')`：`configEditor`、`credentials`、`llm`；
- 8 处是 `ctx.get?.('…')` / `ctx?.get?.('…')`：`agentPresets`、`agents`、`pluginManager`、`skills`。
- 15 处是 `serviceOf(ctx, '…')`：`workspaceRegistry`、`sessionController`、`sessionProjections`、
  `agentDefaultModel`、`agents`、`agentPresets`、`connection`（检查退回前漏掉，返修轮补上）。

所以只按字面 `grep -rn "ctx.get('…')"` 只会命中 3 个名字，另外 9 个名字会「查无此行」。核实一条 service 请用
（`dsh-api.md` 规则表与 README「怎么手工核实一条 service」也写了）：

```sh
grep -rnE "ctx\??\.get\??\.?\('agentPresets'\)" packages | grep -v packages/dsh-mobile-plugin
# packages/dsh-context-domains/lib/catalog.js:57:  const presets = ctx.get?.('agentPresets')
grep -rnE "serviceOf(<[^>]*>)?\([^)]*'workspaceRegistry'" packages | grep -v packages/dsh-mobile-plugin
# packages/dsh-archify-projects/src/host/workspace.ts:34:  const registry = serviceOf<WorkspaceRegistryLike>(ctx, 'workspaceRegistry')
```

**给检查者的提示**：这不是清单造假——118 条逐条核对过，每条 `file:line` 那一行都含 `name` 或 `via` 的常量名
（0 例外，见 `RESULT.md` 验收 3）。如果检查按字面 grep 没命中，请换成上面这条 `\??` 的写法，或直接看清单
给的 `file:line`。

## 5. 清单条目多了一个可选的 `via` 字段

任务书写「字段：kind / name / 文件:行」。有 7 条的实参是同文件常量，`line` 那行显示的是常量名、不是字面量名：

| 常量 | 解析值 | 位置 |
| --- | --- | --- |
| `PAGE_SLOT` | `cockpit.page` | `packages/dsh-cockpit/client.js:111,264` |
| `SLOT` | `sidebar.panellist` | `packages/dsh-leftpanel/client/client.js:1294,1569` |
| `PANEL_ID` | `archify-projects` / `credentials-vaultwarden` / `dsh-horon` | 三个 page 注册处 |

为了让每条都能被 grep 核实，条目多记可选 `via`（常量名），`dsh-api.md` 用「（via `常量名`）」标出；
不关心它的消费者忽略即可。`src/inventory.ts` 的 `DshApiUse` 里 `via?: string`。

## 6. 消费者（K4 等）怎么依赖这个库

- 本库是 `private` 的**仓库内类型入口**，不是要发 npm 的运行时包；消费者把
  `@dsh-harness/dsh-api` 写进自己的 **`devDependencies`**（`workspace:*` 即可；类型擦除后无运行时依赖），
  不要写进 `dependencies` / `peerDependencies`——那样会把一个 `private` 包含进发布物，且
  `workspace-tools:boundaries` 之外的发布检查也会不喜欢。
- 四个入口：`/`、`/host`、`/browser`、`/inventory`。消费者 tsconfig 继承根 `tsconfig.base.json`
  （`moduleResolution: Bundler`）即可解析 `exports` 的 `types` 条件。已在副本里用 `tsconfig.harness.json`
  的严格设置模拟 K4 导入四个入口，退出码 0（见 `RESULT.md` 验收 5）。
- 声明合并（`SlotMap` / `SlotFactoryMap` / `LocaleNamespaceMap`）仍要在原模块上做：
  `declare module '@deepseek-ai/dsh-client-ui-slots' { … }`，不要在本库上合并（README 已写）。

## 7. 地界外的文档建议（没改，留给后续 / lead）

1. `libs/README.md` 的「现状」仍写「M1/K2 只立目录与规则；共享库在后续工作包（M2+）按需从
   `packages/dsh-*` 抽出来」——K3 之后已经有 `libs/dsh-api`，建议补一句（不在 K3 地界，未动）。
2. 根 `package.json` 没有 `dsh-api` 相关脚本入口；K3 地界只允许在根 `package.json` 加 `devDependencies`，
   所以没加脚本，入口用 Nx 目标（`pnpm -s nx run dsh-api:typecheck|inventory:check|inventory:write|verify`）。
   若以后想有 `pnpm run api:inventory` 这类根脚本，由管根文件的工作包加。
3. `docs/plan/briefs/K3.md` 的「至少包括 … dsh-invariants」与 registry 事实不符（§1），任务书本身没改。

## 8. 环境事实

- 工作树初始无 `node_modules`：先 `pnpm install --frozen-lockfile`（1.6s，exit 0），再加依赖 `pnpm install`
  （exit 0）。装依赖时 pnpm 提示「Agent skills awaiting approval: tsdown」与 peer warnings，与 K3 改动
  无关（K1 已有），未使用 `pnpm approve`。
- 返修轮先把 `refactor/harness` 合进 `wp/k3`（`ec1842f`），再 `pnpm install`（exit 0）。
- 临时副本：`/home/xirizhi/work/tmp/2026-12-23/k3-reverse`（首轮）与 `k3-reverse2`（返修轮）用于反向验证，
  未提交；结束时已清掉探针文件，只留工作树副本 + node_modules 软链。没有起任何常驻进程（没启动 DSH）。

## 9. 合并 `refactor/harness` 后的两处整合事实（留给主会话 / 后续包）

1. **`refactor/harness` 的锁文件缺 `packages/dsh-harness` importer**：`refactor/harness` 里有
   `packages/dsh-harness/package.json`（K13 加的），但它的 `pnpm-lock.yaml` 没有
   `packages/dsh-harness: {}` importer，直接 `pnpm install --frozen-lockfile` 会报 lockfile 过期。
   K3 返修轮合并后 `pnpm install` 自动补上了这一项（`pnpm-lock.yaml` 里 `+  packages/dsh-harness: {}`），
   否则本工作树的 `--frozen-lockfile` 不成立。这不是 K3 的逻辑改动，但必须在合并时带上，
   否则下一条 `pnpm install --frozen-lockfile` 会失败。合并后用
   `pnpm install --frozen-lockfile --lockfile-only` 复核 exit 0。
2. **`modules/` 目前没有 Nx 项目 → PR 的 affected CI 不会因 `modules/` 改动跑 `dsh-api:verify`**：
   检查实测「改 `modules/README.md` → `nx show projects --affected` 输出为空」。当前 `modules/`
   只有 README，还没有实际源码，所以暂无实际影响；**留给 M2**：模块各自有 `project.json` 后，
   改 `modules/<模块>` 会自然把 `dsh-api`（verify inputs 含 `libs/**` 与 `modules/**`）带进 affected。
   在那之前，`modules/` 的改动只在合入 main 的 `run-many -t verify` 里覆盖。
