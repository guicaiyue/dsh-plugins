# ME1 · 记忆 · 宿主 —— 进度

分支 `wp/me1`，工作树 `~/work/worktrees/dsh-plugins/me1`，基线 `3120693`。
旧包 `packages/dsh-horon/**` 只读、未改；`tools/**`、`libs/kernel/**`、`packages/dsh-harness/test/*`、
`tools/harness-manifest/test/*`、`tools/baseline/**` 未动（没跑 `record.mjs`）。

## 已完成

1. **资产搬入 `modules/memory/`**（原样）：`console_api.py`、`graph.py`、`horon.lock.json`、
   `requirements.lock.txt`、`env.example`、`tag_plugins/记忆入库.py`、`horon-project/SKILL.md`、
   `locale/{zh,en}.json`、`web/`（控制台页面，`/dsh-horon/` 路由直接提供）。
2. **宿主 TS 化并按职责拆文件**（单文件 ≤ 400 行；最大的 maintenance.ts 368 行）：
   `src/host/{index,config,harness,tool,hooks,policy,messages,python,project,project-run,
   local,local-files,local-exec,local-uv,local-state,local-types,api,graph,console,maintenance,
   skills,seed,env,model-env,paths,stats,runtime-env,types}.ts`。
   模块资产定位照 SH1 的候选写法：源码树 `modules/memory/` 优先、构建产物 `lib/modules/memory/`
   往上五级回落到仓库/舞台 `modules/memory/`。
3. **测试搬入**：旧包 `tests/` 的 11 个文件 → `modules/memory/test/`，只把 `import('../x.js')`
   改成 `import('../src/host/x.ts')`；断言一条没改。`node --test modules/memory/test` = 360/0/0。
4. `modules/memory/project.json` 加 `test` + `verify`（typecheck + test），`tsconfig.json` 加
   `types: ["node"]` + `allowImportingTsExtensions`；`module.json` 描述改成真实宿主。
5. `dsh-harness:manifest:write` 重生成（只有 `src/generated/modules.ts` 的 description 变）。
6. `libs/dsh-api` 重生成：`inventory.mjs --write`（+15 处使用；新模块的 `inject/on/get` 计入）。
7. 隔离 DSH 实测脚本 `docs/plan/worklog/me1/isolated-dsh.mjs`（端口 13212、只装 dsh-harness）
   33/33 PASS（证据 `evidence/isolated-dsh.out`）。
8. 反向验证：改坏 `/dsh-horon/_dsh/` 前缀与工具名 `horon` → 对应测试红；还原 → 360/0/0 绿
   （`evidence/reverse-red.out` / `evidence/reverse-green.out`）。

## 需要知道的取舍

- **K6 匿名信息路由 `/api/harness/memory/info` 只在最小夹具上注册**：`packages/dsh-harness/test/
  kernel.test.mjs`（只读）用「没有 `inject` 的 ctx」断言 memory 行注册且只注册这一条 exact 匿名路由；
  而冻结的旧包行为测试 `routes-auth.test.mjs` 断言「插件注册一条 prefix 路由、`routes[0].path ===
  '/dsh-horon'`」。两者只能靠 ctx 形状区分：真实 cordis ctx 一律有 `inject`，走真实装配；
  最小夹具没有 `inject`，只注册信息路由。真实 DSH 里 `/dsh-horon` 路由本身已证明这一行装上。
- `modules/memory` 不 import 任何旧插件包；路径、工具、skill、数据目录全部按旧包语义。
- 未做（按任务书分给后续）：驾驶舱四页（ME2）、审核/解剖进驾驶舱（ME3）、删旧控制台与旧包（ME4）。
  发布用的 `horon-src/` 组装脚本（旧包 `scripts/assemble.mjs`）仍留在旧包，随 ME4 一起处理。
