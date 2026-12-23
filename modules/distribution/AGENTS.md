# modules/distribution —— 给接手这个模块的 agent

`Distribution` 模块。先读 `../../AGENTS.md`、`../../modules/README.md`、`../../skills/harness/SKILL.md`。

## 边界

- 只许依赖 `type:shared`（`libs/*`，例如 `@dsh-harness/kernel`）；**不许** import 旧插件包
  （`packages/dsh-*`）、别的模块或应用。模块之间也不许互相 import。
- 装配不写代码：宿主行与页面只登记在 `module.json`，由 `tools/harness-manifest/generate.mjs`
  写进 `packages/dsh-harness/cordis.patch.yml`、`package.json` 的 `exports`/`files`、
  `src/generated/modules.ts`。**不要手改那三份产物**；改完清单跑
  `pnpm -s nx run dsh-harness:manifest:write`，用 `manifest:check` 验。
- 页面只登记到 `cockpit.page` 插槽（`module.json.client.slot`）；不要注册侧栏入口或主面板。
- 浏览器端没有自己的模块：`dsh-harness` 只有一个浏览器入口（包根行），页面各自拆成
  `client.<组件文件名>.js` 按需块。组件文件名（不含扩展名）全仓唯一，改名要连清单一起改。
- 宿主入口可重入：初始化放在 `apply` 里、副作用包在 `ctx.effect`，模块顶层只放常量。

## 数据目录

- 运行时数据写 `$DSH_HOME/dsh-harness/modules/distribution/`（一个模块一个子目录，不写仓库内、不写 profile）。
- 路径不要自己拼：用共享内核 `@dsh-harness/kernel` 的 `resolveModuleDataDir('distribution')`
  （见 `libs/kernel/src/data-dir.ts`）。骨架现在不落盘任何数据。
- 测试不许读写真实的 `~/.dsh`；需要目录就传显式 `{ env, home }` 或用 `os.tmpdir()` 下的临时目录。

## 对外标识（发布后不能改）

| 标识 | 值 | 在哪 |
| --- | --- | --- |
| 行 id | `harness-distribution` | `module.json` `hostRows[].id`（`cordis.patch.yml` 里用户按它单行开关） |
| 行名 | `dsh-harness/distribution` | `module.json` `hostRows[].subpath`（`package.json` exports 的 `./<subpath>`） |
| 页面 key | `harness-distribution` | `module.json` `pages[].key`（`cockpit.page` 插槽 key） |
| 匿名信息路由 | `/api/harness/distribution/info` | `src/host/index.ts` 的 `INFO_PATH` |
| 数据目录 | `$DSH_HOME/dsh-harness/modules/distribution/` | `resolveModuleDataDir('distribution')` |

改这些就是改对外契约：M2 迁移必须保持旧值；`pnpm agent:verify` 里的 `contract-guard:verify`
会扫 `modules/**`（`tools/contract-guard/identifiers.json`）。

## 测试命令

```bash
pnpm -s nx run mod-distribution:verify            # 类型检查 + 本模块测试（node --test，不起 DSH）
pnpm -s nx run mod-distribution:test              # 只跑测试
pnpm -s nx run dsh-harness:build           # 清单 check → tsdown 宿主/浏览器构建 → 产物检查
pnpm -s nx run dsh-harness:manifest:check  # 生成物与模块清单一致
pnpm agent:verify                          # 全仓库 7 道门禁 + 基线 10 包的测试数（含 dsh-harness）
```

- 测试只断言「清单 ↔ 文件 ↔ 装配产物」的契约与宿主行行为，**不启动 DSH**、不连网络、不写 `~/.dsh`。
- 驾驶舱整包页面测试（Playwright，K13）在 `packages/dsh-harness/tests/pages/`，需要起隔离 DSH；
  它只装八个旧插件包（`start-dsh.mjs` 的 PACKAGES）、且 `page-catalog.mjs` 要手写条目，
  所以**新加的页面不在那套基线里**，现在也录不到；等 M2 把模块真正装进驾驶舱再一起改。
- 删掉这个模块：`pnpm nx g tools:remove-module distribution`（会一并重生成装配产物）。
