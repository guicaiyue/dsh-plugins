// Horon memory as a DeepSeek Harness plugin — Client half (local-only).
//
// Surfaces registered into dsh-cockpit's `cockpit.page` slot:
//   - "Horon 记忆" (order 20): local runtime status and a prepare/retry action;
//   - "Horon 图谱" (order 22): the local Horon memory graph (SVG, DSH theme
//     tokens only) with search/tag/role filters and node details + body read;
//   - "Horon 配置" (order 25): data directory, proxy and Horon source HORON_* env.
//   - "Horon 维护" (order 30): read the maintenance manuals, run read-only maintenance commands
//     (audit / compile / suggest_name / read_hook / list_concepts), browse nodes/tags, and perform
//     confirmed writes (tag/edge/circuit/content/delete) with a local recent-operation log. These
//     commands are cockpit-only and never exposed to the normal model tool or skills.
//
// API keys are not handled here: DSH's native credentials seam owns them.

window.__ModuleLoader__.load({
  id: 'dsh-horon',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dsh-horon'
    const PANEL_ID = 'dsh-horon'
    const API_BASE = '/dsh-horon/_dsh'

    const zh = {
      nav: 'Horon 记忆',
      title: 'Horon 记忆',
      sectionTitle: 'Horon 配置',
      loading: '正在读取配置…',
      starting: '正在准备 Horon 运行时…',
      status: '运行时状态',
      localReady: '运行时已就绪：{python}',
      localPreparing: '正在准备运行时（第 {step}/3 步：{label}）…',
      localFailed: '运行时准备失败：{error}',
      localMissing: '找不到内置 Horon 源码（horon-src）；请安装发布包，或把 root 指向 Horon 仓库。',
      localPrepare: '准备 / 重试运行时',
      localPanelNote: '`horon` 工具与生命周期 hooks 直接运行本地 Horon 运行时，不启动常驻服务。',
      paths: '数据与运行环境',
      pathsHint: '所有数据（数据库、.env、运行时、tag 插件）都在这一个目录下。留空用默认值，可以写 ~。',
      dataDir: '数据目录',
      dataDirHint: '默认：{def}',
      proxy: '下载代理',
      proxyHint: '默认 https://gh-proxy.com，用于下载 uv / Python / 依赖；留空表示直连。',
      models: '模型环境变量',
      modelsHint: '直接使用 Horon 源码的环境变量名；留空就用 Horon 自带默认值。API key 不写进配置，由 DSH 原生 credentials 提供。',
      envEmbeddingBase: 'HORON_EMBEDDING_BASE_URL',
      envEmbeddingModel: 'HORON_EMBEDDING_MODEL',
      envEmbeddingDimensions: 'HORON_EMBEDDING_DIMENSIONS',
      envNamerBase: 'HORON_NAMER_BASE_URL',
      envNamerModel: 'HORON_NAMER_MODEL',
      envJevBase: 'HORON_JEV_BASE_URL',
      envJevModel: 'HORON_JEV_MODEL',
      embeddingHint: '换嵌入模型要重建全库向量，否则旧向量与新向量不可比，语义检索会错。',
      applied: '实际生效',
      save: '保存',
      saving: '保存中…',
      reset: '还原',
      saveNote: '保存会改写 profile 的 cordis.patch.yml；插件会立即重载。',
      saved: '已保存，插件正在重载。',
      editBlocked: '这个 dsh 没有提供配置编辑器，只能手工改 profile 的 cordis.patch.yml。',
      error: '操作失败：{message}',
      maintNav: 'Horon 维护',
      maintTitle: 'Horon 维护',
      maintNote: '维护工具只在驾驶舱里可用，不会注册为对话模型的工具或 skill。',
      maintManual: '说明书',
      maintManualHint: '读取当前运行时源码里的 .agents/skills/<name>/SKILL.md。',
      maintManualLoading: '正在读取说明书…',
      maintManualFailed: '读取说明书失败：{message}',
      maintRun: '只读维护命令',
      maintRunNote: '只允许只读维护命令；参数直接传给本地 horon CLI，不经过 shell。',
      maintCommand: '命令',
      maintAuditTag: 'Tag（可选）',
      maintAuditTagHint: '留空审计全库；填 Tag 只审计该 Tag 成员。',
      maintAuditConcepts: '概念（可选，空格分隔）',
      maintAuditConceptsHint: '填了概念时按 --concept 审计这些节点，忽略 Tag。',
      maintCompileTarget: '目标 target（必填）',
      maintCompileTargetHint: 'sensor / logic / guard 名称或 ID。',
      maintCompileAssume: '假设点亮的 sensor（可选，空格分隔）',
      maintCompileAssumeHint: '传给 --assume，只做推演，不改数据。',
      maintSuggestConcept: '概念（必填）',
      maintSuggestConceptHint: '名称、别名或 ID；会调用起名模型，只读。',
      maintHookConcepts: '概念（必填，空格分隔）',
      maintHookConceptsHint: '查看 read_concept 隐藏的 sensor_hook / tool_guard 规则与 on_fire 全文。',
      maintListTag: 'Tag 表达式（可选）',
      maintListTagHint: '例如 "TagA & TagB"；留空列出全库。',
      maintPreview: '将执行',
      maintRunButton: '执行',
      maintRunning: '执行中…',
      maintNotReady: '运行时未就绪，维护命令暂不可用；请先到「Horon 记忆」页准备运行时。',
      maintMissingArgs: '请先填写必填参数。',
      maintResultOk: '命令完成（exit {code}）',
      maintResultFailed: '命令失败（exit {code}）',
      maintResultTimeout: '命令超时（exit {code}）',
      maintStdout: 'stdout',
      maintStderr: 'stderr',
      maintEmptyOutput: '（无输出）',
      maintNodes: '节点浏览',
      maintNodesNote: '只读：按 Tag 列出节点，按名称 / ID / 别名读取节点详情。',
      maintNodeTag: 'Tag 表达式（可选）',
      maintNodeTagHint: '例如 "TagA & TagB"；留空列出全库。',
      maintListNodes: '列出节点',
      maintNodeDetail: '节点（名称 / ID / 别名，空格分隔）',
      maintNodeDetailHint: '调用 read_concept 读取节点内容、属性与推荐。',
      maintReadNode: '读取详情',
      maintTags: 'Tag 管理',
      maintTagsNote: '列出已注册 Tag；创建/删除 Tag 会直接写入数据库，执行前需要确认。',
      maintTagList: '已注册 Tag',
      maintRefreshTags: '刷新 Tag 列表',
      maintTagListLoading: '正在读取 Tag…',
      maintCreateTag: '创建 Tag（名称必须是已有概念的正式名称）',
      maintCreateTagHint: 'create_tag 会把该概念注册为 Tag，并自动把它加入该 Tag；别名不能用作 Tag 名。',
      maintCreateTagButton: '创建 Tag',
      maintDeleteTag: '删除 Tag（危险）',
      maintDeleteTagHint: 'delete_tag 只取消 Tag 注册；系统保留 Tag 不能删，仍被其它概念携带的 Tag 也会被拒绝。',
      maintDeleteTagButton: '删除 Tag',
      maintConfirmTitle: '确认执行写操作',
      maintConfirmNote: '将执行以下命令并直接改写 Horon 数据库；请确认目标无误。',
      maintConfirmDanger: '危险操作：删除或改写后无法自动撤销，建议先备份 horon.db。',
      maintConfirmButton: '确认执行',
      maintCancel: '取消',
      maintInvalidArgs: '参数无效，请检查后重试。',
      maintEdges: '推荐边（place / cut）',
      maintEdgesNote: '维护另一个概念的 [ YOU MAY ALSO NEED ] 推荐列表；会直接修改数据库，执行前需要确认。',
      maintPlaceSuggested: '推荐节点 suggested',
      maintPlaceSuggestedHint: '要放入列表的概念（名称 / 别名 / ID）。',
      maintPlaceOwner: '列表所属节点 list owner',
      maintPlaceOwnerHint: '被编辑推荐列表的概念。',
      maintPlaceRank: '名次 rank（1 = 最前）',
      maintPlaceRankHint: '超过列表长度的名次会放到最后。',
      maintPlaceButton: '放置推荐边',
      maintCutSuggested: '要移除的推荐节点（空格分隔）',
      maintCutSuggestedHint: '一个或多个概念（名称 / 别名 / ID）。',
      maintCutOwner: '列表所属节点 list owner',
      maintCutOwnerHint: '被编辑推荐列表的概念。',
      maintCutBoth: '同时移除反向推荐边（--both）',
      maintCutButton: '移除推荐边',
      maintCircuit: '电路属性（set）',
      maintCircuitNote: '修改 role / lifespan / active / on_fire / sensor_hook / tool_guard 等电路属性；会直接改写数据库，执行前需要确认。',
      maintSetTarget: '目标节点（名称 / 别名 / ID）',
      maintSetProp: '属性',
      maintSetValue: '值',
      maintSetValueHintRole: 'plain / sensor / logic / guard',
      maintSetValueHintLifespan: 'turn / session / permanent',
      maintSetValueHintActive: '1 或 0（仅 permanent sensor）',
      maintSetValueHintOnFire: 'on_fire JSON 配置',
      maintSetValueHintSensorHook: '事件类型，例如 tool_call / tool_result',
      maintSetValueHintToolGuard: '工具名正则（整串匹配，区分大小写，例如 Bash|bash）',
      maintSetLifespan: '创建 sensor 时的 lifespan（可选）',
      maintSetActivationRule: 'logic / guard 的 activation-rule（可选）',
      maintSetMatchPattern: 'match-pattern（可选）',
      maintSetTool: 'tool（可选，工具名正则）',
      maintSetAdapter: 'adapter（可选）',
      maintSetArgsPattern: 'args-pattern（可选）',
      maintSetJev: 'Jev 问题（可选，每行一个 --jev）',
      maintSetJevThreshold: 'jev-threshold（可选，0–1）',
      maintSetButton: '设置属性',
      maintAdapterNone: '（所有宿主）',
      maintEdit: '节点内容编辑（update）',
      maintEditNote: '追加节点内容，或把原文替换为 new（--old/--new）；会直接改写数据库，执行前需要确认。',
      maintEditTarget: '目标节点（名称 / 别名 / ID）',
      maintEditMode: '编辑模式',
      maintEditModeAppend: '追加（--append）',
      maintEditModeReplace: '替换 old → new',
      maintEditAppend: '追加内容',
      maintEditAppendHint: '追加到节点 content 末尾（空行分隔）；必须是纯文本，不支持文件参数。',
      maintEditOld: '原文 old',
      maintEditOldHint: '要替换的原文；支持「开头...结尾」省略中间部分，必须唯一匹配。',
      maintEditNew: '替换为 new',
      maintEditNewHint: '替换后的文本，不能为空；不支持文件参数。',
      maintEditButton: '编辑内容',
      maintDelete: '删除节点 / 部分（delete）',
      maintDeleteNote: '删除整个节点，或只删除它的某个部分（别名、Tag、书腰、规则、抑制等）；会直接改写数据库，执行前需要确认。',
      maintDeleteTarget: '目标节点（名称 / 别名 / ID）',
      maintDeleteKind: '删除范围',
      maintDeleteKindNone: '整个节点（危险）',
      maintDeleteKindName: '别名（name）',
      maintDeleteKindActivationRule: '激活规则（activation-rule）',
      maintDeleteKindTag: 'Tag 关联（tag）',
      maintDeleteKindWhenToRead: '书腰（when_to_read）',
      maintDeleteKindSensorHook: '感知钩子（sensor_hook）',
      maintDeleteKindToolGuard: '工具门禁（tool_guard）',
      maintDeleteKindInhibition: '抑制关系（inhibition）',
      maintDeleteValue: '值（name / tag / inhibition 必填）',
      maintDeleteValueHint: 'name=要删的别名；tag=要揭掉的 Tag；inhibition=目标概念。',
      maintDeleteButton: '删除',
      maintHistory: '最近维护操作',
      maintHistoryNote: '仅保存在当前页面状态中，刷新或切换标签页即清空；最多保留最近 10 条。',
      maintHistoryEmpty: '还没有维护操作。',
      maintHistoryClear: '清空记录',
      maintHistoryOk: '成功',
      maintHistoryFailed: '失败',
      maintHistoryTimeout: '超时',
      maintHistoryExit: 'exit {code}',
      graphNav: 'Horon 图谱',
      graphTitle: 'Horon 图谱',
      graphNote: '本地 Horon 记忆图谱：圆点是记忆（plain），空心圈是 sensor，菱形是 logic，方块是 guard；亮色/光晕是已激活节点。Tag 源节点作为 hub 连接同 Tag 成员。',
      graphLoading: '正在加载图谱…',
      graphRefreshing: '正在刷新…',
      graphRefresh: '刷新图谱',
      graphRetry: '重试',
      graphError: '加载图谱失败：{message}',
      graphEmpty: '图谱里还没有节点。',
      graphEmptyHint: '先到「Horon 记忆」页准备运行时，并在对话中创建记忆后再刷新。',
      graphFilteredEmpty: '没有符合筛选条件的节点。',
      graphSearch: '搜索',
      graphSearchPlaceholder: '按名称、何时阅读或 Tag 搜索',
      graphTag: 'Tag',
      graphTagAll: '全部 Tag',
      graphRole: '角色',
      graphRoleAll: '全部角色',
      graphRolePlain: 'plain（记忆）',
      graphRoleSensor: 'sensor（传感器）',
      graphRoleLogic: 'logic（逻辑）',
      graphRoleGuard: 'guard（守卫）',
      graphShowTagLinks: '显示 Tag hub 连线',
      graphStatsNodes: '节点',
      graphStatsLinks: '连线',
      graphStatsPlain: 'plain',
      graphStatsSensors: 'sensor',
      graphStatsLogic: 'logic',
      graphStatsGuards: 'guard',
      graphStatsTags: 'tags',
      graphStatsLit: '已激活',
      graphVisible: '当前显示 {shown} / {total} 个节点',
      graphDetail: '节点详情',
      graphDetailHint: '点击图中的节点查看详情，点击后可以读取正文。',
      graphDetailClose: '关闭',
      graphDetailId: 'ID',
      graphDetailRole: '角色',
      graphDetailTags: 'Tags',
      graphDetailWhenToRead: '何时阅读',
      graphDetailDegree: 'degree',
      graphDetailByteSize: '正文大小',
      graphDetailActive: 'is_active',
      graphDetailActiveYes: '是（1）',
      graphDetailActiveNo: '否（0）',
      graphDetailLifespan: 'lifespan',
      graphDetailActivation: 'activation_type',
      graphDetailNone: '（无）',
      graphReadBody: '读取正文',
      graphReading: '读取中…',
      graphReadFailed: '读取正文失败：{message}',
      graphReadNote: '通过驾驶舱维护 API 调用 read_concept（仅驾驶舱可用）。',
    }

    const en = {
      nav: 'Horon memory',
      title: 'Horon memory',
      sectionTitle: 'Horon settings',
      loading: 'Loading the settings…',
      starting: 'Preparing the Horon runtime…',
      status: 'Runtime status',
      localReady: 'Runtime ready: {python}',
      localPreparing: 'Preparing the runtime (step {step}/3: {label})…',
      localFailed: 'Runtime preparation failed: {error}',
      localMissing: 'The bundled Horon source (horon-src) is missing; install the published package or set root to a Horon checkout.',
      localPrepare: 'Prepare / retry runtime',
      localPanelNote: 'The `horon` tool and lifecycle hooks run the local Horon runtime directly; no resident service is started.',
      paths: 'Data and runtime',
      pathsHint: 'Everything lives under this one directory — database, .env, runtime and tag plugins. Empty uses the default; ~ works.',
      dataDir: 'Data directory',
      dataDirHint: 'Default: {def}',
      proxy: 'Download proxy',
      proxyHint: 'https://gh-proxy.com by default, used to fetch uv / Python / dependencies; empty means a direct connection.',
      models: 'Model environment variables',
      modelsHint: "These are Horon's own environment variable names; empty uses Horon's defaults. API keys are not config: they come from DSH's native credentials seam.",
      envEmbeddingBase: 'HORON_EMBEDDING_BASE_URL',
      envEmbeddingModel: 'HORON_EMBEDDING_MODEL',
      envEmbeddingDimensions: 'HORON_EMBEDDING_DIMENSIONS',
      envNamerBase: 'HORON_NAMER_BASE_URL',
      envNamerModel: 'HORON_NAMER_MODEL',
      envJevBase: 'HORON_JEV_BASE_URL',
      envJevModel: 'HORON_JEV_MODEL',
      embeddingHint: 'Changing the embedding model changes the vector space; rebuild stored vectors before semantic search is meaningful again.',
      applied: 'In effect',
      save: 'Save',
      saving: 'Saving…',
      reset: 'Revert',
      saveNote: 'Saving rewrites the profile cordis.patch.yml; the plugin reloads right away.',
      saved: 'Saved; the plugin is reloading.',
      editBlocked: 'This dsh exposes no configuration editor; edit the profile cordis.patch.yml by hand.',
      error: 'Operation failed: {message}',
      maintNav: 'Horon maintenance',
      maintTitle: 'Horon maintenance',
      maintNote: 'Maintenance tools live in the cockpit only and are never registered as model tools or skills.',
      maintManual: 'Manuals',
      maintManualHint: 'Reads .agents/skills/<name>/SKILL.md from the current runtime source.',
      maintManualLoading: 'Loading the manual…',
      maintManualFailed: 'Failed to load the manual: {message}',
      maintRun: 'Read-only maintenance commands',
      maintRunNote: 'Only read-only maintenance commands are allowed; arguments go straight to the local horon CLI, never through a shell.',
      maintCommand: 'Command',
      maintAuditTag: 'Tag (optional)',
      maintAuditTagHint: 'Empty audits the whole graph; a tag audits only its members.',
      maintAuditConcepts: 'Concepts (optional, space separated)',
      maintAuditConceptsHint: 'When concepts are given, audits them with --concept and ignores the tag.',
      maintCompileTarget: 'Target (required)',
      maintCompileTargetHint: 'sensor / logic / guard name or ID.',
      maintCompileAssume: 'Sensors to assume lit (optional, space separated)',
      maintCompileAssumeHint: 'Passed to --assume; simulation only, changes no data.',
      maintSuggestConcept: 'Concept (required)',
      maintSuggestConceptHint: 'Name, alias or ID; calls the naming model, read-only.',
      maintHookConcepts: 'Concepts (required, space separated)',
      maintHookConceptsHint: 'Show the sensor_hook / tool_guard rules and on_fire text hidden by read_concept.',
      maintListTag: 'Tag expression (optional)',
      maintListTagHint: 'For example "TagA & TagB"; empty lists the whole graph.',
      maintPreview: 'Will run',
      maintRunButton: 'Run',
      maintRunning: 'Running…',
      maintNotReady: 'The runtime is not ready, so maintenance commands are unavailable; prepare it on the Horon memory page first.',
      maintMissingArgs: 'Fill in the required fields first.',
      maintResultOk: 'Command finished (exit {code})',
      maintResultFailed: 'Command failed (exit {code})',
      maintResultTimeout: 'Command timed out (exit {code})',
      maintStdout: 'stdout',
      maintStderr: 'stderr',
      maintEmptyOutput: '(no output)',
      maintNodes: 'Node browser',
      maintNodesNote: 'Read-only: list nodes by tag and read node details by name / ID / alias.',
      maintNodeTag: 'Tag expression (optional)',
      maintNodeTagHint: 'For example "TagA & TagB"; empty lists the whole graph.',
      maintListNodes: 'List nodes',
      maintNodeDetail: 'Nodes (name / ID / alias, space separated)',
      maintNodeDetailHint: 'Calls read_concept to show content, properties and suggestions.',
      maintReadNode: 'Read details',
      maintTags: 'Tag management',
      maintTagsNote: 'Lists registered tags; creating or deleting a tag writes to the database and asks for confirmation first.',
      maintTagList: 'Registered tags',
      maintRefreshTags: 'Refresh tag list',
      maintTagListLoading: 'Loading tags…',
      maintCreateTag: 'Create tag (the name must be the display name of an existing concept)',
      maintCreateTagHint: 'create_tag registers the concept as a tag and enrolls the concept under it; aliases cannot be tag names.',
      maintCreateTagButton: 'Create tag',
      maintDeleteTag: 'Delete tag (dangerous)',
      maintDeleteTagHint: 'delete_tag only unregisters the tag; system tags cannot be deleted, and a tag still carried by other concepts is rejected.',
      maintDeleteTagButton: 'Delete tag',
      maintConfirmTitle: 'Confirm write operation',
      maintConfirmNote: 'This runs the command below and writes to the Horon database directly; confirm the target is right.',
      maintConfirmDanger: 'Dangerous: deletions and rewrites cannot be undone automatically; back up horon.db first.',
      maintConfirmButton: 'Run anyway',
      maintCancel: 'Cancel',
      maintInvalidArgs: 'Invalid arguments; check the fields and try again.',
      maintEdges: 'Suggestion edges (place / cut)',
      maintEdgesNote: 'Maintains another concept’s [ YOU MAY ALSO NEED ] list; writes to the database and asks for confirmation first.',
      maintPlaceSuggested: 'Suggested concept',
      maintPlaceSuggestedHint: 'The concept to put into the list (name / alias / ID).',
      maintPlaceOwner: 'List owner',
      maintPlaceOwnerHint: 'The concept whose suggestion list is edited.',
      maintPlaceRank: 'Rank (1 = top)',
      maintPlaceRankHint: 'A rank past the end puts it last.',
      maintPlaceButton: 'Place suggestion edge',
      maintCutSuggested: 'Suggested concepts to remove (space separated)',
      maintCutSuggestedHint: 'One or more concepts (name / alias / ID).',
      maintCutOwner: 'List owner',
      maintCutOwnerHint: 'The concept whose suggestion list is edited.',
      maintCutBoth: 'Also remove the reverse edge (--both)',
      maintCutButton: 'Cut suggestion edge',
      maintCircuit: 'Circuit properties (set)',
      maintCircuitNote: 'Changes circuit properties such as role / lifespan / active / on_fire / sensor_hook / tool_guard; writes to the database and asks for confirmation first.',
      maintSetTarget: 'Target concept (name / alias / ID)',
      maintSetProp: 'Property',
      maintSetValue: 'Value',
      maintSetValueHintRole: 'plain / sensor / logic / guard',
      maintSetValueHintLifespan: 'turn / session / permanent',
      maintSetValueHintActive: '1 or 0 (permanent sensor only)',
      maintSetValueHintOnFire: 'on_fire JSON configuration',
      maintSetValueHintSensorHook: 'Event type, for example tool_call / tool_result',
      maintSetValueHintToolGuard: 'Tool name regex (full match, case-sensitive, e.g. Bash|bash)',
      maintSetLifespan: 'Lifespan when creating a sensor (optional)',
      maintSetActivationRule: 'activation-rule for logic / guard (optional)',
      maintSetMatchPattern: 'match-pattern (optional)',
      maintSetTool: 'tool (optional, tool name regex)',
      maintSetAdapter: 'adapter (optional)',
      maintSetArgsPattern: 'args-pattern (optional)',
      maintSetJev: 'Jev questions (optional, one --jev per line)',
      maintSetJevThreshold: 'jev-threshold (optional, 0–1)',
      maintSetButton: 'Set property',
      maintAdapterNone: '(all hosts)',
      maintEdit: 'Edit node content (update)',
      maintEditNote: 'Append to node content or replace old text with new (--old/--new); writes to the database and asks for confirmation first.',
      maintEditTarget: 'Target concept (name / alias / ID)',
      maintEditMode: 'Edit mode',
      maintEditModeAppend: 'Append (--append)',
      maintEditModeReplace: 'Replace old → new',
      maintEditAppend: 'Text to append',
      maintEditAppendHint: 'Appended to the end of the content (blank line separated); plain text only, no file options.',
      maintEditOld: 'Old text',
      maintEditOldHint: 'Text to replace; "start...end" elides the middle and must match uniquely.',
      maintEditNew: 'New text',
      maintEditNewHint: 'Replacement text; must not be empty; no file options.',
      maintEditButton: 'Update content',
      maintDelete: 'Delete node / part (delete)',
      maintDeleteNote: 'Deletes a whole concept or just one part of it (alias, tag, when_to_read, rule, inhibition, …); writes to the database and asks for confirmation first.',
      maintDeleteTarget: 'Target concept (name / alias / ID)',
      maintDeleteKind: 'Delete scope',
      maintDeleteKindNone: 'Whole concept (dangerous)',
      maintDeleteKindName: 'Alias (name)',
      maintDeleteKindActivationRule: 'Activation rule (activation-rule)',
      maintDeleteKindTag: 'Tag link (tag)',
      maintDeleteKindWhenToRead: 'When to read (when_to_read)',
      maintDeleteKindSensorHook: 'Sensor hook (sensor_hook)',
      maintDeleteKindToolGuard: 'Tool guard (tool_guard)',
      maintDeleteKindInhibition: 'Inhibition (inhibition)',
      maintDeleteValue: 'Value (required for name / tag / inhibition)',
      maintDeleteValueHint: 'name=alias to remove; tag=tag to detach; inhibition=target concept.',
      maintDeleteButton: 'Delete',
      maintHistory: 'Recent maintenance operations',
      maintHistoryNote: 'Stored only in this page state and cleared on refresh or when switching tabs; keeps the latest 10 operations.',
      maintHistoryEmpty: 'No maintenance operations yet.',
      maintHistoryClear: 'Clear log',
      maintHistoryOk: 'OK',
      maintHistoryFailed: 'Failed',
      maintHistoryTimeout: 'Timed out',
      maintHistoryExit: 'exit {code}',
      graphNav: 'Horon graph',
      graphTitle: 'Horon graph',
      graphNote: 'Local Horon memory graph: circles are memories (plain), hollow rings are sensors, diamonds are logic and squares are guards; bright nodes with a halo are active. A node sharing a tag’s name acts as that tag’s hub.',
      graphLoading: 'Loading the graph…',
      graphRefreshing: 'Refreshing…',
      graphRefresh: 'Refresh graph',
      graphRetry: 'Retry',
      graphError: 'Failed to load the graph: {message}',
      graphEmpty: 'The graph has no nodes yet.',
      graphEmptyHint: 'Prepare the runtime on the Horon memory page, create memories in a conversation, then refresh.',
      graphFilteredEmpty: 'No nodes match the current filters.',
      graphSearch: 'Search',
      graphSearchPlaceholder: 'Search name, when to read or tags',
      graphTag: 'Tag',
      graphTagAll: 'All tags',
      graphRole: 'Role',
      graphRoleAll: 'All roles',
      graphRolePlain: 'plain (memory)',
      graphRoleSensor: 'sensor',
      graphRoleLogic: 'logic',
      graphRoleGuard: 'guard',
      graphShowTagLinks: 'Show Tag hub links',
      graphStatsNodes: 'nodes',
      graphStatsLinks: 'links',
      graphStatsPlain: 'plain',
      graphStatsSensors: 'sensor',
      graphStatsLogic: 'logic',
      graphStatsGuards: 'guard',
      graphStatsTags: 'tags',
      graphStatsLit: 'active',
      graphVisible: 'Showing {shown} / {total} nodes',
      graphDetail: 'Node details',
      graphDetailHint: 'Click a node in the graph to see its details and read its content.',
      graphDetailClose: 'Close',
      graphDetailId: 'ID',
      graphDetailRole: 'Role',
      graphDetailTags: 'Tags',
      graphDetailWhenToRead: 'When to read',
      graphDetailDegree: 'degree',
      graphDetailByteSize: 'Content size',
      graphDetailActive: 'is_active',
      graphDetailActiveYes: 'Yes (1)',
      graphDetailActiveNo: 'No (0)',
      graphDetailLifespan: 'lifespan',
      graphDetailActivation: 'activation_type',
      graphDetailNone: '(none)',
      graphReadBody: 'Read content',
      graphReading: 'Reading…',
      graphReadFailed: 'Failed to read content: {message}',
      graphReadNote: 'Calls read_concept through the cockpit-only maintenance API.',
    }

    const CSS = `
.dshhw-page{display:flex;flex-direction:column;gap:12px;max-width:760px;}
.dshhw-page h3{margin:0;font-size:14px;}
.dshhw-section{border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px;display:flex;flex-direction:column;gap:10px;}
.dshhw-section>h4{margin:0;font-size:13px;}
.dshhw-row{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;}
.dshhw-field{display:flex;flex-direction:column;gap:4px;min-width:0;}
.dshhw-field>label{font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshhw-input{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:6px 9px;font-size:13px;font-family:inherit;min-width:0;}
.dshhw-input:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px;}
.dshhw-hint{font-size:11px;color:var(--dsw-alias-label-tertiary);line-height:1.45;word-break:break-all;}
.dshhw-note{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.5;}
.dshhw-error{font-size:12px;color:var(--dsw-alias-state-error-primary);line-height:1.5;white-space:pre-wrap;}
.dshhw-ok,.dshhw-warn{display:flex;gap:6px;align-items:flex-start;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary);}
.dshhw-ok::before,.dshhw-warn::before{content:"";flex:none;width:7px;height:7px;margin-top:6px;border-radius:50%;}
.dshhw-ok::before{background:var(--dsw-alias-state-success-primary);}
.dshhw-warn::before{background:var(--dsw-alias-state-warn-primary);}
.dshhw-btn{appearance:none;border:.5px solid var(--dsw-alias-border-l3);background:transparent;color:var(--dsw-alias-label-primary);border-radius:6px;padding:5px 12px;font-size:13px;line-height:20px;cursor:pointer;font-family:inherit;}
.dshhw-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}
.dshhw-btn:disabled{opacity:.4;cursor:not-allowed;}
.dshhw-btn-primary{background:var(--dsw-alias-button-primary-fill);border-color:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);}
.dshhw-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
.dshhw-spacer{flex:1;}
.dshhw-status{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.5;}
.dshhw-tabs{display:flex;flex-wrap:wrap;gap:6px;}
.dshhw-pre{margin:0;padding:8px 10px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word;max-height:420px;overflow:auto;}
.dshhw-preview{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--dsw-alias-label-secondary);word-break:break-all;}
.dshhw-textarea{resize:vertical;min-height:64px;line-height:1.5;}
.dshhw-check{display:flex;gap:6px;align-items:center;font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshhw-history{display:flex;flex-direction:column;gap:6px;}
.dshhw-history-item{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l1);font-size:12px;line-height:1.5;}
.dshhw-history-time{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;}
.dshhw-history-cmd{flex:1 1 240px;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all;}
.dshhw-history-exit{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;}
.dshhw-graph-page{max-width:none;}
.dshhw-graph-head{display:flex;gap:10px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;}
.dshhw-graph-head>div:first-child{min-width:0;display:flex;flex-direction:column;gap:4px;}
.dshhw-graph{display:flex;flex-direction:column;gap:10px;min-width:0;
  --dshhw-graph-hue-0:var(--dsw-alias-brand-primary);
  --dshhw-graph-hue-1:var(--dsw-alias-state-success-primary);
  --dshhw-graph-hue-2:var(--dsw-alias-state-warn-primary);
  --dshhw-graph-hue-3:var(--dsw-alias-state-business-primary);
  --dshhw-graph-hue-4:var(--dsw-alias-state-error-primary);
  --dshhw-graph-hue-5:var(--dsw-alias-link);
  --dshhw-graph-hue-6:var(--dsw-alias-state-idle-primary);
}
.dshhw-graph-filters{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;}
.dshhw-graph-filters>.dshhw-field{flex:1 1 150px;}
.dshhw-graph-filters>.dshhw-field:first-child{flex:2 1 220px;}
.dshhw-graph-filters .dshhw-input{width:100%;box-sizing:border-box;}
.dshhw-graph-body{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;align-items:start;}
.dshhw-graph-body.has-detail{grid-template-columns:minmax(0,1fr) 260px;}
.dshhw-graph-canvas{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);overflow:hidden;min-width:0;position:relative;}
.dshhw-graph-svg{display:block;width:100%;height:auto;aspect-ratio:1000/680;max-height:72vh;user-select:none;}
.dshhw-graph-empty{padding:28px 14px;text-align:center;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary);}
.dshhw-graph-empty strong{display:block;color:var(--dsw-alias-label-primary);font-size:13px;margin-bottom:4px;}
.dshhw-graph-link{fill:none;stroke-linecap:round;}
.dshhw-graph-link-tag{stroke-width:.8;opacity:.24;}
.dshhw-graph-link-association{stroke:var(--dsw-alias-label-tertiary);stroke-width:.8;stroke-dasharray:1 3;opacity:.22;}
.dshhw-graph-link-directed{stroke:var(--dsw-alias-label-secondary);stroke-width:1.1;opacity:.55;}
.dshhw-graph-link-undirected{stroke:var(--dsw-alias-label-tertiary);stroke-width:1;stroke-dasharray:4 3;opacity:.5;}
.dshhw-graph-link-or{stroke:var(--dsw-alias-state-warn-primary);stroke-width:1.25;opacity:.68;}
.dshhw-graph-link-inhibition{stroke:var(--dsw-alias-state-error-primary);stroke-width:1.25;stroke-dasharray:5 3;opacity:.68;}
.dshhw-graph-link-inactive{opacity:.28;}
.dshhw-graph-link-active{stroke:var(--dsw-alias-brand-primary);stroke-width:1.9;opacity:.95;stroke-dasharray:none;}
.dshhw-graph-link-focus{stroke:var(--dsw-alias-brand-primary);stroke-width:1.7;opacity:1;stroke-dasharray:none;}
.dshhw-graph-node{cursor:pointer;}
.dshhw-graph-node:hover .dshhw-graph-shape{filter:brightness(1.15);}
.dshhw-graph-shape{transition:fill .12s,stroke .12s,opacity .12s;}
.dshhw-graph-halo{pointer-events:none;}
.dshhw-graph-node-active{filter:drop-shadow(0 0 3px var(--dsw-alias-brand-primary));}
.dshhw-graph-label{font-family:inherit;font-size:11px;fill:var(--dsw-alias-label-primary);paint-order:stroke;stroke:var(--dsw-alias-bg-layer-1);stroke-width:3px;stroke-linejoin:round;pointer-events:none;user-select:none;}
.dshhw-graph-label-hub{font-size:12px;font-weight:600;}
.dshhw-graph-label-focus{font-weight:600;fill:var(--dsw-alias-label-primary);}
.dshhw-graph-legend{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshhw-graph-legend-item{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;}
.dshhw-graph-legend-item svg{width:12px;height:12px;flex:none;overflow:visible;}
.dshhw-graph-legend-item strong{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;}
.dshhw-graph-legend-sep{width:1px;height:12px;background:var(--dsw-alias-border-l3);}
.dshhw-graph-detail{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);padding:10px 12px;display:flex;flex-direction:column;gap:8px;min-width:0;}
.dshhw-graph-detail-head{display:flex;gap:8px;align-items:flex-start;justify-content:space-between;}
.dshhw-graph-detail-head h4{margin:0;font-size:13px;line-height:1.4;word-break:break-word;}
.dshhw-graph-detail-grid{display:grid;grid-template-columns:88px minmax(0,1fr);gap:4px 8px;font-size:12px;line-height:1.5;margin:0;}
.dshhw-graph-detail-grid>dt{color:var(--dsw-alias-label-tertiary);margin:0;}
.dshhw-graph-detail-grid>dd{margin:0;color:var(--dsw-alias-label-primary);word-break:break-word;white-space:pre-wrap;}
.dshhw-graph-tags{display:flex;flex-wrap:wrap;gap:4px;}
.dshhw-graph-tag{font-size:11px;line-height:1.5;padding:1px 6px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);}
.dshhw-graph-detail-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
@media (max-width:960px){.dshhw-graph-body.has-detail{grid-template-columns:minmax(0,1fr);}}
@media (max-width:640px){.dshhw-graph-filters{gap:8px;}.dshhw-graph-svg{max-height:none;}}
`

    function Styles() {
      return h('style', { dangerouslySetInnerHTML: { __html: CSS } })
    }

    function Field({ label, hint, children }) {
      return h(
        'div',
        { className: 'dshhw-field' },
        label === undefined ? null : h('label', null, label),
        children,
        hint === undefined ? null : h('div', { className: 'dshhw-hint' }, hint),
      )
    }

    function TextField({ label, value, placeholder, hint, onChange }) {
      return h(
        Field,
        { label, hint },
        h('input', {
          className: 'dshhw-input',
          value: value ?? '',
          placeholder: placeholder ?? '',
          spellCheck: false,
          onChange: (event) => onChange(event.target.value),
        }),
      )
    }

    function TextArea({ label, value, rows, hint, onChange }) {
      return h(
        Field,
        { label, hint },
        h('textarea', {
          className: 'dshhw-input dshhw-textarea',
          value: value ?? '',
          rows: rows ?? 3,
          spellCheck: false,
          onChange: (event) => onChange(event.target.value),
        }),
      )
    }

    function SelectField({ label, value, options, hint, onChange }) {
      return h(
        Field,
        { label, hint },
        h(
          'select',
          {
            className: 'dshhw-input',
            value: value ?? '',
            onChange: (event) => onChange(event.target.value),
          },
          options.map((option) => {
            const item = typeof option === 'string' ? { value: option, label: option } : option
            return h('option', { key: item.value, value: item.value }, item.label)
          }),
        ),
      )
    }

    async function api(path, options = {}) {
      const response = await fetch(`${API_BASE}${path}`, {
        method: options.method ?? 'GET',
        headers: options.body === undefined ? undefined : { 'content-type': 'application/json' },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        cache: 'no-store',
      })
      const text = await response.text()
      let payload
      try {
        payload = text === '' ? {} : JSON.parse(text)
      } catch {
        payload = { error: text.slice(0, 300) }
      }
      if (!response.ok) {
        const error = new Error(payload.error ?? `HTTP ${String(response.status)}`)
        error.status = response.status
        throw error
      }
      return payload
    }

    function LocalStatus({ local, t }) {
      if (local === undefined) return h('div', { className: 'dshhw-note' }, t('starting'))
      if (local.available === false) return h('div', { className: 'dshhw-warn' }, t('localMissing'))
      if (local.ready === true) return h('div', { className: 'dshhw-ok' }, t('localReady', { python: local.python ?? '' }))
      if (local.state === 'failed') return h('div', { className: 'dshhw-error' }, t('localFailed', { error: local.error ?? '' }))
      return h(
        'div',
        { className: 'dshhw-warn' },
        t('localPreparing', { step: local.step || 1, label: local.label || '' }),
      )
    }

    function Console(props) {
      const t = props.t ?? ((key) => key)
      const [status, setStatus] = React.useState(undefined)
      const [error, setError] = React.useState(undefined)
      const [busy, setBusy] = React.useState(false)

      React.useEffect(() => {
        let cancelled = false
        const tick = () => {
          api('/status')
            .then((payload) => {
              if (!cancelled) {
                setStatus(payload)
                setError(undefined)
              }
            })
            .catch((caught) => {
              if (!cancelled) setError(caught.message)
            })
        }
        tick()
        const timer = setInterval(tick, 2000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [])

      const prepare = async () => {
        setBusy(true)
        setError(undefined)
        try {
          const local = await api('/prepare', { method: 'POST', body: {} })
          setStatus((current) => ({ ...(current ?? {}), local }))
        } catch (caught) {
          setError(caught.message)
        } finally {
          setBusy(false)
        }
      }

      const local = status?.local
      return h(
        'div',
        { className: 'dshhw-page' },
        h(Styles),
        h('h3', null, t('title')),
        h('div', { className: 'dshhw-note' }, t('localPanelNote')),
        h(LocalStatus, { local, t }),
        error === undefined ? null : h('div', { className: 'dshhw-error' }, t('error', { message: error })),
        h(
          'div',
          { className: 'dshhw-actions' },
          h(
            'button',
            { type: 'button', className: 'dshhw-btn', disabled: busy, onClick: prepare },
            busy ? t('saving') : t('localPrepare'),
          ),
        ),
      )
    }

    function ConfigPage(props) {
      const t = props.t ?? ((key) => key)
      const [data, setData] = React.useState(undefined)
      const [draft, setDraft] = React.useState(undefined)
      const [initial, setInitial] = React.useState(undefined)
      const [status, setStatus] = React.useState(undefined)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(undefined)
      const [notice, setNotice] = React.useState(undefined)

      React.useEffect(() => {
        let cancelled = false
        api('/config')
          .then((payload) => {
            if (cancelled) return
            setData(payload)
            setDraft({ ...payload.config })
            setInitial({ ...payload.config })
          })
          .catch((caught) => {
            if (!cancelled) setError(caught.message)
          })
        return () => {
          cancelled = true
        }
      }, [])

      React.useEffect(() => {
        let cancelled = false
        const tick = () => {
          api('/status')
            .then((payload) => {
              if (!cancelled) setStatus(payload)
            })
            .catch(() => {})
        }
        tick()
        const timer = setInterval(tick, 3000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [])

      const update = (patch) => setDraft((current) => ({ ...current, ...patch }))

      const save = async () => {
        if (draft === undefined) return
        setBusy(true)
        setError(undefined)
        setNotice(undefined)
        try {
          await api('/config', { method: 'POST', body: { config: draft } })
          setInitial({ ...draft })
          setNotice(t('saved'))
        } catch (caught) {
          setError(caught.message)
        } finally {
          setBusy(false)
        }
      }

      const prepare = async () => {
        setBusy(true)
        setError(undefined)
        setNotice(undefined)
        try {
          const local = await api('/prepare', { method: 'POST', body: { config: draft } })
          setStatus((current) => ({ ...(current ?? {}), local }))
        } catch (caught) {
          setError(caught.message)
        } finally {
          setBusy(false)
        }
      }

      if (draft === undefined) {
        return h(
          'div',
          { className: 'dshhw-page' },
          h(Styles),
          h('h3', null, t('sectionTitle')),
          h('div', { className: 'dshhw-note' }, error ?? t('loading')),
        )
      }

      const resolved = data?.resolved ?? {}
      const local = status?.local ?? data?.local
      return h(
        'div',
        { className: 'dshhw-page' },
        h(Styles),
        h('h3', null, t('sectionTitle')),
        h(LocalStatus, { local, t }),
        h(
          'div',
          { className: 'dshhw-section' },
          h('h4', null, t('paths')),
          h('div', { className: 'dshhw-note' }, t('pathsHint')),
          h(TextField, {
            label: t('dataDir'),
            value: draft.dataDir,
            placeholder: resolved.dataDir ?? data?.defaultDataDir ?? '',
            hint: t('dataDirHint', { def: resolved.dataDir ?? data?.defaultDataDir ?? '' }),
            onChange: (value) => update({ dataDir: value }),
          }),
          h(TextField, {
            label: t('proxy'),
            value: draft.proxy,
            placeholder: data?.defaultProxy ?? '',
            hint: t('proxyHint'),
            onChange: (value) => update({ proxy: value }),
          }),
          h(
            'div',
            { className: 'dshhw-hint' },
            `${t('applied')}: ${resolved.dbFile ?? ''} · ${resolved.envFile ?? ''} · ${resolved.root ?? ''}`,
          ),
          h('h4', { style: { marginTop: '10px' } }, t('models')),
          h('div', { className: 'dshhw-note' }, t('modelsHint')),
          h(TextField, {
            label: t('envEmbeddingBase'),
            value: draft.HORON_EMBEDDING_BASE_URL,
            placeholder: 'https://openrouter.ai/api/v1',
            onChange: (value) => update({ HORON_EMBEDDING_BASE_URL: value }),
          }),
          h(TextField, {
            label: t('envEmbeddingModel'),
            value: draft.HORON_EMBEDDING_MODEL,
            placeholder: 'qwen/qwen3-embedding-8b',
            hint: t('embeddingHint'),
            onChange: (value) => update({ HORON_EMBEDDING_MODEL: value }),
          }),
          h(TextField, {
            label: t('envEmbeddingDimensions'),
            value: draft.HORON_EMBEDDING_DIMENSIONS,
            placeholder: '1024',
            onChange: (value) => update({ HORON_EMBEDDING_DIMENSIONS: value }),
          }),
          h(TextField, {
            label: t('envNamerBase'),
            value: draft.HORON_NAMER_BASE_URL,
            placeholder: 'https://openrouter.ai/api/v1',
            onChange: (value) => update({ HORON_NAMER_BASE_URL: value }),
          }),
          h(TextField, {
            label: t('envNamerModel'),
            value: draft.HORON_NAMER_MODEL,
            placeholder: 'openai/gpt-6-luna',
            onChange: (value) => update({ HORON_NAMER_MODEL: value }),
          }),
          h(TextField, {
            label: t('envJevBase'),
            value: draft.HORON_JEV_BASE_URL,
            placeholder: 'https://openrouter.ai/api/alpha',
            onChange: (value) => update({ HORON_JEV_BASE_URL: value }),
          }),
          h(TextField, {
            label: t('envJevModel'),
            value: draft.HORON_JEV_MODEL,
            placeholder: 'perplexity/pplx-decider-v1.2',
            onChange: (value) => update({ HORON_JEV_MODEL: value }),
          }),
          h('div', { className: 'dshhw-note' }, t('saveNote')),
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              { type: 'button', className: 'dshhw-btn dshhw-btn-primary', disabled: busy || data?.editable === false, onClick: save },
              busy ? t('saving') : t('save'),
            ),
            h(
              'button',
              { type: 'button', className: 'dshhw-btn', disabled: busy || initial === undefined, onClick: () => setDraft({ ...initial }) },
              t('reset'),
            ),
            h('span', { className: 'dshhw-spacer' }),
            h(
              'button',
              { type: 'button', className: 'dshhw-btn', disabled: busy, onClick: prepare },
              busy ? t('saving') : t('localPrepare'),
            ),
          ),
          data?.editable === false ? h('div', { className: 'dshhw-warn' }, t('editBlocked')) : null,
          notice === undefined ? null : h('div', { className: 'dshhw-ok' }, notice),
          error === undefined ? null : h('div', { className: 'dshhw-error' }, t('error', { message: error })),
        ),
      )
    }

    const MAINTENANCE_MANUALS = ['horon-cli', 'horon-circuit', 'horon-plugin']
    const MAINTENANCE_COMMANDS = ['audit', 'compile', 'suggest_name', 'read_hook', 'list_concepts']
    const MAINTENANCE_SET_PROPS = ['role', 'lifespan', 'active', 'on_fire', 'sensor_hook', 'tool_guard']
    const MAINTENANCE_ADAPTERS = [
      'claude-code',
      'codex',
      'antigravity',
      'opencode',
      'dsh',
      'pi',
      'qoder',
      'zcode',
    ]
    const MAINTENANCE_DELETE_KINDS = [
      'name',
      'activation-rule',
      'tag',
      'when_to_read',
      'sensor_hook',
      'tool_guard',
      'inhibition',
    ]
    const MAINTENANCE_DELETE_VALUE_KINDS = new Set(['name', 'tag', 'inhibition'])
    const tokensOf = (value) => String(value ?? '').trim().split(/\s+/).filter(Boolean)

    async function maintenanceRun(command, args) {
      return api('/maintenance/run', { method: 'POST', body: { command, args } })
    }

    function commandPreview(command, args) {
      return ['horon', command, ...args]
        .map((part) => (part === '' || /[^\p{L}\p{N}_@%+=:,./-]/u.test(part) ? JSON.stringify(part) : part))
        .join(' ')
    }

    function commandSummary(command, args) {
      const full = commandPreview(command, args)
      return full.length > 140 ? `${full.slice(0, 137)}…` : full
    }

    function MaintenanceResult({ result, t }) {
      if (result === undefined) return null
      const code = result.code === null || result.code === undefined ? '?' : String(result.code)
      const tone = result.ok ? 'dshhw-ok' : 'dshhw-warn'
      const label = result.timedOut
        ? t('maintResultTimeout', { code })
        : result.ok
          ? t('maintResultOk', { code })
          : t('maintResultFailed', { code })
      return h(
        'div',
        null,
        h('div', { className: tone }, label),
        h('div', { className: 'dshhw-hint' }, t('maintStdout')),
        h('pre', { className: 'dshhw-pre' }, result.stdout || t('maintEmptyOutput')),
        result.stderr
          ? h(
              'div',
              null,
              h('div', { className: 'dshhw-hint' }, t('maintStderr')),
              h('pre', { className: 'dshhw-pre' }, result.stderr),
            )
          : null,
      )
    }

    function maintenanceArgs(command, inputs) {
      if (command === 'audit') {
        const concepts = tokensOf(inputs.auditConcepts)
        if (concepts.length > 0) return ['--concept', ...concepts]
        const tag = String(inputs.auditTag ?? '').trim()
        return tag === '' ? [] : [tag]
      }
      if (command === 'compile') {
        const target = String(inputs.compileTarget ?? '').trim()
        if (target === '') return null
        const assume = tokensOf(inputs.compileAssume)
        return assume.length > 0 ? ['--target', target, '--assume', ...assume] : ['--target', target]
      }
      if (command === 'suggest_name') {
        const concept = String(inputs.suggestConcept ?? '').trim()
        return concept === '' ? null : [concept]
      }
      if (command === 'read_hook') {
        const concepts = tokensOf(inputs.hookConcepts)
        return concepts.length === 0 ? null : concepts
      }
      if (command === 'list_concepts') {
        const tag = String(inputs.listTag ?? '').trim()
        return tag === '' ? [] : ['--tag', tag]
      }
      return []
    }

    function MaintenancePage(props) {
      const t = props.t ?? ((key) => key)
      const [status, setStatus] = React.useState(undefined)
      const [manualName, setManualName] = React.useState(MAINTENANCE_MANUALS[0])
      const [manual, setManual] = React.useState(undefined)
      const [manualLoading, setManualLoading] = React.useState(false)
      const [manualError, setManualError] = React.useState(undefined)
      const [command, setCommand] = React.useState(MAINTENANCE_COMMANDS[0])
      const [inputs, setInputs] = React.useState({
        auditTag: '',
        auditConcepts: '',
        compileTarget: '',
        compileAssume: '',
        suggestConcept: '',
        hookConcepts: '',
        listTag: '',
      })
      const [busy, setBusy] = React.useState(false)
      const [result, setResult] = React.useState(undefined)
      const [error, setError] = React.useState(undefined)

      // Node browser state.
      const [nodeTag, setNodeTag] = React.useState('')
      const [nodeNames, setNodeNames] = React.useState('')
      const [nodeListBusy, setNodeListBusy] = React.useState(false)
      const [nodeListResult, setNodeListResult] = React.useState(undefined)
      const [nodeListError, setNodeListError] = React.useState(undefined)
      const [nodeDetailBusy, setNodeDetailBusy] = React.useState(false)
      const [nodeDetailResult, setNodeDetailResult] = React.useState(undefined)
      const [nodeDetailError, setNodeDetailError] = React.useState(undefined)

      // Tag management state.
      const [tagsBusy, setTagsBusy] = React.useState(false)
      const [tagsResult, setTagsResult] = React.useState(undefined)
      const [tagsError, setTagsError] = React.useState(undefined)
      const [newTag, setNewTag] = React.useState('')
      const [deleteTagName, setDeleteTagName] = React.useState('')

      // Suggestion edge state.
      const [placeSuggested, setPlaceSuggested] = React.useState('')
      const [placeOwner, setPlaceOwner] = React.useState('')
      const [placeRank, setPlaceRank] = React.useState('1')
      const [cutSuggested, setCutSuggested] = React.useState('')
      const [cutOwner, setCutOwner] = React.useState('')
      const [cutBoth, setCutBoth] = React.useState(false)

      // Circuit property state.
      const [setTarget, setSetTarget] = React.useState('')
      const [setProp, setSetProp] = React.useState(MAINTENANCE_SET_PROPS[0])
      const [setValue, setSetValue] = React.useState('plain')
      const [setLifespan, setSetLifespan] = React.useState('')
      const [setActivationRule, setSetActivationRule] = React.useState('')
      const [setMatchPattern, setSetMatchPattern] = React.useState('')
      const [setTool, setSetTool] = React.useState('')
      const [setAdapter, setSetAdapter] = React.useState('')
      const [setArgsPattern, setSetArgsPattern] = React.useState('')
      const [setJev, setSetJev] = React.useState('')
      const [setJevThreshold, setSetJevThreshold] = React.useState('')

      // Node content edit state.
      const [updateTarget, setUpdateTarget] = React.useState('')
      const [updateMode, setUpdateMode] = React.useState('append')
      const [updateAppend, setUpdateAppend] = React.useState('')
      const [updateOld, setUpdateOld] = React.useState('')
      const [updateNew, setUpdateNew] = React.useState('')

      // Delete state.
      const [deleteTarget, setDeleteTarget] = React.useState('')
      const [deleteKind, setDeleteKind] = React.useState('')
      const [deleteValue, setDeleteValue] = React.useState('')

      // Local (non-persistent) recent maintenance operation log.
      const [history, setHistory] = React.useState([])

      // Shared write confirmation/result state.
      const [pendingWrite, setPendingWrite] = React.useState(undefined)
      const [writeBusy, setWriteBusy] = React.useState(false)
      const [writeResult, setWriteResult] = React.useState(undefined)
      const [writeError, setWriteError] = React.useState(undefined)
      const [writeSection, setWriteSection] = React.useState(undefined)

      React.useEffect(() => {
        let cancelled = false
        const tick = () => {
          api('/status')
            .then((payload) => {
              if (!cancelled) setStatus(payload)
            })
            .catch(() => {})
        }
        tick()
        const timer = setInterval(tick, 3000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [])

      React.useEffect(() => {
        let cancelled = false
        setManual(undefined)
        setManualError(undefined)
        setManualLoading(true)
        api(`/maintenance/manual?name=${encodeURIComponent(manualName)}`)
          .then((payload) => {
            if (cancelled) return
            setManual(payload)
            setManualLoading(false)
          })
          .catch((caught) => {
            if (cancelled) return
            setManualError(caught.message)
            setManualLoading(false)
          })
        return () => {
          cancelled = true
        }
      }, [manualName])

      const setInput = (key, value) => setInputs((current) => ({ ...current, [key]: value }))
      const local = status?.local
      const ready = local?.ready === true
      const args = maintenanceArgs(command, inputs)
      const preview =
        args === null
          ? `horon ${command} …`
          : commandPreview(command, args)

      const recordHistory = (runCommand, runArgs, outcome) => {
        const entry = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          at: new Date().toLocaleString(),
          summary: commandSummary(runCommand, runArgs),
          ok: outcome?.ok === true,
          timedOut: outcome?.timedOut === true,
          code:
            outcome?.code === undefined || outcome?.code === null ? '—' : String(outcome.code),
          error: outcome?.error,
        }
        setHistory((current) => [entry, ...current].slice(0, 10))
      }

      const runRecorded = async (runCommand, runArgs) => {
        try {
          const payload = await maintenanceRun(runCommand, runArgs)
          recordHistory(runCommand, runArgs, payload)
          return payload
        } catch (caught) {
          recordHistory(runCommand, runArgs, {
            ok: false,
            code: null,
            error: String(caught?.message ?? caught),
          })
          throw caught
        }
      }

      const loadTags = async ({ record = true } = {}) => {
        setTagsBusy(true)
        setTagsError(undefined)
        try {
          setTagsResult(record ? await runRecorded('list_tags', []) : await maintenanceRun('list_tags', []))
        } catch (caught) {
          setTagsError(caught.message)
        } finally {
          setTagsBusy(false)
        }
      }

      React.useEffect(() => {
        if (!ready) return
        let cancelled = false
        setTagsBusy(true)
        setTagsError(undefined)
        maintenanceRun('list_tags', [])
          .then((payload) => {
            if (!cancelled) setTagsResult(payload)
          })
          .catch((caught) => {
            if (!cancelled) setTagsError(caught.message)
          })
          .finally(() => {
            if (!cancelled) setTagsBusy(false)
          })
        return () => {
          cancelled = true
        }
      }, [ready])

      const listNodes = async () => {
        if (nodeListBusy) return
        setNodeListBusy(true)
        setNodeListError(undefined)
        setNodeListResult(undefined)
        try {
          const tag = nodeTag.trim()
          setNodeListResult(await runRecorded('list_concepts', tag === '' ? [] : ['--tag', tag]))
        } catch (caught) {
          setNodeListError(caught.message)
        } finally {
          setNodeListBusy(false)
        }
      }

      const readNode = async () => {
        if (nodeDetailBusy) return
        const concepts = tokensOf(nodeNames)
        if (concepts.length === 0) {
          setNodeDetailError(t('maintMissingArgs'))
          return
        }
        setNodeDetailBusy(true)
        setNodeDetailError(undefined)
        setNodeDetailResult(undefined)
        try {
          setNodeDetailResult(await runRecorded('read_concept', concepts))
        } catch (caught) {
          setNodeDetailError(caught.message)
        } finally {
          setNodeDetailBusy(false)
        }
      }

      const failWrite = (section, message) => {
        setWriteSection(section)
        setWriteResult(undefined)
        setWriteError(message)
      }

      const askWrite = (section, writeCommand, writeArgs, danger) => {
        if (writeBusy) return
        setWriteSection(section)
        setWriteResult(undefined)
        setWriteError(undefined)
        setPendingWrite({ section, command: writeCommand, args: writeArgs, danger: danger === true })
      }

      const confirmWrite = async () => {
        if (pendingWrite === undefined || writeBusy) return
        const current = pendingWrite
        setWriteBusy(true)
        setWriteResult(undefined)
        setWriteError(undefined)
        try {
          const payload = await runRecorded(current.command, current.args)
          setWriteResult(payload)
          setPendingWrite(undefined)
          if (payload.ok && (current.command === 'create_tag' || current.command === 'delete_tag'))
            loadTags({ record: false })
        } catch (caught) {
          setWriteError(caught.message)
          setPendingWrite(undefined)
        } finally {
          setWriteBusy(false)
        }
      }

      const askCreateTag = () => {
        const name = newTag.trim()
        if (name === '') return failWrite('tag', t('maintMissingArgs'))
        askWrite('tag', 'create_tag', [name], false)
      }

      const askDeleteTag = () => {
        const name = deleteTagName.trim()
        if (name === '') return failWrite('tag', t('maintMissingArgs'))
        askWrite('tag', 'delete_tag', [name], true)
      }

      const askPlace = () => {
        const suggested = placeSuggested.trim()
        const owner = placeOwner.trim()
        const rank = placeRank.trim()
        if (suggested === '' || owner === '' || rank === '')
          return failWrite('edges', t('maintMissingArgs'))
        if (!/^\d+$/.test(rank) || Number(rank) < 1 || Number(rank) > 1_000_000)
          return failWrite('edges', t('maintInvalidArgs'))
        askWrite('edges', 'place', [suggested, '--in', owner, '--at', rank], false)
      }

      const askCut = () => {
        const suggested = tokensOf(cutSuggested)
        const owner = cutOwner.trim()
        if (suggested.length === 0 || owner === '')
          return failWrite('edges', t('maintMissingArgs'))
        askWrite(
          'edges',
          'cut',
          [...suggested, '--from', owner, ...(cutBoth ? ['--both'] : [])],
          true,
        )
      }

      const askSet = () => {
        const target = setTarget.trim()
        const value = setValue.trim()
        if (target === '' || value === '') return failWrite('circuit', t('maintMissingArgs'))
        const writeArgs = [target, setProp, value]
        if (setProp === 'role') {
          if (value === 'sensor' && setLifespan !== '')
            writeArgs.push('--lifespan', setLifespan)
          if ((value === 'logic' || value === 'guard') && setActivationRule.trim() !== '')
            writeArgs.push('--activation-rule', setActivationRule.trim())
        }
        if (setProp === 'sensor_hook') {
          if (setMatchPattern.trim() !== '')
            writeArgs.push('--match-pattern', setMatchPattern.trim())
          if (setTool.trim() !== '') writeArgs.push('--tool', setTool.trim())
          if (setAdapter !== '') writeArgs.push('--adapter', setAdapter)
          for (const question of setJev
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean))
            writeArgs.push('--jev', question)
          if (setJevThreshold.trim() !== '') {
            const threshold = Number(setJevThreshold.trim())
            if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1)
              return failWrite('circuit', t('maintInvalidArgs'))
            writeArgs.push('--jev-threshold', setJevThreshold.trim())
          }
        }
        if (setProp === 'tool_guard') {
          if (setArgsPattern.trim() !== '')
            writeArgs.push('--args-pattern', setArgsPattern.trim())
          if (setAdapter !== '') writeArgs.push('--adapter', setAdapter)
        }
        askWrite('circuit', 'set', writeArgs, true)
      }

      const askUpdate = () => {
        const target = updateTarget.trim()
        if (target === '') return failWrite('edit', t('maintMissingArgs'))
        if (target.startsWith('-')) return failWrite('edit', t('maintInvalidArgs'))
        let writeArgs
        if (updateMode === 'append') {
          if (updateAppend.trim() === '') return failWrite('edit', t('maintMissingArgs'))
          if (updateAppend.startsWith('-')) return failWrite('edit', t('maintInvalidArgs'))
          writeArgs = [target, 'content', '--append', updateAppend]
        } else {
          if (updateOld.trim() === '' || updateNew.trim() === '')
            return failWrite('edit', t('maintMissingArgs'))
          if (updateOld.startsWith('-') || updateNew.startsWith('-'))
            return failWrite('edit', t('maintInvalidArgs'))
          writeArgs = [target, 'content', '--old', updateOld, '--new', updateNew]
        }
        askWrite('edit', 'update', writeArgs, true)
      }

      const askDelete = () => {
        const target = deleteTarget.trim()
        if (target === '') return failWrite('delete', t('maintMissingArgs'))
        if (target.startsWith('-')) return failWrite('delete', t('maintInvalidArgs'))
        if (deleteKind === '') return askWrite('delete', 'delete', [target], true)
        if (MAINTENANCE_DELETE_VALUE_KINDS.has(deleteKind)) {
          const value = deleteValue.trim()
          if (value === '') return failWrite('delete', t('maintMissingArgs'))
          if (value.startsWith('-')) return failWrite('delete', t('maintInvalidArgs'))
          return askWrite('delete', 'delete', [target, deleteKind, value], true)
        }
        askWrite('delete', 'delete', [target, deleteKind], true)
      }

      const run = async () => {
        if (busy) return
        const currentArgs = maintenanceArgs(command, inputs)
        if (currentArgs === null) {
          setError(t('maintMissingArgs'))
          return
        }
        setBusy(true)
        setError(undefined)
        setResult(undefined)
        try {
          setResult(await runRecorded(command, currentArgs))
        } catch (caught) {
          setError(caught.message)
        } finally {
          setBusy(false)
        }
      }

      const commandFields = () => {
        if (command === 'audit') {
          return [
            h(TextField, {
              key: 'auditTag',
              label: t('maintAuditTag'),
              value: inputs.auditTag,
              hint: t('maintAuditTagHint'),
              onChange: (value) => setInput('auditTag', value),
            }),
            h(TextField, {
              key: 'auditConcepts',
              label: t('maintAuditConcepts'),
              value: inputs.auditConcepts,
              hint: t('maintAuditConceptsHint'),
              onChange: (value) => setInput('auditConcepts', value),
            }),
          ]
        }
        if (command === 'compile') {
          return [
            h(TextField, {
              key: 'compileTarget',
              label: t('maintCompileTarget'),
              value: inputs.compileTarget,
              hint: t('maintCompileTargetHint'),
              onChange: (value) => setInput('compileTarget', value),
            }),
            h(TextField, {
              key: 'compileAssume',
              label: t('maintCompileAssume'),
              value: inputs.compileAssume,
              hint: t('maintCompileAssumeHint'),
              onChange: (value) => setInput('compileAssume', value),
            }),
          ]
        }
        if (command === 'suggest_name') {
          return h(TextField, {
            key: 'suggestConcept',
            label: t('maintSuggestConcept'),
            value: inputs.suggestConcept,
            hint: t('maintSuggestConceptHint'),
            onChange: (value) => setInput('suggestConcept', value),
          })
        }
        if (command === 'read_hook') {
          return h(TextField, {
            key: 'hookConcepts',
            label: t('maintHookConcepts'),
            value: inputs.hookConcepts,
            hint: t('maintHookConceptsHint'),
            onChange: (value) => setInput('hookConcepts', value),
          })
        }
        return h(TextField, {
          key: 'listTag',
          label: t('maintListTag'),
          value: inputs.listTag,
          hint: t('maintListTagHint'),
          onChange: (value) => setInput('listTag', value),
        })
      }

      const adapterOptions = [
        { value: '', label: t('maintAdapterNone') },
        ...MAINTENANCE_ADAPTERS.map((name) => ({ value: name, label: name })),
      ]
      const deleteKindOptions = [
        { value: '', label: t('maintDeleteKindNone') },
        { value: 'name', label: t('maintDeleteKindName') },
        { value: 'activation-rule', label: t('maintDeleteKindActivationRule') },
        { value: 'tag', label: t('maintDeleteKindTag') },
        { value: 'when_to_read', label: t('maintDeleteKindWhenToRead') },
        { value: 'sensor_hook', label: t('maintDeleteKindSensorHook') },
        { value: 'tool_guard', label: t('maintDeleteKindToolGuard') },
        { value: 'inhibition', label: t('maintDeleteKindInhibition') },
      ]

      const setValueField = () => {
        if (setProp === 'role') {
          return h(SelectField, {
            label: t('maintSetValue'),
            value: setValue,
            options: ['plain', 'sensor', 'logic', 'guard'],
            hint: t('maintSetValueHintRole'),
            onChange: setSetValue,
          })
        }
        if (setProp === 'lifespan') {
          return h(SelectField, {
            label: t('maintSetValue'),
            value: setValue,
            options: ['turn', 'session', 'permanent'],
            hint: t('maintSetValueHintLifespan'),
            onChange: setSetValue,
          })
        }
        if (setProp === 'active') {
          return h(SelectField, {
            label: t('maintSetValue'),
            value: setValue,
            options: ['0', '1'],
            hint: t('maintSetValueHintActive'),
            onChange: setSetValue,
          })
        }
        const hint =
          setProp === 'on_fire'
            ? t('maintSetValueHintOnFire')
            : setProp === 'sensor_hook'
              ? t('maintSetValueHintSensorHook')
              : t('maintSetValueHintToolGuard')
        return h(TextField, {
          label: t('maintSetValue'),
          value: setValue,
          hint,
          onChange: setSetValue,
        })
      }

      const confirmPanel = (section) => {
        if (pendingWrite === undefined || pendingWrite.section !== section) return null
        return h(
          'div',
          null,
          h('h4', null, t('maintConfirmTitle')),
          h('div', { className: 'dshhw-note' }, t('maintConfirmNote')),
          h('div', { className: 'dshhw-preview' }, commandPreview(pendingWrite.command, pendingWrite.args)),
          pendingWrite.danger ? h('div', { className: 'dshhw-warn' }, t('maintConfirmDanger')) : null,
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn dshhw-btn-primary',
                disabled: writeBusy || !ready,
                onClick: confirmWrite,
              },
              writeBusy ? t('maintRunning') : t('maintConfirmButton'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                disabled: writeBusy,
                onClick: () => setPendingWrite(undefined),
              },
              t('maintCancel'),
            ),
          ),
        )
      }

      const writeFeedback = (section) => {
        if (writeSection !== section) return null
        return h(
          'div',
          null,
          writeError === undefined
            ? null
            : h('div', { className: 'dshhw-error' }, t('error', { message: writeError })),
          h(MaintenanceResult, { result: writeResult, t }),
        )
      }

      return h(
        'div',
        { className: 'dshhw-page' },
        h(Styles),
        h('h3', null, t('maintTitle')),
        h('div', { className: 'dshhw-note' }, t('maintNote')),
        h(LocalStatus, { local, t }),
        local !== undefined && !ready ? h('div', { className: 'dshhw-warn' }, t('maintNotReady')) : null,
        h(
          'div',
          { className: 'dshhw-section' },
          h('h4', null, t('maintManual')),
          h('div', { className: 'dshhw-note' }, t('maintManualHint')),
          h(
            'div',
            { className: 'dshhw-tabs' },
            MAINTENANCE_MANUALS.map((name) =>
              h(
                'button',
                {
                  key: name,
                  type: 'button',
                  className: name === manualName ? 'dshhw-btn dshhw-btn-primary' : 'dshhw-btn',
                  onClick: () => setManualName(name),
                },
                name,
              ),
            ),
          ),
          manualLoading ? h('div', { className: 'dshhw-note' }, t('maintManualLoading')) : null,
          manualError === undefined
            ? null
            : h('div', { className: 'dshhw-error' }, t('maintManualFailed', { message: manualError })),
          manual === undefined
            ? null
            : h(
                'div',
                null,
                h('div', { className: 'dshhw-hint' }, manual.path ?? ''),
                h('pre', { className: 'dshhw-pre' }, manual.content ?? ''),
              ),
        ),
        h(
          'div',
          { className: 'dshhw-section' },
          h('h4', null, t('maintRun')),
          h('div', { className: 'dshhw-note' }, t('maintRunNote')),
          h(
            Field,
            { label: t('maintCommand') },
            h(
              'select',
              {
                className: 'dshhw-input',
                value: command,
                onChange: (event) => {
                  setCommand(event.target.value)
                  setResult(undefined)
                  setError(undefined)
                },
              },
              MAINTENANCE_COMMANDS.map((name) => h('option', { key: name, value: name }, name)),
            ),
          ),
          commandFields(),
          h('div', { className: 'dshhw-hint' }, `${t('maintPreview')}: ${preview}`),
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn dshhw-btn-primary',
                disabled: busy || !ready || args === null,
                onClick: run,
              },
              busy ? t('maintRunning') : t('maintRunButton'),
            ),
          ),
          error === undefined ? null : h('div', { className: 'dshhw-error' }, t('error', { message: error })),
          h(MaintenanceResult, { result, t }),
        ),
        h(
          'div',
          { className: 'dshhw-section' },
          h('h4', null, t('maintNodes')),
          h('div', { className: 'dshhw-note' }, t('maintNodesNote')),
          h(TextField, {
            label: t('maintNodeTag'),
            value: nodeTag,
            hint: t('maintNodeTagHint'),
            onChange: setNodeTag,
          }),
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                disabled: nodeListBusy || !ready,
                onClick: listNodes,
              },
              nodeListBusy ? t('maintRunning') : t('maintListNodes'),
            ),
          ),
          nodeListError === undefined
            ? null
            : h('div', { className: 'dshhw-error' }, t('error', { message: nodeListError })),
          h(MaintenanceResult, { result: nodeListResult, t }),
          h(TextField, {
            label: t('maintNodeDetail'),
            value: nodeNames,
            hint: t('maintNodeDetailHint'),
            onChange: setNodeNames,
          }),
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                disabled: nodeDetailBusy || !ready || tokensOf(nodeNames).length === 0,
                onClick: readNode,
              },
              nodeDetailBusy ? t('maintRunning') : t('maintReadNode'),
            ),
          ),
          nodeDetailError === undefined
            ? null
            : h('div', { className: 'dshhw-error' }, t('error', { message: nodeDetailError })),
          h(MaintenanceResult, { result: nodeDetailResult, t }),
        ),
        h(
          'div',
          { className: 'dshhw-section' },
          h('h4', null, t('maintEdit')),
          h('div', { className: 'dshhw-note' }, t('maintEditNote')),
          h(TextField, {
            label: t('maintEditTarget'),
            value: updateTarget,
            onChange: setUpdateTarget,
          }),
          h(SelectField, {
            label: t('maintEditMode'),
            value: updateMode,
            options: [
              { value: 'append', label: t('maintEditModeAppend') },
              { value: 'replace', label: t('maintEditModeReplace') },
            ],
            onChange: setUpdateMode,
          }),
          updateMode === 'append'
            ? h(TextArea, {
                label: t('maintEditAppend'),
                value: updateAppend,
                rows: 4,
                hint: t('maintEditAppendHint'),
                onChange: setUpdateAppend,
              })
            : h(
                React.Fragment,
                null,
                h(TextArea, {
                  key: 'old',
                  label: t('maintEditOld'),
                  value: updateOld,
                  rows: 3,
                  hint: t('maintEditOldHint'),
                  onChange: setUpdateOld,
                }),
                h(TextArea, {
                  key: 'new',
                  label: t('maintEditNew'),
                  value: updateNew,
                  rows: 3,
                  hint: t('maintEditNewHint'),
                  onChange: setUpdateNew,
                }),
              ),
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                disabled:
                  !ready ||
                  writeBusy ||
                  updateTarget.trim() === '' ||
                  (updateMode === 'append'
                    ? updateAppend.trim() === ''
                    : updateOld.trim() === '' || updateNew.trim() === ''),
                onClick: askUpdate,
              },
              t('maintEditButton'),
            ),
          ),
          confirmPanel('edit'),
          writeFeedback('edit'),
        ),
        h(
          'div',
          { className: 'dshhw-section' },
          h('h4', null, t('maintDelete')),
          h('div', { className: 'dshhw-note' }, t('maintDeleteNote')),
          h(TextField, {
            label: t('maintDeleteTarget'),
            value: deleteTarget,
            onChange: setDeleteTarget,
          }),
          h(SelectField, {
            label: t('maintDeleteKind'),
            value: deleteKind,
            options: deleteKindOptions,
            onChange: setDeleteKind,
          }),
          deleteKind !== '' && MAINTENANCE_DELETE_VALUE_KINDS.has(deleteKind)
            ? h(TextField, {
                label: t('maintDeleteValue'),
                value: deleteValue,
                hint: t('maintDeleteValueHint'),
                onChange: setDeleteValue,
              })
            : null,
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                disabled:
                  !ready ||
                  writeBusy ||
                  deleteTarget.trim() === '' ||
                  (MAINTENANCE_DELETE_VALUE_KINDS.has(deleteKind) && deleteValue.trim() === ''),
                onClick: askDelete,
              },
              t('maintDeleteButton'),
            ),
          ),
          confirmPanel('delete'),
          writeFeedback('delete'),
        ),
        h(
          'div',
          { className: 'dshhw-section' },
          h('h4', null, t('maintTags')),
          h('div', { className: 'dshhw-note' }, t('maintTagsNote')),
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                disabled: tagsBusy || !ready,
                onClick: loadTags,
              },
              tagsBusy ? t('maintTagListLoading') : t('maintRefreshTags'),
            ),
          ),
          tagsError === undefined
            ? null
            : h('div', { className: 'dshhw-error' }, t('error', { message: tagsError })),
          h('div', { className: 'dshhw-hint' }, t('maintTagList')),
          h(MaintenanceResult, { result: tagsResult, t }),
          h(TextField, {
            label: t('maintCreateTag'),
            value: newTag,
            hint: t('maintCreateTagHint'),
            onChange: setNewTag,
          }),
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                disabled: !ready || writeBusy || newTag.trim() === '',
                onClick: askCreateTag,
              },
              t('maintCreateTagButton'),
            ),
          ),
          h(TextField, {
            label: t('maintDeleteTag'),
            value: deleteTagName,
            hint: t('maintDeleteTagHint'),
            onChange: setDeleteTagName,
          }),
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                disabled: !ready || writeBusy || deleteTagName.trim() === '',
                onClick: askDeleteTag,
              },
              t('maintDeleteTagButton'),
            ),
          ),
          confirmPanel('tag'),
          writeFeedback('tag'),
        ),
        h(
          'div',
          { className: 'dshhw-section' },
          h('h4', null, t('maintEdges')),
          h('div', { className: 'dshhw-note' }, t('maintEdgesNote')),
          h(TextField, {
            label: t('maintPlaceSuggested'),
            value: placeSuggested,
            hint: t('maintPlaceSuggestedHint'),
            onChange: setPlaceSuggested,
          }),
          h(TextField, {
            label: t('maintPlaceOwner'),
            value: placeOwner,
            hint: t('maintPlaceOwnerHint'),
            onChange: setPlaceOwner,
          }),
          h(TextField, {
            label: t('maintPlaceRank'),
            value: placeRank,
            hint: t('maintPlaceRankHint'),
            onChange: setPlaceRank,
          }),
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                disabled:
                  !ready ||
                  writeBusy ||
                  placeSuggested.trim() === '' ||
                  placeOwner.trim() === '' ||
                  placeRank.trim() === '',
                onClick: askPlace,
              },
              t('maintPlaceButton'),
            ),
          ),
          h(TextField, {
            label: t('maintCutSuggested'),
            value: cutSuggested,
            hint: t('maintCutSuggestedHint'),
            onChange: setCutSuggested,
          }),
          h(TextField, {
            label: t('maintCutOwner'),
            value: cutOwner,
            hint: t('maintCutOwnerHint'),
            onChange: setCutOwner,
          }),
          h(
            'label',
            { className: 'dshhw-check' },
            h('input', {
              type: 'checkbox',
              checked: cutBoth,
              onChange: (event) => setCutBoth(event.target.checked),
            }),
            t('maintCutBoth'),
          ),
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                disabled:
                  !ready ||
                  writeBusy ||
                  tokensOf(cutSuggested).length === 0 ||
                  cutOwner.trim() === '',
                onClick: askCut,
              },
              t('maintCutButton'),
            ),
          ),
          confirmPanel('edges'),
          writeFeedback('edges'),
        ),
        h(
          'div',
          { className: 'dshhw-section' },
          h('h4', null, t('maintCircuit')),
          h('div', { className: 'dshhw-note' }, t('maintCircuitNote')),
          h(TextField, {
            label: t('maintSetTarget'),
            value: setTarget,
            onChange: setSetTarget,
          }),
          h(SelectField, {
            label: t('maintSetProp'),
            value: setProp,
            options: MAINTENANCE_SET_PROPS,
            onChange: (value) => {
              setSetProp(value)
              setSetValue(
                value === 'role'
                  ? 'plain'
                  : value === 'lifespan'
                    ? 'session'
                    : value === 'active'
                      ? '1'
                      : '',
              )
            },
          }),
          setValueField(),
          setProp === 'role' && setValue === 'sensor'
            ? h(SelectField, {
                label: t('maintSetLifespan'),
                value: setLifespan,
                options: [
                  { value: '', label: '—' },
                  'turn',
                  'session',
                  'permanent',
                ],
                onChange: setSetLifespan,
              })
            : null,
          setProp === 'role' && (setValue === 'logic' || setValue === 'guard')
            ? h(TextField, {
                label: t('maintSetActivationRule'),
                value: setActivationRule,
                onChange: setSetActivationRule,
              })
            : null,
          setProp === 'sensor_hook'
            ? h(
                React.Fragment,
                null,
                h(TextField, {
                  key: 'matchPattern',
                  label: t('maintSetMatchPattern'),
                  value: setMatchPattern,
                  onChange: setSetMatchPattern,
                }),
                h(TextField, {
                  key: 'tool',
                  label: t('maintSetTool'),
                  value: setTool,
                  onChange: setSetTool,
                }),
                h(SelectField, {
                  key: 'adapter',
                  label: t('maintSetAdapter'),
                  value: setAdapter,
                  options: adapterOptions,
                  onChange: setSetAdapter,
                }),
                h(TextArea, {
                  key: 'jev',
                  label: t('maintSetJev'),
                  value: setJev,
                  onChange: setSetJev,
                }),
                h(TextField, {
                  key: 'jevThreshold',
                  label: t('maintSetJevThreshold'),
                  value: setJevThreshold,
                  onChange: setSetJevThreshold,
                }),
              )
            : null,
          setProp === 'tool_guard'
            ? h(
                React.Fragment,
                null,
                h(TextField, {
                  key: 'argsPattern',
                  label: t('maintSetArgsPattern'),
                  value: setArgsPattern,
                  onChange: setSetArgsPattern,
                }),
                h(SelectField, {
                  key: 'adapter',
                  label: t('maintSetAdapter'),
                  value: setAdapter,
                  options: adapterOptions,
                  onChange: setSetAdapter,
                }),
              )
            : null,
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                disabled: !ready || writeBusy || setTarget.trim() === '' || setValue.trim() === '',
                onClick: askSet,
              },
              t('maintSetButton'),
            ),
          ),
          confirmPanel('circuit'),
          writeFeedback('circuit'),
        ),
        h(
          'div',
          { className: 'dshhw-section' },
          h('h4', null, t('maintHistory')),
          h('div', { className: 'dshhw-note' }, t('maintHistoryNote')),
          history.length === 0
            ? null
            : h(
                'div',
                { className: 'dshhw-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dshhw-btn',
                    onClick: () => setHistory([]),
                  },
                  t('maintHistoryClear'),
                ),
              ),
          history.length === 0
            ? h('div', { className: 'dshhw-hint' }, t('maintHistoryEmpty'))
            : h(
                'div',
                { className: 'dshhw-history' },
                history.map((entry) =>
                  h(
                    'div',
                    { key: entry.id, className: 'dshhw-history-item' },
                    h('span', { className: 'dshhw-history-time' }, entry.at),
                    h(
                      'span',
                      { className: entry.ok ? 'dshhw-ok' : 'dshhw-warn' },
                      entry.timedOut
                        ? t('maintHistoryTimeout')
                        : entry.ok
                          ? t('maintHistoryOk')
                          : t('maintHistoryFailed'),
                    ),
                    h(
                      'span',
                      { className: 'dshhw-history-exit' },
                      t('maintHistoryExit', { code: entry.code }),
                    ),
                    h('span', { className: 'dshhw-history-cmd' }, entry.summary),
                    entry.error === undefined
                      ? null
                      : h('div', { className: 'dshhw-error' }, entry.error),
                  ),
                ),
              ),
        ),
      )
    }

    // ── Horon graph page ─────────────────────────────────────
    // A dependency-free SVG galaxy view: nodes are clustered around their
    // dominant Tag's hub node, laid out deterministically, and colored by
    // role using DSH theme tokens (never hard-coded light colors).
    const GRAPH_ROLES = ['plain', 'sensor', 'logic', 'guard']
    const GRAPH_ROLE_COLORS = {
      plain: 'var(--dsw-alias-label-secondary)',
      sensor: 'var(--dsw-alias-state-business-primary)',
      logic: 'var(--dsw-alias-state-warn-primary)',
      guard: 'var(--dsw-alias-state-error-primary)',
    }
    const GRAPH_ACTIVE_COLOR = 'var(--dsw-alias-brand-primary)'
    const GRAPH_LINK_KINDS = ['directed', 'undirected', 'or', 'inhibition', 'association']
    const GRAPH_HUE_COUNT = 7
    const GRAPH_VIEW_W = 1000
    const GRAPH_VIEW_H = 680
    const GRAPH_GOLDEN = 2.399963229728653

    function graphRoleOf(value) {
      return GRAPH_ROLES.includes(value) ? value : 'plain'
    }

    function graphRoleLabel(role, t) {
      if (role === 'sensor') return t('graphRoleSensor')
      if (role === 'logic') return t('graphRoleLogic')
      if (role === 'guard') return t('graphRoleGuard')
      return t('graphRolePlain')
    }

    function graphHueColor(hue) {
      if (hue === undefined || hue === null) return 'var(--dsw-alias-label-tertiary)'
      const index = ((hue % GRAPH_HUE_COUNT) + GRAPH_HUE_COUNT) % GRAPH_HUE_COUNT
      return `var(--dshhw-graph-hue-${index})`
    }

    function graphFormatBytes(bytes) {
      const value = Number(bytes) || 0
      if (value <= 0) return '0 B'
      if (value < 1024) return `${value} B`
      return `${(value / 1024).toFixed(1)} KB`
    }

    function normalizeGraph(payload) {
      const rawNodes = Array.isArray(payload?.nodes) ? payload.nodes : []
      const rawLinks = Array.isArray(payload?.links) ? payload.links : []
      const nodes = rawNodes.map((raw, index) => ({
        id: Number.isFinite(Number(raw?.id)) ? Number(raw.id) : index + 1,
        name: String(raw?.name ?? raw?.id ?? ''),
        role: graphRoleOf(raw?.role),
        is_active: raw?.is_active ? 1 : 0,
        lifespan: raw?.lifespan ?? null,
        activation_type: raw?.activation_type ?? null,
        when_to_read: raw?.when_to_read ?? null,
        degree: Number(raw?.degree) || 0,
        tags: Array.isArray(raw?.tags) ? raw.tags.map((tag) => String(tag)) : [],
        byte_size: Number(raw?.byte_size) || 0,
      }))
      const idSet = new Set(nodes.map((node) => node.id))
      const links = []
      for (const raw of rawLinks) {
        const source = Number(typeof raw?.source === 'object' ? raw.source?.id : raw?.source)
        const target = Number(typeof raw?.target === 'object' ? raw.target?.id : raw?.target)
        if (!idSet.has(source) || !idSet.has(target)) continue
        links.push({
          source,
          target,
          relation_id: raw?.relation_id ?? null,
          status: raw?.status ?? null,
          kind: GRAPH_LINK_KINDS.includes(raw?.kind) ? raw.kind : 'directed',
        })
      }
      const stats = payload?.stats && typeof payload.stats === 'object' ? payload.stats : {}
      return { nodes, links, stats }
    }

    function buildGraphLayout(graph) {
      const nodes = graph.nodes
      const nodeById = new Map(nodes.map((node) => [node.id, node]))

      // Tag membership counts and hub nodes (a concept whose name equals the Tag).
      const count = new Map()
      for (const node of nodes) for (const tag of node.tags) count.set(tag, (count.get(tag) ?? 0) + 1)

      const idByName = new Map()
      for (const node of nodes) if (!idByName.has(node.name)) idByName.set(node.name, node.id)

      const hubOf = new Map()
      const hubSize = new Map()
      for (const [tag, members] of count) {
        if (members < 2) continue
        const id = idByName.get(tag)
        if (id !== undefined) {
          hubOf.set(tag, id)
          hubSize.set(id, members)
        }
      }

      const hueOf = new Map()
      const rankedTags = [...count.entries()]
        .filter(([, members]) => members >= 2)
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      rankedTags.forEach(([tag], index) => hueOf.set(tag, index % GRAPH_HUE_COUNT))

      // Each node joins its dominant Tag cluster; a hub node joins its own Tag.
      const clusterOf = new Map()
      for (const node of nodes) {
        if (node.tags.includes(node.name) && (count.get(node.name) ?? 0) >= 2) {
          clusterOf.set(node.id, node.name)
          continue
        }
        let best
        for (const tag of node.tags) {
          const members = count.get(tag) ?? 0
          if (members < 2) continue
          if (best === undefined || members > (count.get(best) ?? 0)) best = tag
        }
        if (best !== undefined) clusterOf.set(node.id, best)
      }

      const groups = new Map()
      const loose = []
      for (const node of nodes) {
        const tag = clusterOf.get(node.id)
        if (tag === undefined) {
          loose.push(node.id)
          continue
        }
        if (!groups.has(tag)) groups.set(tag, [])
        groups.get(tag).push(node.id)
      }

      const clusters = [...groups.entries()]
        .map(([tag, ids]) => ({ tag, ids, hub: hubOf.get(tag), weight: count.get(tag) ?? ids.length }))
        .sort(
          (a, b) =>
            b.weight - a.weight ||
            b.ids.length - a.ids.length ||
            (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0),
        )
      if (loose.length > 0) clusters.push({ tag: undefined, ids: loose, hub: undefined, weight: loose.length })

      const radiusOf = (node) => {
        const size = hubSize.get(node.id) ?? 0
        if (size > 0) return 3.6 + Math.sqrt(size) * 0.9
        return (
          3.2 +
          Math.min(1.8, (node.byte_size / 1024) * 0.35) +
          Math.min(1.2, node.degree * 0.35)
        )
      }

      const pos = new Map()
      const centers = []
      let cursor = 0
      clusters.forEach((cluster, clusterIndex) => {
        const members =
          cluster.hub === undefined
            ? cluster.ids
            : cluster.ids.filter((id) => id !== cluster.hub)
        const blobRadius = members.length === 0 ? 12 : 18 + 12 * Math.sqrt(members.length)
        const clusterRadius = blobRadius + 18
        let center
        for (let attempt = 0; attempt < 4000; attempt++) {
          const candidate = cursor + attempt
          const radius = 18 * Math.sqrt(candidate)
          const angle = candidate * GRAPH_GOLDEN + 0.4
          const x = Math.cos(angle) * radius
          const y = Math.sin(angle) * radius * 0.74
          if (centers.every((c) => Math.hypot(c.x - x, c.y - y) >= c.radius + clusterRadius + 8)) {
            center = { x, y }
            cursor = candidate + 1
            break
          }
        }
        if (center === undefined) {
          const fallback = centers.length
          center = { x: 80 + (fallback % 8) * 180, y: 80 + Math.floor(fallback / 8) * 180 }
        }
        centers.push({ x: center.x, y: center.y, radius: clusterRadius })
        const phase = clusterIndex * 1.37
        if (cluster.hub !== undefined) pos.set(cluster.hub, { x: center.x, y: center.y })
        members.forEach((id, index) => {
          const angle = index * GRAPH_GOLDEN + phase
          const radius = 14 + 12 * Math.sqrt(index)
          pos.set(id, {
            x: center.x + Math.cos(angle) * radius,
            y: center.y + Math.sin(angle) * radius * 0.86,
          })
        })
      })

      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (const node of nodes) {
        const point = pos.get(node.id) ?? { x: 0, y: 0 }
        const radius = radiusOf(node)
        minX = Math.min(minX, point.x - radius)
        maxX = Math.max(maxX, point.x + radius)
        minY = Math.min(minY, point.y - radius)
        maxY = Math.max(maxY, point.y + radius)
      }
      if (nodes.length === 0) {
        minX = minY = maxX = maxY = 0
      }
      const pad = 40
      const scale = Math.min(
        (GRAPH_VIEW_W - pad * 2) / Math.max(1, maxX - minX),
        (GRAPH_VIEW_H - pad * 2) / Math.max(1, maxY - minY),
      )
      const offsetX = (GRAPH_VIEW_W - (maxX - minX) * scale) / 2 - minX * scale
      const offsetY = (GRAPH_VIEW_H - (maxY - minY) * scale) / 2 - minY * scale
      const radiusScale = Math.max(0.55, Math.min(2.2, scale))

      const placedNodes = nodes.map((node) => {
        const point = pos.get(node.id) ?? { x: 0, y: 0 }
        const cluster = clusterOf.get(node.id)
        return {
          ...node,
          x: point.x * scale + offsetX,
          y: point.y * scale + offsetY,
          r: Math.max(2.2, radiusOf(node) * radiusScale),
          hubSize: hubSize.get(node.id) ?? 0,
          cluster,
          hue: cluster === undefined ? undefined : hueOf.get(cluster),
        }
      })

      // Circuit links from the backend plus one faint spoke per member → Tag hub.
      const links = graph.links.map((link) => ({ ...link }))
      for (const node of nodes) {
        const tag = clusterOf.get(node.id)
        if (tag === undefined) continue
        const hub = hubOf.get(tag)
        if (hub === undefined || hub === node.id) continue
        links.push({
          source: node.id,
          target: hub,
          relation_id: null,
          status: null,
          kind: 'tag',
          hue: hueOf.get(tag),
        })
      }

      return {
        nodes: placedNodes,
        links,
        byId: new Map(placedNodes.map((node) => [node.id, node])),
        hubIds: new Set(hubOf.values()),
        nodeById,
      }
    }

    function GraphLegendIcon({ role, active }) {
      const color = active ? GRAPH_ACTIVE_COLOR : GRAPH_ROLE_COLORS[role] ?? GRAPH_ROLE_COLORS.plain
      if (role === 'sensor') {
        return h(
          'svg',
          { viewBox: '0 0 12 12', 'aria-hidden': true },
          h('circle', { cx: 6, cy: 6, r: 4.2, fill: 'none', stroke: color, strokeWidth: 1.6 }),
          h('circle', { cx: 6, cy: 6, r: 1.5, fill: color }),
        )
      }
      if (role === 'logic') {
        return h(
          'svg',
          { viewBox: '0 0 12 12', 'aria-hidden': true },
          h('path', { d: 'M6 1.2 10.8 6 6 10.8 1.2 6Z', fill: color }),
        )
      }
      if (role === 'guard') {
        return h(
          'svg',
          { viewBox: '0 0 12 12', 'aria-hidden': true },
          h('rect', { x: 2.2, y: 2.2, width: 7.6, height: 7.6, rx: 1, fill: color }),
        )
      }
      return h(
        'svg',
        { viewBox: '0 0 12 12', 'aria-hidden': true },
        h('circle', { cx: 6, cy: 6, r: 4, fill: color }),
      )
    }

    function GraphPage(props) {
      const t = props.t ?? ((key) => key)
      const [data, setData] = React.useState(undefined)
      const [loading, setLoading] = React.useState(true)
      const [error, setError] = React.useState(undefined)
      const [reloadKey, setReloadKey] = React.useState(0)
      const [query, setQuery] = React.useState('')
      const [tagFilter, setTagFilter] = React.useState('')
      const [roleFilter, setRoleFilter] = React.useState('')
      const [showTagLinks, setShowTagLinks] = React.useState(true)
      const [selectedId, setSelectedId] = React.useState(undefined)
      const [hoveredId, setHoveredId] = React.useState(undefined)
      const [readState, setReadState] = React.useState(undefined)

      React.useEffect(() => {
        let cancelled = false
        setLoading(true)
        setError(undefined)
        api('/graph')
          .then((payload) => {
            if (cancelled) return
            setData(normalizeGraph(payload))
            setLoading(false)
          })
          .catch((caught) => {
            if (cancelled) return
            setError(String(caught?.message ?? caught))
            setLoading(false)
          })
        return () => {
          cancelled = true
        }
      }, [reloadKey])

      React.useEffect(() => {
        if (selectedId === undefined || data === undefined) return
        if (!data.nodes.some((node) => node.id === selectedId)) setSelectedId(undefined)
      }, [data, selectedId])

      React.useEffect(() => {
        if (tagFilter === '' || data === undefined) return
        if (!data.nodes.some((node) => node.tags.includes(tagFilter))) setTagFilter('')
      }, [data, tagFilter])

      const layout = React.useMemo(() => (data === undefined ? undefined : buildGraphLayout(data)), [data])

      const tagCounts = React.useMemo(() => {
        const counts = new Map()
        if (data !== undefined) {
          for (const node of data.nodes) {
            for (const tag of node.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
          }
        }
        return [...counts.entries()].sort(
          (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
        )
      }, [data])

      const stats = React.useMemo(() => {
        const computed = { nodes: 0, links: 0, plain: 0, sensors: 0, logic: 0, guards: 0, tags: 0, lit: 0 }
        if (data === undefined) return computed
        computed.nodes = data.nodes.length
        computed.links = data.links.length
        const tagSet = new Set()
        for (const node of data.nodes) {
          if (node.role === 'sensor') computed.sensors += 1
          else if (node.role === 'logic') computed.logic += 1
          else if (node.role === 'guard') computed.guards += 1
          else computed.plain += 1
          if (node.is_active) computed.lit += 1
          for (const tag of node.tags) tagSet.add(tag)
        }
        computed.tags = tagSet.size
        const provided = data.stats ?? {}
        for (const key of Object.keys(computed)) {
          if (typeof provided[key] === 'number' && Number.isFinite(provided[key])) {
            computed[key] = provided[key]
          }
        }
        return computed
      }, [data])

      const queryTokens = React.useMemo(
        () => query.trim().toLowerCase().split(/\s+/).filter(Boolean),
        [query],
      )

      const visibleIds = React.useMemo(() => {
        const ids = new Set()
        if (data === undefined) return ids
        for (const node of data.nodes) {
          if (roleFilter !== '' && node.role !== roleFilter) continue
          if (tagFilter !== '' && !node.tags.includes(tagFilter)) continue
          if (queryTokens.length > 0) {
            const haystack = `${node.name}\n${node.when_to_read ?? ''}\n${node.tags.join(' ')}`.toLowerCase()
            if (!queryTokens.every((token) => haystack.includes(token))) continue
          }
          ids.add(node.id)
        }
        return ids
      }, [data, roleFilter, tagFilter, queryTokens])

      const selected =
        data === undefined || selectedId === undefined
          ? undefined
          : data.nodes.find((node) => node.id === selectedId)

      const refresh = () => {
        if (!loading) setReloadKey((current) => current + 1)
      }

      const selectNode = (id) => {
        setSelectedId(id)
        setReadState(undefined)
      }

      const readBody = () => {
        if (selected === undefined) return
        const nodeId = selected.id
        setReadState({ id: nodeId, loading: true, result: undefined, error: undefined })
        maintenanceRun('read_concept', [String(nodeId)])
          .then((payload) => {
            setReadState((current) =>
              current?.id === nodeId
                ? { id: nodeId, loading: false, result: payload, error: undefined }
                : current,
            )
          })
          .catch((caught) => {
            setReadState((current) =>
              current?.id === nodeId
                ? { id: nodeId, loading: false, result: undefined, error: String(caught?.message ?? caught) }
                : current,
            )
          })
      }

      if (data === undefined) {
        return h(
          'div',
          { className: 'dshhw-page dshhw-graph-page' },
          h(Styles),
          h('h3', null, t('graphTitle')),
          loading
            ? h('div', { className: 'dshhw-note' }, t('graphLoading'))
            : h(
                'div',
                null,
                h('div', { className: 'dshhw-error' }, t('graphError', { message: error ?? '' })),
                h(
                  'div',
                  { className: 'dshhw-actions' },
                  h(
                    'button',
                    { type: 'button', className: 'dshhw-btn dshhw-btn-primary', disabled: loading, onClick: refresh },
                    t('graphRetry'),
                  ),
                ),
              ),
        )
      }

      const layer = layout
      const placedById = layer.byId
      const focusId =
        hoveredId !== undefined && visibleIds.has(hoveredId) ? hoveredId : selectedId
      const visibleNodes = layer.nodes.filter((node) => visibleIds.has(node.id))
      const visibleLinks = layer.links.filter((link) => {
        if (link.kind === 'tag' && !showTagLinks) return false
        return visibleIds.has(link.source) && visibleIds.has(link.target)
      })

      // Labels: hubs, selected/hovered and search matches only; skip overlaps so
      // dense graphs stay readable. The layout itself shows every node as a dot.
      const labelCandidates = []
      for (const node of visibleNodes) {
        const isFocus = node.id === focusId || node.id === selectedId
        const isHub = layer.hubIds.has(node.id)
        const isSearch = queryTokens.length > 0
        if (!isFocus && !isHub && !isSearch) continue
        labelCandidates.push({
          node,
          isFocus,
          isHub,
          priority: isFocus ? 3 : isHub ? 2 : 1,
        })
      }
      labelCandidates.sort(
        (a, b) =>
          b.priority - a.priority ||
          b.node.hubSize - a.node.hubSize ||
          b.node.degree - a.node.degree ||
          a.node.id - b.node.id,
      )
      const placedBoxes = []
      const labels = []
      const maxLabels = queryTokens.length > 0 ? 80 : 200
      for (const candidate of labelCandidates) {
        if (labels.length >= maxLabels && !candidate.isFocus) continue
        const node = candidate.node
        const text = node.name.length > 18 ? `${node.name.slice(0, 17)}…` : node.name
        const fontSize = candidate.isHub && !candidate.isFocus ? 12 : 11
        let width = 0
        for (const character of text) {
          width += character.codePointAt(0) > 0x2e80 ? fontSize : fontSize * 0.6
        }
        const x0 = Math.max(2, Math.min(GRAPH_VIEW_W - width - 2, node.x - width / 2))
        const y0 = node.y + node.r + 4
        const box = { x0, y0, x1: x0 + width, y1: y0 + fontSize + 2 }
        const overlaps = placedBoxes.some(
          (placed) =>
            box.x0 < placed.x1 + 2 &&
            box.x1 > placed.x0 - 2 &&
            box.y0 < placed.y1 + 2 &&
            box.y1 > placed.y0 - 2,
        )
        if (!candidate.isFocus && overlaps) continue
        placedBoxes.push(box)
        labels.push({
          node,
          text,
          fontSize,
          isHub: candidate.isHub,
          isFocus: candidate.isFocus,
          x: x0,
          y: y0 + fontSize,
        })
      }

      const canvas =
        data.nodes.length === 0
          ? h(
              'div',
              { className: 'dshhw-graph-canvas' },
              h(
                'div',
                { className: 'dshhw-graph-empty' },
                h('strong', null, t('graphEmpty')),
                t('graphEmptyHint'),
              ),
            )
          : visibleNodes.length === 0
            ? h(
                'div',
                { className: 'dshhw-graph-canvas' },
                h('div', { className: 'dshhw-graph-empty' }, t('graphFilteredEmpty')),
              )
            : h(
                'div',
                { className: 'dshhw-graph-canvas' },
                h(
                  'svg',
                  {
                    className: 'dshhw-graph-svg',
                    viewBox: `0 0 ${GRAPH_VIEW_W} ${GRAPH_VIEW_H}`,
                    preserveAspectRatio: 'xMidYMid meet',
                    role: 'img',
                    'aria-label': t('graphTitle'),
                  },
                  h(
                    'g',
                    { className: 'dshhw-graph-links' },
                    visibleLinks.map((link, index) => {
                      const source = placedById.get(link.source)
                      const target = placedById.get(link.target)
                      if (source === undefined || target === undefined) return null
                      const classes = ['dshhw-graph-link', `dshhw-graph-link-${link.kind}`]
                      if (link.status === 'active') classes.push('dshhw-graph-link-active')
                      else if (link.status === 'inactive') classes.push('dshhw-graph-link-inactive')
                      if (
                        focusId !== undefined &&
                        (link.source === focusId || link.target === focusId)
                      ) {
                        classes.push('dshhw-graph-link-focus')
                      }
                      return h('line', {
                        key: `l${index}`,
                        className: classes.join(' '),
                        x1: source.x,
                        y1: source.y,
                        x2: target.x,
                        y2: target.y,
                        style:
                          link.kind === 'tag' ? { stroke: graphHueColor(link.hue) } : undefined,
                      })
                    }),
                  ),
                  h(
                    'g',
                    { className: 'dshhw-graph-nodes' },
                    visibleNodes.map((node) => {
                      const color = node.is_active
                        ? GRAPH_ACTIVE_COLOR
                        : GRAPH_ROLE_COLORS[node.role] ?? GRAPH_ROLE_COLORS.plain
                      const focused = node.id === focusId
                      const isSelected = node.id === selectedId
                      let shape
                      if (node.role === 'sensor') {
                        shape = h(
                          'g',
                          null,
                          h('circle', {
                            className: 'dshhw-graph-shape',
                            cx: node.x,
                            cy: node.y,
                            r: node.r,
                            fill: 'var(--dsw-alias-bg-layer-1)',
                            stroke: color,
                            strokeWidth: Math.max(1.4, node.r * 0.32),
                          }),
                          h('circle', {
                            className: 'dshhw-graph-shape',
                            cx: node.x,
                            cy: node.y,
                            r: Math.max(1.1, node.r * 0.38),
                            fill: color,
                          }),
                        )
                      } else if (node.role === 'logic') {
                        const d = node.r * 1.25
                        shape = h('path', {
                          className: 'dshhw-graph-shape',
                          d: `M${node.x},${node.y - d}L${node.x + d},${node.y}L${node.x},${node.y + d}L${node.x - d},${node.y}Z`,
                          fill: color,
                          stroke: 'none',
                        })
                      } else if (node.role === 'guard') {
                        const s = node.r * 0.95
                        shape = h('rect', {
                          className: 'dshhw-graph-shape',
                          x: node.x - s,
                          y: node.y - s,
                          width: s * 2,
                          height: s * 2,
                          rx: 1,
                          fill: color,
                          stroke: 'none',
                        })
                      } else {
                        shape = h('circle', {
                          className: 'dshhw-graph-shape',
                          cx: node.x,
                          cy: node.y,
                          r: node.r,
                          fill: color,
                          stroke: 'none',
                        })
                      }
                      const halo = node.is_active
                        ? h('circle', {
                            className: 'dshhw-graph-halo',
                            cx: node.x,
                            cy: node.y,
                            r: node.r + 7,
                            fill: 'none',
                            stroke: GRAPH_ACTIVE_COLOR,
                            strokeWidth: 1,
                            opacity: 0.45,
                          })
                        : null
                      const ring =
                        isSelected || focused
                          ? h('circle', {
                              className: 'dshhw-graph-ring',
                              cx: node.x,
                              cy: node.y,
                              r: node.r + 4,
                              fill: 'none',
                              stroke: isSelected
                                ? 'var(--dsw-alias-brand-primary)'
                                : 'var(--dsw-alias-label-primary)',
                              strokeWidth: isSelected ? 1.6 : 1.1,
                            })
                          : null
                      return h(
                        'g',
                        {
                          key: `n${node.id}`,
                          className: node.is_active
                            ? 'dshhw-graph-node dshhw-graph-node-active'
                            : 'dshhw-graph-node',
                          'data-node-id': node.id,
                          onClick: () => selectNode(node.id),
                          onMouseEnter: () => setHoveredId(node.id),
                          onMouseLeave: () =>
                            setHoveredId((current) => (current === node.id ? undefined : current)),
                        },
                        h('circle', {
                          cx: node.x,
                          cy: node.y,
                          r: Math.max(6, node.r + 2),
                          fill: 'transparent',
                        }),
                        halo,
                        ring,
                        shape,
                      )
                    }),
                  ),
                  h(
                    'g',
                    { className: 'dshhw-graph-labels', pointerEvents: 'none' },
                    labels.map((label) =>
                      h(
                        'text',
                        {
                          key: `t${label.node.id}`,
                          className: label.isFocus
                            ? 'dshhw-graph-label dshhw-graph-label-focus'
                            : label.isHub
                              ? 'dshhw-graph-label dshhw-graph-label-hub'
                              : 'dshhw-graph-label',
                          x: label.x,
                          y: label.y,
                          style: { fontSize: `${label.fontSize}px` },
                        },
                        label.text,
                      ),
                    ),
                  ),
                ),
              )

      const filterBar = h(
        'div',
        { className: 'dshhw-graph-filters' },
        h(
          Field,
          { label: t('graphSearch') },
          h('input', {
            className: 'dshhw-input',
            value: query,
            placeholder: t('graphSearchPlaceholder'),
            spellCheck: false,
            onChange: (event) => setQuery(event.target.value),
          }),
        ),
        h(
          Field,
          { label: t('graphTag') },
          h(
            'select',
            {
              className: 'dshhw-input',
              value: tagFilter,
              onChange: (event) => setTagFilter(event.target.value),
            },
            h('option', { value: '' }, t('graphTagAll')),
            tagCounts.map(([tag, members]) =>
              h('option', { key: tag, value: tag }, `${tag} (${members})`),
            ),
          ),
        ),
        h(
          Field,
          { label: t('graphRole') },
          h(
            'select',
            {
              className: 'dshhw-input',
              value: roleFilter,
              onChange: (event) => setRoleFilter(event.target.value),
            },
            h('option', { value: '' }, t('graphRoleAll')),
            GRAPH_ROLES.map((role) =>
              h('option', { key: role, value: role }, graphRoleLabel(role, t)),
            ),
          ),
        ),
        h(
          'label',
          { className: 'dshhw-check' },
          h('input', {
            type: 'checkbox',
            checked: showTagLinks,
            onChange: (event) => setShowTagLinks(event.target.checked),
          }),
          t('graphShowTagLinks'),
        ),
      )

      const legend = h(
        'div',
        { className: 'dshhw-graph-legend' },
        h(
          'span',
          { className: 'dshhw-graph-legend-item' },
          h('strong', null, stats.nodes),
          ' ',
          t('graphStatsNodes'),
        ),
        h(
          'span',
          { className: 'dshhw-graph-legend-item' },
          h('strong', null, stats.links),
          ' ',
          t('graphStatsLinks'),
        ),
        h('span', { className: 'dshhw-graph-legend-sep' }),
        h(
          'span',
          { className: 'dshhw-graph-legend-item' },
          h(GraphLegendIcon, { role: 'plain' }),
          h('strong', null, stats.plain),
          ' ',
          t('graphStatsPlain'),
        ),
        h(
          'span',
          { className: 'dshhw-graph-legend-item' },
          h(GraphLegendIcon, { role: 'sensor' }),
          h('strong', null, stats.sensors),
          ' ',
          t('graphStatsSensors'),
        ),
        h(
          'span',
          { className: 'dshhw-graph-legend-item' },
          h(GraphLegendIcon, { role: 'logic' }),
          h('strong', null, stats.logic),
          ' ',
          t('graphStatsLogic'),
        ),
        h(
          'span',
          { className: 'dshhw-graph-legend-item' },
          h(GraphLegendIcon, { role: 'guard' }),
          h('strong', null, stats.guards),
          ' ',
          t('graphStatsGuards'),
        ),
        h('span', { className: 'dshhw-graph-legend-sep' }),
        h(
          'span',
          { className: 'dshhw-graph-legend-item' },
          h('strong', null, stats.tags),
          ' ',
          t('graphStatsTags'),
        ),
        h(
          'span',
          { className: 'dshhw-graph-legend-item' },
          h(GraphLegendIcon, { role: 'plain', active: true }),
          h('strong', null, stats.lit),
          ' ',
          t('graphStatsLit'),
        ),
      )

      let detail = null
      if (selected !== undefined) {
        const activeRead = readState !== undefined && readState.id === selected.id ? readState : undefined
        const detailRows = [
          h('dt', { key: 'k-id' }, t('graphDetailId')),
          h('dd', { key: 'v-id' }, String(selected.id)),
          h('dt', { key: 'k-role' }, t('graphDetailRole')),
          h('dd', { key: 'v-role' }, graphRoleLabel(selected.role, t)),
          h('dt', { key: 'k-tags' }, t('graphDetailTags')),
          h(
            'dd',
            { key: 'v-tags' },
            selected.tags.length === 0
              ? t('graphDetailNone')
              : h(
                  'div',
                  { className: 'dshhw-graph-tags' },
                  selected.tags.map((tag) =>
                    h('span', { key: tag, className: 'dshhw-graph-tag' }, tag),
                  ),
                ),
          ),
          h('dt', { key: 'k-when' }, t('graphDetailWhenToRead')),
          h(
            'dd',
            { key: 'v-when' },
            selected.when_to_read ? String(selected.when_to_read) : t('graphDetailNone'),
          ),
          h('dt', { key: 'k-degree' }, t('graphDetailDegree')),
          h('dd', { key: 'v-degree' }, String(selected.degree)),
          h('dt', { key: 'k-size' }, t('graphDetailByteSize')),
          h(
            'dd',
            { key: 'v-size' },
            `${graphFormatBytes(selected.byte_size)} (${selected.byte_size} B)`,
          ),
          h('dt', { key: 'k-active' }, t('graphDetailActive')),
          h(
            'dd',
            { key: 'v-active' },
            selected.is_active ? t('graphDetailActiveYes') : t('graphDetailActiveNo'),
          ),
        ]
        if (selected.lifespan) {
          detailRows.push(
            h('dt', { key: 'k-lifespan' }, t('graphDetailLifespan')),
            h('dd', { key: 'v-lifespan' }, String(selected.lifespan)),
          )
        }
        if (selected.activation_type) {
          detailRows.push(
            h('dt', { key: 'k-activation' }, t('graphDetailActivation')),
            h('dd', { key: 'v-activation' }, String(selected.activation_type)),
          )
        }
        detail = h(
          'div',
          { className: 'dshhw-graph-detail' },
          h(
            'div',
            { className: 'dshhw-graph-detail-head' },
            h('h4', null, selected.name),
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn',
                onClick: () => {
                  setSelectedId(undefined)
                  setReadState(undefined)
                },
              },
              t('graphDetailClose'),
            ),
          ),
          h('dl', { className: 'dshhw-graph-detail-grid' }, detailRows),
          h(
            'div',
            { className: 'dshhw-graph-detail-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshhw-btn dshhw-btn-primary',
                disabled: activeRead?.loading === true,
                onClick: readBody,
              },
              activeRead?.loading === true ? t('graphReading') : t('graphReadBody'),
            ),
          ),
          h('div', { className: 'dshhw-hint' }, t('graphReadNote')),
          activeRead?.error === undefined
            ? null
            : h('div', { className: 'dshhw-error' }, t('graphReadFailed', { message: activeRead.error })),
          h(MaintenanceResult, { result: activeRead?.result, t }),
        )
      }

      return h(
        'div',
        { className: 'dshhw-page dshhw-graph-page' },
        h(Styles),
        h(
          'div',
          { className: 'dshhw-graph-head' },
          h(
            'div',
            null,
            h('h3', null, t('graphTitle')),
            h('div', { className: 'dshhw-note' }, t('graphNote')),
          ),
          h(
            'div',
            { className: 'dshhw-actions' },
            h(
              'button',
              { type: 'button', className: 'dshhw-btn', disabled: loading, onClick: refresh },
              loading ? t('graphRefreshing') : t('graphRefresh'),
            ),
          ),
        ),
        error === undefined
          ? null
          : h('div', { className: 'dshhw-error' }, t('graphError', { message: error })),
        h(
          'div',
          { className: 'dshhw-graph' },
          filterBar,
          h(
            'div',
            { className: detail === null ? 'dshhw-graph-body' : 'dshhw-graph-body has-detail' },
            canvas,
            detail,
          ),
          legend,
          visibleNodes.length === data.nodes.length
            ? null
            : h(
                'div',
                { className: 'dshhw-hint' },
                t('graphVisible', { shown: visibleNodes.length, total: data.nodes.length }),
              ),
        ),
        detail === null ? h('div', { className: 'dshhw-note' }, t('graphDetailHint')) : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-horon: dictionaries')
        const t = ctx.locale.bind(NS)

        ctx.slots.inject('cockpit.page', () =>
          ctx.slots.register(
            {
              name: 'cockpit.page',
              key: PANEL_ID,
              order: 20,
              label: () => t('nav'),
              locale: NS,
              inject: () => ({ t }),
            },
            Console,
          ),
        )

        ctx.slots.inject('cockpit.page', () =>
          ctx.slots.register(
            {
              name: 'cockpit.page',
              key: 'horon-graph',
              order: 22,
              label: () => t('graphNav'),
              locale: NS,
              inject: () => ({ t }),
            },
            GraphPage,
          ),
        )

        ctx.slots.inject('cockpit.page', () =>
          ctx.slots.register(
            {
              name: 'cockpit.page',
              key: 'horon-settings',
              order: 25,
              label: () => t('sectionTitle'),
              locale: NS,
              inject: () => ({ t }),
            },
            ConfigPage,
          ),
        )

        ctx.slots.inject('cockpit.page', () =>
          ctx.slots.register(
            {
              name: 'cockpit.page',
              key: 'horon-maintenance',
              order: 30,
              label: () => t('maintNav'),
              locale: NS,
              inject: () => ({ t }),
            },
            MaintenancePage,
          ),
        )
      },
    }
  },
})
