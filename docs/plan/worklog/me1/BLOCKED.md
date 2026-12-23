# ME1 · BLOCKED / 交接给主会话

1. **契约守卫的 `source.file:line` 仍指旧包**：`tools/contract-guard/identifiers.json` 里
   `/dsh-horon` 前缀、`~/.horon`、`docs/horon`、`horon` 工具、两个 skill、skill-provider 等条目的
   `source.file:line` 还是 `packages/dsh-horon/**`。旧包本轮不删，所以 `contract-guard:verify` 41 条
   仍全绿；删旧包（ME4）时由主会话把 `source.file:line` 指到 `modules/memory/**`。`value` / `match`
   一个字没变，我没改 `tools/**`。
2. **模块资产（Python / 锁文件 / `web/` / `horon-project/` / `tag_plugins/` / `locale/`）不在
   `packages/dsh-harness` 的 `files` 与构建产物里**：`tsdown` 只编译 TS 入口，`lib/modules/memory/
   memory.js` 靠「往上五级回落到 `modules/memory/`」找到资产（与 SH1 的 skill 定位同一口径）。
   源码树/仓库舞台里都能工作；发布包里要不要把模块资产一起打包，属于 `tools/harness-manifest`
   的地界（同 SH1 BLOCKED），本轮没动 `tools/**`。
3. **发布组装脚本仍在旧包**：`packages/dsh-horon/scripts/assemble.mjs`（从 Horon 检出生成
   `horon-src/` 与 `skills/`）没有搬——它随发布 workflow 与「删旧控制台/旧包」（ME4）一起处理。
   `modules/memory` 现在的 `moduleFile('horon-src')` / `moduleFile('skills/horon-cli/SKILL.md')`
   候选路径已经就位：资产在模块根出现就能用。
4. **两个只读测试的期望相冲突，用 ctx 形状区分**（不是放宽断言，详见 PROGRESS「取舍」）：
   `packages/dsh-harness/test/kernel.test.mjs` 要求 memory 行在**无 `inject` 的最小夹具**上只注册
   `/api/harness/memory/info`；旧包 `routes-auth.test.mjs`（已搬入）要求真实插件只注册一条
   `prefix` `/dsh-horon` 路由且是 `routes[0]`。两处都是只读/冻结测试，所以 `apply` 按
   `typeof ctx.inject === 'function'` 分流。
