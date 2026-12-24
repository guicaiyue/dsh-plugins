# F1a 进度

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/f1a`（分支 `wp/f1a`，基于 `99e287f`）。
端口 13330–13333；隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-f1a/{runtime,k13,repro}`。

## 已完成

- [x] 读任务书 / M2-RULES / 现有 `embedding.ts`、`local-exec.ts`、`test/embedding.test.mjs`。
- [x] 依赖：`pnpm install --frozen-lockfile --offline`（ok）。
- [x] **真实上游复现**（`iso-h1/horon-repo` = 锁定 99ae275e，隔离 venv `iso-f1a/repro/venv`，脚本 `iso-f1a/repro/repro.mjs`）：
  - 旧 off（`http://127.0.0.1:1`，key 清空）+ `http_proxy` 指向本地监听、无 `no_proxy` → **代理 1 条，body 是完整
    `when_to_read` 文本**；`no_proxy` 含 127.0.0.1 → 0 条；`off://embedding.invalid` + 代理 → 0 条且 stderr
    `Post-commit hook failed: <urlopen error unknown url type: off>`（用户三条实测全部对上）。
- [x] **先写失败回归（红）**：`modules/memory/test/embedding.test.mjs` 新增 4 条
  （反向对照 1 条 + 代理变量矩阵 1 条 + no_proxy 合并 1 条 + remote 回环直连 1 条），改前运行：
  `off（默认）` 旧断言 + 矩阵 + 合并 + remote 回环 4 条红（矩阵首组就抓到
  `{"url":"http://127.0.0.1:1/embeddings","body":"…完整文本…"}`）。
- [x] **修**：`OFF_BASE_URL = 'off://embedding.invalid'`；`embeddingEnvOf` 对 off 一律、对 remote 回环
  端点合并 `no_proxy`/`NO_PROXY`（只追加回环 `127.0.0.1,localhost,::1,[::1]`，读 `process.env` 但**不写**，
  不复制用户代理变量）；`applyEmbeddingGuard` 只把钉子写进 `models`，`no_proxy` 只进子进程 env。
- [x] 同步旧断言/文案：`tool.test.mjs` 的 `model=` 期望（off 的 URL 值）、`messages-zh/en` 提示、
  `modules/memory/README.md`（策略 + 测试条数 422）。
- [x] `tools/release/check-runtime.mjs`：端口白名单加 13330–13333；新增 `startProxy()` 监听与
  `hostileProxyEnv()`；off 驱动改用「有代理、无 no_proxy」的宿主 env 并断言代理 0 条；新增真实上游两条
  反向对照（旧回环→代理 1 条带全文；off scheme→代理 0 条 + unknown url type）；remote/remote 失败也走
  hostile 代理 env 并断言代理 0 条；证据 json 增代理计数。
- [x] `mod-memory:verify` 绿（422 tests / 0 fail，typecheck ok）。
- [x] `node tools/harness-manifest/assemble-horon.mjs --repo …/iso-h1/horon-repo` → ok（99ae275e37b1）。
- [x] 起名/Jev 外发边界只读审计（事实与「需新产品决策」清单写在 RESULT）。

- [x] 隔离 `check-runtime --port 13330 --k13-port 13331` → **65 PASS / 0 FAIL**，exit 0
      （日志 `iso-f1a/check-runtime.log`；证据 `build/release/runtime-evidence/embedding-requests.json`）。
- [x] 门禁：`agent:verify` → 7/7 门禁、9 包 1320 tests / 0 fail（mod-memory 422 = 基线 418 + 4）；
      设计三件通过；eslint 通过；`pnpm run verify` 仅 `devtools:verify`（worktree 目录名）与
      `dsh-mobile-plugin:verify`（既有 `mirror-tick-budget` 红）两个既有环境红，见 BLOCKED。
- [x] `RESULT.md`（含起名/Jev 审计）/ `BLOCKED.md` 写完。
- [x] 提交：`0a61904`（修复）+ 工作记录提交；未 push、未打标签；隔离目录与进程清理。
