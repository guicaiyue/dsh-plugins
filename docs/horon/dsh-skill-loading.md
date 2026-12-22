# DSH 技能加载：来源、rank、谁能拦住它

依据：`dsh-skill`、`dsh-skill-filesystem`、`dsh-tool-skill`、`dsh-upstream-skills` 的 README 与源码，以及本机 `dsh --profile web --dump-config`（DSH 0.3.0-rc.1）。

## 1. 三层职责

```
磁盘根 100/200/300/400/500/600
        │  dsh-skill-filesystem：扫目录、解析 frontmatter、读正文
        ▼
   ctx.skills 注册表（dsh-skill）：合并 + 按层/rank 裁决 + 校验
        ▲
        │  ctx.skills.register()：插件运行时注册（rank 250，不走磁盘）
        ▼
   dsh-tool-skill：发会话目录（名字+描述）、注册 skill 工具、处理 /name、excludedSkills
```

- 只装 filesystem 不装 tool-skill：注册表里有，模型看不到。
- 只装 tool-skill 不装 filesystem：只有运行时注册的 skill 能出现。

## 2. 来源与 rank（层内比较，数字小者赢）

| rank | 来源 | 路径 | 谁维护 |
| --- | --- | --- | --- |
| 100 | project-dsh | `<projectRoot>/.dsh/skills` | 仓库提交 |
| 200 | project-agents | `<projectRoot>/.agents/skills` | 仓库提交（跨工具约定） |
| 250 | runtime | `ctx.skills.register()` | 插件 |
| 300 | custom | `customSkillDirs`（可多个） | 组合 / preset 配置 |
| 400 | user-dsh | `~/.dsh/skills`（跳过 `.system`） | 你 |
| 500 | user-agents | `~/.agents/skills` | 你（跨工具约定） |
| 600 | bundled | `bundledSkillDir`，否则 `$DSH_BUNDLED_SKILL_DIR` | 部署 / 随包 |

`projectRoot` **不是工作区路径**：从会话 cwd 往上找第一个含 `.git` 的目录（worktree 的 `.git` 文件也算）；都没有就退回 cwd。所以工作区在 `packages/xxx` 时，项目根仍是仓库根。

合并规则：全局层 + 作用域链，**最近层直接赢**；同层内依次按 rank、提供方注册顺序、提供方本地顺序。

`$DSH_BUNDLED_SKILL_DIR` 只在 `includeDefaultRoots` 为真时读取；写了 `includeDefaultRoots: false` 就一并忽略（这也是隔离 provider 的常用组合）。

## 3. 扫描规则：只有一层

- 目录项 → 恰好 `<name>/SKILL.md`（文件名固定大写）。
- 平铺项 → 根下直接子文件里的任意 `*.md`，名字取 frontmatter 的 `name`。
- **不支持嵌套 `**/SKILL.md`**；要分类就多配几个根。
- 根目录被 watch：新增/改名/删除、改 frontmatter 会在下一个模型步骤生效；bundle 里的 `references/scripts/assets` 变化不触发。

## 4. 隔离写法（本机真实例子）

`dsh-archify-projects` 的两个 preset 用的是「隔离 provider」：

```yaml
- id: archify-skill
  name: '@deepseek-ai/dsh-skill-filesystem'
  config:
    providerName: archify-projects
    includeDefaultRoots: false          # 不扫项目/用户默认根
    bundledSkillDir: <pkg>/skills        # rank 600，只有这一个根
```

配合 `tool-skill` 就得到「这个 preset 只看得见 archify 一个 skill」。这正是给子代理换 `agentPreset` 时最彻底的隔离方式。

## 5. 限制手段强弱（针对「它能不能看到/加载某个 skill」）

| 手段 | 范围 | 挡目录 | 挡模型加载 | 挡 `/name` | 挡 bash 读文件 |
| --- | --- | --- | --- | --- | --- |
| `excludedSkills`（tool-skill 配置） | 整个工具实例 | ✅ | ✅ | ✅ | ❌ |
| 同名 runtime stub（`modelInvocable:false`） | 单个 agent scope | ✅ | ✅ | ❌（正文仍可用） | ❌ |
| 换 preset / 隔离 provider | 该 preset 的 agent | ✅（对磁盘来源） | ✅ | ✅ | ❌ |
| `disable-model-invocation: true`（frontmatter） | 该文件（全局） | ✅ | ✅ | ❌ | ❌ |
| 换 `cwd` | 单个 agent | 只影响项目根 | 同左 | 同左 | ❌ |

运行时注册的绕过条件：

- 磁盘层全部手段对它无效（不走文件系统）。
- 同名 stub 能否盖住它，看层：**跨层最近层赢**；**同层 rank 都是 250 → 先到先得**，后注册只打 `runtime skill "x" ignored because it is already registered`。
- 只有 `excludedSkills` 与「不给 tool-skill」能无条件压住它。

## 6. 目录 ≠ 安全边界

- 目录消息只含名字 + 描述（可截断，`catalogDescriptionMaxLength`）。
- 限制 `skill` 工具**不会**让目录消失：`dsh-tool-skill` 的已知行为是「限制 `skill` 工具或注册了自己的 `skill` 的作用域，仍会收到目录」。
- 想按会话遮，只有同名 shadow（`modelInvocable:false`）或 `excludedSkills`。
- 就算目录和工具都没了，**`bash` 仍能 `cat` 磁盘上的 `SKILL.md`**：沙箱的 `read-only` / `workspace-write` 限制的是写，不是读。要真挡，只能一起 restrict `fs`/`bash`，或者把技能改成不落盘的运行时注册，或者换 OS 用户/容器。

## 7. 本机实测（2026-12-21）

| 项 | 实测 |
| --- | --- |
| DSH 版本 | `0.3.0-rc.1` |
| preset | 7 个：`standard`、`chat`、`ptc`、`minimal`、`cordis`（随包 5 个）+ `archify-projects`、`archify-projects-ask`（插件带来） |
| 挂 skill 两件套的 preset | 只有 `standard`、`ptc`、`cordis`；**`chat` / `minimal` 没有**（连目录都不发） |
| 全局 filesystem 行 | web patch 把 base 的 `skill-filesystem`、`tool-skill` 禁用了，改由 preset 各挂 |
| `customSkillDirs`（standard/ptc/cordis） | `@deepseek-ai/dsh-agent-preset/skills` → `dsh-doc`、`dsh-upgrade-plugin` |
| `$DSH_BUNDLED_SKILL_DIR` | 未设（shell 与运行中的 dsh 进程都没有） |
| 用户根 | `~/.dsh/skills`（hv-analysis、imgurl、leader、modsearch、neat-freak、page-check、pipeline-*、project-owner、requirements-analysis）；`~/.agents/skills`（horon-memory、orca-cli、orchestration、reverse-engineer-anything） |
| 项目根 | `~/Projects/dsh-plugins/.dsh/skills`、`.agents/skills` 均不存在 |

## 8. 容易踩的坑

1. 限制 `skill` 工具后目录还在——模型看得到名字、点开报错。
2. `chat` / `minimal` 会话没有任何 skill（连目录都没有）。
3. `dsh-context-domains` 的 `managedPresets` 漏了 `chat`；治理门对「无 preset」（headless）一律不管。
4. `upstream-skills` 不是按名挑包：一个注册 = 一个仓库 + 一个固定 commit + 一个目录 + 一份 sha256，全有或全无；要按需就注册多个 set，或用 `skillsDir` 直接放文件。

## 9. 未验证

- `excludedSkills` 压住「插件运行时注册」的 skill 只按 README 语义与代码路径判断，没有真机跑一遍。
- 「限制 `skill` 工具后目录仍发」来自 `dsh-tool-skill` README 的已知行为，未在本机构造该组合实测。
- 「`bash` 能 `cat` 到 `SKILL.md`」基于沙箱只限制写的语义推导，未实际执行读取。
