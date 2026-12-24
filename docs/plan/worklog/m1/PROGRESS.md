# M1 · PROGRESS

工作树 `~/work/worktrees/dsh-plugins/m1`，分支 `wp/m1`，基于 `refactor/harness` 的 `efbfd7e`。
只改 `modules/context-domains/**`、`tools/release/check-migration.mjs`、
`docs/migration-from-eight-plugins.md`、`docs/plan/worklog/m1/**`。

## 步骤

1. 读 `M2-RULES.md`、`M1.md`、G3 复核查「3. CT3 的旧开关迁移」+ `evidence/{probes.diff,probe-final.log}`。
   `pnpm install --frozen-lockfile --offline`（1.3s）。
2. 确认现场：`store.ts:130,174-178` 原样保留旧 provider/entryId；迁移脚本种子是空数组、旧基线取 `main`。
3. 宿主新件 `src/host/legacy.ts`：别名表（8 条旧→新）、冲突/合并、纯函数 `resolveLegacyState` +
   写回 `migrateLegacyState` + `resolveToggleTarget`。
4. 接线：`http/catalog.ts`（读时解析→写回，响应加 `warnings`/`conflicts`，pending 先按 entryId 认行）、
   `http/skills.ts`（toggle 对旧 provider/新行都工作、拒绝直接关 `dsh-design-system` 409
   `legacy-shell-conflict`；link 同理解析）。
5. 页面：`client/legacy-copy.ts`（zh/en 文案 + 原因码）、`SkillsPage.tsx` 列表上方 `.cdx-warn`
   与 `cdx-note`、`styles.ts` 加告警色 token 样式、`kit/types.ts` 加 `LegacyNote`。
6. 测试（+20）：`test/legacy-migration.test.mjs`（14 条：别名/合并/冲突/恢复/重启/回退/拒绝语义/
   link）、`test/legacy-copy.test.mjs`（4 条 zh/en）、`test/context-domains.pages.test.mjs`（+2 条
   冲突提示渲染 / 无提示不渲染）。
7. 迁移脚本：`--old-ref`（默认 `63ba330`，env `MIGRATION_OLD_REF`）+ 提交校验；种子真写旧
   `disabledPlugins`/`providerPlugins`；旧装配现场落记录（O13）；迁移后 `N1`–`N3`（等价记录/冲突/写回）、
   重启 `N4`、恢复 `N5`、留旧记录 `N6`；回退 `R1`–`R6`（卸新装旧、旧数据可读、旧开关原记录、
   旧开关可恢复、`harness-*` 记录被忽略）；`--reverse legacy` 反向。
8. 文档 `docs/migration-from-eight-plugins.md` 新增「旧开关与手工绑定」一节（映射表/冲突语义/
   恢复重启回退/profile 与 state 优先级）。

9. 门禁与反向：`docs/plan/worklog/m1/run-acceptance.sh` → `ALL_EXIT=0`（verify 154/0、
   manifest/inventory/contract-guard/eslint/deps/设计三件 exit 0）；`pnpm agent:verify` OK
   （7/7、9 包 1219 tests，mod-context-domains 154 vs 基线 134，基线归主会话重录）。
   反向 A：清空别名表 → 模块测试 18/8 pass 10 fail（还原后 154/0）；
   反向 B：带「映射删掉」跑整轮迁移演练 → 41 PASS / 5 FAIL（N1–N5 红，N5 复现 `toggle=409`），
   跑完还原源码；`--reverse legacy` 演练 → exit 0（N1 预期红已命中）。
10. `libs/dsh-api` 两件生成物按 `inventory.mjs --write` 重生成（skills 引用行号 60→59），单独提交。
