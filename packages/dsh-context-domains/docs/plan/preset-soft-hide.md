# 预设级 skill 软隐藏（开发方案）

事项：`preset-soft-hide`（dsh-context-domains）
日期：2026-12-22
范围：驾驶舱「技能」页的预设级 skill 可见性控制；不改用户级 / 插件级 / 项目级现有行为。

## 分级控制模型（总览）

| 级别 | 控制方式 | 对 agent 的效果 | 对磁盘的效果 |
|---|---|---|---|
| 用户级 | 硬控：目录搬进 / 搬出 `$DSH_HOME/context-domains/disabled/<root>/<name>` | 目录列表与扫描都看不到 | 目录离开扫描根 |
| 预设级 | **软控（本方案）**：agent scope 重投同名 `modelInvocable:false` stub | 模型 skill 目录与 `skill` 工具看不到；用户 `/name` 仍可用 | **不动**：`SKILL.md` 仍在原根，扫描仍可读到 |
| 插件级 | 插件启停（`pluginManager.setPluginEnabled`） | provider 注销，skill 消失 | 包文件不动 |
| 项目级 | **只读，不做任何控制**（skill 属于 git 仓库） | — | — |

## 用户目标

1. 在技能页「预设级」给每条 skill 一个开关：关闭后，**agent 看不到这个 skill**——
   新建 / 恢复 / 已在线的会话在下一步都不再在 `<available_skills>` 目录与 `skill` 工具里看到它；
2. **但主动扫描仍能扫到**：不搬文件、不改 preset 声明，磁盘上的 `SKILL.md` 保持原样，
   `ls` / `find` / `grep` / `read` 照样能读到；
3. 用户手动 `/名字` 调用仍拿到真实正文（`userInvocable` 与 `content` 原样保留）；
4. 开关可逆、可持久：重启 dsh / HMR 重载后从 `state.json` 重放；关掉后页面上仍有入口再打开；
5. 降级要说出来（skills 服务不可见 / 注册失败要在 `/catalog` 与页面上显示）；
6. 项目级不加任何开关；用户级硬开关保持现状；
7. `npm run verify` 全绿 + 3080 实测通过。

## 非目标

- 不搬预设级 skill 的文件，不改 `node_modules/@deepseek-ai/dsh-web-app/presets/*.patch.yml`；
- 不改 preset 声明的 `excludedSkills`（见「方案比较」）；
- 不引入工具拦截 / 会话级整块开关 / 「域」概念；
- 不给项目级加硬控或软控。

## 现状基线

- 技能页已有级别筛选（用户 / 插件 / 预设 / 项目）；用户级可硬开关、插件级可整组启停；
- `lib/catalog.js` 通过 `presetScopes(ctx)` + `readSkills({ scope: scope.key })` 读各 preset 层；
- 预设级当前样本（3080）：`dsh-doc`、`dsh-upgrade-plugin`，`scopes = standard / ptc / cordis`，
  文件在 `/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/`；
- DSH `dsh-tool-skill` 用 `isModelInvocable(skill)` 过滤会话目录与 `skill` 工具；
  `ctx.skills` 注册表按「global → scope 链（远→近）」合并，最近层赢同名；
  `agent.ctx` 的 scope 键就是 Agent 对象（`createScope(loopCtx, this)`）；
- 旧版 `lib/apply.js`（v0.3 领域设计）曾用「agent scope 重投同名 stub」作为 skill 通道，
  后随领域概念一并移除；本方案在 **preset 级、按名字** 的范围内重新启用该机制。

## 方案比较

| 方案 | 做法 | 优点 | 问题 | 结论 |
|---|---|---|---|---|
| A. preset 声明 `excludedSkills` | 改 `dsh-web-app/presets/*.patch.yml` 里 `tool-skill.config.excludedSkills` | 官方软开关，模型目录 / skill 工具 / `/name` 全遮 | 容器里 node_modules 是 root 只读；不重启/新建 preset revision 不生效；升级会被覆盖；profile patch 够不到 preset 子节点 | 不选（操作面太重） |
| B. 改 SKILL.md frontmatter `disable-model-invocation: true` | 编辑包内文件 | 语义现成，可被 watcher 实时感知 | 同样要写 root-owned 包文件；被多个 preset 共用，分不细；升级覆盖；会改掉别人共享的源文件 | 不选 |
| C. **agent scope 同名 stub** | 运行时在 agent scope `skills.register({...真实定义, invocation.modelInvocable=false})` | 不碰文件 / 不改声明；在线会话下一步生效；可逆；跨 preset 共享也自然；用户 `/name` 保留正文 | 依赖 `agent.ctx`、`skills.register` 契约；需跟踪 agent 生命周期 | **采用** |

### C 的关键点

1. **先撤后投**：每次重算先撤销旧 stub，再 `skills.list({ scope: agent, cwd })` 读真实定义，
   避免读到自己的遮罩；随后逐个 `skills.register(shadowSkill(definition))`。
2. **只挑预设级**：`planHiddenTargets` 里用 `skillLevel(summary) === 'preset'` 过滤，
   用户级 / 项目级 / 插件级同名项不被遮罩。
3. **stub 只改一个字段**：`invocation.modelInvocable = false`，其余字段（`description` /
   `whenToUse` / `content` / `resourceBase` / `path` / `provider` / `source`）照抄，
   所以 `/name` 仍注入真实正文。
4. **生命周期**：`agent/created` 时 attach（注册前完成遮罩，第一份目录就不含隐藏项）；
   `agent/disposed` 时撤销并删记录；插件启动 / HMR 重载时 `attachLive()` 补活着的 agent；
   插件卸载时 `disposeAll()` 撤销所有 stub（stub 的 Cordis effect 挂在 agent ctx 上，
   但撤销入口仍要留在本插件手里）。
5. **并发**：每个 agent 一条串行队列（`entry.queue`），避免开关连点 / 事件交错时
   旧 disposer 覆盖新注册。

## 数据与接口

### state.json（v4）

```json
{
  "version": 4,
  "compaction": {},
  "disabledSkills": [],
  "disabledPlugins": [],
  "providerPlugins": {},
  "hiddenPresetSkills": ["dsh-doc"],
  "updatedAt": 0
}
```

- `hiddenPresetSkills`：预设级 skill 名字数组（非空字符串、去重保序）。
- 旧 v1/v2/v3 文档读取时保留既有字段、`hiddenPresetSkills` 缺省为空；`domains` / `sessions` 继续丢弃。

### HTTP API（前缀 `/context-domains/api`）

| 端点 | 说明 |
|---|---|
| `POST /preset-skills/toggle` | `{ name, enabled }`；`enabled=false` 隐藏，`true` 恢复。校验 kebab-case 名字；写 state 后立即 `applyAll()`；返回 `{ name, enabled, mask }` |
| `GET /catalog`（新增字段） | 预设级行带 `hidden: boolean`；`hiddenPresetSkills: [{name, orphan}]`；`presetMask: { agents, masked, degraded }` |

### 前端（`client.js` 技能页）

- 「预设级」行加 `Switch`（checked = agent 可见；关 = 隐藏），已有 `阅读` 按钮保留；
- 隐藏后 `模型` flag 置灰，增加 `已隐藏` flag；行 `data-off="true"`；
- `hiddenPresetSkills` 里已不在目录的名字显示为 `已不在目录` 行，保留开关以便恢复；
- 页头：`隐藏 N`；页尾：`presetMask.degraded` 非空时显示降级文案；
- 操作成功提示：`已对 agent 隐藏（文件没动，扫描仍能扫到）；运行中的对话下一步生效`。

## 边界与已知取舍

1. **粒度**：当前按 **skill 名** 一份名单。同一文件被多个 preset 挂载（如 `dsh-doc` 在
   standard / ptc / cordis）时一起隐藏。若将来需要「只在某个 preset 里隐藏」，
   存储改为 `(preset, name)` 对、UI 行内按 `scopes` 展开多个开关即可（`planHiddenTargets`
   仍按 agent 视角过滤，天然支持）。
2. **效果时点**：在线会话在**下一步**由 `dsh-tool-skill` 检测目录摘要变化并追加替换目录；
   已生成的旧目录消息不回收（DSH 既有语义）。新建 / 恢复会话创建时即带遮罩。
3. **「看不到」的范围**：只保证模型 skill 目录与 `skill` 工具；模型若主动读文件（`read` / `grep`）
   仍能拿到正文——这正是「软」的定义。用户 `/name` 仍可用，行为等价于
   `disable-model-invocation: true`（但不改文件）。
4. **非预设级同名**：`planHiddenTargets` 要求当前赢家 `skillLevel === 'preset'`，
   所以同名的项目级 / 用户级定义不会被误遮罩。
5. **降级**：`skills` 服务不可见或 register 抛错时，记录到 `entry.degraded`，由
   `/catalog.presetMask.degraded` 与页面底部展示；不阻塞会话创建（`attach` 出错只记日志）。
6. **DSH 版本**：依赖 0.3 的 `agent.ctx` / `skills.list|get|register`（0.2 的旧领域代码也用过
   同一路径）；若升级破坏该契约，`presetMask.degraded` 会显现而不是静默。

## todo

1. [x] **状态与存储**：`lib/store.js` v4，`hiddenPresetSkills` 归一（去重、丢坏值）；
   `test/store.test.js` 更新。验收：空文档含新字段，旧 v3 文档可读，坏值丢弃。
2. [x] **遮罩模块**：`lib/preset-hide.js`（`planHiddenTargets` / `shadowSkill` /
   `createPresetMasker`）。验收：单测覆盖只挑预设级、stub 只改 `modelInvocable`、先撤后投、
   skills 不可见时降级。
3. [x] **运行时接线**：`lib/runtime.js` 创建 masker、`agent/created` attach、`agent/disposed` detach、
   `attachLive()`、插件卸载 `disposeAll()`；HTTP 传入 masker。
4. [x] **API 与 catalog**：`POST /preset-skills/toggle`；`/catalog` 返回 `hidden` /
   `hiddenPresetSkills` / `presetMask`。验收：名字非 kebab-case 返回 400；开关后状态可回读。
5. [x] **前端开关**：技能页预设级 Switch、orphan 行、计数与降级提示。
6. [x] **单测 / verify**：新增 `test/preset-hide.test.js`；`npm run verify` 36 tests 全绿。
7. [x] **3080 实测**：
   - 隐藏 `dsh-doc` → `presetMask={agents:2, masked:2, degraded:[]}`；
     新会话的 skill 目录不含 `dsh-doc`（`dsh-upgrade-plugin` 等仍在）；
   - 恢复 → 同一会话下一步追加替换目录，`dsh-doc` 回来；state 恢复为空名单；
   - 预设 skill 文件 mtime 未变。
   - 测试遗留：新建了会话 `session-fc598…` 的 ping 回合（已留在 3080，可按需清理）。
8. [x] **文档对齐**：`README.md`（行为 / 接口 / state）、`AGENTS.md`（页面可写项改为四件事）。
9. [ ] **发布（待定）**：bump 版本 → `CHANGELOG.md` 记一条 → 推包级标签
   `dsh-context-domains-v<version>`；是否现在发由用户决定。
10. [ ] **可选增强（未做，等需求）**：
    - 按 preset 粒度的隐藏开关（UI 行内按 scopes 展开）；
    - 子 agent / 多会话的回归测试（当前逻辑走 `agent/created`，子 agent 同样经过注册）；
    - 若以后 `dsh-tool-skill.excludedSkills` 可通过 profile 配置，再评估是否需要迁移到官方开关。

## 验收标准（汇总）

- `npm run verify` 全绿；
- 技能页预设级开关可点，关 → `/catalog` 的该行 `hidden=true`，`presetMask.masked` 增加；
- 新会话 skill 目录不出现被隐藏名字；恢复后同会话下一步（或新会话）重新出现；
- `ls` / `find` / `grep` 原 SKILL.md 路径仍存在且可读；
- 用户 `/名字` 仍能拿到完整正文；
- 项目级没有任何控制入口；用户级硬开关行为不变；
- 重启 dsh / HMR 重载后隐藏名单仍生效（由 state 重放给新 / 活着的 agent）。
