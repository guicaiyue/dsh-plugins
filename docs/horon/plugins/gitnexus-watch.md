---
paths:
  - modules/shell/src/host/gitnexus.ts
  - modules/shell/src/host/gitnexus-mcp.ts
  - modules/shell/src/host/gitnexus-skills.ts
  - modules/shell/src/host/gitnexus-watch
  - modules/shell/src/client/gitnexus-watch
  - modules/shell/test/gitnexus-home.test.mjs
  - modules/shell/test/gitnexus-watch.test.mjs
  - modules/shell/test/gitnexus-mcp.test.mjs
  - modules/shell/test/gitnexus-skills.test.mjs
---

# 驾驶舱 GitNexus 环境与文件变更索引

## 概要
- 驾驶舱「GitNexus 索引」保留顶层 `gitnexus-watch`，默认「首页」，另有「文件变更监听」。`GET /api/harness/gitnexus-watch/environment` 在运行 DSH 的宿主或容器探测私有 CLI 和 PATH；只有 owner 发 `POST`（JSON 空对象）才请求安装。`environment.ts` 固定 npm 包版本、隔离安装目录，复验通过后启用 `$DSH_HOME/gitnexus-cli/current`，不修改仓库依赖或系统 PATH。
- `gitnexus.ts` 连接技能、环境路由与 MCP。`gitnexus-mcp.ts` 通过可选 `mcpManager` 注册官方 stdio，保留管理器和独立客户端的既有同名配置。`gitnexus-skills.ts` 从 CLI 安装包读扁平和目录式技能，保留资源目录；首页统计的是宿主可见的工具和包内发现的技能，不承诺每个会话都有权限。
- `GET/PUT /api/harness/gitnexus-watch` 只允许宿主所有者读取和切换。默认全关，设置保存在 `$DSH_HOME/gitnexus-watch.json`；宿主启动时只恢复用户开启的项。关闭开关或宿主行会停止本行管理的监听，不会删除 GitNexus 索引。
- 开关运行 `gitnexus analyze <仓库> --watch`，不变更 GitNexus 版本、MCP 配置或外部巡检。页面状态表示本行托管的监听进程是否就绪，不代表任意 MCP 查询已读到最新图。

## 用户路径与验收
- 宿主所有者进入「GitNexus 索引」→ 默认首页只检测。已有 CLI 显示版本、路径和来源；缺少 CLI 且 npm 可用时点「一键安装 GitNexus」→ 弹出进度弹窗，按宿主 `phase` 展示「准备安装环境 → 下载并安装 GitNexus → 校验并接入」与已用时（安装中不可关闭，重进页面自动重新打开）；安装前宿主并发测速 `registry.npmmirror.com` 与 `registry.npmjs.org`，选更快的 npm 源（`GITNEXUS_NPM_REGISTRY` / 宿主 `npm_config_registry` 可覆盖），弹窗显示实际下载源；复验成功弹窗显示版本、MCP 工具与技能数量，点「完成」关闭并显示私有安装、隐藏安装按钮。缺 npm 显示原因；失败在弹窗显示原因并可重试。
- 已安装且宿主启用 MCP 和技能服务 → 等连接完成后重新检测 → 工具可见 `list_repos`、`query`、`context`、`impact` 等，技能包括 `gitnexus-guide`；新会话按权限调用 `mcp__gitnexus__list_repos` 和读取技能正文。独立配置已禁用时不抢占。
- 首次使用 → 在同环境 Git 仓库根目录执行首页给出的绝对路径命令 `analyze . --index-only` → 切到「文件变更监听」查看并开关已注册仓库，保存失败保持旧值，关闭不删索引。`modules/shell/test/gitnexus-*.test.mjs` 覆盖隔离安装、鉴权、注册及监听。整包浏览器入口见 `packages/dsh-harness/tests/pages/README.md`，筛选 `--grep GitNexus`；检测走真实宿主，监听写入用替身。
