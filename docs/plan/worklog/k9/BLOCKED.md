# K9 BLOCKED（卡点 / 边界外改动 / 需要知道的环境事实）

没有做到一半卡住的任务。以下是必须记录的事实：一个**存量循环依赖**（K9 地界外，未修，只做了
可审计的窄豁免）、一个地界约束、以及副本验证的环境坑。

第二轮（lead 退回 F1–F7）已全部修复；其中 F4 需要改
`packages/dsh-archify-projects/project.json`（原 K9 地界外），由 lead 在退回消息里明确授权。

## 1. 存量循环依赖：mobile-plugin `lib/shell/device-ota.js` ↔ `manager.js`（未修，需后续工作包处理）

- 全仓 depcruise 第一次跑（严格 `no-circular`）就报了这一条，不是 K9 引入的：
  - `packages/dsh-mobile-plugin/lib/shell/device-ota.js:5` → `import { compareVersion, generationModulesError } from './manager.js'`
  - `packages/dsh-mobile-plugin/lib/shell/manager.js:21` → `import { availableOta, configureOtaRoot, snapshotGeneration } from './device-ota.js'`
  - 来源提交 `fcd2f74 feat(mobile): land the mobile plugin as packages/dsh-mobile-plugin`。
- 修它要动 `packages/dsh-mobile-plugin/lib/shell/*`，不在 K9 地界（K9 只许改 tools/、规则、
  archify 的 `.dependency-cruiser.mjs`、worklog）。按 M1-RULES「发现别处有 bug 写进 BLOCKED.md，
  不动手」处理。
- 为了不让「新增的全仓 deps 门禁」被存量债卡死（验收要求八个包 verify 退出码 0），
  `tools/depcruise.config.mjs` 的 `no-circular` 用 `from.pathNot` 对**恰好这两个文件**做了豁免，
  并在规则 comment 里写明原因；其余任何循环仍然报错。第二轮把豁免收窄为锚定仓库根的两个精确
  路径（原正则按文件名匹配，会放过 `libs/*/lib/shell/device-ota.js` 这类同名文件）：
  `^packages/dsh-mobile-plugin/lib/shell/(device-ota|manager)\.js$`。
  `tools/selftest` 第 3 组现在同时守两侧：`fixtures/depcruise/circular/lib/shell/` 下同名文件的
  循环必须报 `no-circular`，真实 `packages/dsh-mobile-plugin/lib/shell` 的存量环仍须 exit 0。
- 建议后续：把 `compareVersion` / `generationModulesError` 挪到 `lib/shell/` 下第三个模块
  （或 `lib/shared/`），或把 `manager.js` 对 `device-ota.js` 的 import 改成惰性；修掉后删掉这条
  `pathNot` 即可恢复严格 no-circular。
- 反向确认豁免没放宽别的：副本里造 `modules/k9-probe-a → modules/k9-probe-b` 的跨模块 import
  仍被 `module-no-cross-import-k9-probe-a` 报错（见 `RESULT.md` 验收 3）。

## 2. archify 的 `package.json` 不在 K9 地界

- 任务书说 archify 的 `.dependency-cruiser.mjs`「仅当把它的 verify 也切到公共配置」才可改。
  `deps:check` 命令写在 `packages/dsh-archify-projects/package.json`（K9 只读），不能改命令本身。
- 处理：保留命令 `depcruise -C --config .dependency-cruiser.mjs lib src`，把 `.dependency-cruiser.mjs`
  改成 `export { default } from '../../tools/depcruise.config.mjs'`。verify → `deps:check` 因此
  实际执行的就是公共规则（切到了公共配置），且不需要碰 package.json。
- 公共配置的层路径用 `(^|/)` 前缀、exclude 同时覆盖包内相对路径（`^lib/`）与全仓路径
  （`^packages/dsh-archify-projects/lib/`），所以两种跑法共用一份规则。
- 第二轮（F4）：archify 的 `project.json` 里显式 `verify.dependsOn` 覆盖了 targetDefaults，导致
  `dsh-archify-projects:verify` 不跑 `workspace-tools:deps`。lead 明确要求把
  `workspace-tools:deps` 加进 `packages/dsh-archify-projects/project.json` 的 `verify.dependsOn`
  （该文件原不在 K9 地界，已按指示改；现在 archify verify 跑 12 个依赖任务，含全仓 deps）。

## 3. 副本验证的坑：`pnpm exec` 会顺着 `node_modules` 软链 install

- 在 `/tmp/k9-copy`（`node_modules` 软链到工作树）里跑 `pnpm exec ast-grep ...` 时，pnpm 判定
  工作区需要安装，跑了 install（`+19 -101`）并写到了软链指向的原工作树 `node_modules`。
- 已用 `pnpm install --frozen-lockfile --offline` 还原（`+1392`），随后 selftest 5/5、八个包
  verify 全绿、dsh-compat / deps 全绿。
- 以后在副本里验证请用 `./node_modules/.bin/ast-grep` / `./node_modules/.bin/depcruise` 或
  `node tools/...`，不要用 `pnpm exec`；或者给副本单独 `pnpm install`。

## 4. `check-dsh-compat.mjs` 的扫描范围保持旧行为

- 旧脚本只扫 `packages/`；K9 没扩到 `apps/`、`modules/`、`libs/`（任务书只说「对现有八个包全过」）。
  如果以后要让 DSH 兼容规则覆盖新目录，需要单独决定（`walkSourceFiles` 的入参改一下即可）。
- 第二轮（F7）：`SOURCE_EXTENSIONS` 补了 `.mts`、`.cts`（规则本来就把它们归到 `-ts` 语言），
  现在门禁扫描 `.js/.mjs/.cjs/.jsx/.ts/.mts/.cts/.tsx`，与规则覆盖一致。
- 旧脚本的 `SKIP_DIRS` 不含 `lib`，所以 archify 构建出的 `lib/` 也会被扫描（旧行为，非 K9 引入）；
  构建前后扫描文件数 548 ↔ 566 的差异来自这里，不影响结果（0 命中）。

## 5. `refactor/harness` 上 K13 的 `packages/dsh-harness` 空壳没有 engines（集成事实，需 lead/K6 处理）

- K13 按任务书建了最小 `packages/dsh-harness/package.json`（`private: true`，只有 `scripts`），
  `engines.dsh` / `engines.node` 要到 K6 合入时才补。它在 `refactor/harness` 的 `315a859` 之后存在。
- 我把 `refactor/harness` merge 进 `wp/k9` 试跑：`workspace-tools:dsh-compat` 立即失败
  （`dsh-harness: engines.dsh is missing, empty, or invalid` / `engines.node is missing`），
  其余 13 个包全过。这不是 K9 规则的问题，是空壳包缺 engines。
- `packages/dsh-harness/package.json` 属 K13/K6，不在 K9 地界，未改。因此本轮提交仍基于
  `becf505`（`0b678ed` + 检查报告），没有把 K13/K3/K7 的合并带进 `wp/k9`。
- 影响：lead 把本轮提交合入 `refactor/harness` 后，在 K6 补上 `dsh-harness` 的 `engines`
  之前，`workspace-tools:dsh-compat` 以及所有 `verify`（dependsOn dsh-compat）都会因这一个包红。
  解法是 K6 的 `package.json` 按 K6.md 写 `engines.dsh: ^0.3.0-rc.1`（以及 node 范围）；
  或由 lead 决定 `dsh-compat` 是否跳过没有 engines 的非发布骨架包（K9 不擅自放宽门禁）。
