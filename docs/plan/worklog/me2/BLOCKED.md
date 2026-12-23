# ME2 · BLOCKED

## 本工作包地界内：无阻塞

- 四页拆件、清单换页、测试、隔离 DSH 实测、反向验证、全量门禁均已完成（见 `RESULT.md`）。
- 两份共享测试（`packages/dsh-harness/test/entry.test.mjs`、`modules/shell/test/shell.cockpit.test.mjs`）
  原先写死 K6 占位页 `harness-memory` /「Memory」的断言，已按 lead 在会话里的**明确授权**做了最小替换（逐条见 `RESULT.md`
  「共享测试改动」）；没有放宽断言，只把「占位页示例」换成「从生成清单 / 内核文案表推导的真实页」。
  `mod-shell` / `dsh-harness` 测试数不变（84 / 30），全绿。

## 留给主会话合并后更新（非 ME2 地界，只读）

1. `tools/harness-manifest/check-isolated.mjs`（K13/K6 装配检查）仍按 K6 占位页写死：
   - `:372-377` `[data-harness-page="memory"]`、`[data-harness-counter="memory"]`、文本 `Memory 模块` / `dsh-harness/memory`；
   - `:431-432` 同上（关 shell 行后「Memory 页面照常渲染」）；
   - `:401` 关行后的标签假设（原两页「设计系统 / Memory」→ 九页）。
   建议改成四个 `.dshhw-*` K13 选择器 + 四块按需加载断言（形状可参考 `docs/plan/worklog/me2/isolated-dsh.mjs`）。
2. `packages/dsh-harness/tests/pages/baseline.json`：四个 Horon 页的 `source` 仍是
   `packages/dsh-horon/client.js:*` 且 `plugin: "dsh-horon"`；key / order / label / selector 不变，
   主会话重录时把 `plugin` 改 `dsh-harness`、`source` 改 `modules/memory/module.json:*`（或客户端源行）。
3. `tools/baseline/verify-baseline.json`：`mod-memory` 360 → 374（合计 1482 → 1496），按 K1 地界由主会话重录
   （`node tools/baseline/record.mjs`；本工作包未碰 `tools/baseline/**`）。
