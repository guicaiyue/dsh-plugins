---
paths:
  - modules/context-domains/src/host/worktree-dev
  - modules/context-domains/worktree-dev
  - tools/harness-manifest/assets.mjs
---

# worktree 独立开发容器

## 概要（2027-01 确认）
- 3080 只作 main 统一联调（`pnpm dev:3080`）；每个 worktree 配独立 `dsh-dev` 容器，互不干扰、不用先合 main。
- 自动桥接在 `harness-context` 行（`src/host/worktree-dev/bridge.ts`）：
  - `session/event` 里 `plugin:worktree/created` / `entered` → 后台 `up`（同路径 60s 去重）；
  - `worktree/cleanup` 仅 `cleanup.status === 'removed'` → 后台 `down`（`exit_worktree` 与 `retained` 不删）；
  - 每 5 分钟 `reconcile`：闲置 60 分钟 `docker stop`（保留数据），worktree 不在磁盘则 `docker rm -f` 并清状态目录。
- 只处理本仓链接 worktree：含 `packages/dsh-harness/package.json` 且 `.git` 是文件（排除主检出）。
- **上下文注入（0.1.8 起）**：bridge 用 `systemPrompt.context`（名 `worktree-dev:container`，排在 WORKING_DIRECTORY 后）在会话 cwd 属于某链接 worktree 时自动注入容器状态/URL/`loginUrl` 与验证指引（明确「在此容器验证，不要刷共享 3080；`pnpm dev:3080` 只在合并 main 后用」）。状态取自管理器写的 `<stateDir>/status.json`（`starting`/`running`/`stopped`/`error`+error 原因），每次组装实时读几 KB 小文件。
- 手动命令 `pnpm worktree:dev`（`modules/context-domains/worktree-dev/` 下拆成 `container-manager.mjs`（CLI switch 分发与 help）+ `ops.mjs`（docker 操作）+ `container-lib.mjs`（纯函数），单文件均 ≤400 行）：
  - `create <branch> [--path <dir>]`（git worktree add + up）；`remove <path>`（remove --force + down --force）；
  - `up`（幂等，改完代码再跑即重建重启容器）及 `up --no-restart`（已 link 且运行中时只构建不重启，实测容器 `StartedAt` 不变）/ `down` / `stop` / `list` / `reconcile`。

## 实现要点与踩坑
- **容器内不启用**：检测 `/.dockerenv` 直接跳过，防止 worktree 容器里的 harness 再拉兄弟容器。关闭：`DSH_WORKTREE_DEV_ENABLED=0` 或 `harness-context` 行配置 `worktreeDev.enabled: false`。
- **镜像与端口**：复用 `dsh-dev:0.4.0-rc.2` 镜像 `docker run`（不重新 build）。容器内端口=宿主随机端口（`DSH_PORT=<port>` + `-p 127.0.0.1:<port>:<port>`），entrypoint 默认 URL/trusted-host 自动对齐。容器名 `dsh-wt-<hash12>`，label `dsh.worktree=1`、`dsh.worktree.path`、`dsh.worktree.port`、`dsh.worktree.state-dir`。
- **容器内装依赖与构建**：镜像内 pnpm 10 与宿主 pnpm 12 store 不同代；容器默认 npmjs 慢，run 时传 `npm_config_registry=https://registry.npmmirror.com`（`@ast-grep` scope 由仓库 `.npmrc` 覆盖）。共享 store 在 `~/.cache/dsh-worktree-dev/pnpm-store`。
- **key 与隔离**：读 `~/Projects/dsh-docker/.env` 的 `SELF_API_KEY`/`ZIFEI_API_KEY` 进容器 env；每容器独立 `DSH_HOME` 在 `$DSH_HOME/context-domains/worktree-dev/<key>/dsh-home`，Horon 在容器内隔离。就绪后带 token 的 `loginUrl` 写 `<stateDir>/info.json`。
- **跨容器软链坑**：容器内 `link:` 在 profile `node_modules` 里指向 `/workspace/dsh-plugins/...`，宿主上 `fs.existsSync` 读该软链为断链 false；判断已 link 应读 `<dshHome>/profiles/web/package.json` 的 `dependencies['dsh-harness']` 是否 `link:` 开头。
- **安全阀**：锁在 `<stateRoot>/locks/<key>.lock`；`down` 在目录还在时退出码 2 拒删；`remove` 无 `--force` 且 `blockingDirtyPaths` 检出未提交源码/未跟踪源码时退出码 2 拒删（忽略 node_modules/lib/dist 构建产物）；删目录前 `isSafeStateDir` 校验。bridge 全走 detached 子进程（`on('error')` 捕获）、副作用包 `ctx.effect`，监听器不抛错。
- **接口清单**：新增 `session/event`、`worktree/cleanup` 事件依赖，需 `node libs/dsh-api/scripts/inventory.mjs --write` 重录。

## 实测（2027-01-01）
- 真实 worktree e2e：首次 `create` 30.3s 就绪；目录在时 `down` 退出 2 拒删；闲置超阈值 `reconcile` 停容器后 `up` 8.3s 唤醒；外部删 worktree 后 `reconcile` 清孤儿容器与状态目录（3080 不动）；热身后 `create` 22s、`remove` 0.8s。
