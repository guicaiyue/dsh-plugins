# E2 工作记录（PROGRESS）

分支 `wp/e2`（基于 `189dab4`）；工作树 `/home/xirizhi/work/worktrees/dsh-plugins/e2`。
隔离坐标：`/home/xirizhi/work/tmp/2026-12-23/iso-e2/…`，端口 13314–13316（演练 A1/A2/B）。

## 基线（改动前实测）

- `pnpm install --frozen-lockfile --offline`：ok（node v26.15.1）。
- `pnpm nx run mod-credentials:verify`：158 tests / 158 pass。
- `pnpm nx run mod-distribution:verify`：58 tests / 58 pass。
- 缺口 1 复现：`DSH_BIN=<真 DSH lib/bin.js>` 单跑 facade 用例 = 11 pass / 1 fail，
  报 `deps.ctx.isolate is not a function`（真实 `@deepseek-ai/dsh-credentials-local` 被加载）。
- `any` 量法 `grep -c "\bany\b"`：`modules/credentials/src` 合计 440；宿主顶层（不含 `lib/**`）24。
- 原型拼装量法（`Object.defineProperty|Object.create|Object.assign|prototype`）：14 行，真正的拼装只有
  `lib/session.ts:278` 的 `Object.assign(VaultSession.prototype, …)`（迁移期为保住原型链/`this` 绑定的分文件装法）。
- `release:drill`（`--only b` 也实测过）：46 项检查。

## 已完成

1. **credentials · DSH 依赖控制**（提交 `877ff2f`）
   - `src/host/dsh-modules.ts`：`resolveDshInstall` / `resolveRoots` 统一归一四种来源
     （`DSH_BIN`、`K13_DSH_BIN`、PATH 上的 `dsh`、进程自身 `argv[1]`），每条来源都认
     「直接 `lib/bin.js` / npm 软链 / npm 垫片 `<prefix>/bin/dsh` / 包装脚本」；
     `DSH_MODULE_ROOT` 设为**权威根**（设了就只认它，不回落 argv[1]/PATH/hoist）——测试能钉住
     「缺依赖」，不会因为机器装了真 DSH 就加载真模块；`importDshModule` 解析不到时点名模块名与试过的根。
   - `src/host/backends.ts`：`requireIsolate` 把 `TypeError: deps.ctx.isolate is not a function`
     换成明确错误（且**在导入模块之后**才检查，缺依赖仍先报模名）。
   - 测试：`test/credentials.dsh-runtime.test.mjs`（新 5 条：四来源同一安装 / 解析失败点名每源 /
     非 DSH 文件拒绝 / 权威根不加载真模块 / 假 ctx 无 isolate 明确报错）；
     `test/credentials.facade.test.mjs` 冷启动用例把 `DSH_MODULE_ROOT` 钉到空桩目录，并反向断言
     `backendError` 点名桩根。
   - 红→绿：同一条命令 `DSH_BIN=<真 DSH> node --test …/credentials.facade.test.mjs`
     改前 11 pass/1 fail（isolate），改后 12/12 pass。`mod-credentials:verify` 158 → 163。
2. **distribution · 单包收敛**（提交 `0209890`）
   - `updater.ts`：`selfEntry()` 取归一化后唯一受管条目；`state()` 用单条候选/单条 bundle，
     `packages` 一条（数组形状不变）；`resolveEntry` 只认本合包 name/dir/pack；`updatePackage` 直接取那条。
   - `http.ts`/`tool.ts`：`all=true` 与点名本合包归一成同一个 selector，不再遍历 `config.managed`。
   - 新测试：绕过归一化直接给 handler「旧八包形状」的 managed，断言 `all=true` 只调用一次
     `updatePackage` 且目标是 `dsh-harness`。`mod-distribution:verify` 58 → 59。
3. **credentials · any / 重复路径收敛**（提交 `c12acf6`）
   - 计数（同量法，改前 `189dab4`）：`src` 合计 440 → 432；宿主顶层 24 → 16
     （dsh-modules 2→0、backends 1→0、notifier 2→0、facade 7→3、types 10 保留并已在文件里说明是
     DSH 互操作接缝）。`mod-credentials:verify` 仍 163 pass。
   - 删重复路径：`credentials.self-check.test.mjs` 里手抄的 DSH 入口解析（75 行）删掉，改用 src 的
     `resolveDshInstall`（一条解析路径、两处共用，断言不减）。
4. **release drill · 升级后 Horon 复验**（改动在 `tools/release/check-release-drill.mjs`）
   - B 段升级到 0.2.0 重启后新增 B25–B35 十一条真断言：
     运行时 ready（轮询 120s，实测 uv 建 venv 用了 98s）、`/dsh-horon/api/reviews` 真数组、
     `/dsh-horon/` 404、`horon` 工具定义、命令面（`compile` 被拒 / login·create·read 被接受）、
     login 真跑、create_concept→read_concept 真写读、技能 `horon-cli`+`horon-project` 真注册且正文来自运行时手册、
     种快照后 reviews 出现该概念、approve 生效并消失、rollback 把正文回退到 original_value。
     原 B25–B30（页面 12 页）顺延为 B36–B41。
   - 工具/技能用子进程跑**真实模块代码**（只替身 `ctx.tools.register` / `ctx.skills.registerProvider` 接缝），
     Horon CLI 与运行时环境（`HORON_DB`/`HORON_ROOT`/venv python）取自同一份 `settings()`；
     审核快照用 `node:sqlite` 种进隔离库（上游只在 remote 模式写快照）。
   - `--only b` 实测：45 PASS / 0 FAIL。

## 实测结果（全量）

- `mod-credentials:verify`：163 / 163 pass。`mod-distribution:verify`：59 / 59 pass。
- `release:drill`（隔离，端口 13314–13316）：**57 PASS / 0 FAIL**（基线 46）。
- 门禁：`dsh-harness:manifest:check`、`dsh-harness:build`、`dsh-api:inventory:check`、
  `contract-guard:verify`、`npx eslint modules libs packages/dsh-harness`（exit=0）、
  `workspace-tools:deps`、设计三件、`pnpm agent:verify`（7/7 门禁、1301 tests / 0 fail）全绿。
- 详见 `RESULT.md`。
