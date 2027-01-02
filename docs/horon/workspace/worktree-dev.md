---
paths:
  - modules/context-domains/src/host/worktree-dev
  - modules/context-domains/worktree-dev
  - tools/harness-manifest/assets.mjs
---

# worktree 独立开发容器

## 概要
- 仅本仓链接工作树（`.git` 是文件且有装配包），容器内 `/.dockerenv` 禁用桥接。`DSH_WORKTREE_DEV_ENABLED=0` 或 `worktreeDev.enabled=false` 关闭。3080 只作 main 联调。
- `harness-context` 的 `src/host/worktree-dev/bridge.ts` 监听 `session/event`：创建/进入后台 `up`（同路径 60s 去重）；`worktree/cleanup` 仅 `removed` 才 `down`。每 5 分钟 `reconcile`，闲置 60 分钟停止保留数据，目录消失清孤儿。全部 detached、effect 托管。
- 容器 `dsh-wt-<路径哈希12位>` 只映射回环端口，独立数据在 `$DSH_HOME/context-domains/worktree-dev/<key>/dsh-home`；上下文 `worktree-dev:container` 动态读取 `status.json`，只注入状态、端口和命令。旧 `running` 不代表认证成功。

## 用户路径与验收
- `pnpm worktree:dev create <分支>` 或 DSH 创建 → 后台装配。改代码后 `pnpm worktree:dev up .`，纯前端可加 `--no-restart`。`ops.mjs` 先查匿名注册表，再由 `auth.mjs` 仅用该容器当前启动的本地官方入口，curl 内存登录并查 `/context-domains/api/health`。必须 303 后拿到 200 和正确业务 JSON 才 `ready`。无入口不降级，`auth-error` 区分 401、403；CLI、状态文件和提示词不输出凭据。
- `pnpm worktree:dev open [目录]` 自动唤醒、复用已装配实例，用独立 Playwright 窗口登录；`--check` 无头验证并退出。`browser.mjs` 的 `openWorktreeBrowser()` 返回 `page`、`context`、`ensureAuthenticated()`、`close()`。同源页面验证，失效后可重新登录，不重放业务操作，403 不重试。例见模块 README。验收 `node --test modules/context-domains/test/worktree-dev-*.test.mjs`。
- `list` 显示打开命令；`stop` 保留数据，`down` 默认拒绝删除目录尚在的容器，`remove` 默认拒绝未提交源码。锁在 `locks/<key>.lock`，删除前核对目录和容器归属。

## 踩坑
- 宿主无法跟随容器内 `link:` 软链，检查 web profile 的依赖声明。容器构建独立使用共享 pnpm store；脚本由 `tools/harness-manifest/assets.mjs` 随包分发，新文件须更新资产断言与缓存输入。
