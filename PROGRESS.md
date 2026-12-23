# K12a · PROGRESS

工作树：`~/work/worktrees/dsh-plugins/k12a`（分支 `wp/k12a`，基于 `refactor/harness` `aa56e3d`）
任务书：`docs/plan/briefs/K12a.md`（lead 工作树）

## 基线（2026-12-23 开工，必录）

先跑官方入口：

```bash
cd ~/work/worktrees/dsh-plugins/k12a
pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system --outputStyle=static
```

退出码 0；测试器自报：

| 包 | tests | pass | fail | skipped | todo |
| --- | --- | --- | --- | --- | --- |
| dsh-cockpit | 4 | 4 | 0 | 0 | 0 |
| dsh-leftpanel | 49 | 49 | 0 | 0 | 0 |
| dsh-design-system | 6 | 6 | 0 | 0 | 0 |

另外单跑三包的 `node --test "test/*.mjs"` 复核了同样的 4 / 49 / 6，且三包的
`syntax-check` / `build --check` / `kit-types --check` / `spec validate` 都是通过（退出码 0）。
**验收基线 = 4 / 49 / 6，只许 ≥。**

## 步骤

- [x] 读完 M1-RULES.md、K12a.md、三个包的 AGENTS.md 与 README.md
- [x] 基线跑完并记下（见上）
- [x] cockpit 新测试：`test/pages.test.mjs`，4 → **15** 项（+11）
- [x] leftpanel 新测试：`test/client-boundaries.test.mjs`（+12）、`test/host-state.test.mjs`（+8）、`test/helpers/browser.mjs`（共用桩，不是测试文件），49 → **69** 项
- [x] design-system 新测试：`test/design-switch.test.mjs`（+8）、`test/helpers/browser.mjs`（共用桩），6 → **14** 项
- [x] 反向验证（红 → 还原 → 绿），三包各做一次，详见 `RESULT.md` 与 `/tmp/k12a-{red,green}-*.log`
- [x] 三包 verify + run-many 验收（15 / 69 / 14，0 失败 0 跳过，退出码 0）
- [x] RESULT.md / BLOCKED.md / 提交

提交：`wp/k12a` 上的 `test(cockpit,leftpanel,design-system): pin host-side behaviour`；
提交后 `git status --porcelain | wc -l` = 0。没有起任何常驻进程 / DSH / 浏览器。

## 三包 verify（新增测试后）

```bash
pnpm -s nx run dsh-cockpit:verify --outputStyle=static       # tests 15 pass 15 fail 0 skipped 0
pnpm -s nx run dsh-leftpanel:verify --outputStyle=static     # tests 69 pass 69 fail 0 skipped 0
pnpm -s nx run dsh-design-system:verify --outputStyle=static # tests 14 pass 14 fail 0 skipped 0
```

三个都退出码 0（eslint 那 10 条 warning 是仓库里 `apps/mobile`、`dsh-mobile-plugin` 原有的，0 error）。

## 发现但没动手（详见 BLOCKED.md）

- leftpanel 在运行时把「集合模式」从开切到关，`paint()` 不会 `unmountCollection()`：集合行、卡片与
  `<nav>` 的 sticky 标记留在 DOM 里（面板行会恢复显示，集合行不会消失）。既有测试只覆盖了「启动时就是关」。
- cockpit `pageLabel()` 没包 try/catch：label thunk 抛错会让 `readPages` 整个抛出去；leftpanel 的
  `resolveLabel()` 是包了的。没有写失败测试钉住它，只在 BLOCKED.md 记录。
