# K2 BLOCKED（卡点 / 地界冲突 / 需要知道的事实）

没有做到一半卡住的任务。以下是地界外改动（lead 已在会话里逐条确认）与需要后续工作包接手的事。

## 1. 地界外的两处配置改动（lead 已确认）

任务书地界写 `tools/project.json`「只改 mobile-runtime 目标的输入清单」，但验收 2/3 要求
`workspace-tools:boundaries` 真的检查新目录和旧 `lib/` 源码；不改下面两处做不到：

1. **`tools/project.json` 的 `boundaries` target**：原命令是 `eslint packages apps`，
   永远扫不到 `modules/`、`libs/`。改成
   `node tools/check-workspace-protocol.mjs && eslint --no-error-on-unmatched-pattern packages apps modules libs`；
   `inputs` 在 `workspaceBoundaries` 之外补
   `modules/**/*.{js,mjs,cjs,jsx,ts,tsx}`、`libs/**/*.{js,mjs,cjs,jsx,ts,tsx}`，
   以及 `modules/*/project.json`、`modules/*/package.json`、`libs/*/project.json`、
   `libs/*/package.json`（第二轮按独立检查补：`type:module` 等约束就写在这些 project.json 的
   tag 里，不补会命中旧缓存）。`packages/*/project.json` 已在 `nx.json` 的
   `workspaceBoundaries` 里。`--no-error-on-unmatched-pattern` 只用于
   modules/libs 目前只有 README 时的「无匹配文件」错误，不会跳过真实文件。
2. **`tools/eslint.types.config.mjs`（K1 白名单文件）**：它的 `ignores` 也写了
   `**/lib/**`；flat config 的全局 ignore 会盖住 boundaries 配置的收窄，不收窄验收 3
   （`packages/dsh-leftpanel/lib/` 的跨包 import）永远是绿的。只把该行改成
   `packages/dsh-archify-projects/lib/**` 并加注释；K1 的 selftest 5/5 组仍通过。

## 2. boundaries 的 `allow` 两条精确放行（M4 接手删掉）

收窄 `**/lib/**` 后暴露了两个预存相对导入（以前被 ignore 一起藏住）：

- `packages/dsh-mobile-plugin/scripts/lib/repo-root.mjs`
- `packages/dsh-mobile-plugin/scripts/lib/version-bump.mjs`

它们按设计用 `../../../devtools/src/*.mjs` 相对路径 re-export `packages/devtools`（`type:shared`）。
K2 不改 mobile-plugin 源码，所以在 `tools/eslint.boundaries.config.mjs` 的 `allow` 里只放行这两个
精确的 import 串（正则锚定整串），文件本身仍被 lint。

**留给 M4**：搬移动端时把这两个文件改成包名导入（`@dsh-mobile/devtools/repo-root` /
`@dsh-mobile/devtools/version-bump`），然后从 `allow` 里删掉这两条。

注意（独立检查 3.2 指出）：`allow` 匹配的是 **import 串**，不限定来源文件；新文件写同一串也会被
放行。这是已知限制，M4 删 `allow` 时要确认没有别的文件蹭这两条放行。

## 3. 验收 4 的 grep 剩余命中（社区目录，不是手机清单）

`grep -rn "plugins.json" --include=*.js --include=*.mjs --include=*.cjs --include=*.kt \
--include=*.gradle --include=*.kts --include=*.json .`（去掉 node_modules/.nx/docs）在改动后
只剩 `packages/dsh-mobile-plugin/lib/mobile/plugin-catalog.js` 与
`packages/dsh-mobile-plugin/test/plugin-catalog.test.cjs` 命中，全部是外部社区目录
`https://awesome-dsh-plugin.com/plugins.json` 的 URL/注释（手机插件市场的「发现」数据源），
与 `apps/mobile/runtime/plugins.json` 无关。删除会破坏手机插件市场功能，K2 保留不改；
`apps/mobile/runtime/plugins.json` 本身已不存在，`runtime/plugins.json` 路径在代码里 0 命中。

## 4. 文档仍描述已删清单（地界外，lead 要求留给 R2）

- 根 `AGENTS.md`「移动 runtime」一节仍写「插件安装策略是 `apps/mobile/runtime/plugins.json`」。
- `apps/mobile/runtime/README.md` 仍有 `plugins.json` 表格行、policy 说明、first-run flow 第 5 步和
  Files 列表。

两处都是文档、不在 K2 地界，且主工作区 `AGENTS.md` 有用户未提交的改动；lead 明确**先别改**，
记进 BLOCKED 留给 R2（文档与迁移说明）统一处理。

## 5. 删掉插件引导整条路径的说明（给后续工作包）

`ProfileBootstrap.kt` 的唯一输入就是 `plugins.json`（APK assets → 解析清单 → GitHub Release
逐包装进 `profiles/web`）。清单删除后没有可读的真源，所以整份文件、`DshRuntimeManager` 的
`runPluginBootstrap`/`bootstrapLog`、Gradle 的复制任务与「清单缺失就跳过」的 `onlyIf` 降级分支
一起删掉，没有保底分支。若以后移动端要恢复「首次启动装插件」，需要重新设计策略来源
（例如由合包后的 `dsh-harness` 自带默认集合），不要回到 APK 内的清单文件。

## 6. 环境事实

- 本工作树没有 `node_modules`：已用
  `pnpm install --offline --frozen-lockfile --ignore-scripts` 装好；`pnpm-lock.yaml` 未改。
- 临时验证副本在 `/home/xirizhi/work/tmp/2026-12-23/k2-reverse`（第一轮）与
  `.../k2-fix-check`（第二轮），均已清理测试夹具，未提交。
- Nx 会给它发现的临时夹具项目在 `node_modules` 里建软链，夹具删掉后变成悬空链；两轮验证后都
  已清掉（`node_modules/@dsh-harness/{lib-a,lib-b,mod-x,mod-control,mod-memory}` 等），
  当前无悬空链。

## 7. 已知告警与后续可清理项

- `boundaries` 的 warning 由基线 10 变 11：新增的一条是收窄 `**/lib/**` 后新进检查的预存代码
  `packages/dsh-mobile-plugin/lib/mobile/git.js:510` 的 `Unused eslint-disable directive`，
  不是 K2 新写的代码；以后清掉那条多余 disable 即可回到 10。
- 模块按包名 import 旧插件的 Nx 限制（独立检查 6.6）：`@nx/enforce-module-boundaries` 只对能被
  解析成工作区项目的 import 走 `depConstraints`。K2 第二轮已在 `modules/**` 用
  `no-restricted-imports` 显式禁 9 个旧插件包名 + `packages/dsh-*` 路径；但同样的 Nx 限制对
  `libs/**`（type:shared）按包名 import 旧插件仍存在，K2 未扩展该规则（lead 只要求 modules）。
  若 M2+ 需要，可把同一段规则扩展到 `libs/**`。
