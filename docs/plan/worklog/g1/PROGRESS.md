# G1 进度

- [x] 读任务书 / M2-RULES / F1a RESULT / F CHECK / 根 README 口径（embeddingMode/namerMode/jevMode + outbound）
- [x] 宿主策略层泛化（outbound.ts；embedding.ts 保留 F1a 导出作兼容层）
- [x] 配置 / status outbound / 三服务自检 / 维护页阻断 + 明确提示
- [x] 网关 Jev 策略包装（模块资产 dsh_gateway.py；Jev off 不按正则单独激活；Jev on 失败信号 → degraded）
- [x] 单测：outbound.test.mjs 9 条、gateway.test.mjs 7 条、页面 2 条、维护/工具/自检旧断言按新策略更新
- [x] check-runtime 真实上游 6c（15 条）+ 端口白名单 13360–13363
- [x] 文档：modules/memory/README.md、docs/migration-from-eight-plugins.md
- [x] 反向红→绿（off 钉子改回环 → 5 红；网关 off 分支改回默认 → 1 红）
- [x] 门禁：mod-memory:verify 445、agent:verify 12/12 1367、eslint、deps、check-runtime 80 PASS / K13 17
- [x] RESULT / BLOCKED 写入；工作树已清理

（细致证据见同目录 `RESULT.md`。）
