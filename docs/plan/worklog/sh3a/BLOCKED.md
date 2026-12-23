# SH3a · BLOCKED

## 阻塞：无

所有验收项均通过，没有卡住的工作。

## 非阻塞说明（需要主会话知晓 / 裁决）

1. **动了共享件 `libs/dsh-api` 的生成物（单独提交 `9c3cb93`）**
   - 原因：SH3a 新增宿主行 `modules/shell/src/host/leftpanel.ts` 导出 `inject = ['webServer']`，
     `dsh-api:verify`（`inventory.mjs --check`）因此红：uses 122→123、inject 36→37，并需登记
     `modules/shell/src/host/leftpanel.ts:17`。`dsh-harness:verify` 的 dependsOn 含 `dsh-api:verify`，
     不重生成则验收 2 无法通过。
   - 做法：只跑工具指示的命令 `node libs/dsh-api/scripts/inventory.mjs --write`，无手改；diff 只有
     新增一条 `inject` 记录与两处计数。单独提交，主会话可保留或丢弃。
   - 若丢弃：`dsh-harness:verify` 会因 `dsh-api:verify` 红；修法就是重跑上面那条 `--write`。
   - 与 SH1 BLOCKED §3 是同一类问题（接口清单行号/条数漂移）；M2 收尾可考虑统一重录。

2. **修了 WIP 浏览器骨架的两处类型错（`modules/shell/src/client/leftpanel/{messages,collection-row}.ts`）**
   - `mod-shell:typecheck` 的 tsconfig 覆盖整个 `modules/shell/src/**`，不修则 `mod-shell:verify` 红。
   - 只改类型：`Translate` 从 `./types.ts` 引入（不再从 kernel/browser 引不存在的类型）；兜底译者并入
     `KERNEL_MESSAGES`（`mergeCatalogs`）；`querySelector<HTMLElement>` 让 `.hidden` 合法。
   - 不涉及 UI 行为；SH3b 接手后可按需重写。若主会话认为该由 SH3b 处理，可只保留这两处最小改动。

3. **端口 13194 被外部进程占用（非本包启动，未触碰）**
   - `ss -ltnp` 显示 `127.0.0.1:13194` 由 pid `3604732` 监听，19:21:25 启动，cwd
     `/home/xirizhi/work/tmp/2026-12-23/iso-sh3`，`DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-sh3/home`
     （不是 SH3a 起的；SH3a 不启动 DSH、不用端口）。本包没有 kill 它。
   - `127.0.0.1:13080` 是主 GUI、`:3080` 是 `dsh-dev` 容器，均未访问、未改动。

4. **SH3a 范围外、留给 SH3b / SH3 集成的事项**
   - 隔离 DSH 实测（SH3 验收 5）需要浏览器侧（SH3b）完成后做；SH3a 只做了宿主行为测试（不启动 DSH）。
   - 浏览器侧 bug①（关掉集合模式后清理注入的 row/card/pin）与 `client.js` 拆分属 SH3b。
   - 浏览器存储键 `dsh-leftpanel:hidden` / `dsh-leftpanel:collection` 的读写与兼容属 SH3b；值已在
     `RESULT.md` 的「宿主接口约定」里列出。
