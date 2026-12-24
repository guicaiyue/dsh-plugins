# F1a · Horon 嵌入 off 的代理隐私缺陷（先失败回归，再修）＋起名/Jev 外发边界审计
工作树 `~/work/worktrees/dsh-plugins/f1a`（`wp/f1a`，基于 `99e287f`）。端口 **13330–13333**；隔离 `/home/xirizhi/work/tmp/2026-12-23/iso-f1a/...`。不碰真实 `~/.horon`/`~/.dsh`/主工作区；不 push。

## 已复现的缺陷（用户给的事实，必须自己复现并钉成回归）
E1 的 `embedding.mode=off` 把 `HORON_EMBEDDING_BASE_URL` 钉到 `http://127.0.0.1:1` 并清 key；但 `modules/memory/src/host/local-exec.ts` spawn 时继承 `process.env` 的代理变量（`http_proxy`/`HTTP_PROXY`/`https_proxy`/`HTTPS_PROXY`/`all_proxy`/`ALL_PROXY`）。当宿主设置了代理且 `no_proxy` 不排除回环时，urllib 把请求发给代理（绝对 URL），**完整 `when_to_read` 文本就出本机了**。用户实测：无代理 0 条、本机 http_proxy 且无 no_proxy → **1 条**（带完整文本）、同代理并排除 127.0.0.1 → 0 条。

## 要求
1. **先写失败回归**（红），覆盖：`http_proxy`、`HTTP_PROXY`、`https_proxy`、`HTTPS_PROXY`、`all_proxy`/`ALL_PROXY` 大小写、无 `no_proxy`、`no_proxy` 不含 127.0.0.1、`NO_PROXY` 大小写混写、`no_proxy` 含 `/` 或 `*` 的情形；用真实 `applyEmbeddingPolicy`（或 `embeddingEnvOf`/`modelEnv`）+ `runLocalScript`/`runLocalCli` 走真实子进程，起本地监听代理（HTTP CONNECT 或普通代理）记录请求数与 URL/正文；断言 off 模式下代理收到 **0 条**、且**不出现**指向 `127.0.0.1:1` 的连接尝试（不能靠端口拒绝）。
2. **修**：在集成层真正阻止嵌入请求——建议 `OFF_BASE_URL` 改成非网络 scheme（如 `off://embedding.invalid`；上游 `_post_json` 的 `urllib.request.urlopen` 在 `unknown url type` 处立刻抛错、**不建 socket、不经代理**，已实测 3ms），并在 `localEnv`/`modelEnv`（或 `embeddingEnvOf`）里对 off 模式再做双保险：把 `no_proxy`/`NO_PROXY` 合并进回环地址（只排除回环，不改用户外部代理用法，不改用户 env/配置）。`remote` 模式若配置本地回环端点，也应走 no_proxy 排除回环（避免本地端点被代理劫持）。**上游源码原样**。
3. 失败呈现：off 的 `unknown url type` 仍要由 `takeEmbeddingFailures` 归入 suppressed（预期内、不标 degraded、不出现在工具输出）；remote 真失败仍 degraded+lastError。更新 `embedding.test.mjs`/`tool.test.mjs` 相关期望（旧断言 `OFF_BASE_URL` 的 value 可更新为新 scheme，注明理由；不得放宽）。
4. **起名/Jev 外发边界审计**（写进 RESULT，不改产品决策）：锁定上游里 `complete_text`/`ask_jev`/`suggest_names` 的调用点（`backend/_db_plugins.py`、`backend/content_scope_audit.py`、`backend/harness/core.py`、CLI 命令等），判定在默认配置/我们的工具命令面下是否会被触发；没配 key 时 `_post_json` 仍会发请求（同 embedding 缺陷类）。给出事实 + 建议 + 「需新产品决策」的清单（是否也给 namer/Jev 加默认 off、是否沿用 embedding.mode 一个总开关），**不要擅自实现产品决策**。
5. 验收：`mod-memory:verify`（数字）、`check-runtime`（隔离 DSH+tarball，`RUNTIME_DRILL_ISO_ROOT`/`RUNTIME_DRILL_K13_ISO_ROOT` + `--port 13330 --k13-port 13331`）全绿且 off 无任何外发（日志/代理监听 0）、显式 remote 受控端点仍落库+检索+降级、审核回退正常；门禁全套 + `agent:verify`。只改 `modules/memory/**`、`docs/plan/worklog/f1a/**`、必要时 `tools/release/check-runtime.mjs` 的断言。最后消息按 M2-RULES「交付」节写。
