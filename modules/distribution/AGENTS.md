# modules/distribution —— 给接手这个模块的 agent

`Distribution`（分发）模块：旧包 `dsh-plugin-updater` 的合包版（旧包已在 OLD3 删除）——驾驶舱
「插件更新」页 + 宿主行 `harness-distribution`。先读 `../../AGENTS.md`、`../../modules/README.md`
与 `../../skills/harness/SKILL.md`。

## 这个模块只做一件事：自更新

- 受管清单只有本合包：`src/host/config.ts` 的 `DEFAULT_MANAGED = [SELF_ENTRY]`
  （`{ dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' }`）。
- **没有「不更新自己」规则**：旧包把自己排除在受管清单外，合包后删掉了这条规则与相关文案；
  更新自己就是它唯一的工作。旧 profile 的 `managed` 列表按迁移规则处理：非本包条目**忽略并 warn**，
  认得出的本包条目归一化成固定值（`config.ts` 的 `normalizeManaged`，注释里写清）。
- 更新只经 profile 的 `pluginManager.installBundle`，传**版本化 Release tarball URL**
  （`<pack>-<version>.tgz`），不走 npm；本地 `link:` / `file:` 安装永不覆盖。不自己写 profile。

## 边界

- 只许依赖 `type:shared`（`@dsh-harness/kernel` 等）；不许 import 旧插件包、别的模块或应用。
- 装配不写代码：宿主行与页面只登记在 `module.json`，由 `tools/harness-manifest/generate.mjs`
  写进三份装配产物。改完清单跑 `pnpm -s nx run dsh-harness:manifest:write`，用 `manifest:check` 验。
- 三层：`src/host/` 宿主、`src/client/` 浏览器、`src/shared/` 纯逻辑；host 不依赖 client，
  client 不依赖 host，shared 不依赖两侧（`distribution.module.test.mjs` 也断言了这一点）。
- 浏览器端没有自己的模块入口：页面由 `dsh-harness` 的浏览器入口按需拆成
  `client.PluginUpdaterPage.js` 块；模块没有 `install.ts`（不贡献非页面浏览器代码）。
  页面用 `@dsh-harness/ui-react` 的共享组件，tsdown 把两页共用的 ui-react 拆成同目录共享块
  `client.src.js`（页面块 `deps: ['./client.src.js']`，只 require 宿主模块表 + 这个兄弟块）。
  不引 kernel：文案仍用 `translate.ts`（见其头注释）。共享块在 3080 实测可用，记录在
  `docs/plan/design-system/PILOT.md`。
- 页面组件拿不到 props（页面宿主不传）：文案用 `translate.ts`（自实现的极简译者：读同一张
  `src/shared/messages.ts`，取词/插值/未知 key 规则同 kernel `createTranslator`；**不引 kernel**），
  安装走 Host 路由 `/api/plugin-updater/update`，没有旧包的 `remote.pluginManager`。
- 可重入：宿主 `apply` 与页面 effect 都可清理；页面不写模块级副作用。

## 对外标识（冻结，不能改）

| 标识 | 值 | 在哪 |
| --- | --- | --- |
| 行 id | `harness-distribution` | `module.json` `hostRows[].id` |
| 行名 | `dsh-harness/distribution` | `module.json` `hostRows[].subpath` |
| 状态路由 | `/api/plugin-updater/state`（GET/POST） | `src/shared/constants.ts` 的 `STATE_PATH` |
| 更新路由 | `/api/plugin-updater/update`（POST，本轮新增） | `src/shared/constants.ts` 的 `UPDATE_PATH` |
| 工具名与参数 | `plugin_updater` / `action`,`name`,`all`,`refresh` | `src/host/tool.ts` |
| 页面 key / 标签 / order | `plugin-updater` / 「插件更新」 / 40 | `module.json` `pages[0]` |
| 页面文案键 | `src/shared/messages.ts` 的 50 键（旧 48 + 新 2） | 页面内部键（不注册 locale；旧 `pluginUpdater` 命名空间不再存在，见 BLOCKED） |
| Release 资产命名 | `dsh-harness-<version>.tgz`、`dsh-harness.tgz`；标签 `dsh-harness-v<version>`、`dsh-harness-latest` | `config.ts` / `releases.ts` |

`pnpm -s nx run contract-guard:verify` 扫 `modules/**`；契约清单 `tools/contract-guard/identifiers.json`
的 3 条不可变 `source.file:line` 已在 OLD3 删旧包时改到 `modules/distribution/src/shared/constants.ts`
与 `modules/distribution/module.json`（`value` / `match` 不动）；孤儿 mutable 条目
`package.dsh-plugin-updater` 已按 mutable 规则删掉。迁移依据见 `docs/plan/worklog/ds1/BLOCKED.md` 第 4 节。

## 测试与验证

```bash
pnpm -s nx run mod-distribution:verify     # typecheck + test（test dependsOn dsh-harness:build）
pnpm -s nx run mod-distribution:lint:design
pnpm -s nx run dsh-harness:build
pnpm -s nx run dsh-harness:manifest:check
pnpm -s nx run contract-guard:verify
```

- `test/updater.test.mjs`、`state-http.test.mjs`、`update-actions.test.mjs`、`release-parse.test.mjs`：
  旧包 34 条行为里 31 条逐条重测（受管清单改成只有 `dsh-harness`）。
- `test/release-e2e.test.mjs`：本地 HTTP 假 Release 把「检查」与「安装」走通（下载、sha256 校验、
  写回临时安装目录），含 404 / 篡改的反向用例。
- `test/client-selfcheck.test.mjs`：客户端模块约束、文案键（恰好 50 = 48 + 2、旧 12 键已删）、
  视图/API 行为，以及 **node:vm 里真跑页面产物**（加载壳、首屏、共享块 `client.src.js` 的 require 表、
  样式注入与清理、5 分钟定时、可见性刷新、失败重试）。
- `test/pack.test.mjs`：构建产物（宿主行入口、页面块、exports、冻结标识）。
- 不启动 DSH、不连网络、不写 `~/.dsh`；假 Release 只绑 `127.0.0.1` 的随机端口。
- 驾驶舱整包页面测试（K13）只装 `dsh-harness`（旧插件包全删了），本模块页面随 harness 装配并已在
  12 页基线里（`page-catalog.mjs` 的 `plugin` 是 `dsh-harness`、`source` 是 `modules/distribution/module.json`）；
  隔离 DSH 实测见 `docs/plan/worklog/ds1/RESULT.md`。
