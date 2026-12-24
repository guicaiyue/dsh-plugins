# F3 · PROGRESS

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/f3`（`wp/f3`，起点 `548d6f1`）。

## 步骤记录（2026-12-25）

1. 读 F0-AUDIT 第 1/2/4/7/8.4–8.7 节、M2-RULES、LEDGER E/F；`pnpm install --frozen-lockfile --offline`（1.3s）。
2. **inventory 行号/语义分离**：改 `libs/dsh-api/scripts/inventory.mjs`（语义投影、`--strict-lines`、`--root`、点名差异）；新增 `libs/dsh-api/test/inventory.test.mjs`（5 条）；`dsh-api` 加 `test` target 并接进 `verify`；README/dsh-api.md 更新。实测：插注释 → exit 0 + `line-drift: 2 处`；`--strict-lines` exit 1；新增 service → exit 1 点名。提交 `43dae58`。
3. **静态 pages:check**：新增 `tools/harness-manifest/pages-check.mjs`（0.05s）+ 7 条测试；`tools:pages` target；`dsh-harness:verify` 依赖；`agent:verify` 7→11（+pages + design 三件）；agent selftest 增门禁计划断言；README/口径。实测 `agent:verify` 11/11、1344。提交 `9ed3f4c`。
4. **生成器与文档口径**：新增 `tools/generators/lib/next-steps.mjs`（基线现算 + 调 pages:check 点名待改文件）；`add-page`/`add-module` callback 改用它；生成器测试 +1（23 条）；`tools/generators/README`、`skills/harness/SKILL.md`、K13/harness-manifest README、`start-dsh.mjs` / `check-isolated.mjs` 的 `assemble-horon` 预检与白名单口径。提交 `f6be74a`。
5. **kernel:verify 瘦身**：`libs/kernel/project.json` 缩 inputs、删 `kernel:guard`；`workspace-tools:tracer` 承接全仓扫描；根 `verify` 三脚本 + `agent:verify`（12 道）+ `dsh-harness:verify` 调它；README/SKILL/CI 注释同步。实测 kernel 冷 17.4s、改模块 TS 后 kernel 任务缓存命中、tracer 0.6s / 1838 文件、反向红→绿。提交 `30a159e`。
6. **隔离样例**（`/home/xirizhi/work/tmp/2026-12-23/iso-f3/dsh-plugins`）：`nx g tools:add-page context-domains settings` → 2.7s，收尾 pages:check 点名 2 条缺页 + 8 文件 + 3 命令；`workspace-tools:pages` 红；`mod-context-domains` 4 红、`mod-memory` 1 红；补 catalog/baseline 后 pages:check 绿（13 页）；inventory 插行号 → 绿 + 提示 / strict 红 / write 后绿。修了两处演示暴露的问题：`pages-check` 顶层 await（Nx require ESM 图失败）→ `2f892ed`；待改文件只列涉及模块 → `14de134`。
7. **验证**：`agent:verify` 12/12（1344）、`kernel:verify`、`tools:test`（23）、`agent:test`（32）、`harness-manifest`（21）、`dsh-harness:verify`、`manifest:check`、inventory check、eslint、deps、设计三件；全仓 `pnpm run verify` 仅 mobile 计时 flake 红（如实记录）。
8. 写 RESULT/BLOCKED/PROGRESS 并提交。
