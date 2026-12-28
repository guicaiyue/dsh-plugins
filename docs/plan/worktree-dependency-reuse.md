# dsh-plugins worktree 依赖复用与维护方案

> 状态：方案，未实施 · 2026-12-28
> 范围：`/home/xirizhi/Projects/dsh-plugins`
> 约束：不依赖 Orca，只用 git worktree + 本仓库已有 pnpm/Nx 工具链

## 1. 结论

**不采用「共享或软链 `node_modules`」的方案，继续使用「每个 worktree 独立 `pnpm install` + pnpm 全局 store 硬链接去重」。**

原因：本仓库是 `nodeLinker: hoisted` 的 pnpm workspace，根 `node_modules` 里既有扁平的外部依赖，也有工作区包的相对软链：

```text
node_modules/@dsh-harness/ui -> ../../libs/ui
node_modules/@dsh-harness/kernel -> ../../libs/kernel
```

如果把 worktree 的根 `node_modules` 软链到主检出，`@dsh-harness/*` 会解析到主检出的 `libs/*` / `modules/*`，worktree 里的代码实际引用主检出代码；往 `node_modules` 写入也会写回主检出。因此这条路不成立。

现在缺的不是依赖复用机制，而是**把已有做法固化成统一入口、验收和巡检**。

## 2. 背景与约束

- 仓库：[`/home/xirizhi/Projects/dsh-plugins`](/home/xirizhi/Projects/dsh-plugins)
- 包管理器：`pnpm@12.16.1`（根 [`package.json`](../../package.json) 的 `packageManager`）
- Node：`26.15.1`（[`.nvmrc`](../../.nvmrc)）
- Workspace 布局：[`pnpm-workspace.yaml`](../../pnpm-workspace.yaml)
  - `packages/*`、`modules/*`、`libs/*`、`tools/generators`
  - `nodeLinker: hoisted`
  - `autoInstallPeers: false`
  - `allowBuilds` 里包含 `@ast-grep/cli`、`nx`
- 依赖安装方式（[`AGENTS.md`](../../AGENTS.md)）：根目录 `pnpm install`，工作区一份 `pnpm-lock.yaml`。
- 验证与缓存：Nx（[`nx.json`](../../nx.json)），常用 `pnpm run verify`、`pnpm run verify:affected`、`pnpm nx run <项目>:verify`。
- 现有 worktree 约定：
  - 路径：`~/work/worktrees/dsh-plugins/<name>`
  - 分支：`wp/<name>`（如 `wp/f0`、`wp/k6`）
  - 任务说明：`docs/plan/briefs/<NAME>.md`（现有 brief 会写基线、分支、端口、隔离目录）

## 3. 现状实测

### 3.1 依赖布局

- 主检出 `node_modules` 约 **1.2 GB**（`du -sh --apparent-size` 约 954 MB）。
- pnpm store：`/home/xirizhi/.local/share/pnpm/store/v11`，与 worktree 同在 `/home` 文件系统。
- 主检出和 `f0` worktree 的 `node_modules/acorn/package.json` **inode 相同**，说明 pnpm 已通过硬链接复用 store 内容。

### 3.2 现有 worktree

当前共有 11 个 worktree，均在 `~/work/worktrees/dsh-plugins/` 下：

| worktree | `node_modules` 状态 |
|---|---|
| `f0` | 真实目录 |
| `k6` | 真实目录 |
| `lead` | 真实目录 |
| `m4-integration` | 真实目录 |
| `v1`～`v6` | 无 `node_modules` |

把主检出和四个有依赖的 worktree 放在一次 `du` 中统计（硬链接只算一次）：

| 目录 | `node_modules` 增量 |
|---|---:|
| 主检出 | 1.2 GB |
| `f0` | 344 MB |
| `k6` | 4.0 MB |
| `lead` | 3.4 MB |
| `m4-integration` | 2.5 MB |

锁文件一致的 worktree 实际只多占几 MB；`f0` 增量较大，是因为依赖版本有差异。

### 3.3 Nx 缓存

- 主检出 `.nx/cache` 约 2.6 GB。
- 各 worktree 自己的 `.nx` 约 4～20 MB。
- 目前没有跨 worktree 复用 Nx 缓存；这属于后续可选优化，不是当前主要矛盾。

### 3.4 现有约定缺口

- 创建 worktree 仍是手敲 `git worktree add`，没有统一脚本。
- 没有「禁止软链 `node_modules`」的显式规则和巡检。
- 旧 worktree（尤其无 `node_modules` 的 `v1`～`v6`）是否还在用没有集中视图。
- worktree 创建后的 `pnpm install`、验收、清理没有固定流程。

## 4. 方案总览

在仓库内增加一个小型 `worktree` 工具，不引入新依赖、不依赖 Orca：

```text
tools/worktree/
  cli.mjs       # 子命令入口
  README.md     # 用法、验收、维护说明
```

根 [`package.json`](../../package.json) 增加脚本：

```json
"worktree": "node tools/worktree/cli.mjs"
```

整体分为四层：

1. **创建入口**：`pnpm worktree new <name>`
2. **状态视图**：`pnpm worktree list`
3. **安全清理**：`pnpm worktree remove <name>`
4. **巡检**：`pnpm worktree doctor`

## 5. 工具设计

### 5.1 子命令

| 命令 | 作用 |
|---|---|
| `pnpm worktree new <name> [--base <ref>] [--branch <branch>] [--no-install]` | 创建 worktree，默认路径 `~/work/worktrees/dsh-plugins/<name>`，默认分支 `wp/<name>`，然后安装依赖 |
| `pnpm worktree list` | 列出 worktree 的路径、分支、基线、`node_modules` 状态、`.nx` 大小、是否脏、最近提交 |
| `pnpm worktree remove <name> [--force]` | 默认拒绝有未提交改动的 worktree；确认后 `git worktree remove` + `git worktree prune`，分支删除单独确认 |
| `pnpm worktree doctor` | 只读巡检，检查不变量；有违规退出非 0 |
| `pnpm worktree path <name>` | 输出 worktree 路径，方便脚本 `cd` |

### 5.2 `new` 的行为

1. 检查 `<name>` 路径不存在、分支未被其他 worktree 占用；
2. 执行：

   ```bash
   git worktree add ~/work/worktrees/dsh-plugins/<name> -b wp/<name> <base>
   ```

3. 在 worktree 根目录执行：

   ```bash
   pnpm install --frozen-lockfile --prefer-offline
   ```

4. 校验 `node_modules` 是**真实目录**，不是软链；
5. 打印 worktree 路径和下一步命令（如 `cd ... && pnpm run verify:affected`）。

不使用 `--ignore-scripts`：本仓库的 `allowBuilds` 包含 `@ast-grep/cli`、`nx`，跳过安装脚本可能破坏构建。

### 5.3 `list` 的字段

- worktree 路径与名称
- 当前分支
- 基线 / 最近提交
- `node_modules`：真实目录 / 软链（含目标）/ 缺失
- `.nx` 大小
- 是否有未提交改动
- 对应 `docs/plan/briefs/<NAME>.md` 是否存在（只读提示）

### 5.4 `remove` 的安全规则

- 默认检查 `git status --porcelain`，有未提交改动拒绝删除；
- `--force` 才允许丢弃未提交内容；
- 删除后执行 `git worktree prune`；
- 分支默认保留；删除分支需要单独确认或显式参数；
- 不自动删除未合并分支。

### 5.5 `doctor` 检查的不变量

**必须通过（FAIL）：**

- 所有 worktree 的 `node_modules` 都不是指向主检出的软链；
- worktree 内 `node_modules/@dsh-harness/*` 的相对软链解析后仍落在**该 worktree** 内；
- 存在 `node_modules` 的 worktree，其 `node_modules/.modules.yaml` 存在；
- worktree 根目录在 `~/work/worktrees/dsh-plugins/` 下；
- 分支名与目录名符合 `wp/<name>`（或显式白名单）；
- pnpm store 与 worktree 根位于同一文件系统（否则硬链接会退化为复制）；
- Node 版本符合 `.nvmrc`，pnpm 版本符合 `packageManager`。

**只报告（WARN）：**

- 缺少 `node_modules` 的 worktree；
- 分支已合并、目录不存在或长期未使用的过期 worktree 候选；
- 每个 worktree 的 `.nx` 大小、主检出 `.nx` 大小；
- 磁盘占用。

**不要**把 `doctor` 接进 CI 或 `pnpm verify`：它检查的是本机 worktree 状态，CI 上不应因为机器目录失败。

## 6. 复现 / 验收 SOP

1. 在主检出 `pnpm install` 一次，确保 pnpm store 已热；
2. 建一个 smoke worktree：

   ```bash
   pnpm worktree new smoke --base origin/main
   ```

3. 验收：

   ```bash
   cd ~/work/worktrees/dsh-plugins/smoke

   # node_modules 必须是真实目录
   ls -ld node_modules

   # 工作区包应指向本 worktree 内的 libs
   readlink node_modules/@dsh-harness/ui

   # 工作区干净
   git status --porcelain

   # 跑受影响验证
   pnpm run verify:affected
   ```

   期望：`node_modules` 是真实目录；`@dsh-harness/ui` 指向 `../../libs/ui`；`git status` 干净；`verify:affected` 通过。

4. 记录一次基线：首次 `pnpm install` 耗时、worktree 增量磁盘、`.nx` 大小；
5. 删除 smoke worktree：

   ```bash
   pnpm worktree remove smoke
   ```

6. 把基线和规则写进 [`AGENTS.md`](../../AGENTS.md) 或 [`README.md`](../../README.md) 的 worktree 小节。

## 7. 维护机制

### 7.1 定期

- 每次大合并/发版后跑 `pnpm worktree doctor`；
- 每周或每月看一次 `pnpm worktree list`，清理不再使用的 worktree；
- 主检出 `.nx` 过大时执行 `pnpm nx reset`（[`README.md`](../../README.md) 已有命令）；
- 偶尔执行 `pnpm store prune` 清理 store 中无引用的包。

### 7.2 变更触发

- **改 lockfile 的 worktree**：在自己的 worktree 里照常 `pnpm install`；不同版本会占额外磁盘，这是预期，不要用共享软链规避；
- **pnpm / Node / Nx 升级**：升级后重跑一次 `pnpm worktree new smoke` 验收；
- **新 worktree**：统一走 `pnpm worktree new`，不再手敲 `git worktree add`；
- **worktree 合并后**：主检出 fast-forward 或 pull，保持 `main` 与 `origin/main` 同步，避免下一个 worktree 从旧基线开始；
- **发现 `node_modules` 是软链**：按事故处理，检查是否有人绕过脚本手工创建。

### 7.3 写进仓库规则

在 [`AGENTS.md`](../../AGENTS.md) 增加三条：

1. 依赖安装一律在 worktree 根执行 `pnpm install --frozen-lockfile --prefer-offline`；
2. 禁止把 `node_modules` 做成指向主检出的软链（`nodeLinker: hoisted` + 工作区相对软链会让它解析到主检出）；
3. worktree 统一放在 `~/work/worktrees/dsh-plugins/<name>`，分支 `wp/<name>`，用完执行 `pnpm worktree remove`。

## 8. 可选优化与不做的理由

### 可选（Phase 2 再评估）

- **Nx 缓存跨 worktree 复用**：目前每棵 worktree 的 `.nx` 只有 4～20 MB，不是主要矛盾。以后若重复构建耗时明显，再评估 `NX_CACHE_DIRECTORY` 共享目录或 Nx 远程缓存；**不要直接软链 `.nx`**，先验证并发写入和缓存恢复正确性。
- **手工/CI 临时 worktree**：可以复用 `tools/worktree` 的同一套逻辑，但不要求 CI 使用。

### 明确不做

| 做法 | 不做的理由 |
|---|---|
| 软链根 `node_modules` 到主检出 | 工作区相对软链会把 `@dsh-harness/*` 解析到主检出；写入也会污染主检出 |
| 复制 `node_modules` | 慢且占磁盘；pnpm store + 硬链接已经去重 |
| CoW 复制 `node_modules` | 同上，额外引入文件系统依赖 |
| 软链 `.nx` | 并发写入与缓存恢复风险，当前收益不大 |

## 9. 落地顺序（拍板后实施）

- **P0**：增加 `tools/worktree/cli.mjs` + `package.json` 的 `worktree` 脚本 + `tools/worktree/README.md`；
- **P1**：在 `dsh-plugins` 跑一次 smoke 验收，记录基线；确认 `v1`～`v6` 是否还在用；
- **P2**：把 worktree 规则补进 `AGENTS.md` / `README.md`；
- **P3**：视需要做 Nx 缓存复用实验。

## 10. 待拍板

1. `pnpm worktree new` 的默认基线用 `origin/main` 还是当前 `main`；
2. 命令名用 `pnpm worktree` 还是更短的 `pnpm wt`；
3. `new` 是否顺便按 `docs/plan/briefs/<NAME>.md` 的现有约定生成 brief 模板；
4. `doctor` 只报告，还是允许 `--fix` 自动清理明显过期项（建议先只报告）。

## 11. 参考

- [`pnpm-workspace.yaml`](../../pnpm-workspace.yaml)
- [`package.json`](../../package.json)
- [`nx.json`](../../nx.json)
- [`AGENTS.md`](../../AGENTS.md)
- [`README.md`](../../README.md)
- [`.npmrc`](../../.npmrc)
- [`.nvmrc`](../../.nvmrc)
- [`.gitignore`](../../.gitignore)
