# E2 工作记录（PROGRESS）

分支 `wp/e2`，基于 `189dab4`；工作树 `/home/xirizhi/work/worktrees/dsh-plugins/e2`。

## 基线（改动前实测）

- `pnpm install --frozen-lockfile --offline`：ok。
- `pnpm nx run mod-credentials:verify`：158 tests / 158 pass / 0 fail。
- `pnpm nx run mod-distribution:verify`：58 tests / 58 pass / 0 fail。
- 缺口复现（`DSH_BIN=<真 DSH lib/bin.js>` 跑 facade 用例）：11 pass / 1 fail，失败信息
  `deps.ctx.isolate is not a function`（真实 `@deepseek-ai/dsh-credentials-local` 被加载）。
- `any` 计数（`grep -rc "\bany\b" modules/credentials/src`）：`any` 词频合计 661；
  按文件分布见下（量法：`grep -rho "\bany\b" ... | wc -l`）。
- 原型拼装计数：`grep -rn "Object.defineProperty|Object.create|Object.assign|prototype"` = 14 行，
  其中真正的「拼装」只有 `lib/session.ts:278` 的 `Object.assign(VaultSession.prototype, …)`，
  其余是 `Object.prototype.hasOwnProperty.call` 之类的判定。
- release drill：46 项检查（0/0b 桩自检 2 + A1–A12 + B1–B30 + 收尾 2）。

## 计划

1. credentials：DSH 根解析统一（DSH_BIN / K13_DSH_BIN / PATH / 软链 / 直接 lib/bin.js），
   `DSH_MODULE_ROOT` 设为权威根 → 测试里「缺依赖」可确定复现；补 isolate 能力检查与三种来源用例。
2. distribution：受管清单只有 `dsh-harness` 的单包路径，删多包遍历/分支；保留 `plugin_updater` 契约。
3. release drill B 段：升级到 0.2.0 后补 horon 工具/技能/审核/回退/404 真断言。
4. credentials：`any`/原型收敛（改前改后计数），删迁移后冗余路径。
