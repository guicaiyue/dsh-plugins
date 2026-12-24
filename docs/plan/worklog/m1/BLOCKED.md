# M1 · BLOCKED

无。

（两点口径，不是阻塞：）
1. 迁移只搬 `state.json` 的开关记录；旧 profile 行上的 `disabled: true` 仍需用户按
   `docs/migration-from-eight-plugins.md` 手工搬到新行 id（文档已写，演练的用户层补丁本就不写
   `disabled: true`）。
2. `tools/baseline/**` 与 `tools/agent/**` 归主会话：`mod-context-domains` 测试数 134 → 154，
   需要主会话按惯例重录基线（只增不减，未改动基线文件本身）。
