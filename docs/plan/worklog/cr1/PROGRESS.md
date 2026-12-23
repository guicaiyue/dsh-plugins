# CR1 · 进度

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/cr1`，分支 `wp/cr1`（基于 `refactor/harness` 的 `26fa3d9`）。

## 状态：完成（宿主搬完 + V6 门面落地 + 124 条测试 + 隔离 DSH 实测 + 反向验证）

| 提交 | 内容 |
| --- | --- |
| `e652ba4` | 搬：`packages/dsh-credentials-vaultwarden` 的宿主与 99 条测试原样进 `modules/credentials/`（`.mjs`，只改相对 import） |
| `7033be6` | 改：宿主改 TypeScript、session 拆 7 个文件、V6 门面行（volatile 后端切换 / 隔离 local 后端 / 写串行化 / 自检 / notifier），新增 25 条测试 |
| 见 `git log` | 文档与实测脚本（`docs/plan/worklog/cr1/**`） |

## 做过的事

1. `pnpm install --frozen-lockfile`（工作树原本没有 `node_modules`）。
2. `pnpm -s nx g tools:add-module credentials` 建模块；`pages: []`（页面留 CR2），删掉骨架页面与骨架路由测试。
3. commit 1「搬」：`index.js` + `lib/**` → `src/host/**`（`.mjs`，只把 `'.js'` 改成 `'.mjs'`）；16 个测试文件里的 99 条连
   `helpers.mjs`/`mock-vault.mjs`/`concurrent-writer.mjs` 一起搬，import 改到 `../src/host/lib/*.mjs`。
   101 条（99 + 2 条清单骨架）全绿，`mod-credentials:verify` exit 0。
4. commit 2「改」：
   - `.mjs` → `.ts`；`session.js`（1254 行）按职责拆成 `session.ts`(388) / `session-state.ts`(175) /
     `session-sync.ts`(209) / `session-write.ts`(349) / `session-auth.ts`(111) / `session-legacy.ts`(283) /
     `session-shared.ts`(60)：方法体逐字搬迁，末尾 `Object.assign(VaultSession.prototype, …)` 装回原型，
     `interface VaultSession` 合并签名（行为零改动，单文件都 ≤ 400 行）。
   - 类型化：用编译器诊断驱动三次 codemod 补 `: any`（参数/绑定模式/变量）、补 `declare` 类字段
     （TS 6 在 `useDefineForClassFields` 下不再从构造函数赋值推断字段）、`= {}` 默认参数补 `: any`；
     之后剩 71 条按语义手改（错误码表索引、headers、metadata/patch 对象、catch 变量、DSH 类型声明等）。
   - 新增门面：`index.ts`（行入口，`Config` 四字段全 `.volatile()`，`ctx.provide('credentials', …)`）、
     `facade.ts`（9 方法转发、先换指针后拆旧、失败保留旧后端、写串行化+切换排空）、`backends.ts`
     （local=内置 provider 挂 `ctx.isolate('credentials')`；vaultwarden=旧 `createProvider()`）、
     `notifier.ts`、`self-check.ts`、`dsh-modules.ts`（运行时按 DSH 安装位置解析 `@deepseek-ai/*`）、`types.ts`。
   - 测试：旧 99 条改 import 到 `src/host/**` 后仍全绿；新增 25 条（facade 12 / backends 6 / self-check 5 / 清单 2）。
5. 验收全跑（见 `RESULT.md`），隔离 DSH 实测 `isolated-dsh.mjs` 43/43 通过，反向验证 `reverse-verify.mjs` 13/13 通过。
6. 模块 `README.md` / `AGENTS.md` 写清行为契约（含继承旧包的 11 条硬约束）。

## 坑（留给下一个人）

- **内置 `credentials` 行没人停用**：`module.json` 只能 insert 行；门面行与 DSH 内置 `credentials` 行同时提供
  同一个服务名会撞。隔离实测在用户层补丁里停用；合包要主会话裁决（见 `BLOCKED.md` 第 1 条）。
- `$DSH_HOME/.credentials.yaml` 必须是 `0600`：内置 local provider 会拒绝可被他人读的文件（第一次实测就栽在这）。
- 反向验证脚本会临时改源码再还原；它跑完用 `git status` 自证没有残留。

## 里程碑

- 02:07 开工（读任务书 / 旧包契约 / V6 结论）
- 02:20 建模块 + commit 1（101 测试绿）
- 03:12 commit 2（TypeScript + 门面，124 测试绿，全部静态门禁绿）
- 03:35 隔离 DSH 实测 43/43
- 03:40 反向验证 13/13
