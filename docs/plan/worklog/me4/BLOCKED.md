# ME4 · BLOCKED / 交接（含第二轮检查退回项）

结论先说：**ME4 两轮的验收项在 `wp/me4` 上全绿**；下面只剩「按规矩不归本包做」与「已如实记录、不算失败」
的条目。

## 第一轮遗留 → 第二轮现状

| 第一轮条目 | 现在 |
| --- | --- |
| 1. `verify-target-missing: dsh-horon`（`verify-baseline.json` 未重录） | 合并 `refactor/harness`（含 R1）后基线文件已是 9 项 **1190**（无 `dsh-horon`），`pnpm agent:verify` **exit 0 / 7/7**。本轮 `mod-memory` +8 → 393，工具报「基线可更新」，仍由主会话重录到 **1198**（本轮不动 JSON）。 |
| 2. `add-page` 页面 key 撞名无覆盖 | 已补：`add-page` 加 `options.usage` 测试口，`generators.test.mjs` 用注入 usage 钉住「页面 key 已被占用」，并做变异证明（删分支 → 红；还原 → 22/22）。 |
| 3. 发布包不带 `horon-src`/`skills` | 合并 R1 后模块资产（`console_api.py`/`graph.py`/`web/`/`horon.lock.json`/…）已随 tarball 进 `lib/modules/memory/assets/`；**仍缺 `horon-src/`**（工作树里也没有），归 `docs/plan/worklog/r1/BLOCKED.md` 与 `tools/harness-manifest` 地界。 |
| 4. 可写地界外的过期措辞 | 第二轮按检查清单清掉（`tools/harness-manifest/check-isolated.mjs` 注释、`modules/shell` 注释/README、`modules/distribution/AGENTS.md`、`skills/harness/SKILL.md`、`tools/generators/README.md`、`tools/design/docs/CI.md` 等）。 |
| 5. `tools:test` 与 `tools/design/test` 两处既有红 | 都在第二轮保持绿（22/22、104/104）。 |

## 仍需主会话 / 别的工作包处理

### R2-1. `tools/baseline/verify-baseline.json` 要重录到 **1198**

`record.mjs` 的 `PACKAGES`/`EXPECTED` 与 `tools/baseline/README.md` 已改成 9 项 **1198**（`mod-memory`
393 = 385 + 本轮 8），但 JSON 仍是主线上次录的 1190（`mod-memory` 385）。`pnpm agent:verify` 现在 exit 0，
`mod-memory` 报「基线 385，+8（基线可更新）」；主会话跑 `node tools/baseline/record.mjs` 后这项消失。
本轮按任务书没有跑 `record.mjs`。

### R2-2. 移动端市场条目与 `verify.yml` 的市场 guard（属 M4）

`packages/dsh-mobile-plugin/docs/market/guicaiyue__dsh-plugins--packages-dsh-mobile-plugin.yml` 与
`.github/workflows/verify.yml` 的 `Extension market manifest guard`（`extension-registry/scripts/{test-registry,build}.mjs`）
仍按「有市场条目」的形态存在。根口径已经改成「不做市场条目、只走 GitHub Release」，但这块是移动端宿主
插件（M4 搬回旧仓）的地界，ME4 不改，登记在这里。另：根 `README.md` / `AGENTS.md` 的相关句子是 R1 写的
「为什么不发 npm / 不做市场条目」说明，不是旧教学。

### R2-3. 「`latest` 别名 Release」已不存在（R1 的设计，不是缺口）

第一轮 RESULT 里写的「版本化 Release → `<dir>-latest` 稳定别名」已被主线 R1 改成：稳定别名
`dsh-harness.tgz` 直接挂在**版本化** Release `dsh-harness-v<version>` 下，安装地址
`releases/download/dsh-harness-v<version>/dsh-harness.tgz`。本轮只核对、不回改（`release.yml` 12 步、
无 npm/市场 step、无 `HAS_NPM_TOKEN`）。

### R2-4. `horon-src/` 组装仍缺（延续 ME1/R1）

见上表第 3 条；`release.yml` 里没有 horon 专属步骤了（R1 重写），要做「带运行时的发布包」需在
`tools/harness-manifest` 补组装。K13 的四条 allowedFailures（graph/reviews/sessions 503、maintenance
manual 404）就是这条缺口的可见表现。

### R2-5. 故意保留的旧包字面量

- 冻结标识值：路由 `/dsh-horon`、页面 key `dsh-horon`、`horon:theme`、`docs/horon`、`horon-cli`…
- `modules/memory/**` 的「搬自旧包 `packages/dsh-horon/...`」出处注释与 `module.json` 的 description
  （出处说明，不是可执行引用；`modules/memory` 按任务书「只读优先」）。
- `docs/plan/**`、`docs/mobile/architecture-review.md` 等历史文档；测试夹具里的旧包名
  （`tools/agent/test/summary.test.mjs`、`tools/mobile/test/check-mobile-runtime.test.mjs`、
  `libs/kernel/test/data-dir.test.ts`、`modules/context-domains/test/*`）。
- `packages/dsh-harness/tests/pages/README.md:165` 的「K10 的 10 个 `cockpit.page.*` key」是**准确**的：
  契约里就是 10 条（12 个页面里的 `horon-review`/`horon-dissection` 还没进契约，见 R2-2 的说明）。
