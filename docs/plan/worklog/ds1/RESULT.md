# DS1 · RESULT（分发模块：只做自更新）

工作树 `~/work/worktrees/dsh-plugins/ds1`，分支 `wp/ds1`（基于 `refactor/harness` `858f5a2`）。
提交：`ff55431`（建模块 + 原样搬入旧包）+ 第二个提交（TypeScript 化 + 削范围 + 假 Release 实测 + 反向验证，见文末）。

一句话：旧包 `dsh-plugin-updater` 整包（宿主 + 页面 + `plugin_updater` 工具）搬进 `modules/distribution` 并改成
TypeScript；受管清单只剩本合包 `dsh-harness`，「不更新自己」规则与相关文案删除；本地假 Release 把「检查」与
「更新」走通（测试 + 隔离 DSH 都用本地 HTTP 假服务，不连真 GitHub）；旧包未删、仍 34/0/0。

## 改了什么

| 路径 | 说明 |
| --- | --- |
| `modules/distribution/module.json` | 一行宿主 `harness-distribution`（`dsh-harness/distribution`）；页面 key `plugin-updater`、标签「插件更新」、order 40、`src/client/PluginUpdaterPage.tsx` |
| `modules/distribution/src/shared/{constants,versions,releases,sources,messages,types}.ts` | 纯逻辑：冻结常量、SemVer、GitHub Releases 解析、来源归类、中英文案（旧 locale 键保留，文案只写 dsh-harness） |
| `modules/distribution/src/host/{index,config,updater,http,tool,types}.ts` | 宿主行：`name='harness-distribution'`、`inject=[]`；`DEFAULT_MANAGED=[{dir:'dsh-harness',name:'dsh-harness',pack:'dsh-harness'}]`；状态/缓存/安装编排；认证 Fetch 路由；工具 `plugin_updater` |
| `modules/distribution/src/client/{PluginUpdaterPage.tsx,UpdaterItem.tsx,api.ts,view.ts,translate.ts,styles.ts}` | 页面与样式（单文件 ≤ 400 行；`.dsh-ds` + `.ds-card`/`.ds-btn`；无 props、无模块级副作用） |
| `modules/distribution/test/*` | 31 条旧行为重测 + 3 条替换断言 + 新 `release-e2e.test.mjs` + 模块/宿主/产物断言 + 2 条 node:vm 运行时断言（**49 条**） |
| `modules/distribution/{README.md,AGENTS.md,project.json,tsconfig.json}` | 模块文档、Nx 配置（`test` dependsOn `dsh-harness:build`）、tsconfig 开 `node` types + `allowImportingTsExtensions` |
| 生成物 | `packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`、`libs/dsh-api/{api-inventory.json,dsh-api.md}`（均由生成器/`inventory --write` 重写） |
| `packages/dsh-harness/test/entry.test.mjs` | 按 M2-RULES 同步 2 处写死的模块集合/排序（见 `BLOCKED.md` 第 1 节，非放宽） |
| `docs/plan/worklog/ds1/**` | 工作记录 + 证据 + `start-dsh.mjs` + `run-acceptance.sh` |

## 削范围与迁移规则

- **受管清单**：`DEFAULT_MANAGED = [SELF_ENTRY]`，`SELF_ENTRY = { dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' }`。
  标签前缀 `dsh-harness-v<version>`、资产 `dsh-harness-<version>.tgz`（安装目标）与 `dsh-harness.tgz`（稳定别名）。
- **旧配置迁移**：profile 里旧 `managed` 列表里的非本包条目**忽略并 warn**
  （`managed entry <name> ignored: distribution only updates dsh-harness`）；认得出的本包条目归一化成固定的
  `SELF_ENTRY`（字段不规范也归一化并 warn）；过滤完为空退回内置缺省并 warn。没有「显式加入就能管别包」的逃生口。
- **删「不更新自己」**：旧包把自己排除在受管清单外、README/文案/测试里的「本插件自身不在默认列表」全部删掉；
  现在 dsh-harness 自己就是受管对象，可检查、可更新。
- **页面文案**：`lede`/`empty`/`updatesAvailable`/`allCurrent`/`nothingInstalled`/`localNote`/`noReleaseNote`
  改成只写 dsh-harness；旧兄弟插件的 6 组 `pkg*`/`desc*` 文案键删除，新增 `pkgHarness`/`descHarness`；
  其余 48 个旧键名保留（共 50 键 = 旧 48 + 新 2，测试把键集合钉成恰好 50；旧 60 = 48 保留 + 12 删除）。
  文案键是**页面内部键**：`pluginUpdater` 不再是 locale 命名空间（旧包注册过，新页面不注册，见 BLOCKED）。
- **冻结面**（未改值）：状态路由 `/api/plugin-updater/state`（GET/POST，`?refresh=1`/`{refresh:true}`，响应
  `{ok, value}` 与 state 字段）、工具名 `plugin_updater` 与参数（`action`/`name`/`all`/`refresh`）、页面 key
  `plugin-updater`/标签「插件更新」/order 40、locale 键名、Release 资产命名。
  `tools/contract-guard/identifiers.json` 未改（旧包仍在，其 `source.file:line` 继续有效），`contract-guard:verify` exit 0。
- **新增（非冻结面）**：`POST /api/plugin-updater/update`（新架构页面拿不到 `remote.pluginManager`，更新经 Host
  认证路由交给同一个 `updater.updatePackage`）。

## 假 Release 实测（测试，不连真网）

`modules/distribution/test/release-e2e.test.mjs` 起本地 `http` 服务同时当 GitHub Releases API 与下载源；
假 `pluginManager.installBundle` 真下载资产 URL、校验 sha256 与解压后的 `name`/`version`、写回临时安装目录。
`node --test modules/distribution/test` 实测（`evidence/acceptance/mod-distribution-verify.txt`）：

```
✔ 假 Release：检查更新解析最新版，安装更新下载 dsh-harness-<version>.tgz 并校验后写回安装目录
✔ 假 Release：没有版本化标签时从稳定别名标签的 dsh-harness-<version>.tgz 资产解析并仍能安装
✔ 假 Release 反向：资产 404 与内容被篡改都原样报错，安装目录不落文件
ℹ tests 49 / pass 49 / fail 0 / skipped 0
```

要点：检查动作跳过草稿 `0.3.0`、预发布 `0.2.1-rc.1` 与 `dsh-leftpanel` 的 Release，解析出 `0.2.0` 的
`dsh-harness-0.2.0.tgz`；安装动作把版本化 URL `…/releases/download/dsh-harness-v0.2.0/dsh-harness-0.2.0.tgz`
交给 `installBundle`，假 manager 从本地服务下载、sha256 对上、解压出的 `dsh-harness@0.2.0` 对上、落盘
`<tmp>/dsh-harness/0.2.0/{dsh-harness-0.2.0.tgz,package.json}`；反向（资产 404 → `download failed: HTTP 404`；
内容被换 → `checksum mismatch: expected sha256:…`）都报错且安装目录不落文件，还原后同一调用变绿。

## 隔离 DSH 实测（端口 13206，隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-ds1/home`）

`node docs/plan/worklog/ds1/start-dsh.mjs`（合并主线 12 包后复跑；脚本开头无条件 `export`/钉住 `DSH_HOME` 并拒绝非隔离目录；
只装 `dsh-harness` + 一个只读探针行，不装旧 `dsh-plugin-updater`；假 Release 服务当 `apiBase`，
`--dump-config` 先确认 `apiBase` 生效才启动；不读 `~/.dsh`、不访问真 GitHub）。输出（`evidence/isolated-dsh.txt`）：

```
profile bundles=["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app","dsh-harness","ds1-probe"]
dump-config 里 apiBase=http://127.0.0.1:35693：有
DSH 已启动：http://127.0.0.1:13206/?token=<redacted>
探针 tools.names=["plugin_updater","team_task_create","team_task_get","team_task_list","team_task_update"]
tools 名单包含 plugin_updater：是
未认证 GET /api/plugin-updater/state → HTTP 401
注册表 distribution=[{"slot":"cockpit.page","key":"plugin-updater","label":"插件更新","order":40,"component":"src/client/PluginUpdaterPage.tsx","export":"PluginUpdaterPage"}] activeModules=["archify","context-domains","distribution","memory","shell"]
驾驶舱标签=["设计系统","架构建模","插件更新","Memory"]
页面标题="插件更新"
受管行 data-status="local"
受管行文本="DSH Harness 合包 本地安装 dsh-harness … 已安装 0.0.0 Release 0.2.0 来源：本地路径 …"
认证 GET /api/plugin-updater/state → HTTP 200 ok=true packages=1
state.packages[0]={"dir":"dsh-harness","installedVersion":"0.0.0","status":"local","action":null,"latest":"0.2.0","assetName":"dsh-harness-0.2.0.tgz"}
假 Release 服务收到的请求=["GET /repos/guicaiyue/dsh-plugins/releases?per_page=100", "..."]
console error 数=0
隔离 DSH 实测：PASS
清理后端口 13206 监听：空
```

说明：隔离 profile 用 `dsh plugin add <目录>` 装的是 `link:` 本地路径，所以受管行状态为 `local`（不会覆盖本地
安装，符合旧约束）；页面仍显示 Release 最新版 `0.2.0`，说明「检查」在真实 DSH 里走通。
探针行（放在 `iso-ds1/stage`，不在仓库）用 `ctx.tools.getAll()` 证明 `plugin_updater` 真进了 DSH 的 tools 服务。

## 验收命令与结果

`bash docs/plan/worklog/ds1/run-acceptance.sh` → `ALL_EXIT=0`（每条的完整输出在 `evidence/acceptance/`）：

| 验收项 | 命令 | 结果 |
| --- | --- | --- |
| 新模块 verify | `pnpm -s nx run mod-distribution:verify --skip-nx-cache` | exit 0 · **49 tests / 49 pass / 0 fail / 0 skip** |
| 旧包（未改） | `pnpm -s nx run dsh-plugin-updater:verify --skip-nx-cache` | exit 0 · 34 pass / 0 fail |
| 装配包 | `pnpm -s nx run dsh-harness:verify --skip-nx-cache` | exit 0 · 30 pass / 0 fail |
| 旧四包 | `dsh-context-domains` / `dsh-archify-projects` / `dsh-horon` / `dsh-credentials-vaultwarden` | 83 / 217 / 360 / 110，全 exit 0 |
| 清单 | `pnpm -s nx run dsh-harness:manifest:check` | exit 0 |
| 构建 | `pnpm -s nx run dsh-harness:build --skip-nx-cache` | exit 0（`lib` 4 行 + `dist` 3 页面块） |
| 接口清单 | `pnpm -s nx run dsh-api:verify --skip-nx-cache` | exit 0 |
| ESLint | `pnpm exec eslint modules --ext .ts,.tsx` | exit 0 |
| 依赖 | `pnpm -s nx run workspace-tools:deps` | exit 0 |
| 边界 | `pnpm -s nx run workspace-tools:boundaries` | exit 0 |
| 设计三件 | `node tools/design/cli.mjs lint --all --fail` / `baseline --check` / `tokens.mjs audit` | 0 违规 / 无变化 / 通过 |
| 契约守卫 | `pnpm -s nx run contract-guard:verify --skip-nx-cache` | exit 0 |
| agent 门禁 | `pnpm agent:verify` | 7/7 道门禁，**12 个包 1416 测试**（fail=0, skipped=0）；基线文件记 1409，`mod-distribution` 47→49、`mod-archify` 233→238 都是「基线可更新」（数字只许长不许退；基线 JSON 由 K1 重录） |

## 反向验证（红 → 绿，证据在 `evidence/reverse-*.txt`）

| 改动 | 红 | 还原绿 |
| --- | --- | --- |
| A 资产命名：`releases.ts` 的 `exact` 资产名改成 `<pack>-v<version>.tgz` | `tests 49 / pass 32 / fail 17`（含 `release-e2e` 的检查/安装、`release-parse`、`state-http`、`updater` 等） | 49/49 |
| B 版本解析：`compareVersions` 忽略 prerelease 比较（直接 `return 0`） | `tests 49 / pass 48 / fail 1`（`versions: parse, prerelease ordering`） | 49/49 |
| C 受管清单改回多包：`DEFAULT_MANAGED` 加回 `dsh-leftpanel` | `tests 49 / pass 44 / fail 5`（config 缺省、只做自更新、检查解析、假 Release e2e、宿主行 state） | 49/49 |

## 检查轮小修（commit 3，检查结论「要加限定条件」之后）

合并主线 `git merge refactor/harness`（AR1 复核轮，12 包 1409 基线）后：

1. **注释/文档与代码对齐**：`messages.ts` 头改成事实（旧 60 键 → 这里 50 = 保留 48 + 新 2；删的 12 键逐个列出；
   不再注册 locale；不再引用不存在的 `install.ts`）；`translate.ts` 头改成事实口径——**DSH 浏览器模块表支持
   共享块 `deps`**（检查方隔离 DSH 实测 PASS），真正红的是我们自己的 harness 测试（`bundle.test.mjs:85-86`
   要求每个产物都 require react、`entry.test.mjs:297-306` 假加载器遇 `require('./client.messages.js')` 抛错）；
   README/AGENTS 去掉 `pluginUpdater` 的冻结面、把「kernel `createTranslator`」改成实际的自实现、指向 BLOCKED。
2. **死代码**：删 `constants.ts` 的 `LOCALE_NAMESPACE`（无人用）与 `messages.ts` 的 `flatDictionaries`
   （原只被测试用；测试改直接断言文案表，连键集合一起钉死）。
3. **测试口子**：被删文案键断言从 9/12 补到 **12/12**（含 `descContextDomains`/`descArchify`/
   `descCredentialsVaultwarden`）；键集合钉成**恰好 50 = 48 + 2**（`legacyKeys.length + removedKeys.length = 60`）；
   `client-selfcheck` 补 **2 条 node:vm 真跑产物**断言（加载壳与 id/chunk、只 require react、首屏 loading、
   `data-harness-page`、GET `?refresh=1`/cache/credentials、样式 `data-dsh-plugin-updater` 注入与清理、
   5 分钟 `setInterval`、`visibilitychange` 隐藏不发/可见静默刷新、状态写入 `setState`、503 错误消息与相位），
   不再只 grep 源码；`client-selfcheck` 由 5 条变 7 条。
4. **BLOCKED 第 5 节**：4 条 contract-guard 条目的 DS2 迁移表（`route.plugin-updater.state` →
   `modules/distribution/src/shared/constants.ts:16`、`cockpit.page.plugin-updater` → `module.json:16`、
   `tool.plugin_updater` → `constants.ts:22`、`package.dsh-plugin-updater`（mutable）→ 删条目或改为
   `distribution` @ `module.json:3`）。
5. 共享块差异（DSH 能加载、harness 测试不允许）已写进 BLOCKED 交 M3/R1 决定。
6. 合并后重跑：`mod-distribution:verify` **49/49**、`agent:verify` 7/7（**12 包 1416**，基线 1409，+7 为
   `mod-distribution 47→49` 与另一个工作包 `mod-archify 233→238`，均「基线可更新」）；反向 A/B/C 与隔离 DSH
   全部用最终代码重录（隔离 DSH 在合并后的 12 包主线上再次 PASS）。

## 交付与清理

- 提交：`ff55431`（搬入）→ `a1eed24`（TypeScript 化 + 削范围 + 假 Release/反向/隔离实测）→ 本轮小修提交（commit 3）。
- `git status --porcelain | wc -l` = 0（提交后）。
- `ss -ltnp | grep 13206` 为空；`pgrep -af "bin.js web .*13206"` 无 DSH 进程；`iso-ds1` 留在
  `/home/xirizhi/work/tmp/2026-12-23/iso-ds1`（隔离目录，未进仓库）；假 Release 服务已随 DSH 一起关闭。
- 未 push、未打标签、未发版、未改 `tools/baseline/**`（未跑 `record.mjs`）、未碰 `~/.dsh` / `dsh-dev` /
  `127.0.0.1:13080` / `:3080`；未连真 GitHub。

## 需要主会话裁决 / 留意的

1. `packages/dsh-harness/test/entry.test.mjs` 的 2 处同步（`BLOCKED.md` 第 1 节）。
2. `ctx.locale.register('pluginUpdater', …)` 未保留（页面改自带译者，locale 键保留；原因与替代见 `BLOCKED.md` 第 3 节）。
3. 新增 `POST /api/plugin-updater/update`（`BLOCKED.md` 第 4 节）。
4. 旧包 3 条被新设计取代的断言（`BLOCKED.md` 第 2 节），以及文案键删除/新增清单。
5. `tools/baseline/verify-baseline.json` 已含 `mod-distribution` 47 条；本轮 +2 后为 49，`agent:verify` 报
   「基线可更新」（数字只许长），基线 JSON 由 K1 主会话重录。
6. `contract-guard` 4 条 plugin-updater 条目的 DS2 迁移行号见 `BLOCKED.md` 第 5 节。
