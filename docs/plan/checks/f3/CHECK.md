# F3 检查（主会话复核 + 开发自测）· 通过

对象：`wp/f3`（`43dae58`…`0990fee`，合并 `11efe34`，基线 `f6c0866`）。

- **inventory 行号/语义分离**：插一行注释 → `--check` 输出 `line-drift: 2 处` 且 exit 0；`--strict-lines` → exit 1；真实新增 `ctx.get('f3-probe')` → exit 1 并点名新增 service 与计数变化；`--write` 幂等；`dsh-api:verify` 带 5 条测试（`libs/dsh-api/test/inventory.test.mjs`）。
- **静态 pages:check**：0.05s，12 页与 `page-catalog.mjs`/`baseline.json` 的 key/label/order 一致；缺页/多页/顺序/标签红，行号过期不报；接进 `agent:verify` 为 `workspace-tools:pages`（7 条测试在 `dsh-harness:verify`）。
- **门禁扩容**：`agent:verify` 7→**12 道**（+pages、+tracer、+design:lint/baseline/tokens）；`agent:selftest` 31→32；`tools:test` 23。
- **kernel 输入瘦身**：`kernel:verify` 只留本包（冷 17.4s，改模块 TS 后命中缓存）；全仓 tracer 扫描移到 `workspace-tools:tracer`（0.6s，1838 文件），反向加 `setGlobalTracerProvider` → 红，还原绿；根 `verify` 与 `agent:verify` 都调用 tracer。
- **生成器/文档**：`add-page` 收尾自动跑 pages:check 并列出待改文件（样例 2.7s：2 条缺页 + 8 个文件 + 3 条命令）；基线数字现算；K13/check-isolated README 与脚本预检 `modules/memory/horon-src/frontend/cli.py`；白名单口径更新为空。
- **合并态（`f6c0866`）主会话复跑**：`agent:verify` 12/12、**1344**；K13 **17 passed**；`check-isolated` **82 PASS**；`check-tarball-install` **90 PASS**；`check-runtime` **65 PASS**；迁移 **46 PASS**（与 drill 并行那一跑 45/1 是干扰，单跑 46/0）；发布演练 **57 PASS**；`release:probe` **30 PASS**；设计基线 0 变化 / 66-66；契约 41/0。
- 未做/遗留：`page-catalog` 6 条 `source` 行号仍过期（按设计不检查）；`kernel:verify` 仍经 Nx dependsOn 带 5 个 workspace 门禁（既有约定）；`drill` 默认期望「加页后 agent:verify 绿」与 F0 已知 memory pin 红/新 pages 门禁冲突（未改，用 `--skip-verify`）。
