# F1b · PROGRESS

分支 `wp/f1b`（基于 `99e287f`），工作树 `/home/xirizhi/work/worktrees/dsh-plugins/f1b`。
任务书：`docs/plan/briefs/F1b.md`。

## 已完成

1. **共享解析落地**：新增 `libs/kernel/src/registry-payload.ts`（从 `browser.ts` 导出）：
   - `readActiveModules` / `readModules`（原 entry、shell 各一份 → 一份）；
   - `readRowActive` + `readRootActive`：载荷行带 `fiberState`/`fiber`/`disabled` 时复用
     `loader-state.ts` 的 `isRowActive`（不再手写 `active === true`）；只有旧形状布尔 `active` 才读它；
   - `activePagesOf`：「活跃模块 → 页面」的唯一遍历（entry `selectPages` 与 shell `pagesFromModules` 共用）；
   - `fetchRegistryPayload`：同路径**并发**读取共用一次 `no-store` 请求（入口与驾驶舱不再各发一次），
     请求结束即清（不缓存实时行状态）。
2. **entry 改用共享实现并删旧**：`packages/dsh-harness/src/client/entry/pages.ts` 删掉
   `readActiveModules` / `readRootActive`；`apply.ts` 改用 `fetchRegistryPayload` +
   共享 `readActiveModules/readRootActive`；`labels.ts` 过期注释改正。
3. **shell 改用共享实现并删旧**：`modules/shell/src/client/cockpit/registry.ts` 删掉
   `readActiveModules/readRootActive/readModules/fetchRegistry/RegistryPayload`；
   `install.ts` 改 import 共享实现；`pages.ts` 的 `pagesFromModules` 改用 `activePagesOf`。
4. **测试**（只增不减）：
   - `libs/kernel/test/registry-payload.test.ts`（+7）；
   - `packages/dsh-harness/test/entry.test.mjs`（+1 跨包耦合；+1 处「注册表只读一次」断言）；
   - `modules/shell/test/shell.cockpit.test.mjs`（+1 跨包耦合；+1 处「注册表只读一次」断言；
     旧「根行不活跃」夹具按真实载荷形状改为 `disabled:true` 并补「原始状态字段优先」断言）。
5. **文档**：`modules/shell/README.md`、`packages/dsh-harness/README.md`、`entry/labels.ts` 注释更新。
6. **inventory 重录**：`node libs/dsh-api/scripts/inventory.mjs --write`（71 uses / 37 names，
   只有 `modules/shell/src/client/cockpit/install.ts` 的 slot 行号 4 处平移）。

## 已跑（绿）

- `kernel:verify` 121/121（+7）；`dsh-harness:verify` 44/44（+1）；`mod-shell:verify` 95/95（+1）。
- `agent:verify` 7/7，9 包 1325 测试（基线 1316，+9：dsh-harness +1 / kernel +7 / mod-shell +1）。
- `contract-guard:verify` 41/0；`manifest:check`；`inventory:check`；`boundaries`（eslint）；
  `deps`；设计三件（lint / baseline / tokens）；`dsh-harness:build`。
- 隔离素材：`assemble-horon --repo /home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo` 已就位。

## 已跑（隔离实测 / 反向 / 收尾）

- K13（`K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-f1b/k13 K13_PORT=13334`）**17 passed (2.1m)**；
  12 页 0 console error / 0 未捕获 / 0 失败请求；端口 13334 收尾空闲。
- `check-isolated`（`HARNESS_CHECK_PORT=13336 HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-f1b/isolated`）
  **81 PASS / 0 FAIL**；`残留进程（13336）：无`。
- 反向红→绿两组：活跃判定（kernel 5/2 红、shell 94/1 红 → 还原 7/7、95/95 绿）；
  `PAGE_REPLACES_SLOT_PRIORITY` -1→0（entry 12/2 红、shell 20/1 红 → 还原 14/14、21/21 绿）。
- 提交：`9d00da6`（kernel 共享层）、`677c3df`（entry/shell 迁移 + 测试 + 文档 + inventory + worklog）。
- 端口 13334–13337 空闲；无遗留 DSH/playwright 进程；`git status --porcelain` = 0。

## 交付

- `RESULT.md`（结构变化 / pin / 等价证明 / reader-load 前后行数 / 命令与数字 / 遗留）；
  `BLOCKED.md`（无阻塞；记 3 条非本包观察）。
