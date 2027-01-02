# modules/archify —— 给接手这个模块的 agent

`Archify` 模块（旧包 `packages/dsh-archify-projects` 的 M2 搬家）。先读 `../../AGENTS.md`、
`../../modules/README.md`、`../../skills/harness/SKILL.md` 与本模块 `README.md`。

## 四条硬约束（前三条从旧包 `AGENTS.md` 接手，第 4 条阶段 4 迁移新增）

1. **改了 `src/host/**`、`module.json` → 必须重启 dsh。** 只改 `src/client/**` 才走客户端热更
   （`dsh-harness` 的唯一浏览器入口会按需加载页面块）。
2. **别用 `curl` 判断路由是否注册。** 宿主有浏览器信任栅栏，命令行永远是 403；同源页面 `fetch`
   才是 200。`/dsh-archify-projects/health` 返回 403 = 路由存在，404 = 没挂上。
   本模块路由前缀是 `/dsh-archify-projects`（冻结）。
3. **只用角色/刻度变量上色，禁止硬编码颜色**：页面根 `.dap-page.dsh-ds` 上的角色变量
   （`--bg` / `--bg-elev` / `--border` / `--text` / `--text-2` / `--accent` / `--ok` / `--warn` /
   `--danger` / `--dot-running` …）与刻度（`--fs-*` / `--r-*` / `--ctl-*` / `--sp-*`）；不再用
   `--dsw-alias-*`。按钮、输入、下拉、页签、对话框、卡片、空态、提示条、进度/转圈、徽标/圆点一律
   用 `@dsh-harness/ui-react`，**不要自己重造**；`styles.ts` 只写布局与模块特有块（`.dap-*`），
   不写 `.ds-*` 外观。样式由 `installStyles()` 注入 `<style data-plugin="dsh-archify-projects">`，
   卸载时摘掉。`tests/component/styles.test.tsx` 守着这几条。
4. **预览主题只能改运行中的 iframe DOM**（`src/client/preview-theme.ts`）：`?theme=` 只传明暗、
   从不传 `embed=1`；不覆盖产物自带 `data-preset`；不写磁盘上的产物；旧产物没有
   `Archify.theme.apply` 时只改 `data-theme`。模板 `theme.apply` 出口是成品预览联动的入口，
   改模板前读 `docs/plan/design-system/MIGRATION-ARCHIFY.md` §3。

## 代理能力边界（产品的一部分；只读增强档 2027-01-01 经维护者确认）

出图 preset `archify-projects` 的 agent 只能看见 `read/write/edit/glob/grep/skill/todo_write` + 平台 shell；
提问 preset `archify-projects-ask` 更窄，只有 `read/glob/grep/skill/todo_write`。
两类会话的 skill 都只认 `archify`（`includeDefaultRoots: false` + `bundledSkillDir` 指向本模块 `skills/`）。

除此之外，两个会话还收**宿主提供的只读增强**（`policy.ts` 的 `optional` 档，注册了才进 `allow`）：

- `mcp__gitnexus__*` 只读图查询，集合与上游 `MCP_READ_ONLY_TOOLS` 相同（`rename` / `cypher` /
  `group_list` / `group_sync` 不开）；guard 另外拒绝 `repo: "@group"` 这类分组路由，只查当前仓库。

项目记忆**不经过工具**：`horon` 的 `project` 子命令按会话 cwd 找仓库，而 archify 会话的 cwd 是运行工作目录
（`dataDir/workspace/<projectId>`），恒为空；`$DSH_HOME` 落在别的 git 仓库里时还会读错仓库。所以项目笔记直接用
`read` / `glob` 读仓库里的 `docs/horon/`（提示词里给索引路径）。

只读图查询只是侦察：源码是唯一证据，图与项目笔记只作导航（`src/shared/prompt.ts` 的取证顺序）。
宿主没注册就静默跳过，不拖累自带工具收口；晚注册（MCP 还在连）由 `tools/change` 重挂白名单（带重入保护）。

发给模型的上下文另由 `presets.ts` 的 `ARCHIFY_CONTEXT_LIMITS` 按「只保留」过滤（段落、注入消息、MCP 说明）：
MCP 只放行 `gitnexus` 的服务器说明；新增自带工具时把它的 `tool:<名>` 段落加进名单。

两个组合是**内部执行组合**，不调用 `agentPresets.register`：由 `src/host/composition.ts` 在 `inject(['loader'])`
授权上下文里为每个组合建常驻作用域并用 `EntryTree` 挂载插件行，在会话 `setup` 里用 `bindScopeParent` 绑成会话父作用域（会话头 `agentPreset` 仍写冻结的 preset id 供观测归属，「预设检查」按
kernel `preset-owners` 的 `internal` 标记显示内部组合）。工具白名单与守卫由 Runner 在投递 prompt 前经 `policy.ts`
挂到会话作用域；只读提问不占出图的 `Runner.busy` 项目锁（提问单独记 `Runner.asks`），可与同项目出图并行。

三层同时生效：组合插件行（`src/host/presets.ts` 声明、`composition.ts` 直挂）/ skill 目录 / 执行层 `policy.ts` 的
`tools.restrict` + `tools.guard`。放宽或收紧任何一层（工具面、`bundledSkillDir`、`restrict`+`guard`、
只读增强名单）都是改变产品定位，先跟维护者确认。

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
- 项目名可经 `PATCH /projects/:id` 修改；空名回落到代码库目录名、不传 `name` 保留原名。
  `gitnexusAutoUpdate` 是项目级开关（默认 `false`）：开启后 `src/host/gitnexus.ts` 按该项目的
  `repoPath` 托管 `gitnexus analyze <repoPath> --watch` 子进程（只停自己创建的 child，关闭不删索引）；
  `GET /projects` 的 `gitnexus` 字段是运行期监听状态（不落盘）。宿主卸载时必须释放这些子进程。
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
| 浏览器存储键 | `archify-theme`、`archify-motion` | `skills/archify/assets/template.html` |
| locale 命名空间 | `dsh-archify-projects` | `src/client/locale.ts` |

`tools/contract-guard/identifiers.json` 记录不可变标识。`archify-rail-collapsed` 和
`archify-rail-placement` 仅在旧产物中保留：v3.5.0 新图没有旧侧栏，不读写这两个键；不改写旧图或清理旧偏好。

## 不要碰

- `skills/archify/` 是 vendored 第三方 skill：用上游正式发布包整目录覆盖，别手改；
  它是两个 preset 唯一的 skill 来源，删了插件就出不了图。唯一例外是
  `assets/template.html` 里 `theme` 出口补的 `apply`（1 行，阶段 4 预览主题联动）——升级覆盖后
  要补回，并跑 `tests/component/preview-theme.test.tsx` 与 3080 证据。
- `src/host/routes.ts` / `runner.ts` / `src/client/page.tsx` / `components.tsx` 是大文件（页面与对话框
  已按阶段 4 换成共享组件，业务逻辑仍是旧包那套；迁移记录见
  `docs/plan/design-system/MIGRATION-ARCHIFY.md`），改动前先看 `README.md` 的职责表；
  `tests/**`（vitest）+ `test/*.test.mjs`（node --test），改行为后跑 `mod-archify:verify`。
- `tools/**`、`libs/kernel/**` 不是本模块的地界（只读）；旧包 `packages/dsh-archify-projects` 已删除。

## 测试命令

```bash
pnpm -s nx run mod-archify:verify --skip-nx-cache   # typecheck + node --test test + vitest --coverage
pnpm -s nx run mod-archify:test                     # 只跑测试
pnpm -s nx run dsh-harness:build --skip-nx-cache    # 清单 check → tsdown 宿主/浏览器 → 产物检查
pnpm -s nx run dsh-harness:manifest:check           # 生成物与模块清单一致
pnpm agent:verify                                   # 全仓库门禁 + 测试数基线
```

- `tests/**` 是 vitest（覆盖对话框、预览主题、样式守卫、内部组合挂载及 Runner 集成行为等；
  node 环境 + jsdom 环境按文件头声明），`test/*.test.mjs` 是 `node --test` 结构契约。
  `vitest.config.ts` 把 `@deepseek-ai/dsh-client-ui-primitives` 别名到 `tests/support/host-primitives.ts`
  （转出宿主真实行为模块），组件测试不依赖真实 DSH、不连网络、不写 `~/.dsh`。
- 隔离 DSH 实测（Playwright + 只装 `dsh-harness` + 端口 13207）在 `docs/plan/worklog/ar1/iso-smoke.mjs`；
  K13 整包页面测试在 `packages/dsh-harness/tests/pages/`（其 archify 页 `plugin` 已指向 `dsh-harness`、
  `source` 指向 `modules/archify/module.json`）。
- 删掉这个模块：`pnpm nx g tools:remove-module archify`（会一并重生成装配产物）。
