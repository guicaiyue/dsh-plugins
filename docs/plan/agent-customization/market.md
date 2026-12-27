# DSH 自定义 Agent 市场调研

## 范围与证据

2026-12-26 以 DSH 0.3.0-rc.1 为基线。跨版本验证见[隔离探针](./evidence/README.md)。在临时 HOME 和 DSH_HOME 下调用本机 `node …/@deepseek-ai/dsh/lib/bin.js --version`、`--help`、`plugin --help`。该版 `dsh plugin` 是 profile 下的 pnpm 入口，没有市场检索子命令。`dsh-plugin-market/README.zh.md` 记载可选 Host 服务的只读 `plugin_market` 读取已配置索引，默认索引列表为空。

从 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 的本机缓存 `$DSH_HOME/dsh-market/catalog-served/v1/*.json` 的 `data.plugins` 选取样本。该社区目录内 `data.updated` 为 2026-12-25，`data.count` 为 17,549。用官方 `dsh-plugin-market-index/lib/index.js` 的 `parseMarketIndex(data, data.url)` 校验返回 `$.format must be 1`。不能把这份社区缓存直接当作 DSH 官方索引。

逐个查询公开 npm registry 的包名与固定版本，从 `dist.tarball` 读取发布包，逐包核对 `dist.integrity` 的 SHA-512 后静态审阅。表中路径相对于发布包根，gitHead 来自版本元数据。这是设计参考，未安装、运行或验证这些插件能在 rc.1 上工作。市场简介不能证明能力。

## 源码对照与取舍

| 样本与在线锚点 | 读到的实现 | 对应本期的取舍 |
| --- | --- | --- |
| [KeyboardPrince/dsh-agent-presets](https://github.com/KeyboardPrince/dsh-agent-presets) · [0.1.4](https://registry.npmjs.org/dsh-agent-presets/0.1.4) | `src/hot-registrar.js` 的 `createHotRegistrar` 按定义签名增量注册，异步队列串行处理同 ID 变化。`src/playground.js` 的 `runPresetPlayground` 校验并编译插件行、agentOptions、任务提示词及 lint，默认只预览；live 时注册临时预设并 spawn。`src/linter.js` 的 `lintPreset` 对“要求测试却没有终端”等给出提示。 | 对人和 Agent 共用同一套编译与校验，静态预览零模型调用，启用另作操作。其试跑选第一个活跃主会话，启动后即撤临时预设。应明确指定父会话、展示成本和副作用，考虑恢复时 ID 仍需可解析。不能将过滤部分工具标成沙箱，或直接透传 `extraPlugins`。 |
| [StarSpacePX/dsh-agent-team-roles](https://github.com/StarSpacePX/dsh-agent-team-roles/tree/9a5fddaf9290f1bed4c2b08851b6d26590f7a723) · [5.0.1](https://registry.npmjs.org/dsh-agent-team-roles/5.0.1) | `src/client/panels/skills.js` 的 `SkillsPanel` 区分 inherit、pick、显式空名单，处理 missing、needle、onlyChanged、行级 pending 和半选；`model.js` 的 `ModelPanel` 依 provider、model、effort 联动；`lib/host/spawn-preset.js` 的 `attachOnce` 包装了宿主 startActivation。 | 采纳跟随默认、仅选中、选中 0 项、缺失仍可见、还原默认和只看改动。批量操作要明确针对本次筛选还是全部。保留失效选择供纠正。保留宿主共享函数，用已注册的 preset ID 确认角色。 |
| [kevin93127/dsh-multi-agent-preset-manager](https://github.com/kevin93127/dsh-multi-agent-preset-manager/tree/1c38fc86537fc13987cec9db859d6baa68d06a80) · [2.7.3](https://registry.npmjs.org/dsh-multi-agent-preset-manager/2.7.3) | `index.js` 的 `buildRolePlugins`、`buildLeadPlugins`、`buildDefinitions` 为主与子分别生成插件组合，主代理 spawn 工具同时带 agentPreset 和 allowedAgentPresets，角色为空时禁用该行。333–341 行覆盖 registry.remoteExportList 过滤隐藏 ID。 | 借鉴白名单和显式默认子角色，避免漏填参数隐式继承主代理；另查 fork 与 workflow 的独立入口。在 Harness 自己的选择器按用途过滤，不能宣称“子代理专用”在全宿主强制生效。该包声明 `engines.dsh: ^0.3.0-rc.2`，超出本机版本。 |
| [crocketc/dsh-capability-manager](https://github.com/crocketc/dsh-capability-manager/tree/766ea25865a6c7c8f964b6a6a3c08d317d9d0190) · [@crocketc/dsh-capability-manager 0.5.3](https://registry.npmjs.org/@crocketc/dsh-capability-manager/0.5.3) | `src/index.js` 的 `validatedPolicy` 合并可编辑行并保留暂不可编辑项，`state` 比较草稿与已保存，skill 工具改变后重新读取技能行。`recordFirstRequest` 从会话事件读取首请求指标。`src/host.js` 的 `applyScopedToolVisibility`、`applySkillCatalogVisibility` 修改底层查询。 | UI 明确区分草稿预计、已发布定义、运行中实测。不可观测写未知，首请求用量单列。缺失项不因一次目录查询不全被清除。避免改写 Host 方法或把探测 Agent 的结果当成当前会话证据。 |
| [Zkbnfcnb/dsh-my-agent-preset](https://github.com/Zkbnfcnb/dsh-my-agent-preset/tree/a5077936aeb15d12b68bba2eed5e8513b5085b2f) · [3.0.0](https://registry.npmjs.org/dsh-my-agent-preset/3.0.0) | `index.js` 的 `toDefinition` 组合基线非 persona 行和自定义能力行，白名单为空仍装能力行；`readToolNames` 区分 known 与 restrictable。其 `installRuntimeContextShield` 用同名项遮盖必需上下文。 | 展示工具来源与可编辑原因，预览继承与覆盖差异。只组装已审核的插件行，保留 required 上下文，不照抄整套上游配置或同名降级。 |
| [troytse/dsh-plugin-subagent-roles](https://github.com/troytse/dsh-plugin-subagent-roles/tree/0f615b003b589b4d53f1d829b6aaf0c8f0c1c042) · [0.6.0](https://registry.npmjs.org/dsh-plugin-subagent-roles/0.6.0) | `lib/tool.js` 的 `readModelSelection`、`preflightRoleRoute` 分开读取授权路由和解析 provider/model，换模型后不沿用旧推理强度。 | 预检要区分已安装、主会话可选、允许委派和实际生效。切换模型时复核推理等级。包要求 `^0.3.0-rc.2`，不要将其 API 当成 rc.1 保证。 |
| [Delthin/dsh-plugins](https://github.com/Delthin/dsh-plugins/tree/main/packages/agent-roles) · [@delthin/dsh-agent-roles 0.9.3](https://registry.npmjs.org/@delthin/dsh-agent-roles/0.9.3) | `index.js` 的 `prepareRole` 固化角色版本与启动所见技能，`skills.js` 的 `captureSkills` 检查目录完整性、来源、正文体积并记录摘要。 | 版本和实际生效证据要能回溯。优先保存 ID、来源和版本摘要，避免复制 Skill 正文到多处、额外注入全文或在日志泄露敏感项。 |
| [lifangjin/dsh-paoding](https://github.com/lifangjin/dsh-paoding/tree/dc05e20e085a19192f3f8c0616f5623588d947d3) · [0.4.11](https://registry.npmjs.org/dsh-paoding/0.4.11) | `tools/lib/health.mjs` 的 `checkUnmountedTools` 给出工具名和引用位置，`checkZeroToolRoles` 与生成器共用过滤逻辑。 | 诊断应返回字段位置及修复建议。零工具的纯对话角色可能是刻意设计，不能照搬其一律判错规则。 |

## rc.1 实现纠偏

`@deepseek-ai/dsh-tools/lib/index.js:581–584,620–623` 明确 allow 只能包含已知继承工具，deny 可以含未知名，二者不能包含 run_code。restrictable 只含继承层，known 另含本层。局部注册或 PTC 入口不等于一个可自由切换的复选框。插件中的旧版注释有“deny 未知名一律报错”的说法，应以宿主实际版本为准。配置页区分插件能力、工具暴露、审批、执行隔离，分别展示来源和证据。
