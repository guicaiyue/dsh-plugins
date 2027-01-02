# modules/archify（架构建模）

旧包 `packages/dsh-archify-projects` 的 M2 模块：代码库项目台账、Git 感知、受限 archify agent
出图与「架构建模」整页工作台。源码、测试和文案最初从旧包搬入；内嵌 skill 独立跟进上游版本。

- 单一真源：`module.json`（字段见 `tools/harness-manifest/module.schema.json`）
- 宿主行：`harness-archify`（行名 `dsh-harness/archify`，入口 `src/host/index.ts`）
- 路由：一条 **prefix** 路由，前缀 `/dsh-archify-projects`（`src/shared/protocol.ts` 的 `ROUTE_PREFIX`，冻结）；
  分发器在 `src/host/routes.ts`，客户端路由表同文件 `ROUTES`
- 数据目录：`$DSH_HOME/dsh-archify-projects/`（`projects.json` 台账、`settings.json` 设置、
  `workspace/<projectId>/` 产物工作区）——**不是** 内核给新模块的默认目录
  `$DSH_HOME/dsh-harness/modules/<id>/`：旧数据在那里，冻结不改（`src/host/config.ts`）
- 页面：`cockpit.page` key `archify-projects`，标签「架构建模」，order **16**
  （组件 `src/client/ArchifyPage.tsx`，导出 `ArchifyPage`，按需块 `client.ArchifyPage.js`）
- 测试：`tests/**`（**vitest**，310 条 / 23 文件；含项目改名与 GitNexus 自动更新的对话框、页面、
  路由、台账与监听器测试）+ `test/*.test.mjs`
  （`node --test`，18 条清单/接口契约，4 个文件）
- 设计系统（DSG6 阶段 4）：页面与四个对话框走 `@dsh-harness/ui-react`，样式只留布局 + 角色变量
  （`--bg/--text/--accent/...`，无 `--dsw-alias-*`）；成品预览用 `src/client/preview-theme.ts`
  把宿主设计与明暗同步进 iframe。迁移记录见 `docs/plan/design-system/MIGRATION-ARCHIFY.md`，
  3080 证据在 `docs/plan/design-system/evidence/migrate-archify/`。

## 目录

| 文件 | 职责 |
| --- | --- |
| `src/host/index.ts` | 宿主行入口：`name` / `inject: ['webServer']` / `VERSION`；解析配置、建台账与 Runner、注册 prefix 路由与两个内部组合归属 |
| `src/host/config.ts` | 配置解析（`dataDir` / `presetId` / `askPresetId` / skill 目录 / 超时 / `keepRuns` / `pricing`）与路径；`dshHome()` 走 kernel `resolveDshHome` 再 `path.resolve` |
| `src/host/routes.ts` | 路由分发：`/health`、项目增删改查、git 探测/更新、图/子图、问答、run、设置、产物读取 |
| `src/host/runner.ts` | 出图/提问运行编排：子代理会话（`agents.create` + `agentPresets.mount`）、工具面收口（`policy.ts`）、产物回收 |
| `src/host/policy.ts` | 受限工具白名单 `tools.restrict` + 执行层 `tools.guard`（只允许 `archify` skill 与白名单工具） |
| `src/host/store.ts` | `projects.json` 台账：串行 mutate、原子写、坏文件备份（kernel `readJsonFile`/`writeJsonFile`） |
| `src/host/settings.ts` | `settings.json`（分析模型）：形状校验 + kernel 原子写，坏文件回落默认 |
| `src/host/git.ts` | 只读 git 探测（`rev-parse`/`log`/`status`）与快进更新（`merge --ff-only`，dirty 跳过） |
| `src/host/gitnexus.ts` | 按项目代码库目录自动更新 GitNexus 索引：每个开启 `gitnexusAutoUpdate` 的项目托管一条 `gitnexus analyze <repoPath> --watch` 子进程（状态只表示进程是否就绪；关闭只停监听、不删索引） |
| `src/host/archify-skill.ts` | 定位 archify skill（显式配置 → `@tt-a1i/archify-dsh` → 模块自带 `skills/archify`）；`resolveBundledSkillRoot()` 找模块 `skills/` 根 |
| `src/host/presets.ts` | 两个内部执行组合的声明：`archify-projects`（出图）与 `archify-projects-ask`（只读问答）；**不**注册到全局 `agentPresets` |
| `src/host/preset-types.ts` | 两个内部执行组合的声明类型（与 `composition.ts` 共享，避免循环依赖） |
| `src/host/composition.ts` | 为内部组合建常驻作用域并用宿主 `EntryTree` 挂载插件行（含独立 skill realm），在会话 `setup` 里用 `bindScopeParent` 绑定为会话父作用域；随模块卸载统一释放 |
| `src/host/workspace.ts` | 工作区目录 + DSH workspace 登记；`confineToRoot` 防路径穿越 |
| `src/host/http.ts` | 请求体解析、统一响应、跨站/Origin 信任栅栏 `makeFence`、路径匹配 |
| `src/host/models.ts` | 宿主模型目录读取（优先 `modelController.catalog()`，回退 `sessionController.modelCatalog()`）与模型引用校验 |
| `src/host/context.ts` | 宿主 ctx 的窄化类型（服务接口）+ `serviceOf` |
| `src/shared/` | 两侧共用契约：`protocol.ts`（`ROUTE_PREFIX`/`ROUTES`/错误码）、`types.ts`、`format.ts`、`model-key.ts`、`prompt.ts` |
| `src/client/install.ts` | 模块浏览器贡献入口 `install(ctx)`：注册 `DICT`（命名空间 `dsh-archify-projects`）+ 注入样式（可清理） |
| `src/client/i18n.ts` / `messages-zh.ts` / `messages-en.ts` / `locale.ts` | 页面文案（中英键集合相同）与「入口块发布 `t` → 页面块读取」的桥（`globalThis.__dshArchifyTranslate`） |
| `src/client/ArchifyPage.tsx` | 页面入口组件（取当前翻译函数 → 渲染 `StudioPage`） |
| `src/client/page.tsx` | 页面本体：图册（总览）+ 工作台（图 / 检查器 / 提问）；根元素 `.dap-page.dsh-ds` 带 `data-harness-page="archify:archify-projects"`（`PAGE_ROOT_SELECTOR`）；用共享组件，接线预览主题 |
| `src/client/components.tsx` | 三个对话框（新建项目 / 新建图 / 设置）与 `Chip` / `Dot`，全部基于 shared `Dialog`/`Button`/`Field`/… |
| `src/client/preview-theme.ts` | 宿主设计与明暗 → 成品 iframe：`readHostAppearance` / `artifactThemeCss` / `syncPreviewTheme` |
| `src/client/api.ts` / `panel.tsx` | 同源 fetch 封装、侧栏图标 |
| `src/client/styles.ts` | 只留布局与模块特有块（`PAGE_CSS`）+ `installStyles()`；角色变量上色，无 raw 颜色/字号/圆角 |
| `skills/archify/` | 内嵌 Archify [v3.5.0](https://github.com/tt-a1i/archify/releases/tag/v3.5.0) 官方发布包；唯一的本地差异是预览模板暴露 `Archify.theme.apply` |
| `locale/{zh,en}.json` | 包级 meta（旧包文件名与键原样保留；`tests/contract/locale.test.ts` 校验）。只在源树保留：安装形态按包 `exports` 读不到，运行文案走构建内联字典，不进发布包资产 |
| `tests/` | vitest：`unit` / `integration` / `component`（jsdom+RTL）/ `contract`；`vitest.config.ts` 带覆盖率门槛 |
| `test/` | `node --test` 结构契约：`archify.module.test.mjs`（清单/生成物/K13 baseline/冻结标识/skills）、`archify.host.test.mjs`（宿主行与安装器源码契约） |

## 数据与标识（冻结）

| 位置 / 标识 | 值 |
| --- | --- |
| 路由前缀 | `/dsh-archify-projects` |
| 数据目录 | `$DSH_HOME/dsh-archify-projects/`（台账 `projects.json`、设置 `settings.json`、`workspace/<projectId>/`） |
| 页面 key / 标签 / order | `archify-projects` / 「架构建模」 / 16 |
| preset id | `archify-projects`、`archify-projects-ask` |
| skill 名 | `archify`（`skills/archify/SKILL.md`） |
| 浏览器存储键 | 生成物模板里的 `archify-theme` / `archify-motion`，以及驾驶舱 `dsh-cockpit:active` |
| locale 命名空间 | `dsh-archify-projects` |
| 样式作用域标记 | `<style data-plugin="dsh-archify-projects">`（`installStyles()`） |

台账里每个项目还存 `gitnexusAutoUpdate`（布尔，默认 `false`）：开启后宿主按该项目 `repoPath`
运行 `gitnexus analyze <repoPath> --watch`；`GET /projects` 的 `gitnexus` 字段返回运行期监听状态
（`starting` / `watching` / `error`，不持久化）。项目名称与开关走 `PATCH /projects/:id`
（`{ name?, gitnexusAutoUpdate?, enabledDiagrams? }`）；名称留空回落到代码库目录名，不传则保留原名。
子进程只由本模块创建和停止（`SIGTERM`，超时 `SIGKILL`），宿主行卸载时全部停掉。

`tools/contract-guard/identifiers.json` 继续锁定现行标识。旧图的 `archify-rail-collapsed` 和
`archify-rail-placement` 只作历史记录：v3.5.0 不再生成旧侧栏，已有自包含 HTML 及其浏览器偏好不做迁移。

## 项目默认图

- 新增项目默认勾选七张内置图：系统全景图、功能与源码地图、核心业务时序图、模块依赖图、核心领域模型图、数据流向图、启动与生命周期图。允许取消全部，仅创建项目。
- 旧台账缺少 `enabledDiagrams` 时七项全部关闭，保留已有图、问答、子图和运行历史。项目卡片和工作台均可编辑；保存不触发分析，下次更新图册时只生成勾选的内置图及永久自定义图。历史图也可单独重画，不会因此自动勾选。
- 设置 → 图表提示词：切换七个同级图名页签，只读查看各自的提示词和渲染器。页面与出图都引用 `src/shared/diagram-prompts.ts`。内置图顺序、标题和渲染器见 `src/shared/types.ts`。`structure`、`domain` 沿用原 ID；启动与生命周期图用 `workflow` 表达启动和退出流程。

## 出图会话上下文

- 同项目按选集顺序逐张生成，每张单独投递、独立会话，分别记录状态、用量和产物。首张投递后返回，剩余图排队，运行失败后继续下一张。每次只回收本轮的 `concepts-<runId>.json`，后续图可参考已合并的概念。
- 宿主用 `src/shared/prompt.ts` 为单图补充源码范围、Git 快照、概念路标与回收约定，不在上游 Skill 里加入本仓指令。自定义图使用自己的提示词，不附加内置图要求。
- 如果目标仓库有 `docs/horon/index.md`，只提示入口，按需读相关项目笔记；笔记和历史概念是线索，连接、条件和写入结果以源码为准。
- 两个内部组合都单独装配 Skill registry，只暴露自带 Archify，并选用原生工具注册表而非通用程序入口；它们不占全局 Preset 下拉、设置预设卡或工作区默认 Preset 候选，会话头仍记录 `archify-projects` / `archify-projects-ask`。架构建模启动的会话用运行时白名单和守卫排除额外工具；装不上就不发送提示词。问答组合本身不注册写文件、编辑或 shell 工具，且提问**不占出图的项目锁**——同一项目出图进行中也能同时提问（提问并行状态单独记在 `Runner.asks`，台账写入仍由 `ProjectStore.mutate` 串行化）。出图读写范围和 shell 用途仍是提示词约束，不新设 OS 沙箱。
- 两档工具面（`src/host/policy.ts`）：自带工具（fs / fs-search / skill / todo / 平台 shell）一定收口；宿主只读增强按「注册了才收」——GitNexus 只读图查询（`mcp__gitnexus__*`，与上游 `MCP_READ_ONLY_TOOLS` 同集合，且只查当前仓库）。没装就静默跳过，晚注册由 `tools/change` 重挂（带重入保护）。图只作导航，源码是唯一证据；项目笔记用 read/glob 直接读 `docs/horon/`（`horon` 的 `project` 子命令按会话 cwd 找仓库，这里拿不到被分析的仓库）。

## 测试与命令

```bash
pnpm -s nx run mod-archify:verify            # typecheck + node --test test + vitest run --coverage（默认）
pnpm -s nx run mod-archify:test              # 只跑测试（NODE_ENV=test）
pnpm -s nx run dsh-harness:manifest:write    # 改 module.json 后重生成装配产物
pnpm -s nx run dsh-harness:manifest:check    # 生成物与模块清单一致
pnpm -s nx run dsh-harness:build             # 清单 check → tsdown 宿主/浏览器 → 产物检查
pnpm agent:verify                            # 全仓库门禁 + 测试数基线（模块加入基线由主会话录）
```

- `tests/**` 用 vitest（`tests/support/setup.ts` 做 RTL cleanup 与 jsdom 兜底；component 文件头
  `// @vitest-environment jsdom`）；覆盖率门槛 lines 70 / branches 60 / functions 70，`git.ts`、
  `store.ts`、`prompt.ts` 单独收紧（见 `vitest.config.ts`）。模块 `package.json` 的 devDependencies
  显式声明这些测试需要的工具链（旧包删掉后仍能独立解析）。`vitest.config.ts` 把
  `@deepseek-ai/dsh-client-ui-primitives` 别名到 `tests/support/host-primitives.ts`（转出宿主
  `useModalLayer` / `focus` / 外部点击的真实行为模块），组件测试因此能跑真实的共享弹层行为。
- `test/*.test.mjs` 是 `node --test`（18 条 / 4 个文件），不启动 DSH、不连网络、不读真实 `~/.dsh`；
  行为测试（路由/台账/运行编排/组件）都在 `tests/**`。
- 隔离 DSH 实测脚本：`docs/plan/worklog/ar1/iso-smoke.mjs`（端口 13207，隔离 `$DSH_HOME`，只装 `dsh-harness`）。
- 改 module.json / 宿主代码后要重启 DSH 才生效；只改 `src/client/**` 走客户端热更。

## 改动流程

```bash
pnpm -s nx run mod-archify:verify --skip-nx-cache
pnpm -s nx run dsh-harness:build --skip-nx-cache
pnpm agent:verify
```
