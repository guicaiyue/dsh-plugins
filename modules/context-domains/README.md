# modules/context-domains（环境调控 · 宿主侧）

环境调控模块负责技能、插件启停、历史技能名单恢复、压缩预算及自定义 Preset。自定义 Preset 可用于主会话与子会话。

- 单一真源：`module.json`（字段见 `tools/harness-manifest/module.schema.json`）
- 宿主行：`harness-context`（行名 `dsh-harness/context`，入口 `src/host/index.ts`）
- 路由：一条 **prefix** 路由 `auth: 'required'`，前缀 `/context-domains/api`
- 数据目录为 `$DSH_HOME/context-domains/`。技能及压缩配置留在 `state.json`，停用技能留在
  `disabled/<root>/<name>/`，自定义 Preset 的当前配置按 DSH Profile 存入 `agents.json`。
- 驾驶舱顶层提供「Preset」。「环境管理」按分组提供 Profile、技能、插件、工具、MCP、模型、上下文注入、工作区 Preset 和压缩预算。旧名单可在 Preset 编辑器中迁移。
- 驾驶舱顶层另有「会话观测」（key `session-observe`，order 38）：只读折叠已提交的会话事件，展示某个会话当前生效的系统提示词、自动注入提示词、用户消息（含任务提示词）、工具、MCP 与 Skill 列表；选择会话下拉的选项与选中信息展示最后修改时间（`updatedAt`）；工具栏「切换会话」旁的「预设检查」弹窗可追溯最开始预设（会话头 `header.agentPreset` + `agent-preset/selected` 事件）、当前预设并核对宿主注册状态与自定义 Preset 配置；模块内部执行组合（kernel `preset-owners` 标 `internal`）显示内部归属说明，不报「未注册」告警。
- 测试：`test/*.test.mjs`（`node --test`，不起 DSH）；`test/_http-harness.mjs` 是共用夹具

## 目录（按职责拆，单文件 ≤ 400 行）

| 文件 | 职责 |
| --- | --- |
| `src/host/index.ts` | Loader 行形状（`name` / `inject` / `apply`），只转发到 runtime |
| `src/host/runtime.ts` | 组装：store ↔ 压缩预算 ↔ 遮罩 ↔ HTTP；唯一知道所有部件的地方 |
| `src/host/paths.ts` | `$DSH_HOME/context-domains` 下的路径（冻结） |
| `src/host/store.ts` | 单文档 JSON 状态（v8 归一，含 `workspacePresets`、独占文件锁、锁内重读、原子写、坏文件留证） |
| `src/host/compaction.ts` | 压缩阈值接管：给每个 (provider, model) 造精确 policy |
| `src/host/compaction-policy.ts` | 预算 → policy 的纯函数换算，`apply()` 与 `status()` 共用；按 compaction-basic 的两套公式分别算 |
| `src/host/host-packages.ts` | 从 DSH 安装位置解析包及其版本（Preset 策略与压缩公式判定共用） |
| `src/host/catalog.ts` | skill 目录与级别判定（user / plugin / preset / project） |
| `src/host/skills.ts` | 用户级 skill 目录搬运（关=搬进 disabled、开=搬回） |
| `src/host/plugins.ts` | 插件级 skill 分组、provider↔插件行匹配、`setPluginEnabled` |
| `src/host/preset-hide.ts` | 软隐藏：agent scope 同名 `modelInvocable:false` stub |
| `src/host/projects.ts` | 会话 → cwd（项目级 skill 按 cwd 读） |
| `src/host/http/*.ts` | 路由表、鉴权闸、catalog 与各个 POST 处理器 |
| `src/host/worktree-dev/bridge.ts` | worktree 独立开发容器桥接：宿主监听 worktree 创建/进入与 `worktree/cleanup`（仅 `removed`），后台拉独立容器并做闲置清理；容器内禁用 |
| `worktree-dev/` | 独立容器管理器 `container-manager.mjs`、生命周期 `ops.mjs`、状态 `container-lib.mjs`、认证 `auth.mjs` 与浏览器 `browser.mjs`，根命令 `pnpm worktree:dev` |
| `src/shared/agents/` | Preset 定义、诊断、校验及浏览器共用的数据形状 |
| `src/host/agents/` | 宿主目录和授权验证、原生 DSH Preset 编译、配置存储、原地注册及运行观察 |
| `src/shared/observe/` | 「会话观测」与「Preset 预设检查」响应类型 |
| `src/host/observe/` | 「会话观测」事件折叠纯函数（`fold*.ts`）、Preset 预设检查折叠与核对（`fold-preset.ts`、`preset-check.ts`）与宿主读取降级（`read.ts`） |
| `src/client/observe/` | 「会话观测」页面、Preset 预设检查弹窗（`ObservePresetCheck.tsx`）与样式 |

## 独立开发容器登录

在链接工作树根目录运行 `pnpm worktree:dev open` 打开独立 Chromium 窗口，关闭标签后命令退出。`open --check` 用无头浏览器验证后退出。
也可以 `open <工作树目录>`。打开会等待启动、按需唤醒；复用已装配版本，不代替修改代码后的 `pnpm worktree:dev up .`。
启动探针需要 curl，打开页面使用工作树的 Playwright 和 `K13_CHROME`、系统 Chrome/Chromium 或 Playwright 默认浏览器。

```js
import { openWorktreeBrowser } from './modules/context-domains/worktree-dev/browser.mjs'
const app = await openWorktreeBrowser() // 默认无头，按当前目录定位；可传 { worktree }
try {
  await app.ensureAuthenticated() // 长任务暂停后可检查；401 或容器不可达时重新登录，不重放业务操作
  await app.page.getByText('驾驶舱', { exact: true }).first().waitFor()
} finally {
  await app.close()
}
```

自动化请复用返回的 `page`/`context`，不要另开匿名上下文。首次访问走官方登录流程；403 表示权限或来源问题，不自动重试。管理器不输出登录 URL，也不把它写入状态或会话上下文。详见 [worktree 验收](../../docs/horon/workspace/worktree-dev.md)。

## 环境管理

在「环境管理」中调整技能来源、插件启停、工作区默认 Preset 和压缩预算。用户级技能开关移动
`$DSH_HOME/skills` 或 `~/.agents/skills` 下的目录，共用这些目录的 DSH Profile 会看到同样的文件变化。
插件开关由宿主写入当前 DSH Profile。预设级隐藏名单保存在 `$DSH_HOME/context-domains/state.json`，
对当前宿主中加载了对应预设级技能的会话生效，包括内置和自定义 Preset。隐藏只影响模型发现和调用。宿主所有者可恢复历史软隐藏。新增技能限制在自定义 Preset 的「技能」分组配置。共用主目录的其他运行中 Profile 重启后会读取最新的共享环境设置。

### 工作区默认 Preset

环境管理的「工作区 Preset」分组按工作区设置一个默认 Preset（DSH 内置/插件 Preset，或自定义 Preset 的当前配置），
保存在 `$DSH_HOME/context-domains/state.json` 的 `workspacePresets`（workspaceId → 宿主注册的 presetId；状态文件 v8）。
DSH 首页复用或新建空白会话时会把 Preset 选回全局默认，本模块监听 `agent/created` 与 `agent-preset/selected`，
在首轮开始前调用宿主 `agentPresets.select` 把会话切到该工作区的默认 Preset：

- 只处理工作区配置了默认值的普通顶层空白会话；子会话、侧会话、已开始的会话不动。
- 明确指定了非全局默认 Preset 的会话（例如从 Preset 页启动）不覆盖；用户手动选其他 Preset 不抢。
- 首页每次复用空白会话都会再次纠正；在已设默认的工作区里手动选回全局默认（如标准模式）也会切回这里的默认，要换模式请选其他 Preset 或清除默认。
- `select` 失败（如 `agent-preset/locked`）只记日志，不阻断；没有默认值的工作区保持 DSH 全局默认。
- 宿主工作区服务或 Preset 清单不可读时，页面如实显示降级原因；接口为 `GET /agents/workspaces` 与 `POST /agents/workspace-preset`（错误码 `400`/`404`/`409`/`422`/`503`）。
- 自定义 Preset 的稳定宿主 ID 是 `hc-<逻辑id>`：把它设为工作区默认后，之后原地编辑该 Preset 不需要重设默认，新空白会话自动拿到最新内容。

#### 自定义 Preset 绑定工作区

主会话用途（含主会话与子会话兼用）的自定义 Preset 支持直接绑定工作区并针对工作区设置默认 Preset：

- **绑定关系**存在 `agents.json` 的 `definition.workspaceIds`（宿主工作区 ID 列表，最多 64 项，随 Preset 定义校验、自动保存与跨 Profile 复制），仅表示关联与启动预选；**默认关系**仍只有 `state.json.workspacePresets` 一份真源，两处不会互相覆盖。
- **Preset 编辑器 →「工作区」分组**（仅主会话用途显示）：勾选「绑定」随配置自动保存；「设为默认」开关即时调用 `POST /agents/workspace-preset` 设为 `hc-<id>` 或传 `null` 清除（清除后沿用 DSH 全局默认）。未保存或尚未注册可用的 Preset 暂时禁用默认开关并说明原因；绑定的工作区已从宿主移除时给出 `warn` 提示并可一键移除失效绑定；宿主工作区或 Preset 清单不可读时显示降级原因。
- **「我的 Preset」列表**：主会话行显示「绑定：… / 默认用于：…」摘要，行内「工作区」按钮打开「工作区绑定与默认」弹窗，统一勾选后点「保存」提交（先串行写默认变更，再按 `expectedRevision` 保存绑定；已成功部分在重试时不重复写入）。多个默认变更串行发送，避免并发触发 `state-store-busy` 文件锁冲突。
- **「新建会话」弹窗**：已绑定工作区的 Preset 默认切到「选择现有工作区」并预选第一个绑定工作区（选项标注「已绑定」），仍可切换其他工作区或改填绝对目录。点从 Preset 页启动的会话本身带明确非全局默认 `agentPreset`，不会被工作区默认自动切换覆盖。
- 校验与保存诊断：`workspaceIds` 非主会话用途会拒绝保存；保存/预览时若工作区列表不可读或包含已失效工作区 ID，返回 warning 诊断但不阻断保存。删除 Preset 仍会清理仍指向它的工作区默认；在「基本信息」取消主会话用途会同步清空 `workspaceIds`。

### 工具与来源

在「Preset → 环境管理」相应分组可按工具、插件行、MCP 服务器或上下文贡献搜索。工具行区分经审核可装配的
DSH 原生工具、由技能或委派设置派生的工具、可按名放行的 Profile 工具和仅供观察的工具。

- 宿主在已审核集合内且带原生允许名单（DSH 0.3.0-rc.4、0.4.0-rc.1）时，可额外装配 `present`、`ask_user_question`、`todo_write`、`web_search` 和 `web_fetch`。网页工具还依赖所用模型路由的网页服务。复制系统 Preset 时仍只提取基础只读工具。
- 同一宿主能力下，已配置且连接的 MCP 服务器所对应的 Profile 注册工具，以及各自第一方插件行已启用且在 Profile 注册的 `horon`、`design_library`、`agent_config`，可按工具名加入允许名单。`design_library` 可检索设计资料，也可创建、修改或删除用户资料。`agent_config` 可查看和预览 Preset，不写配置。`plugin_updater` 会修改插件安装，仅供观察。MCP 来源根据命名空间和服务器状态推定，第一方工具来源根据工具名和活动插件行推定。允许名单保留工具名，调用时由宿主将名称解析到该作用域的注册工具，并执行审批与沙箱策略。其他外部工具留在目录中供查看。
- 「运行检查」分别显示会话当前工具注册表和最近一次采集的模型步骤工具声明。步骤证据来自提示词组装和预处理事件，记录工具名及已识别的技能摘要、显式技能调用和 Horon 提醒来源。证据限于内存中的最近采集，无法证明模型请求已发出、工具已执行或某条内容送达模型。运行检查不返回提示词与消息正文；正文只在「查看组成」和「会话观测」里读取。
- 停用插件可能影响该插件已注册的工具、技能和上下文。技能保留名单控制模型能发现和调用的技能。Horon 工具允许名单、`horon-project` 技能可见性和记忆模块的提醒钩子各自由对应设置控制。

## 旧技能名单迁移

历史名单及会话绑定保存在共用 `$DSH_HOME` 的 `state.json` 中。已有绑定继续生效。可在自定义 Preset 编辑器的
「技能」分组复制历史名单的快照。已有会话同时受历史名单和 Preset 技能限制时，模型只能使用两份名单都允许、
该会话原本可用且未全局隐藏的技能。技能文件和用户手动调用资格保留。

宿主所有者可在旧会话的项目技能弹窗查看当前绑定，并同源确认解除。解除会重算当前宿主的在线遮罩，
可能扩大模型可发现和调用的技能范围。历史名单仍可复制到自定义 Preset。

## 自定义 Preset

DSH Profile 是当前 DSH 进程加载宿主与插件的运行环境，页面只读显示其名称。「我的 Preset」管理该环境中的自定义配置，
「DSH 系统与其它插件」列出宿主自带的 Preset 和 DSH 安装的其他插件所附带的 Preset，「定制」列出 dsh-harness 模块提供的 Preset，
例如 Archify 图谱和 Archify 问答。

在「DSH 系统与其它插件」和「定制」的「查看组成」中，可按用途展开插件分组，也可按包名、行 ID、用途或加载状态筛选。已验证的系统
Preset 支持提取只读工具、目录指令、时间和技能选项。副本可再设置自己的提示词、模型、工具和技能。
复制自定义 Preset 时使用当前配置，副本独立维护。

在「我的 Preset」中新建 Preset时，先选主会话、子会话或两者兼用。编辑器从「插件」开始，勾选已加载的插件来源会默认带入当前可纳入的关联技能与工具。插件行列出默认会带入的名称、工具权限以及仅供观察的能力。进入「技能」或「工具」可逐项取消，也可单独选择用户与项目技能、原生工具和已审核的 MCP 工具。取消插件来源会撤回关联能力，再勾选时恢复之前逐项选择。设置范围为本 Preset，Profile 中的插件和全局钩子由宿主管理。系统提示词、模型与上下文仍可在对应分组调整。系统提示词中的主要指令写任务目标和交付要求，补充指令写输出格式等追加要求。DSH 将它们与宿主身份、运行规则和工具说明等系统段一起传给模型。
「查看组成」与「会话观测」用同一个视图组件（`client/observe/ObserveView.tsx`）：系统提示词、自动注入提示词、用户消息、工具列表、MCP 列表、Skill 列表六个分区的菜单、页面和详情抽屉完全一致，另加「插件」（声明与加载状态，含停用行）和「子 Preset」两个分区。六个观测分区的数据取**该 Preset 最近一次发出过模型请求的会话**（`GET /agents/session-snapshot?presetId=&sessionId=`，仅宿主所有者），打开弹窗时读取一次，折叠口径与会话观测相同；归属按事件折叠出的当前预设判定。顶栏可切换同 Preset 的其他会话、做预设检查和刷新。不调用 `systemPrompt.assemble` 或 `acquireScope` 做静态模拟；没有发出过请求的会话时如实说明。

主会话可在指定工作区或绝对目录独立开启，首条消息由用户发送。子 Preset 在「子 Preset」分组中设置可见范围。全局向当前 Profile 内可使用委派的主会话开放，包括 standard 和自定义主 Preset。局部只向绑定的主 Preset 开放。自定义主按逻辑 ID 绑定，DSH 原生主按注册 ID 绑定。设置完成后，符合范围的在线主会话可通过 `preset_subagent` 列出职责并按 ID 启动。此入口与 DSH 默认 `subagent` 并存。宿主组合的允许名单仍生效，例如 DSH 0.3.0-rc.4 的默认 chat 仅开放网页工具。局部绑定只接受可用的主 Preset，外部组合可先开主会话验证。子会话由原生 spawn 受管，共用父的工作目录，拥有独立对话，子实例不能继续使用此入口。试跑选一个符合条件的在线空闲父会话，复制文本并在该会话中发送。

### 即时编辑与删除

每个 Preset 只有一份当前配置。编辑器自动提交有效修改；宿主在同一次请求中校验并更新 `hc-<逻辑id>`。`expectedRevision` 用于防止并发覆盖，不能用来切回旧配置。校验失败时保留原配置。

旧数据首次写入时会将整个 `agents.json` 转成格式 2，包括其他 Profile。已有生效配置时保留该配置，不带入未生效的改动和历史记录。旧归档项和只有草稿的项保留为可编辑配置，不会在升级时自动注册。若需保留原始数据，请在升级前备份。旧式固定委派仍在引用子 Preset 时，先在主 Preset 中解除引用，再编辑或删除子 Preset。

`rebind.ts` 在更新后将使用该 Preset 且尚未发送首轮消息的普通顶层会话切到新配置。已开始的会话由宿主锁定，不强制切换；子会话、侧会话不动。删除会移除配置并释放注册，不提供恢复入口。

### 在另一个 DSH Profile 中运行

在「我的 Preset」中选择「复制到 Profile」。宿主所有者可以从「环境管理 → DSH Profile」在同一个 `$DSH_HOME` 下创建新的 Web Profile，
也可以选择配置清单已包含 Web bundle 的现有 Profile。新建 Profile 时，Harness 使用 DSH 自带的 Web 模板，
将会话根目录设为 `$DSH_HOME/profiles/<name>/sessions`，同名 Profile 保留原配置。

目标需要安装与源环境相同代码构建的 dsh-harness 并单独启动。未发布改动在仓库根用 `pnpm -s release:pack` 打包，将下面的包路径替换成本次产物的绝对路径。

```bash
dsh plugin --profile audit add /absolute/path/to/dsh-harness.tgz
dsh --profile audit --host 127.0.0.1 --port 0 --no-open
```

使用目标 DSH 输出的浏览器入口登录。在目标「我的 Preset」中检查工具、技能和模型，按需重新绑定子 Preset，再发起主会话。副本在目标独立维护。

现有目标若也需要独立会话存储，在目标自己的 `cordis.patch.yml` 中设置 `session-persistence-jsonl` 行的 `config.root`，
使用目标独占的绝对目录并重启。DSH 的 Home 级 patch 和启动时的 `--patch` 可以覆盖此行。
同一 `$DSH_HOME` 仍共享 Home 级凭证、用户技能和插件的全局数据。Profile 提供宿主组合和可配置的会话存储隔离。
停用 `harness-context` 会隐藏驾驶舱「Preset」及其二级入口，并释放注册。

管理 API 继承 `auth: 'required'`，校验宿主的 owner Peer，并拒绝浏览器的异源写入。工作区通过宿主注册表验证。
自定义 Preset 只能装配审核过的原生能力，实际执行仍按宿主审批和沙箱策略。模型路由、技能可见性及工具快照
分别由预览与运行检查给出来源。模型工具 `agent_config` 的动作限制详见[实现和验收记录](../../docs/plan/agent-customization/README.md)。

| 方法 | `/context-domains/api/agents` 下的路径与用途 |
| --- | --- |
| GET | `/catalog` 查看可用能力，`/list` 和 `/detail` 读当前配置，`/profiles` 查看 Web Profile 及复制去向 |
| POST | `/create-profile` 创建 Web Profile 配置，`/copy-to-profile` 复制当前配置到目标 Profile |
| GET | `/sessions` 列出可检查会话，传 `child` 和 `version` 可筛出动态试跑可用的父会话。`/inspect` 按会话 ID 查看装配与运行证据 |
| POST | `/import` 从受支持的 DSH Preset 提取配置，`/preview` 查看摘要和诊断 |
| POST | `/save` 校验并即时应用，`/delete` 永久删除当前配置 |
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
| `POST /context-domains/api/preset-skills/toggle` | `{ name, enabled: true }`，同源所有者恢复历史软隐藏；新增隐藏返回 410 |
| `GET /context-domains/api/presets` | 返回历史名单列表。带 `sessionId` 附 `selected`；所有者带 `sessionId` 和 `binding=1` 查询该会话绑定 |
| `POST /context-domains/api/presets/save` | 返回 410，历史名单已退役 |
| `POST /context-domains/api/presets/delete` | 返回 410，历史名单已退役 |
| `POST /context-domains/api/session-preset` | 同源所有者用 `{ sessionId, presetId: "", expectedPresetId }` 解除绑定；绑定变化返回 409；新绑定返回 410 |
| `POST /context-domains/api/skill/read` | `{ name, cwd? }` → skill 正文（file / provider / disabled） |

### 会话观测（只读）

「选择会话」支持预设、类型、标题/ID/工作目录组合筛选。预设来自清单中的当前投影，冷会话缺投影时批量补读会话头并提示；没有记录的归「其它（无预设）」，同名预设补 ID 区分。主会话、子会话、侧会话、回溯会话独立分组，组内保留清单顺序。选中后可在清单内切换到父会话或直属子会话，即使二者预设不同；关联跳转只选中目标，清空搜索/不匹配的预设筛选并聚焦会话框、播报变化，仍需手动确认。「查看组成」只在当前 Preset 内切换，弹窗说明候选最多 20 个，跨预设关联请到「会话观测」。首次打开不默认选中，点「查看会话」才读取详情。

| 端点 | 说明 |
| --- | --- |
| `GET /context-domains/api/observe/sessions` | 会话清单（最多 300 条；已知未运行空白会话不列、运行中空白保留；冷会话缺 `sessionListMetadata` 时按最近活动核实，带模块内 LRU 缓存（默认 2000 条）与单次 400ms 时间预算/并发 4：「有轮次」永久缓存，「确认空白」有效期 30 秒（过期优先复核），读取失败缓存 10 分钟不重试（列出标 `blankReadFailed`），预算耗尽从未核实的照常列出并标 `blankUnverified` + `warnings`、过期没轮到的沿用旧结论）。仅宿主所有者 |
| `GET /context-domains/api/observe/session?sessionId=<id>` | 单会话六类当前生效内容折叠（系统提示词、自动注入提示词、用户消息、工具、MCP、Skill；含 `inheritedEventCount`）。仅宿主所有者；ID 非法 400、找不到 404 |
| `GET /context-domains/api/observe/preset?sessionId=<id>` | Preset 预设检查：初始预设（`headerPreset` 或首条选择事件）/当前记录预设/运行中实时挂载预设、首轮锁定状态、`agent-preset/selected` 时间线（上限 50 条并标首轮前后）、目标预设在宿主 `agentPresets` 的注册/默认/broken/声明行统计及在本模块 `agents.json` 的自定义版本核对（兼容 `hc-*-vN` 旧别名），结论写进 `findings`，降级原因写进 `reasons`（事件不可读退会话头时 `complete:false`）。仅宿主所有者；ID 非法 400、找不到 404 |

- 只读已提交事件，不调用 `systemPrompt.assemble`：优先 `sessionQuery.readSession`（退回 `agents.get(id).session.readEvents()`，
  `await` 兼容 0.3 同步与 0.4 Promise），清单优先 `sessionController.list`（退回 `sessionQuery.listSessions` + `readTitleSnapshots`，再退 `agents.list`）。
- 冷会话空白核实只走宿主 `sessionQuery`（优先 `observeSession(id, { projectionMode: 'none' })` 的 `data.readEvents` 分段早停找 `turn/start`），不落盘、不绕过服务读文件：进程内 LRU 缓存记住「有轮次」（单调、永久有效）与「确认空白」（仅冷会话有效，记核实时间 `checkedAt`，有效期 `CONFIRMED_BLANK_TTL_MS = 30_000` 即 **30 秒**；运行中/`agents.get` 有值/已知非空白元数据立即作废）：30 秒内命中直接复用；过期「确认空白」排在从未核实会话前面优先重读，仍在同一 `BLANK_VERIFY_BUDGET_MS = 400ms` 预算与并发 ≤4 内；重读后仍为空白刷新 `checkedAt`、有轮次改记单调 `true`。过期但预算没轮到（或重读失败）的沿用旧空白结论（不列、不计入未核实），从未核实而预算没轮到的照常列出并标 `blankUnverified`（warning 写明「缺元数据共 N、本次已核实 M、未核实 K」）。宿主清单自身缓存的 `sessionListMetadata.blank = true` 也可能是外部进程改盘后的旧快照：这类冷会话同样种入本模块的 30 秒 TTL 缓存参与过期重读（首次种入不重读、直接按宿主空白不列），避免宿主投影缓存陈旧把新轮次永久藏住。全程只用可注入 `options.now` 时钟，无真实定时器。**读取失败单独缓存**：`sessionHasTurn` 返回 `undefined`（日志损坏/格式报错等读不出来）时也写入同一 LRU 缓存并记时间（`setFailed`），有效期 `BLANK_READ_FAILED_TTL_MS = 600,000ms`（**10 分钟**，注释注明单位毫秒）内**不再重试**；到期重试排在队列**最后**（先核实从未核实项，再重试失败项）。读取失败的会话照常列出、单独标 `blankReadFailed: true`（不共用 `blankUnverified`、不计入未核实数），warning 单独写「有 N 个会话的日志读取失败，无法确认是否为空白，照常列出。」；只有读取失败、没有未核实时页面提示用 `StatusAlert` 的 `info` 档且**不带**「再次刷新会继续核实」（未核实项仍有「再次刷新会继续核实」）。页面提示「再次刷新会继续核实」。标题补读同样带 `TitleCache`（LRU 2000）与 200ms 预算。
- 系统段落来源只给命中前缀规则的标具体来源，认不出前缀标「来源未确认」。没有 `sections` 的旧格式 `system/message` 不再回退展示：清空已提交段、标未读全并在页面说明旧格式已忽略（历史会话文件保留）。`incomplete`（读取不完整）段不并入连续正文、不渲染正文块与段级按钮，由分区级 `IncompleteNote` 的 `reasons` 说明原因；工具/Skill 列表与 MCP 列表用设计库 `lay3b-auto-card-grid`「自适应卡片网」（`repeat(auto-fill, minmax(..., 1fr))` 等高卡片网格 `.cdx-so-tile-grid`，1px 边框、圆角、悬停抬起阴影、可键盘聚焦）：工具/Skill 卡片只列名字、点开原抽屉，MCP 卡片列服务器名+徽标、点开共享 Drawer 展示原细节；会话下拉选项末尾附工作目录最后一级目录名（无 `cwd` 不加），大会话详情骨架屏提示「事件很多的会话可能需要几秒」。
- **只滚右侧内容区**：`.cdx-so-root` 固定 `height: 100%; overflow: hidden`（不再是滚动容器），标题与说明、会话选择工具条、清单路径行、会话信息卡一直固定可见；左侧 6 项分区导航不滚；只有右侧当前分区的内容滚动区 `.cdx-so-pane-scroll`（在 `<section class="cdx-so-pane">` 内）自己 `overflow-y: auto` 并隐藏原生滚动条（`scrollbar-width: none` + `::-webkit-scrollbar` 隐藏）。窄屏下导航占顶部两行、右侧内容区占剩余高度（`grid-template-rows: auto minmax(0,1fr)`）。
- **系统提示词与自动注入连续正文 + `§` 段标题说明气泡（v5）**：系统提示词分区把非 `empty`/`incomplete` 段正文按 `order` 用单个 `\n` 拼成一整篇连续正文（`.cdx-so-flow`，`white-space: pre-wrap`，无框；上方保留标题计数、`复制全部`（只用生效段原文拼接，不混入段前符号）及 退役/截断两条聚合提示），退役段 `.cdx-so-seg-retired` 用 `--text-3` 灰色 + 删除线。自动注入分区连成一整篇连续正文，每条 `formatDate(time)`（无时间写「时间未记录」）+ `\n` + 原文。正文 `.cdx-so-seg` 无 hover 下划线与 `data-tip`/`title`；每段正文最前放 18px 带圈 `§` 符号（`ObserveExplainBubble.tsx` 的 `SegmentExplain`，`role="button"` + `tabIndex={0}`、非问号、`aria-label` 为该段标题、`aria-haspopup="dialog"` + `aria-expanded`），采用设计库 `dmw6udp7ku4pt`「说明气泡」：白底 `var(--bg-elev)`、1px `var(--border)` 边框、`var(--r-md)` 圆角、`var(--shadow)` 阴影、宽 212px（`min(13.25rem, calc(100vw - 1.5rem))`）、文字 `var(--fs-2xs)`、下方 8px（上方放不下翻上方）弹出 `role="dialog"` 小气泡与 9px 旋转 45° 箭头，悬停/聚焦显示、移开/失焦收起、点击钉住切换、点外部/Esc 关闭，打开动画 `el.animate` 0.18s ease-out（`prefers-reduced-motion: reduce` 无动画）。
- **第 6 个分区「用户消息」**（`src/host/observe/fold-user-messages.ts`）：单独折叠投递给模型的用户消息与任务提示词（archify 每张图的建模要求就走这条，不在系统提示词里），与「自动注入提示词」严格互斥——`source` 存在且 `source.kind !== 'user'` 归注入分区，`source` 缺省（持久化 v4 日志常见）或 `source.kind === 'user'` 归本分区，同一条消息不会两边都算；缺 `role` 按 user 处理，`data.message` 嵌套与 `data` 平铺两种形状都读。每条带序号、时间（`formatDate`）、来源（`sourceKind`：`user` =「用户输入」、`unlabeled` =「任务输入」）、轮次（`data.turn` 优先，否则按折叠事件里此前 `turn/start` 条数推定）、字节数、`truncated` 与单条复制，顶部另有「复制全部」；正文用 `.cdx-so-flow` 连续排版（无折叠框、无 `data-tip`），256 KiB 截断与其它分区同口径。`role` 不是 user、或 `content` 既不是数组也不是字符串的计入 `unrecognizedCount` 并标 `complete: false` + `reasons`，不静默吞掉。
- **工具与 Skill 详情抽屉**：工具列表和 Skill 列表卡片都只显示名字（自适应卡片网 `.cdx-so-tile` `role="button"` 可聚焦，保留过滤输入框、顶部统计/说明与 `IncompleteNote`），点击卡片打开同一个共享 `Drawer`（右侧、`width="lg"` 560px，标题为工具名/技能名，Esc/遮罩/关闭按钮关闭并把焦点还给触发元素）。工具抽屉顶部「描述」、下面「参数 JSON Schema」（均 `PreBlock` 带复制）加 `TruncatedNote` 与 MCP 服务器信息（含前缀推定提示）。Skill 抽屉顶部「触发内容」（会话 `skill-catalog` 的 `description`，宿主 `whenToUse` 非空且不同时附上，加「已调用 n 次」徽标），下面按需请求 `GET /context-domains/api/observe/skill?name=&cwd=`（`meta?.cwd ?? summary?.cwd`）加载宿主 `skills.get` 的完整 `content`（与 `POST /skill/read` 共用 `src/host/skill-content.ts` 的解析：合并目录 preset `scopes` 找条目、读磁盘 `SKILL.md`、按 `skills` preset scope 调 `skills.get` 兜底；`PreBlock` 可复制，带 loading 骨架、`available:false`/请求错误原因与「重试」按钮）。
- **v5 滚动进度细轨（无节点）与 MCP 卡片抽屉**：`ObserveRail.tsx`（`ObservePaneBody`）只渲染 `.cdx-so-pane-scroll`（独立滚动、隐藏原生滚动条、支持上下键/PageUp/PageDown）与右侧 `.cdx-so-rail`（4px `var(--border)` 底轨 + `var(--accent)` 填充，高度按 `scrollTop / (scrollHeight - clientHeight)` 0–100% 进度填充、0.16s ease-out，`prefers-reduced-motion` 关过渡），圆球节点、脉冲、`rail-state.ts` 与旧 `ObserveTip.tsx`（`dmw7y89qghvh3`）均已删除。MCP 列表卡片（`role=list` / `role=listitem` + `.cdx-so-tile`）只列服务器名与声明工具数/名称依据/宿主当前状态徽标（列表区无 `Fold` 折叠框），点击卡片打开共享 `Drawer` 的 `McpServerDetailDrawer`（`ObserveDetailDrawer.tsx`）展示名称依据、此会话声明的工具名列表、`mcp:{server}` 段落 `PreBlock` 与截断提示、资源服务器归属及宿主当前状态；资源服务器那一节（含 `mcp-resource-servers` 原文 `Fold`）与降级提示、`IncompleteNote`、空态保留。
- 认不出的形状不静默：段落 `contentIndex` 越界/取不到正文块标 `incomplete`（「读取不完整」而非「空文本」）；非 user 注入 `source.kind` 非字符串或 `content` 非数组/字符串计入 `unrecognizedCount`，对应分区 `complete: false` + `reasons` 并在页面 `StatusAlert` 显示。
  单条正文 256 KiB 截断（`truncated: true`，`bytes` 保留原大小），页面说明「模型收到的原文更长」。
- 会话分类只看 `origin`：`subagent` 子会话、`side` 侧会话、`rewind` 回溯会话，其余（含 `isSeeded` 分叉继承会话）标主会话并单独显示 `isSeeded`；`parentSession` 不单独作为子会话判据。
- 与「Preset → 提示词注入」不同：本页可观测未运行但已落盘的会话，注入按时间升序把全部正文连成连续流（分类条数另给 `groupMessageCounts`），工具取最后一次 `request/header`；
  MCP 服务器名依据分三种（`nameBasis`：`mcpManager` 反查 / 工具名 `__` 前缀推定 / 来自 `mcp:` 段落名或资源服务器列表），只有「工具名前缀推定」标「按名称推定」。

响应一律 `{ ok: true, value }` / `{ ok: false, error: { code, message } }`；
错误码：`bad-request`、`not-found`、`skill-preset-retired`、`preset-skill-hide-retired`、`legacy-binding-changed`、`skill-not-found`、`skill-unreadable`、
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
| `SkillsPage.tsx` | 「环境管理」页：状态、请求与布局（`Input` 搜索、`EmptyState`、`Skeleton`、`StatusAlert`） |
| `SkillPresetManagerPage.tsx` | 「旧技能名单迁移」入口 |
| `agents/` | 「Preset」页，包含即时编辑、删除、启动和运行检查 |
| `skills-sections.tsx` | 四段列表（用户 / 插件 / 预设 / 项目级）：`Badge` / `Button` / `Select` / `Switch` |
| `skills-controls.tsx` | 页头压缩计数器（`IconButton`）与级别筛选（`Chip`） |
| `styles.ts` | **只留布局与业务类**（`.cdx-*`）；颜色全走角色变量，无 `--dsw-alias-*`、无 hex |
| `kit/` | 入口级常驻贡献：`SkillDock.tsx`（会话头技能弹层）、`SkillReaderModal.tsx`（阅读弹层）、`focus.ts`（弹层焦点圈定）、`markdown.ts`、`types.ts` |
| `LegacySkillBinding.tsx` | 项目技能弹窗内查看与确认解除历史绑定 |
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
