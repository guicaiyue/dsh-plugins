# K10 检查报告

**总判断：要加限定条件（检查机制本身站得住，但清单覆盖不完整，且任务书转述的数字说法对不上）。**

限定条件（逐条见正文）：

1. 清单漏了真实的对外持久化标识：`horon:theme`（`packages/dsh-horon/web/theme.js:9`）、archify 生成物的 4 个 localStorage 键（`.../skills/archify/assets/template.html:26/7136/9386/9387`）、`$DSH_HOME/.credentials.yaml`（`packages/dsh-credentials-vaultwarden/lib/config.js:109`）、`docs/horon` 项目知识目录（`packages/dsh-horon/project.js:11`）。不补这些，M2 搬对应模块时守卫兜不住。
2. 数据路径条目的 `match` 只校验文件名/路径段，不校验 `$DSH_HOME` / `~` 基址；`value` 与 `match` 脱钩（改 `value` 仍绿）；前缀条目只校验前缀至少出现一处，不校验子路由是否都还挂在下面。三种都在副本里实测为绿。
3. `preset.*` 的 `source` 指向 `config.ts:64-65` 的默认值，权威定义在 `cordis.patch.yml:21/75`；`route.credentials-vaultwarden.prefix` 的 `source` 是 `STATE_PATH`（前缀无独立常量）。不是碰巧出现，但改 yml 定义而保留默认值时守卫不会红。
4. 数字口径：清单实际是 **不可变 34（含 10 个 cockpit.page key）+ 允许变 14 = 48**；K10「已知的标识」逐项数是 24 个具体值（6 路由 + 5 数据 + 4 localStorage + 1 侧栏 + 4 skill + 2 工具 + 2 preset），加上 10 个 cockpit.page key 正好 34。转述的「33 个已知值 + 10 个 cockpit.page key」与清单对不上；开发自己的 `PROGRESS.md` 写 34+14=48 是对的。
5. 报告质量小瑕疵：`PROGRESS.md:22` 贴的检查输出还是返修前的「扫描根 packages」，当前实际是「扫描根 packages, modules, libs（不存在的根跳过: modules, libs）」；`tools/contract-guard/README.md:36` 的 identifiers.json 示例 `extensions` 与实际不一致；`skill.dsh-design` 的 verification 写「provider 注册见 index.js:46」，实际 `registerProvider` 在 `index.js:67`（46 行是 `skill.name ?? 'dsh-design'` 的兜底）。

检查方式：本报告所有"我跑的输出"都来自 `bash check/run-check.sh`，完整输出在 `check/last-run.txt`（运行退出码 0，断言 PASS 50 / FAIL 0）。开发的文件一个字节没改（`git diff --stat` 为空，`git status --porcelain` 只有本报告与 `check/`）。

---

## 一、每个包都要做的三件事

### 1. 读脚本找假检查

**结论：`check.mjs` / `report.mjs` 的判定是真检查，没有 `|| true`、没有 skip/todo、没有把期望值写死；但 `check.mjs` 只按 `match` 判、不校验 `value`，数据路径与前缀条目的 `match` 比 `value` 松（弱点见下方）。**

- `check.mjs`（147 行）
  - 真实行为：`loadManifest()` 读 `identifiers.json`；对每条不可变条目①打开 `source.file` 取 `source.line` 那一行、用 `entry.match` 正则匹配；②全仓扫描 `scan.roots`（扩展名 + `SKILL.md`，跳过 `excludeDirs` / `excludeFiles`），`findOccurrences(regex)` 至少 1 处。任一不满足 → 打印 `FAIL`/`MISSING` 并 `process.exit(1)`。不是「只看文件存在」：R6 行号漂移、R1 改字面量都会红（见下）。
  - 无 `|| true`；无 skip/todo；唯一 `process.exit(0)` 不在 `check.mjs` 里；`findOccurrences` 的 `limit=5` 只影响打印 `扫描命中 ≥5 处`，不影响判定。
  - 判定期望来自 `identifiers.json`，脚本本身只写死了 `schemaVersion === 1` 的格式要求；没有写死某条标识的期望值。
  - 弱点（实测，不是假绿而是覆盖不足）：
    - 只按 `match` 判，从不校对 `value`。副本里把 `route.left-panel.state` 的 `value` 改成 `/api/left-panel/state-WRONG`（`match` 不动），`check.mjs` 仍 `exit=0`，重生成的报告第 17 行写成 `state-WRONG`。
    - `data.left-panel.file` 的 `match` 只含 `'left-panel.json'`；把 `join(homeDir, 'left-panel.json')` 改成 `join('/tmp', 'left-panel.json')`，`exit=0`（V1）。`data.horon.dir` 把 `os.homedir()` 改成 `os.tmpdir()` 也 `exit=0`（V2）。
    - `route.credentials-vaultwarden.prefix` 只校验前缀子串出现：把 5 条 `.../credentials*` 路由改到 `/api/other-cv/...`，`STATE_PATH` 等仍保留前缀，`exit=0`（V4）。
    - 全仓扫描会把注释算作命中：R2a 删掉代码里两处 `/api/left-panel/state` 但保留 `packages/dsh-leftpanel/cordis.patch.yml:5` 的注释，扫描仍是 1 处命中；靠"声明行"检查才红。声明行才是闸门，当前 48 条声明行都不是注释，所以没有假绿；但「至少 1 处命中」不等于「源码有真实使用」。
    - 行正则不是语法检查：如果声明行尾部注释里保留旧字面量，声明行仍会匹配（当前 48 条都没这种情况）。
- `report.mjs`（93 行）
  - `--check` 逐字节比较渲染文本与 `docs/contracts/external-identifiers.md`，不一致 `exit=1`；`--stdout` 只打印；无参数才写文件。P1 手改 md → exit 1，P3 改清单不重生成 → exit 1，P4 生成后 `--check` → exit 0（见下）。无吞错。
  - 报告是渲染生成，不是手写第二份；表格 34+14=48 行。
- `lib.mjs`（107 行）
  - `validateManifest()` 校验：顶层对象、`schemaVersion===1`、`scan` 非空数组、两组必须是数组、`id/value/kind/why/verification/match` 非空字符串、`immutable` 与所在组一致、`source` 形状（`file` 非空 + `line>=1` 整数）、`id` 跨组唯一、`match` 可编译。坏清单会抛错并非 0 退出（`loadManifest` 里 `JSON.parse` 的 catch 只包错误信息，不吞错）。
  - 未校验：`value` 与 `match` 的对应、`value` 是否出现在源码、`source.file` 是否存在（后一项由 `check.mjs` 的 `checkDeclaredSource` 报）。
- `project.json` / `package.json`
  - 独立 Nx 项目；`package.json` 无 `dependencies`，脚本 `import` 只有 `node:fs` / `node:path` / `node:url` 和本地 `./lib.mjs`（`rg '^import'` 结果）。
  - `verify` = `node tools/contract-guard/check.mjs && node tools/contract-guard/report.mjs --check`；串联，前一个失败就不会跑后一个（整体仍失败）。
  - `cache: false`；连跑两次 `pnpm -s nx run contract-guard:verify` 都是 `Cache: 0/1 hit (0%)`，不靠缓存假装通过。
  - `pnpm-workspace.yaml` 只含 `packages/*`、`apps/*`，`tools/contract-guard` 不在 workspace 里。
- 没有测试框架、没有 `assert.ok` 这类宽松断言；全是脚本硬判定。

### 2. 对照 K10 任务书验收

| 验收 | 开发贴的证据 | 我的复核 | 结论 |
| --- | --- | --- | --- |
| 1. `pnpm -s nx run contract-guard:verify` 退出码 0；输出里每条标识都有来源位置 | PROGRESS 贴了 `check.mjs` 输出和 nx 成功（但 `... 34 条 OK ...` 是省略的） | 重跑；34 条 `OK` 行每条都带 `@ file:line`（`grep -c '^OK '` = 34） | 成立 |
| 2. 每条能在源码找到，`file:line` 与源码一致（抽查五条，贴出来） | PROGRESS 只有一行勾选「抽查 5 条 `file:line` 与源码一致」，**没有贴出那 5 条** | 用 `check/verify-sources.mjs` 核了全部 48 条：`共 48 条，声明行不匹配 0 条`；下面贴 12 条 | 成立，但开发证据本身不完整（我补跑） |
| 3. 反向验证红→绿两段 | PROGRESS 贴了 archify 的 red/green 摘要 | 副本重跑：R1b 改 archify → exit 1；R1 改 `/dsh-horon` → exit 1；R2 删光 `/api/left-panel/state` → exit 1；还原都 exit 0 | 成立 |
| 4. `node tools/contract-guard/report.mjs` 生成 md，和 `identifiers.json` 条数一致 | PROGRESS 贴了生成输出 `不可变 34 + 允许变更 14 = 48 条` | 副本 P4 生成 exit 0，表格行数 48 = 34+14；P1 手改 md → `--check` exit 1 | 成立 |

**验收 1 的原始输出节选**（`check/last-run.txt`）：

```text
$ pnpm -s nx run contract-guard:verify
OK   route.left-panel.state  [http-route]  /api/left-panel/state  @ packages/dsh-leftpanel/index.js:36  (扫描命中 3 处)
...
OK   preset.archify-projects-ask  [agent-preset-id]  archify-projects-ask  @ packages/dsh-archify-projects/src/host/config.ts:65  (扫描命中 1 处)

MUTABLE package.dsh-leftpanel  [npm-package-name]  @xirizhi/dsh-leftpanel  @ packages/dsh-leftpanel/package.json:2  (来源已核对)
...
contract-guard: 不可变 34 条（失败 0 条），允许变更 14 条（不参与失败判定）。
contract-guard: PASS
report.mjs: docs/contracts/external-identifiers.md 已同步（不可变 34 + 允许变更 14 = 48 条）

 NX   Successfully ran target verify for project contract-guard
  Cache:             0/1 hit (0%)
```

**验收 2 抽查（12 条，实际行内容；全部 48 条见 `check/last-run.txt` 第 1 节）**：

| 条目 | `file:line` | 源码实际行 |
| --- | --- | --- |
| `route.left-panel.state` | `packages/dsh-leftpanel/index.js:36` | `export const STATE_PATH = '/api/left-panel/state'` |
| `route.context-domains.prefix` | `packages/dsh-context-domains/lib/http.js:15` | `const PREFIX = '/context-domains/api'` |
| `route.horon.prefix` | `packages/dsh-horon/index.js:34` | `const ROUTE = '/dsh-horon'` |
| `route.archify.prefix` | `packages/dsh-archify-projects/src/shared/protocol.ts:19` | `export const ROUTE_PREFIX = '/dsh-archify-projects'` |
| `route.credentials-vaultwarden.prefix` | `packages/dsh-credentials-vaultwarden/lib/http.js:24` | `export const STATE_PATH = '/api/credentials-vaultwarden/state'`（前缀是子串，见弱点） |
| `data.left-panel.file` | `packages/dsh-leftpanel/index.js:128` | `const file = join(homeDir, 'left-panel.json')` |
| `data.horon.dir` | `packages/dsh-horon/paths.js:18` | `return path.join(os.homedir(), '.horon')` |
| `storage.cockpit.active` | `packages/dsh-cockpit/client.js:28` | `const ACTIVE_KEY = 'dsh-cockpit:active'` |
| `cockpit.page.horon-graph` | `packages/dsh-horon/client.js:3132` | `key: 'horon-graph',` |
| `skill.dsh-design` | `packages/dsh-design-system/skills/dsh-design/SKILL.md:2` | `name: dsh-design` |
| `tool.horon` | `packages/dsh-horon/harness.js:306` | `name: 'horon',` |
| `preset.archify-projects` | `packages/dsh-archify-projects/src/host/config.ts:64` | `const presetId = readString(raw?.presetId, 'archify-projects', 'presetId', warnings)` |

---

## 二、K10 七条探测

### 1. 漏项

**结论：路由前缀 6/6、页面 key 10/10、侧栏 panel id 1/1、8 包内对外 skill 名 4/4（`horon-cli` 在代码里注册、无仓库内 SKILL.md）、工具名 2/2、preset 2/2 都没漏；漏的是 1 个已发布的 localStorage 键、archify 生成物里的 4 个 localStorage 键、1 个 legacy 数据路径、1 个项目知识目录。**

源码搜索输出（`node check/probe-gaps.mjs`，原文节选）：

```text
NOT-LISTED  horon:theme  [localstorage-key]  @ packages/dsh-horon/web/theme.js:9  源码行命中
NOT-LISTED  archify-theme  [localstorage-key (生成物)]  @ packages/dsh-archify-projects/skills/archify/assets/template.html:26  源码行命中
NOT-LISTED  archify-motion  [localstorage-key (生成物)]  @ packages/dsh-archify-projects/skills/archify/assets/template.html:7136  源码行命中
NOT-LISTED  archify-rail-collapsed  [localstorage-key (生成物)]  @ packages/dsh-archify-projects/skills/archify/assets/template.html:9386  源码行命中
NOT-LISTED  archify-rail-placement  [localstorage-key (生成物)]  @ packages/dsh-archify-projects/skills/archify/assets/template.html:9387  源码行命中
NOT-LISTED  $DSH_HOME/.credentials.yaml  [data-path (legacy 只读)]  @ packages/dsh-credentials-vaultwarden/lib/config.js:109  源码行命中
NOT-LISTED  docs/horon  [user-repo data dir]  @ packages/dsh-horon/project.js:11  源码行命中
NOT-LISTED  ~/horon  [boundary: 上游仓库默认位置]  @ packages/dsh-horon/harness.js:44  源码行命中
NOT-LISTED  ~/horon  [boundary: 上游仓库默认位置]  @ packages/dsh-horon/local.js:70  源码行命中
NOT-LISTED  $DSH_HOME/skills  [boundary: DSH skill 根]  @ packages/dsh-context-domains/lib/skills.js:16  源码行命中
NOT-LISTED  ~/.agents/skills  [boundary: agent skill 根]  @ packages/dsh-context-domains/lib/skills.js:17  源码行命中
```

localStorage 键全量搜索（`localStorage.*('…')` + `*_KEY = '…'`，覆盖 `packages/` 排除 test/docs/node_modules/dist）：

```text
NOT-LISTED  "archify-motion"  6 处  例: .../skills/archify/assets/template.html:7136
NOT-LISTED  "archify-rail-collapsed"  6 处
NOT-LISTED  "archify-rail-placement"  6 处
NOT-LISTED  "archify-theme"  12 处
LISTED  "dsh-cockpit:active"  1 处  例: packages/dsh-cockpit/client.js:28
LISTED  "dsh-design-system:design"  3 处  例: packages/dsh-design-system/src/client.js:20
LISTED  "dsh-leftpanel:collection"  1 处
LISTED  "dsh-leftpanel:hidden"  1 处
NOT-LISTED  "dsh-mobile-plugin.feedback.deviceId"  1 处（移动插件，见下）
NOT-LISTED  "horon:theme"  1 处  例: packages/dsh-horon/web/theme.js:9
```

逐条判断：

- **`horon:theme`（`packages/dsh-horon/web/theme.js:9`，`const DARK_KEY = 'horon:theme'`）**：Horon 控制台页的深/浅色偏好键，和已列为不可变的 `dsh-design-system:design`（同文件 8 行）同类；`web/` 随包发布（`package.json` 的 `files` 含 `web`）。应补进不可变组，否则改键用户已选深浅色重置。
- **archify 生成物的 4 个键**（`skills/archify/assets/template.html`）：用户在生成的独立 HTML 图产物里的主题/动效/侧栏偏好。影响面比前一个小（旧产物自带模板，只有新生成产物的偏好会断），但仍是浏览器持久化键；建议至少进 `mutable` 或写明「不纳入」。
- **`$DSH_HOME/.credentials.yaml`（`packages/dsh-credentials-vaultwarden/lib/config.js:109`）**：旧凭证文件只读回退（迁移前用）；清单只列了 `$DSH_HOME/state/credentials-vaultwarden/`。它归 DSH 内置约定，但插件路径改了会断旧数据导入；建议进不可变并注明 legacy。
- **`docs/horon`（`packages/dsh-horon/project.js:11`，`DEFAULT_PROJECT_DIR = 'docs/horon'`）**：`horon-project` skill 写进用户仓库的项目知识目录（`project.js` 的 `resolveWorkspace` / `index.md`，`horon-project/SKILL.md:54-55` 用 `{{HORON_PROJECT_DIR}}`）。改默认值会让已有项目知识失联（可配置 `projectDir` 覆盖，但默认值是契约）。不在任务书七类硬清单里，但属于"变了用户已有数据就断"的典型，建议补录。
- 边界项（不算七类硬要求，可接受但建议记一笔）：`~/horon`（Horon 仓库默认位置，`harness.js:44`、`local.js:70`；可配置 `root`）、`$DSH_HOME/skills` 与 `~/.agents/skills`（`context-domains/lib/skills.js:16-17` 的 skill 根，不是插件自有数据）。
- 仓库内 `.dsh/skills/cdx-{check,release,task}` 是 context-domains 的开发期 skill（不在 `package.json` `files` 里，不进 npm 包），未列入清单合理；但 `probe-gaps` 会把它印成 `NOT-LISTED`，别误读成漏项。

**移动插件单独一组**（`packages/dsh-mobile-plugin` 要搬走，清单本就不含它，代码里确实有一批对外标识）：

```text
FOUND  /api/mobile/v1  @ packages/dsh-mobile-plugin/scripts/lib/mobile-route-table.mjs:13
FOUND  /api/relay  @ packages/dsh-mobile-plugin/lib/mobile/third-party-extensions.js:105
FOUND  $DSH_HOME/relay.json  @ packages/remote-engine/shared/paths.cjs:21
FOUND  $DSH_HOME/storages/mobile-plugin/remote-computers.json  @ packages/remote-engine/store.cjs:23
FOUND  dsh-mobile-plugin.feedback.deviceId  @ packages/dsh-mobile-plugin/lib/client.js:187
FOUND  settings.section id mobile  @ packages/dsh-mobile-plugin/lib/client.js:3158
FOUND  dsh-mobile-kb skill  @ .../config/agent-presets/standard/skills/dsh-mobile-kb/SKILL.md:2
FOUND  skill-authoring skill  @ .../config/agent-presets/standard/skills/skill-authoring/SKILL.md:2
FOUND  preset standard  @ packages/dsh-mobile-plugin/config/agent-presets/standard/preset.yml:1
```

扫描根是 `packages/`，当前 757 个语料文件里 388 个来自 `packages/dsh-mobile-plugin`（`probe-counts` 的目录统计；另有 `protocol` 40、`test-fixtures` 24、`remote-engine` 20、`devtools` 4 个非 8 插件文件）。清单不含 mobile 标识。注意：mobile 搬走后要么给 mobile 单独一份清单，要么明确扫描根怎么收口，否则 `packages/` 里的 mobile 标识不会被这份清单兜底。

### 2. 分类对不对

**结论：34 条不可变没有"其实会变"的，14 条允许变没有"其实不能变"的；分类站得住。**

- 不可变组构成：`http-route` 2 + `http-route-prefix` 4 + `data-path` 1 + `data-dir` 4 + `localstorage-key` 4 + `cockpit-page-key` 10 + `sidebar-panel-id` 1 + `skill-name` 4 + `tool-name` 2 + `agent-preset-id` 2 = 34。逐种类对照任务书给的"会变的"（包名、patch 行 id、client 模块 id、Release 标签、市场条目名）：这 34 条里没有它们。
- 允许变组构成：8 个 npm 包名（合包会换）、2 个 DOM 属性（`data-dsh-leftpanel-hidden`、`data-dsh-design-system`，内部 CSS 钩子）、2 个 settings id（`left-panel`、`dsh-design-theme`，UI 内部）、2 个 skill provider 名（`dsh-horon`、`dsh-design-system`，内部寻址）。都没有用户持久化直接依赖。
- 容易看错的几条已单独核对：`cockpit.page.horon`（value `dsh-horon`）与 `cockpit.page.archify-projects`（value `archify-projects`）值恰好等于包名/preset 名的一部分，但它们的种类是 `cockpit-page-key`、被 `dsh-cockpit:active` 持久化，所以不可变正确，包名本身在允许变组；`skill-provider.horon` 的 `dsh-horon` 是 provider 名、不是页面 key，归允许变正确。
- 实测：副本里改 `dsh-cockpit` 包名（R5），`check.mjs` 仍 `exit=0`，输出 `MUTABLE package.dsh-cockpit ... (允许变更/来源已移动: …)`；允许变组确实不参与失败判定。

### 3. 来源是否真声明

**结论：48/48 声明行都匹配且都是声明，不是碰巧出现；其中 `preset.*` 的来源是"默认值"、`route.credentials-vaultwarden.prefix` 的来源是"路由子串"，偏弱但不假。**

- `check/verify-sources.mjs` 结果：`verify-sources: 共 48 条，声明行不匹配 0 条`（逐条把声明行原文打出来了，见 `check/last-run.txt` 第 1 节）。
- 抽查的 12 条见上表；另外核了每条 `verification` 里引用的大多数行号：
  - `docs/dsh-0.3-compat.md` 的第 26-32 行（context-domains/horon/archify/left-panel/plugin-updater/credentials 的运行时证据）都对得上。
  - `data.left-panel.file` 的 `index.js:225-231`、`data.context-domains.dir` 的 `paths.js:16-18`、`data.archify.dir` 的 `config.ts:131-137`、`data.horon.dir` 的 `paths.js:18-19`、`data.credentials...` 的 `test/config.test.mjs:183-184` 都对得上。
- 偏弱的两类：
  - `preset.archify-projects` / `preset.archify-projects-ask` 的 `source` 是 `src/host/config.ts:64-65` 的 `readString(raw?.presetId, 'archify-projects', ...)` 默认值；preset 的权威定义在 `cordis.patch.yml:21`（`id: archify-projects`）和 `cordis.patch.yml:75`（`id: archify-projects-ask`）。如果有人改 yml 里的 preset id 但保留 config 默认值，守卫不会红（反之若改默认值会红）。建议把 source 改到 yml 行或加第二来源。
  - `route.credentials-vaultwarden.prefix` 的 `source` 是 `lib/http.js:24` 的 `STATE_PATH = '/api/credentials-vaultwarden/state'`；前缀本身没有独立常量，是 8 条路由的公共子串。它确实声明了该前缀的一个使用，但不是"前缀常量"；且如 V4 所示，其它子路由改走不会红。
- `verification` 里两处行号不准（不影响 source 判定）：`skill.dsh-design` 写 `index.js:46`，实际 `registerProvider` 在 `packages/dsh-design-system/index.js:67`（46 行是 `name: skill.name ?? 'dsh-design'`）；`skill.horon-cli` 写「skill provider 注册见 `index.js:970-980`」，实际 `registerProvider` 在 `index.js:1008`（970-980 是 candidate 的名字行）。

### 4. 守卫真会失败吗

**结论：会。改声明字面量、删光全部出现处、行号漂移都红；只改注释/文档仍绿；注释不能单独救声明（声明行仍会红），但注释会被"全仓扫描"算作命中。另有三个实测的绿（V1/V2/V4）属于断言比 value 松，已列为限定条件。**

副本实测（`node check/probe-copy.mjs`，原文节选）：

```text
### R1 改 packages/dsh-horon/index.js:34 的 /dsh-horon -> /dsh-horon-v2
  改后行: const ROUTE = '/dsh-horon-v2'
  exit=1
FAIL route.horon.prefix  [http-route-prefix]  /dsh-horon  @ packages/dsh-horon/index.js:34
     - 声明行 packages/dsh-horon/index.js:34 不含 /(?<![A-Za-z0-9_-])/dsh-horon(?![A-Za-z0-9_-])/（实际: const ROUTE = '/dsh-horon-v2'）
  [PASS] 只靠声明行失败（注释仍在，不出「0 处匹配」）
  [PASS] R1 -> 还原后 exit=0

### R1b 复现开发的反向验证：archify protocol.ts:19 改 /dsh-archify-projects -> -v2
  exit=1
FAIL route.archify.prefix ... - 全仓源码扫描 0 处匹配 /(?<![A-Za-z0-9_-])/dsh-archify-projects(?![A-Za-z0-9_-])/
- MISSING route.archify.prefix (/dsh-archify-projects) @ packages/dsh-archify-projects/src/shared/protocol.ts:19: …
  [PASS] R1b -> 还原后 exit=0

### R2 删掉 /api/left-panel/state 全部出现处
  [R2a 只改代码，保留 yml 注释] exit=1
FAIL route.left-panel.state ... - 声明行 packages/dsh-leftpanel/index.js:36 不含 …（实际: export const STATE_PATH = '/api/left-panel/state-v2'）
  [PASS] R2a yml 注释被当作扫描命中（无「0 处匹配」）
  [R2b 再改 yml 注释（全部出现处）] exit=1
FAIL route.left-panel.state ...
     - 声明行 packages/dsh-leftpanel/index.js:36 不含 …
     - 全仓源码扫描 0 处匹配 /(?<![A-Za-z0-9_-])/api/left-panel/state(?![A-Za-z0-9_-])/
  [PASS] R2 还原 -> exit=0

### R3 只改注释与文档里的同名文字
  改后注释行: //   - `/dsh-horon-v2/_dsh/*` endpoints backing the cockpit pages …
  exit=0  contract-guard: PASS
  [PASS] 只改注释/文档 -> exit=0

### R6 在 packages/dsh-leftpanel/index.js 顶部插一行（行号漂移）
  exit=1
FAIL route.left-panel.state ... - 声明行 …:36 不含 …（实际: /** Route the browser half reads and writes. */）
FAIL data.left-panel.file ... - 声明行 …:128 不含 …（实际: export function createStateStore({ homeDir, logger }) {）
  [PASS] 行号漂移 -> exit=1
```

“只改注释/文档仍绿”与“注释不是证据”两点都覆盖到了：R3 改注释与 README 后 exit 0；R1/R2a 里注释残留仍然红，原因只来自声明行，R2b 把注释也删掉后才出现「全仓源码扫描 0 处匹配」。所以注释不能单独让检查变绿；但扫描半确实把注释算命中（R2a），这点应写进 README 或在实现里排除注释。

**断言比 value 松的三处实测（都是 exit 0，已列为限定条件）：**

```text
### V1 把 left-panel.json 的目录基址从 $DSH_HOME 改成 /tmp
  改后行: const file = join('/tmp', 'left-panel.json')
  exit=0
OK   data.left-panel.file  [data-path]  $DSH_HOME/left-panel.json  @ packages/dsh-leftpanel/index.js:128  (扫描命中 1 处)
contract-guard: PASS

### V2 把 ~/.horon 的 home 从 os.homedir() 换成 os.tmpdir()
  改后行: return path.join(os.tmpdir(), '.horon')
  exit=0
OK   data.horon.dir  [data-dir]  ~/.horon/  @ packages/dsh-horon/paths.js:18  (扫描命中 1 处)
contract-guard: PASS

### V4 把 5 条 credentials 子路由改到 /api/other-cv/...（STATE_PATH 仍保留原前缀）
export const CREDENTIALS_PATH = '/api/other-cv/credentials'
...
  exit=0
OK   route.credentials-vaultwarden.prefix  [http-route-prefix]  /api/credentials-vaultwarden  @ packages/dsh-credentials-vaultwarden/lib/http.js:24  (扫描命中 ≥5 处)
contract-guard: PASS
```

另外，改 `value` 不改 `match` 也 exit 0，重生成报告会写出错误值（副本实测：`/api/left-panel/state` → `/api/left-panel/state-WRONG`，check exit 0，报告第 17 行显示 `state-WRONG`）。

### 5. 扫描根

**结论：`packages`、`modules`、`libs` 三个根都会扫，不存在的根会跳过；`modules/`、`libs/` 的实测见下。**

```text
### S1 往 modules/、libs/ 各放一个含标识的文件（临时加两条不可变条目）
contract-guard: 扫描根 packages, modules, libs；源码文件 759 个
OK   probe.modules  [probe]  modules-probe-id-9f3a  @ modules/probe.js:1  (扫描命中 1 处)
OK   probe.libs  [probe]  libs-probe-id-7c1b  @ libs/probe.js:1  (扫描命中 1 处)
  exit=0

### S2 删掉 libs/probe.js
FAIL probe.libs ... - 声明源码文件不存在: libs/probe.js
     - 全仓源码扫描 0 处匹配 /['"]libs-probe-id-7c1b['"]/
  exit=1

### S3 删掉 modules/probe.js
FAIL probe.modules ... - 声明源码文件不存在: modules/probe.js
     - 全仓源码扫描 0 处匹配 /['"]modules-probe-id-9f3a['"]/
  exit=1

### S4 只保留 modules 根（libs 目录不存在），清单只留 probe.modules
contract-guard: 扫描根 packages, modules, libs（不存在的根跳过: libs）；源码文件 758 个
OK   probe.modules ...
contract-guard: 不可变 35 条（失败 0 条），允许变更 14 条（不参与失败判定）。
contract-guard: PASS
  exit=0

### 收尾（删掉临时条目与目录）
contract-guard: 扫描根 packages, modules, libs（不存在的根跳过: modules, libs）；源码文件 757 个
contract-guard: 不可变 34 条（失败 0 条），允许变更 14 条（不参与失败判定）。
contract-guard: PASS
```

（S1/S4 里的 `不可变 35/36 条` 是我临时加的 probe 条目，收尾已删；基准清单仍是 34。）

### 6. 报告一致性

**结论：`report.mjs --check` 能发现 md 被手改，也能发现清单改了没重生成；报告行数与清单一致。**

```text
### P1 手改 md 末尾一行，report.mjs --check 必须失败
  exit=1  report.mjs: docs/contracts/external-identifiers.md 与 identifiers.json 不一致，请重新运行 node tools/contract-guard/report.mjs
  [PASS] P1 手改 md -> --check exit=1

### P2 还原 md 后 --check 必须通过
  exit=0  report.mjs: docs/contracts/external-identifiers.md 已同步（不可变 34 + 允许变更 14 = 48 条）

### P3 改 identifiers.json（改一条 why）但不重新生成，--check 必须失败
  exit=1  report.mjs: docs/contracts/external-identifiers.md 与 identifiers.json 不一致，请重新运行 node tools/contract-guard/report.mjs

### P4 运行 report.mjs 重新生成后 --check 必须通过，且条数一致
  gen exit=0  report.mjs: wrote docs/contracts/external-identifiers.md（不可变 34 + 允许变更 14 = 48 条）
  check exit=0  report.mjs: docs/contracts/external-identifiers.md 已同步（不可变 34 + 允许变更 14 = 48 条）
  表格行数=48  清单条数=34+14=48
  [PASS] P4 报告行数 = 清单条数

### P5 --stdout 输出 Markdown 且不写文件
  [PASS] P5 --stdout exit=0 / 输出以报告标题开头 / 不改 md 文件

probe-report: 断言通过 11，未通过 0
```

### 7. 它自己的说法（数字）

**结论：「33 个已知值全部归入不可变组，另补 10 个 cockpit.page key」不成立；准确口径是 34 个不可变（24 个非页面 + 10 个 cockpit.page key），另有 14 个允许变。**

```text
immutable=34 mutable=14
immutable 按种类: {"http-route":2,"http-route-prefix":4,"data-path":1,"data-dir":4,"localstorage-key":4,"cockpit-page-key":10,"sidebar-panel-id":1,"skill-name":4,"tool-name":2,"agent-preset-id":2}
cockpit-page-key=10 非页面不可变=24
K10 任务书「已知的标识」逐项数: 路由 6 + 数据 5 + localStorage 4 + 侧栏 1 + skill 4 + 工具 2 + preset 2 = 24
转述说法「33 个已知值 + 10 个 cockpit.page key」=> 43；实际不可变=34（其中页面 key=10，非页面=24）
「33+10」与清单一致: NO
报告 md 表格行数=48（不可变+允许变更=48）
报告头计数: 不可变=34 允许变更=14 合计=48
```

说明：K10 任务书的「已知的标识」逐项数是 24 个具体值（其中「驾驶舱登记的页面 key」没给具体值），全部 24 个都在不可变组；源码里又找出 10 个 cockpit.page key，也都在不可变组，24+10=34。开发自己的 `PROGRESS.md:10` 写的是「不可变 34 条 + 允许变更 14 条 = 48 条」，与清单一致。`33` 只出现在检查任务书对开发说法的转述里，清单与 PROGRESS 都复现不出 43 这个总数，应是把 34 或 24 记错了。

---

## 三、给主会话的建议

- 合包前把 `horon:theme`（`packages/dsh-horon/web/theme.js:9`）、`$DSH_HOME/.credentials.yaml`（`packages/dsh-credentials-vaultwarden/lib/config.js:109`）、`docs/horon`（`packages/dsh-horon/project.js:11`）补进 `immutable`；archify 生成物的 4 个键至少进 `mutable` 或写明不纳入。
- 收紧 data-path 条目的 `match` 到包含 `dshHome`/`homedir` 基址，或在 `check.mjs` 里加一条 `entry.value` 与声明行/`match` 的一致性校验；否则基址或 `value` 改了仍绿。
- 把 `preset.*` 的 `source` 改指 `cordis.patch.yml:21/75`（或同时校验 yml 行）；`route.credentials-vaultwarden.prefix` 若继续只校验前缀，建议在清单里注明它不校验子路由。
- 在 README/清单里写清：声明行检查才是闸门，全仓扫描只是附加命中检查；若要让"扫描 0 处"真正代表源码没再用，扫描时应排除注释（至少把注释命中排除出 `findOccurrences`）。
- 搬模块后按提示更新 `source.file` / `source.line`，再跑 `pnpm -s nx run contract-guard:verify` 和 `node tools/contract-guard/report.mjs`；不要为了让检查通过删除不可变条目（M1 规矩）。
- 数字口径统一写「不可变 34（含 10 个 cockpit.page key）+ 允许变更 14 = 48」，不再使用「33 个已知值」。
- 既然扫描根含 `packages/` 且 `dsh-mobile-plugin` 要搬走，搬走前先决定 mobile 的标识是否单独建清单、以及扫描根是否要收口（当前语料 757 个文件里 388 个是 mobile）。
- 顺手修报告小瑕疵：`PROGRESS.md:22` 的旧输出节选、`tools/contract-guard/README.md:36` 的示例 `extensions`、`skill.dsh-design` 与 `skill.horon-cli` 的 verification 行号。

---

## 附：检查范围与命令

- 工作树：`/home/xirizhi/work/worktrees/dsh-plugins/k10`（分支 `wp/k10`，HEAD `e7ae243`）；只写了 `check/**` 与根 `CHECK.md`，开发文件 0 字节改动（`git diff --stat` 为空；`git status --porcelain` 提交前只有 `check/` 与 `CHECK.md`）。
- 临时副本：`/home/xirizhi/work/tmp/2026-12-23/chk-k10/`；`run-check.sh` 每次自建 `/home/xirizhi/work/tmp/2026-12-23/chk-k10/run` 并在退出时删除。
- 未启动 DSH、未访问 `127.0.0.1:13080`、`:3080`、未读 `~/.dsh`、未碰 `dsh-dev` 容器、未 `git push`、未全局安装。
- 复现：`bash check/run-check.sh`（约 10 秒，退出码 0；完整输出 `check/last-run.txt`）。
- 进程：没有我起的常驻进程；`pgrep -af 'contract-guard|chk-k10|check/run-check'` 为空。工作树 `k10` 的 nx daemon（PID 117797）启动于 11:07:12，早于本检查会话开始（11:07:51），不是我起的，未动它。
