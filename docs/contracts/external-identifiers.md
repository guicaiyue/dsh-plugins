# 对外标识契约清单

> 本文件由 `tools/contract-guard/report.mjs` 从 `tools/contract-guard/identifiers.json` 生成，请勿手改。
>
> 重新生成：`node tools/contract-guard/report.mjs`；校验：`pnpm -s nx run contract-guard:verify`。

- 不可变标识：**72** 条
- 允许变更标识：**13** 条
- 随 M4 搬走（仅记录）：**0** 条
- 合计：**85** 条

## 不可变标识

`tools/contract-guard/check.mjs` 会逐条校验：声明源码行必须包含该标识，且全仓源码扫描至少命中一处；缺失或声明位置不符即非 0 退出。

| # | 标识 | 种类 | 来源 | 为什么不能变 | 验证方式 |
| --- | --- | --- | --- | --- | --- |
| 1 | `/api/left-panel/state` | http-route | `modules/shell/src/host/leftpanel-state.ts:34` | 左栏状态 Host 路由；浏览器半部读写与已安装页面都打这个路径，改前缀会让现有客户端请求 404。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；路由注册见 modules/shell/src/host/leftpanel.ts（SH5 起旧 dsh-leftpanel 已删，宿主半边在 modules/shell）。 |
| 2 | `/context-domains/api` | http-route-prefix | `modules/context-domains/src/host/http/types.ts:16` | 上下文域 Host 路由前缀；浏览器端与设置页所有请求依赖它，改前缀会让现有客户端全部落空。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；实现见 modules/context-domains/src/host/http/types.ts（PREFIX），运行时证据见 docs/dsh-0.3-compat.md「已做的运行验证」（health/catalog 200）。 |
| 3 | `/context-domains/api/agents` | http-route-prefix | `modules/context-domains/src/host/http/agents.ts:10` | 驾驶舱 Agent 页按此子树访问配置与会话。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 4 | `GET /agents/catalog` | http-route | `modules/context-domains/src/host/http/agents.ts:74` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 5 | `POST /agents/catalog` | http-route | `modules/context-domains/src/host/http/agents.ts:79` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 6 | `GET /agents/list` | http-route | `modules/context-domains/src/host/http/agents.ts:80` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 7 | `GET /agents/profiles` | http-route | `modules/context-domains/src/host/http/agents.ts:81` | 列出当前 Profile、可接收配置的其他 Web Profile 以及已复制的 Preset。 | contract-guard 校验声明位置与字面量，跨 Profile 运行验证见 docs/plan/agent-customization/evidence/。 |
| 8 | `POST /agents/copy-to-profile` | http-route | `modules/context-domains/src/host/http/agents.ts:86` | 将当前配置复制到目标 Profile，供目标环境独立使用。 | contract-guard 校验声明位置与字面量，跨 Profile 运行验证见 docs/plan/agent-customization/evidence/。 |
| 9 | `POST /agents/create-profile` | http-route | `modules/context-domains/src/host/http/agents.ts:82` | 初始化独立的 Web Profile 并为其指定会话目录。 | contract-guard 校验声明位置与字面量，跨 Profile 运行验证见 docs/plan/agent-customization/evidence/。 |
| 10 | `GET /agents/detail` | http-route | `modules/context-domains/src/host/http/agents.ts:89` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 11 | `POST /agents/preview` | http-route | `modules/context-domains/src/host/http/agents.ts:90` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 12 | `POST /agents/save` | http-route | `modules/context-domains/src/host/http/agents.ts:91` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 13 | `POST /agents/import` | http-route | `modules/context-domains/src/host/http/agents.ts:92` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 14 | `POST /agents/delete` | http-route | `modules/context-domains/src/host/http/agents.ts:93` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 15 | `POST /agents/launch` | http-route | `modules/context-domains/src/host/http/agents.ts:94` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 16 | `POST /agents/try-child` | http-route | `modules/context-domains/src/host/http/agents.ts:101` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 17 | `GET /agents/sessions` | http-route | `modules/context-domains/src/host/http/agents.ts:109` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 18 | `GET /agents/inspect` | http-route | `modules/context-domains/src/host/http/agents.ts:114` | 驾驶舱 Agent 页通过 /context-domains/api 与此处理方法和相对路径拼接调用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 19 | `GET /agents/workspaces` | http-route | `modules/context-domains/src/host/http/agents.ts:115` | 环境管理「工作区 Preset」分组靠它读取宿主工作区、当前默认值与可选 Preset；路径在 /agents/ 下沿用 owner 与同源校验。 | contract-guard 校验声明位置与字面量；运行验证与响应形状见 docs/plan/preset-tool-inventory.md 4.2。 |
| 20 | `POST /agents/workspace-preset` | http-route | `modules/context-domains/src/host/http/agents.ts:116` | 环境管理「工作区 Preset」分组按工作区保存默认 Preset（null 清除）；改路径会让页面设置与 state.workspacePresets 映射失联。 | contract-guard 校验声明位置与字面量；运行验证与错误码见 docs/plan/preset-tool-inventory.md 4.2。 |
| 21 | `GET /agents/prompts` | http-route | `modules/context-domains/src/host/http/agents.ts:121` | 「查看组成 → 提示词注入」按需读取某个 Preset 运行会话里已提交的系统提示词段落与请求前置消息。 | contract-guard 校验声明位置与字面量；行为见 modules/context-domains/test/prompt-injections.test.mjs。 |
| 22 | `GET /observe/sessions` | http-route | `modules/context-domains/src/host/http/observe.ts:21` | 会话观测会话清单路由；挂在 /context-domains/api 前缀下（完整路径 GET /context-domains/api/observe/sessions），仅宿主所有者。 | contract-guard 校验声明位置与字面量；单测见 modules/context-domains/test/session-observe.test.mjs。 |
| 23 | `GET /observe/session` | http-route | `modules/context-domains/src/host/http/observe.ts:24` | 会话观测单会话折叠路由；完整路径 GET /context-domains/api/observe/session?sessionId=，仅宿主所有者。 | contract-guard 校验声明位置与字面量；单测见 modules/context-domains/test/session-observe.test.mjs。 |
| 24 | `$DSH_HOME/context-domains/agents.json` | data-path | `modules/context-domains/src/host/paths.ts:28` | 按 Profile 保存各个 Preset 的当前配置与运行引用。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 25 | `agent_config` | tool-name | `modules/context-domains/src/host/agents/tool.ts:12` | 其他 Agent 按名调配置工具读取和预览 Preset。 | contract-guard 校验声明位置与字面量，整包操作见 docs/plan/agent-customization/evidence/installed.mjs。 |
| 26 | `preset_subagent` | tool-name | `modules/context-domains/src/shared/agents/types.ts:2` | 主会话按此工具名列出并调用全局或绑定到当前主 Preset 的子 Preset。 | contract-guard 校验声明位置与字面量，实测见 docs/plan/agent-customization/evidence/child-preset-spawn.mjs。 |
| 27 | `/dsh-horon` | http-route-prefix | `modules/memory/src/host/console.ts:17` | Horon Host 路由前缀；驾驶舱页面、skill 维护接口和已装客户端都依赖它。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；实现见 modules/memory/src/host/console.ts（ROUTE，ME4 起旧包 dsh-horon 已删），运行时证据 docs/dsh-0.3-compat.md:27（_dsh/status 200）。 |
| 28 | `/dsh-archify-projects` | http-route-prefix | `modules/archify/src/shared/protocol.ts:19` | 架构建模 Host 路由前缀；页面、预设会话与外部调用都依赖它。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；实现见 modules/archify/src/shared/protocol.ts（ROUTE_PREFIX），运行时证据见 docs/dsh-0.3-compat.md「已做的运行验证」。 |
| 29 | `/api/credentials-vaultwarden` | http-route-prefix | `modules/credentials/src/host/lib/http.ts:24` | 凭证库 Host 路由前缀；页面与凭证 provider 的所有接口都挂在这个前缀下。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；运行时证据 docs/dsh-0.3-compat.md:33（状态路由 GET/POST 200）。CR2 起旧 dsh-credentials-vaultwarden 已删，宿主在 modules/credentials。 |
| 30 | `/api/plugin-updater/state` | http-route | `modules/distribution/src/shared/constants.ts:16` | 插件更新 Host 路由；驾驶舱页面、工具与测试都直接访问该路径。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；实现见 modules/distribution/src/shared/constants.ts（STATE_PATH），运行时证据见 docs/dsh-0.3-compat.md「已做的运行验证」（鉴权后 200）。 |
| 31 | `/api/harness/design-library` | http-route-prefix | `modules/shell/src/host/design-library/constants.ts:16` | 设计资料库 Host 路由前缀（整棵子树 auth: 'required'）；页面与资料管理请求都挂在这个前缀下，改前缀会让已装客户端与文档里的调用落空。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；实现见 modules/shell/src/host/design-library/constants.ts（ROUTE_PREFIX）、注册见 design-library/http.ts 与 design-library.ts，测试 modules/shell/test/design-library.host.test.mjs；协议见 docs/plan/design-system/UPSTREAM-MAP.md。 |
| 32 | `design_library` | tool-name | `modules/shell/src/host/design-library/constants.ts:19` | agent 工具名（上游叫 ui_design_pro，本仓改名避免重名）；模型调用与 prompt 按名寻址，改名会让工具调用断掉。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；定义见 modules/shell/src/host/design-library/tool.ts（createDesignLibraryTool），动态注册见 design-library.ts 的 ctx.inject(['tools'])，测试 modules/shell/test/design-library.host.test.mjs。 |
| 33 | `$DSH_HOME/design-library/` | data-dir | `modules/shell/src/host/design-library/constants.ts:25` | 设计资料库用户数据目录（records/<id>.json 存修改后的完整设计或删除标记）；改名会让用户已建/已改/已删条目读不到。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；目录拼接见 modules/shell/src/host/design-library/library.ts（LIBRARY_DIR_NAME），读写与冲突测试见 modules/shell/test/design-library.library.test.mjs；只在使用管理功能后写入。 |
| 34 | `$DSH_HOME/design-library/records/<id>.json` | data-path | `modules/shell/src/host/design-library/constants.ts:28` | 资料库每条用户记录的文件模式（同一 id 一份原子记录，version 1 + revision）；改名或改目录会让已有修改/删除标记失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；文件名拼接见 modules/shell/src/host/design-library/library.ts 的 recordFile（RECORDS_DIR_NAME），格式与并发测试见 modules/shell/test/design-library.library.test.mjs。 |
| 35 | `$DSH_HOME/left-panel.json` | data-path | `modules/shell/src/host/leftpanel-state.ts:78` | 左栏隐藏集与集合状态的唯一持久化文件；改名后已有用户升级会读不到原来的左栏配置。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；文件名见 modules/shell/src/host/leftpanel-state.ts:78（SH5 起旧 dsh-leftpanel 已删）。 |
| 36 | `$DSH_HOME/context-domains/` | data-dir | `modules/context-domains/src/host/paths.ts:19` | 上下文域插件数据目录（state.json、disabled skills）；改名会丢已有配置与技能开关。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；dataDir / state.json 拼接见 modules/context-domains/src/host/paths.ts。 |
| 37 | `$DSH_HOME/dsh-archify-projects/` | data-dir | `modules/archify/src/host/config.ts:64` | 架构建模台账 projects.json 与 workspace 工作区所在目录；改名会让已有项目和图产物失联。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；台账 / 工作区拼接见 modules/archify/src/host/config.ts。 |
| 38 | `~/.horon/` | data-dir | `modules/memory/src/host/paths.ts:50` | Horon 默认数据目录（horon.db、.env、runtime、tag_plugins）；改名会让用户已有记忆库找不到。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；默认目录见 modules/memory/src/host/paths.ts:50（ME4 起旧包 dsh-horon 已删）。 |
| 39 | `$DSH_HOME/state/credentials-vaultwarden/` | data-dir | `modules/credentials/src/host/lib/config.ts:112` | 凭证库状态目录（state.json、locks）；改名会让只读/旧数据导入状态失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；测试 modules/credentials/test/config.test.mjs:182-184 断言该路径。 |
| 40 | `$DSH_HOME/.credentials.yaml` | data-path | `modules/credentials/src/host/lib/config.ts:117` | 旧凭据只读路径；凭证库启动时从这里只读迁移旧 refs，改名会让已有用户的旧凭据迁移不到。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；路径解析见 modules/credentials/src/host/lib/config.ts:107-110。 |
| 41 | `docs/horon` | data-dir | `modules/memory/src/host/project.ts:11` | Horon 项目知识库在用户仓库里的默认目录；改名会让已有项目的 docs/horon 知识库读不到。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；默认值见 modules/memory/src/host/project.ts:11（DEFAULT_PROJECT_DIR，ME4 起旧包已删）。 |
| 42 | `dsh-cockpit:active` | localstorage-key | `modules/shell/src/client/cockpit/constants.ts:20` | 驾驶舱当前标签页的浏览器持久化键；改名会让用户已选页面重置。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；常量见 modules/shell/src/client/cockpit/constants.ts:20，读写见 modules/shell/src/client/cockpit/CockpitPanel.tsx（SH5 起旧 dsh-cockpit 已删）。 |
| 43 | `dsh-leftpanel:hidden` | localstorage-key | `modules/shell/src/client/leftpanel/constants.ts:24` | 左栏隐藏项的首屏镜像 localStorage 键；改名会让首屏隐藏集回退/闪烁。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；常量见 modules/shell/src/client/leftpanel/constants.ts:24，首屏镜像读写见 modules/shell/src/client/leftpanel/mirror.ts（SH5 起旧 dsh-leftpanel 已删）。 |
| 44 | `dsh-leftpanel:collection` | localstorage-key | `modules/shell/src/client/leftpanel/constants.ts:27` | 左栏集合模式的首屏镜像 localStorage 键；改名会让用户收纳设置丢失。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；常量见 modules/shell/src/client/leftpanel/constants.ts:27，首屏镜像读写见 modules/shell/src/client/leftpanel/mirror.ts（SH5 起旧 dsh-leftpanel 已删）。 |
| 45 | `dsh-design-system:design` | localstorage-key | `libs/ui/src/store.ts:17` | 设计系统当前主题的浏览器持久化键；改名会让用户已选主题重置。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；读写见 libs/ui/src/store.ts 的 DESIGN_STORAGE_KEY（SH5 起旧 dsh-design-system 已删，设计数据在 libs/ui）。 |
| 46 | `horon:theme` | localstorage-key | `modules/memory/src/shared/theme.ts:9` | Horon 控制台暗色主题的 localStorage 键；改名会让用户已选暗色主题重置。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；HORON_THEME_KEY 见 modules/memory/src/shared/theme.ts:9（H1 起旧静态控制台 web/ 已删，键名作为旧浏览器 profile 的兼容面保留）。 |
| 47 | `archify-theme` | localstorage-key | `modules/archify/skills/archify/assets/template.html:1588` | archify 生成物（skills/archify/assets/template.html）里的主题 localStorage 键；改名会让已生成页面的用户选择重置。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；见 modules/archify/skills/archify/assets/template.html。 |
| 48 | `archify-motion` | localstorage-key | `modules/archify/skills/archify/assets/template.html:3531` | archify 生成物里的动效开关 localStorage 键；改名会让已生成页面的动效偏好重置。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；见 modules/archify/skills/archify/assets/template.html。 |
| 49 | `design-system` | cockpit-page-key | `modules/shell/module.json:22` | 驾驶舱页面 key；dsh-cockpit:active 记录它，改名会让已选标签与指向该页的链接失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；页面登记见 modules/shell/module.json 的 pages（key design-system，order 5），组件 modules/shell/src/client/DesignSystemPage.tsx（SH5 起旧 dsh-design-system 已删）。 |
| 50 | `context-domains` | cockpit-page-key | `modules/context-domains/module.json:16` | 驾驶舱页面 key；dsh-cockpit:active 记录它，改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；页面登记在 modules/context-domains/module.json 的 pages（key context-domains），组件见 modules/context-domains/src/client/SkillsPage.tsx。 |
| 51 | `context-domains-presets` | cockpit-page-key | `modules/context-domains/module.json:23` | 驾驶舱技能预设页面 key；dsh-cockpit:active 记录它，改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；页面登记在 modules/context-domains/module.json 的 pages（key context-domains-presets），组件见 modules/context-domains/src/client/SkillPresetManagerPage.tsx。 |
| 52 | `context-domains-agents` | cockpit-page-key | `modules/context-domains/module.json:30` | 驾驶舱 Agent 页的持久化标签 key。 | contract-guard: check.mjs 校验声明源码行。K13 逐页打开时校验 key、标签与页面根标记。 |
| 53 | `session-observe` | cockpit-page-key | `modules/context-domains/module.json:37` | 驾驶舱「会话观测」页面 key；dsh-cockpit:active 记录它，改名会让已选标签失效。 | contract-guard 校验声明源码行；页面组件 modules/context-domains/src/client/observe/SessionObservePage.tsx，测试见 session-observe-client.test.mjs。 |
| 54 | `dsh-horon` | cockpit-page-key | `modules/memory/module.json:18` | 驾驶舱 Horon 主页 key（旧包 PANEL_ID）；dsh-cockpit:active 记录它，改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；页面登记在 modules/memory/module.json 的 pages（key dsh-horon，order 20），组件见 modules/memory/src/client/ConsolePage.tsx（ME4 起旧包已删）。 |
| 55 | `horon-graph` | cockpit-page-key | `modules/memory/module.json:25` | 驾驶舱 Horon 图谱页 key；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；页面登记在 modules/memory/module.json 的 pages（key horon-graph），组件见 modules/memory/src/client/GraphPage.tsx。 |
| 56 | `horon-settings` | cockpit-page-key | `modules/memory/module.json:32` | 驾驶舱 Horon 设置页 key；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；页面登记在 modules/memory/module.json 的 pages（key horon-settings），组件见 modules/memory/src/client/SettingsPage.tsx。 |
| 57 | `horon-maintenance` | cockpit-page-key | `modules/memory/module.json:39` | 驾驶舱 Horon 维护页 key；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；页面登记在 modules/memory/module.json 的 pages（key horon-maintenance），组件见 modules/memory/src/client/MaintenancePage.tsx。 |
| 58 | `plugin-updater` | cockpit-page-key | `modules/distribution/module.json:16` | 驾驶舱插件更新页 key；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；页面登记在 modules/distribution/module.json 的 pages（key plugin-updater），组件见 modules/distribution/src/client/PluginUpdaterPage.tsx。 |
| 59 | `credentials-vaultwarden` | cockpit-page-key | `modules/credentials/module.json:22` | 驾驶舱凭证库页 key（PANEL_ID）；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；页面登记在 modules/credentials/module.json 的 pages（key credentials-vaultwarden，order 30），组件见 modules/credentials/src/client/CredentialsPage.tsx（CR2 起旧 dsh-credentials-vaultwarden 已删）。 |
| 60 | `archify-projects` | cockpit-page-key | `modules/archify/module.json:16` | 驾驶舱架构建模页 key（PANEL_ID）；改名会让已选标签失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；页面登记在 modules/archify/module.json 的 pages（key archify-projects），组件见 modules/archify/src/client/ArchifyPage.tsx。 |
| 61 | `cockpit` | sidebar-panel-id | `modules/shell/src/client/cockpit/constants.ts:14` | 侧栏面板 id；left-panel.json 的隐藏集与集合 selectedId 用它，改名会让用户的隐藏/收纳状态对不上。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；sidebar.panellist 与 main 注册见 modules/shell/src/client/cockpit/install.ts（SH5 起旧 dsh-cockpit 已删）。 |
| 62 | `horon-cli` | skill-name | `modules/memory/src/host/skills.ts:236` | 对外 skill 名；用户手册、手写提示词和 agent 调用都按名加载，改名会断。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；skill provider 注册见 modules/memory/src/host/skills.ts:236（registerSkills，ME4 起旧包已删）。 |
| 63 | `horon-project` | skill-name | `modules/memory/src/host/skills.ts:248` | 对外 skill 名；项目知识库 skill 按名加载，改名会让已有项目知识查询断掉。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；skill provider 注册见 modules/memory/src/host/skills.ts:248（registerSkills，ME4 起旧包已删）。 |
| 64 | `dsh-design` | skill-name | `modules/shell/skills/dsh-design/SKILL.md:2` | 对外 skill 名；设计系统 skill 按名加载，改名会让已有引用失效。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；skill provider 注册见 modules/shell/src/host/skill.ts（SH5 起旧 dsh-design-system 已删）。 |
| 65 | `archify` | skill-name | `modules/archify/skills/archify/SKILL.md:2` | 对外 skill 名；架构建模 preset 只供应这份 skill，改名会让预设里的 skill 加载不到。 | contract-guard: check.mjs 校验 SKILL.md frontmatter 行并全仓扫描；preset 的 bundledSkillDir 见 modules/archify/src/host/presets.ts。 |
| 66 | `horon` | tool-name | `modules/memory/src/host/tool.ts:74` | agent 工具名；模型调用与已有 prompt 按名寻址，改名会让工具调用断掉。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；tools.register 见 modules/memory/src/host/harness.ts（工具定义在 modules/memory/src/host/tool.ts:73，ME4 起旧包已删）。 |
| 67 | `plugin_updater` | tool-name | `modules/distribution/src/shared/constants.ts:22` | agent 工具名；模型调用与已有 prompt 按名寻址，改名会让工具调用断掉。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；tools.register 见 modules/distribution/src/host/tool.ts。 |
| 68 | `archify-projects` | agent-preset-id | `modules/archify/src/host/presets.ts:48` | agent preset id；已写入 profile 配置与会话的 agentPreset，改名会让旧会话/配置找不到 preset。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；preset 定义见 modules/archify/src/host/presets.ts。 |
| 69 | `archify-projects-ask` | agent-preset-id | `modules/archify/src/host/presets.ts:50` | 只读问答 preset id；已写入 profile 配置与会话的 agentPreset，改名会让旧会话/配置找不到 preset。 | contract-guard: check.mjs 校验声明源码行并全仓扫描；preset 定义见 modules/archify/src/host/presets.ts。 |
| 70 | `gitnexus-watch` | cockpit-page-key | `modules/shell/module.json:29` | 驾驶舱「GitNexus 索引」的持久化标签 key。 | contract-guard 校验清单声明；K13 校验标签和页面根标记。 |
| 71 | `/api/harness/gitnexus-watch` | http-route | `modules/shell/src/host/gitnexus-watch/constants.ts:11` | 驾驶舱 GET/PUT 读取与设置仓库文件监听，宿主所有者专用。 | contract-guard 校验路径；宿主 route 单测校验请求与权限。 |
| 72 | `$DSH_HOME/gitnexus-watch.json` | data-path | `modules/shell/src/host/gitnexus-watch/constants.ts:20` | 保存用户明确开启原生索引监听的仓库，供宿主重启恢复。 | contract-guard 校验文件名；控制器单测校验原子写入与恢复。 |

## 允许变更标识

这些标识允许在合包/重构中改变，不参与失败判定；`check.mjs` 仍会列出它们的来源位置。

| # | 标识 | 种类 | 来源 | 为什么允许变 | 验证方式 |
| --- | --- | --- | --- | --- | --- |
| 1 | `archify-rail-collapsed` | localstorage-key | `modules/archify/skills/archify/assets/template.html:9386` | 旧图的侧栏折叠偏好；Archify v3.5.0 移除侧栏，新图不再读写。 | 历史来源：4aba069 的旧模板第 9386 行。旧图是自包含 HTML，保留原文件和浏览器偏好，不迁移、不清理。 |
| 2 | `archify-rail-placement` | localstorage-key | `modules/archify/skills/archify/assets/template.html:9387` | 旧图的侧栏位置偏好；Archify v3.5.0 移除侧栏，新图不再读写。 | 历史来源：4aba069 的旧模板第 9387 行。旧图是自包含 HTML，保留原文件和浏览器偏好，不迁移、不清理。 |
| 3 | `@xirizhi/dsh-leftpanel` | npm-package-name | `packages/dsh-harness/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；包内对外标识见不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。SH5 起旧包已删除，安装入口由 dsh-harness 提供。 |
| 4 | `dsh-cockpit` | npm-package-name | `packages/dsh-harness/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；侧栏面板 id cockpit 在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。SH5 起旧包已删除，安装入口由 dsh-harness 提供。 |
| 5 | `dsh-design-system` | npm-package-name | `packages/dsh-harness/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；对外 skill 名 dsh-design 在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。SH5 起旧包已删除，安装入口由 dsh-harness 提供。 |
| 6 | `dsh-horon` | npm-package-name | `packages/dsh-harness/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；同名页面 key 与路由 /dsh-horon 在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。ME4 起旧包已删除，安装入口由 dsh-harness 提供。 |
| 7 | `@xirizhi/dsh-credentials-vaultwarden` | npm-package-name | `packages/dsh-harness/package.json:2` | 合包后由 dsh-harness 统一安装入口，包名允许变更；路由前缀与状态目录在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。CR2 起旧包已删除，安装入口由 dsh-harness 提供。 |
| 8 | `data-dsh-leftpanel-hidden` | dom-attribute | `modules/shell/src/client/leftpanel/constants.ts:30` | 插件内部 DOM/CSS 钩子，不是用户数据或对外 API，允许随实现调整。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。属性常量见 modules/shell/src/client/leftpanel/constants.ts:30（SH5 起旧 dsh-leftpanel 已删）。 |
| 9 | `data-dsh-design-system` | dom-attribute | `modules/shell/src/client/DesignSystemPage.tsx:70` | 插件内部 DOM/CSS 钩子，不是用户数据或对外 API，允许随实现调整。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。页面根元素见 modules/shell/src/client/DesignSystemPage.tsx:70（DSG1 起入口基础样式用 data-dsh-design-base，页面根仍保留 K13 基线属性）。 |
| 10 | `left-panel` | settings-section-id | `modules/shell/src/client/leftpanel/constants.ts:20` | 设置页内部 section id，不是持久化用户数据，允许随 UI 重构调整。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。section id 常量见 modules/shell/src/client/leftpanel/constants.ts:20，注册见 mount.ts（SH5 起旧 dsh-leftpanel 已删）。 |
| 11 | `dsh-design-theme` | settings-item-id | `modules/shell/src/client/theme/constants.ts:19` | 设置页内部 item id，不是持久化用户数据，允许随 UI 重构调整。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。DSG1 起外观主题项由入口注册回设置 → 通用（settings.general.item），id 常量见 modules/shell/src/client/theme/constants.ts:19，注册见 modules/shell/src/client/theme/install.ts。 |
| 12 | `dsh-horon` | skill-provider-name | `modules/memory/src/host/skills.ts:14` | skill provider 注册名是内部寻址，允许随合包调整；对外 skill 名在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。ME4 起 provider 注册名改为 modules/memory/src/host/skills.ts 的 SKILL_PROVIDER（harness-memory），旧包已删除。 |
| 13 | `dsh-design-system` | skill-provider-name | `modules/shell/src/host/skill.ts:21` | skill provider 注册名是内部寻址，允许随合包调整；对外 skill 名在不可变组。 | 允许变更：check.mjs 只报告来源位置，不参与失败判定。SH5 起 provider 名改为 modules/shell/src/host/skill.ts 的 SKILL_PROVIDER（harness-shell）。 |

## 随 M4 搬走（仅记录）

这些是随 M4 搬出本仓的标识；`check.mjs` 只报告来源位置，扫描不到也不参与失败判定。M4 已完成（移动端已从本仓移出；旧仓停在 870edc60 合并前快照；M4 迁移分支 m4/mobile-back 未推 origin、2026-12-26 已删），当前为空。

| # | 标识 | 种类 | 来源 | 为什么随 M4 搬走 | 验证方式 |
| --- | --- | --- | --- | --- | --- |

## 维护规则

- 不可变标识只有在确认用户数据/页面书签/skill 名/工具名可以断开并写明迁移方式时才能移除。
- 随 M4 搬走的条目只作记录；M4 已把移动端 8 条 `mobile.*` 随移动端移出本仓并从本清单清空。以后若再搬出标识，照此只作记录。
- 源码搬移或行号变化后，更新 `identifiers.json` 的 `source.file` / `source.line`，再运行 `node tools/contract-guard/report.mjs` 重新生成本文件。
- 新增对外标识时先加到 `identifiers.json`，再重新生成报告；不要直接手改本文件。
