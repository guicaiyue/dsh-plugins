# N1 BLOCKED

无阻塞项。两条记录：

1. `modules/shell/README.md:22` 仍写「order 升序、同 order 按标签」——N1 地界只到 `modules/shell/src/client/cockpit/pages.ts` 与
   `modules/shell/test/**`，未顺手改；实现与测试已是「同 order 按 ASCII key」，建议主会话或后续文档包改这一句。
2. `packages/dsh-harness/test/entry.test.mjs` 在地界清单外，但 `pages.ts` 换次键后「双来源」用例必红，已做 1 行排序表达式 + 注释的最小改动
   （断言强度不变），详见 RESULT「地界外但必要的改动」。主会话复核时请重点看这一处。
3. `tools/baseline/verify-baseline.json` 的 `mod-shell` 84 → 85 需重录（`tools/baseline/**` 归主会话，未改）。
