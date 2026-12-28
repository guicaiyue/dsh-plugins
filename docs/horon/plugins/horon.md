---
paths:
  - modules/memory
---

# Horon 图谱与运行时

## 概要
宿主行 `harness-memory` 在 `modules/memory/module.json` 登记六页。以下源码相对 `modules/memory/src/host/`。
- `tool.ts:98-142` 将 `project` 分派给[项目知识库](../workspace/project-memory.md)。普通图谱命令通过白名单后运行 `frontend/cli.py`。默认数据目录 `~/.horon` 可由 `dataDir` 覆盖（`paths.ts:49-60`）。发布资产与首次准备见 `modules/memory/README.md`。
- `hooks.ts:22-23,190-198` 在会话开始或压缩后提示按需调用 `login`。`policy.ts` 指导用 `search_keyword` 查确切词，`search_semantic` 查阅读场景，再 `read_concept` 取正文。`horon-cli` 手册由 `skills.ts` 按工具实际权限裁剪。
- 查状态用 `GET /dsh-horon/_dsh/status`，准备运行时用 `POST /dsh-horon/_dsh/prepare`（`api.ts:33-63`）。审核和解剖走 `/dsh-horon/api/*`。旧静态页 `/dsh-horon/` 返回 404（`console.ts:89-98`）。

## 踩坑
- `/api/harness/memory/info` 仅在缺少 `ctx.inject` 的测试分支注册。实际宿主用 `/dsh-horon` 前缀路由（`index.ts:89-129`）。
- `outbound.ts` 分别控制 embedding、namer 和 jev，默认均 off。看状态的 `outbound` 区分主动关闭与远端失败。节点写成功也可能提示向量未写入（`tool.ts:132-142`）。维护页 `suggest_name` 依赖 namer，`audit --concept` 还需要 jev，关闭时返回 `skipped`（`maintenance.ts:101-102,394`）。

## 关键变更
`2f65c7d` 让钩子经 `modules/memory/dsh_gateway.py` 调用网关。Jev 关闭时跳过带 Jev 题的传感器，纯正则仍可触发。显式开启后调用失败另记降级（`modules/memory/test/gateway.test.mjs:447-575`）。
