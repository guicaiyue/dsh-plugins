# G1 检查（开发自测 + 主会话干净副本复跑）· 通过

对象：`wp/g1`（`2f65c7d`、`ca73e67`，合并 `3da32be`，候选 HEAD `a6baa90`）。

- 策略层 `modules/memory/src/host/outbound.ts`：`embeddingMode`/`namerMode`/`jevMode` 默认全 `off`；off 钉 `off://{embedding,namer,jev}.invalid` + 清各自 `HORON_*_API_KEY` 与 `OPENROUTER_API_KEY` + 合并回环 `no_proxy`；remote 可配 baseUrl/apiKey/model，本地回环服务 key 可空；`embedding.ts` 保留 F1a 导出兼容。
- 维护页：`suggest_name`→Namer、`audit --concept`→Namer+Jev；对应服务 off 时**不 spawn**，返回 `skipped:true` + 明确提示；整库 `audit` 照旧。
- 网关：`hooks.ts` 走模块资产 `dsh_gateway.py`（未改上游）；Jev off 时 `ask_jev` 返回未命中（不发网络），不进上游「失败→正则单独激活」分支、不写 `jev_check`，命中带 Jev 题传感器时追加「Jev 已关闭…按未命中处理」提示并打 `DSH_HORON_JEV_OFF`；纯正则照旧；Jev on（本地 `/decisions`）按阈值/`jev_check`；失败 `DSH_HORON_JEV_FAILED` → `outbound.jev.degraded/lastError`。
- 状态/自检/页面：`/status` 增 `outbound:{embedding,namer,jev}`（保留 `embedding`）；自检 `embedding-mode/namer-mode/jev-mode`；配置页三服务开关+状态行；新增 20 个 zh/en key。
- 验收：`mod-memory:verify` **445/445**（422→445，+23）；隔离 `check-runtime` **80 PASS**（新增 6c 15 条：status、维护页 off skipped+端点 0、合成旧库 Jev 传感器 off 0 请求/不按正则激活/提示、反向对照真实上游正则激活、Jev on 0.9 命中/0.1 不命中/500 失败可见；真实 tarball + uv/Python 3.12 + 未改上游）；反向红→绿两组（OFF URL 改回 127.0.0.1:1 → embedding 3 红/outbound 2 红；网关 off 分支改回 → gateway 1 红）。
- 越界最小改动：`tools/harness-manifest/assets.mjs` 增 `dsh_gateway.py` 到 memory 资产与 `HORON_REQUIRED_ASSETS`；assets 测试资产数 9→10/114→115。
- 未验：真 OpenRouter/公网端点；网关包装只覆盖 `--adapter dsh`，其它宿主与 tag 插件 `ctx.jev` 靠 off env 钉子保证 0 外发；用户手工直跑上游 CLI 不受插件 env 约束。
