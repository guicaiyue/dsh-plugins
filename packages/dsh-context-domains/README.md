# dsh-context-domains

在驾驶舱里按级别看 skill，并接管上下文压缩阈值。

> **v0.5 起移除了「领域」概念。** 早期的设计是「一批 skill / tool 的命名集合 + 会话级整块开关」，
> 那是在还没摸清 DSH 加载机制时留下的草稿：skill 的可见性由 preset 组合、运行时注册与磁盘根
> 决定，领域这层抽象既遮不干净，也加不了东西。现在插件做三件事：**列 skill**、
> **按级别 / 按会话预设控制 skill 可见性**、**调压缩阈值**。

## 它做什么

1. **驾驶舱 → 技能页**：把所有 skill 按级别列出来——用户级 / 插件级 / 预设级 / 项目级，
   带来源 provider、模型/用户可调用状态、搜索与级别筛选。项目级按当前活着的会话 cwd
   分组展示，**只读**（项目里的 skill 归 git 仓库管，不在这里搬动）。
   会话头右侧的技能弹层只列项目级 skill。
   - **用户级**：每个 skill 一个开关。关掉 = 把 `<root>/<name>` 整个目录搬到
     `$DSH_HOME/context-domains/disabled/<root>/<name>`（agent 扫不到），打开再搬回去；
   - **插件级**：同一个 provider 的 skill 归成一组，**只能整组开关**——走宿主的
     `pluginManager.setPluginEnabled`，等于在 profile 里启停这个插件行；匹配不到插件行的组只读；
   - **预设级**：软隐藏开关。关掉 = 不搬文件、不改 preset 声明，只在每个 live agent 的
     scope 里重投一个同名 runtime skill，把 `modelInvocable` 改成 `false`：
     agent 的 skill 目录与 `skill` 工具看不到它，`/名字` 手动调用仍拿得到真实正文；
     磁盘上的 `SKILL.md` 一行没动，主动扫描（`ls` / `find` / `grep` / `read`）照样找得到。
     对在线会话的下一步生效，新建 / 恢复的会话创建时自动补上；插件重启后从 state 重放。
2. **驾驶舱 → 技能预设页**：维护「技能预设」——一条预设 = 名字 + 可选说明 + 保留名单
   （只限制 skill，不改工具 / 人格）。勾选的 skill 会被保留；未勾选的（用户 / 插件 / 预设 /
   项目级）都会从该会话 agent 的目录与 `skill` 工具里隐藏。新建 / 编辑 / 删除都在这里。
   **新会话页**（hero 行）有「技能预设」下拉：选中后这个会话的 agent 看不到预设里的 skill
   （还是 agent scope 同名 stub 的软隐藏：模型目录与 `skill` 工具看不到，文件仍在盘上可扫描；
   项目级 skill 不参与）。选择按会话存；改预设 / 删预设 / 改选择都会立即重算在线 agent 的遮罩。
   保留名单只对会话实际能看到的 skill 有意义：skill 的 `scopes` 决定它在哪种 agent preset 的会话里出现
   （例如 `archify` 只在 `archify-projects*` 会话可见，标准模式会话本来就没有它）。预设编辑页把
   「标准会话可见」和「只在特定会话 preset 可见」分开列，预设列表和下拉会标出「标准会话全隐藏」的预设。
3. **压缩阈值计数器**：页面右上角 `− N +`，单位 10 万 token（2 = 20 万）。
   它就是上下文压缩的触发线：到数就压，**改完下一轮生效，不用重启 dsh**。

## 级别怎么判

级别不是「存在哪」，而是「谁是它的来源」（`lib/catalog.js#skillLevel`）：

| 级别 | 来源 | 典型位置 |
| --- | --- | --- |
| 用户级 | filesystem 的 `user-*` 源 | `~/.dsh/skills`、`~/.agents/skills` |
| 插件级 | runtime 注册；以及任何非 filesystem/runtime 的 provider | `ctx.skills.register()`、office、upstream 厂商 provider |
| 预设级 | filesystem 的 `custom` / `bundled` 源 | preset 的 `customSkillDirs`、随包目录 |
| 项目级 | filesystem 的 `project-*` 源 | 仓库根 `.dsh/skills`、`.agents/skills` |

认不出的来源一律按插件级：宁可标成「插件带的」，也不误标成「用户自己的」。

## 接口

| 端点 | 说明 |
| --- | --- |
| `GET /context-domains/api/catalog` | `skills`（非项目级，预设级带 `hidden`）、`skillsByLevel`、`hiddenProject`、`hiddenPresetSkills`、`presetMask`、`compaction`、`discoverComplete` |
| `GET /context-domains/api/health` | 版本、状态文件、压缩预算状态 |
| `POST /context-domains/api/compaction` | `{ tokens }`（单位 10 万）或 `{ budgetTokens }`，返回新预算与状态 |
| `POST /context-domains/api/skills/toggle` | `{ root: 'dsh'\|'agents', name, enabled }`，目录搬进 / 搬出 disabled 目录 |
| `POST /context-domains/api/plugins/toggle` | `{ provider, entryId, moduleName?, enabled }`，启停插件行 |
| `POST /context-domains/api/preset-skills/toggle` | `{ name, enabled }`，预设级 skill 的 agent 级软隐藏 / 恢复 |
| `GET /context-domains/api/presets` | `{ sessionId? }` → 技能预设列表；带 sessionId 时附该会话选中的 `selected` |
| `POST /context-domains/api/presets/save` | `{ id?, name, description?, keep: string[] }`，新建（id 为空）/ 编辑技能预设；旧客户端发 `hidden` 兼容读作 `keep` |
| `POST /context-domains/api/presets/delete` | `{ id }`，删除技能预设并清掉指向它的会话选择 |
| `POST /context-domains/api/session-preset` | `{ sessionId, presetId }`，会话选择 / 清除技能预设（presetId 为空=不限制） |

数据文件 `$DSH_HOME/context-domains/state.json` 存：压缩预算、被关掉的用户 skill
（`disabledSkills`）、被本插件关掉的插件（`disabledPlugins`）、软隐藏的预设级 skill 名单
（`hiddenPresetSkills`，v4 起）、技能预设列表（`skillPresets`，v5 起；v7 起统一为 `keep` 保留名单）、会话→预设选择
（`sessionPresets`，v5 起）。旧文档里的 `domains` / `sessions` 在读取时直接丢弃，不迁移、不回写。

注意：disabled 目录跟 `DSH_HOME` 走。dev 容器里 `DSH_HOME=/data/dsh` 是独立 volume，
所以在容器里关掉的宿主机 skill 会停在那个 volume 里，宿主机上的 dsh 看不到这份「已关闭」状态。

## 样式

页面按设计系统（`dsh-design-system`）写：根元素带 `.dsh-ds`，组件用 `.ds-btn` / `.ds-input` /
`.ds-select` / `.ds-switch` / `.ds-checkbox` / `.ds-card` / `.ds-list` / `.ds-badge` /
`.ds-chip`，尺寸用 `--fs-*` / `--r-*` / `--sp-*` / `--ctl-*`，颜色走角色变量或宿主
`--dsw-alias-*`（在 `.dsh-ds` 内自动映射到当前设计）。
变量都带 fallback，但 `.ds-*` 组件的样式由 `dsh-design-system` 提供：这个插件关掉时，
页面会失去 `.ds-*` 的外观，需要在「技能」页把 `dsh-design-system` 打开。
改样式后跑仓库级设计检查 `pnpm lint:design`（本包基线 0 违规）。

## 安装

```sh
dsh plugin --profile web add link:/path/to/packages/dsh-context-domains
```

## 开发

```sh
cd packages/dsh-context-domains
npm run verify     # 语法检查 + 单元测试
```

只改 `client.js` 走客户端热更；改 `lib/**` / `index.js` / `cordis.patch.yml` 需要重启 dsh
（dev 容器里链接包通常会被 HMR 的 profile 重组带进来，但别指望它）。

## 发版

一次发布 = 推一个包级标签 `dsh-context-domains-v<version>`，其余交给仓库根目录的 workflow；
标签必须与 `package.json` 的 `version` 一致。

```sh
cd packages/dsh-context-domains
npm version patch --no-git-tag-version
git commit -am "chore: release dsh-context-domains vX.Y.Z"
git tag dsh-context-domains-vX.Y.Z && git push origin main --tags
```
