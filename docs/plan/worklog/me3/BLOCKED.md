# ME3 · BLOCKED

## 本工作包地界内：无阻塞

- 两页代码 / 清单 / 文案 / 样式 / 测试 / 隔离 DSH 实测 / 反向验证 / 全量门禁均已完成（见 `RESULT.md`）。
- 宿主 `/dsh-horon/api/*` 旧控制台路由 **已由 ME1 原样暴露**（`modules/memory/src/host/console.ts`：
  `sessions` / `graph` / `concepts/search` / `concepts/{id}` / `neighborhood/{id}` / `reviews` /
  `reviews/{id}/approve|rollback` / `audit`），本轮**没有补任何路由**、没有动 `console_api.py` / `web/`。
- `packages/dsh-horon/**` 未改（旧控制台 `web/` 的删除归 ME4）；`tools/baseline/**`、`tools/agent/**`、
  `packages/dsh-harness/tests/**`、`packages/dsh-harness/test/*`、`tools/**`、`libs/kernel/**` 未改。
- 共享测试没有需要改动的地方（`dsh-harness:verify` 30 条、`tools/harness-manifest/test` 9 条全绿；
  M2-RULES 提到「新增模块/页面要同步 kernel.test 模块集合与 bundle.test 的每块 require react」——
  新增的是页面不是模块，且两块产物都 `require("react")`，无需改）。

## 留给主会话合并后更新（非 ME3 地界，只读）

1. **K13 页面基线 10 → 12 页**（`packages/dsh-harness/tests/pages/{baseline.json,page-catalog.mjs,README.md,start-dsh.mjs}`）：
   两页的 key / 标签 / order / 选择器 / 块文件名 / 路由与数据依赖见 `RESULT.md` 的「给主会话的 K13 信息」。
   顺序：`horon-maintenance`(30) 之后、`context-domains`(35) 之前：`horon-review`(31)、`horon-dissection`(32)。
2. **`libs/kernel/src/locale.ts` 共享文案表**：目前只有 10 个 `page.<key>.title`，新增两页在**英文下**会退回
   `module.json` 的 label（中文）。建议补：
   `'page.horon-review.title': text('审核', 'Review')`、`'page.horon-dissection.title': text('解剖', 'Dissection')`
   （中文标签已由 `module.json` label 提供，K13 基线录中文标签不受影响）。
3. **`tools/baseline/verify-baseline.json`**：`mod-memory` 374 → 383（合计 1496 → 1505）。
   `pnpm agent:verify` 已通过并提示「基线可更新」；按 K1 地界由主会话重录（`node tools/baseline/record.mjs`）。
   本工作包未碰 `tools/baseline/**`。
4. **（可选）`tools/contract-guard/identifiers.json`**：如需把两个新页面 key 纳入不可变标识，加
   `cockpit.page.horon-review` / `cockpit.page.horon-dissection`（`value` 同 key，`source.file` 指
   `modules/memory/module.json:44` / `:51`）。当前 `contract-guard:verify` exit 0，不改也不红。
5. **既有遗留（非 ME3 引入）**：`tools/harness-manifest/check-isolated.mjs` 仍按 K6 占位页
   「设计系统 / Memory」写死，ME2 就在 `BLOCKED.md` 里留过；ME3 未改它。
