# K13 · PROGRESS

工作树 `~/work/worktrees/dsh-plugins/k13`，分支 `wp/k13`，基于 `refactor/harness` 的 `3803a3f`。
只写了 `packages/dsh-harness/{package.json,tests/pages/**}`、`docs/plan/worklog/k13/**`、`iso-k13/`。

## 步骤

1. **读输入**：`M1-RULES.md`、`K13.md`、`LEDGER.md`、`tools/contract-guard/identifiers.json`
   （10 条 `cockpit.page.*` key）、`packages/dsh-cockpit/client.js`、八个包的 `cordis.patch.yml`
   与 client 入口、`dsh-credentials-vaultwarden/README.md` + `test/mock-vault.mjs`。
2. **工作树依赖**：`pnpm install --offline --frozen-lockfile --ignore-scripts`（752ms，未改 lockfile；
   加了 `packages/dsh-harness/package.json` 后再跑一次，`Lockfile is up to date`，退出 0）。
3. **手工探测真实 UI**（先在 `iso-k13/` 起 DSH + 八个包，用 playwright 库 + 本机 Chrome）：
   - DSH：`node ~/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js web --no-open
     --host 127.0.0.1 --port 13187 --trusted-host 127.0.0.1:13187`，日志里 `dsh web: http://...?token=...`；
     无令牌 401、带令牌 303（`fetch(..., { redirect: 'manual' })`）。
   - `dsh plugin --profile web add <包目录>` 走 pnpm，把包装成 `link:<目录>` 并**自动追加进**
     `profiles/web/package.json` 的 `dsh.profile.bundles`。
   - 八包中只有 `dsh-archify-projects` 需要构建产物（`dist/`、`lib/` 是 `.gitignore` 的，checkout 里没有）；
     其余七包 `main`/`exports` 目标都在库里。
   - 驾驶舱入口：DSH 首页 → 左栏 leftpanel 的「集合」按钮（`[data-dsh-leftpanel-collection]`）
     **hover** 打开浮层 `.lp-fly` → 点 `.lp-fly-item[data-id="cockpit"]` → `.dwc-root`。
     （有选中项时 click 会直接打开那个面板而不是浮层，所以用 hover 统一处理。）
   - 驾驶舱标签 `.dwc-tab`（role=tab），页面内容挂在 `.dwc-content > [data-plugin][data-slot="cockpit.page"]`。
   - 10 个页面按 `order`：design-system(5)、archify(16)、horon(20)、horon-graph(22)、horon-settings(25)、
     credentials-vaultwarden(30)、horon-maintenance(30)、context-domains(35)、context-domains-presets(36)、
     plugin-updater(40)。同为 30 的实测顺序是「凭证库」在「Horon 维护」前。
   - 每页根选择器（唯一命中，逐个验证过）：见 `tests/pages/baseline.json` / `page-catalog.mjs`。
4. **发现并解决的三个环境坑**（都是实测，不是猜的）：
   - **Playwright 默认 locale 是 en-US**：DSH 界面跟 `navigator.language` 走，所以页面/弹窗文案是英文
     （「Preview Notice / Continue」），baseline 的 zh 标签对不上。测试所有 context 固定 `locale: 'zh-CN'`。
   - **两层开屏弹窗**：全新 DSH_HOME 首次打开有「预览版说明」（role=dialog，按钮「继续」）→ 点完后出现
     「开始使用」登录提示（按钮「关闭」）。不点掉的话铺满页面的 `_7dXmda_mask` 会让 hover/click 永远
     「intercepts pointer events」（Playwright 无 actionTimeout，会一直等到测试超时）。
     处理：`dismissStartupDialogs` 在 `role=dialog` 范围里轮询「继续」「关闭」。
   - **credentials-vaultwarden 装上后默认不可用（不配三项 DSH 起不来令牌）**：`dsh plugin add` 会把
     bundle 选进 profile，但 bundle 的配置是 `{}`；DSH 启动时 `authentication-token` 行报
     `VaultwardenError: Vaultwarden credentials are not configured`（另有 remote-connection 同样失败），
     **不打印带 `?token=` 的地址**（进程仍在监听，但 401 且无令牌可用）。README 写明三项必填。
     处理：测试在隔离 profile 用户层写 `serverUrl/account/password` 指向本机假 Vaultwarden
     （复用该包 `test/mock-vault.mjs`，套自签 HTTPS 反向代理，DSH 用 `NODE_EXTRA_CA_CERTS` 信任），
     于是 10 个页面（含「凭证库」）都能打开。详见 `RESULT.md`「换了什么」。
   - **horon-src 不在 checkout**：Horon 图谱页挂载产生 `GET /dsh-horon/_dsh/graph` → 503、
     Horon 维护页 `GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli` → 404，各带一条资源类
     console error。页面本身照常渲染，列入白名单（`baseline.json` 的 `allowedFailures`，带 why）。
   - **archify 构建副本**：把包拷到 `iso-k13/stage/dsh-archify-projects`，把工作树根 `node_modules`
     symlink 进去，跑 `tsdown` + `tsc -p tsconfig.host.json`，再把副本 add 进 profile；工作树不写。
5. **写成交付物**：
   - `packages/dsh-harness/tests/pages/start-dsh.mjs`（启动脚本：隔离检查/清工作区/archify 副本/装八包/
     起假 Vaultwarden/写 profile 配置/起 DSH/等令牌/核对 `/proc/<pid>/environ`；可独立跑）
   - `mock-vaultwarden.mjs`、`page-catalog.mjs`、`pages.spec.mjs`、`README.md`
   - `packages/dsh-harness/package.json`（最小）
6. **首次跑（baseline 不存在）**：`beforeAll` 实测 10 个标签 → 对上 key → 写 `baseline.json`，
   12 条测试全绿（`evidence/green-run.log` 之前那次 1.8m）。
7. **反向验证 A（页面渲染抛错）**：副本 `dsh-plugin-updater`，在 `CockpitUpdaterPage` 开头 throw，
   `K13_PACKAGE_OVERRIDE` 指过去 → **红**（页面「插件更新」（plugin-updater）检查失败，console error
   里就是注入的异常；另 10 条过、汇总点名 plugin-updater）。还原（不带 override）→ 绿。
8. **反向验证 B（入口登记缺失）**：副本 `dsh-context-domains`，删掉「技能预设」的 `cockpit.page` 登记 →
   **红**（标签与 baseline 不一致：缺失页面 技能预设（context-domains-presets）；该页测试报「不在
   驾驶舱标签里」；汇总点名它）。还原 → 绿。
9. **最终验证（最终代码）**：reverse A 红 → reverse B 红 → 还原绿；清理后 `ss -ltnp | grep 13187` 空、
   `iso-k13` 删除、`git status` 只剩交付文件。

## 关键实现点（给后面接手的）

- 验收命令固定为 `cd packages/dsh-harness && pnpm exec playwright test`，**不能带 `--config`**，
  所以没有 `playwright.config.*`：`test.use({ launchOptions: { executablePath: '/usr/bin/google-chrome-stable',
  args: ['--no-sandbox'] } })`、`test.setTimeout(60_000)`、`test.beforeAll` 里 `test.setTimeout(300_000)`
  （Playwright 的 hook 超时要在 hook 内用 `test.setTimeout` 改，第二参数不支持）。
- **测试失败会重启 worker 并重跑 `beforeAll`**（实测）：所以
  - 失败标记 `iso-k13/failed.flag`、逐页结果 `iso-k13/artifacts/results/*.json`、`RUN_ID` 落在隔离目录/环境里
    跨 worker 共享；新 worker 的 `beforeAll` 不删 artifacts（`cleanArtifacts: firstWorker`），
    也不重录 baseline（除非 `K13_UPDATE_BASELINE=1`）。
  - 失败时 DSH 会重新起一遍（约 10 秒/次）。
- `afterAll` 会清 `packages/dsh-harness/test-results`（Playwright 默认 outputDir 的失败 error-context），
  但 runner 在 worker 退出后还会写一次 `test-results/.last-run.json`；提交前已删除该目录（见 `BLOCKED.md`）。
- 失败时保留截图/trace/DSH 日志在 `iso-k13/artifacts/`；成功时删掉 `home/home-user/stage/certs/artifacts`。
