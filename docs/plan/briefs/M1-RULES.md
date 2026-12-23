# M1 工作包 · 通用规矩

这份文件和你的任务书（同目录 `K*.md`、`V6.md`）一起定义本次任务。先两份都读完再动手。

## 为什么干

八个插件要合成一个包 `dsh-harness`。M0 的五项验证已过（结论在 `../LEDGER.md`）。M1 不搬业务代码：装工具、立骨架、给旧代码补测试并录下基线。做完以后，后面每个模块都有同一套入口和同一把尺子。

让步顺序：证据真实 > 不破坏现有验证 > 做得全 > 做得快。

## 地界（违反即不合格）

- 工作树 `~/work/worktrees/dsh-plugins/k<N>`，分支 `wp/k<N>`，从集成分支 `refactor/harness` 拉出。
- 只允许改任务书里列的路径，其余只读。文件操作全部用绝对路径。
- 会话默认目录是主工作区 `/home/xirizhi/Projects/dsh-plugins`：**不许在那里写任何东西**，也不许碰别人的工作树。
- 不许 `git push`、不许打标签、不许全局安装、不许改 `~/.dsh`、不许碰 `dsh-dev` 容器、不许访问 `127.0.0.1:13080` 和 `:3080`。
- 根 `package.json`、`pnpm-lock.yaml`、`nx.json`、`tsconfig.base.json`、`eslint.config.mjs` 只归 K1 改。别的工作包要加依赖或改根配置，写进 `BLOCKED.md`。
- 发现别处有 bug、或想顺手改：写进 `BLOCKED.md`，不动手。
- 你的 shell 继承了 `DSH_HOME=/home/xirizhi/.dsh`。M1 一般不启动 DSH；万一要起，必须显式写 `DSH_HOME=<你自己的临时目录>`，脚本里无条件 export 并拒绝非隔离目录。

## 已实测的现状（2026-12-23 10:45，main `63ba330`）

- 八个旧包的验证：`pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static` 退出码 0。测试器自报 **438 通过、0 失败、0 跳过**：archify 216、vaultwarden 110、leftpanel 49、context-domains 39、updater 14、design-system 6、cockpit 4。`dsh-horon:verify` 一个测试都不跑（只查上游锁定提交、市场条目、包内容）；它单跑 `node packages/dsh-horon/test/host-smoke.mjs` 约 10 秒能过。
- 已装：typescript 6.0.3、vitest 5.1.2（只有 archify 用）、tsdown 0.23.10、eslint 10.17.0、nx 24.1.1、pnpm 12.16.1。
- 没装：ts-morph、@ast-grep/cli、playwright、OpenTelemetry 的包；dependency-cruiser 只在 archify 里有。
- 只有 `packages/dsh-archify-projects` 和 `packages/protocol` 有 `tsconfig.json`。
- 本仓库还没有 GitNexus 索引（`gitnexus status` → 仓库尚未索引）。
- Node v26.13.1，能直接运行 `.ts`；本机有 `google-chrome-stable`。

## 规矩

- 禁止用这些办法通过验收：跳过或删除测试（skip/todo）、放宽断言、改验收脚本或阈值、`|| true`。把**外部进程**换成假的可以做（M1 里只有外部进程可以），但要在 `RESULT.md` 里写清换了什么、为什么。
- 已有测试数只许 ≥ 上面那 438。
- 同一条验收连败 3 次：停下，如实写清卡在哪、试过什么。
- 每完成一步更新工作树里的 `PROGRESS.md`；断了先读它。
- 结果比开工差就回滚，如实报告。

## 交付

- 提交在 `wp/k<N>`，提交信息写清做了什么、跑了哪些命令。
- 工作记录写进 `docs/plan/worklog/<包号>/` 下的 `PROGRESS.md`、`BLOCKED.md`、`RESULT.md`（没有阻塞就写「无」），不要放在工作树根：根目录的同名文件会在合入时互相冲突。
- 最后一条消息：每项验收贴实际命令与输出（含反向验证的红→绿两段），贴提交哈希、`git status --porcelain | wc -l` 的结果、以及你起的进程是否清干净。只说「做完了」不算。
