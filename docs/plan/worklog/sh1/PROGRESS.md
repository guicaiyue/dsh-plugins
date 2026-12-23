# SH1 · 进度

工作包：SH1（外壳 · 设计系统）。分支 `wp/sh1`，工作树 `/home/xirizhi/work/worktrees/dsh-plugins/sh1`。
基线：`refactor/harness` 的 `f843ff6`（M1 + K8 检查合入）。

## 步骤

- [x] 0. 读懂现状：M2-RULES / SH1 任务书 / 旧包 `packages/dsh-design-system`（index.js、src/client.js、
      scripts/build.mjs、test/*、skills/dsh-design）/ 装配链（module.json → generate.mjs → cordis.patch.yml +
      exports/files + src/generated/modules.ts → tsdown lib/ + dist/）/ 设计门禁三件 / K8 的检查结论。
- [x] 1. `pnpm install --frozen-lockfile --offline`（工作树没有 node_modules）。
- [x] 2. 搬（提交 1）：新建 `libs/ui`（Nx `ui`、`@dsh-harness/ui`、`type:shared`、零运行时依赖）
      —— 设计数据（ui-spec / designs/*.json / active / dsh-map）、kit.css、samples、schema 原样搬进
      `libs/ui/design`、`libs/ui/spec`；旧包 `scripts/build.mjs` 的 token/kit/gallery 生成逻辑搬成
      `libs/ui/scripts/build.mjs`，产物从 `client/client.js` 改成 `src/generated/design-data.ts`（+ `--check`）。
      逐字节核对：生成出来的 DESIGN_CSS / GALLERY / META / HOST_TOKENS 与旧包 `client/client.js` 里
      对应常量**完全一致**（CSS 114103 B、gallery 63393 B、meta/host token JSON 相同）。
- [ ] 3. 改（提交 2）：`modules/shell` 换成真正的设计系统页（页面 key `design-system`、标签「设计系统」、
      order 5），`src/host/index.ts` 保留匿名信息路由 + 注册 `dsh-design` skill，`skills/dsh-design/` 搬进来，
      `project.json` 补 `verify`（typecheck + node --test），测试从旧包搬并按新结构改写。
- [ ] 4. 装配：`manifest:write` → `manifest:check` → `dsh-harness:build`，同步 K6 的敏感测试（删/改前先看
      BLOCKED 里 K8 返修的地界）。
- [ ] 5. 验收全跑 + 反向验证红→绿（改坏一个设计令牌 / 页面登记）。

## 现在卡在哪

见 `BLOCKED.md`：`pnpm -s run lint:design` 与 `node tools/design/cli.mjs baseline --check` 在**基线提交
`f843ff6` 上就已经是红的**（`packages/dsh-harness/src/client/entry.tsx` 两处 `style={{ padding: 24 }}`，
K6 的 `fc2d689` 引入），不是 SH1 造成的；修它在 `packages/dsh-harness/src/**`（SH1 地界外）。
