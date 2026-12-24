# N1 结果：Node 26.15.1 统一 + CI + 排序确定性 + Nx JSON 解析

提交：`wp/n1` 上 2 个提交（代码 `7510773`、工作记录见最后一个提交）。
工作树 `/home/xirizhi/work/worktrees/dsh-plugins/n1`，基于 `refactor/harness` 的 `efbfd7e`。没有 push、没有打标签、没碰主工作区与 `~/.dsh`。

## 改了什么

1. **Node 26.15.1 统一**：`.nvmrc` → `26.15.1`；根 `package.json`、`packages/dsh-harness/package.json` 的 `engines.node` → `>=26.15.1`；
   `tools/check-dsh-compat.mjs` 的 `REQUIRED_NODE_VERSIONS` 从 `['24.22.3','26.13.1']` 收成 `['26.15.1']`（`engines.dsh` 三档 DSH 版本检查原样保留）；
   `README.md:114`、`docs/dsh-0.3-compat.md:11/23` 同步，并写明「本仓只支持 Node 26.15.1+，Node 24 不再作为验收目标」。
   没动 Nx 版本（24.1.1）、没动移动端 workflow、没动 `packages/dsh-mobile-plugin` 的 `engines.node`（仍 `^24.22.3 || >=26.13.1`，接受 26.15.1）。
2. **CI**：`verify.yml`（job 名 `node 26.15.1`、`node-version: '26.15.1'`、Install 之后新增 `Install locked DSH runtime`）
   与 `release.yml`（`node-version: '26.15.1'`、在 `pnpm run verify` 之前同样一步）都执行
   `npm i -g @deepseek-ai/dsh@0.3.0-rc.1` → `DSH_BIN="$(command -v dsh)"` → `echo "DSH_BIN=$DSH_BIN" >> $GITHUB_ENV`。
3. **凭证自检默认 DSH_BIN**：`modules/credentials/test/credentials.self-check.test.mjs` 从写死开发机
   `/home/xirizhi/work/upstream/dsh/...` 改成「`DSH_BIN` → `K13_DSH_BIN` → PATH 上的 `dsh`」，并把 `dsh` 可执行文件解析成
   `@deepseek-ai/dsh/lib/bin.js`（认 npm 符号链接 / npm 全局垫片 / 包装脚本三种形态）；都找不到 → 抛错并提示
   `npm i -g @deepseek-ai/dsh@0.3.0-rc.1`，**不 skip**。
4. **排序确定性**：`modules/shell/src/client/cockpit/pages.ts` 两处 sort 抽成导出的 `comparePages`（`a.order - b.order || a.key.localeCompare(b.key)`），
   次键从随 locale 变的 `label` 换成 ASCII `key`；`modules/shell/test/shell.cockpit.test.mjs` 的
   `expectedKeys` / `expectedLabelsFor` 复用同一比较器；新增用例「order 30 的凭证库与 Horon 维护次序与语言环境无关」
   （真起 `node` 子进程分别用 `LANG/LC_ALL=C.UTF-8`、`zh_CN.UTF-8`、`en_US.UTF-8` 跑同一比较器）。
   12 页顺序与 `packages/dsh-harness/tests/pages/baseline.json` 一致（`credentials-vaultwarden` 在 `horon-maintenance` 前）。
5. **Nx JSON 解析**：`tools/agent/lib/verify.mjs` 的 `projectsWithVerifyTarget()` / `affectedProjects()` 改成
   `nx show projects … --json` + 新导出的 `parseProjectList()`（JSON 字符串数组优先、逐行项目名兜底、坏输出返回 `null` 红灯语义不变）；
   新增 `tools/agent/test/verify.test.mjs`（单行 JSON、多行 JSON、逐行、空数组、坏 JSON/非字符串数组/混入 JSON 片段 → null）。

## 验收（实际命令与输出）

| # | 命令 | 输出 |
| - | ---- | ---- |
| 1 | `node -v`；`pnpm exec node -v` | `v26.15.1`；`v26.15.1` |
| 1 | `grep -rn "24" .nvmrc .github/workflows/{verify,release}.yml` | 无匹配（exit 1）；`node-version: '26.15.1'` 两处 |
| 2 | `LANG=C.UTF-8 pnpm -s nx run mod-shell:verify --skip-nx-cache` | tests 85 / pass 85 / fail 0 |
| 2 | `LANG=zh_CN.UTF-8 pnpm -s nx run mod-shell:verify --skip-nx-cache` | tests 85 / pass 85 / fail 0（84→85 是新增那条跨语言用例） |
| 3 | `pnpm -s nx run workspace-tools:dsh-compat` | `DSH compatibility check ok: 6 packages accept 0.3.0-rc.1/rc.3/rc.4; 739 files, 0 unguarded`，exit 0 |
| 3 | `pnpm -s nx run tools:test` | 22 / pass 22 / fail 0，exit 0 |
| 3 | `pnpm -s nx run agent:test` | 31 / pass 31 / fail 0，exit 0（原 26） |
| 3 | `pnpm agent:verify` | `7/7 道门禁通过；9 个包 1200 个测试（fail=0, skipped=0）` |
| 3 | `CODEX_THREAD_ID=1 pnpm agent:verify` | 同上 `7/7`，`nx-verify exit=0 · 9 个包 · 1200 tests`（改动前同环境 9 包全判「没有 verify target」） |
| 4 | `LANG=C.UTF-8 pnpm -s nx run-many -t verify -p kernel,dsh-harness,ui,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials --skip-nx-cache` | exit 0；kernel 104、dsh-harness 35、ui 13、mod-shell 85、mod-context-domains 134、mod-archify 240、mod-distribution 50、mod-memory 393、mod-credentials 146，合计 **1200/0/0** |
| 4 | 干净副本 `/home/xirizhi/work/tmp/2026-12-23/iso-n1/clean/dsh-plugins`（`git clone --branch wp/n1`，HEAD `7510773`，`pnpm install --frozen-lockfile --offline`）里 `LANG=C.UTF-8 pnpm run verify` | 第 3 次 **exit 0**：`Successfully ran targets verify, lint:design for 18 projects and 29 tasks`；设计三件 `基线 0 条无变化`、`对比度 66/66`。前两次 exit 1 只有 `dsh-mobile-plugin:verify`（既有 flake，见下） |
| 5 | `docs/plan/worklog/n1/ci-simulate.sh`（隔离 npm prefix 装 DSH + DSH_BIN 导出 + 凭证自检 + `pnpm run verify`） | 见下「CI 步骤模拟」 |

### 反向验证（红 → 绿）

- **engines.node 判据真生效**：把 `packages/dsh-harness` 的 `engines.node` 改成 `^24.22.3 <26` →
  `dsh-harness: engines.node "^24.22.3 <26" does not accept Node 26.15.1`，exit 1；改回 `>=26.15.1` → exit 0。
- **engines.dsh 检查没被破坏**：把 `engines.dsh` 改成 `^0.2.0` → 三条 `does not accept DSH 0.3.0-rc.1/rc.3/rc.4`，exit 1；还原 → exit 0。
- **Nx 解析红→绿**（同一份真实 Nx 输出，改动前/改动后代码并列跑）：
  `CODEX_THREAD_ID=1` 下 `改动前（按行拆）: 1 个元素 首个="[\"dsh-mobile-plugin\",…` / `改动后（--json + JSON.parse）: 18 个元素 含 mod-shell=true`；
  普通环境下两者都 18 个元素（兜底形态仍可用）。
- **凭证自检缺 DSH 时明确失败**：`env -u DSH_BIN -u K13_DSH_BIN PATH=/nonexistent node --test modules/credentials/test/credentials.self-check.test.mjs`
  → `Error: 找不到 DSH 运行时（PATH 上没有 dsh）：请先 npm i -g @deepseek-ai/dsh@0.3.0-rc.1…本用例是凭证门面的关键自检，缺依赖时明确失败、不许 skip。`，`ℹ fail 1`（exit 1，没有被 skip 掉）；
  正常环境（不设 DSH_BIN，走 PATH 上的 `dsh` 包装脚本解析）→ `ℹ tests 6 / pass 6 / fail 0`。
- **排序旧实现会红**：改动前 `LANG=C.UTF-8` 下 `mod-shell:test` 82/84（`shell-C.UTF-8.log` 的 `Credential vault` ↔ `Horon maintenance` 互换）；
  改动后 C/zh/en 三种 locale 都是 85/85，新增用例直接断言 order 30 两页次序跨 locale 一致。

### CI 步骤模拟（`docs/plan/worklog/n1/ci-simulate.sh`，在干净副本里跑）

```
== 1. Node 版本（.nvmrc / 两个 workflow / node -v / pnpm exec node -v）
.nvmrc=26.15.1 verify.yml=26.15.1 release.yml=26.15.1 node -v=v26.15.1 pnpm-exec-node=v26.15.1
== 2. workflow 里的 DSH 安装与 DSH_BIN 导出（与文件逐字核对）
两个 workflow 都是 npm i -g @deepseek-ai/dsh@0.3.0-rc.1 + DSH_BIN=$(command -v dsh) → $GITHUB_ENV
== 3. 模拟 runner：隔离 npm prefix 里的锁定 DSH（等价于 CI 的 npm i -g）
DSH_BIN=/home/xirizhi/work/tmp/2026-12-23/iso-n1/npm-global/bin/dsh -> …/@deepseek-ai/dsh/lib/bin.js
DSH 版本 0.3.0-rc.1
== 4. 凭证自检用导出的 DSH_BIN 跑
✔ 自检读的是 DSH 运行时自带那份声明（同版本、不是 node_modules 顶层 hoist）
ℹ tests 6 / pass 6 / fail 0 / skipped 0
== 5. pnpm run verify（LANG=C.UTF-8）：见上表第 4 行的干净副本结果
```

说明：本机不能真跑 GitHub runner，也不能全局安装，所以 `npm i -g @deepseek-ai/dsh@0.3.0-rc.1` 用
`npm i -g --prefix /home/xirizhi/work/tmp/2026-12-23/iso-n1/npm-global`（隔离 prefix）等价复现，
`command -v dsh` 得到 `…/bin/dsh`（符号链接）→ 自检解析到 `…/lib/node_modules/@deepseek-ai/dsh/lib/bin.js`，
与 CI 上 `npm i -g` 的布局一致。`npm view @deepseek-ai/dsh@0.3.0-rc.1 version` → `0.3.0-rc.1`（该版本在 npm 上确实存在）。

### 只读 workflow 现状（未改，按要求列出）

- `release-app.yml:109` `node-version: '24'`
- `extension-registry-label.yml:32`、`extension-registry-scan.yml:27`、`model-meta-sync.yml:32` `node-version: '24'`
- 以上四个按任务书「只读」未动；`release-app.yml` 另有 `engine.node.version` 来自 `apps/mobile/runtime/engine.json`（移动端内嵌 runtime，同样未动）。

## 地界外但必要的改动（披露）

- `packages/dsh-harness/test/entry.test.mjs`（5 行：1 处排序表达式 + 注释）：「双来源」用例的期望顺序同样用
  `label.localeCompare` 当次键，`pages.ts` 换成 key 次键后它与实现不一致（`legacy-plugin` 与 `plugin-updater` 都是 order 40）。
  改成同一比较器口径（`order` → `key`），断言强度不变（仍是逐个 key 的 `deepEqual`）。不修它九项 verify 会红。
- `modules/shell/test/shell.cockpit.test.mjs` 里两条既有期望也随之更新：坏形状清单的同 order 2 页由 `['second','beta']` 变
  `['beta','second']`（按 key），`pageLabel` 用例的 `[['fine','正常'],['boom','boom']]` 变 `[['boom','boom'],['fine','正常']]` —— 后者原本只在 zh_CN 下绿，
  正是这次要消除的 locale 依赖；断言条数与强度没减。
- 未改：`modules/shell/README.md:22` 仍写「同 order 按标签」（N1 地界外），见 BLOCKED.md。

## 已知 flake（不是 N1 引入）

干净副本里 `pnpm run verify` 前两次 exit 1，失败任务只有 `dsh-mobile-plugin:verify`：
`test/mirror-tick-budget.test.cjs:306`「冷轮转转完一圈后，内容没变的会话不再整份重读」（两次分别红在 320/322 行断言），
以及 `test/feedback-watch.test.cjs:82`（时间间隔断言）。用**基线提交 `efbfd7e`** 的干净副本独跑该文件 3 次：24 tests 里
`23/1`、`23/1`、`24/0` —— 基线同样红，与 N1 改动无关（根 README:108 已记这条 flake）。第三次完整 `pnpm run verify` 里
Nx 自己标记 `dsh-mobile-plugin:verify` 为 flaky task 后通过，全仓 exit 0 无失败任务。

## 收尾检查

- 提交：`7510773`（代码 + 第一版 PROGRESS）；工作记录另一次提交。
- `git status --porcelain | wc -l` → 下文「最终状态」（提交后为 0）。
- `ss -ltnp` 13260–13263：无监听（本次没起任何 DSH；验收只跑测试与 `pnpm run verify`）。
- 起的进程：无；`pgrep -af iso-n1` → 无。临时目录 `/home/xirizhi/work/tmp/2026-12-23/iso-n1/{npm-global,clean,clean-base}` 跑完删除。
- 基线：`mod-shell` 84 → 85（新增跨语言用例），`tools/baseline/verify-baseline.json` 归主会话，未改，`agent:verify` 报「基线可更新」但通过。
