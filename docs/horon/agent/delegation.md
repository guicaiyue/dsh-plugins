---
paths:
  - modules/archify/src/host/runner.ts
  - docs/plan/agent-customization/evidence/probe.mjs
  - modules/context-domains/src/host/agents/children.ts
  - docs/plan/agent-customization/evidence/child-preset-spawn.mjs
  - libs/kernel/src/child-presets.ts
  - modules/context-domains/src/host/agents/child-seeds.ts
---

# 如何识别真正的主会话和受管子代理

## 概要

`runner.ts` 的 `openSession` 和 `openSubagentSession` 示范两条路径。普通会话走 `sessionController.create`；后台建图用 `agents.create` 标 origin 并挂 preset。仅写 origin 得不到委派、完成通知和后续通信。

[隔离探针](../../plan/agent-customization/evidence/README.md)调用委派工具定义和 `subagents.startActivation`，在 `agent/created` 读出装配后停止；rc.1/rc.4 结果相同。

- 主会话用 probe-main，只见 subagent；把 probe-child 传给普通 create 也可成功。标注子用途不能阻止其他入口创建主会话。
- spawn 工具默认 probe-child 加同名单；不填 agent_preset 得 probe-child，显式选 standard 报 INVALID_ARGS；直接调服务省略时继承父组合，显式选 probe-child 得 read 和 skill。
- fork 保留父组合，另指定 preset 报 UNSUPPORTED_CAPABILITY。探针用空会话，历史边界见[源码对照](../../plan/agent-customization/loading.md)。

## 用户路径与验收：原生委派选模型

驾驶舱 → Preset → 编辑主 Preset → 启用 DSH 默认子代理（或保留旧版固定委派）→「工具」勾选 `list_subagent_models` → 保存后新建会话。由 `tools` 名单驱动同一原生 spawn 插件的模型查询和选择，主代理可查路由并给 `subagent` 同传 `provider` 和 `model`，检查子会话实际模型，主模型不变。取消勾选只保留普通委派；未选择的旧配置不新增权限。关闭委派或复制时清掉该工具。授权与默认路由由宿主决定，独立的 `preset_subagent` 不变。见 `modules/context-domains/src/host/agents/compiler.ts` 与 `modules/context-domains/test/agents-backend.test.mjs`。

## 动态子 Preset

主会话作用域可注册 `preset_subagent`。从真实调用者定位在线主实例，按当前 Profile 启用版本与范围列出角色，以原生受管 spawn 启动。全局角色对可用主会话可见，局部仅对绑定的注册 ID 或逻辑 ID 可见，`agent_config` 读取同此范围。DSH 默认 `subagent` 与旧版固定引用走各自原生入口。子实例共用父目录、独立对话并继承父模型配置。约束只在 Harness 入口生效，原生选择器仍列历史版本。

跨 Profile 复制时清空旧委派配置，子用途副本默认只对重新绑定的主 Preset 可见；在目标选好父角色或改为全局后再启用。请求发送前拦截，模型请求为零。[复跑与边界](../../plan/agent-customization/evidence/README.md#动态子-preset-与原生-spawn)

## 设计系统子 Preset（所有主 agent 可委派）

与 Archify 内部组合不同，设计系统的 `design-system` 子 Preset 面向所有主会话开放。模块间不互相 import，跨模块通道放在 kernel：

1. **贡献桥**：`libs/kernel/src/child-presets.ts`（`@dsh-harness/kernel/host` 导出）按 `cordis.root` 存 `Map`（内存、不落盘），提供 `contributeChildPreset` / `listChildPresetContributions` / `onChildPresetContributions`。shell 宿主行 `modules/shell/src/host/design-agent.ts` 发布 `buildDesignChildDefinition()`（`usage:['child']`、`childScope:{mode:'global'}`、`model:{mode:'inherit'}`、`delegation:{mode:'off'}`），effect 卸载时撤回贡献。
2. **一次性补缺播种**：context-domains `child-seeds.ts` 在 `service.ts` 初始 `recover` 后与每次贡献变化时触发，仅当 `agents.json` 没有该业务 id 才走正式 `mutations.save()`（完整编译、allow 工具核对、`agentPresets.register` `hc-design-system`、`verifyAt`）；已存在则不动用户改动，本进程内成功播种后即使被删也不立即回塞，失败不记 `seeded` 可下轮重试。
3. **让主 agent 知道要委派**：只注册 preset 主 agent 不一定会主动 `preset_subagent list`。`design-agent.ts` 另注册 `systemPrompt.context`（名 `design-system:delegate-prototype`，`required:true`、`interpolate:false`），仅对真实 `agent`、header 无 `parentSession` 且非 `origin:'subagent'`/`delegationDepth>0`、非 `hc-design-system` 自身、且 `tools.getAll(agent)` 含 `preset_subagent` 的会话返回委派规则；子会话不注入防递归，`chat` 等白名单挡住 `preset_subagent` 的主组合不误报。提示词同时约束：**list 没有它时不重试不强 spawn、自己按 dsh-design 做**；**上一轮产物的局部微调不重派新子代理**（`preset_subagent spawn` 每次都是无历史 fresh 子会话）；spawn prompt 模板强制带至少 1 个已核实绝对源码路径。`dsh-design` skill 顶部也写同一委派流程。
4. **子代理边界与契约来源**：persona 要求先 `skill` 加载 `dsh-design`、用 `design_library` 的 `action="contracts"` 查组件 status/导出/propsDoc（不依赖 cwd 下的 monorepo 相对路径；`contracts.json` 的 planned 项 `export` 为 null，工具层保留契约行并标 `importable:false`）、再查资料库场景，交付「页面设计方案 + 组件原型代码」。类型别名不确定导出时让子代理写 `ComponentProps<typeof X>['prop']` 推导。默认在回执返回完整 TSX/CSS 不改业务源码，主 agent 指定目录时才写原型文件。`tools` 收口为 `read/read_image/glob/grep/write/edit/todo_write/design_library`，`skills` 为 `pick` 保留 `dsh-design`/`page-check`。

## 踩坑

- `allowedAgentPresets` 只约束这个工具实例；fork、workflow 或直接调服务有独立入口。测试要分别覆盖工具和服务。
- 读工具集合只约束原生工具表；操作权限另看审批与沙箱。
- 模型覆盖见 `runner.ts` 的 applyModel 调用，避免走保存全局默认的入口。
- `skills.mode:'pick'` 的 `keep` 名单里若某技能在目标 Profile 的 `$DSH_HOME/skills` 不存在（如隔离容器的 `page-check`），编译只给 warning 不报错，会话目录里只出现实际存在的 `dsh-design`。
- 子会话工作目录默认继承父会话，而不是用户当前打开的仓库目录（实测在 `/home/dev` 打开会话时，子代理也靠 `glob` 自己找到 `/workspace/.../contracts.json`）；给子代理的 prompt 尽量带上绝对源码路径。

## 关键变更

后台会话从侧栏隐藏见 `runner.ts:283-294`；此路径没有通用委派服务。
