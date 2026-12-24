---
paths:
  - modules/memory
---

# Horon（模块 `memory`）

## 概要
- `modules/memory`（`mod-memory`，宿主行 `harness-memory`）：本地无服务运行时（内置 Horon 源码 + uv 管理的 Python 3.12）、`horon` 工具、生命周期钩子、两个 skill、六页与控制台；数据目录 `~/.horon/`（`src/host/paths.ts:50`）。
- 路由：前缀 `/dsh-horon`（`src/host/console.ts:15`，契约守卫冻结）、接口 `/dsh-horon/_dsh/*`（`src/host/api.ts:18`）、匿名路由 `/api/harness/memory/info`（`src/host/index.ts:34`）。无常驻 HTTP 服务：spawn `frontend/cli.py` / `run_gateway.py` 数组参数。
- 控制台 `web/`（无构建源码）由 `console.ts` 提供（`console.ts:10,148`）；`api/*` 由 `console_api.py` spawn 上游 `backend/web_api.py`。
- 模型侧：`horon` 工具（`src/host/tool.ts:73`，白名单 + `project` 子命令）、skill `horon-cli` / `horon-project`（`src/host/skills.ts:238,252`，provider `harness-memory`，rank 600）；不注册 `horon-circuit` / `horon-plugin`。
- 项目知识库就是本目录：`projectDir` 默认 `docs/horon`（`src/host/project.ts:11`，契约守卫冻结），子命令 `root` / `open` / `read`（含 `--path`）/ `miss` / `check`（`src/host/project-run.ts:51`）。写法与归属判定见 `modules/memory/horon-project/SKILL.md`。
- 六页（`module.json`）：Horon 记忆 20、Horon 图谱 22、Horon 配置 25、Horon 维护 30、审核 31、解剖 32。维护接口有命令/参数白名单、写操作需二次确认；配置页只显示 `HORON_*` 非密钥变量。
- `horon.lock.json` 只锁上游 commit；`tag_plugins/` 是内置 tag 插件。

## 踩坑
- `horon-project/SKILL.md` 的 `{{HORON_INDEX}}` / `{{HORON_PROJECT_DIR}}` 占位符由 `skills.ts:227-232` 渲染，改模板别删。
- 项目知识库只写本仓库可核实的事实；上游机制（DSH / Cosyee）进 Horon 记忆。

## 关键变更
- 只保留 local 模式：去掉 Docker / 远端 / 预构建运行时，由锁定的上游 commit 在本地组装。
- 旧包 `dsh-horon` 的宿主与页面搬进本模块（ME4 删旧包）；`/dsh-horon/` 控制台与 `api/*` 仍由 `console.ts` 提供。
