# T1 · 验收证据（实际命令与输出）

分支 `wp/t1`，工作树 `/home/xirizhi/work/worktrees/dsh-plugins/t1`，基于 `refactor/harness` 的 `efbfd7e`。
本包只改文档，未起 DSH（13272 端口无监听）、未 push、未打标签、未写主工作区。

提交：`ffa476d docs(horon): 项目知识库按合包现状重写（4 领域 16 文件）；horon-project skill 并入归属判定规则`（worklog 见本文件的提交）

## 1. `docs/horon/` 新结构存在且内部链接不断（验收 1）

```console
$ find docs/horon -type f | sort
docs/horon/index.md
docs/horon/design/design-system.md
docs/horon/design/index.md
docs/horon/mobile/apk.md
docs/horon/mobile/index.md
docs/horon/mobile/runtime.md
docs/horon/plugins/archify.md
docs/horon/plugins/cockpit-pages.md
docs/horon/plugins/context-domains.md
docs/horon/plugins/horon.md
docs/horon/plugins/index.md
docs/horon/plugins/plugin-map.md
docs/horon/plugins/updater-credentials.md
docs/horon/workspace/index.md
docs/horon/workspace/monorepo.md
docs/horon/workspace/release.md
```

旧 4 个文件（`README.md` / `dsh-agent-runtime.md` / `dsh-skill-loading.md` / `cosyee-control-notes.md`）已删。

`](./` 目标存在性检查（脚本遍历 `docs/horon/**`，解析 `](./…)` 相对目标）：

```console
$ node -e '<遍历 docs/horon，检查 ](./(目标) 是否存在>'
](./ 链接： 18 条，断链 0
```

知识库能被模块真读（`runProject`，代码在 `modules/memory/src/host/project-run.ts`）：

```console
$ node --input-type=module -e 'import {runProject} from "./modules/memory/src/host/project-run.ts"; …'
["root"]                          code=0   → 第一层索引（4 个领域）
["open","plugins"]                code=0   → plugins/index.md
["read","plugins/context-domains"] code=0   → 叶子正文 + 最近 5 条关联提交
["read","--path","modules/context-domains/src/host/skills.ts"] code=0 → 命中 plugins/context-domains.md
["read","--path","libs/ui/design/active.json"]                 code=0 → 命中 design/design-system.md
["read","--path","apps/mobile/runtime/engine.json"]            code=0 → 命中 mobile/runtime.md
["check"]                         code=0
```

```console
$ node --input-type=module -e '… runProject(["check"]) …'
- index.md：286 / 300 字（正常）
- design/index.md：209 / 300 字（正常）
- mobile/index.md：295 / 300 字（正常）
- plugins/index.md：297 / 300 字（正常）
- workspace/index.md：294 / 300 字（正常）
- design/design-system.md：1416 / 1500 字（正常）
- mobile/apk.md：1365 / 1500 字（正常）
- mobile/runtime.md：1467 / 1500 字（正常）
- plugins/archify.md：929 / 1500 字（正常）
- plugins/cockpit-pages.md：1456 / 1500 字（正常）
- plugins/context-domains.md：1474 / 1500 字（正常）
- plugins/horon.md：1485 / 1500 字（正常）
- plugins/plugin-map.md：1482 / 1500 字（正常）
- plugins/updater-credentials.md：1499 / 1500 字（正常）
- workspace/monorepo.md：1471 / 1500 字（正常）
- workspace/release.md：1497 / 1500 字（正常）
```

## 2. 技能模板与 `mod-memory:verify`（验收 2）

`modules/memory/horon-project/SKILL.md` 现为分支版结构 + 主工作区版的归属判定规则，逐条对应分支事实：

| 主工作区版规则 | 分支落地位置 | 分支事实 |
| --- | --- | --- |
| 写前先做归属判定；不确定按「不属于项目库」 | 开篇 + 「边界与归属判定」1/2 步 | — |
| 每条结论要有仓库证据（`file:line` / 命令） | 写入规范 3 | 本目录全部叶子按此写 |
| 查阅发现记录与代码不符 → 以代码为准修正 | 写入规范 4 | — |
| 不属于项目库的清单（上游/环境/个人/参考资料） | 「边界与归属判定」清单 | DSH 上游笔记已不进 `docs/horon/` |
| 叶子必须至少一个真实 `paths`，`paths: []` 不允许 | 硬约束 1 + 叶子格式 | 全部 11 个叶子 `paths` 均指向现存路径 |
| 不设 `upstream` / `reference` 领域 | 硬约束 2 | 新树无 `upstream/` |
| 准确度：项目库 > Horon 记忆 | 「准确度」节 | — |
| 写完用 `read --path` 验证能命中 | 叶子格式 | 见第 1 节三条 `--path` 命中输出 |
| 占位符 `{{HORON_INDEX}}` / `{{HORON_PROJECT_DIR}}` | 保留 | `modules/memory/src/host/skills.ts:227-232` 渲染 |

```console
$ pnpm -s nx run mod-memory:verify
ℹ tests 393
ℹ pass 393
ℹ fail 0
ℹ skipped 0
 NX   Successfully ran target verify for project mod-memory and 4 tasks it depends on   # exit 0
```

（`modules/memory/README.md` 同步：`src/host/project*.ts` 一行与「冻结面」加了 `horon-project/SKILL.md`
归属判定与 `docs/horon/index.md` 四个领域的说明。）

## 3. 不出现旧包当现状（验收 3）

```console
$ grep -rn "packages/dsh-" docs/horon
# 只剩现役两包（装配包与手机宿主插件）：
docs/horon/workspace/release.md:  packages/dsh-harness/package.json
docs/horon/plugins/plugin-map.md:  packages/dsh-harness / packages/dsh-mobile-plugin
docs/horon/plugins/cockpit-pages.md: packages/dsh-harness/tests/pages/baseline.json
docs/horon/mobile/{index,apk,runtime}.md: packages/dsh-mobile-plugin
$ grep -rn "packages/dsh-" docs/horon | grep -v "packages/dsh-harness\|packages/dsh-mobile-plugin" || echo "(无)"
(无)
```

旧八插件只在「已删/迁移」语境出现（`plugin-map.md` 的「旧包在 SH5 / OLD3 / CR2 / ME4 逐个删除」）。

## 4. 从主工作区取了什么 / 丢掉了什么 / 为什么（验收 4）

### 取（核实后移植）

| 来源（主工作区未提交） | 落点 | 核实依据 |
| --- | --- | --- |
| `horon-project/SKILL.md` 的归属判定 / 证据要求 / 边界与硬约束 | `modules/memory/horon-project/SKILL.md` | 规则可执行：`project read --path` 真能验证命中；`check` 真报字数 |
| `index.md` 的四领域导航 | `docs/horon/index.md`（改为 4 域，去掉 upstream） | — |
| `workspace/monorepo.md` 的工作区构成 / 验证入口 / 边界 / `workspace:` 禁令 | `workspace/monorepo.md` | `pnpm-workspace.yaml:1-12`、根 `package.json` scripts、`tools/eslint.boundaries.config.mjs`、`tools/check-workspace-protocol.mjs` |
| `workspace/release.md` 的资产命名与 `release.yml` 触发 | `workspace/release.md`（按现状重写） | `.github/workflows/release.yml:27,101-127`、`tools/release/check-tag.mjs`、根 `AGENTS.md` 规则 3-7 |
| `plugins/*` 的协议与踩坑骨架（驾驶舱双来源、上下文领域四件事、Horon 运行时与六页、更新器/凭证语义） | `plugins/{cockpit-pages,context-domains,horon,updater-credentials}.md` | `modules/*/module.json`、`modules/shell/src/client/cockpit/{constants,pages}.ts`、`modules/memory/src/host/*.ts`、`modules/distribution/src/{shared/constants,host/config}.ts`、`modules/credentials/src/host/{index,lib/config}.ts` |
| `design/design-system.md` 的数据源与门禁 | `design/design-system.md` | `libs/ui/README.md`、`tools/design/cli.mjs:72`、`libs/ui/src/store.ts:17`、`libs/ui/project.json` targets |
| `mobile/{apk,runtime}.md` 的 APK 命名、引擎真源、bionic 规则、tailcat 流程 | `mobile/{apk,runtime}.md`（标注 M4） | `apps/mobile/runtime/engine.json`、`apps/mobile/runtime/build/build-runtime.sh`、`tailcat-host/`、`tools/build-tailcat-helper.mjs`、根 `AGENTS.md` 移动 runtime 节 |

### 丢掉（含 lead 裁决的方案 A）

| 丢掉的内容 | 为什么 |
| --- | --- |
| `docs/horon/upstream/agent-runtime.md` | DSH 子代理/headless 形态属上游机制，本仓库里无可核实证据；归属判定要求进 Horon 记忆 |
| `docs/horon/upstream/agent-team.md` | 同上（`dsh-agent-team` 不是本仓库代码） |
| `docs/horon/upstream/cosyee-control.md` | 同上（Cosyee 在 `~/work/upstream/cosyee`，不在本仓库；旧树同名笔记一并删） |
| `docs/horon/upstream/skill-loading.md` | 上游 rank/扫描规则；本仓库代码里只有 `modules/memory/src/host/skills.ts:13` 的 provider rank 600，其余数字无仓库证据 → 不进项目库。可核实部分（来源分级、软隐藏、搬目录、压缩步进）已并进 `plugins/context-domains.md` |
| `docs/horon/upstream/skill-restrictions.md` | 同上；手段表是上游行为，本仓库只实现了其中两类，已按实现写进 `plugins/context-domains.md` |
| 主工作区旧 4 文件（`README.md` / `dsh-agent-runtime.md` / `dsh-skill-loading.md` / `cosyee-control-notes.md`） | T1 明令删除；内容是合包前架构 + 上游笔记，过期或越界 |
| `docs/function-map/` | T1 明令不移植（计划材料，留在主工作区） |
| `docs/plan/*.html`（5 个计划页） | T1 明令不移植（是否入库由用户定） |
| 主工作区 `AGENTS.md` / `README.md` / `packages/dsh-horon/AGENTS.md` 的未提交小改 | 分支上这三处已被 M2 重写（一装配包 + 六模块 + `libs/`），主工作区那版是旧包视角；分支版与知识库无冲突，故不取 |
| `plugins/*` 里旧包视角的写法（`packages/dsh-cockpit` 等 `paths:`、`dsh plugin add <包名>` 逐包安装、市场条目 / npm 发布、旧控制台已替代页面） | 与现状不符：一装配包 + 六模块、只发 `dsh-harness`、不发 npm/market、`/dsh-horon/` 控制台仍被 `modules/memory/src/host/console.ts` 提供 |

### 一处与任务书描述不符（如实报）

任务书说「旧控制台已删」。本分支查证：`/dsh-horon/` 控制台页面（`modules/memory/web/`）与
`/dsh-horon/api/*` 仍由 `modules/memory/src/host/console.ts:15,138-152` 提供，未删。文档按现状写。

## 5. 卫生

```console
$ git status --porcelain | wc -l
0                                        # 只有 worklog 未提交，提交后为 0
$ ss -ltnp | grep -E ":13272|:13245|:13212"   # 无输出（本包未起 DSH）
$ cd /home/xirizhi/Projects/dsh-plugins && git status --porcelain | wc -l   # 21（与本包开工前一致，主工作区未被写）
```
