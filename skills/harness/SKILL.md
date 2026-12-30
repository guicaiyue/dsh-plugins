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
pnpm agent:verify                            # 全局门禁 + 基线里登记包的测试数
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
- 检查：`pnpm -s nx run workspace-tools:boundaries`（也是 `pnpm agent:verify` 的门禁）。

## 验：改完模块要跑的检查

```bash
pnpm -s nx run dsh-harness:manifest:check          # 生成物与清单一致
pnpm -s nx run mod-<id>:verify                     # tsc -p 模块 tsconfig + node --test 模块测试（不起 DSH）
pnpm -s nx run dsh-harness:build                   # 清单 check → tsdown 宿主/浏览器构建 → 产物检查（块名、require.async、没打进第二份 React）
pnpm -s nx run dsh-harness:test                    # kernel 行状态测试 + 浏览器产物检查（加了一行/一页之后最容易红的就是它）
pnpm -s nx run dsh-api:verify                      # 接口清单 --check + 类型检查
pnpm -s nx run workspace-tools:pages               # 静态页面接线：清单 pages ↔ K13 page-catalog / baseline（0.1s，点名要改的文件）
pnpm agent:verify                                  # 全局门禁（含设计生成物正文）+ 无缓存测试计数
```

- 模块测试不启动 DSH 服务；凭证模块自检需要已安装的 DSH 类型文件。运行全量检查前用临时目录覆盖 `DSH_HOME`，不写用户 profile。
- **接口清单生成器会代你跑**：`add-module` / `add-page` / `remove-module` 落盘后会依次跑
  `node tools/harness-manifest/generate.mjs` 与 `node libs/dsh-api/scripts/inventory.mjs --write`
  （生成的模块带 `export const inject = ['webServer']` 这类使用处，不跟着重写的话
  `dsh-api:inventory:check` 与根 `pnpm verify` 会红）。手工改模块源码后自己跑一次
  `node libs/dsh-api/scripts/inventory.mjs --write`，用 `--check` 验。
- `dsh-harness:test` 的期望值从 `packages/dsh-harness/src/generated/modules.ts` 的 `HOST_ROWS` / `MODULES`
  推导，所以「加一行模块」不会假红；浏览器产物检查要求每个块 `require("react")` **或**
  `require("react/jsx-runtime")`（只用 JSX、不用 hook 的页面只有后者）。
- `pnpm agent:verify` 默认选择基线里登记的包；`--all-projects` 扩展到全部 `verify` 项目。开发自检不能代替合入验收。
- 加页面/加模块后 `workspace-tools:pages` 会红：新页面不在 `page-catalog.mjs` / `baseline.json` 里。
  它会把**还要手改的文件**（模块 pin 测试 / 跨模块顺序 pin / 页面目录 / K13 基线 / 文案表）和命令
  一次性打印出来；生成器收尾也会自动跑它。

## 棘轮只咬基线里登记的包（重要）

`pnpm agent:verify` 的「每包测试数只许长不许退」**只覆盖** `tools/baseline/verify-baseline.json` 里登记的包。
包清单与期望测试数以 `tools/baseline/verify-baseline.json` 为准（`expectedPerPackage` / `expectedBaseline`；
生成器收尾会现算，不写死在文档里）。`tools/baseline/` 归 K1 / 主会话；比基线多即通过（会提示
「基线可更新」），比基线少才红。先用 `node tools/baseline/record.mjs` 查看实测，再由基线负责人显式加 `--write`；失败不改基线、不清共享 Nx 缓存。

新模块 `mod-<id>` **不在**这份名单里：删掉它的测试，`pnpm agent:verify` 仍然绿，
只有 `pnpm -s nx run mod-<id>:verify` 的用例数会变小。而 `dsh-harness` / `kernel` 在名单里，
删它们的测试会真的红（这也是「加模块后 dsh-harness:test 假红」必须修的原因）。

要让新模块真正被咬住，两步：先由基线主人把新项目加进 `tools/baseline/record.mjs` 的 `PACKAGES`（`tools/baseline/` 归 K1 / 主会话），
再 `node tools/baseline/record.mjs --write` 重录。这两步不在生成器地界，生成器不代写。

```bash
node tools/generators/drill.mjs --reverse   # 在 /tmp 副本里模拟「mod-probe 已进基线」，删掉生成的测试 → agent:verify 必红 → 还原 → 绿
```

## 合入与发布：验证候选产物

- 本地在含目标分支当前提交的干净候选上跑 `pnpm verify:candidate`，得到回执后再用 `--check` 复查。候选或目标分支变动，旧回执作废；见 `tools/verification/README.md`。
- `pnpm verify:smoke` 在隔离 DSH 里验会话观测的真实鼠标和键盘路径，不用共享 3080；候选默认从源码构建，只有显式提供 `K13_PACKAGE_SOURCE` 才装给定 tarball。发版工作流装刚打出的包再跑同一冒烟。
- PR/合入组按实际检出提交运行全局门禁、包测试，并按路径策略决定是否冒烟。`verify:inventory` 不吃 Nx 缓存，只验运行时用的 `usage.ts`、`catalog.ts` 正文；不会自动重生成。

## 页面基线（K13 整包页面测试）——生成的新页面**不在**里面

`packages/dsh-harness/tests/pages/` 是 K13 的 Playwright 整包页面测试，跑起来要起隔离 DSH（端口 13187、隔离 `DSH_HOME`），
SH5 之后它的口径是「**装现役装配**」：

- `start-dsh.mjs` 的 `PACKAGES` **只装 `dsh-harness`**（八个旧插件包全部已删，最后一个是 ME4 删的 `dsh-horon`）；
- 驾驶舱、左侧面板、设计系统页由 `dsh-harness` / `modules/shell` 提供；页面全部来自各模块
  `module.json` 的 `pages`（现役没有旧插件包，`cockpit.page` 槽通道只留给独立插件）；
- `pages.spec.mjs` 的页面基线（key / 顺序 / 标签）冻结；加页面时生成器**不会**代你改
  `page-catalog.mjs` 与 `baseline.json`，模块清单里的新页面**不在**这份基线里；
  `workspace-tools:pages` 会静态点名缺页/多页/顺序错。

所以：**生成器加出来的页面不在 K13 页面基线里**，`K13_UPDATE_BASELINE=1` 也只会录进
`page-catalog.mjs` 里手写过的选择器。在那之前：

- 加页面要手改：模块 pin 测试、`modules/memory/test/pages-contract.test.mjs`（跨模块顺序）、
  `page-catalog.mjs`（选择器必须来自真实 DOM）、K13 `baseline.json`（真跑录，不自动写）、
  可选 `libs/kernel/src/locale.ts` 与 `tools/contract-guard/identifiers.json`；
- 干净 checkout 没有 `modules/memory/horon-src`（发布生成物）：先跑
  `node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>`，再
   `cd packages/dsh-harness && K13_UPDATE_BASELINE=1 pnpm exec playwright test tests/pages` 录基线；
- 改模块/加页面跑上面那六条 + `pnpm agent:verify`；K13 页面测试本身不在 `pnpm agent:verify` 里；
- 不要在没有隔离环境时硬跑它，也不要为了「让它绿」去改 `baseline.json`。

## 演练与自测

```bash
node tools/generators/drill.mjs        # 本工作树：add-module → manifest:check / mod-probe:verify / build / dsh-harness:test /
                                       #   dsh-api:verify / agent:verify → add-page → 再来一遍 → remove-module → 再来一遍
                                       #   → 三份装配产物 + 接口清单 sha256 必须逐字节回到演练前
node tools/generators/drill.mjs --reverse   # 反向验证（副本）：删掉生成的测试，基线棘轮必须红
pnpm -s nx run tools:test              # 生成器自己的自测（模板、命名、查重、清单生成器接线）
```

> 演练里加模块/加页面后 `agent:verify` 会因 `workspace-tools:pages`（新页不在页面目录/基线）
> 与 `mod-memory` 的跨模块顺序 pin 而红——这是设计意图；只验生成物本身用 `--skip-verify`。

## 迁移与发布演练（R2/R3）

- 旧八插件 → `dsh-harness` 的迁移步骤与数据路径：`docs/migration-from-eight-plugins.md`。
- `pnpm -s release:migration-check`：隔离 DSH 里从 `main` 的旧八包起、卸旧、装新，断言数据都在 + 12 页全开
  （`--reverse left-panel` 反向验证数据断言会红）；`pnpm -s release:drill`：本地桩按 Release 地址装 +
  K13 整包页面测试，再让更新器走 mock GitHub API 从 0.1.0 升到 0.2.0（含 500 降级 / 资产版本坏 / 404）。
- K13 的 `start-dsh.mjs` 支持 `K13_PACKAGE_SOURCE=<tarball 绝对路径 | http(s) URL>`：设了就不现构建、
  改成 `plugin add <来源>` 装发布态；默认（空）行为不变。K13 用户层补丁把 updater `apiBase` 钉到
  `http://127.0.0.1:9`（测试装配；产品默认仍是 `https://api.github.com`）。

## 别做的事

- 不要手改 `cordis.patch.yml` / `packages/dsh-harness/package.json` 的 `exports`·`files` / `src/generated/modules.ts`。
- 不要在 `modules/**` 里 import 旧插件包（`packages/dsh-*`）或别的模块。
- 不要因为门禁红就删测试、`test.skip`、放宽断言、改阈值——`agent:verify` 的门禁专门抓 `skipped` / `todo` / `tests=0`。
- 不要在模块顶层写副作用；`apply` 里的一律包进 `ctx.effect`。
- 不要把数据写进仓库或 profile：用 `@dsh-harness/kernel` 的 `resolveModuleDataDir('<id>')`（`$DSH_HOME/dsh-harness/modules/<id>/`）。
- 不要删 `modules/shell`、`modules/memory`（M1 的示例模块，生成器默认拒绝，除非 `--force`）。
