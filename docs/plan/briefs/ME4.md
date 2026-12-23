# ME4 · 记忆 · 收尾（删旧包与现役引用）

工作树 `~/work/worktrees/dsh-plugins/me4`，分支 `wp/me4`，基于 `refactor/harness`（已含 ME1/ME2/ME3 与 CR2，旧包只剩 `dsh-horon` 一个）。先读 `M2-RULES.md`。要起 DSH 时端口 **13228**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-me4/home`，脚本开头无条件 export 并拒绝非隔离（HOME 也隔离）。

## 为什么干

Horon 的宿主（ME1）、四页（ME2）、审核/解剖两页（ME3）都已是 `modules/memory` 的；旧 `packages/dsh-horon` 是**最后一个旧插件包**。ME4 删掉它并清干净全仓现役引用。删完 `packages/` 下只剩 `dsh-harness` + 移动端相关（`dsh-mobile-plugin`、protocol、remote-engine、test-fixtures、devtools）。

## 现状（先读）

- 旧 `packages/dsh-horon/`：`index.js`、`harness.js`、`local.js`、`env.js`、`model-env.js`、`paths.js`、`project.js`、`client.js`、`web/`、`console_api.py`、`graph.py`、`horon.lock.json`、`horon-project/`、`locale/`、`skills/`（若在）、`scripts/{assemble,verify}.mjs`、`tests/`（360 条已由 ME1 搬进 `modules/memory/test/`）、`test/host-smoke.mjs`、`package.json`、`project.json`、`cordis.patch.yml`、文档。工作树副本 `lib/`、`dist/` 之类的构建残留也要清（`git rm -r` 后 `ls packages/` 必须没有它；上次 OLD3 留了构建残留目录导致 inventory 漂移）。
- 契约守卫 `tools/contract-guard/identifiers.json` 里还有 horon 的条目指旧包（11 条 immutable：`route.horon.prefix`、`data.horon.dir`、`data.horon.project-dir`、`storage.horon.theme`、`cockpit.page.horon`、`cockpit.page.horon-graph`、`cockpit.page.horon-settings`、`cockpit.page.horon-maintenance`、`skill.horon-cli`、`skill.horon-project`、`tool.horon`；mutable：`package.dsh-horon`、`skill-provider.horon`）。`value`/`match` 一字不改，只改 `source.file:line` 到 `modules/memory/**`（行号自己 `sed -n` 定位并核对；ME1/ME2/ME3 的 `worklog/*/BLOCKED.md` 里有已核过的一些落点）；`report.mjs` 重生成。
- 现役引用：`tools/design/install-targets.mjs` 的 `PROJECTS`（现只有 `packages/dsh-horon`——这文件是旧设计安装目标工具）、`tools/design/lib/contracts.mjs` / `baseline.mjs` / `discover.mjs` / `test/extract.test.mjs` 里的旧路径例子与白名单、`.github/workflows/release.yml`（注释与 `dsh-horon` 专属步骤：`skills/` 组装、`Read pinned Horon source` 等——发版现在只走 `dsh-harness`，按用户已定「不做市场条目、只走 GitHub Release」顺带把 npm/market 旧步骤清理或标 TODO）、`tools/agent/README.md` 示例路径、`libs/kernel/README.md`、`libs/ui/README.md`、`docs/dsh-0.3-compat.md`、`CODEOWNERS`、根 `README`/`AGENTS.md`（提及旧包清单）、`packages/dsh-harness/README.md`、`tools/harness-manifest/README.md`、`tools/mobile/check-mobile-runtime.mjs`。
- `tools/baseline/record.mjs`：删 `dsh-horon: 360` → 9 项，合计 1539 - 360 = **1179**；README 同步；`verify-baseline.json` 留主会话重录。`modules/memory` 的测试里若仍 import 旧包路径，改到模块自身（应该没有）。
- K13 已经只装 `dsh-harness`（12 页）；`check-isolated` 从模块清单推导行/页（7 行 → 不含旧包），删旧包后仍应过。
- 旧包 `test/host-smoke.mjs`、`scripts/*`、`horon-project/` 等：确认哪些还有现役用（`modules/memory` 已自带 `horon-project/`、`console_api.py`、`graph.py`、`web/`）；删旧包后若某工具找不到源，改到模块路径。

## 做什么

1. 删 `packages/dsh-horon`（先 `git rm -r`，再删磁盘残留图画目录），`pnpm-lock.yaml` 去 importer，`pnpm install --frozen-lockfile` exit 0。
2. 契约守卫 horon 条目 source → `modules/memory/**`（`value`/`match` 不动；mutable `package.dsh-horon` 按规则删或改、`skill-provider.horon` 改 source）；`report.mjs` 重生成；`contract-guard:verify` 不可变 0 失败。
3. 清全仓现役引用（上列）；旧包名只留在 `docs/plan/**`、历史文档与冻结标识值。
4. 改 `tools/baseline/record.mjs` 与 README 为 9 项 1179；不跑 `record.mjs` 重录 `verify-baseline.json`。
5. 验证：`ls packages/`；`mod-memory:verify` 383、`mod-context-domains` 134、`mod-archify` 238、`mod-distribution` 49、`mod-credentials` 143、`dsh-harness` 31、`kernel` 104、`ui` 13、`mod-shell` 84 全 exit 0（`nx run-many -t verify -p <九项>` 一次跑）；`manifest:check`、`dsh-harness:build`、`inventory --write && --check`、`eslint modules`、`deps`、设计三件、`tools:test`、`dsh-compat`、`mobile-runtime`、`contract-guard:verify` 全 exit 0；`pnpm agent:verify`（可能报 `verify-target-missing: dsh-horon` 直到主会话重录，如实写）；K13 `K13_PORT=13229` → 17 passed；`check-isolated` `HARNESS_CHECK_PORT=13230` → 50 PASS。
6. 反向验证：改坏一条 horon 契约 `match` → 守卫红；还原绿。

## 地界

只许改：`tools/contract-guard/**`、`tools/baseline/{record.mjs,README.md}`、`tools/design/**`、`tools/agent/README.md`、`tools/harness-manifest/**`、`tools/mobile/**`、`.github/workflows/**`、`libs/kernel/README.md`、`libs/ui/README.md`、`docs/dsh-0.3-compat.md`、`CODEOWNERS`、根 `README*`/`AGENTS.md`、`packages/dsh-harness/{README.md,tests/pages/**}`、`modules/memory/**`（只读优先，确需改路径才动并写清）、`pnpm-lock.yaml`、`docs/plan/worklog/me4/**`；`packages/dsh-horon/**` 是删除对象。`libs/kernel/src/**`、`packages/dsh-harness/test/*` 只读（要改写 BLOCKED）。

## 验收

1. `ls packages/` 无 `dsh-horon`；`pnpm install --frozen-lockfile` exit 0。
2. 九项 verify 全 exit 0、数字不降（见上）；`contract-guard:verify`、`manifest:check`、`build`、`inventory:check`、`eslint`、`deps`、设计三件、`tools:test`、`dsh-compat`、`mobile-runtime` 全 exit 0。
3. K13 17 passed、check-isolated 50 PASS（端口 13229/13230）；反向红→绿；端口/进程/临时目录清干净。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/me4/`。
