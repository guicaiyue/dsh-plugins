# E1 检查 · 通过

对象：`wp/e1`（`5530488`/`b83f707`，基于 `189dab4`），合入 lead 后复跑。

- `mod-memory:verify`：418/418（基线 410，+8）；`test/embedding.test.mjs` 7 条 + tool remote 透传 1 条。
- `check-runtime.mjs`（隔离 DSH + 新 tarball，真实 uv/Python 3.12）：**59 PASS / 0 FAIL**，含 K13 17 条。关键断言：
  - off（默认）：`/status` 的 `embedding = {mode:off, configured:false, degraded:false, lastError:null}`；受控端点 **0 条请求**（强行塞 key 也发不出去）；写 `when_to_read` 进程 **510ms**（不阻塞）。
  - 反向对照：不经过插件时受控端点收到 1 条请求（带 `Bearer leaked-key`）→ 证明 off 的 0 是策略挡出来的。
  - remote：受控端点收到 2 条请求；向量真落库（`concept_embeddings=2`）；语义检索命中；失败时写仍成功但输出「向量未写入 + 原因」；整轮日志 `Post-commit hook failed` 计数 0。
- 上游事实（锁定 `99ae275e`，未改源码）：`backend/llm.py:199-219` `_post_json` 无 key 也发请求；`backend/llm.py:84-88` `_endpoint` 读 `HORON_EMBEDDING_BASE_URL`；`backend/env_file.py:32-72` 旧名改写；`load_dotenv(override=False)` 不覆盖已有 env（空串也算已有）；`backend/_db_common.py:210-220` 吞钩子异常。off 通过「钉 `HORON_EMBEDDING_BASE_URL=http://127.0.0.1:1` + 清 `*_API_KEY`（空串）」实现零外发，不靠删改用户 `.env`。
- 冻结断言改动（事先批准）：`modules/memory/test/tool.test.mjs:98` off 期望改为钉住的本地地址并清空 key；新增 remote 原值透传用例；`self-check.test.mjs` 项数 3→4。
- 遗留/未验：off 仍有一次指向 `127.0.0.1:1` 的连接尝试（本机、立刻被拒）；起名/Jev 外发未纳入本包；真实 OpenRouter 联网未验（本机无凭证也不该发）。
