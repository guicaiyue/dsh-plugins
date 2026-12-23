# DS1 · 分发

工作树 `~/work/worktrees/dsh-plugins/ds1`，分支 `wp/ds1`，基于 `refactor/harness`。先读 `M2-RULES.md`。要起 DSH 时端口 **13206**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-ds1/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

「分发」模块（旧包 `packages/dsh-plugin-updater`，34 条测试）现在管八个旧插件。M2 收成一个装配包之后，它要削成**只做自更新**。DS1 把整包（宿主 + 页面 + `plugin_updater` 工具）搬进模块 `modules/distribution`，受管清单只留本包，删「不更新自己」规则，并用假 Release 地址把「检查」与「更新」两个动作走通。

## 现状（先读）

- `packages/dsh-plugin-updater/`：`index.js`（64 行）、`lib/{config,http,releases,strings,tool,updater,versions}.js`、`client/client.js`（747 行）、`locale/`、`test/`（6 文件 34 条：`client-selfcheck`、`pack`、`release-parse`、`state-http`、`update-actions`、`updater`）、`version.js`、`assets/`。
- 发版约定（根 `AGENTS.md` 规则 7）：Release 资产命名 `<pack>-<version>.tgz`（更新安装目标）与 `<pack>.tgz`（稳定别名）；`<包目录>-v<version>` 标签；市场条目文件名 `guicaiyue__dsh-plugins--packages-<包目录>.yml`。**DS1 不推标签、不发版**，只让代码按这套命名能查能更。
- 装配：`module.json` → `manifest:write` → `cordis.patch.yml`/`package.json`/`src/generated/modules.ts` → `dsh-harness:build`。
- 冻结面：路由 `/api/plugin-updater/state` 等（`tools/contract-guard/identifiers.json` 里 plugin-updater 的条目，只改 `source.file:line` 时写 BLOCKED）、页面 key `plugin-updater` 与标签「插件更新」、存储键、`plugin_updater` 工具名与参数、locale key、Release 资产命名。
- 旧包**本轮不删**，它的 34 条测试要继续过。

## 做什么

1. **建模块**：`modules/distribution`（id `distribution`；用 `pnpm -s nx g tools:add-module distribution` 起手，页面用 `pnpm -s nx g tools:add-page distribution plugin-updater` 之类，页面 key 要对上冻结值 `plugin-updater`、标签「插件更新」、order 照 `packages/dsh-harness/tests/pages/baseline.json` 里那一页）。
2. **搬宿主**：`index.js` + `lib/*` 改 TypeScript 进 `src/host/`（拆到单文件 ≤ 400 行，可用 `libs/kernel` 的用上）；工具 `plugin_updater` 注册照旧（工具名/参数/返回值冻结）。
3. **搬页面**：`client/client.js`（747 行）拆进 `src/client/`（单文件 ≤ 400 行，样式走设计系统 `.dsh-ds`/`.ds-*`，设计门禁 0 违规）。
4. **削范围**：受管清单（`lib/config.js` 的 `DEFAULT_MANAGED` 或等价物）改成**只有本包**（装配包 `dsh-harness`，对应仓库 `guicaiyue/dsh-plugins`、标签前缀 `<包目录>-v`）；删掉「不更新自己」那条规则与相关文案/分支；页面文案跟着改（现在写「管理其它插件」）。如果旧配置里还写着别的包名，按迁移规则要么忽略并 warn，要么映射到本包——二选一并写清。
5. **假 Release 实测**：在测试里起一个本地 HTTP 服务当 GitHub API/Release 下载源（不要真连网），让「检查更新」与「安装更新」两个动作走通：能解析最新版本、能下载 `dsh-harness-<version>.tgz`（或你定义的命名）、校验通过、写回安装目录（测试里写临时目录）。把这两个动作的实测日志贴进 RESULT。
6. **测试**：旧包 6 个测试文件的 34 条行为逐条在新实现上重测（断言强度只能升；旧包不动仍 34 条全过），另加更新/检查走通的集成测试。`mod-distribution:verify` 测试数要涨。
7. **隔离 DSH 实测**：只装 `dsh-harness`，确认「插件更新」页能开（来自模块清单）、`/api/plugin-updater/state` 可用、`plugin_updater` 工具在，控制台 0 error。不要同时装旧 `dsh-plugin-updater`。
8. **反向验证**：改坏资产命名或版本解析 → 对应测试红；还原绿。另把受管清单改回多包 → 你的新测试必须红（证明「只做自更新」被钉住）。

## 地界

只许改：`modules/distribution/**`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`（生成物）、`libs/dsh-api/{api-inventory.json,dsh-api.md}`（`inventory --write`）、`docs/plan/worklog/ds1/**`、`pnpm-lock.yaml`（确需加依赖才动）。`packages/dsh-plugin-updater/**` 只读；`tools/**`、`libs/kernel/**`、`libs/ui/**`、`packages/dsh-harness/test/*`、`tools/harness-manifest/test/*` 只读（要动写 BLOCKED）。

## 验收

1. `pnpm -s nx run mod-distribution:verify --skip-nx-cache` 退出码 0，测试数 > 0、0 失败 0 跳过。
2. 旧包 `dsh-plugin-updater:verify` 仍 34/0/0；其余四旧包 83/360/110/217 不变；`dsh-harness:verify` 30 条 exit 0（要改期望写 BLOCKED）。
3. `manifest:check`、`dsh-harness:build`、`inventory:check`、`eslint modules`、`deps`、设计三件、`contract-guard:verify` 全 exit 0。
4. `pnpm agent:verify` exit 0（9 包 1035；新模块由主会话合并后加进基线）。
5. 假 Release 检查与更新两动作走通的日志；隔离 DSH 实测；端口 13206 释放；反向验证红→绿两段。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/ds1/`。
