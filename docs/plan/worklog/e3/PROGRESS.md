# E3 进度

## 已完成（本地，未跑隔离 DSH / 全套门禁）

1. **活跃判定单一实现**
   - 新增 `libs/kernel/src/loader-state.ts`：`FIBER_STATE_NAMES`、`normalizeFiberState`、`fiberStateLabel`、`isRowDisabled`、`isFiberStateActive`、`isRowActive`、`rowTokens`、`rowMatchesToken`；`registry.ts` 改为 import + 原样转出（导出面不变），`rowStatus` 用 `isRowActive`。
   - `packages/dsh-harness/src/kernel.ts` 改 import `isRowDisabled` / `normalizeFiberState` / `isRowActive`，删本地 `FIBER_STATE_NAMES` 与数字-only `fiberStateLabel`；`LoaderEntryLike = kernel 的 LoaderRow`。
   - 真实 DSH 契约依据（`/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/`）：`cordis-plugin-loader/src/config/entry.ts:93` 的 `get disabled()`（getter，递归父行 + `!!js` 求值 + group 恒 false）；`options.disabled` 在 `EntryOptions`；`cordis/lib/types/fiber.d.ts:89-97` 的 `FiberState`（PENDING=0 … UNLOADING=5）；`fiber.state` 是数字，字符串只可能来自序列化/桥接载荷。
   - 测试：`libs/kernel/test/loader-state.test.ts`（5 条：枚举 0–5/越界/大小写/无 fiber、getter 优先、isRowActive、token 匹配、双入口一致矩阵）；`packages/dsh-harness/test/kernel.test.mjs` 新增 1 条（同一夹具走根行 `getRegistry` 与共享函数逐项一致，含行缺失）。kernel 109→114、dsh-harness 42→43。

2. **驾驶舱页面收敛注册表**（lead 授权改了 E3 地界外的 entry 两端）
   - `modules/shell/src/client/cockpit/pages.ts`：删 `mergePages(slot 优先)`，新增 `declaredPageKeys` 与 `mergePageSources({registryPages, slotPages, declaredKeys})` → `{pages, conflicts}`：注册表页全部保留；槽页同 key → 忽略（`registry-wins-over-slot`）；槽页 key 被停用模块声明过 → 屏蔽（`inactive-module`）；其余槽页 = 兼容扩展保留；统一 `comparePages` 排序。
   - `cockpit/registry.ts`：`setRegistry` 收 `declaredKeys`；`publish` 用 `mergePageSources`，只对 `inactive-module` 残留 warn（每 key 一次）；`install.ts` 传 `declaredPageKeys(modules)`。内置页（设计系统）本来就在 `modules/shell/module.json` 的 `pages` 里，客户端无硬编码。
   - `packages/dsh-harness/src/client/entry/apply.ts`（授权）：不再 `slotHasKey` 跳过模块页；同 key 时仍登记并带 `PAGE_REPLACES_SLOT_PRIORITY = -1`（keyed 槽同 key 按 priority 升序、最低者渲染），warn 含 key 与「注册表优先覆盖」；`entry/types.ts` 的 `HarnessSlotOptions` 加 `priority?`。
   - 测试：`modules/shell/test/shell.cockpit.test.mjs` 新增 1 条（注册表优先/停用不残留/扩展页可登记 + 排序）；`packages/dsh-harness/test/entry.test.mjs` 改那条冲突用例（旧：槽优先/跳过模块页 → 新：注册表优先/槽页遮蔽 + 渲染仍模块页/priority<0），mock `renderPage` 按 priority 取最低者；其余断言未动。mod-shell 93→94。

3. **模块共享件事实清单**：见 `RESULT.md` 第 4 节（只列事实，未改任何模块宿主代码；`modules/credentials`、`modules/distribution` 只读）。

## 未完成（交接）
- 反向验证已做：把根行内核改回旧判定（`entry?.disabled === true` + 数字-only 状态）→ dsh-harness 1 红（42/43），还原后绿；把 `mergePageSources` 改回「同 key 也保留槽页」→ mod-shell 红（含新用例），还原后 94/94 绿。
- **缺席**：隔离 DSH（link + tarball）12 页顺序 vs baseline、禁用模块后页面消失、同 key 槽页冲突 warn 的真浏览器实测；合成扩展插件（`cockpit.page` 独立包）端到端；全套门禁（manifest/inventory/contract-guard 41/0/eslint/deps/设计三件）+ `agent:verify`；Playwright K13 17 条。跑法见 RESULT「下一步」。
