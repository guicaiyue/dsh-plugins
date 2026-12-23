# M2 工作包 · 通用规矩

这份文件和你的任务书（同目录 `SH*.md`、`CT*.md`、`ME*.md`、`DS1.md`、`CR*.md`、`AR1.md`）一起定义本次任务。先两份都读完再动手。

## 为什么干

M1 已经立好骨架：工具链、共享内核 `libs/kernel`、类型入口 `libs/dsh-api`、装配包 `packages/dsh-harness`、清单生成器、三条 agent 入口、契约守卫、行为测试与页面测试。M2 把八个旧插件逐个搬进模块并改写成 TypeScript，最后删掉旧包。

让步顺序：证据真实 > 不破坏已冻结的基线 > 做得全 > 做得快。

## 已冻结、只许通过不许改

- 八个旧包的行为测试（902 个）：搬代码时测试要跟着搬并保持通过。**不许删、不许 skip、不许放宽断言**。若某测试断言的实现细节确实被新设计取代，在 `BLOCKED.md` 里写清「哪条测试、为什么不再适用、替代断言是什么」，由主会话裁决后才可改。
- K13 页面测试与 `packages/dsh-harness/tests/pages/baseline.json`（10 个页面 key / 顺序 / 标签）：只许继续通过，不许改期望。
- K10 契约守卫（`tools/contract-guard/identifiers.json` 的不可变标识）：值与对外行为不能变；搬文件时同步更新 `source.file:line`。
- `pnpm agent:verify`：每包测试数只许涨。
- 数据兼容：`$DSH_HOME` 下老文件（`left-panel.json`、`context-domains/state.json`、`dsh-archify-projects/`、`state/credentials-vaultwarden/`、`~/.horon/`）换新代码后要能原样读；存储键、路由、skill 名、工具名、preset id 不变。

## 地界

- 工作树 `~/work/worktrees/dsh-plugins/<包号小写>`，分支 `wp/<包号小写>`，从 `refactor/harness` 拉出。
- 只允许改任务书列出的路径与 `docs/plan/worklog/<包号小写>/**`，其余只读。全部用绝对路径。
- 会话默认目录是主工作区 `/home/xirizhi/Projects/dsh-plugins`：**不许在那里写任何东西**。
- 不许 `git push`、不许打标签、不许全局安装、不许改 `~/.dsh`、不许碰 `dsh-dev` 容器、不许访问 `127.0.0.1:13080` 和 `:3080`。
- 要起 DSH 时用任务书指定的隔离目录与端口，脚本开头无条件 `export DSH_HOME=<隔离目录>` 并拒绝非隔离目录；你的 shell 继承了 `DSH_HOME=/home/xirizhi/.dsh`。
- 共享件（`libs/kernel`、`libs/dsh-api`、`libs/ui`、`packages/dsh-harness` 的清单文件、`tools/**`）归对应工作包所有；需要它们改动时写进 `BLOCKED.md` 或按任务书授权做最小改动并单独提交。
- `tools/baseline/**` 与 `tools/agent/**` 归主会话维护：新模块（`mod-<id>`）合入后由主会话把它加进 `tools/baseline/record.mjs` 的 `PACKAGES` 并重录基线，模块工作包不要改这两处。
- 发现别处的 bug：写进 `BLOCKED.md`，不顺手改（除非任务书明确让你修）。

## 每个包的身子

- 先「搬」（旧代码原样进 `modules/<id>/`，测试跟着搬并全绿），再「改」（改成 TypeScript + 用 kernel + 拆文件），**两次提交**。
- 模块要有 `module.json`（清单：`id`、`name`、`hostRows`、`pages`、`client`），装配包按清单生成补丁行与 exports；不要手写两份。
- 宿主代码放在模块根，浏览器代码放 `client/`，纯逻辑放 `shared/`；三层之间的依赖方向由 dependency-cruiser 守（host 不依赖 client，client 不依赖 host，shared 不依赖两侧，client 不引 node 内置）。
- 模块只依赖 `libs/*`（`type:shared`）与 `@dsh-harness/*`，**不许** import 任何旧插件包（`no-restricted-imports` 会拦）。
- 浏览器入口必须可重入（M0 V1）：顶层只留注册调用，初始化放进工厂并清理。
- 每个模块默认开还是默认关，按旧插件的实际行为；凭证模块默认关（CR2）。
- 每加一个模块/页面，要同步 `packages/dsh-harness/test/kernel.test.mjs` 里写死的模块集合与 `tools/harness-manifest/test/bundle.test.mjs` 里「每个块必须 `require("react")`」的断言（K6 检查指出这两处会因新增模块变红；改它们不算放宽，但要在 RESULT 里写清改了什么）。

## 规矩

- 禁止用这些办法通过验收：跳过或删除测试（skip/todo）、放宽断言、改验收脚本或阈值、`|| true`、写死输出。把外部进程换成假的可以做，写清换了什么。
- 同一条验收连败 3 次：停下，写清卡在哪。
- 每完成一步更新 `docs/plan/worklog/<包号小写>/PROGRESS.md`；断了先读它。
- 结果比开工差就回滚，如实报告。

## 交付

- 提交在 `wp/<包号小写>`，信息写清做了什么、跑了什么命令。
- `docs/plan/worklog/<包号小写>/{PROGRESS,BLOCKED,RESULT}.md`（BLOCKED 没有就写「无」）。
- 最后一条消息：每项验收贴实际命令与输出（含反向验证的红→绿），贴提交哈希、`git status --porcelain | wc -l`、`ss -ltnp` 相关端口是否为空、以及你起的进程是否清干净。
