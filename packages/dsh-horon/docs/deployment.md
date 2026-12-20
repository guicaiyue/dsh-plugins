# 发布与运行时

dsh-horon 只提供**无服务本地运行时**。发布包不包含服务镜像、预构建产物、FastAPI 桥或模型路由补丁。

## 包内输入

- `horon-src/`：从 `horon.lock.json` 锁定的 Horon commit 复制的运行时源码（`frontend/`、`backend/`、`run_gateway.py`、`requirements.lock.txt`、`.agents/skills/`）。
- `skills/`：三份 Horon 说明书，由 `scripts/assemble.mjs --skills` 从同一 commit 复制。
- `requirements.lock.txt`：本地 venv 的依赖锁；`env.example` 是 `.env` 示例。

## 发布流程

`.github/workflows/release.yml` 在打 `dsh-horon-v<version>` 标签时：

1. 按 `horon.lock.json` 的 `horon.repo` / `horon.commit` checkout 上游 Horon 到 `.horon-src`。
2. `node scripts/assemble.mjs --repo .horon-src --out .build/ctx --skills --source` 生成 `skills/` 与 `horon-src/`。
3. 跑 `verify` / `pack-check`，确认包内有 `horon-src/frontend/cli.py` 与三份 skill 手册。
4. `npm publish`（带 provenance）。

`horon.lock.json` 只保留 `horon.repo` / `horon.branch` / `horon.commit`；改 commit 后重新生成 `horon-src/` 与 `skills/`。

## 本地运行时

首次启动把 `horon-src/` 复制到 `<dataDir>/runtime/local/src`，用 uv 建 `<dataDir>/runtime/local/venv`（Python 3.12 + `requirements.lock.txt`），然后直接 spawn `frontend/cli.py` / `run_gateway.py`。没有常驻服务、没有容器、没有远端 URL、没有控制台代理。

`/dsh-horon/_dsh/*` 只提供 `status` / `config` / `prepare` 接口；`/dsh-horon/` 返回 404。模型环境变量直接使用 Horon 源码的 `HORON_*` 名称；API key 由 DSH 原生 credentials 维护，host 启动时通过 `ctx.credentials.resolve()` 注入。
