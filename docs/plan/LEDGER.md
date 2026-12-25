# 合包重构 · 进度台账

计划见 `plugin-merge-dev-plan.html`（在 main 工作区的 `docs/plan/`，未提交）。任务书在 `briefs/`。
集成分支 `refactor/harness`，从 main `63ba330` 拉出。main 在 G3 之前不动。

分工：开发和检查由 `xirizhi/deepseek/deepseek-v4.1-flash` 子代理做；方案、决策、验收、合入由主会话做。

## 状态说明

- 待派：任务书还没写或依赖没满足
- 开发中 / 检查中：子代理在做
- 待验收：子代理交了，主会话还没重跑
- 已合入：主会话亲手重跑过验收并合进 `refactor/harness`
- 退回：验收没过，写明原因

## M0 · 验证假设

| 包 | 状态 | 分支 | 开发结论 | 主会话重跑 |
|---|---|---|---|---|
| V1 一个包多行 | **检查已过，结论定稿：成立，带条件**（v1-check 交，104 条断言） | `wp/v1` `7b56349` | 成立 | 开发的脚本重跑两次退出码 0；检查的脚本从干净目录重跑，退出码 0，104 条全过 |
| V2 凭证行互补 | **检查已过，结论定稿：成立，带条件**（v2-check 交；主会话从干净目录重跑退出码 0） | `wp/v2` `5379d8a` | 成立，带条件 | 09:44 重跑退出码 0；10:41 检查脚本从零重跑，CHECK-FAIL 0、OBSERVE 2、退出码 0 |
| V3 懒加载块 | **检查已过，结论定稿：成立，带条件**（v3-check 交） | `wp/v3` `9d8042c` | 成立，要自带构建插件 | 09:35 重跑退出码 0；10:14 自己复现守卫缺陷；10:41 检查脚本从零重跑 14/14、退出码 0 |
| V4 语言服务 | **检查已过，结论定稿：成立，带条件**（v4-check 交） | `wp/v4` `bcba9ac` | 部分成立 | 开发的脚本重跑退出码 0；检查的脚本从干净目录重跑，退出码 0；检查报的几项事实（13 个包只有 2 个有 tsconfig、archify 排除 tests）我自己查过，属实 |
| V5 OpenTelemetry | **检查已过，结论定稿：成立，带条件**（v5-check 返修后交） | `wp/v5` `df2c8a2` | 成立 | 开发的脚本重跑退出码 0，17 条全过；10:37 检查脚本从零重跑 40/40、退出码 0 |

G0：**已过（2026-12-23 10:45）**。五个包的开发脚本和检查脚本都由主会话从干净隔离目录重跑过，退出码全 0；检查结果全部落在自己 `spikes/<包>/check/` 与 `CHECK.md` 之内；主工作区 21 处改动未动；端口无残留。

### 开发结论里对方案有影响的点（检查结果回来前先记着，未定稿）

- **V1**：行名必须写成 `包名/子路径`，写成 `file:` 或绝对路径会让整个 DSH 起不来。根行关掉时浏览器端整块消失且不报错，所以根行是浏览器侧的总开关。改用户层补丁关一行，宿主侧约 1.8 秒生效，不用重启。
- **V2**：能做到互补且不用重启，但要三样东西一起：内置行上的 `!!js` 表达式、本包 provider 等槽位空了再注册、一个常开的行去补一次重新取舍。每次切换有约 44–153 毫秒没有任何 provider。表达式读了 Loader 的内部字段。抢注失败的行会被 Loader 回写成 `disabled: true`。开发子代理另提了一个没测过的做法：包里放一行常开的门面独占 `credentials`，内置和 Vaultwarden 降成后端。
- **V3**：tsdown 不会自己输出 DSH 要的格式，要自带一个约 60 行的构建插件（块命名、把动态引用改写成 `require.async`、套加载壳并声明依赖）。块必须和入口同目录。版本号取自入口文件的修改时间和大小，不是内容哈希。
- **V4**：干净的 DSH 里没有 `ctx.lsp`，要装三个包并钉在 `0.3.0-rc.1`（npm 的 `latest` 是另一条不兼容的线）。配置里必须加 `tsserver.useSyntaxServer: never`，否则定义和引用的结果是错的而且不报错。
- **V5**：插件自建不注册成全局的 tracer 可行。两份 `@opentelemetry/api` 共享同一个全局注册表，所以要用检查规则禁止 `setGlobalTracerProvider`。`sdk-trace` 2.x 的批处理器签名和 1.x 不同，写错会静默不导出。

### 检查定稿的结论

**V3（按需加载块）成立，合包时必须遵守：**

1. 构建插件自带，放进 `tools/` 做成公共件。spike 里那份有一个缺陷要先修：同一个页面被两处 `import()` 引用时，守卫拿「去重后的块数」和「改写次数」比较，会误报并让构建失败（主会话已复现：2 个块、3 处引用，构建退出码 1）。修法：只在「某个动态块一次都没被改写」时报错。
2. 块名只能是 `client.<名字>.js`，必须和入口在同一层目录。入口放进子目录会构建失败。
3. `files` 必须包含产物目录，`exports` 必须有 `"./client"`，`dsh.client.platform` 必须是 `"web"`。缺任何一个，DSH 启动失败（不是少一个文件）。
4. 由 DSH 提供的模块（React 等）照抄 archify 的不打包名单。打进第二份 React 的后果是页面整块白屏。
5. 可以开压缩。打成 tarball 再装成立。两个页面共用的模块会自动拆成共享块并能加载。同样的源码打两次产物逐字节相同。
6. DSH 给块加的版本号取自入口文件的修改时间和大小，不是内容哈希，不能拿它判断内容有没有变。

没验证的：压缩后 sourcemap 行号对不对；经 npm registry 发布的链路（只测了 `pnpm pack` 的 tarball）。

**V1（一个包多行）成立，合包时必须遵守：**

1. 浏览器模块只挂在包根行。所有行统一写 `包名/子路径`。同一个包出现第二种写法（`file:`、绝对路径）会让整个 DSH 启动失败，这条反向验证留在门禁里。
2. 根行是浏览器侧的总开关：关掉它，全部界面消失且不报错。
3. 浏览器入口必须能重复执行。页面开着时把根行关掉再打开，DSH 会把入口再执行一遍。入口文件顶层只能有那一句注册调用，初始化和副作用放进工厂函数里并且能清理。顶层写了 `const` 的入口在重开时抛语法错误，模块回不来，只能刷新页面。tsdown 套壳后的产物天然是这个形状。
4. 同一个包的各行拿到的是同一个模块实例，公共件可以共享状态。但某一行被反复开关时它的启动代码会再跑，共享状态的初始化要能重复执行。
5. 浏览器端要知道各行开没开，可以由根行提供一条路由。页面里缓存的结果不会自己更新，要重新取。
6. 改用户层补丁开关一行，宿主侧约 2 秒生效，不用重启。打成 tarball 再装成立。

**V4（语言服务）成立，合包时必须遵守：**

1. 三个 lsp 包钉在和 DSH 相同的版本（现在是 `0.3.0-rc.1`）。干净的 DSH 里没有 `ctx.lsp`，要自己装。
2. 配置里必须写 `tsserver.useSyntaxServer: never`。不写时不报错，但跨文件的定义和引用是错的；而且有些查询照样对，所以不能拿「有结果」当判据，自检必须断言正确答案。
3. **「找引用」只覆盖 `tsconfig.json` 或 `jsconfig.json` 包含的文件，覆盖不到的直接漏掉，不报错。**现在 13 个包里只有 2 个有 tsconfig，archify 的还排除了 `tests`。所以 K1 要给每个项目配好 tsconfig 并把测试目录包含进去；还没改成 TypeScript 的包先放一个 `jsconfig.json`（实测补上后 2 处变 9 处，和 grep 一致）。
4. 扩展名映射要按仓库实际情况补全。缺映射的那一类文件整类不可用。
5. 启动后约 0.5 秒 provider 才注册好，这之前查询会报不可用，自检要限次重试。
6. 语言服务器按工作区根目录各起一套，全仓只用一种根目录写法。并发查询互不干扰。强杀 DSH 后语言服务器自己退出，不留进程。

没验证的：在真实的 agent 会话里调用 `lsp` 工具；语言服务器崩溃后的恢复；给 `.cjs` 补上映射后的结果。

**V5（OpenTelemetry）探测已认可，等检查脚本返修后定稿。先记着的规矩：**

1. 不许注册全局 tracer，加检查规则。插件用的 `@opentelemetry/api` 版本钉在和 DSH 自带的同一个版本。
2. tracer 做成整个包共用的一个服务，由根行统一关闭。任何一行自己的清理代码都不许关它：实测一行关了共享的 tracer，另一行照常返回 200，但记录全部丢失，没有任何报错。
3. 关闭必须等它完成，否则丢最后一批。
4. 队列满了会丢记录，默认完全没有提示（实测 100 次并发只落下 24 条）。必须接上诊断日志或自己记丢弃数，并把队列大小写进配置。
5. 写文件的导出器要有大小上限和轮转。现在的写法无限增长，约 493 字节一条。
6. 时间戳保留到微秒以下。现在四舍五入到毫秒，5000 条记录的耗时全是 0，没法用来看调用耗时。
7. 改用户层补丁关掉一行约 2 秒生效，队列里的记录会被写出去。

### M1 已派出的工作包（2026-12-23 10:55）

| 包 | 内容 | 分支 | 状态 |
|---|---|---|---|
| K1 | 装工具、立根配置（tsconfig 预设 / 类型感知 ESLint / Vitest 工作区 / selftest / 基线 / GitNexus） | `wp/k1` `fe3066d` | **已合入**（12:28）。检查的 5 个缺口全修：archify verify 带上 selftest 与 mobile-runtime；selftest 改走根 eslint 配置并反向验过；archify 的 `newProjectId` 撞 id 修复（测试 216→217）；record 检查 nx reset 退出码；补 TS1205 与 noEmit 断言。基线更新为 439 |
| K10 | 对外标识契约清单与防退化检查 | `wp/k10` `9471600` | **已合入**（12:05）。检查后返修：补 7 条漏项（现不可变 41 = 31 非页面 + 10 页面 key）、两处 match 收紧到钉完整字面量、新增 8 条「随 M4 搬走」只记录不判定；主会话改坏 `context-domains` 路径验证会红 |
| K11 | dsh-horon 宿主侧行为测试 | `wp/k11` `c3894c1` | **已合入**（12:18）。检查后返修：隔离测试不再依赖宿主 `~/.horon` 状态；verify 解析汇总行（tests>0、fail/skip/todo/cancelled 全 0）；补路由元数据、鉴权 21 条、managed-uv 分支。主会话自己复验：把 4 个测试改 skip 后 verify 变红、还原变绿 |
| K12a | 界面三件（cockpit / leftpanel / design-system）行为测试 | `wp/k12a` `7196888` | **已合入**（11:50）。检查结论：站得住。三条既有 bug 独立复现（leftpanel 关集合模式不清理 DOM、并发 POST 丢更新、cockpit pageLabel 没兜错）→ M2 搬外壳时必修前两条 |
| K12b | 环境调控与分发（context-domains / plugin-updater）行为测试 | `wp/k12b` `8852e67` | **已合入**（11:44）。检查结论：站得住。旧测试未被改松（39/14 单独跑仍绿），新增 44+20 条都是行为测试；strace 显示测试没碰 `~/.dsh`、`~/.horon` |
| K2 | 目录与边界、删手机插件清单 | `wp/k2` `b97dfd6` | **已合入**（12:50）。加 `modules/*`、`libs/*` 工作区；边界规则扫到 modules/libs 并把 `**/lib/**` 收窄到 archify 构建产物；删 `apps/mobile/runtime/plugins.json` 及全部引用（`ProfileBootstrap.kt` 整份删除）；手机测试 32/0/0。检查结论：**要加限定条件**，2 个缺口已修（`82b87f0`）：boundaries inputs 补 `modules/*/project.json` 等；`modules/**` 加 `no-restricted-imports` 禁 9 个旧插件包名与 `packages/dsh-*` 路径。合后 `agent:verify` 7/7、902/0/0 |
| K9 | 规则迁移（DSH 兼容检查改 ast-grep、depcruise 全仓） | `wp/k9` `0b678ed` | **已合入**（13:20）。12 条 error 规则 + 6 条 info 守卫规则；`deps` 目标 1441 模块 0 违规；mobile-plugin 的既有循环依赖用窄豁免放行（BLOCKED 建议后续把 `compareVersion` 挪走再删豁免）；selftest 第 3 组改测真实规则。检查结论：**要加限定条件**，7 缺口已修（`0798cb1`）：可选链、`fs/promises`/`path/posix`、deps 缓存 inputs、archify verify 加 deps、循环豁免收窄到精确路径、规则清单自检、`.mts/.cts` 扫描；15:20 合入 |
| K7 | 三条 agent 入口命令与 CI 接线 | `wp/k7` `0e5fc8b` | **已合入**（13:36）。`agent:context`/`agent:impact`/`agent:verify` 三条；`agent:verify` 解析每包测试汇总（skip/todo 也抓）并与基线比，数字只许长；默认验证范围为基线八包（devtools 测试断言仓库根目录名以 dsh-plugins 结尾，在 worktree 里必红，已记 BLOCKED）；CI PR 走 `--affected`。检查结论：**要加限定条件**，已修（`7f9046d`）：缺 verify target 的基线包硬失败、`tests=0` 一律判红、去掉 Nx 推断的 verify 目标、`.dsh/skills` 能列出、gitnexus 非 git 目录与标识收窄。15:42 合入；`agent:verify` 7/7，八包 902 与基线一致 |
| K3 | libs/dsh-api 类型入口与接口清单 | `wp/k3` `1aece59` | **已合入**（13:40）。`@dsh-harness/dsh-api` 再导出 cordis/credentials/home-paths/tools/launch-environment/ui-slots/locale/theme/store 类型；清单 102 条（service 11 / inject 33 / event 12 / slot 36 / page 10），`--check` 可校验；扫描根 packages/modules/libs，排除 mobile、archify 产物、design-system 生成物。检查结论：**要加限定条件**，已修（`08bb9e1`）：清单补 `serviceOf(ctx,x)` 与注入子 ctx 事件（118 处使用 / 50 个名字，uses/names 分开）；`--check` 只认默认 roots；`dsh-attachment` 钉到 0.3 线；devDeps 18 个全 @deepseek-ai/。16:05 合入 |
| K13 | 整包页面测试（Playwright） | `wp/k13` `b8a761b` | **已合入**（14:30）。隔离 DSH 起 + 装八包 + 10 个驾驶舱页面逐个打开，控制台 0 error / 0 未捕获 / 0 失败请求（2 条白名单）；主会话重跑 12 passed、exit 0（1.7 分钟）。发现：装 vaultwarden 后默认不打印令牌地址（要配假 Vaultwarden 才能开凭证库页）；Playwright 默认 en-US 要固定 zh-CN。检查结论：**要加限定条件**，已修（`2af00a6`）：标签测试逐个点开从 `dsh-cockpit:active` 读运行期 key 与 baseline 对照；白名单带 method 且同路径同状态配额匹配；新增 catalog↔baseline 一致性测试（13 条）；包根 `.gitignore` 忽略 test-results；ISO/端口/DSH/Chrome 可由环境变量覆盖。16:10 合入（`.gitignore` 取 K6 与 K13 并集） |
| K4 | libs/kernel 共享内核 | `wp/k4` `499b2dd` | **已合入**（15:28）。注册表 `getActiveModules` + 匿名 `/api/harness/modules`；数据目录 `$DSH_HOME/dsh-harness/modules/<id>/`；原子 JSON 写（0600、fsync、rename）；鉴权闸默认拒绝（匿名白名单/peer/requestRejection/Bearer）；文案 zh/en；包内文件定位。51 条测试。零依赖、未改锁文件。检查结论：**要加限定条件**，无功能缺陷 已修（`1a53ba9`）：补大小写/falsy peer/requestRejection 三条测试（kernel 94→97）；peer 约定与 `entries()` 吞错写进注释与 README；archify 英文标签对齐 Archify；文档数字改不写死。16:55 合入；基线重录到 1014 |
| K6 | 装配包与模块清单 | `wp/k6` `42df404` | **已合入**（15:55）。`packages/dsh-harness` 根行 + 唯一浏览器入口 + 两个示例模块（shell/memory）；清单单源生成 `cordis.patch.yml`、`exports`/`files`、`src/generated/modules.ts`；tsdown 自带 `__ModuleLoader__.load` 壳（2 个动态块、React 外置）；隔离 DSH 三行 ACTIVE、页面能开、关行后页面消失且块不被请求；15 条测试。合并时 `package.json` 取 K6 超集并保留 K13 的 `test:pages`；接口清单排除 harness 构建产物后重生成 122 处使用 / 51 名字。检查结论：**站得住**，3 条限定已处理：`dsh-harness:verify` 加 `dsh-api:verify`；boundaries/types/depcruise 忽略 harness 的 lib/dist；M2 加模块要同步 harness 的两处测试期望（写进 M2 规则）。可重入性实测通过 |
| K5 | 埋点与自检（OpenTelemetry） | `wp/k5` `d26951d` | **已合入**（16:20）。kernel 加 span 文件（纳秒时间戳、单文件上限轮转）、容器级单例 tracer（自建有界队列+丢包计数，不用 SDK BatchSpanProcessor）、租约引用计数、自检注册表、匿名诊断路由与 `harness_diagnostics` 工具、`check-no-global-tracer` 门禁；kernel 测试 51→94；隔离 DSH e2e 20 PASS（3 条 span、ERROR span、工具成功/失败、全局 provider 仍是空实现、51 条连接采样 0 非回环、停用后 57 条无坏行）。检查结论：**要加限定条件**，已修（`eebbe53`）：租约释放到 0 清表并重建、`shutdownTracing()` 有活跃租约时拒绝、匿名诊断只给计数/文件名/`{id,name,ok}`（完整内容只走工具）、写盘失败计数告警、`fileName` 拒绝 `..`/斜杠/绝对路径、门禁改 TypeScript AST（覆盖 `diag.setLogger`/别名/跨行/`setGlobalContextManager`，字符串不误报）、e2e 可用 `K5_*` 环境变量覆盖并写明手动门禁；kernel 97→104。17:00 合入；基线重录 1021 |
| K8 | 生成器与规矩 | `wp/k8` `b6ce75c` | **已合入**（16:50）。`tools/generators` 三个 Nx 本地生成器（add-module / add-page / remove-module）+ 演练脚本 + 22 条自测；`skills/harness/SKILL.md` 项目 skill；`pnpm-workspace.yaml` 加 `tools/generators`（零依赖）。主会话给 `agent:context` 补了仓库级 skill 发现（`skills/*/SKILL.md` → repo-skill）；锁文件补 `tools/generators` importer（mobile 的 lockfile-sync 测试要求每个 workspace 包有 importer）。检查结论：**要加限定条件**，已修（`4e5cc6e`）：kernel.test 期望改从生成表 `HOST_ROWS`/`MODULES` 推导（+1 条，dsh-harness 15→16）、生成器在 add/remove 后代跑 `inventory --write`、bundle React 断言放宽到 `react` 或 `react/jsx-runtime`、SKILL/README 口径改正；集成分支上 add-module probe 全绿（agent:verify 7/7、10 包 1022）。18:30 合入，基线重录 1022。`mod-*` 仍不在棘轮（M2 每模块合入后主会话加进基线） |
| SH1 | 外壳 · 设计系统 | `wp/sh1` `69536a8` | **已合入**（18:50）。三套设计数据/令牌/组件样式搬进 `libs/ui`（Nx `ui`、`@dsh-harness/ui`，13 条测试）；`modules/shell` 换成设计系统页（页面 key `design-system`）+ `dsh-design` skill + `verify`（15 条，含 node:vm 里跑真实浏览器块）；旧包保留到 SH5。主会话合入后修补：去掉 K6 在 `entry.tsx` 留的两处行内样式、`bundle.test` 页面断言改从清单推导、清单重生成、基线纳入 `ui`/`mod-shell`。检查结论：**要加限定条件**（搬迁逐字节保真、ui 13 条、mod-shell 15 条、隔离 DSH 18+6+6 项都独立复现）→ 结论里四条要主会话处理：`tokens audit` 仍硬编码旧包目录（审计不到 `libs/ui`）、同 key 两处登记时新页完全不生效且 entry 的 catch 会中断后续页面登记、`dsh-design` skill 不进发布包（M3）、SH5 删旧包要同步改 K10 的 3 条 `source` 与 K13 的 `plugin` 字段（结构性指针，允许改） |
| SH3a | 外壳 · 左侧面板宿主 | `wp/sh3a` `8dd9ec6` | **已合入**（19:25）。行 `harness-leftpanel`（`dsh-harness/leftpanel`）；`GET|POST /api/left-panel/state`（required、no-store）；`$DSH_HOME/left-panel.json` 0600 原子写；POST 缺省才不改；坏文件回落默认；并发写串行化（bug② 修）；17 条宿主测试（mod-shell 15→32）。SH3 原包 dev 上下文耗尽 → 拆 SH3a 宿主 / SH3b 浏览器。基线重录 1067。检查中 |
| SH1b | 设计门禁扫描面扩容 | `wp/sh1b` `2953b2d` | **已合入**（19:40）。`tools/design` 的「项目」模型扩到 `packages|libs|modules`：`libs/ui/src/**`、`modules/*/src/client/**`、`packages/dsh-harness/src/client/**` 都进扫描；基线仍 0 条（未放松）；生成器模板去掉行内样式并给新模块加 `lint:design` 目标；`modules/memory` 占位页两处行内样式删掉；`tools:test` 22/22（修了 SH1 改页面 key 后的夹具漂移）。 |
| SH2 | 外壳 · 驾驶舱 | `wp/sh2` `5b2609a` | **已合入**（19:45）。驾驶舱界面搬进 `modules/shell/src/client/`（拆 10 文件），页面清单改由注册表（`/api/harness/registry` 的 `modules` + `activeModules` + 根行状态）驱动；`mod-shell` 15→33；隔离 DSH 30 PASS（标签=模块清单、关行消失、块按需）。新增约定：`modules/<id>/src/client/install.ts` 导出 `install(ctx)`，tsdown 虚拟模块 `virtual:harness-client-modules` 静态收进入口，`entry.tsx` 按 `MODULES` 顺序调用（SH4 收口）。检查结论：**要加限定条件**（注册表驱动、旧包契约、install 通道、隔离 DSH 29 PASS、反向验证都独立复现）；两处集成发现已修：`module.json` 描述被 SH3 合并改回旧文案（已恢复）、`packages/dsh-harness/src/kernel.ts` 的 `activeModules` 用 `every` 与 `libs/kernel` 的「至少一行活跃」矛盾（改成 `some`，+1 条测试，dsh-harness 16→17）。契约源指针 `storage.cockpit.active` / `sidebar.panel.cockpit` 仍指旧包，SH5 必须同步到新 `constants.ts`。 |
| SH3 | 外壳 · 左侧面板 | `wp/sh3` `e9da69b` | **已合入**（19:50）。宿主行 `harness-leftpanel` + 浏览器 14 文件（拆到单文件 ≤ 400 行）；`left-panel.json`/两个存储键/路由/属性冻结；修 K12a 两条既有 bug（关集合模式不清理、并发 POST 丢更新）；`mod-shell` 33→101（宿主 14 + 浏览器 28 + 契约 7 等）；隔离 DSH 16 PASS、数据兼容对拍 6 项。SH3a（先前的宿主分包）与 SH3b（浏览器分包，已取消）都被本包取代。检查结论：**要加限定条件**（数据兼容双向对拍、两 bug 修复、冻结面 38 个类、隔离 DSH 15 PASS 都复现）→ 合入后处理：删掉 SH3a 重复的 17 条宿主测试（SH3 的 15 条已覆盖）→ mod-shell 101→84；`mountLeftpanel` 在合入树里还没被调用（SH4 收口）；契约守卫 4 条 immutable + 2 条 mutable 的 `source` 仍指旧包（SH5 改）；`shell.leftpanel.module.test.mjs` 断言旧包仍存在（SH5 改） |
| SH4 | 外壳 · 浏览器入口 | `wp/sh4` `5cbc848` | **已合入**（21:00）。入口收口（`entry.tsx` 拆到 `src/client/entry/`，单文件 ≤ 400 行）；驾驶舱**双来源**：注册表模块页 + 旧 `cockpit.page` 槽页（插槽优先、同 key 跳过模块页并 warn、每页独立 try/catch 不再中断）；左侧面板由入口经 `install.ts` 挂载（`ctx.effect` + dispose）；标签走 DSH locale（`dsh-harness:pages`，en/zh）；`entry.test.mjs` +13 条（dsh-harness 17→30）。隔离 DSH 54 PASS：首屏只入口、点标签才请求块、关行标签消失且块不请求、根行关掉界面全消失（运行中再开不热恢复，重载恢复，同 M0 V1 结论）、双来源标签 `["设计系统","插件更新","Memory"]`、0 console error。检查结论：**要加限定条件**（首屏、一页一块、双来源、同 key 冲突、i18n 英语界面、篡改测试反向红都独立复现），三处已处理：① 检查方实测「运行中关根行再开」其实能自动重装、点一次驾驶舱即恢复（开发结论有误，已更正）；② 我上一轮把 `activeModules` 改成「任意一行活跃」让「关 harness-shell 标签消失」失效 → 定案为**模块的第一行（根行）是模块开关**，`libs/kernel` 与 harness 内核同时改成该规则（关 harness-shell 页面消失，关 harness-leftpanel 不影响），两边测试同步；③ `entry` 单页失败测试原来看不出「去掉 try/catch」（抛错页是最后一页）→ 改成让登记顺序里第一个页面抛错，反向去掉两层 catch 会红 |
| SH5 | 外壳 · 收尾 | `wp/sh5` `54e1ef0` | **已合入**（21:50）。删 `packages/dsh-cockpit`、`dsh-leftpanel`、`dsh-design-system`；K13 页面测试改到现役装配（`dsh-harness` + 五个旧包，10 页 key/顺序/标签不变，`start-dsh.mjs` 在隔离目录构建 harness 副本；用户层补丁关掉 `harness-memory` 空壳行）；设计工具链改到 `libs/ui`（`tokens audit` 现在真审计 `libs/ui`，改坏 stone 对比度会红）；契约守卫 17 条 source 改新家（值不变，41 条 OK）；`record.mjs` 改 9 项 1035，重录后 `agent:verify` 7/7、9 包 1035。 主会话在最终 HEAD 重跑 `cd packages/dsh-harness && K13_PORT=13203 playwright test` → 13 passed（白名单命中 4 条：horon-graph 503 ×2、horon-maintenance 404 ×2）；锁文件同步提交（去 3 个死 importer、补 `libs/ui` importer）。检查结论：**要加限定条件**（三包删净、K13 真 13 passed、契约守卫 value/match 逐条未变、tokens audit 真审 libs/ui 都独立复现）→ 第二轮已修（`2ab6080`）：`model:design` 改指 libs/ui、`nx.json` lint:design 缓存输入改 libs/ui 并实测改设计源会失效重跑、`check-isolated.mjs` 改到现役装配跑通 36 PASS、基线 README 改 9 项、CODEOWNERS/compat 对齐、`ui:verify` 挂上 kit-types/spec validate/syntax-check/model-check；仍留：updater 旧 `DEFAULT_MANAGED`（DS1 新模块不再带）、horon `sync-design-system` SOURCE、`.github/workflows/release.yml` 示例、`tools/eslint.boundaries.config.mjs` 旧清单、`libs/kernel/README.md` 示例、`install-targets.mjs` 只列五旧包。原转办清单：根 `package.json` 的 `model:design` 会重建旧目录（实测 exit 0）、`nx.json` 的 `lint:design` inputs 仍指旧包（改设计源后 8/8 旧缓存）、`check-isolated.mjs` 已过时、基线 README 旧口径、CODEOWNERS/compat 文档旧引用、设计侧 `kit-types/syntax-check/spec validate` 不在任何门禁；K13 的 10 页基线靠用户层补丁关掉 `harness-memory` 页（默认装配是 11 标签，memory 页不在基线覆盖内）——已知并写进 K13 README |
| CT1 | 环境调控 · 宿主 | `wp/ct1` `deeef89` | **已合入**（23:05）。新模块 `modules/context-domains`（行 `harness-context`/`dsh-harness/context`，`pages: []` 页面留 CT2）；旧 `index.js`+`lib/*` 12 文件搬进 `src/host/**` 改 TypeScript，`http.js` 553 行拆 5 文件（最大 361 行）；接 `libs/kernel`（鉴权闸/原子写/数据目录/文案）。`mod-context-domains:verify` 94/0/0（83 旧宿主 + 4 模块契约 + 7 冻结面）；冻结面逐条：路由前缀 `/context-domains/api` + `auth: required`、12 个路由、信封与错误码、`$DSH_HOME/context-domains/state.json` v7、`disabled/<root>/<name>/`、旧 `domains`/`sessions` 丢弃 `hidden` 读作 `keep`；隔离 DSH 64 PASS；反向 3 组红→绿。BLOCKED：contract-guard `source.file:line` 交 CT3、`inject` 由 `[webServer,connection]` 收窄为 `[webServer]`（0.2 兼容逻辑保留）。检查结论：**要加限定条件**（旧/新对拍 28 条 HTTP 状态头体逐字相同、11 条鉴权、落盘字节、5 组自主变异红→绿、隔离 DSH 53 PASS 都复现；差异 24 条全部已解释）→ 决策：① `/health.version` 改成「最近 package.json 的版本」（现在是装配包/根 0.0.0，旧是 0.4.6）——**接受**，版本语义随合包改成装配包版本，R1 发版时应有真实版本号；② 鉴权拒绝体从空体变 `text/plain` 文本（L2）——接受，冻结面只管成功响应与状态码；③ `requestRejection` 兼容从「任意状态码原样回」收窄成只映射 401/403/503 且 peer 优先（L3）——接受，0.2 兼容明确不再保证（本仓只支持 0.3）；④ `/catalog` 两处边角（skill 缺字段补空串）接受；⑤ 入口测试「单页抛错不中断」只锁行为不锁内层 catch（L5）接受（外层兜底）；⑥ 旧 `dsh-context-domains` 与新模块**不能同装**（同 prefix 路由，DSH webserver 会 throw）——CT3 删旧包时一并写迁移说明；⑦ kernel 鉴权闸不再为 401/503 打 warn（排障日志变少）接受 |
| AR1 | 架构建模 | `wp/ar1` `369ed83` | **已合入**（23:00）。新模块 `modules/archify`（行 `harness-archify`、页面 `archify-projects` 标签架构建模 order 16）；`src/{host,client,shared}` 搬入并接 `libs/kernel`；测试 233（225 vitest：217 搬来 + 8 preset 单测；另 8 条 node 结构契约）；删两个未用 devDeps（`@testing-library/dom`、`@types/react-dom`，只在旧包）；隔离 DSH 实测：标签 `["设计系统","架构建模","Memory"]`、ArchifyPage 块按需请求 1 次、数据目录 `$DSH_HOME/dsh-archify-projects/workspace`、0 error；反向两段红→绿。BLOCKED：旧包 devDeps 删行留删包、模块 skills 未进发布 files（与 SH1 同缺口，M3）、K13/identifiers 的 archify source 仍指旧包（删包时改）、大文件本轮未强拆、沿用旧 `makeFence` 未套 kernel httpGate。检查结论：**要加限定条件**（217 条标题 1:1、locale/skills 逐字节、隔离 DSH 按需块 1 次、设计 lint 实测扫 11 文件 0 违规都复现）→ 退回 ar1-dev 补：`modules/archify/README.md`/`AGENTS.md` 仍是生成器骨架（冻结值写错）、模块 vitest/jsdom/RTL/@types 工具链只由旧包声明（M4 预演删旧包 verify 红）、数据目录只有正则断言没有行为测试、BLOCKED 里 contract-guard 源应是 **10 条**不是 8 条、skills 不进 npm 包会让两个 preset 整组不注册（M3 必补）；复核轮已修（`c3e6c52`）：README/AGENTS 重写、模块 devDeps 补齐（jsdom/RTL/coverage/@types/react/react-dom）、发现 `tsdown` 也只由旧包声明→加进 `packages/dsh-harness` devDeps（M4 预演通过）、数据目录 5 条行为测试、BLOCKED 改 10 条迁移表；`mod-archify` 233→238，基线 1414；`tools/selftest` 第 5 组主会话已改读 `modules/archify/src/shared/model-key.ts` |
| DS1 | 分发 | `wp/ds1` `a1eed24` | **已合入**（23:20）。新模块 `modules/distribution`（页面 key `plugin-updater`/标签插件更新/order 40、`plugin_updater` 工具、`/api/plugin-updater/state` 冻结）；受管清单只剩 `dsh-harness`（标签 `dsh-harness-v*`、资产 `dsh-harness-<version>.tgz`/`dsh-harness.tgz`），删「不更新自己」规则与文案；旧 `managed` 非本包条目忽略并 warn；**新增** `POST /api/plugin-updater/update`（新架构页面没有 `remote.pluginManager`）。47 条测试（旧 34 里 31 条重测 + 3 条被新设计取代并给替代断言 + 新增）；假 Release 本地服务把检查（跳草稿/预发布/别包）与安装（下载 → sha256 → 解压 → 写回）走通，404 与校验失败负向也测；隔离 DSH：标签 `["设计系统","插件更新","Memory"]`、页面渲染、state 401→200、工具在、0 error。反向 3 组红→绿。BLOCKED：`ctx.locale.register('pluginUpdater')` 未保留（共享块会让 K6 产物测试红，页面自带译者，locale key/文案保留）。检查结论：**要加限定条件**（只做自更新、假 Release、真 DSH `installBundle` 更新 0.1.0→0.2.0、新路由 401/400/405、隔离 DSH 都独立复现；en 界面全英文）→ 新的 `POST /api/plugin-updater/update` 接受为对外面；退回 ds1-dev 小修（注释/README 与代码对齐、死代码、文案键集合钉 48+2、BLOCKED 补 4 条旧包 contract-guard source、运行时自检断言尽量补回）。共享块限制记 M3/R1：DSH 允许页面/入口共享块，`bundle.test`（每块须 require react）与 `entry.test`（入口只许页面块）现在不允许。小修已合入（`d25d605`）：注释/README/AGENTS 与代码对齐、删 `LOCALE_NAMESPACE` 与 `flatDictionaries`、文案键钉成 50=48+2（删的 12 个逐个断言）、BLOCKED 补 4 条 contract-guard 迁移表、页面运行时断言在 node:vm 里真跑产物（client-selfcheck 5→7 条）→ `mod-distribution` 47→49，基线 1416 |
| ME1 | 记忆 · 宿主 | `wp/me1` `f83a983` | **已合入**（00:45）。`modules/memory` 从 K6 空壳换成真宿主：`/dsh-horon` prefix 路由 + 控制台页、`horon` 工具、记忆策略提示词、生命周期钩子、`horon-cli`/`horon-project` skill、无服务本地运行时；宿主拆 27 个 TS 文件（最大 368 行）；`console_api.py`/`graph.py`/`horon.lock.json`/`tag_plugins/`/`horon-project/`/`locale/`/`web/` 原样进模块；旧包 `tests/` 11 文件 360 条逐条搬入（只改 import，断言未动）。`mod-memory:verify` 360/0/0；隔离 DSH 33 PASS（行 ACTIVE、匿名 401→cookie 200、prepare/maintenance/graph、控制台 0 error）；反向两段红→绿。偏差：一次功能提交（一次性 TS 化，旧包原样保留、测试先绿再提交）；K6 匿名 info 路由与旧 routes-auth 冻结测试冲突用 `typeof ctx.inject === 'function'` 分流；contract-guard source 仍指旧包（删包时改）；模块资产进发布包归 `tools/harness-manifest`（同 SH1，M3）。检查结论：**要加限定条件**（资产 20/20 逐字节、tests 360 逐条、skill 对拍 17/17、隔离 DSH 39/39 含真 `ctx.tools.layers` 读到 horon 工具、K6 分流必要且真 DSH 走真实分支都复现）→ 三条限定：① **发布面缺口比 BLOCKED 写的深**：npm 布局模拟里 `paths.ts` 的候选目录是 `<pkg>/lib` 与 `<profile>/modules/memory`，资产即使拷到 `lib/modules/memory/` 仍 8/8 解析不到 → M3/R1 必须先修候选路径 + 让构建把 `modules/*` 的资产与 skill 拷进包（同 SH1/AR1 缺口，统一做）；② 契约守卫 11 条 horon 不可变源仍指旧包（7 条可定位到模块、4 条 `cockpit.page.horon*` 等 ME2）→ ME4 改；③ 工作记录 3 处不实（`iso-me1` 临时目录未清已由主会话删、开发脚本 `~/.horon` 断言恒真且 HOME 未隔离、`PROGRESS` 写 27 个 TS/最大 368 行实际 29 个/最大 376 行） |
| CT2 | 环境调控 · 页面 | `wp/ct2` `349608e` | **已合入**（00:55）。旧 `client.js` 1839 行拆成 22 文件 2714 行；两个驾驶舱页 `context-domains`（技能 order 35）/`context-domains-presets`（技能预设 order 36）+ 两个会话插槽（hero 预设下拉 order 20、会话头技能弹窗 order -20）；测试 94→134（+14 client、+18 pages、+7 entry，module 测试断言升到两页）；取舍：跨块共享走全局键 `__dshContextDomainsKit`（`entry.test` 只许入口 require react、`bundle.test` 每块从宿主取 React）、阅读弹层不再 portal（要 `react-dom`）、样式标签用 `setAttribute`；隔离 DSH 55 PASS（阈值/技能目录开关/阅读/预设增删改/控制台 0 error）；反向 3 段红→绿。发现：CT1 起 `harness-context` 行与旧包同前缀路由，K13 装配会 `duplicate prefix route` 起不来——主会话已改 K13 装配（见下）。检查结论：**要加限定条件**（旧 1839 行 vs 新 19 文件 2714 行：类名 101/完整中文句 74/CJK 137 都对上、CSS 只两处等价改动、两页交互全走通；套件全局键与 archify 的 `__dshArchifyTranslate` 不冲突；关→开重载只 1 份；反向 R1/R2 红都复现）→ 处理：① F1 干净检出缺 `dependsOn: dsh-harness:build` 已由 OLD3 补（现 `project.json` test 已带 dependsOn + inputs）；② 主会话给入口测试补了套件卸装/重入断言（沙箱全局 `undefined→object`、重挂样式只 1 份），134→134（改断言不加条数）；③ M3/R1 统一跨块共享：由 harness 的 PageHost 提供受控上下文/单一注册表，接管 `__dshContextDomainsKit` 与 `__dshArchifyTranslate`，别再扩散 `globalThis.__dsh*`；④ 同装旧包会 fatal（K13 装配已改为不装旧 context-domains；旧包已删）；⑤ `RESULT.md` 写 22 文件/14 条实际 19 文件/15 条（文档勘误，不追） |
| OLD3 | 清理三个已搬走的旧包 | `wp/old3` `ad54904` | **已合入**（02:05）。删 `packages/dsh-context-domains`、`dsh-archify-projects`、`dsh-plugin-updater`；`pnpm-lock` 去 3 importer；`record.mjs` 10 项 1482；契约守卫 18 条 source 改模块（immutable 41 仍全过；mutable 14→11，删 3 条已无宿主的 `package.*`）；`report.mjs` 重生成；`mobile-runtime` 规则 5 反转：解析 `modules/distribution/src/host/config.ts`，`DEFAULT_MANAGED` 必须恰为 `[SELF_ENTRY]`、不托管任何可发布插件（32/32）；K13 `start-dsh` 去掉旧 archify build stage，只装 `dsh-harness` + horon + credentials，13 passed（13215）；反向：改坏契约 `match` → 守卫红。顺手修：`mod-context-domains:verify` 在干净 checkout 上因缺 `dependsOn: dsh-harness:build` 红 27 条，已补。主会话合并后清掉 `packages/dsh-archify-projects` 磁盘构建残留、重生成接口清单、重录基线：**10 包 1482**，`agent:verify` 7/7。 |
| ME2 | 记忆 · 页面 | `wp/me2` `b7c8077` | **已合入**（02:50）。旧 `client.js` 3172 行四页拆进 `modules/memory/src/client/`（最大 377 行；ConsolePage 20 / GraphPage 22 / SettingsPage 25 / MaintenancePage 30）；去掉占位页 `harness-memory`；测试 360→374（+14）；隔离 DSH 48 PASS（四页渲染/交互、控制台 0 error）；反向 3 段红→绿。授权改了 `entry.test.mjs` 3 处与 `shell.cockpit.test.mjs` 3 处（写死占位页 key/label 的断言改从生成表推导；入口登记改集合比较、标签栏显示顺序仍全等断言）。主会话合并后：K13 装配只剩 `dsh-harness` + `dsh-credentials-vaultwarden`（四页 horon 归模块、`baseline.json`/`page-catalog` 指 `modules/memory/module.json`、用户层补丁不再关 `harness-memory`），`K13_PORT=13214` 重跑 13 passed；基线 10 包 1496，`agent:verify` 7/7。遗留：`tools/harness-manifest/check-isolated.mjs` 仍写死占位页（已让 me2-dev 更新）；`__dshMemoryKit` 与另两个全局键同 M3 统一问题。检查结论：**要加限定条件**（zh/en 各 218 键与 CSS 7770B 逐字一致、45 个类名一致、6 段反向红→绿、check-isolated 45 PASS 都复现，功能无回归）→ 限定：① `check-isolated.mjs` 只钉 DSH_HOME 不隔离 HOME（`/status` 会读 `~/.horon`）——主会话已把 HOME 也钉到隔离目录，47 PASS；② 模块 test 的 nx inputs 缺 `packages/dsh-harness/dist/**`（改入口后 `mod-memory:test` 命中旧缓存）——主会话已给 memory/context-domains/credentials/archify 补上；③ 记忆模块测试缺 dispose→再 apply 断言；连续两次 install 不 dispose 会摘掉全局套件——M3 收进带引用计数的共享工具；④ `LANG=C.UTF-8` 下 playright 关不掉中文开屏弹窗（check-isolated 需 zh 界面）——记入 README/脚本说明；⑤ 契约守卫 13 条 horon 源（含 4 条 `cockpit.page.horon*`）删旧包前必须重指到模块 → ME4 |
| CR1 | 凭证 · 宿主 | `wp/cr1` `7d72408` | **已合入**（03:37）。新模块 `modules/credentials`（行 `harness-credentials`，占 `credentials` 服务名；V6 门面：`backend` `.volatile()`、内置 local 后端挂 `ctx.isolate('credentials')`、写串行化、冷启动缺配置报 `CREDENTIALS_NO_BACKEND`）；124 条测试（旧 99 迁入 + 25 门面/后端/自检）；隔离 DSH 43/43（local/vaultwarden 切换 generation 1→2→3、record 空间隔离、坏配置保留 local + backendError）；反向 5 组红→绿；旧包 110 仍绿。主会话合并：K13 用户层补丁关 `harness-credentials`（旧凭证包顶上），`K13_PORT=13214` 13 passed；基线纳入 124 → **11 包 1620**；`agent:verify` 7/7。BLOCKED：旧包 11 条没搬（ui-selfcheck 10→CR2、pack 1 随删）、`@deepseek-ai/dsh-credentials-local` 运行时按 DSH 位置解析（没进依赖）、冷启动坏后端会拦 DSH web 就绪（V6 限定）。检查结论：**要加限定条件**（旧宿主 1:1 迁入、124/124、V6 门面在真 DSH 逐条成立、105 项旧新对拍 0 差异、7 组反向红→绿）→ 8 条限定，其中最重两条折进 CR2：① **默认装配不自洽**：只装 `dsh-harness` 时内置 `credentials` 行没停用 → 启动日志 `service "credentials" has been registered at <harness-credentials>` + `1 entry did not activate`（模块 patch 只插行没关内置行）→ 让生成器支持 `disableRows` 能力、`module.json` 声明关内置行，`check-isolated` 加「启动日志无该两串」断言；② 门面自检读到 hoist 的 `@deepseek-ai/dsh-credentials@0.1.1-rc.2` 而非 DSH 自带 `0.3.0-rc.1` → 改成从 DSH 运行时位置解析；③ 契约守卫 4 条 credentials source 待迁 `modules/credentials/src/host/lib/{http,config}.ts`（CR2 删旧包前）；④ `session.ts` 423 / `provider.ts` 545 行超 400；`AGENTS.md` 仍是骨架；README「不共享记录空间」需注明 legacy 导入桥接；「默认关」要写成可验收口径（`backend` 默认 `local`）；⑤ `dsh-credentials-local` 解析依赖 flat 布局/`argv[1]`（M3 评估） |
| ME3 | 记忆 · 审核与解剖 | `wp/me3` `3ddd7bd` | **已合入**（03:50）。两页进 `modules/memory`：`horon-review`（审核，31，`.dshhw-page:has(h3:text-is("审核"))`）、`horon-dissection`（解剖，32，`.dshhw-page:has(h3:text-is("解剖"))`）；旧控制台路由由 ME1 全部暴露、本轮没补路由（`/dsh-horon/api/{reviews,reviews/{id}/approve,rollback,audit,sessions,concepts/search,neighborhood/{id}}`）；文案 zh/en 新增 64 键；测试 374→383；隔离 DSH 48 PASS（11 标签、空库降级与旧控制台一致、补库后交互全 200）。主会话合并：K13 加两页（**12 页**，白名单加 `GET /dsh-horon/api/reviews` 与 `/api/sessions` 的 503），`K13_PORT=13214` **15 passed**；`libs/kernel/src/locale.ts` 补 `page.horon-review.title`/`page.horon-dissection.title`；基线 11 包 **1629**；`check-isolated` 跟到六页 Horon，47 PASS；`agent:verify` 7/7。检查结论：**要加限定条件，不需返工**（视图搬运保真 0 缺串、7 条路由宿主都真有、4 处变异红→绿、隔离 DSH 49 PASS、K13 15 passed 复现）→ 限定：① 只装 `dsh-harness` 实测 11 标签，K13 的 12 页多出的「凭证库」来自旧凭证包（CR2 把凭证页搬进模块后就一致）；② `console-api.ts` 的 `graph()`/`concept()` 是零调用死代码（`concept` 旧 web 也从未调，`graph` 旧 graph-view 调过——RESULT 说法不准确）；③ 与旧控制台 4 处小差异：概念名不可点、会话标签简化、驾驶舱切标签会卸载页面（解剖状态不跨标签保留）、旧 60 秒会话刷新改为进页拉取；④ K13 README 数字过时——主会话已改（15 条测试/12 页/4 条白名单/12 条 cockpit.page 契约） |
| CR2 | 凭证 · 页面与收尾 | `wp/cr2` `2863f81` | **已合入**（05:55）。凭证库页 1764 行拆进 `modules/credentials/src/client/`（`credentials-vaultwarden`，凭证库，order 30，`.dsh-cv-page`），宿主补 `page-api.ts`；**删掉最后一个旧包 `dsh-credentials-vaultwarden`**（11 条未搬测试：ui-selfcheck 10 搬入、pack 1 随删）；清单能力 `disableRows`（`tools/harness-manifest` 生成器把 `modules/credentials/module.json` 的 `disableRows:["credentials"]` 写成 bundle 补丁 `- id: credentials / disabled: true`，默认装配不再 `service "credentials" has been registered` / `1 entry did not activate`）；门面自检改读 DSH 运行时那份 `@deepseek-ai/dsh-credentials`（0.3.0-rc.1，非 hoist 0.1.1-rc.2）；`session.ts`/`provider.ts` 拆到 ≤400；`'默认关'` 口径定为「`backend` 默认 `local`，显式 `backend: vaultwarden` + 三字段齐全才切」（K13 补丁照此）；契约守卫 credentials 4 条 source 迁模块；`mod-credentials` 124→143；`dsh-harness` 30→31（disableRows 用例）。主会话合并后：K13 装配只装 `dsh-harness`（12 页，`K13_PORT=13214` **17 passed**，含默认装配自洽断言）；`check-isolated` 50 PASS（六页 Horon + 4 条允许失败 + HOME 隔离）；基线 **10 包 1539**（`dsh-horon 360`、`kernel 104`、`dsh-harness 31`、`ui 13`、`mod-shell 84`、`mod-context-domains 134`、`mod-archify 238`、`mod-distribution 49`、`mod-memory 383`、`mod-credentials 143`）；`agent:verify` 7/7。检查结论：**要加限定条件**（页面搬运 141 条文案/CSS 11064B 逐字节、`disableRows` 通用且反向复现冲突、自检读 DSH 运行时 0.3.0-rc.1、13231 默认装配与 vaultwarden 写读删通、K13 17/check-isolated 50 复现）→ 五条退回 cr2-dev：① 默认关口径不一致（页面旧 `unconfiguredHint` 与 `module.json`/AGENTS/compat 文档仍写「配三字段才切」）；② 真 `vaultwarden` 的 `/state` 无 `backend` 字段（PageState 声明必填）；③ 回退文案不成立（不装 bundle 内置 credentials 行恢复启用、DSH 仍发 token；只有停用 `harness-credentials` 行才没 provider）；④ `disableRows` 无快照门禁（删掉后 `manifest:check` 与 143 单测仍绿，只有 K13/check-isolated 会红）→ 加断言；⑤ 默认 `local` 凭证页不在官方 E2E 覆盖（K13 第 15 条带 vaultwarden 补丁、check-isolated 不点凭证库页）→ 补；另：新页 tab 标签单语「凭证库」（en 不本地化）、README 数字过时（主会话已改 17 条/12 页）。**返修已合入**（`c7c5dcf`）：L1 横幅只在 vaultwarden 时出、module.json/AGENTS/compat 改「`backend` 默认 `local`，显式 `backend: vaultwarden` + 三字段才切」；L2 `/state` 统一带 `backend`（local/vaultwarden/null）、页面去掉兜底推断、补「后端不可用」面板；L3 回退文案改成事实（停用 `harness-credentials` 才无 provider；卸载装配包回内置 local、内置行恢复启用）；L4 `disableRows` 快门禁（`--check` 点名缺停用行 + module 测试钉清单声明）；L5 check-isolated 补默认装配点开凭证库页（54 PASS，50→54）；L6 en 标签实测已本地化（kernel locale.ts:48 已有词条，检查那句不成立）。数字：mod-credentials 143→146、dsh-harness 31→32 → 合入后 **9 包 1183**；`agent:verify` 7/7 |
| ME4 | 记忆 · 收尾 | `wp/me4` `c6cebd9` | **已合入**（06:45）。删最后一个旧包 `packages/dsh-horon`；契约守卫 11 条 horon immutable 源迁 `modules/memory/**`（console.ts:15、paths.ts:50、project.ts:11、web/theme.js:9、module.json:16/23/30/37、skills.ts:238/252、tool.ts:73），mutable `package.dsh-horon`→`packages/dsh-harness/package.json:2`、`skill-provider.horon`→`skills.ts:14`，值未改；`record.mjs` 9 项 1179；`release.yml` 删 dsh-horon 专属步骤、npm/市场残留标 TODO（发版路径未动）；顺手修两处既有红（`generators.test.mjs` 的 page-key 撞名夹具改成组件文件已存在、`extract.test.mjs` discover 快照重写）。九项 verify 1179/0/0；K13 17 passed；check-isolated 50 PASS；反向改契约 match 红→绿。主会话合并后清掉 `packages/dsh-credentials-vaultwarden` 构建残留、重生成清单、重录基线：**9 包 1179**，`agent:verify` 7/7。BLOCKED：add-page 撞名分支不可测；`dsh-harness` 发布包仍不带 horon-src/skills（M3 TODO）；可写地界外过期页面数措辞（modules/shell、modules/distribution/AGENTS、skills/harness/SKILL.md）。检查结论：**要加限定条件**（删包干净、契约 13 条 source 逐条命中、九项 1179、K13 17/check-isolated 50 都独立复现；`tools:test` 22、`tools/design/test` 104）→ 退回 me4-dev 补：① 旧 `host-smoke.mjs` 随删包消失后 **skills provider / skill 正文改写渲染在 `modules/memory/test` 零覆盖**（测试都 `skills:false`，生产默认 `true`）→ 从历史搬 skills 断言补测试；② 旧页面数/口径文字（K13 README 10 页→12、page-catalog 四页→六页、compat 10 页、memory README「删除留 ME4」、shell pages.ts、distribution AGENTS、skills/harness/SKILL.md）；③ `release.yml` 仍留可选 npm publish 与 README 的 npm/市场教学——按用户已定删掉，移动端市场条目/verify guard 记 BLOCKED（M4）；④ `consoleApi.graph()/concept()` 零调用死代码删掉，ME3 RESULT 说法勘误；⑤ `me4/RESULT.md:12` 悬挂哈希 `09a9a52`→`c6cebd9` |
| R1 | 发版 · 打包与 GitHub Release | `wp/r1` `d749580` | **已合入**（07:50）。`dsh-harness` 版本 `0.1.0`；`tools/harness-manifest/assets.mjs` 资产单一真源 → 构建拷 129 个资产到 `lib/modules/<id>/assets/`；memory/archify/shell 路径候选加安装包形态；新 `tools/release/{pack,npm-layout-probe,check-tag,check-tarball-install}.mjs`；`release.yml` 收敛到 `dsh-harness-v*` 标签 → GitHub Release（12 步，无 npm publish / 市场 / -latest Release）；根 `package.json` 加 `release:pack/probe/tag-check/tarball-check`；+7 测试。实测：`release:pack` tarball 181 文件（129 资产）；`release:probe` 23 PASS；`check-tarball-install` **63 PASS**（装进全新隔离 DSH：8 行 ACTIVE、12 页、`/health.version` 与 updater installed 0.1.0、关 shell 行反向）；反向（删路径候选 → 探针 10 FAIL；标签版本不符 → 红）。主会话合并：基线 **9 包 1190**（dsh-harness 35、mod-archify 240、mod-memory 385、mod-credentials 146），`agent:verify` 7/7；合并态重跑 pack/probe/63 PASS 复现。BLOCKED：全量 `pnpm run verify` 里 devtools 断言根目录名（worktree 必红，与本轮无关）；`eslint … tools` 会命中 selftest 故意坏夹具；`release.yml` 不再发 `dsh-mobile-plugin`（另开 workflow 如需要）；horon-src 仍不进包（发布 TODO）。检查结论：**要加限定条件**（tarball 181 文件/129 资产、独立安装形态探针 19 PASS 无源码树回落、tarball 真装 59 PASS + 12 页逐个打开 22 PASS、标签边界红绿、release.yml 12 步与 updater 对拍、base-only 回退内置 credentials 行都复现；全量 `pnpm run verify` 在名为 `dsh-plugins` 的副本里 18 projects/29 tasks 全绿）→ 限定：① `check-isolated` 的 tarball 模式只点 7/12 页 → 已让 r1-dev 把 12 页逐个打开并进默认与 tarball 模式；② 4 个模块 `locale/{en,zh}.json` 在安装形态不可达（运行时读内联文案）→ 从资产清单删或写明；`r1/RESULT.md` 分目录计数（web 13→11、archify 101→106）；③ devtools 根目录名断言与 `eslint tools` 坏夹具口径写进 README；④ `assets.test.mjs` ghost 模块负向可能空转 |
| ME4-R2 | 记忆 · 收尾第二轮 | `wp/me4` `d592c41` | **已合入**（09:25）。补 `modules/memory/test/skills-provider.test.mjs`（+8，旧 host-smoke 的 skills 段：provider.list/get、`renderHoronSkill` 改写与 banned 串、`registerSkills`、`skills:false` 不注册、生产默认 skills=true、apply 接线）→ `mod-memory` 385→393；删 `consoleApi.graph()/concept()` 死方法并勘误 ME3 RESULT；`add-page` 加 `options.usage` 测试口让页面 key 撞名两支都被覆盖（变异红→绿）；旧页面数/口径全收尾（K13/pages/catalog/compat/shell/distribution/skills/check-isolated 注释、`libs/dsh-api` 模板）；`me4/RESULT` 悬挂哈希改 `c6cebd9` |
| R1-R2 | 发版 · 尾巴 | `wp/r1` `7b4848c` | **已合入**（09:25）。`check-isolated` 默认与 tarball 模式都改成 `ALL_PAGES` **12 页逐个打开**（+updater apiBase 钉死 127.0.0.1:9 不连真 GitHub）→ 默认 **60 PASS**、`check-tarball-install` **69 PASS**；死资产 locale 4 文件从 `assets.mjs` 清单删（tarball **177 文件/125 资产**，probe **22 PASS**，web 11/archify skills 106/shell 1）；整仓 `pnpm run verify` 需检出目录名以 `dsh-plugins` 结尾与 `eslint tools` 坏夹具口径写进 README；`assets.test` ghost 负向改精确断言 |
| G2 | M2 完成门槛验收 | 独立检查（`g2-check`） | **通过（带限定，不阻塞）**（10:15）。全新克隆（目录名 `dsh-plugins`、HEAD `9007ca6`）实测：`pnpm run verify` 18 projects/29 tasks 绿（**mobile `mirror-push-recovery` 偶发红，5 次 2 次红，合包未碰它**）、`agent:verify` 7/7、9 包 1198 与基线逐条一致、契约 41 条 0 失败、设计三件 0 变化、deps 1665 模块 0 违规、2 个 eslint 0、K13 **17 passed/12 页**、`release:pack` **177 文件/125 资产**、probe 22 PASS、tarball 真装隔离 DSH **69 PASS**、check-isolated **60 PASS**、反向 3 段红→绿。检查发现两条主会话已处理：① 契约守卫 `value` 从不与源码比对（改坏 value 重生成 report 仍全绿）→ 已给 `check.mjs` 补「非 data-dir/data-path 的 value 必须真在声明行出现」断言，改坏 `route.left-panel.state` value 红→还原绿，`tools:test` 22；② 文档补默认 `apiBase` 是真 GitHub、`/health.version` 实际路由 `/context-domains/api/health`、mobile flake 说明。G2 产物入 `docs/plan/checks/g2/`（`CHECK.md`、`check/run-g2.sh`、`check/iso-probe.mjs`）。`cr2`/`me4` BLOCKED 里 `tools/agent/README.md:209` 一条已不成立（现指 `modules/shell/project.json`） |
| R2 | 发版 · 迁移文档与演练 | `wp/r2` `9d790ad` | **已合入**（12:20）。新 `docs/migration-from-eight-plugins.md`（卸旧八包→改用户层补丁→装 dsh-harness→验证→回退；旧/新行对照、冻结数据路径与 localStorage 键、行为变化）；`tools/release/check-migration.mjs` → **32 PASS**：从 main 只读 `git archive` 装齐旧八包、造数据、按文档卸旧装新 → 12 页可开、8 行 ACTIVE、D1–D6 旧数据都在（left-panel、技能预设、archify 项目、`~/.horon/horon.db`、Vaultwarden 凭证+legacy yaml 哈希、`horon:theme`），反向 `--reverse left-panel` 红→绿 |
| R3 | 发版 · 发布演练 | `wp/r2` `9d790ad` | **已合入**（12:20）。`tools/release/check-release-drill.mjs` → **46 PASS**：A 本地桩按 GitHub Release 路径提供资产 → `plugin add <release-url>` 真装 0.1.0 → `K13_PACKAGE_SOURCE=<url>` 跑整包页面测试 **17 passed**；B `apiBase` 指 mock GitHub API：500→stale 不崩、资产版本坏→`install failed (unexpected-package)`、404→operation-error、还原真 0.2.0→`updated`，重启后 installedVersion/health 均 0.2.0、12 页全开；反向 B9/B12 红→B15 绿。K13 `start-dsh.mjs` 加 `K13_PACKAGE_SOURCE`（默认行为不变）；`modules/distribution` 修 `installFailureOf()` 把拒绝折成结果时误报 `updated`（+1 测试 → mod-distribution 50）。主会话合并：基线 **9 包 1199**，`agent:verify` 7/7。主会话在合并态复跑：迁移演练 **32 PASS**、发布演练 **46 PASS**、K13 默认 **17 passed**、check-isolated **60 PASS**。独立检查 `r2-check` 结论：**通过**（无阻塞）——迁移文档逐条与 main/现役一致且命令可执行；迁移演练独立复跑 32/0 + 自己删 left-panel 独立反向红→绿 + 回退路径 12 PASS；发布演练独立复跑 46/0，A2 证 profile 依赖就是 Release URL、B 真装 0.2.0 且隔离日志无 github 请求；`installFailureOf` 反向红→绿、distribution 50/0/0；K13 空/URL/tarball 三分支；九项 verify + 13 条门禁全 0、契约 41/0、archify 3 次 fresh 全绿（未复现偶发红）。非阻塞观察：`check-migration` 的 mock vault 异常路径没 finally（可能漏进程）；两个演练脚本写死 0.1.0（bump 要同步）；M2/O10/O11 弱断言有 D1–D6 兜底。检查产物入 `docs/plan/checks/r2/` |
| V6 | 凭证门面方案验证（V2 的替代设计） | `wp/v6` `6271be8` | **检查通过，结论定稿：成立，带更正后的限定条件**（分支保留，不进主干；证据在 `wp/v6` 的 `spikes/v6/`） |

K1 独占根 `package.json`、锁文件、`nx.json`、`tsconfig.base.json`、`eslint.config.mjs`。其余包不得改这些文件，要加依赖写进 `BLOCKED.md`。

### 工具链的两条临时决定（2026-12-23 10:57）

- `pnpm-workspace.yaml` 里 `allowBuilds: '@ast-grep/cli': true` 这一行归 K1 保留：它是 `pnpm install --allow-build @ast-grep/cli` 自动写的，pnpm 12 默认拒绝构建脚本，不留这行任何工作树跑 plain `pnpm install` 都会失败。
- ts-morph 用 28.0.0，不用 29.x：29.x 依赖的 `@ts-morph/common@~0.30.0` 在 npmmirror 上没有（npmjs 有）。主会话实测 28.0.0 在 typescript 6.0.3 下能正常建 Project 读符号。selftest 里加一条 ts-morph 自检，防以后升级踩坑。

### 我定的设计判断（记录在此，后面按这个走）

1. **凭证改用门面方案**（V6 已验证成立，检查子代理更正了三处）：本包一个常开的行占据 `credentials` 服务名，配置里选后端（本地凭证 / Vaultwarden），切换只换委托对象。V2 那套做法的四个问题（二次开失效、关依赖常开行、空窗、读 Loader 内部字段）在门面方案里都不存在。合包实现必须守：
   - 选择字段声明 `.volatile()`。去掉后每次改配置门面行会重启，实测抓到 4 次静默回退到启动环境值。
   - 内置 local 后端必须挂在 `ctx.isolate('credentials')` 子 fiber 上。不 isolate 就会撞服务名重复注册，三个启动条目 `did not activate`，DSH 起不来。
   - **要 await 后端初始化**（更正：开发说的「不 await」实测有害——窗口消失但三个启动条目立刻撞「没有后端」，web 起不来）。代价是启动期约 0.49 秒里读凭证会静默拿到启动环境的值；本地后端启动快，Vaultwarden 是网络后端，这个窗口要实测后再决定是否预热。
   - 冷启动配错后端会打不开 DSH。对照测过：原装 DSH 配坏 `.credentials.yaml` 也是同样结果（7 个条目 `did not activate`）。所以这算原有行为，但 Vaultwarden 的网络失败概率更高，设置页要能提示。
   - 切换瞬间排队中的 `set`/`modifyRecord` 会抛 `credentials-local was disposed before the queued … ran`（实测 28 次，没有静默丢写）。门面要串行化写、切换前排空。
   - **切后端会整体换掉 record 空间**：Vaultwarden 期间，DSH 自己写在 local 的 3 条 record 全部不可见。设置页必须写明这个后果（切回去才恢复）。
   - `loader/volatile-update` 事件只发给该 fiber 自己的监听器，别的行收不到；别指望用它做全局通知。
   - DSH 目前只有 9 个 credentials 抽象方法；将来 DSH 加第 10 个时门面没有兜底，要加一条「接口方法数变化就报警」的自检。
2. **语言服务放在合包的根行**（始终开启的基础设施行），不归某个业务模块；配置里的语言服务器路径由包自己解析依赖位置。三个 lsp 包钉 `0.3.0-rc.1`。
3. **给每个项目配 tsconfig**（含 `tests`），还没改成 TypeScript 的包先放 `jsconfig.json`，`allowJs`。理由：V4 检查发现「找引用」只覆盖 tsconfig/jsconfig 包含的文件且静默漏。
4. **浏览器入口必须可重入**：顶层只留注册调用，初始化和副作用放进工厂函数并清理。

### K7（agent:verify）必须带的一条

K11 的检查发现：`node --test` 对「全部 skip」和「0 测试」都返回 0，各包 verify 只看退出码就拦不住。所以 K7 做 `pnpm agent:verify` 时必须解析每个包的测试汇总（tests > 0、skipped == 0、fail == 0），并与 `tools/baseline/verify-baseline.json` 比，数字只许长不许退。这条要写进 K7 的任务书。

### 待定（检查回来后由主会话定）

1. 凭证互补用 `!!js` 表达式那套，还是改成常开门面。后者没测过，要选它就得补一个验证包。
2. 语言服务要装进用户正在用的 DSH 才对 agent 有用。这要动用户的 profile，必须先问用户。

## G1 验收（M1 收尾，2026-12-23 17:50；K8 返修后定稿）

全部在集成分支 `refactor/harness` 上实跑：

- `pnpm agent:verify`：7/7，10 个包 **1022** 个测试（八旧包 902 + kernel 104 + dsh-harness 16），与 `tools/baseline/verify-baseline.json` 一致（已重录到 1022）。
- 八旧包 verify：15/69/14/83/360/34/110/217 = 902/0/0（K10–K13 冻结的基线继续通过）。
- 契约守卫：`contract-guard:verify` 41 条 OK + 8 条 M4-RELOCATE。
- 门禁：`boundaries` 0 errors（11 存量 warning）、`dsh-compat` 600 文件 0 未守卫、`deps` 1496 模块 0 违规、`selftest` 5/5、`mobile-runtime` ok、`dsh-api:verify`（typecheck + 清单 122 处使用 / 51 名字）、`kernel:verify` 104/0/0、`dsh-harness:verify` 16/0/0、`tools:test` 22/0/0。
- K13 页面基线：`cd packages/dsh-harness && pnpm exec playwright test` 13 passed（约 1.7 分钟，最终 HEAD 重跑）。
- 全仓 `pnpm -s nx run-many -t verify`：除 `devtools` 的「仓库根目录名以 dsh-plugins 结尾」在 worktree（目录名 lead）必红外其余全过（在目录名为 `dsh-plugins` 的检出上那条会过）；mobile-plugin 自己的测试在修掉 lockfile importer 与 cordis 约束测试后全过。
- 清掉的集成坑：空壳 dsh-harness 缺 engines 让 dsh-compat 红；接口清单扫到 harness 构建产物；npmmirror 缺 `@ast-grep/cli` 三个平台包 manifest 让 `pnpm install` 供应链策略失败（`.npmrc` 只把 `@ast-grep` 指回 npmjs）；`tools/generators` 缺 lockfile importer（mobile 的 lockfile-sync 测试要求）；`skills/harness` 不在 Nx 项目内扫不到（agent:context 补 repo-level skill）；mobile 的 cordis 约束测试豁免纯类型包 `libs/dsh-api`（4.2.0）。

## 事故与教训

- **2026-12-23 16:35 供应链策略核对失败**：`pnpm install --frozen-lockfile` 在 lock 的 policy 缓存过期后报 `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`——npmmirror 缺 `@ast-grep/cli-{darwin-x64,win32-ia32-msvc,win32-x64-msvc}@0.51.4` 的 manifest（K1 加 `@ast-grep/cli` 时锁文件带进来的 optional 平台包）。加根 `.npmrc` 只把 `@ast-grep` scope 指回 npmjs，装 0 失败、锁文件不变。
- **2026-12-23 16:35 接线补齐**：基线录制 `PACKAGES` 加 `kernel`（94）与 `dsh-harness`（15），合计 1011，`agent:verify` 才覆盖到这两个新项目；`tools/check-dsh-compat.mjs` 扫描根加 `modules`、`libs`（600 文件 0 未守卫）。`dsh-api` 没有测试（verify=typecheck+inventory）故不进基线，仍由 nx verify 覆盖。

- **2026-12-23 15:00 合并 K13 后 verify 红**：K13 建的空壳 `packages/dsh-harness/package.json` 没有 `engines`，而 `workspace-tools:dsh-compat` 扫所有 packages（含新包），于是 dsh-compat 失败、八包 verify 全挂。已给空壳补 `engines.dsh: ^0.3.0-rc.1` 与 `engines.node` 并重录基线到 902（record exit 0，agent:verify 7/7）。K6 合入时会用真 package.json 覆盖，需保留同样两台 engines。
- 基线重录（15:00）：`tools/baseline/record.mjs` 的 `EXPECTED` 与 README 从 439 改为 902（15/69/14/83/360/34/110/217），`verify-baseline.json` 更新，`pnpm agent:verify` 报每个包与基线一致。

- **2026-12-23 11:50**：合入 K12a 时两次冲突——两个检查子代理都在工作树根写了 `check/run-check.sh`，两个开发子代理都在工作树根写了 `PROGRESS.md`、`BLOCKED.md`。处理：检查产物归到 `docs/plan/checks/<包>/`，工作记录改成 `docs/plan/worklog/<包>/`，主干上删掉工作树根的这三份文件；任务书已改。

- **2026-12-23 09:26**：验收 V1 时发现 `~/.dsh/profiles/web/cordis.patch.yml` 的哈希和 08:55 取的不一样，修改时间 09:11:31。查到的事实：五个验证包启动过的 DSH 进程，从它们写下的记号文件、隔离 profile 的内容和堆栈路径看，都跑在各自的隔离目录里；用户 profile 的 `package.json` 和锁文件没变；`~/.dsh` 下没有任何 spike 的文件。同一时刻（09:11:03）`dsh-mobile-plugin` 工作区里新开了一个用 `deepseek-v4.1-flash` 的会话，而 DSH 在会话里选模型时会把它存成默认模型（`dsh-api-session-controller` 的 `selectModel` 调 `agentDefaultModel.saveSelection`）。所以最可能的来源是那个会话，不是验证包。08:55 只留了哈希没留内容，改了哪几行无法逐行还原，这一点没有证实。
- 同时暴露的真问题：子代理的 shell 继承了 `DSH_HOME=/home/xirizhi/.dsh`，而最初的规矩文件没写这一条。V1 的 `run.sh` 靠继承来的导出属性才落在隔离目录，换个环境会静默跑到用户的 DSH 上。处理：规矩文件加了一条硬规定；V1、V2、V5 已按新规定改完；V3、V4 的脚本开头本来就是无条件导出。
- **2026-12-23 10:35**：用户 profile 的 `cordis.patch.yml` 又变了（9381 → 9355 字节）。逐行哈希对过：只有 `agent-default-model` 一行变了，`reasoningEffort: high` 被去掉，provider 和 model 没变。同一时刻本会话收到「model changed … continues with xirizhi/deepseek/deepseek-v4.1-flash」，是会话切模型写的，不是子代理。
- **2026-12-23 10:35：V5 的检查脚本交回时自报 40 条全过，我删掉隔离目录从零重跑是 38 过 2 败。原因是脚本依赖上一次运行留下的目录。教训：子代理说「可重跑」的脚本，验收时一律先删掉它的工作目录再跑。
- 以后每次派包前后，主会话对用户的四个 DSH 配置文件取哈希对比（`~/work/tmp/<日期>/dsh-config.sha256`），并保留一份按行的哈希，变了能知道是哪一行。

## 集成分支的验证（每合入一个包跑一次）

- 2026-12-24 12:20，合入 R2+R3 后：基线 9 包 1199；迁移演练 32 PASS、发布演练 46 PASS、K13 默认 17 passed；G3 只差用户点头。
- 2026-12-24 09:25，合入 ME4 R2 + R1 尾巴后：基线 9 包 1198（mod-memory 393）；check-isolated 60 PASS、tarball 69 PASS、K13 17 passed、probe 22 PASS；G2 验收中。
- 2026-12-24 07:50，合入 CR2 返修 + R1 后：基线 9 包 1190；`agent:verify` 7/7；tarball（181 文件/129 资产）装全新隔离 DSH 63 PASS、12 页；`release.yml` 只走 GitHub Release。
- 2026-12-24 06:45，合入 ME4 后：**仓库里没有旧插件包了**；基线 9 包 1179；`agent:verify` 7/7；K13 只装 dsh-harness 17 passed；check-isolated 50 PASS。M2 的 SH/CT/ME/DS/CR/AR 工作包全部落完，等 CR2 检查与 G2 收尾。
- 2026-12-24 06:00，合入 CR2 后：只剩 `dsh-horon` 一个旧包；基线 10 包 1539；K13 只装 dsh-harness 17 passed；check-isolated 50 PASS；`agent:verify` 7/7。
- 2026-12-24 03:55，合入 ME3 后：基线 11 包 1629；K13 12 页 15 passed；`check-isolated` 47 PASS；`agent:verify` 7/7。
- 2026-12-24 03:40，合入 CR1 后：11 包 1620；`agent:verify` 7/7；K13 13 passed（只装 dsh-harness + 旧凭证包，关 `harness-credentials`）。
- 2026-12-24 02:55，合入 ME2 后：剩一个旧包（credentials-vaultwarden）；基线 10 包 1496；K13 13 passed（只装 dsh-harness + credentials）。
- 2026-12-24 02:05，合入 OLD3 后：剩两个旧包（horon、credentials-vaultwarden）+ 9 个新项目；基线重录 10 包 1482；`agent:verify` 7/7；K13 13 passed。
- 2026-12-24 01:10，合入 CT2 后：K13 装配改为「模块页面 + 还没迁完的旧插件」——只装 `dsh-harness` + `dsh-horon` + `dsh-credentials-vaultwarden`，archify/context-domains/plugin-updater 三个已搬家旧包不再装（否则同前缀路由 fatal），`baseline.json`/`page-catalog.mjs` 里这四页（archify、两个 context、updater）的 `plugin` 改 `dsh-harness`、`source` 改 `modules/*/module.json`；用户层补丁只关 `harness-memory`。`K13_PORT=13214` 重跑 13 passed。
  基线纳入 `mod-context-domains` 134 → 13 包 1816；`agent:verify` 7/7。
- 2026-12-24 00:50，合入 ME1 后：基线纳入 `mod-memory` 360 → 13 包 1776；`agent:verify` 7/7。
- 2026-12-24 00:25，合入 DS1 小修后：`mod-distribution` 49，基线 12 包 1416；`agent:verify` 7/7。
- 2026-12-24 00:05，合入 AR1 复核轮后：`mod-archify` 238，基线 12 包 1414；`agent:verify` 7/7；`tools/selftest` 第 5 组改读 `modules/archify`。
- 2026-12-23 23:25，合入 DS1 + SH5 第二轮后：基线纳入 `mod-distribution` 47 → 12 包 1409；`agent:verify` 7/7；`ui:verify` 7 tasks（含 model:check/kit-types/spec validate/syntax-check）。
- 2026-12-23 23:05，合入 AR1 + CT1 后：基线纳入 `mod-context-domains` 94 与 `mod-archify` 233 → 11 包 1362；`agent:verify` 7/7；`deps` 1670 模块 0 违规；设计三件 0；`eslint` 0。`entry.test.mjs` 两处写死「非 shell 只剩一个模块」的断言按授权改成与模块数无关（CT1 版合入，AR1 的同类改动被它覆盖）。
- 2026-12-23 21:55，合入 SH5 后：三个旧包删掉；`agent:verify` 7/7、9 包 1035（五旧包 804 + kernel 104 + dsh-harness 30 + ui 13 + mod-shell 84）；Playwright 13 passed；contract-guard/deps/dsh-compat/mobile-runtime/tools:test/设计三件/eslint 全过。
- 2026-12-23 21:00，合入 SH4 后：`dsh-harness:verify` 30/0/0、`mod-shell:verify` 84/0/0、`ui:verify` 13/0/0、设计三件绿、基线重录 12 包 1133、`agent:verify` 7/7。
- 2026-12-23 20:35，合入 SH2 检查 + 修 activeModules 语义后：基线 12 包 1137；`agent:verify` 7/7。
- 2026-12-23 20:00，合入 SH1b + SH2 + SH3 后：`mod-shell:verify` 101/0/0；设计三件全绿（扩容后仍 0 违规）；`dsh-harness:verify` 16/0/0；`deps` 1553 模块 0 违规；`eslint modules libs` 0；基线重录 12 包 1136；`agent:verify` 7/7。
- 2026-12-23 19:30，合入 SH3a 后：`mod-shell:verify` 32/0/0；基线 12 包 1067；`agent:verify` 7/7。
- 2026-12-23 17:05，合入 K5 返修后：`kernel:verify` 104/0/0，基线重录 1021，`agent:verify` 7/7、10 包 1021 与基线一致；最终 HEAD 上页面测试 13 passed。
- 2026-12-23 16:52，合入 K8 后：`agent:verify` 7/7、10 包 1014 与基线一致；`dsh-harness:manifest:check` 0；`tools:test` 22/0/0。
- 2026-12-23 16:22，合入 K5 后：`kernel:verify` 94/0/0；`pnpm agent:verify` 7/7、八包 902 与基线一致；集成分支页面测试 13 passed。
- 2026-12-23 16:00，合入 K6 后：`dsh-harness:verify` 15/0/0；`pnpm agent:verify` 7/7、八包 902 与基线一致。
- 2026-12-23 15:30，合入 K9 返修与 K4 后：`agent:verify` 7/7 退出码 0，kernel:verify 51/0/0，dsh-compat 566 文件 0，deps 1441 模块 0，selftest 5/5。
- 2026-12-23 14:35，合入 K13 后：`packages/dsh-harness/tests/pages` 的 Playwright 12 条通过（约 1.7 分钟）。
- 2026-12-23 13:45，合入 K3 后：`dsh-api:verify`（typecheck + inventory:check）退出码 0，八包 verify 退出码 0（902/0/0）。
- 2026-12-23 13:38，合入 K7 后：`pnpm agent:verify` 退出码 0（7/7 门禁，8 包 902 测试）。
- 2026-12-23 13:22，合入 K9 后：八包 verify 退出码 0（902/0/0），`dsh-compat` 566 文件 0 未守卫调用，`deps` 0 违规，selftest 5/5。
- 2026-12-23 12:52，合入 K2 后：八包 verify 退出码 0（902/0/0），`workspace-tools:boundaries` 退出码 0，selftest 5/5，`mobile-runtime` 退出码 0。
- 2026-12-23 12:30，合入 K1 后：八包 verify 退出码 0，selftest 5/5；测试数 15 / 69 / 14 / 34 / 83 / 360 / 110 / 217，合计 902。
- 2026-12-23 12:19，合入 K11 后：八包 verify 退出码 0，测试数 4 / 49 / 6 / 34 / 83 / 110 / 360（horon）/ 216，合计 901。
- 2026-12-23 12:07，合入 K10 后：`contract-guard:verify` 退出码 0（41 条 OK + 8 条 M4-RELOCATE），八包 verify 退出码 0。
- 2026-12-23 11:52，合入 K12a 后：`nx run-many -t verify -p <八个包> --skip-nx-cache` 退出码 0，测试数 83 / 34 / 14 / 15 / 69 / 110 / 0 / 216，合计 540。
- 2026-12-23 11:47，合入 K12b 后：`nx run-many -t verify -p <八个包> --skip-nx-cache` 退出码 0，测试数 4 / 49 / 6 / 34 / 83 / 110 / 0（horon 尚未合入）/ 216（archify vitest），合计 502。
- 2026-12-23 02:40 的原始基线 438 见下。M1 每合一个包，数字往上长，只许长不许退。

## SH5（外壳收尾）待办（检查累积）

- `tools/design/tokens.mjs` 的 `DESIGN_SYSTEM_DIR` 仍指 `packages/dsh-design-system`：`tokens audit` 审计不到 `libs/ui`（改坏 `libs/ui/design/designs/stone.json` 的对比度仍报 66/66 达标）。SH5 要把审计对象改成 `libs/ui`。
- 删三个旧包时同步：K10 `identifiers.json` 里 3 条 design-system 的 `source`、`storage.cockpit.active`/`sidebar.panel.cockpit` 的 source、K13 `baseline.json` 的 `plugin` 字段（从 `dsh-design-system`/`dsh-cockpit` 改成 `dsh-harness`）；这些是结构性指针，允许改，key/顺序/标签不动。
- 契约守卫 SH5 要改的 `source`：leftpanel 的 4 条 immutable（route/data/两个 storage 键）+ 2 条 mutable 仍指 `packages/dsh-leftpanel/**`；`modules/shell/test/shell.leftpanel.module.test.mjs` 还断言旧包存在。
- `dsh-design` skill 现在由宿主行代码从仓库根 `modules/shell/skills` 位置注册（`BUILT_CANDIDATE`），发布包 `files` 不含它、`module.schema.json` 无 `skills` 字段 → M3/R1 要把 skill 打进包并在清单里声明。
- 页面标签写死中文（旧包有 en）；`buildVarBlocks` 在 `libs/ui` 与旧包各一份，`spec.mjs` 1550 行仍在旧包 → SH5 搬或删。


- 2026-12-23 02:40，main `63ba330`：`pnpm -s nx run-many -t verify -p <八个插件>` 退出码 0。测试器自报 438 通过、0 失败、0 跳过（archify 216、vaultwarden 110、leftpanel 49、context-domains 39、updater 14、design-system 6、cockpit 4、horon 0）。18 个任务里 12 个命中 Nx 缓存，K1 开工时清缓存重跑作为正式基线。

## 决策记录

- **2026-12-24 01:25 用户拍板**：① **语言服务不装**进用户正用的 DSH（V4 的 `@deepseek-ai/dsh-lsp*` 不安装、不进本仓依赖）；② **包名就用 `dsh-harness`**（终定，M3/R1 的发版、市场条目、标签都按这个）。
- **2026-12-24 01:35 用户拍板**：**不做市场条目发布，插件更新直接按 GitHub Release 新版本**。影响：M3/R1–R3 改成「打标签 → GitHub Release 挂 `dsh-harness-<version>.tgz` 与 `dsh-harness.tgz` → 更新器按 GitHub Releases 检查/安装」；`release.yml` 里的 npm 发布与 market-submit 步骤、`market` 条目与相关文档在 R1 一并删；旧包里的 `scripts/market-submit.sh`、`docs/market/README.md` 随旧包删除。**用户没有明说要停 npm 发布，这里按「只走 GitHub Release」理解，若还要发 npm 再加回**。

- 2026-12-23：隔离验证环境用 `DSH_HOME=<临时目录>` 起第二个 DSH（实测可行），不新建容器。
- 2026-12-23：每个验证包在开发之后加一道独立检查（另一个子代理，任务书 `briefs/M0-CHECK.md`），专门补开发没测的条件：打成 tarball 再装、压缩后再打、页面开着切换、连续多次冷启动等。

## G3 待用户点头（做完 R2/R3 后只剩这一道）

按用户已定（2026-12-24 01:35「不做市场条目发布，插件更新直接按 GitHub Release 新版本」），G3 的动作收敛成三件，**每件都要用户点头**：

1. 把 `refactor/harness` 合进 `main` 并推送（`git checkout main && git merge --no-ff refactor/harness && git push origin main`）。
   - 注意：主工作区 `~/Projects/dsh-plugins` 在 main 上有用户 21 处未提交改动（2026-12-23 记录），合并前要用户决定怎么处理（先提交 / stash / 我在别的 worktree 里合再 push）。
   - 旧八包目录在合入后从 main 消失（已由 ME4/CR2 删除）。
2. 打第一个版本标签并推送：`git tag dsh-harness-v0.1.0 && git push origin dsh-harness-v0.1.0`；`release.yml` 会校验标签与 `packages/dsh-harness/package.json` 版本（0.1.0）一致，跑 verify/pack/probe/checksums，挂 GitHub Release 资产 `dsh-harness-0.1.0.tgz` 与 `dsh-harness.tgz`。
3. （原计划的「更新市场条目」按用户已定**取消**。）

用户点头后才会做的后续：M4 移动端整块搬回 `~/Projects/dsh-mobile-plugin`（宿主插件、apps/mobile、apps/panel、tailcat-host、四个共享包、tools/mobile、相关 workflow 与文档、APK、四个 `ANDROID_RELEASE_*` secret 说明）。

用户点头前保持不动：不 push、不打标签、不发版、不动 main、不往别的仓库开 PR、不动 `~/.dsh` 与 dsh-dev 容器。

## P0 修复轮（2026-12-24 16:10 起；复核报告 `/home/xirizhi/work/tmp/harness-audit.6HLq2sU1/G3-review.md` 之后）

复核结论：G2 五条判据 3 条达成、1 条带保留、1 条未达成（无外部 Horon 仓库时 4 页降级 + horon 工具/horon-cli 技能不可用）；另 CI（Node 24 目录参数、缺 DSH、locale 排序、Nx JSON 解析）、旧开关迁移、旧控制台未删、K5 未接线。`refactor/harness` `efbfd7e` 已推 origin（用户 2026-12-24 15:4x 批准推送，不合并 main、不打标签）。

用户已定（2026-12-24 16:10）：Node 只用最新正式版 **26.15.1**（去掉 Node 24 双跑/兼容目标）；只装一个 dsh-harness，Horon 源码/手册/许可随包（uv/Python 首次按需准备，不预置 venv）；删旧静态控制台保留 API；成品包实测工具/技能/六页真实行为（含审核、回退、解剖；fake uv 仅辅助，真实 Python 与依赖验证，联网受阻标未验，不许白名单放过 503/404）；旧开关/手工绑定迁移与冲突语义（cockpit+design-system 共用 harness-shell：同状态合并、冲突保留原记录并提示，不静默禁驾驶舱）；K5 六模块自检/诊断路由/工具/本地 span，匿名只给脱敏摘要；Horon 归属规则仅移植有效部分；仍不装语言服务、不做市场条目、GitHub Release 更新。

| 包 | 状态 | 分支 | 内容 |
|---|---|---|---|
| N1 | 开发中 | `wp/n1` | Node 26.15.1 统一（.nvmrc/engines/workflows/dsh-compat 目标）、CI 装锁定 DSH（`@deepseek-ai/dsh@0.3.0-rc.1`）、凭证自检 DSH 默认值改 PATH、排序改 key 次键、`tools/agent` Nx `--json` 解析 |
| H1 | 开发中 | `wp/h1` | `assemble-horon` 从锁定 commit 99ae275e 生成 `horon-src/` + `skills/`（gitignore）→ assets/build/probe/pack/release.yml；删 `/dsh-horon/` 静态控制台与 `web/`（`storage.horon.theme` source 迁新常量）；`check-runtime.mjs` 真实 Python+依赖验收（工具/技能/六页/审核/回退/解剖），K13 白名单 4→0 |
| M1 | 开发中 | `wp/m1` | context-domains 旧 provider→新行别名解析、冲突 warning、恢复/重启/回退；`check-migration` 固定 `--old-ref`（默认 63ba330）并种旧开关/绑定、补冲突/回退用例；迁移文档 |
| T1 | 开发中 | `wp/t1` | 主工作区未提交的 `horon-project/SKILL.md` 有效规则并入 `modules/memory/horon-project/SKILL.md`；`docs/horon/` 新知识库按现状核实后移植（旧 4 文件删）；不移植 function-map / plan HTML |
| K5 | 待派（round 1 合入后） | `wp/k5` | 六模块自检注册、`/api/harness/diagnostics` 匿名脱敏路由、`harness_diagnostics` 工具、宿主路由/工具 span 落 `$DSH_HOME/harness-spans/`；check-isolated 加诊断断言 |

### P0 修复轮 · 完成（2026-12-24 20:0x）

复核报告（`/home/xirizhi/work/tmp/harness-audit.6HLq2sU1/G3-review.md`）列的六项 P0 全部落完并合入 `refactor/harness`：

| 项 | 分支/提交 | 结论 |
|---|---|---|
| T1 知识库与 Horon 归属规则 | `wp/t1` `8949e9c` | 新 `docs/horon/`（4 领域 16 文件）、`horon-project` skill 并入归属判定（不建 upstream 领域） |
| N1 Node 26.15.1 / CI / 排序 / Nx | `wp/n1` `2cf336e` | Node 26.15.1 统一（.nvmrc/engines/workflows/dsh-compat）；CI 装锁定 DSH（缺依赖明确失败）；排序改 key 次键（C/zh 各 85）；`agent:verify` 普通与 CODEX 都 7/7 |
| M1 旧开关与手工绑定迁移 | `wp/m1` `d69b69a` | 8 条别名映射、冲突语义（只关设计系统→保留记录+提示、驾驶舱不关）、恢复/重启/回退；迁移演练固定 `--old-ref 63ba330` |
| H1 Horon 运行时随包 + 删旧控制台 | `wp/h1` `dfe7316` | `assemble-horon` 锁定 `99ae275e`；tarball 254 文件/186 资产；`check-runtime` 41 PASS（真 uv+Python 3.12）；K13 白名单清零；`/dsh-horon/` 404；`storage.horon.theme` source 迁新常量 |
| K5b 自检/诊断/span | `wp/k5b` `4a7b757` | 六模块自检、匿名脱敏 `/api/harness/diagnostics`、`harness_diagnostics` 工具、span 落 `$DSH_HOME/harness-spans`；kernel 109 / memory 410 / 合计 **1295** |
| 收尾修补 | `02c4879`/`408e7d7`/… | `--old-ref` 校验八个目录、`check-runtime` 隔离根可 env 覆盖、移动端测试钉住隔离 `DSH_HOME` + 两个 workflow 加 `Isolate DSH_HOME`、匿名诊断失败不回异常原文 |

独立检查：M1 **结论站得住**（46 PASS 复现）、N1 **带 4 条限定通过**、H1 **带 2 条限定通过**（真 Actions 未验、mobile 计时 flake 既有）、K5b **通过**（附 5 条非阻塞说明：匿名摘要无版本字段、`cockpit-pages` 是主机侧代理指标、两个探针会 `mkdir` 数据目录、匿名 500 catch 已修、工具无外部触发面）。报告在 `docs/plan/checks/{n1,h1,m1,k5b}/CHECK.md`。

### G2 重新评估（2026-12-24 20:0x，`9084971` 复验）

**五条判据全部达成**（带 3 条环境限定）：快照 0 变化；12 页基线一致且白名单 0 条；9 包 **1295**（`agent:verify` 7/7，每包与基线相等）；旧八包目录不存在；成品包装进全新隔离 DSH 后 Horon 工具/技能/六页/审核/回退/解剖**真实可用**（`check-runtime` 41 PASS、`check-tarball-install` 90 PASS、K13 17 passed）。A–E 复验证据见 `docs/plan/checks/g2b/CHECK.md`。

限定：① 真 GitHub Actions 未跑（建议 G3 前 `workflow_dispatch` dry-run）；② `dsh-mobile-plugin` 计时 flake 与基线一致、与重构无关（发布门禁先单跑失败文件）；③ 真实 Release 下载路径待首发后验证。

**G3 条件**：代码与打包面已满足；剩余为「用户点头」两件——合 `main` 并推送、打 `dsh-harness-v0.1.0` 标签并推。没有自动推送/合并/打标签。

之后：逐包独立检查 → 合并 → A–E 复验（干净克隆 × LANG 两值、打包、隔离装 tarball 真实行为、迁移、发布演练）→ G2 重新评估 → 报告；**不推送、不开 PR、不合 main、不打标签、不发版、不启动 M4**。

## E 轮（2026-12-24 20:40 起；独立复核 `/home/xirizhi/work/tmp/harness-recheck.IDGWiIFX/` 之后，用户授权继续本地开发到 G3 前）

复核结论：无阻断，PATH 下 `agent:verify` 1295 全过、`release:probe` 30/30、`check-runtime` 39/39（跳过打包与 K13）、审核与回退可用。用户点名四处缺口，继续单一 dsh-harness、Horon 源码手册随包、Node 26.15.1、不装语言服务、不发市场、只 GitHub Release 自更新；**G3 仍不批准，不合 main、不 push、不打标签、不发版、不启动 M4；不碰主工作区、现用 DSH、真实用户数据与 `~/.dsh` 旧测试记录**。

| 包 | 状态 | 分支 | 内容 |
|---|---|---|---|
| E1 | 开发中 | `wp/e1` | Horon 嵌入策略：默认 `off`（清空 `OPENROUTER_API_KEY` → 上游发请求前抛错，零外发不阻塞）；显式 `remote` 才发；hook 失败记 degraded/lastError 不算成功；受控本地端点（MITM 代理）验证向量真落库；`check-runtime` 在 off 模式出现 `Post-commit hook failed` 判红 |
| E2 | 开发中 | `wp/e2` | 凭证测试 DSH 依赖控制（PATH/软链/直接 `lib/bin.js` 三种来源 + 缺依赖明确失败，不加载真实模块致 `ctx.isolate` 缺失）；R3 升级演练补升级后 Horon 工具/技能/审核/回退；distribution 单包收敛；credentials 原型/any 收敛 |
| E3 | 开发中 | `wp/e3` | 活跃判定按真实 DSH 契约统一（`libs/kernel` 单一实现，harness kernel 复用）；驾驶舱页面收敛注册表（旧槽同 key 不抢占、禁用后不残留、内置页走注册表）；模块共享件事实清单与低风险收口（credentials/distribution 只读） |

之后：逐包独立检查 → 合并 → 隔离复验（`check-runtime`、K13、`check-isolated`、迁移、演练、门禁）→ 基线不变确认 → 更新 LEDGER 与检查报告 → G3 前停下汇报。

### E 轮结果（2026-12-24 23:0x，已合入 `refactor/harness`）

- 合并提交：E2 `f154796`、E1 `ba2dd36`、E3 `a06c137`；基线重录 **9 包 1316**（kernel 114 / dsh-harness 43 / ui 13 / mod-shell 94 / mod-context-domains 164 / mod-archify 248 / mod-distribution 59 / mod-memory 418 / mod-credentials 163）。
- 主会话在合并态复跑：`agent:verify` 7/7、1316；`check-runtime` **59 PASS**（真实 uv+Python 3.12；off 零外发 0 请求、remote 受控端点向量落库、hook 失败呈现）；K13 **17 passed**（白名单 0）；`check-isolated` **81 PASS**；`check-tarball-install` **90 PASS**；迁移 **46 PASS**；发布演练 **57 PASS**（B25–B35 升级后 Horon 复验）；`release:probe` 30 PASS；设计基线 0 变化、对比度 66/66；契约 41/0。
- E1 关键依据（锁定上游 `99ae275e` 事实）：`_post_json` 无 key 也发请求、`_endpoint` 读 `HORON_EMBEDDING_BASE_URL`、`load_dotenv(override=False)` 不覆盖已有 env、hook 异常被吞；off 用「钉 `127.0.0.1:1` + 清 key（空串）」实现零外发，不改用户 `.env`。
- E2：凭证四种 DSH 来源统一解析 + `DSH_MODULE_ROOT` 权威根，缺依赖明确失败（163 条）；distribution 单包收敛（59 条）；credentials any 440→432；drill 新增 B25–B35。
- E3：活跃判定单一实现（`loader-state.ts`）；驾驶舱注册表唯一真源（同 key 槽页忽略、禁用不残留、扩展页保留），隔离实测 14/14；`entry.test.mjs` 一条语义断言按授权改写（旧「槽优先」→「注册表优先」）。
- 修正项：drill B25 就绪断言移到首次工具调用之后（`status` 不触发准备，运行时由首次使用拉起），lead 复跑 57/0。
- 未验/遗留：真 GitHub Actions、真实 Release 下载；off 仍有一次指向 `127.0.0.1:1` 的本机连接尝试；起名/Jev 外发未纳入 E1；模块共享件（archify/context-domains/memory/entry 的 env 读取、`FIBER_ACTIVE=2`、readActiveModules 重复）列为遗留；`dsh-mobile-plugin` 计时 flake 与基线一致。
- G3 仍**未批准**：不合 main、不 push、不打标签、不发版、不启动 M4；`~/.dsh` 旧测试记录未清理（按用户要求）。

## F 轮（2026-12-25 02:15 起，用户批准按 pstack 方法做 F0–F3；G3 仍未批准）

pstack 方法落点（playbook + 七原则）：F0 审计＝refactoring 第 1–3 步＋architect；F1a/F1b＝model-the-domain＋subtract＋migrate-callers＋prove-it-works；F2＝type-system-discipline＋refactoring；F3＝build-the-lever＋prove-it-works。未安装插件、未改全局配置、未照搬 Cursor 调度。

### F0 审计（只读，`docs/plan/worklog/f0/F0-AUDIT.md`，实测）

- 单模块 `verify --skip-nx-cache`：mod-shell 1.8s / mod-context 1.9s / mod-archify 1.7s / mod-memory 2.8s / mod-distribution 1.0s / mod-credentials 24.6s / dsh-harness 16.5s / kernel 19.8s / dsh-api 15.4s；缓存命中 0.31s；`agent:verify` 冷 50.7s / 暖 7.6s；全仓 verify 85.6s（18 项目 / 29 任务，唯一红为既有 mobile 计时 flake）。
- 加页（`nx g tools:add-page context-domains settings`）：生成器只改 module.json/组件/页面测试/generated/modules.ts，漏改后红 6 处（模内 4 条 pin、memory 页面顺序 1 条、K13 多标签、check-isolated catalog 选择器）；加模块 `add-module probe` 9 文件 + 3 生成物 + inventory，memory pin 红。
- `agent:impact` 0.7s：能召回 `readActiveModules` 两份定义，找不到 mixin 方法/页面 key；worktree 无 GitNexus 退回 import 图。
- inventory `--check` 0.59s：插一行注释即红（2 文件各 1 行 diff）；新增 service → 72/38 语义变化；`page-catalog` 6/12 行号已过期；contract-guard 插空行 2 条 MISSING。
- 按收益排序清单与不建议项见报告第 8–9 节。

### 已合并

| 包 | 提交 | 结果 |
|---|---|---|
| F1a | `0a61904`（合并 `ff66446`） | off 改为非网络 scheme `off://embedding.invalid`（urllib 在 unknown url type 处立刻抛错、不建 socket 不经代理）＋ `no_proxy`/`NO_PROXY` 合并回环（off 一律、remote 回环端点）；上游源码原样；复现旧缺陷：代理收到 1 条带完整文本 → 修复后 0 条；`mod-memory` 418→**422**；`check-runtime` **65 PASS**（代理计数证据 offModeProxyRequests 0 / legacyLoopbackControl 1 / offSchemeControl 0 / remote 0）；起名/Jev 外发边界审计列出需新产品决策 5 项（namer/Jev 是否默认 off、开关形态、带 Jev 传感器默认、维护页发送前确认、remote 本地回环 no_proxy），未擅自实现 |
| F1b | `9d00da6`/`677c3df`（合并 `aa060f1`） | 新增 `libs/kernel/src/registry-payload.ts`（`readActiveModules`/`readModules`/`readRowActive`/`readRootActive`/`activePagesOf`/`fetchRegistryPayload`；活跃判定复用 `loader-state.ts`），entry 与 shell 删旧实现（唯一实现 2→1），并发共用一次 fetch（2→1）；reader-load 982→888（-94）＋共享 188 行；kernel 114→**121**、harness 43→**44**、shell 94→**95**；K13 17、check-isolated 81 |
| F2 | `3d9544b`/`a8b03cb`/`58a6463`（合并 `548d6f1`） | 去 `Object.assign(VaultSession.prototype, …)`：显式类 `VaultSession`（状态唯一 owner）+ 操作函数显式 `session` 参数（auth/snapshot/sync/write/legacy/lifecycle）；删 `session-state.ts`（175 行）；`session*.ts` any 177→**0**、`modules/credentials/src` 432→**243**；新增 8 条契约测试（`session-contract` 7 + `session-shape` 1），`mod-credentials` 163→**171**；depcruise 环 13→0；契约 41/0 |

### 合并态主会话复跑（`19d4997`，基线 1337）

`agent:verify` 7/7、1337；`check-runtime` **65 PASS**（K13 含在内）；K13 **17 passed**；`check-isolated` **81 PASS**；`check-tarball-install` **90 PASS**；迁移 **46 PASS**；发布演练 **57 PASS**；`release:probe` **30 PASS**；设计基线 0 变化/66-66；契约 41/0。

待做：F3（inventory 行号/语义分离、静态 pages-check、agent:verify 补设计门、生成器/文档口径、kernel 输入瘦身）、独立复核（f-check）、更新检查报告、G3 前汇报。

### F3 与独立复核（2026-12-25 03:4x）

- F3 合并 `11efe34`（提交 `43dae58`…`0990fee`）：inventory `--check` 区分行号漂移（exit 0 + 提示；`--strict-lines` 可锁）与语义漂移（exit 1 点名新增/改名/换文件）；静态 `pages-check.mjs`（0.05s）与 `tools:pages` target；`agent:verify` 7→**12 道**（+pages、+tracer、+design 三件）；`kernel:verify` 输入瘦身（冷 17.4s，全仓 tracer 移 `workspace-tools:tracer` 0.6s）；生成器收尾现算基线 + 列出待改文件；K13/check-isolated 预检 `horon-src`。基线重录 **1344**（dsh-harness 44→51）。
- 独立复核 `docs/plan/checks/f/CHECK.md`：**带限定通过**。自起代理复现旧缺陷（旧 `127.0.0.1:1` + 代理 → 1 条带全文）；off 矩阵 12 组（六代理变量/无 no_proxy/不含回环/NO_PROXY 混写/含 `/`/`*`）代理全 0、无 `127.0.0.1:1`/`ECONNREFUSED`、写成功（155–437ms）；remote 回环直连 + 落库；off 失败 suppressed、remote 失败 degraded+lastError；F1b 唯一实现与并发单次 fetch 已验；F2 无原型拼装/无 `this:any`、171 绿、外部标识集合与 99e287f 一致、隔离 DSH 503 降级 6 PASS；契约 41/0；agent:verify 7/7（复核时 HEAD 3955928）。限定：① check-runtime 端口白名单不含 13350（任务书坐标问题，已用 13330/13331 复跑 65 PASS）；② 全仓 verify 仅 mobile 计时 flake 红；③ `dsh-harness`/`mod-shell` 的 Nx test inputs 未含 `libs/kernel/src/**`（既有，新 clone 无污染）；④ 真实 Vaultwarden/公网 remote/namer·Jev 外发/浏览器网络计数未验。
- 最终 HEAD `f6c0866` 主会话复跑：`agent:verify` 12/12、1344；K13 17；check-isolated 82；tarball-install 90；check-runtime 65；drill 57；probe 30；迁移 46（与 drill 并行时 45/1，单跑 46/0，记为资源干扰）；设计 0 变化/66-66；契约 41/0。
- 观察/遗留：`install.sh` 的 mobile 测试 `isolatedEnv()` 未钉 DSH_HOME，单跑 `update-install.test.cjs` 会写 `~/.dsh/logs/mobile-plugin-update-*.log`（既有，不属本轮地界；已记为待修）；`page-catalog` 6 条 source 行号过期；`dsh-harness`/`mod-shell` Nx inputs 缺 kernel 源（可作后续小修）；namer/Jev 产品决策 5 项待用户定。

## G 轮（2026-12-25 10:00 起，发布前收尾 → G3 准备；G3 对外操作待分项确认）

| 项 | 提交 | 结果 |
|---|---|---|
| G1 三服务外发策略 | `2f65c7d`/`ca73e67`（合并 `3da32be`） | `outbound.ts`：embedding/namer/jev 默认 off、分别 remote 显式启用（本地回环 baseUrl 可空 key）；off 钉 `off://<svc>.invalid` + 清 key + 回环 no_proxy；维护页 off 不 spawn 给提示；网关 `dsh_gateway.py`（模块资产，不改上游）Jev off 不按正则单独激活、显式提示；`/status.outbound` + 自检 + 配置页；`mod-memory` 422→**445**；隔离 `check-runtime` **80 PASS**；`probe` 30→**32**；assets 9→10 |
| G2 移动端计时 flake 根治 | `cac9dcf`/`3929b4b`（合并 `a0f0700`） | 根因：`flush()` 等轮数 vs 真实 `fs/promises`；`git-repos` 增 `__setGitProbeForTests` seam；三 flake 测试注入常量探测+条件等待；`update-install` env 补 `DSH_HOME`；加压复现→修复 30/30 等；`dsh-mobile-plugin:verify` 两次全绿 `3893/3888/0/5`；干净副本全仓 `verify` **exit 0**（31 tasks） |
| 收尾文档/Nx | `099f1b0` | 根 README 重写记忆模块发布状态（horon-src/手册随包、旧控制台 404、off 非网络 scheme、三服务默认关）；`docs/dsh-0.3-compat.md`、`docs/migration-from-eight-plugins.md` 同步；dsh-harness 与 shell/archify/context-domains/memory/credentials 的 Nx inputs 加 `libs/kernel`（+dsh-harness 加 `libs/ui`），实测改 kernel 后 `mod-shell:test` 缓存 3/3→1/3 重跑 |
| 基线 | `a6baa90` | 9 包 **1367**（memory 445） |

### 干净隔离副本复跑（`/home/xirizhi/work/tmp/2026-12-25/g3-final/dsh-plugins` @ `a6baa90`，`CI=true`，`DSH_HOME` 钉隔离）

全仓 `pnpm run verify` **exit 0**（18 projects / 31 tasks）；`agent:verify` **12/12、1367**；`release:pack` 255 文件 / 187 资产；`release:probe` **32 PASS**；`check-runtime` **80 PASS**；K13 **17 passed**；`check-isolated` **82 PASS**；`check-tarball-install` **90 PASS**；迁移 **46 PASS**；发布演练 **57 PASS**。

### G3 本地准备（未执行任何对外操作）

- 远端（`git ls-remote`）：`origin/main=4302eec`、`origin/refactor/harness=efbfd7e`；本地 `main=63ba330`（比 origin/main 多 4 提交），且 `main` 是 `refactor/harness` 的祖先 → 合入为 **fast-forward**，无冲突。
- 版本 `dsh-harness@0.1.0`；无任何 `dsh-harness-v*` 标签；`check-tag dsh-harness-v0.1.0` 通过。
- 安全做法：不碰主工作区（21 项未提交改动）；从干净集成工作树把候选提交推到 `refs/heads/main`（或先建临时分支），本地 main 工作树保持原样。
- 待用户分项确认的对外操作见汇报（推 main、可选推分支、workflow_dispatch dry_run、打标签并推、M4 旧仓推送）。

### G3 结果（2026-12-25 11:20→12:10，已获用户 ①–④ 分项确认）

- 推 `main`：`4302eec..43f1e67`（fast-forward），远端 `refactor/harness` `efbfd7e..43f1e67`。主工作区保持 `63ba330` + 21 项未提交改动。
- CI：`43f1e67` 的 verify 红在 `agent:verify` 的 nx-verify 解析到 0 tests（Nx 缓存命中只打印 read-from-cache；随后发现 GitHub Actions 下 Nx 输出 `::group::✅ > nx run`）。修：`fd0c005`（nx-verify 强制 `--skip-nx-cache`）+ `a2a7f58`（解析器去 `::group::` 前缀 + 回归测试 32→33）。verify run **51717607666 success**。
- 演练：`workflow_dispatch release.yml tag=dsh-harness-v0.1.0 dry_run=true` run **51718993614 success**（verify/pack/probe/assets/checksums 全过，Release 步骤跳过）。
- 首版：标签 `dsh-harness-v0.1.0` @ `a2a7f58`，release run **51719938458 success**；Release 3 资产（`dsh-harness-0.1.0.tgz`、`dsh-harness.tgz` 各 3651843 B、`SHA256SUMS.txt`）；真实下载三资产、sha256 `1c349be7…c2b6` 与校验一致；下载后的 tgz 实装隔离 DSH **90 PASS**；真实 GitHub releases 用 updater 解析器核验 8/8（0.1.0 可更新/已最新/不降级）。报告 `docs/plan/checks/g3/CHECK.md`。
- 未验：真实 URL 直装（以下载 tgz 实装 + Release 元数据代替）、稳定别名安装、签名 secrets 传递（不读取）。

## M4 · 移动端搬回独立仓库（2026-12-25 起）

| 包 | 状态 | 分支 | 开发结论 | 主会话重跑 |
|---|---|---|---|---|
| MB1/MB2 旧仓搬回并独立验证 | 开发中 | 旧仓 `m4/mobile-back` | 移动端映射回 `~/Projects/dsh-mobile-plugin`；见旧仓 `docs/plan/worklog/mb1/` | 待 |
| MB3 本仓移除移动端 | 待验收 | `wp/mb3` `1cbb36c` | 删 1531 文件：`packages/dsh-mobile-plugin`、`apps/{mobile,panel}`、`tailcat-host`、`packages/{protocol,remote-engine,test-fixtures,devtools}`、`tools/mobile`、`tools/build-tailcat-helper.mjs`、4 个移动 workflow、`docs/mobile`、`docs/horon/mobile`；工作区去 `apps/*`、根 `package.json` 去 `build:tailcat-helper`/`eslint-plugin-react-hooks`、Nx/tools/dsh-harness 去 `mobile-runtime`、depcruise 去 mobile 循环豁免、eslint.boundaries 去旧插件包名清单/devtools allow、selftest 去 mobile 豁免、agent 门禁 **12→11**、contract-guard `m4Relocate` 8→0（**41 条不可变未动**）、dsh-api inventory 重录 71/37 不变、check-runtime 加端口 13374–13375；README/AGENTS/SKILL/docs/horon 移动端章节指向旧仓。`nodeLinker: hoisted` 保留（模块无 package.json 的结构依赖，删后 verify 红 TS2688/`@dsh-harness/kernel`；`autoInstallPeers: false`）。实跑：`pnpm run verify` exit 0（12 projects / 30 tasks；12 verify 项目 **1395 tests**；9 基线 **1367** 逐包不变）；`agent:verify` **11/11、1367**；`--all-projects` 11 包 1395；`release:pack` 255 文件/187 资产 + `probe` **32**；`check-runtime` **80**（K13 17）；`check-isolated` **82**；`check-tarball-install --skip-pack` **90**；`check-migration` `63ba330` **46**；`du -sh node_modules` 790M→**414M**；projects 21→14、verify-target 18→12。未验：GitHub Actions 真跑、`release:drill`、`verify:all`。报告 `docs/plan/worklog/mb3/RESULT.md`，BLOCKED 无。 | 待 |

## M4（移动端搬回；2026-12-25 12:10→19:50，本地分支，未推送）

- MB1/MB2 旧仓 `m4/mobile-back`（20 提交）：搬回 + 旧仓 verify exit 0（3893→…；panel 无漂移；Go 5 包；APK debug BUILD SUCCESSFUL；隔离 DSH 冒烟 200/401）；secrets 未配置（只核名称）；预存卡点 release notes 0.5.198 缺失、host-range alpha 漂移。
- MB3 本仓移除（`wp/mb3` 合入 `m4/integration` `6282afb`）：1531 文件 + 移动工具/流程；verify exit 0（12 projects/30 tasks）、agent:verify 11/11 1367、pack/probe 32、runtime 80/K13 17、isolated 82、tarball 90、migration 46；`node_modules` 790M→414M；契约 41 不可变 + 0 m4Relocate；hoisted 保留。
- MB4（旧仓 15 提交，`45f1bea4..0982cc8e`）：路由 215→**131**，手机调用 118 全命中，被删 84 全未注册（真实宿主 route-smoke AFTER）；删远程电脑/P2P/MQTT/公用中转/mDNS/镜像会话；verify exit 0（3133/3129/0/4；quality 131=131=131；tailcat 1.1.14）；Go 3 包；APK debug 成功；panel 无漂移；删 62 测试文件（RESULT §4.1）。
- MB5：旧仓无清单代码可删（K2 已删）；修 2 文档；APK 无 plugins.json/ProfileBootstrap；未验真机启动。
- 旧仓 main 三项未提交 sha256 前后不变；本仓主工作区未动。报告 `docs/plan/checks/m4/CHECK.md`。
