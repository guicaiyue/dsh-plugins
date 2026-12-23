# modules/archify —— 给接手这个模块的 agent

`Archify` 模块（旧包 `packages/dsh-archify-projects` 的 M2 搬家）。先读 `../../AGENTS.md`、
`../../modules/README.md`、`../../skills/harness/SKILL.md` 与本模块 `README.md`。

## 三条硬约束（从旧包 `AGENTS.md` 接手）

1. **改了 `src/host/**`、`module.json` → 必须重启 dsh。** 只改 `src/client/**` 才走客户端热更
   （`dsh-harness` 的唯一浏览器入口会按需加载页面块）。
2. **别用 `curl` 判断路由是否注册。** 宿主有浏览器信任栅栏，命令行永远是 403；同源页面 `fetch`
   才是 200。`/dsh-archify-projects/health` 返回 403 = 路由存在，404 = 没挂上。
   本模块路由前缀是 `/dsh-archify-projects`（冻结）。
3. **只用宿主 token（`--dsw-alias-*`）上色**，禁止硬编码颜色；样式由 `installStyles()` 注入
   `<style data-plugin="dsh-archify-projects">`，卸载时摘掉。

## 代理能力边界（产品的一部分，不许放宽）

出图 preset `archify-projects` 的 agent 只能看见 `read/write/edit/glob/grep/skill/todo_write` + 平台 shell；
提问 preset `archify-projects-ask` 更窄，只有 `read/glob/grep/skill/todo_write`。
两类会话的 skill 都只认 `archify`（`includeDefaultRoots: false` + `bundledSkillDir` 指向本模块 `skills/`）。
三层同时生效：preset 行（`src/host/presets.ts` 声明的工具面）/ skill 目录 / 执行层 `policy.ts` 的
`tools.restrict` + `tools.guard`。放宽任何一层（preset 工具面、`bundledSkillDir`、`restrict`+`guard`）
就是改变产品定位，先跟维护者确认。

## 边界

- 只许依赖 `type:shared`（`@dsh-harness/kernel`、`@dsh-harness/ui` 等）；**不许** import 旧插件包
  （`packages/dsh-*`）、别的模块或应用。`scripts/...` 只读（旧包已删）。
- 装配不写代码：宿主行与页面只登记在 `module.json`；由 `tools/harness-manifest/generate.mjs` 写进
  `packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`。**不要手改那三份产物**；
  改完清单跑 `pnpm -s nx run dsh-harness:manifest:write`，用 `manifest:check` 验。
- 页面只登记到 `cockpit.page`（`module.json.client.slot`）；不要注册侧栏入口或主面板。
- 浏览器端没有自己的模块：`dsh-harness` 只有一个浏览器入口；页面按需块名来自组件文件名
  （`src/client/ArchifyPage.tsx` → `client.ArchifyPage.js`，全仓唯一，改名要连清单一起改）。
  入口块（`install.ts`）与页面块不要共享模块：rolldown 会多拆一个公共 `client.*.js`，
  `bundle.test.mjs` 按页面数断言块会红（翻译函数因此走 `globalThis.__dshArchifyTranslate`）。
- 宿主入口可重入：初始化放在 `apply` 里、副作用包在 `ctx.effect`，模块顶层只放常量。

## 数据目录与格式（冻结，改就是改用户数据）

- 运行时数据写 `$DSH_HOME/dsh-archify-projects/`：`projects.json`（项目台账，唯一真相）、
  `settings.json`（分析模型）、`workspace/<projectId>/.archify/...`（产物，**不写进用户代码库**）。
  **不要**改用 `resolveModuleDataDir('archify')`（那是 `$DSH_HOME/dsh-harness/modules/archify/`，旧数据读不到）。
- 路径在 `src/host/config.ts`：`dshHome()` 走 `@dsh-harness/kernel` 的 `resolveDshHome` 再 `path.resolve`，
  默认 `dataDir = path.join(dshHome(), 'dsh-archify-projects')`；`ledgerPath` / `settingsPath` /
  `workspaceRoot` / `projectDir` 都从它派生。`tests/unit/config.test.ts` 用假 `DSH_HOME` 钉行为。
- 台账用 kernel `readJsonFile` / `writeJsonFile`（唯一临时文件 + fsync + rename，0600）；损坏件改名备份
  `projects.json.corrupt-<...>` 后从空台账起步，不静默覆盖。`ready` 必须有 `htmlPath`；任何时刻最多一条
  `runs[]` 是 `running`（启动时 `reconcileArtifacts()` 收尸）。
- 测试不许读写真实 `~/.dsh`；路径测试用假 `DSH_HOME` 或 `os.tmpdir()` 临时目录。

## 对外标识（改这些就是改对外契约）

| 标识 | 值 | 在哪 |
| --- | --- | --- |
| 行 id | `harness-archify` | `module.json` `hostRows[0].id`（`cordis.patch.yml` 里用户按它单行开关） |
| 行名 | `dsh-harness/archify` | `module.json` `hostRows[0].subpath`（`package.json` exports 的 `./archify`） |
| 页面 key | `archify-projects` | `module.json` `pages[0].key`（`cockpit.page` 插槽 key） |
| 页面标签 / order | 「架构建模」 / 16 | `module.json` `pages[0]`（K13 baseline 核对） |
| 路由前缀 | `/dsh-archify-projects` | `src/shared/protocol.ts` 的 `ROUTE_PREFIX` |
| 数据目录 | `$DSH_HOME/dsh-archify-projects/` | `src/host/config.ts` |
| preset id | `archify-projects`、`archify-projects-ask` | `src/host/presets.ts` |
| skill 名 | `archify` | `skills/archify/SKILL.md` frontmatter |
| 浏览器存储键 | 4 个 `archify-*` 键（模板里） | `skills/archify/assets/template.html` |
| locale 命名空间 | `dsh-archify-projects` | `src/client/locale.ts` |

`tools/contract-guard/identifiers.json` 里 archify 共 **10 条**不可变标识；OLD3 删旧包时 `source` 已按
`docs/plan/worklog/ar1/BLOCKED.md` 的迁移表改到 `modules/archify/**`（`value` / `match` 不动）。

## 不要碰

- `skills/archify/` 是 vendored 第三方 skill（约 7.2 MB，逐字节搬自旧包）：升级整目录覆盖，别手改；
  它是两个 preset 唯一的 skill 来源，删了插件就出不了图。
- `src/host/routes.ts` / `runner.ts` / `src/client/page.tsx` / `components.tsx` 是大文件（旧包原样），
  改动前先看 `README.md` 的职责表；冻结 217 条测试在 `tests/**`，改行为后跑 `mod-archify:verify`。
- `tools/**`、`libs/kernel/**` 不是本模块的地界（只读）；旧包 `packages/dsh-archify-projects` 已删除。

## 测试命令

```bash
pnpm -s nx run mod-archify:verify --skip-nx-cache   # typecheck + node --test test + vitest --coverage
pnpm -s nx run mod-archify:test                     # 只跑测试
pnpm -s nx run dsh-harness:build --skip-nx-cache    # 清单 check → tsdown 宿主/浏览器 → 产物检查
pnpm -s nx run dsh-harness:manifest:check           # 生成物与模块清单一致
pnpm agent:verify                                   # 全仓库门禁 + 测试数基线
```

- `tests/**` 是 vitest（225 条：217 搬来的 + 8 preset；17 个文件，node 环境 + jsdom 环境按文件头声明），
  `test/*.test.mjs` 是 `node --test` 结构契约（8 条）。测试**不启动 DSH**、不连网络、不写 `~/.dsh`。
- 隔离 DSH 实测（Playwright + 只装 `dsh-harness` + 端口 13207）在 `docs/plan/worklog/ar1/iso-smoke.mjs`；
  K13 整包页面测试在 `packages/dsh-harness/tests/pages/`（其 archify 页 `plugin` 已指向 `dsh-harness`、
  `source` 指向 `modules/archify/module.json`）。
- 删掉这个模块：`pnpm nx g tools:remove-module archify`（会一并重生成装配产物）。
