# 对外标识契约清单

> 本文件由 `tools/contract-guard/report.mjs` 从 `tools/contract-guard/identifiers.json` 生成，请勿手改。
>
> 重新生成：`node tools/contract-guard/report.mjs`；校验：`pnpm -s nx run contract-guard:verify`。

- 不可变标识：**34** 条
- 允许变更标识：**14** 条
- 合计：**48** 条

## 不可变标识

`tools/contract-guard/check.mjs` 会逐条校验：声明源码行必须包含该标识，且全仓源码扫描至少命中一处；缺失或声明位置不符即非 0 退出。

| # | 标识 | 种类 | 来源 | 为什么不能变 | 验证方式 |
| --- | --- | --- | --- | --- | --- |
| 1 | `/api/left-panel/state` | http-route | `packages/dsh-leftpanel/index.js:36` | 左栏状态 Host 路由；浏览器半部读写与已安装页面都打这个路径，改前缀会让现有客户端请求 404。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；运行时证据 docs/dsh-0.3-compat.md:29（GET 200）。 |
| 2 | `/context-domains/api` | http-route-prefix | `packages/dsh-context-domains/lib/http.js:15` | 上下文域 Host 路由前缀；浏览器端与设置页所有请求依赖它，改前缀会让现有客户端全部落空。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；运行时证据 docs/dsh-0.3-compat.md:26（health/catalog 200）。 |
| 3 | `/dsh-horon` | http-route-prefix | `packages/dsh-horon/index.js:34` | Horon Host 路由前缀；驾驶舱页面、skill 维护接口和已装客户端都依赖它。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；运行时证据 docs/dsh-0.3-compat.md:27（_dsh/status 200）。 |
| 4 | `/dsh-archify-projects` | http-route-prefix | `packages/dsh-archify-projects/src/shared/protocol.ts:19` | 架构建模 Host 路由前缀；页面、预设会话与外部调用都依赖它。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；运行时证据 docs/dsh-0.3-compat.md:28（health 200）。 |
| 5 | `/api/credentials-vaultwarden` | http-route-prefix | `packages/dsh-credentials-vaultwarden/lib/http.js:24` | 凭证库 Host 路由前缀；页面与凭证 provider 的所有接口都挂在这个前缀下。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；运行时证据 docs/dsh-0.3-compat.md:32（状态路由 GET/POST 200）。 |
| 6 | `/api/plugin-updater/state` | http-route | `packages/dsh-plugin-updater/lib/http.js:3` | 插件更新 Host 路由；驾驶舱页面、工具与测试都直接访问该路径。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；运行时证据 docs/dsh-0.3-compat.md:31（鉴权后 200）。 |
| 7 | `$DSH_HOME/left-panel.json` | data-path | `packages/dsh-leftpanel/index.js:128` | 左栏隐藏集与集合状态的唯一持久化文件；改名后已有用户升级会读不到原来的左栏配置。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；DSH_HOME 解析规则见 packages/dsh-leftpanel/index.js:225-231。 |
| 8 | `$DSH_HOME/context-domains/` | data-dir | `packages/dsh-context-domains/lib/paths.js:13` | 上下文域插件数据目录（state.json、disabled skills）；改名会丢已有配置与技能开关。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；state 文件解析见 packages/dsh-context-domains/lib/paths.js:16-18。 |
| 9 | `$DSH_HOME/dsh-archify-projects/` | data-dir | `packages/dsh-archify-projects/src/host/config.ts:61` | 架构建模台账 projects.json 与 workspace 工作区所在目录；改名会让已有项目和图产物失联。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；台账/工作区拼接见 packages/dsh-archify-projects/src/host/config.ts:131-137。 |
| 10 | `~/.horon/` | data-dir | `packages/dsh-horon/paths.js:18` | Horon 默认数据目录（horon.db、.env、runtime、tag_plugins）；改名会让用户已有记忆库找不到。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；默认目录见 packages/dsh-horon/paths.js:18-19。 |
| 11 | `$DSH_HOME/state/credentials-vaultwarden/` | data-dir | `packages/dsh-credentials-vaultwarden/lib/config.js:104` | 凭证库状态目录（state.json、locks）；改名会让只读/旧数据导入状态失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；测试 packages/dsh-credentials-vaultwarden/test/config.test.mjs:183-184 断言该路径。 |
| 12 | `dsh-cockpit:active` | localstorage-key | `packages/dsh-cockpit/client.js:28` | 驾驶舱当前标签页的浏览器持久化键；改名会让用户已选页面重置。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；读写见 packages/dsh-cockpit/client.js:123 与 131。 |
| 13 | `dsh-leftpanel:hidden` | localstorage-key | `packages/dsh-leftpanel/client/client.js:55` | 左栏隐藏项的首屏镜像 localStorage 键；改名会让首屏隐藏集回退/闪烁。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；读写见 packages/dsh-leftpanel/client/client.js:441 与 468。 |
| 14 | `dsh-leftpanel:collection` | localstorage-key | `packages/dsh-leftpanel/client/client.js:69` | 左栏集合模式的首屏镜像 localStorage 键；改名会让用户收纳设置丢失。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；读写见 packages/dsh-leftpanel/client/client.js:450 与 459。 |
| 15 | `dsh-design-system:design` | localstorage-key | `packages/dsh-design-system/src/client.js:20` | 设计系统当前主题的浏览器持久化键；改名会让用户已选主题重置。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；读写见 packages/dsh-design-system/src/client.js:113 与 156（client/client.js 为构建产物）。 |
| 16 | `design-system` | cockpit-page-key | `packages/dsh-design-system/src/client.js:305` | 驾驶舱页面 key；dsh-cockpit:active 记录它，改名会让已选标签与指向该页的链接失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；注册见 cockpit.page 同行。 |
| 17 | `context-domains` | cockpit-page-key | `packages/dsh-context-domains/client.js:1817` | 驾驶舱页面 key；dsh-cockpit:active 记录它，改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；注册见 packages/dsh-context-domains/client.js:1816。 |
| 18 | `context-domains-presets` | cockpit-page-key | `packages/dsh-context-domains/client.js:1829` | 驾驶舱技能预设页面 key；dsh-cockpit:active 记录它，改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；注册见 packages/dsh-context-domains/client.js:1828。 |
| 19 | `dsh-horon` | cockpit-page-key | `packages/dsh-horon/client.js:22` | 驾驶舱 Horon 主页 key（PANEL_ID）；dsh-cockpit:active 记录它，改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；注册见 packages/dsh-horon/client.js:3118。 |
| 20 | `horon-graph` | cockpit-page-key | `packages/dsh-horon/client.js:3132` | 驾驶舱 Horon 图谱页 key；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；注册见 packages/dsh-horon/client.js:3131。 |
| 21 | `horon-settings` | cockpit-page-key | `packages/dsh-horon/client.js:3146` | 驾驶舱 Horon 设置页 key；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；注册见 packages/dsh-horon/client.js:3145。 |
| 22 | `horon-maintenance` | cockpit-page-key | `packages/dsh-horon/client.js:3160` | 驾驶舱 Horon 维护页 key；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；注册见 packages/dsh-horon/client.js:3159。 |
| 23 | `plugin-updater` | cockpit-page-key | `packages/dsh-plugin-updater/client/client.js:735` | 驾驶舱插件更新页 key；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；注册见 packages/dsh-plugin-updater/client/client.js:734。 |
| 24 | `credentials-vaultwarden` | cockpit-page-key | `packages/dsh-credentials-vaultwarden/client/client.js:22` | 驾驶舱凭证库页 key（PANEL_ID）；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；注册见 packages/dsh-credentials-vaultwarden/client/client.js:1751。 |
| 25 | `archify-projects` | cockpit-page-key | `packages/dsh-archify-projects/src/client/entry.tsx:17` | 驾驶舱架构建模页 key（PANEL_ID）；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；注册见 packages/dsh-archify-projects/src/client/entry.tsx:54。 |
| 26 | `cockpit` | sidebar-panel-id | `packages/dsh-cockpit/client.js:26` | 侧栏面板 id；left-panel.json 的隐藏集与集合 selectedId 用它，改名会让用户的隐藏/收纳状态对不上。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；sidebar.panellist 与 main 注册见 packages/dsh-cockpit/client.js:246、255。 |
| 27 | `horon-cli` | skill-name | `packages/dsh-horon/index.js:970` | 对外 skill 名；用户手册、手写提示词和 agent 调用都按名加载，改名会断。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；skill provider 注册见 packages/dsh-horon/index.js:970-980。 |
| 28 | `horon-project` | skill-name | `packages/dsh-horon/index.js:984` | 对外 skill 名；项目知识库 skill 按名加载，改名会让已有项目知识查询断掉。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；skill provider 注册见 packages/dsh-horon/index.js:984-996。 |
| 29 | `dsh-design` | skill-name | `packages/dsh-design-system/skills/dsh-design/SKILL.md:2` | 对外 skill 名；设计系统 skill 按名加载，改名会让已有引用失效。 | contract-guard: check.mjs 校验 SKILL.md frontmatter 行并全仓扫描；provider 注册见 packages/dsh-design-system/index.js:46。 |
| 30 | `archify` | skill-name | `packages/dsh-archify-projects/skills/archify/SKILL.md:2` | 对外 skill 名；架构建模 preset 只供应这份 skill，改名会让预设里的 skill 加载不到。 | contract-guard: check.mjs 校验 SKILL.md frontmatter 行并全仓扫描；preset 的 bundledSkillDir 见 packages/dsh-archify-projects/cordis.patch.yml:67、108。 |
| 31 | `horon` | tool-name | `packages/dsh-horon/harness.js:306` | agent 工具名；模型调用与已有 prompt 按名寻址，改名会让工具调用断掉。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；tools.register 见 packages/dsh-horon/harness.js:305-306。 |
| 32 | `plugin_updater` | tool-name | `packages/dsh-plugin-updater/lib/tool.js:5` | agent 工具名；模型调用与已有 prompt 按名寻址，改名会让工具调用断掉。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；tools.register 见 packages/dsh-plugin-updater/lib/tool.js:20。 |
| 33 | `archify-projects` | agent-preset-id | `packages/dsh-archify-projects/src/host/config.ts:64` | agent preset id；已写入 profile 配置与会话的 agentPreset，改名会让旧会话/配置找不到 preset。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；preset 定义见 packages/dsh-archify-projects/cordis.patch.yml:21。 |
| 34 | `archify-projects-ask` | agent-preset-id | `packages/dsh-archify-projects/src/host/config.ts:65` | 只读问答 preset id；已写入 profile 配置与会话的 agentPreset，改名会让旧会话/配置找不到 preset。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；preset 定义见 packages/dsh-archify-projects/cordis.patch.yml:75。 |

## 允许变更标识

这些标识允许在合包/重构中改变，不参与失败判定；`check.mjs` 仍会列出它们的来源位置。

| # | 标识 | 种类 | 来源 | 为什么允许变 | 验证方式 |
| --- | --- | --- | --- | --- | --- |
| 1 | `@xirizhi/dsh-leftpanel` | npm-package-name | `packages/dsh-leftpanel/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；包内对外标识见不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 2 | `dsh-cockpit` | npm-package-name | `packages/dsh-cockpit/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；侧栏面板 id cockpit 在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 3 | `dsh-design-system` | npm-package-name | `packages/dsh-design-system/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；对外 skill 名 dsh-design 在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 4 | `dsh-context-domains` | npm-package-name | `packages/dsh-context-domains/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；路由前缀与数据目录在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 5 | `dsh-horon` | npm-package-name | `packages/dsh-horon/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；同名页面 key 与路由 /dsh-horon 在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 6 | `@xirizhi/dsh-plugin-updater` | npm-package-name | `packages/dsh-plugin-updater/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；路由与工具名在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 7 | `@xirizhi/dsh-credentials-vaultwarden` | npm-package-name | `packages/dsh-credentials-vaultwarden/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；路由前缀与状态目录在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 8 | `dsh-archify-projects` | npm-package-name | `packages/dsh-archify-projects/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；preset id 与路由前缀在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 9 | `data-dsh-leftpanel-hidden` | dom-attribute | `packages/dsh-leftpanel/client/client.js:57` | 插件内部 DOM/CSS 钩子，不是用户数据或对外 API，允许随实现调整。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 10 | `data-dsh-design-system` | dom-attribute | `packages/dsh-design-system/src/client.js:184` | 插件内部 DOM/CSS 钩子，不是用户数据或对外 API，允许随实现调整。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 11 | `left-panel` | settings-section-id | `packages/dsh-leftpanel/client/client.js:53` | 设置页内部 section id，不是持久化用户数据，允许随 UI 重构调整。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 12 | `dsh-design-theme` | settings-item-id | `packages/dsh-design-system/src/client.js:298` | 设置页内部 item id，不是持久化用户数据，允许随 UI 重构调整。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 13 | `dsh-horon` | skill-provider-name | `packages/dsh-horon/index.js:38` | skill provider 注册名是内部寻址，允许随合包调整；对外 skill 名在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |
| 14 | `dsh-design-system` | skill-provider-name | `packages/dsh-design-system/index.js:18` | skill provider 注册名是内部寻址，允许随合包调整；对外 skill 名在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。 |

## 维护规则

- 不可变标识只有在确认用户数据/页面书签/skill 名/工具名可以断开并写明迁移方式时才能移除。
- 源码搬移或行号变化后，更新 `identifiers.json` 的 `source.file` / `source.line`，再运行 `node tools/contract-guard/report.mjs` 重新生成本文件。
- 新增对外标识时先加到 `identifiers.json`，再重新生成报告；不要直接手改本文件。
