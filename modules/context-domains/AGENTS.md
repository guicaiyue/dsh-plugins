# modules/context-domains —— 给接手这个模块的 agent

`context-domains` 模块（旧包 `packages/dsh-context-domains` 的宿主半边）。
先读 `../../AGENTS.md`、`../../modules/README.md`、`../../skills/harness/SKILL.md` 与本模块 `README.md`。

## 四条硬约束（从旧包 `AGENTS.md` 原样接手）

1. **改宿主代码（`src/host/**`）或 `module.json` → 必须重启 dsh。** 只改浏览器代码走客户端热更。
2. **模块负责环境调控和声明式 Preset 配置**：压缩阈值、用户 skill 目录搬运（关=搬到 disabled 目录、开=搬回）、
   插件启停（`pluginManager.setPluginEnabled`）、恢复历史预设级 skill 软隐藏、
   读取、复制历史技能名单及解除旧会话绑定（`sessionPresets`）。环境管理可创建 Web Profile 配置，
   跨 Profile 复制写入独立配置，启动在目标 Profile 完成。
   隐藏统一用 agent scope 同名 stub（`src/host/preset-hide.ts`）。工作区默认 Preset 存在 `state.json` 的
   `workspacePresets`，由 `workspace-presets.ts` 在首轮前用宿主 `agentPresets.select` 纠正空白会话（不拦截工具）。
   Preset 配置允许装配审核过的 DSH 原生
   能力、启动主会话、观察主会话与子会话，原地更新宿主稳定注册 `hc-<id>` ，每个 Preset 只管理当前配置。调用权和执行审批沿用 DSH 宿主。
   Preset 的 `limits` 只过滤发给模型的上下文（段落、运行时上下文、注入消息、MCP 说明），不拦截执行。
   **不要再引入工具拦截；也别把「域」换个名字加回来**（「领域」概念 v0.5 已整体移除）。
3. **样式走设计系统**：页面根加 `.dsh-ds`；页面块（`SkillsPage` / `SkillPresetManagerPage` /
   `EnvironmentInventory` / `ProfileManagement` / `agents/` / `skills-sections` / `skills-controls`）的按钮、输入、下拉、开关、勾选、卡片、徽标、
   提示条、空态、骨架一律用 `@dsh-harness/ui-react` 根入口组件，**不要再手写 `.ds-*` 控件皮肤**；
   颜色只引角色变量（`--bg/--text/--accent/--danger/--warn/--border/…`），**不再引 `--dsw-alias-*`**，
   禁止硬编码颜色；尺寸用 `--fs-*` / `--r-*` / `--sp-*` / `--ctl-*`；`src/client/styles.ts` 只留布局与业务类
   （`.cdx-*`，末段不得是 `.ds-*`）。
   **入口级常驻贡献**（`install.ts` / `SkillDock.tsx` / `LegacySkillBinding.tsx` /
   `kit/SkillReaderModal.tsx` 及它们用到的 `kit/focus.ts`）受冻结的
   `packages/dsh-harness/test/entry.test.mjs` 限制，不能 import `@dsh-harness/ui-react`，保持原生元素 +
   `.ds-*` kit 类；这些文件的 `no-custom-component` 由阶段 5 的入口豁免
   （`tools/design/lib/entry-contributions.mjs`）覆盖。改样式跑 `pnpm lint:design`。
4. **降级必须说出来**：skill 服务不可见、目录没读完、项目级被隐藏，都要在 `/catalog` 或页面上如实显示。

## 边界

- 只许依赖 `type:shared`（`@dsh-harness/kernel` 等）；**不许** import 旧插件包（`packages/dsh-*`）、
  别的模块或应用。模块之间也不许互相 import。
- 装配不写代码：宿主行只登记在 `module.json`，由 `tools/harness-manifest/generate.mjs` 写进
  `packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`。
  **不要手改那三份产物**；改完清单跑 `pnpm -s nx run dsh-harness:manifest:write`。
- 宿主入口可重入：初始化放在 `apply` 里、副作用包在 `ctx.effect`（压缩预算的 `setInterval`
  也返回 disposer 挂到 effect 上），模块顶层只放常量。
- 单文件 ≤ 400 行；按职责拆（见 `README.md` 的表）。
- worktree 独立开发容器桥接（`src/host/worktree-dev/bridge.ts`）：只在宿主（非容器，无 `/.dockerenv`）启用，所有 docker 操作走 detached 子进程调 `worktree-dev/container-manager.mjs`，监听器内不抛错、副作用全包 `ctx.effect`；目录仍在磁盘时绝不 `down` 删除容器。`systemPrompt.context` 只注入状态、端口与 `pnpm worktree:dev open` 指引，不注入登录链接。验证用 `open --check` 或 `openWorktreeBrowser()`，不要刷共享 3080。可用 `DSH_WORKTREE_DEV_ENABLED=0` 或行配置 `worktreeDev.enabled=false` 关闭。

## 冻结面（改这些就是改对外契约）

| 标识 | 值 | 在哪 |
| --- | --- | --- |
| 行 id | `harness-context` | `module.json` `hostRows[].id`（用户按它单行开关） |
| 行名 | `dsh-harness/context` | `module.json` `hostRows[].subpath`（`package.json` exports `./context`） |
| 路由前缀 | `/context-domains/api` | `src/host/http/*.ts`（contract-guard `route.context-domains.prefix`） |
| 鉴权级别 | `required`（整棵子树在 DSH 认证栅栏里，没有匿名端点） | 路由注册处 `auth: 'required'` |
| 数据目录 | `$DSH_HOME/context-domains/` | `src/host/paths.ts`（contract-guard `data.context-domains.dir`） |
| 状态文件 | `$DSH_HOME/context-domains/state.json`（v8 文档，含 `workspacePresets`；旧 `domains` / `sessions` 读取时丢弃） | `src/host/paths.ts` + `src/host/store.ts` |
| disabled 目录 | `$DSH_HOME/context-domains/disabled/<root>/<name>/`（`root` = `dsh` \| `agents`） | `src/host/skills.ts` |
| 用户 skill 根 | `$DSH_HOME/skills`（dsh）、`~/.agents/skills`（agents） | `src/host/skills.ts` |
| 页面 key | `context-domains`、`context-domains-presets`、`context-domains-agents`、`session-observe` | `module.json` `pages[].key` |
| Preset 配置 | `/context-domains/api/agents`、`$DSH_HOME/context-domains/agents.json`、`agent_config` | `src/host/http/agents.ts`、`src/host/paths.ts`、`src/host/agents/tool.ts` |
| 工作区默认 Preset 与 Preset 注册 ID | `workspacePresets`（state.json）、`GET /agents/workspaces`、`POST /agents/workspace-preset`；稳定注册 `hc-<id>`，旧数据兼容 `hc-<id>-v<版本>` | `src/host/agents/workspace-presets.ts`、`src/host/agents/targets.ts`、`src/host/store.ts`、`src/host/http/agents.ts` |
| 浏览器存储键、locale 命名空间与 key | 见 `src/client/**` 与 `locale/*.json`（CT2 从旧包搬入，不改；旧包已删） | `src/client/**`（CT2） |

`tools/contract-guard/identifiers.json` 里 context-domains 的条目：搬文件后 `source.file:line`
会变，**由主会话改标识清单**（写进 `docs/plan/worklog/ct1/BLOCKED.md`），这里不自己改。

## 数据兼容

- `state.json` 换新代码后要能原样读：v1 的 `domains`/`sessions` 丢弃、`compaction` 保留；
  共用 DSH 主目录的 Profile 写入时须持锁重读。v3–v6 的 `disabledSkills` / `disabledPlugins` / `hiddenPresetSkills` / `skillPresets`
  （`hidden` 读作 `keep`）/ `sessionPresets` 全部识别；v8 的 `workspacePresets` 读入保留（旧文档没有该字段时补空对象）；高于 v8 的文档只读不写。
- 磁盘上 disabled 目录里有、state 里没记的 skill 列成 orphan（`disabledSkills`）。
- 写盘走 kernel 的原子写（0600、临时文件 + rename、不留残留）。

## 测试

```bash
pnpm -s nx run mod-context-domains:verify            # 类型检查 + 本模块测试（不起 DSH）
pnpm -s nx run mod-context-domains:test              # 只跑测试
pnpm -s nx run dsh-harness:build                     # 清单 check → tsdown → 产物检查
pnpm -s nx run mod-context-domains:lint:design       # 浏览器代码设计门禁（CT2 起才有内容）
```

- 测试不启动 DSH、不连网络、不读写真实 `~/.dsh`（用 `os.tmpdir()` 下的临时 `DSH_HOME`）。
- 测试覆盖的是冻结面（路由/鉴权/响应形状/错误码、落盘文件与格式、级别判定、软隐藏、
  压缩预算），断言强度只升不放宽。
