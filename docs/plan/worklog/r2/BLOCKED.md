# R2 + R3 · BLOCKED

无阻塞项。

## 已知限制（不阻塞验收，已在文档写明）

- 旧包从 `main` 源码装：`dsh-archify-projects` 在 main 上没有提交 `lib/`/`dist/`，演练里现构建
  （`tsdown` + `tsc`，用工作树 `node_modules`）；`dsh-credentials-vaultwarden` 需要 `yaml`
  依赖，演练里由工作树 `node_modules/yaml` 提供。正常用户装旧包的发布产物（tarball）没有这两步。
- `horon-src/` 仍不进 `dsh-harness` 发布包（R1 已知限制）：迁移后 Horon 图谱 / 审核 / 解剖 / 维护页
  按降级态渲染，K13 白名单 4 条 503/404 仍然适用。
- 演练不连真 GitHub：发布演练用本地 127.0.0.1 桩（GitHub Release 路径形状 + mock Releases API），
  K13 / 迁移演练的用户层补丁把 updater `apiBase` 钉到 `http://127.0.0.1:9`。
- 主会话仍需重录 `tools/baseline/verify-baseline.json`：本轮 `mod-distribution` 49 → 50（新增 1 条
  `installBundle` 失败结果回归测试），合计 9 包 **1199**；本轮未跑 `record.mjs`。
