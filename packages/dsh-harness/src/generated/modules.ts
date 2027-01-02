// 本文件由 tools/harness-manifest/generate.mjs 生成，不要手改。
// 单一真源：modules/<id>/module.json。改完运行 `pnpm -s nx run dsh-harness:manifest:write`。

export const PACKAGE_NAME = "dsh-harness"
export const REGISTRY_PATH = "/api/harness/registry"
export const ROOT_ROW = {"id":"dsh-harness","name":"dsh-harness"} as const

export interface HarnessHostRow {
  readonly moduleId: string
  readonly rowId: string
  readonly subpath: string
  readonly rowName: string
  readonly entry: string
  readonly config: Readonly<Record<string, unknown>>
}

export const HOST_ROWS: readonly HarnessHostRow[] = [
  {"moduleId":"archify","rowId":"harness-archify","subpath":"archify","rowName":"dsh-harness/archify","entry":"src/host/index.ts","config":{}},
  {"moduleId":"context-domains","rowId":"harness-context","subpath":"context","rowName":"dsh-harness/context","entry":"src/host/index.ts","config":{}},
  {"moduleId":"credentials","rowId":"harness-credentials","subpath":"credentials","rowName":"dsh-harness/credentials","entry":"src/host/index.ts","config":{}},
  {"moduleId":"distribution","rowId":"harness-distribution","subpath":"distribution","rowName":"dsh-harness/distribution","entry":"src/host/index.ts","config":{}},
  {"moduleId":"memory","rowId":"harness-memory","subpath":"memory","rowName":"dsh-harness/memory","entry":"src/host/index.ts","config":{"embeddingMode":"off"}},
  {"moduleId":"shell","rowId":"harness-shell","subpath":"shell","rowName":"dsh-harness/shell","entry":"src/host/index.ts","config":{}},
  {"moduleId":"shell","rowId":"harness-leftpanel","subpath":"leftpanel","rowName":"dsh-harness/leftpanel","entry":"src/host/leftpanel.ts","config":{}},
]

export interface HarnessPage {
  readonly slot: string
  readonly key: string
  readonly label: string
  readonly order: number
  readonly component: string
  readonly export: string
}

export interface HarnessModule {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly dir: string
  readonly rows: readonly string[]
  readonly rowNames: readonly string[]
  readonly pages: readonly HarnessPage[]
}

export const MODULES: readonly HarnessModule[] = [
  {"id":"archify","name":"Archify","description":"架构建模模块（搬自旧包 dsh-archify-projects）：代码库项目台账、Git 感知、受限 archify agent 出图；页面 key archify-projects（标签「架构建模」，order 16），路由前缀 /dsh-archify-projects，数据目录 $DSH_HOME/dsh-archify-projects/，两个 agent preset（archify-projects / archify-projects-ask）由宿主行注册。","dir":"modules/archify","rows":["harness-archify"],"rowNames":["dsh-harness/archify"],"pages":[{"slot":"cockpit.page","key":"archify-projects","label":"架构建模","order":16,"component":"src/client/ArchifyPage.tsx","export":"ArchifyPage"}]},
  {"id":"context-domains","name":"ContextDomains","description":"环境调控模块：管理当前 DSH Profile 中供主会话与子会话使用的 Preset，以及技能目录、插件启停和压缩预算。路由前缀 /context-domains/api，数据目录 $DSH_HOME/context-domains/。","dir":"modules/context-domains","rows":["harness-context"],"rowNames":["dsh-harness/context"],"pages":[{"slot":"cockpit.page","key":"context-domains","label":"环境管理","order":35,"component":"src/client/SkillsPage.tsx","export":"SkillsPage"},{"slot":"cockpit.page","key":"context-domains-presets","label":"旧技能名单迁移","order":36,"component":"src/client/SkillPresetManagerPage.tsx","export":"SkillPresetManagerPage"},{"slot":"cockpit.page","key":"context-domains-agents","label":"Preset","order":37,"component":"src/client/agents/AgentsPage.tsx","export":"default"},{"slot":"cockpit.page","key":"session-observe","label":"会话观测","order":38,"component":"src/client/observe/SessionObservePage.tsx","export":"SessionObservePage"}]},
  {"id":"credentials","name":"Credentials","description":"凭证模块（旧包 dsh-credentials-vaultwarden 的宿主与页面半边）：常开门面行 harness-credentials 占住 credentials 服务名（ctx.provide），按行配置 backend 切换后端——默认 local 用 DSH 内置 LocalCredentialProvider（挂在 ctx.isolate('credentials') 子 fiber 上，读写 $DSH_HOME/.credentials.yaml）；显式 backend: vaultwarden 且 serverUrl/account/password 三字段齐全才切到 vaultwarden 后端（私有 Vaultwarden 账号，数据目录 $DSH_HOME/state/credentials-vaultwarden/，旧 .credentials.yaml 只读迁移）——这就是「Vaultwarden 默认关」的口径。行配置四个字段全 .volatile()，改配置不重启这一行。页面「凭证库」（cockpit.page key credentials-vaultwarden，order 30，类名 .dsh-cv-*）管连接设置与凭证 CRUD/私有状态只读。","dir":"modules/credentials","rows":["harness-credentials"],"rowNames":["dsh-harness/credentials"],"pages":[{"slot":"cockpit.page","key":"credentials-vaultwarden","label":"凭证库","order":30,"component":"src/client/CredentialsPage.tsx","export":"CredentialsPage"}]},
  {"id":"distribution","name":"Distribution","description":"分发模块：旧包 dsh-plugin-updater 合入后的「插件更新」页（cockpit.page key plugin-updater，标签「插件更新」，order 40）+ 宿主行 harness-distribution（认证 Fetch 路由 /api/plugin-updater/state 与 /api/plugin-updater/update、agent 工具 plugin_updater）。只做自更新：受管清单只有本合包 dsh-harness，更新走 GitHub Release 版本化 tarball 并经 pluginManager.installBundle，不走 npm。","dir":"modules/distribution","rows":["harness-distribution"],"rowNames":["dsh-harness/distribution"],"pages":[{"slot":"cockpit.page","key":"plugin-updater","label":"插件更新","order":40,"component":"src/client/PluginUpdaterPage.tsx","export":"PluginUpdaterPage"}]},
  {"id":"memory","name":"Memory","description":"记忆模块：旧包 dsh-horon 的宿主半边（本地无服务运行时：内置 Horon 源码 + uv 管理的 Python 3.12）。宿主行 harness-memory（行名 dsh-harness/memory）注册 `horon` 工具、记忆策略提示词与生命周期钩子、horon-cli / horon-project 两个 skill，以及 /dsh-horon/_dsh/* 配置/状态/图谱/维护接口、/dsh-horon/api/* 旧控制台接口与 /dsh-horon/ 控制台页面；数据目录 ~/.horon（horon.db、.env、runtime/local、tag_plugins、local/）。浏览器六页：dsh-horon（Horon 记忆，order 20）、horon-graph（Horon 图谱，22）、horon-settings（Horon 配置，25）、horon-maintenance（Horon 维护，30）、horon-review（审核，31，走 /dsh-horon/api/reviews|approve|rollback|audit）、horon-dissection（解剖，32，走 /dsh-horon/api/sessions|concepts/search|neighborhood），类名 .dshhw-*。","dir":"modules/memory","rows":["harness-memory"],"rowNames":["dsh-harness/memory"],"pages":[{"slot":"cockpit.page","key":"dsh-horon","label":"Horon 记忆","order":20,"component":"src/client/ConsolePage.tsx","export":"ConsolePage"},{"slot":"cockpit.page","key":"horon-graph","label":"Horon 图谱","order":22,"component":"src/client/GraphPage.tsx","export":"GraphPage"},{"slot":"cockpit.page","key":"horon-settings","label":"Horon 配置","order":25,"component":"src/client/SettingsPage.tsx","export":"SettingsPage"},{"slot":"cockpit.page","key":"horon-maintenance","label":"Horon 维护","order":30,"component":"src/client/MaintenancePage.tsx","export":"MaintenancePage"},{"slot":"cockpit.page","key":"horon-review","label":"审核","order":31,"component":"src/client/ReviewPage.tsx","export":"ReviewPage"},{"slot":"cockpit.page","key":"horon-dissection","label":"解剖","order":32,"component":"src/client/DissectionPage.tsx","export":"DissectionPage"}]},
  {"id":"shell","name":"Shell","description":"外壳模块：驾驶舱（侧栏入口 cockpit + 标签页，页面清单来自各模块 module.json 的 pages）、「设计系统」和「GitNexus 索引」页面、dsh-design skill，以及左侧面板宿主行（harness-leftpanel，路由 /api/left-panel/state）；设计数据与 .ds-* kit 在共享件 @dsh-harness/ui（libs/ui）。","dir":"modules/shell","rows":["harness-shell","harness-leftpanel"],"rowNames":["dsh-harness/shell","dsh-harness/leftpanel"],"pages":[{"slot":"cockpit.page","key":"design-system","label":"设计系统","order":5,"component":"src/client/DesignSystemPage.tsx","export":"DesignSystemPage"},{"slot":"cockpit.page","key":"gitnexus-watch","label":"GitNexus 索引","order":39,"component":"src/client/gitnexus-watch/GitNexusWatchPage.tsx","export":"GitNexusWatchPage"},{"slot":"cockpit.page","key":"notification-center","label":"通知中心","order":41,"component":"src/client/NotificationCenterPage.tsx","export":"NotificationCenterPage"}]},
]

export const CLIENT_INJECT: readonly string[] = ["slots","locale","layout"]
