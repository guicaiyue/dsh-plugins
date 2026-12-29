# Agent 定义与运行时实现契约

> 历史资料：涉及草稿、启用、归档和回档的方案及旧接口脚本仅对应当时的实现。当前接口见[模块说明](../../../modules/context-domains/README.md#自定义-preset)，即时编辑验收使用 `inplace-update.mjs`。

本篇是开发提案。对应的实际 DSH 能力和版本差异见[加载顺序](loading.md)。所有路径除特别说明外相对 `modules/context-domains/`。

## 1. 组件边界

先修订模块 AGENTS.md 第 2 条和 README 的职责说明，明确允许新增声明式 Agent 配置、原生 preset 装配与作用域观测。保留禁止工具拦截和旧“域”模型的规则。宿主代码或 module.json 改动后重启隔离 DSH。保持单文件不超过 400 行。

| 拟新增位置 | 输入、输出与责任 |
| --- | --- |
| src/shared/agents/{types,validation}.ts | 可序列化契约、字段路径、纯校验器。浏览器与宿主共用，不引 Node 依赖 |
| src/host/agents/catalog.ts | 读取宿主版本、服务能力、活动模型、路由授权、工具提供者、技能来源及目录完整性。输出带来源的安全字段 |
| src/host/agents/compiler.ts | 纯函数 compile(definition, capabilities, dependencies)，输出固定插件行、运行参数、预期清单、诊断。禁止 IO |
| src/host/agents/{store,registry}.ts | 原子写、乐观锁、发布队列、注册句柄、故障恢复和撤销 |
| src/host/agents/{launch,bindings,inspect}.ts | 发起主会话、原生试跑、作用域绑定、实例证据。只操作识别为本模块版本的实例 |
| src/host/http/agents.ts、src/host/agents/tool.ts | HTTP 与模型工具适配同一服务。认证、限长、错误脱敏 |
| src/client/agents/ | 列表、编辑器、检查器、差异、启动对话框。组件与状态见 [UI](ui.md) |

入口沿用 runtime.ts。通过 ctx.inject 动态接入可选服务。宿主缺少 agentPresets 时保留技能功能和草稿编辑，禁用启用与启动并注明缺哪个服务。依赖只走共享库和 DSH 公开服务，不 import archify、memory 或 shell 的源码。

## 2. 持久化与最小完整样例

沿用 `$DSH_HOME/context-domains/`，新增 `agents.json`。现有 state.json（2026-12-29 起 v8，新增 `workspacePresets` 字段）、sessionPresets 和旧接口都不迁移。按 profile 名分区以免误装到其他宿主环境。每个定义有不可变逻辑 ID、可变草稿和按序号只增的已启用快照。以下为编辑器提交的子代理定义。

```json
{
  "id": "review",
  "name": "代码评审",
  "description": "检查给定变更，按严重度报告问题与依据。",
  "usage": ["child"],
  "persona": {"prefix": "独立审阅变更，引用文件与行号。", "suffix": ""},
  "model": {"mode": "inherit"},
  "context": {"instructions": true, "time": false, "optionalRuntime": true},
  "tools": ["read", "glob", "grep"],
  "skills": {"mode": "off"},
  "delegation": {"mode": "off"},
  "childScope": {"mode": "local", "parents": ["dsh:standard", "custom:developer"]}
}
```

主定义用不同 id、name、persona，usage 改为 ["primary"]，移除 childScope。以下 delegation 配置编译为 DSH 默认子代理入口。

```json
{
  "mode": "native",
  "maxDepth": 1
}
```

| 字段 | 约束及默认行为 |
| --- | --- |
| id、name、description | id 按小写 kebab-case，1 至 48 字符，首次保存后冻结。显示名去首尾空白后 1 至 64 字符，允许中文。说明最多 500 字符，重名展示 id |
| usage | primary、child 的非空无重复集合。同时选择时按启动方式解释 inherit。用途只在 Harness 入口校验 |
| persona | prefix 必填，suffix 可空，合计不超过 16 KiB UTF-8。默认普通段，complete=false。仅开放已核实的 model、provider 模板变量，未知插值阻止启用 |
| model | inherit 为主会话当前宿主默认或子级继承父路由。fixed 要求 provider 和 model 同时存在，effort 可省略。禁用无来源的自由文本路由 |
| context | instructions 控制本组合的 agent-instructions 行，time 控制 time-context 行。optionalRuntime 控制 persona.includeRuntimeContext。必需项、其他注入与历史明确列出 |
| tools | 原生工具名去重集合。空数组合法。仅接受 catalog 中有审核映射的名字。skill 和委派入口由对应配置派生 |
| skills | off 不装工具与文件来源。all 跟随已启用来源。pick 带 keep 数组，空数组表示模型目录全隐藏。引用现有技能预设时复制 keep 快照，记录来源 ID 和摘要，后续同步要确认 |
| delegation | off 不装配默认子代理。native 装配 DSH 默认 spawn。历史 spawn 保留非空固定引用和名单内的默认版本。装配深度为 1 |
| childScope | 可选。global 向当前 Profile 支持委派的主会话开放，local 通过 `dsh:<注册 ID>` 和 `custom:<逻辑 ID>` 绑定指定主 Preset。缺省兼容历史固定引用 |
| plugins | 当前 Profile 的已选插件行、来源状态和所选技能、工具名称。旧定义可以省略此字段 |

长度和上限属于产品建议，非 DSH 限制。禁止无法识别的字段、重复键歧义、路径作为 ID、模块名、插件源码、原始 YAML 和可执行表达式。指令只作文本传递，不能拼到配置源码。禁止从内置 preset 无审查复制条件代码。

### 文件与并发

- 文件根为 schemaVersion=1、revision、profiles。每个 profile 存 entries、pending。entry 保存 id、revision、draft、activeVersion、versions、archived。每个版本保存 definition、编译器版本、宿主版本、依赖引用、编译所需的受控选项、摘要、时间和创建来源。不写凭证和会话正文。升级编译器时保留旧映射或报告不兼容。
- 写操作要求 expectedRevision。新建为 0，更新比较 entry.revision。进程内串行化，跨进程用独占文件锁包住重读、比较和 kernel 原子替换，文件模式 0600。锁占用返回忙。排查遗留锁时，先让共用该 DSH 主目录的进程停止写入，读取 `agents.json.lock` 或 `state.json.lock` 记录的 PID，确认对应写入进程已退出，再移除相应锁文件并重试。坏文件留证，未来 schema 只读。
- 草稿可保存未完成字段，仍要满足结构、体积和安全约束。编辑不触发注册。预览无写盘、无真实 Agent、无模型调用。预览摘要覆盖规范化定义、依赖版本和能力快照。启用前重新编译，摘要变化返回 409，要求复核。
- 持久化 ID 形如 hc-review-v1，版本号单调分配，失败版本也不复用。外部同名冲突拒绝。注册表中旧版本显示“代码评审 · v1 · 子用途”，便于识别。预设更新不自动改写引用方。

### Profile 与环境状态

- `profiles.ts` 通过当前宿主的 Profile 上下文定位 `$DSH_HOME/profiles`，只发现配置声明含 DSH Web bundle 的目录。创建用 DSH 自带的 Web 初始化器，写默认独立会话目录，拒绝保留名、非法名及已有目录。页面不启动或切换 DSH 进程。
- 跨 Profile 复制在同一份 `agents.json` 锁内读取源 revision，写入独立目标草稿并记录来源。复制草稿或指定版本的定义，不复制版本记录、注册、会话、插件安装和凭证。子角色恢复为局部且未绑定，旧委派名单清空。目标 Profile 重新确认来源，预览并注册自己的版本。
- `state.json` 共享用户技能停用记录、压缩预算和旧技能限制等状态。写入走独占锁、锁内重读与原子替换。配置文件变更后，仍在运行的其他 Profile 需要重启以读取共享状态。技能启停还会移动共享目录，插件启停则由 DSH 写当前 Profile。
- 旧名单和会话绑定仍读取。旧名单新增、编辑、删除，以及建立新历史绑定的请求返回 410。宿主所有者可同源解除旧绑定，请求须带当前绑定 ID，锁内比对失败返回 409。全局预设技能软隐藏同样只允许恢复历史限制。

## 3. 编译规则

| 选择 | 输出 | 失败处理 |
| --- | --- | --- |
| 身份 | @deepseek-ai/dsh-persona 的 prefix、suffix、includeRuntimeContext | 未解析变量定位到指令字段。按段说明继承影响 |
| 目录指令与时间 | dsh-agent-instructions 配 maxBytes=65536，按需加 dsh-time-context | 缺少支持时阻止相应选项。cwd 未知时规则来源显示启动后确定 |
| 原生工具 | 始终装 dsh-tool-registry-native，显式 allow 包含用户工具与派生入口。按需加 dsh-tool-fs，显式写 read、readImage、write、edit、applyPatch。搜索装 dsh-tool-fs-search，显式 sampleOverCapGlobResults=false | 只开 read 时其他四项均 false。shell 按平台仅挂 bash 或 pwsh，提示其写能力。未知工具、PTC 或多个根注册表不自动转换 |
| Skill | all 和 pick 加 dsh-tool-skill 及 dsh-skill-filesystem。packaged 来源须在当前宿主可用。pick 复用本仓 agent scope 遮罩 | 显示缺失、同名胜者变化、目录不全。全局隐藏始终有效。避免搬文件、关插件或改写全局 skill |
| 压缩 | 复用本版本 standard 已验证的 compaction 隔离组结构，按映射写明提供者、消费者和 isolate。核对现有预算接管结果 | 引擎未就绪显示未验证。不要在页面提供伪独立阈值 |
| 默认委派 | native 挂 dsh-tool-subagent，配置 spawn 和深度 1。历史 spawn 继续使用固定 agentPreset 和 allowedAgentPresets | 固定引用所需版本注册失败时，其父版本不可从 Harness 入口启动 |
| 动态委派 | 作用域内注册 `preset_subagent`，按当前启用且注册就绪的子版本列表和职责调用 DSH 管理的 spawn | 原生默认 `subagent` 保留。父子各自有作用域，继续委派、越权目标与过期版本在调用点拒绝 |

### 动态委派的授权

`preset_subagent` 从真实工具调用上下文取得父实例，同时核对其在线身份、宿主当前组合 ID、父关系与深度。全局候选、局部绑定和原生后端能力在每次调用时决议。只允许已启用、未归档且注册就绪的子版本，选择后复核版本与父组合。宿主执行原生工具管道和启动管理，接收原取消信号，子级使用父目录和继承模型，不接受模型、目录或提供者参数。自定义主组合额外放行这个工具名，在线实例通过原生作用域限制排除继承的同名工具。动态入口仍核对本模块登记的定义身份。外部主组合保留宿主根工具表，例如 rc.4 默认 chat 的网页工具允许名单。老固定引用对指定历史版本继续有效。其他已配置入口、审批和沙箱由宿主负责。

### 模型与子代理参数

主会话通过 controller.create 创建全新会话，不传复用 ID。固定模型须先验证候选、推理等级和 llm.resolveCallConfig，再在发送首条消息前用 agent.model.select 做会话选择，读回 current。禁止调用会保存全局默认的 controller.selectModel。恢复尊重会话已有选择，检查器显示与模板的差异。DSH 原生入口直接选同一 preset 可能绕开 Harness 启动参数，要标注适用入口。

一个委派工具实例只有一份 agentOptions。第一期同一名单要求全部子项的路由策略完全一致。全部继承时省略 agentOptions。全部固定且相同时才写 provider、model、reasoningEffort。混合路由在名单行报错，提示拆分主配置或统一路由。固定子模型同时满足宿主授权和提供者校验才开放。关闭模型自选与发现，不能通过 agentOptions 擅自扩大授权。宿主路由变化后重验，无法保证持续授权时只开放继承。运行时以子实例 current 为准。

### Skill 遮罩的作用域

解析会话的当前 preset ID 得版本。模板 pick 与会话 keep 同时存在时取交集，再减去全局隐藏项。all 表示不额外收缩，off 不创建技能工具。不要向旧 sessionPresets 写入模板 ID。按同一个 masker 队列先撤旧 stub，再查真实胜者，算差集后重挂。检查 session ID、当前版本和本次计算序号，丢弃迟到结果。

在 agent/created 等待首次绑定，接管已存活实例。切换后监听 agent-preset/selected 重新计算，脱离本模块时仅撤模板限制。首步前验证版本、目录与完成状态，覆盖切换后立即发送的竞态。目录或执行宿主变更引发重算。不能证明 pick 在首次目录发布前收敛时，阻止该能力启用并告知原因，禁止先发送未过滤目录。测试不得把用户手动调用、直接文件读取和模型可见性混为一谈。

## 4. 注册与恢复

1. 保存 pending 意图和新版本号，按子依赖在前的顺序准备注册。保留旧 activeVersion。注册期间不持有文件锁等待 Loader。
2. 在注册前登记本版本运行绑定信息，防止原生入口先创建。用 agentPresets.register 收集专属 disposer。宿主启动时只注册，等 Loader 就绪后再检查 resolve、broken、组合缺项和服务泄漏。新注册可能已在原生界面出现，跨注册表与磁盘不具有原子性。
3. 成功后加锁复核 pending、依赖与 revision，原子提交版本并切换 activeVersion。提交失败只释放本次新句柄并清除本次意图，旧版本继续工作。进程崩溃重启时仅重建已提交版本，未完成的意图记为失败，保留草稿与诊断。
4. 同进程重载用 ctx.effect 释放监听器、临时遮罩和本模块句柄。重启时装回已提交历史版本，包括归档项，恢复优先于新启动。某版失效只阻断相关版本，不能自动降到 standard。服务缺失、重加载中和永久故障要分开显示。
5. 回退将旧内容复制为草稿，重新审查后生成新版本。删除只适用于从未启用的草稿。已启用项可归档，不再接受 Harness 新启动和新引用。现有活会话、旧引用和原生 DSH 选择器仍可使用已注册定义。归档不是撤销授权。没有证明历史无引用前不物理删除。

## 5. HTTP 与 Agent 入口

路径相对 `/context-domains/api/agents`，加入现有 http/router.ts 的 handlers，继承同源认证与 fail-closed。沿用 ok/value 或 ok/error.code、message。建议 value 内 diagnostics 每项含 severity、code、path、message、remedy、source。错误保持原信封，冲突后由客户端重读。所有新端点和页面补契约清单。

| 方法与后缀 | 参数 | 成功结果 |
| --- | --- | --- |
| GET /catalog | 可选工作区或已授权 sessionId | capabilities、完整性、模型选项、可映射工具、技能摘要、宿主 preset 安全摘要、受限原因 |
| GET /list、GET /detail | 后者传 id 与可选 version | 摘要列表，或 definition、revision、版本、引用方、诊断 |
| GET /profiles | 无 | 当前 Profile、可选 Web Profile 和已复制草稿的去向 |
| POST /create-profile | name | 配置完成的 Profile 名称 |
| POST /copy-to-profile | id、expectedRevision、targetProfile，可选 version | 目标 Profile、独立草稿 ID、revision、诊断 |
| POST /preview | definition、可选受控目录上下文 | digest、derivedTools、sources、dependencies、diff、diagnostics。不可解析项标 unknown |
| POST /save | definition、expectedRevision | id、revision、draft、diagnostics |
| POST /activate | id、expectedRevision、digest、requestId | version、presetId、revision、注册状态 |
| POST /archive、/restore、/delete | id、expectedRevision | 状态、引用报告或删除确认 |
| POST /launch | id、version、requestId、cwd 或 workspaceId | sessionId、presetId、绑定检查结果。只创建空会话 |
| GET /sessions | 可选 child 与 version | 缺省返回 Harness 会话。带子版本参数时筛选动态试跑可用的在线空闲父会话 |
| POST /try-child | parentSessionId、child、prompt、requestId。历史固定引用另传 parent | 校验后返回待用户发送的委派文本 |
| GET /inspect | sessionId | 当前实例、父关系、记录与装配 ID、版本、模型、工具、技能、来源、证据时间和缺失原因 |
| GET /prompts | presetId，可选 sessionId | 该 Preset 运行中会话已提交的系统提示词段落与请求前置消息（名称、来源、状态、字节数、正文；单条 16 KiB 截断） |

启动和试跑请求按调用身份、操作和 requestId 去重。同键不同内容拒绝。缓存进行中与已完成结果，异常中断后标记结果未知，先查会话再决定是否重试。工作区由宿主验证，禁止任意目录读取接口。拒绝异源写入。查看会话和试跑都要验证调用者有权访问该会话，不能仅凭传入 ID。无法确认访问边界时禁用。不得日志记录指令、提示、令牌、凭证或完整路径。

试跑核对父在线、空闲及当前授权后，返回供用户在该主会话中发送的文本。动态试跑同时附启用版本号，启动前版本更新会要求重新列出。HTTP 入口不执行工具。

`agent_config` 提供 list、describe、preview、save_draft。模型读取按真实调用者筛选带可见范围的子 Preset，仅列可见的当前启用版本。历史固定引用通过驾驶舱审查。工具只返回信息或可导入的草稿，保存与启用由拥有者操作。

错误映射建议为 400 无效输入，403 无权操作，404 找不到资源，409 revision/stale-preview/in-use，422 broken/unsupported/missing-dependency，503 host-unavailable。部分成功必须保留已创建的 ID 供恢复。启动后核对失败不发 prompt，不再自动创建。
