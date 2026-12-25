# MB1 + MB2 · 移动端搬回旧仓并独立验证
坐标：旧仓 `/home/xirizhi/Projects/dsh-mobile-plugin`（main `870edc60`，**有 2 个未提交改动 `lib/remote/tunnel-helper.cjs`、`lib/tailcat/host-process.cjs` 与未跟踪 `P2`——绝不 reset/stash/checkout/覆盖它们**）。
在新分支 `m4/mobile-back` + 独立干净工作树 `~/work/worktrees/dsh-mobile-plugin/mb1`（`git -C ~/Projects/dsh-mobile-plugin worktree add ~/work/worktrees/dsh-mobile-plugin/mb1 -b m4/mobile-back 870edc60`）里工作。不 push、不打标签、不发布、不动主工作区/真实 `~/.dsh`、`~/.horon`。端口 13370–13373（隔离 HOME/DSH_HOME 都钉 `/home/xirizhi/work/tmp/2026-12-25/iso-mb1/…`）。

来源：monorepo `/home/xirizhi/work/worktrees/dsh-plugins/lead` 的 `a2a7f58`（= main，含 0.1.0 全部改动；`8801c47` 仅文档；G 轮已把移动端 flake 修好）。先读 `docs/plan/merge-mobile-plugin.md`（合并进 monorepo 的方案，反着用它的映射表 §2/§3.10）与 `docs/plan/plugin-merge-dev-plan.html` 的 MB1–MB5 节。

## MB1 搬回
1. 映射：对照 monorepo 当前树与旧仓 `870edc60` 树，把移动端内容放回旧仓布局：
   - `packages/dsh-mobile-plugin/**` → 旧仓**仓库根**（`lib/`、`host.js`、`package.json`、`test/`、`scripts/`、`config/`、`extension-registry/`、`docs/` 等；旧仓根另有 `dsh-mobile-credentials/`、`extensions/`、`locale/`、`assets/`、`README*.md`、`screenshots.json` 等保留旧文件，冲突时以 monorepo 当前版本为准、旧仓独有的保留）；
   - monorepo `apps/mobile`、`apps/panel`、`tailcat-host`、`packages/{protocol,remote-engine,test-fixtures,devtools}` → 旧仓同路径；
   - monorepo 根级移动端文件（`.github/workflows` 里 mobile/app/release-app 相关、`pnpm-workspace.yaml` 的 apps/packages 项、根 `package.json` 的 mobile/tailcat 脚本、`cordis.mobile-host.yml`、`tools/*tailcat*` / `tools/mobile*` 等，按 monorepo 里 `packages/dsh-mobile-plugin` 和根目录引用实际判断）→ 放回旧仓对应位置；旧仓已禁用的 npm/app 发布 workflow 保持禁用口径（见旧仓 `870edc60` "ci: disable npm and app release workflows"）。
   - 用 `git -C monorepo log`（如 `fcd2f74` 及其后）列出 mobile 相关文件核对无遗漏；monorepo 里只属它的东西（harness 化包装、Nx project 适配、`tools/baseline` 等）不要搬回。
2. 旧仓 `pnpm-workspace.yaml`/`package.json`/lock：以旧仓为基，把 monorepo 新加的 workspace 包/脚本/依赖合回去（注意 monorepo 用 pnpm 12.16.1、Node 26.15.1、workspace 协议；旧仓独立仓可用 `workspace:*`）；`pnpm install` 生成旧仓自己的锁文件。保留旧仓的 test 脚本口径（`test`、`test:packages`、`test:app`、`quality`、`verify`、`panel:build`、`release:check` 等；把 monorepo 里移动端新的 quality 步骤合入）。
3. 提交在 `m4/mobile-back`（可多笔小提交）。**验收**：`git -C ~/Projects/dsh-mobile-plugin status --porcelain` 仍是原来 `M lib/remote/tunnel-helper.cjs`、`M lib/tailcat/host-process.cjs`、`?? P2` 三项，且三文件内容哈希与开工前一致（开工前后各记一次）；新工作树干净。

## MB2 旧仓独立验证（不依赖 monorepo 任何文件）
- `pnpm install`、`pnpm verify`（含 test / test:packages / test:app / quality）、`pnpm panel:build` 后 `git status` 无面板产物漂移、Go：`cd tailcat-host && go vet ./... && go test ./...`、`node tools/build-tailcat-helper.mjs`（如脚本存在）与 `check:tailcat`、APK debug 构建（`apps/mobile/android/gradlew assembleDebug`，ANDROID_HOME=/opt/android-sdk；若 SDK/网络受限如实记录卡点与日志，不伪造）。
- 起隔离 DSH 装旧仓插件做最小冒烟（`/api/mobile/v1` 路由、`host.js` 加载；用旧仓自带脚本或最小自写 probe，端口 13370–13373，DSH_HOME/HOME 钉隔离；可参考旧仓 docs/scripts 与 monorepo 的 `check-isolated` 做法）。
- 发布流程检查：`release:check`/preflight 脚本跑通（不发布）；核对 `apps/mobile/android` 签名 secrets 所需名称，**只核对旧仓是否已配置名称/准备状态，不读取/不传递任何密钥值，不从本仓库复制 secrets**。
- 写 `~/work/worktrees/dsh-mobile-plugin/mb1/docs/plan/worklog/mb1/{RESULT,BLOCKED,PROGRESS}.md`（映射表、文件数、命令与输出、卡点）。上下文快用完先提交并写 PROGRESS。最后按 M2-RULES 交付格式。
