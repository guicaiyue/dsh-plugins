---
name: harness
description: 在 dsh-plugins 仓库里给合包 dsh-harness 加一个业务模块、加一个页面、或者改完模块后确认「装配产物 / 门禁 / 基线」怎么过时使用。用户说「加模块」「加页面」「modules/」「cordis.patch.yml」「装配」「manifest:check」「agent:verify」时加载。
---

# dsh-harness：加模块、加页面、怎么验

这份 skill 只说**这个仓库里验证过的**做法。命令都在本仓库工作树里跑过，输出贴在 `docs/plan/worklog/k8/RESULT.md`。

## 一分钟版

```bash
pnpm nx g tools:add-module <id> --dry-run      # 先看会建哪些文件（不落盘）
pnpm nx g tools:add-module <id>                # 建 modules/<id>/ 并重生成装配产物
pnpm nx g tools:add-page <module> <page-id>    # 给已有模块加页面
pnpm nx g tools:remove-module <id>             # 删模块并恢复装配产物（add-module 的逆操作）
pnpm agent:verify                              # 全仓 7 道门禁 + 基线八包测试数
```

生成器是 **Nx 本地生成器**，在 `tools/generators/`（Nx 项目名 `tools`，集合名就是 `tools`）。
**生成出来不等于门禁通过**——按下面「验」逐条跑。

## 为什么是生成器

「怎么做才对」写在生成器里，不靠记：

- `modules/<id>/module.json` 是单一真源；行 id / subpath / 页面 key / 组件文件名全仓唯一，生成器先查重再写。
- 三份装配产物由 `tools/harness-manifest/generate.mjs` 从清单算出来，生成器落盘后调它，不手写第二份逻辑。
- 测试、`AGENTS.md`、`README.md` 都是模板产物，形状对齐已有的 `modules/shell`、`modules/memory`。

## 单一真源与三份装配产物

真源：`modules/<id>/module.json`（字段见 `tools/harness-manifest/module.schema.json`）。
生成物（**不要手改**）：

| 生成物 | 内容 |
| --- | --- |
| `packages/dsh-harness/cordis.patch.yml` | 根行 + 每个模块宿主行（`dsh-harness/<subpath>`） |
| `packages/dsh-harness/package.json` 的 `exports` + `files` | 每个宿主行的子路径入口 |
| `packages/dsh-harness/src/generated/modules.ts` | 宿主与浏览器共用的模块元数据（行、页面、CLIENT_INJECT） |

```bash
pnpm -s nx run dsh-harness:manifest:write   # 按清单重写三份产物
pnpm -s nx run dsh-harness:manifest:check   # 只比对；不一致退出 1 并逐条点名文件
```

改了 `module.json` 不重生成 → `manifest:check`、`dsh-harness:build`、模块自带的测试都会红。

## 一个模块长什么样

`pnpm nx g tools:add-module probe` 产出（`probe` 换成你的 id）：

| 文件 | 作用 |
| --- | --- |
| `modules/<id>/module.json` | 单一真源：宿主行、页面、浏览器贡献 |
| `modules/<id>/project.json` | Nx 项目 `mod-<id>`，标签 `type:module`，targets `typecheck` / `test` / `verify` |
| `modules/<id>/tsconfig.json` | 继承 `tsconfig.harness.json`（strict + JSX） |
| `modules/<id>/src/host/index.ts` | 宿主行入口：`name` = `harness-<id>`、`inject = ['webServer']`、`apply` 里注册匿名信息路由 `/api/harness/<id>/info` |
| `modules/<id>/src/client/<Name>Page.tsx` | 页面组件（`add-module` 用 `<Name>Page`，`add-page` 用 `<PageId>Panel`） |
| `modules/<id>/test/<id>.module.test.mjs` | 清单 ↔ 文件 ↔ 装配产物的契约 |
| `modules/<id>/test/<id>.host.test.mjs` | 直接 import `src/host/index.ts`，用假 ctx 断言路由与响应（不启动 DSH） |
| `modules/<id>/README.md` / `AGENTS.md` | 模块说明 / 给 agent 的边界、数据目录、对外标识、测试命令 |

命名规则（都是全仓唯一，生成器会拦住撞车）：

| 名字 | 值 | 例子 |
| --- | --- | --- |
| 模块 id | kebab-case，等于目录名、等于 subpath | `probe` |
| 行 id | `harness-<id>` | `harness-probe` |
| 行名 | `dsh-harness/<id>`（= `package.json` 的 `./<subpath>`） | `dsh-harness/probe` |
| 页面 key | `harness-<id>`（`add-page` 是 `harness-<page-id>`） | `harness-probe-page` |
| 页面组件文件名 | PascalCase，**去掉扩展名后全仓唯一**（浏览器块按它命名 `client.<名字>.js`） | `ProbePage.tsx` / `ProbePagePanel.tsx` |

## 模块边界

- `type:module` **只能依赖 `type:shared`**（`libs/*`，例如 `@dsh-harness/kernel`）：不许 import `packages/dsh-*`（旧插件包）、
  不许 import 别的模块或应用，模块之间也不许互相 import。
- 装配不写代码：宿主行与页面只登记在 `module.json`，靠 `cordis.patch.yml` 装配。
- 浏览器端只有一个入口（包根行），每个页面拆成 `client.<组件文件名>.js` 按需块。
- 检查：`pnpm -s nx run workspace-tools:boundaries`（也是 `pnpm agent:verify` 的第 2 道门禁）。

## 验：改完模块要跑的四条

```bash
pnpm -s nx run dsh-harness:manifest:check          # 生成物与清单一致
pnpm -s nx run mod-<id>:verify                     # tsc -p 模块 tsconfig + node --test 模块测试（不起 DSH）
pnpm -s nx run dsh-harness:build                   # 清单 check → tsdown 宿主/浏览器构建 → 产物检查（块名、require.async、没打进第二份 React）
pnpm agent:verify                                  # 7 道门禁：selftest / boundaries / dsh-compat / tools:selftest / mobile-runtime / contract-guard / nx-verify
```

- 模块测试不需要 DSH、不连网络、不写 `~/.dsh`；`node --test modules/<id>/test` 单独跑也行。
- 新代码若用了 DSH 服务（`ctx.get('…')`、`export const inject = [...]`、`slots.register`），要同步接口清单：
  `node libs/dsh-api/scripts/inventory.mjs --check`（不一致就退出 1；`--write` 重生成 `libs/dsh-api/api-inventory.json` 与 `dsh-api.md`）。
  **生成器产出的模块会多一条 `inject: webServer` 使用记录**，所以演练期间这条 check 会红，删掉演练模块后恢复 —— 这是清单口径，不是 bug。
- `pnpm agent:verify` 只跑基线八包（`tools/baseline/verify-baseline.json`），新模块不在其中（见下节）。

## 棘轮只咬基线八包（重要）

`pnpm agent:verify` 的「每包测试数只许长不许退」**只覆盖** `tools/baseline/verify-baseline.json` 里登记的包：
现在还是八个旧包（cockpit / leftpanel / design-system / context-domains / horon / updater / vaultwarden / archify，合计 902）。
新模块 `mod-<id>` 的测试**不在**这个棘轮里：删掉它的测试，`pnpm agent:verify` 仍然绿，只有 `pnpm -s nx run mod-<id>:verify`
的用例数会变小。

要让新模块真正被咬住，两步：先由基线主人把新项目加进 `tools/baseline/record.mjs` 的 `PACKAGES`（`tools/baseline/` 归 K1 / 主会话），
再 `node tools/baseline/record.mjs` 重录。这两步不在生成器地界，生成器不代写。

```bash
node tools/generators/drill.mjs --reverse   # 在 /tmp 副本里模拟「mod-probe 已进基线」，删掉生成的测试 → agent:verify 必红 → 还原 → 绿
```

## 页面基线（驾驶舱整包测试）

`packages/dsh-harness/tests/pages/` 是 Playwright 的整包页面测试，需要起隔离 DSH（端口 13187、隔离 `DSH_HOME`）。
加页面后要么重录那份 `baseline.json`（`K13_UPDATE_BASELINE=1 pnpm exec playwright test`，cwd 在 `packages/dsh-harness`），
要么至少知道它会因为「页面清单变了」而红。**它不在 `pnpm agent:verify` 里**，也不许在没有隔离环境时硬跑。

## 演练与自测

```bash
node tools/generators/drill.mjs        # 本工作树：add-module → manifest:check / mod-probe:verify / build / agent:verify → add-page → 再来一遍 → remove-module → agent:verify
node tools/generators/drill.mjs --reverse   # 反向验证（副本）：删掉生成的测试，基线棘轮必须红
pnpm -s nx run tools:test              # 生成器自己的自测（模板、命名、查重、清单生成器接线）
```

## 别做的事

- 不要手改 `cordis.patch.yml` / `packages/dsh-harness/package.json` 的 `exports`·`files` / `src/generated/modules.ts`。
- 不要在 `modules/**` 里 import 旧插件包（`packages/dsh-*`）或别的模块。
- 不要因为门禁红就删测试、`test.skip`、放宽断言、改阈值——`agent:verify` 的门禁专门抓 `skipped` / `todo` / `tests=0`。
- 不要在模块顶层写副作用；`apply` 里的一律包进 `ctx.effect`。
- 不要把数据写进仓库或 profile：用 `@dsh-harness/kernel` 的 `resolveModuleDataDir('<id>')`（`$DSH_HOME/dsh-harness/modules/<id>/`）。
- 不要删 `modules/shell`、`modules/memory`（M1 的示例模块，生成器默认拒绝，除非 `--force`）。
