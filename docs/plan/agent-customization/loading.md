# DSH 如何装配一个 Agent

本文解释本仓接入 DSH Web 时实际依赖的机制。[实测](evidence/README.md)覆盖两个发行版。以下路径在各自安装目录的 `node_modules/@deepseek-ai/` 下。函数名用于跨版本检索，行号按干净的 0.3.0-rc.4。未经探针覆盖的行为来自源码阅读。

## 一次创建经过哪些对象

```mermaid
sequenceDiagram
    participant L as Profile 与 Loader
    participant R as agentPresets
    participant C as 会话控制器
    participant A as Agent
    participant P as 模型步骤
    L->>R: 声明行或宿主插件 register
    R->>R: 激活插件树并记录诊断
    C->>R: resolve 指定 ID 或默认值
    C->>A: create，设置会话元数据
    A->>R: setup 中 mount 绑定代际
    A->>A: enter 后串行等待 agent/created
    A->>P: 用户提交后读取模型并捕获工具
    P->>P: assemble，pre-step，刷新上下文，提交更新
```

### 1. 找到宿主行

`dsh/lib/profile-boot-*.js` 的 prepareProfile 为 Loader 准备根 URL，可能重写空入口 cordis.yml。runProfile 初始化插件解析、参数与 Loader。检查 `dsh-app-boot/lib/index.js` 的 readProfilePatches、applyPatches。按次序读取 package.json 的 dsh.profile.bundles、profile 补丁、home 补丁、多份启动补丁，另有条件性的遥测覆盖。同一行 ID 指定 config 时整字段替换。insert 可在目标组插入行。

```bash
# base 指向隔离安装目录的 node_modules/@deepseek-ai
lab=$(mktemp -d)
mkdir "$lab/user" "$lab/data"
env -i PATH="$PATH" HOME="$lab/user" DSH_HOME="$lab/data" DSH_TELEMETRY_DISABLED=1 \
  node "$base/dsh/lib/bin.js" web --dump-config > "$lab/web.yml"
```

Web 默认将 base 和 web-app 组合。比较 `dsh-web-app/cordis.patch.yml` 和 `presets/standard.patch.yml`，宿主关闭多项工具与 agent-instructions，再在 standard 内装入。working-directory-context、技能注册服务等仍可来自宿主。dump 可能保留条件表达式。看插件是否激活还要读运行状态。Harness 只需已有 bundle 中的 harness-context 行，不为每份 Agent 写一份 profile。

### Profile 的会话目录和 Preset 存储

启动参数 `--profile` 决定该进程加载的宿主配置。新建 Web Profile 默认写入独立的会话目录，最终值仍由宿主补丁决定。要在目标 Profile 中使用副本，需把同一份本地新构建的 dsh-harness 安装到目标，独立启动，再在目标 Web 页面预览、启用和创建会话。操作见[页面说明](ui.md#在另一个-profile-启动会话)。

`$DSH_HOME/context-domains/agents.json` 在 Profile 间共享文件，草稿和已注册版本按 Profile 分开读取。每个进程恢复本 Profile 的历史版本。复制只写目标草稿，源版本、主子引用和会话均留在原位置。会话冷恢复要求正确的 Profile、正确的会话存储目录和对应版本的注册同时可用。

### 2. 解析、激活与绑定

- `dsh-agent-preset/lib/index.js` 的声明行把 config 传给 agentPresets.register。外层行 id 是补丁地址，config.id 写入会话。声明字段只有 id、name、description、order、plugins。注册表不扫描目录，不替动态声明写盘。
- `dsh-agent-preset-registry/lib/types/index.js` 的 register、diagnostic、auditRows、retain、join、bind、collect 分管注册、激活审计和代际引用。重复 ID 可抛错。无效插件树也可能留下 broken 记录。pending 需要等宿主 Loader 完成后重审，避免在 Loader 等待的 apply 中反向 await list 或 resolve。声明存在、条件成立、服务就绪、可实际绑定分别核查。
- 插件注册沿作用域链可见。服务的隔离另由 Cordis realm 决定。提供者和消费者如需私有服务，放同一个 cordis:group 并配置 isolate。普通 agent.ctx.get 可能读到宿主实例。查保留组合内的服务用 serviceFor。检查泄漏和缺服务的诊断。
- 内置列表、故障和声明用 list、readDocument、compositionInventory。在线实例用 inspectCompositions(agent.ctx)，可见对应代际的活动模块。不要把 YAML、配置值或模块绝对路径原样返回给客户端。注销会退役，使用中的代际等最后引用释放。进程退出后没有这种保留。

### 3. 建主会话、切换及恢复

`dsh-api-session-controller/lib/index.js` 的 create、composeAgent、createAgent、resumeObserved 处理工作区和已有会话。cwd 和 workspaceId 互斥。传 sessionId 可能复用会话。无 registry 时路径可能只安装模型选择。创建前检查服务和定义，之后核对返回 ID 与在线组合。工作区附着报错也可能已有 sessionId。

`dsh-agent-loop/lib/index.js` 约 1429 行先做 setup 与 commit，再 enter、announce。监听器抛错会拒绝创建。`dsh-agent/lib/index.js` 的 announce 带 source 和 signal，区分启动、恢复、清理与压缩。重入时释放旧订阅。

`dsh-agent-preset-registry/lib/index.js` 的 selectable 投影折叠 header 和后续 agent-preset/selected。已有记录且在该 preset 下运行过，或当前轮未结束，select 返回 agent-preset/locked。无记录的导入会话可能仍可选。切换会重新绑定、更新工具和事件，不再创建 Agent。selected 是事后通知。普通会话冷恢复按投影 ID 找当前定义，缺失可能包装为 gateway/internal。活实例、冷日志、当前定义要分别查。

## 哪一步能改什么

| 来源 | 生效时机与观测方法 | 限制 |
| --- | --- | --- |
| 模型 | `dsh-agent/lib/types/model-selection.js` current 取 pending、lastUsed、默认值。select 写会话选择 | 调用方校验路由。Web controller 的 selectModel 还调用 agentDefaultModel.saveSelection，会影响后续会话 |
| 工具 | `dsh-tools/lib/index.js` 及 `dsh-tool-registry-native/lib/index.js` 的 get、getAll 读取最近的根注册表。native allow 缺省与空数组语义不同 | allow 过滤本层和继承项，空数组全关。restrict 只收窄继承项，allow 要求已知继承名，deny 可预先写未知名。两者都不能点名 run_code。PTC 要单独解释程序入口 |
| 指令与事实 | `dsh-persona` 注册前后缀。`dsh-system-prompt` 同名近作用域优先，同层后注册优先。先按 order 再按名字排序 | complete 能替代其他段。关闭 includeRuntimeContext 仅抑制可选动态项。required、工具、历史和后续消息仍可能存在。未知插值变量可导致组装失败 |
| 本地规则 | `dsh-agent-instructions/lib/index.js` 的 compose 和 pre-step 合成用户与项目指令，按目录、候选文件和预算处理，工具访问也会触发刷新 | 关闭该 preset 行无法撤回历史。用户和项目两条链不能凭一个开关承诺独立过滤 |
| 技能 | `dsh-skill-filesystem` 决定根，`dsh-skill` 合并作用域，`dsh-tool-skill` 生成目录并处理调用，依赖 cwd 和执行宿主 | excludedSkills 还影响显式调用处理。与本仓只改 modelInvocable 的遮罩不同。目录不完整时不能判作空 |
| 记忆与压缩 | 本仓 memory 在 pre-step 添加消息，context-domains 的 compaction.ts 调模型压力线。standard 的隔离组提供压缩服务 | 禁用可选动态上下文不会移除记忆钩子。缺压缩提供者时不能声称预算有效 |

在 `dsh-agent-loop/lib/index.js` 约 710、858、1011 行，preStep 先取 model.current，再 ToolStep.capture 和 systemPrompt.assemble，然后 agent/pre-step 处理待入列消息。agent/request 不允许换掉已固定的模型或推理强度。请求准备后 refreshContext 刷新动态事实，systemUpdates 追加变化，压缩后重建系统头。同一步重试复用已捕获的组装。既有消息仍在历史中。预览、当前可见工具、上次请求、模型实际计费用量不能互相代替。

## 主代理如何调用子代理

1. `dsh-tool-subagent/lib/index.js` 的 SubagentPresetSelection 先检查配置，再发布工具 schema。allowedAgentPresets 为非空无重复枚举。agentPreset 指定默认值。仅配枚举仍可省略参数继承父代。工具接收 agent_preset，服务接收 agentPreset。服务不会执行某个工具实例的选择规则。
2. `dsh-subagent/lib/index.js` 的 startActivation 需要存活父实例。子级按父当前工作目录启动。显式 spawn 选择当前可解析定义，省略则继承父的活跃代际。fork 取到最后一个 turn/end 的已完成历史，当前轮和后续消息不在快照里。fork 不能另选 preset。冷恢复读子自己的选择和模型记录。
3. 默认继承模型与输出限制，路由变化时重新核对推理等级。工具的 agentOptions 对整个实例生效。开启 modelSelection 后显式选择受宿主 allowedRoutes 约束，满足条件时还会应用 defaultRoute。modelDiscovery 只做发现。参考工具的 settingsDefaultRoute 和 requestedAgentOptions。
4. `dsh-subagent/lib/index.js` 约 381 至 417 行捕获父显式沙箱覆盖，按条件复制 auto 或 danger-full-access 身份，有审批服务时写入 never。一次批准不复制。需要交互批准的操作会被拒绝。不能从“子”字推断只读。深度按父级深度递增，与上限比较。另有 fork、workflow 和其他工具可能启动子级。
5. 受管子级由原生服务跟踪、交付和清理。脚本自行 agents.create 标 origin 没有这条链路。市场中常见的覆盖宿主方法有全局副作用，详见[样本取舍](market.md)。
