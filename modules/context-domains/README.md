# modules/context-domains（环境调控 · 宿主侧）

环境调控模块负责技能、插件启停、会话技能预设、压缩预算及自定义 Preset。自定义 Preset 可用于主会话与子会话。

- 单一真源：`module.json`（字段见 `tools/harness-manifest/module.schema.json`）
- 宿主行：`harness-context`（行名 `dsh-harness/context`，入口 `src/host/index.ts`）
- 路由：一条 **prefix** 路由 `auth: 'required'`，前缀 `/context-domains/api`
- 数据目录为 `$DSH_HOME/context-domains/`。技能及压缩配置留在 `state.json`，停用技能留在
  `disabled/<root>/<name>/`，自定义 Preset 的草稿和历史版本按 DSH Profile 存入 `agents.json`。
- 驾驶舱顶层提供「Preset」。「环境设置」可查看「工具与来源目录」，也可打开「全局技能与插件」或「会话技能名单」。
- 测试：`test/*.test.mjs`（`node --test`，不起 DSH）；`test/_http-harness.mjs` 是共用夹具

## 目录（按职责拆，单文件 ≤ 400 行）

| 文件 | 职责 |
| --- | --- |
| `src/host/index.ts` | Loader 行形状（`name` / `inject` / `apply`），只转发到 runtime |
| `src/host/runtime.ts` | 组装：store ↔ 压缩预算 ↔ 遮罩 ↔ HTTP；唯一知道所有部件的地方 |
| `src/host/paths.ts` | `$DSH_HOME/context-domains` 下的路径（冻结） |
| `src/host/store.ts` | 单文档 JSON 状态（v7 归一、原子写、串行 mutate、坏文件留证） |
| `src/host/compaction.ts` | 压缩阈值接管：给每个 (provider, model) 造精确 policy |
| `src/host/catalog.ts` | skill 目录与级别判定（user / plugin / preset / project） |
| `src/host/skills.ts` | 用户级 skill 目录搬运（关=搬进 disabled、开=搬回） |
| `src/host/plugins.ts` | 插件级 skill 分组、provider↔插件行匹配、`setPluginEnabled` |
| `src/host/preset-hide.ts` | 软隐藏：agent scope 同名 `modelInvocable:false` stub |
| `src/host/projects.ts` | 会话 → cwd（项目级 skill 按 cwd 读） |
| `src/host/http/*.ts` | 路由表、鉴权闸、catalog 与各个 POST 处理器 |
| `src/shared/agents/` | Preset 定义、诊断、校验及浏览器共用的数据形状 |
| `src/host/agents/` | 宿主目录和授权验证、原生 DSH Preset 编译、草稿存储、版本注册及运行观察 |

## 全局技能与插件

在「环境设置」中打开「全局技能与插件」，调整技能来源、插件启停和压缩预算。用户级技能开关移动
`$DSH_HOME/skills` 或 `~/.agents/skills` 下的目录，共用这些目录的 DSH Profile 会看到同样的文件变化。
插件开关由宿主写入当前 DSH Profile。预设级隐藏名单保存在 `$DSH_HOME/context-domains/state.json`，
对当前宿主中加载了对应预设级技能的会话生效，包括内置和自定义 Preset。隐藏只影响模型发现和调用。

## 工具与来源目录

在「Preset → 环境设置 → 工具与来源目录」可按工具、插件行、MCP 服务器或上下文贡献搜索。工具行区分经审核可装配的
DSH 原生工具、由技能或委派设置派生的工具、可按名放行的 Profile 工具和仅供观察的工具。

- DSH 0.3.0-rc.4 的原生允许名单已验证时，可额外装配 `present`、`ask_user_question`、`todo_write`、`web_search` 和 `web_fetch`。网页工具还依赖所用模型路由的网页服务。复制系统 Preset 时仍只提取基础只读工具。
- 同一宿主能力下，已配置且连接的 MCP 服务器所对应的 Profile 注册工具，以及各自第一方插件行已启用且在 Profile 注册的 `horon`、`design_library`、`agent_config`，可按工具名加入允许名单。`design_library` 可检索设计资料，也可创建、修改或删除用户资料。`agent_config` 可查看和预览 Preset，生成供用户导入的草稿提案，生成过程不写配置。`plugin_updater` 会修改插件安装，仅供观察。MCP 来源根据命名空间和服务器状态推定，第一方工具来源根据工具名和活动插件行推定。允许名单保留工具名，调用时由宿主将名称解析到该作用域的注册工具，并执行审批与沙箱策略。其他外部工具留在目录中供查看。
- 「运行检查」分别显示会话当前工具注册表和最近一次采集的模型步骤工具声明。步骤证据来自提示词组装和预处理事件，记录工具名及已识别的技能摘要、显式技能调用和 Horon 提醒来源。证据限于内存中的最近采集，无法证明模型请求已发出、工具已执行或某条内容送达模型。提示词与消息正文不随证据返回。
- 停用插件可能影响该插件已注册的工具、技能和上下文。技能保留名单控制模型能发现和调用的技能。Horon 工具允许名单、`horon-project` 技能可见性和记忆模块的提醒钩子各自由对应设置控制。

## 会话技能名单

会话技能名单是可复用的模型技能保留名单，定义和会话选择保存在同一份 `state.json` 中，由共用 `$DSH_HOME`
的 Profile 共享。在新会话发送首条消息前可为该会话选择名单。在自定义 Preset 的「技能」分组中可复制
名单快照，编辑会话技能名单会更新选用它的会话，已经复制到自定义 Preset 的快照可按需重新复制。会话同时使用两份名单时，模型只看到二者共有、该会话原本
可用且未全局隐藏的技能。技能文件和用户手动调用资格保留。

## 自定义 Preset

DSH Profile 是当前 DSH 进程加载宿主与插件的运行环境，页面只读显示其名称。「我的 Preset」管理该环境中的自定义草稿与历史版本，
「DSH 系统与其它插件」列出宿主自带的 Preset 和 DSH 安装的其他插件所附带的 Preset，「定制」列出 dsh-harness 模块提供的 Preset，
例如 Archify 图谱和 Archify 问答。

在「DSH 系统与其它插件」和「定制」的「查看组成」中，可按用途展开插件分组，也可按包名、行 ID、用途或加载状态筛选。已验证的系统
Preset 支持提取只读工具、目录指令、时间和技能选项。副本可再设置自己的提示词、模型、工具和技能，保存和启用后有独立版本。
「我的 Preset」的「复制为草稿」复制当前草稿。展开「已注册版本」可查看已启用版本的组成，或用「复制支持项」以该版本的配置创建副本。两种方式都需要重新确认委派名单。

在「我的 Preset」中新建草稿时，先选主会话、子会话或两者兼用。编辑器从「插件」开始，勾选已加载的插件来源会默认带入当前可纳入的关联技能与工具。插件行列出默认会带入的名称、工具权限以及仅供观察的能力。进入「技能」或「工具」可逐项取消，也可单独选择用户与项目技能、原生工具和已审核的 MCP 工具。取消插件来源会撤回关联能力，再勾选时恢复之前逐项选择。设置范围为本 Preset 的新版本，Profile 中的插件和全局钩子由宿主管理。系统提示词、模型与上下文仍可在对应分组调整。系统提示词中的主要指令写任务目标和交付要求，补充指令写输出格式等追加要求。DSH 将它们与宿主身份、运行规则和工具说明等系统段一起传给模型。保存后预览，确认差异再启用。
「查看组成」用左侧菜单展示概览、插件、技能、工具、MCP 和子 Preset。

主会话可在指定工作区或绝对目录独立开启，首条消息由用户发送。子 Preset 在「子 Preset」分组中设置可见范围。全局向当前 Profile 内可使用委派的主会话开放，包括 standard 和自定义主 Preset。局部只向绑定的主 Preset 开放。自定义主按逻辑 ID 绑定，DSH 原生主按注册 ID 绑定。子角色启用后，符合范围的在线主会话可通过 `preset_subagent` 列出职责并按 ID 启动。此入口与 DSH 默认 `subagent` 并存。宿主组合的允许名单仍生效，例如 DSH 0.3.0-rc.4 的默认 chat 仅开放网页工具。局部绑定只接受可用的主 Preset，外部组合可先开主会话验证。子会话由原生 spawn 受管，共用父的工作目录，拥有独立对话，子实例不能继续使用此入口。试跑选一个符合条件的在线空闲父会话，复制文本并在该会话中发送。

每次启用在当前 DSH Profile 中注册一个独立的 DSH Preset，ID 如 `hc-review-v1`。动态入口按当前启用版本和可见范围更新，归档后从动态列表移除。已创建实例与旧版固定引用保留原版本。回退采用旧内容重新预览、启用一个新版本。DSH 原生选择器仍可列出历史版本，子用途及可见范围约束适用于 Harness 入口。
停用 `harness-context` 会隐藏驾驶舱「Preset」及其二级入口，并释放注册。恢复旧会话需要原版本注册，因此再次启动时应保留
`agents.json` 和声明引用的版本。

管理 API 继承 `auth: 'required'`，校验宿主的 owner Peer，并拒绝浏览器的异源写入。工作区通过宿主注册表验证。
自定义 Preset 只能装配审核过的原生能力，实际执行仍按宿主审批和沙箱策略。模型路由、技能可见性及工具快照
分别由预览与运行检查给出来源。模型工具 `agent_config` 的动作限制详见[实现和验收记录](../../docs/plan/agent-customization/README.md)。

| 方法 | `/context-domains/api/agents` 下的路径与用途 |
| --- | --- |
| GET | `/catalog` 查看可用能力，`/list` 和 `/detail` 读定义与版本 |
| GET | `/sessions` 列出可检查会话，传 `child` 和 `version` 可筛出动态试跑可用的父会话。`/inspect` 按会话 ID 查看装配与运行证据 |
| POST | `/import` 从受支持的 DSH Preset 提取草稿，`/preview` 查看摘要和诊断 |
| POST | `/save` 保存草稿，`/activate` 按预览摘要启用新版本 |
| POST | `/archive` 归档，`/restore` 恢复，`/delete` 删除从未启用的草稿 |
| POST | `/launch` 创建空主会话，`/try-child` 为明确指定的父会话生成委派请求 |

## 接口（冻结，一个字都不能改）

| 端点 | 说明 |
| --- | --- |
| `GET /context-domains/api/catalog` | `skills`、`skillsByLevel`、`hiddenProject`、`hiddenPresetSkills`、`presetMask`、`compaction`、`discoverComplete` … |
| `GET /context-domains/api/health` | 版本、状态文件、压缩预算状态 |
| `POST /context-domains/api/compaction` | `{ tokens }`（单位 10 万）或 `{ budgetTokens }` |
| `POST /context-domains/api/skills/toggle` | `{ root, name, enabled }`，目录搬进 / 搬出 disabled 目录 |
| `POST /context-domains/api/plugins/toggle` | `{ provider, entryId, moduleName?, enabled }` |
| `POST /context-domains/api/plugins/link` | `{ provider, entryId }`，provider↔插件行手工绑定 |
| `POST /context-domains/api/preset-skills/toggle` | `{ name, enabled }`，预设级 skill 软隐藏 / 恢复 |
| `GET /context-domains/api/presets` | `{ sessionId? }` → 技能预设列表；带 sessionId 附 `selected` |
| `POST /context-domains/api/presets/save` | `{ id?, name, description?, keep: string[] }`（旧 `hidden` 兼容读作 `keep`） |
| `POST /context-domains/api/presets/delete` | `{ id }` |
| `POST /context-domains/api/session-preset` | `{ sessionId, presetId }` |
| `POST /context-domains/api/skill/read` | `{ name, cwd? }` → skill 正文（file / provider / disabled） |

响应一律 `{ ok: true, value }` / `{ ok: false, error: { code, message } }`；
错误码：`bad-request`、`not-found`、`preset-not-found`、`skill-not-found`、`skill-unreadable`、
`plugin-toggle-failed`、`plugin-toggle-overridden`、`internal`。

## 怎么改

```bash
pnpm -s nx run dsh-harness:manifest:write           # 改 module.json 后重生成装配产物
pnpm -s nx run mod-context-domains:verify           # 类型检查 + 本模块测试
pnpm -s nx run dsh-harness:build                    # 清单 check → tsdown → 产物检查
pnpm agent:verify                                   # 全仓门禁
```

## 浏览器侧（`src/client/`，CT2 起）

| 文件 | 职责 |
| --- | --- |
| `install.ts` | 浏览器入口：装样式（幂等 `<style data-plugin>`）与登记会话级贡献 |
| `SkillsPage.tsx` | 「技能」页：状态、请求与布局（`Input` 搜索、`EmptyState`、`Skeleton`、`StatusAlert`） |
| `SkillPresetManagerPage.tsx` | 「会话技能名单」页：列表 + 编辑器切换、保存 / 删除、错误条与提示条 |
| `PresetEditor.tsx` | 预设编辑器（`Card` / `Field` / `Input` / `Checkbox` / `Badge` / `Button`），校验态经 `errorId` / `nameInvalid` 接进 `Input` |
| `agents/` | 「Preset」页，包含草稿编辑、启用确认、启动和运行检查 |
| `skills-sections.tsx` | 四段列表（用户 / 插件 / 预设 / 项目级）：`Badge` / `Button` / `Select` / `Switch` |
| `skills-controls.tsx` | 页头压缩计数器（`IconButton`）与级别筛选（`Chip`） |
| `styles.ts` | **只留布局与业务类**（`.cdx-*`）；颜色全走角色变量，无 `--dsw-alias-*`、无 hex |
| `kit/` | 入口级常驻贡献：`SkillDock.tsx`（会话头技能弹层）、`SkillPresetHeroOption.tsx`（首条消息预设下拉）、`SkillReaderModal.tsx`（阅读弹层）、`focus.ts`（弹层焦点圈定）、`markdown.ts`、`types.ts` |
| `skills-view.ts` / `skills-kit.ts` | 目录派生（级别、可读、筛选、计数）与数据获取 |

设计系统约束（DSG6 阶段 4 迁移后）：

- 页面块用 `@dsh-harness/ui-react` 根入口组件（`Button` / `IconButton` / `Chip` / `Select` / `Switch` /
  `Input` / `Field` / `Checkbox` / `Card` / `Badge` / `StatusAlert` / `EmptyState` / `Skeleton`），
  不再手写 `.ds-*` 控件皮肤；`styles.ts` 里只剩布局类与 `.cdx-*` 业务容器。
- 入口级贡献（`install.ts` 静态闭包可达、非页面）受冻结的
  `packages/dsh-harness/test/entry.test.mjs` 限制不能 import 共享组件库（入口只许 require `react` /
  `react/jsx-runtime`），保持原生元素 + `.ds-*` kit 类；它们的 `no-custom-component` 由设计 lint 的
  入口豁免覆盖（`tools/design/lib/entry-contributions.mjs`）。
- 颜色只引角色变量（`--bg` / `--text` / `--accent` / `--danger` / `--warn` / `--border` / `--shadow` 等），
  不引宿主 `--dsw-alias-*`，不写死色值；`prefers-reduced-motion: reduce` 时关掉阅读正文的平滑滚动。
- 证据与逐条对照见 `docs/plan/design-system/MIGRATION-CONTEXT-DOMAINS.md`。

## 依赖方向

只依赖 node 内置、`@dsh-harness/kernel`（共享件）与模块自己；不 import 任何旧插件包、
别的模块或应用。浏览器代码（CT2）放 `src/client/`，不碰宿主文件。
