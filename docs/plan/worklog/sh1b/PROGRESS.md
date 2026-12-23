# SH1b · 进度（最终）

工作包：SH1b（设计门禁扫描面扩容 · 补 `sh1` 的 BLOCKED §6）。
分支 `wp/sh1b`，工作树 `/home/xirizhi/work/worktrees/dsh-plugins/sh1b`。
基线：`refactor/harness` 的 `a0e1e2c`（SH1 合入后的三处集成修补：`entry.tsx` 去行内样式、
`bundle.test.mjs` 改清单驱动、接口清单重生成、基线纳入 ui / mod-shell 到 12 包 1050）。

## 提交

| 提交 | 内容 |
| --- | --- |
| `0240af0` | `tools/design`：把扫描面从 `packages/*` 扩成「项目」模型（`packages/*` / `libs/ui` / `modules/*/src/client`），`packageOf` 认三种项目目录，`--affected`/`--project` 同路径；`/generated/` 进生成物；顺手修掉过期的 discover 期望表 |
| `cc257b1` | 新模块出生即过门禁：`modules/memory/src/client/MemoryPage.tsx` 去行内样式、生成器页面模板去行内样式、`libs/ui`/`modules/shell`/`modules/memory` 加 `lint:design` target、生成器 `project.json` 模板加同名 target + 同步生成器测试（含基线就红的撞名夹具） |
| `382499b` | 修上一提交在 `MemoryPage` JSDoc 里写的 `*/`（提前结束注释 → `dsh-harness:typecheck` 红） |
| `61c7962` | `docs/plan/worklog/sh1b/{PROGRESS,RESULT,BLOCKED}.md` + `evidence/*.log` |
| `1f09e01` | 注释里去掉 `§` 记号，改用普通措辞（纯文案，无行为变化） |
| 本提交（`git log -1` 即它） | worklog 回填最终提交列表 |

## 做过什么

1. **读**：`M2-RULES.md`、`sh1/docs/plan/worklog/sh1/BLOCKED.md`（§6 是缺口）、`tools/design/cli.mjs`、
   `lib/{contracts,discover,baseline,model}.mjs`、`lib/rules/jsx.mjs`、`lib/extract/*`、`tools/design/README.md`
   与 `docs/{RULES,CI}.md`、`design/lint-baseline.json`（`{}`）、`libs/ui/src/*`、`modules/{shell,memory}/src/client/*`、
   `packages/dsh-harness/src/client/entry.tsx`、旧包的 `lint:design` target 形状。
2. **发现面**：确认「项目」就是 `packages|libs|modules` 的一级目录；三类项目各自一套前端 glob，
   `packages/*` 的 glob 一个没动（旧包范围零变化）。
3. **扩扫描面**（`0240af0`）：`PROJECT_ROOTS`、`LIB_FRONTEND_GLOBS`、`LIB_PROJECTS`、`MODULE_FRONTEND_GLOBS`、
   `GENERATED_PATHS/OUTPUT_PATHS` 加 `/generated/`、`packageOf`/`isWorkspaceProject`；
   `discover.mjs` 换成 `listProjects` + 按 kind 选 glob；`cli.mjs` 的 `entriesUnderDir`（`--project`）与
   `affectedProjects`（`--affected`）、`baselineScope` 跟着改。
4. **量违规**：扩容后全量只有 2 条，都在 `modules/memory/src/client/MemoryPage.tsx:11,12`
   （`padding: '24px 28px'`、`fontSize: 18`），不在我的写入范围 → 报给主会话裁决，得到「选 A：最小改」。
   `libs/ui` 3 个源文件、`modules/shell/src/client/DesignSystemPage.tsx`、`packages/dsh-harness/src/client/entry.tsx`
   都是 0 违规（`DesignSystemPage` 那处 `style={{background: linear-gradient(...)}}` 是模板表达式，按动态跳过）。
5. **补新模块的出生命**（`cc257b1`，全部经主会话授权）：`MemoryPage` 去 style；生成器页面模板去 style；
   生成器 `project.json` 模板与三个新项目的 `project.json` 加 `lint:design`；生成器测试同步。
6. **验**：三道设计门禁、三个 nx verify、`agent:verify`（12 包 1050）、eslint、depcruise、`tools:test`（22/22）、
   probe 模块（生成 → 0 违规 → 删除无残留）、主工作树与副本里的红→绿两段、`nx affected -t lint:design`。

## 验收状态

全绿，逐条命令与输出见 `RESULT.md`；越界/遗留项见 `BLOCKED.md`。
