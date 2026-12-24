# R2 + R3 · PROGRESS（发版 · 文档迁移说明与发布演练）

工作树：`/home/xirizhi/work/worktrees/dsh-plugins/r2`（分支 `wp/r2`，基于 `refactor/harness` `cfa588b`）。
在跑：迁移文档 + 文档收尾、K13 装包来源覆盖、迁移演练、发布演练 A/B、反向验证、门禁、工作记录。

## 状态

| 步 | 内容 | 结果 |
| --- | --- | --- |
| 1 | 读任务书 / R1 脚本 / K13 / distribution 现状 | 完成 |
| 2 | `docs/migration-from-eight-plugins.md`（卸旧八包 → 改补丁 → 装新包 → 验证 → 回退） | 完成 |
| 3 | 根 README / AGENTS / skills/harness / dsh-0.3-compat / dsh-harness README / distribution README 收尾 | 完成 |
| 4 | K13 `start-dsh.mjs` 加 `K13_PACKAGE_SOURCE`（tarball/URL；默认行为不变）+ 测试装配把 updater `apiBase` 钉 127.0.0.1:9 | 完成 |
| 5 | `tools/release/check-migration.mjs`：旧八包 → 卸旧 → 装 `dsh-harness`；数据都在 + 12 页 | **32 PASS / 0 FAIL** |
| 6 | 迁移反向验证 `--reverse left-panel` | **D1 断言红（预期命中）** |
| 7 | `tools/release/check-release-drill.mjs` 演练 A：按 Release 地址装 + K13 整包页面测试 | **K13 17 passed** |
| 8 | 演练 B：mock GitHub API 升 0.2.0，含 500 降级 / 资产版本坏 / 404 | **34 PASS / 0 FAIL（B only）/ 最终全量见 RESULT** |
| 9 | 修 `modules/distribution` 更新链路真 bug：`installBundle` 把拒绝折成结果时误报 updated | 已修 + 1 条回归测试（49 → 50） |
| 10 | 门禁全跑（agent:verify / manifest:check / build / inventory / contract-guard / eslint / deps / 设计三件 / tools:test / K13 默认 / check-isolated） | 见 RESULT |
| 11 | 工作记录 + 提交 | `9d790ad`（实现+文档+演练+工作记录）→ 哈希补记提交 |

## 关键坐标（隔离，不碰 `~/.dsh` / 主工作区）

- 隔离根：`/home/xirizhi/work/tmp/2026-12-23/iso-r2/`（迁移 `migration/`、发布 `release-drill/`、
  日志与证据 `*.log`）；DSH 端口 13245（迁移 / 演练 A 预检）、13246（K13）、13247（演练 B），
  K13 默认与 check-isolated 另用 13248 / 13249。
- 旧八包源码：`git archive main:packages/<dir>`（只读）；archify 现构建（main 无 `lib`/`dist`）；
  旧 credentials 的 `yaml` 由工作树 `node_modules/yaml` 提供。
- 不连真 GitHub：旧 updater / 新 distribution 的 `apiBase` 在演练里都钉到 `127.0.0.1:9` 或本地桩；
  K13 用户层补丁也钉 `127.0.0.1:9`。

## 证据（`docs/plan/worklog/r2/` + `/home/xirizhi/work/tmp/2026-12-23/iso-r2/`）

- 迁移：`migration-run2.log`（32/0）、`migration-reverse2.log`（反向红命中）。
- 发布：`release-drill-final.log`（A+B）、`release-drill-b2.log`（B 单项 34/0）。
- 门禁日志：见 RESULT 引用。
