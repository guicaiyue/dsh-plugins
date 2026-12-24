# E1 · 进度

## 已完成

- 证据复核：`/home/xirizhi/work/tmp/harness-recheck.IDGWiIFX/runtime.log` 两处 `Post-commit hook failed`（写 when_to_read 之后）。
- 上游事实核对（锁定 commit 99ae275e，`/home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo`）：`_post_json` 无 key 也发请求、`_db_common` 吞钩子异常、`_endpoint` 读 BASE_URL、`env_file` 改名、`load_dotenv(override=False)`。
- 策略层 `src/host/embedding.ts` + `types.ts` 类型 + `config.ts`/`model-env.ts`/`index.ts`/`tool.ts`/`api.ts`/`self-check.ts` 接线。
- `module.json` 行 config 默认 `embeddingMode: off`；重生成装配产物（cordis.patch.yml / modules.ts）。
- 页面：`horon-settings` 加「嵌入（向量）外发」下拉 + 状态行 + 降级提示（zh/en 文案，不改旧文案）。
- 测试：`embedding.test.mjs` 7 条 + `tool.test.mjs` 1 条 remote 透传（并改 1 条旧断言，见 RESULT）；自检项 3→4。
- 测试数字：`node --test modules/memory/test` = 418 通过 / 0 失败（基线 410）。
- `tools/release/check-runtime.mjs`：端口白名单加 13310–13313、受控嵌入端点、off/remote/正向对照/失败四组断言。
- 文档：`modules/memory/README.md`、`docs/migration-from-eight-plugins.md`、根 `README.md`。

## 待办

- [x] check-runtime 全量（隔离 DSH + tarball）：`59 PASS / 0 FAIL`（含 K13 17 条），off 模式 `offModeRequests=0`、`elapsed=510ms`，remote `concept_embeddings=2`；红→绿过程见 RESULT。
- [x] K10/K11 行号同步：`contract-guard`（identifiers 只改 source.file:line + 重生成报告）、`inventory:write`（api-inventory.json / dsh-api.md）。
- [x] 门禁：manifest:check/build、inventory:check、contract-guard:verify、eslint、deps、设计三件、agent:verify（6/7，nx-verify 红在 devtools 的 worktree 断言与 mobile 并发偶发，均属未改动目录）。
- [x] RESULT / BLOCKED。
