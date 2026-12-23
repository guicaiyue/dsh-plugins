# K13 · RESULT

## 一句话

在 `packages/dsh-harness/tests/pages/` 建成了 Playwright 整包页面测试：隔离 `DSH_HOME` 起 DSH、八个包逐个
`dsh plugin --profile web add`、带令牌进驾驶舱、逐个点开 **10 个页面**，断言根元素出现 + 控制台 0 error +
0 未捕获异常 + 0 不在白名单的失败请求；首跑录 `baseline.json`（key / 顺序 / 标签 / 关键选择器），之后每次对比。
验收命令 `cd packages/dsh-harness && pnpm exec playwright test` **12 passed，退出码 0**；两条反向验证
（页面渲染抛错、页面入口登记缺失）都**红并点名页面**，还原后**绿**。

## 第二轮（独立检查返修，2026-12-23 下午）

独立检查的 5 处全部修掉；新增 1 条测试（现共 **13 条**），`baseline.json` 的白名单补 `method` 并重录。
跑法不变：`cd packages/dsh-harness && pnpm exec playwright test` → **13 passed，退出码 0**（1.7m）。

| # | 检查问题 | 修法 | 反向验证（红 → 还原绿） |
| --- | --- | --- | --- |
| 1 | 运行期 key 没和 baseline 对照（只改 key 仍绿） | 标签测试**逐个点开标签**，从驾驶舱自己的 `localStorage['dsh-cockpit:active']` 读运行期 key，与 baseline 的 key（顺序）逐条比；每个页面测试也断言点开后 active key == baseline key | 副本把 `dsh-plugin-updater` 登记的 `key: 'plugin-updater'` 改成 `'plugin-updater-renamed'`（标签 / 选择器 / 插件名都不动）→ `✘ 2 驾驶舱标签与 baseline 一致`：`第一个不一致在第 10 个页面「插件更新」：baseline="plugin-updater"，运行期="plugin-updater-renamed"`（并列出 10 条逐条对照）；`✘ 12 页面可打开：插件更新` 报 active key 不一致；`✘ 13 汇总` 点名；**3 failed / 10 passed**。还原 → 13 passed。`evidence/round2-key-rename-red.txt` |
| 2 | 白名单不比较请求方法（同路径 POST 404 被放行） | 白名单条目带 `method`；失败请求按 **method + 路径（含 query）+ 状态码** 匹配；浏览器资源类 console error 不带 method，按「已放行的失败请求」逐条配发额度（同路径同状态只能抵掉同样多） | 副本在 Horon 维护页挂载时发 `POST /dsh-horon/_dsh/maintenance/manual?name=horon-cli`（实测 POST 也是 404，与白名单 GET 404 同路径同状态）→ `✘ 9 页面可打开：Horon 维护`：`有不在白名单里的失败请求（method + 路径 + 状态码都要对得上）：[{"url":"…/manual?name=horon-cli","status":404,"method":"POST"}]`；同页 GET 404 仍在白名单（记录里两条都在）；**2 failed / 11 passed**。还原 → 13 passed。`evidence/round2-post404-red.txt` |
| 3 | `page-catalog.mjs` 与 `baseline.json` 双源漂移 | 新增测试 1「页面目录 page-catalog 与 baseline 一致」：key / 顺序 / 标签 / 选择器逐条相等，且 `DEFAULT_ALLOWED_FAILURES` 与 `allowedFailures`（method / 路径 / 状态码 / why）逐条相等；两条用 `expect.soft`，漂一处就红 | 临时把 catalog 的标签改成「设计系统（漂移测试）」并清空 `DEFAULT_ALLOWED_FAILURES` → `✘ 1`：同时报「page-catalog.mjs 与 baseline.json 的页面目录不一致…」和「page-catalog.mjs 的 DEFAULT_ALLOWED_FAILURES 与 baseline.json 的 allowedFailures 不一致…」；页面测试仍绿（白名单取自 baseline）；**1 failed / 12 passed**。还原 → 13 passed。`evidence/round2-catalog-drift-red.txt` |
| 4 | 跑完残留 `packages/dsh-harness/test-results/` | 新增 `packages/dsh-harness/.gitignore`：忽略 `test-results/`、`playwright-report/`、`blob-report/`；`afterAll` 仍会清一次 | 跑完 `git status --porcelain` **为空**；`git status --ignored --porcelain packages/dsh-harness/test-results` → `!! packages/dsh-harness/test-results/`（目录在但被忽略） |
| 5 | 硬编码本机路径 | `K13_ISO_ROOT`（默认 `/home/xirizhi/work/tmp/2026-12-23/iso-k13`，`home`/`home-user`/`stage`/`certs`/`artifacts` 都从它派生）、`K13_PORT`（默认 13187，校验 1..65535）、`K13_DSH_BIN`（默认 upstream 的 `lib/bin.js`）、`K13_CHROME`（默认 `/usr/bin/google-chrome-stable`）；README 写清；并写明 `baseline.json` 的 `recordedAt` / `dshHome` / `dshVersion` 只是元数据、**不参与对比** | 常量解析：默认值即原值；`K13_ISO_ROOT=…/iso-k13-alt` 生效；`K13_PORT=not-a-port` 被拒绝。整跑：`K13_ISO_ROOT=…/iso-k13-alt`（端口仍 13187）→ **13 passed**，`DSH_HOME=…/iso-k13-alt/home`，且 baseline 里 `dshHome` 仍是旧路径也没影响（元数据不参与对比）。见 `evidence/round2-env-override.txt` |

补充：
- `allowedFailures` 两条补上 `method: 'GET'`，用 `K13_UPDATE_BASELINE=1` 重录（页面 / 顺序 / 选择器 / 白名单 why 与上一版一致，只多 method 与新的 `recordedAt`）；见 `evidence/round2-baseline-rerecord.txt`。
- 失败断言顺序调整为「未捕获异常 → 不在白名单的失败请求（带 method）→ 网络层失败 → 不在白名单的 console error」，这样同路径不同方法时先看到的是「哪个 method 的请求没被放行」。
- 上一轮的 evidence 日志当时是 `.log`，被根 `.gitignore` 的 `*.log` 忽略、**实际没进 git**；本轮把 `evidence/` 下的日志全部改名为 `.txt` 并入库（`green-run.txt`、`first-run-record.txt`、`reverse-A/B-*.txt`、`round2-*.txt`）。
- 最终绿跑：`evidence/round2-green-run.txt`（13 passed，1.7m，10 个页面全部打开，控制台 0 error、0 未捕获异常、0 失败请求、白名单命中 4 条）。
- 端口：全部验证只用 **13187**（K5 的 13188 曾被我一次端口覆盖验证挡过，已停；之后不再用其它端口——`K13_PORT` 覆盖只做常量解析验证，不启动 DSH）。清理日志里的端口也改成跟着 `PORT` 走（原先硬编码 13187）。

## 交付物（全部在 K13 允许的写入范围内）

| 文件 | 说明 |
| --- | --- |
| `packages/dsh-harness/tests/pages/pages.spec.mjs` | 12 条测试：标签 vs baseline + 10 个页面各一条 + 汇总 |
| `packages/dsh-harness/tests/pages/start-dsh.mjs` | 启动脚本（隔离检查 / 清工作区 / archify 构建副本 / 装八包 / 假 Vaultwarden / profile 配置 / 起 DSH / 等令牌 / 杀进程 / 清理）；可独立跑 |
| `packages/dsh-harness/tests/pages/mock-vaultwarden.mjs` | 本机假 Vaultwarden（HTTPS 包装，外部服务替身） |
| `packages/dsh-harness/tests/pages/page-catalog.mjs` | 10 个页面的 key / 标签 / 选择器 / 来源行 + 允许失败白名单 |
| `packages/dsh-harness/tests/pages/baseline.json` | 录好的基线（含 `allowedFailures`） |
| `packages/dsh-harness/tests/pages/README.md` | 跑法 / 原理 / 白名单 / 限制 / K6 交接 |
| `packages/dsh-harness/package.json` | 最小包声明（K6 合并用） |
| `docs/plan/worklog/k13/**` | 本工作记录 + `evidence/`（红/绿日志、截图、trace） |

没有改仓库根配置、`nx.json`、`pnpm-lock.yaml` 或现有八个包；`pnpm install --offline --frozen-lockfile
--ignore-scripts` 在加了 `packages/dsh-harness/package.json` 后仍 `Lockfile is up to date`（退出 0）。

## 验收 1：`pnpm exec playwright test` 退出码 0，每个页面都打开过、控制台 0 error

```
$ cd packages/dsh-harness && pnpm exec playwright test
Running 12 tests using 1 worker
[k13] 隔离 DSH 已启动：http://127.0.0.1:13187/?token=<...>
[k13] DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-k13/home（DSH 进程 /proc environ 已核对）
[k13] 已装八个包：dsh-cockpit, @xirizhi/dsh-leftpanel, dsh-design-system, dsh-context-domains, dsh-horon,
      @xirizhi/dsh-plugin-updater, @xirizhi/dsh-credentials-vaultwarden, dsh-archify-projects
  ✓  1 驾驶舱标签与 baseline 一致（key / 顺序 / 标签） (2.8s)
  ✓  2 页面可打开：设计系统（design-system） (9.5s)
  ✓  3 页面可打开：架构建模（archify-projects） (9.3s)
  ✓  4 页面可打开：Horon 记忆（dsh-horon） (9.2s)
  ✓  5 页面可打开：Horon 图谱（horon-graph） (9.5s)
  ✓  6 页面可打开：Horon 配置（horon-settings） (9.3s)
  ✓  7 页面可打开：凭证库（credentials-vaultwarden） (9.2s)
  ✓  8 页面可打开：Horon 维护（horon-maintenance） (9.3s)
  ✓  9 页面可打开：技能（context-domains） (9.3s)
  ✓ 10 页面可打开：技能预设（context-domains-presets） (9.3s)
  ✓ 11 页面可打开：插件更新（plugin-updater） (9.2s)
[k13] 合计：控制台 error 0；未捕获异常 0；失败请求 0（白名单命中 4 条）
[k13] 清理：DSH 与假 Vaultwarden 已停止；端口 13187 空闲（ss -ltnp | grep 13187 为空）；
      临时目录已删除（home / home-user / stage / certs / artifacts）
  ✓ 12 汇总：所有页面均已打开，控制台 0 error / 0 未捕获异常 / 0 失败请求（白名单除外） (5ms)
  12 passed (1.7m)
EXIT=0
```
完整输出：`evidence/green-run.txt`。

（以上是第一轮的 12 条；第二轮加了目录一致性测试，现在 13 条，见上面「第二轮」。）

**首次跑录基线**（把 `baseline.json` 移走后重跑，最终代码）：
```
[k13] baseline 已写入 .../packages/dsh-harness/tests/pages/baseline.json（10 个页面）
  12 passed (1.8m)   EXIT=0
```
录出来的页面/顺序/选择器/白名单与之前那份逐字节一致（只 `recordedAt` 变）。
完整输出：`evidence/first-run-record.txt`。

**基线内容**（`baseline.json`，顺序 = 实测标签顺序）：

| # | key | 标签 | 宿主插件 | 根元素选择器 |
| --- | --- | --- | --- | --- |
| 0 | design-system | 设计系统 | dsh-design-system | `.dsg-root[data-dsh-design-system]` |
| 1 | archify-projects | 架构建模 | dsh-archify-projects | `.dap-page` |
| 2 | dsh-horon | Horon 记忆 | dsh-horon | `.dshhw-page:has(h3:text-is("Horon 记忆"))` |
| 3 | horon-graph | Horon 图谱 | dsh-horon | `.dshhw-graph-page` |
| 4 | horon-settings | Horon 配置 | dsh-horon | `.dshhw-page:has(h3:text-is("Horon 配置"))` |
| 5 | credentials-vaultwarden | 凭证库 | @xirizhi/dsh-credentials-vaultwarden | `.dsh-cv-page` |
| 6 | horon-maintenance | Horon 维护 | dsh-horon | `.dshhw-page:has(h3:text-is("Horon 维护"))` |
| 7 | context-domains | 技能 | dsh-context-domains | `.cdx-page:has(.cdx-list)` |
| 8 | context-domains-presets | 技能预设 | dsh-context-domains | `.cdx-page:has(button:has-text("新建预设"))` |
| 9 | plugin-updater | 插件更新 | @xirizhi/dsh-plugin-updater | `.dsh-pu-cockpit [data-plugin-tab="plugin-updater"]` |

10 个 key 与 K10 的 `tools/contract-guard/identifiers.json` 的 10 条 `cockpit.page.*` 完全一致。

**白名单**（只有两条，`allowedFailures`，都因工作树没有 `horon-src/` 这个发布生成物）：
`GET /dsh-horon/_dsh/graph` 503（Horon 图谱页状态探测）、
`GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli` 404（Horon 维护页读说明）。
只放行 URL 路径 + 状态码都对得上的那一条资源类 console error；其余任何 console error / 4xx / 5xx /
网络层失败 / 未捕获异常都算红。

## 验收 2：反向验证（红 → 还原绿）

### 反向 A：把「插件更新」页面入口改坏（渲染时抛错）

副本 `/home/xirizhi/work/tmp/2026-12-23/iso-k13/reverse/plugin-updater`，在 `CockpitUpdaterPage`
开头插入 `throw new Error('K13 反向验证：plugin-updater 页面入口被弄坏（副本，仅用于证明测试会红）')`。

```
$ K13_PACKAGE_OVERRIDE="dsh-plugin-updater=.../iso-k13/reverse/plugin-updater" pnpm exec playwright test
[k13] 使用包覆盖（反向验证/调试）：{"dsh-plugin-updater":".../reverse/plugin-updater"}
  ✓  1..10（其余 9 页 + 标签一致 都绿）
  ✘ 11 tests/pages/pages.spec.mjs:414:3 › 页面可打开：插件更新（plugin-updater） (23.5s)

  1) 页面可打开：插件更新（plugin-updater）
    Error: 页面「插件更新」（plugin-updater）检查失败：locator.waitFor: Timeout 15000ms exceeded.
      waiting for locator('.dsh-pu-cockpit [data-plugin-tab="plugin-updater"]').first() to be visible
      已记录：console errors=[{"text":"Error: K13 反向验证：plugin-updater 页面入口被弄坏（副本，仅用于证明测试会红） ...
      {"text":"slot entry crashed in 'cockpit.page': Error: K13 反向验证：plugin-updater 页面入口被弄坏 ..."}]
      page errors=[] / failed responses=[] / request failures=[]

  2) 汇总 … Error: 以下页面没有跑出结果（测试失败或未执行）：插件更新（plugin-updater）
  2 failed / 10 passed   EXIT=1
```
红并点名「插件更新（plugin-updater）」。截图与 trace 留下：`iso-k13/artifacts/fail-plugin-updater.png`、
`fail-plugin-updater-trace.zip`（已拷贝到 `evidence/reverse-A-*`）。完整输出 `evidence/reverse-A-red.txt`。

### 反向 B：把「技能预设」的 `cockpit.page` 登记删掉（页面入口缺失）

副本 `iso-k13/reverse/context-domains`，删掉 `key: 'context-domains-presets'` 那段
`ctx.slots.inject('cockpit.page', …)`。

```
$ K13_PACKAGE_OVERRIDE="dsh-context-domains=.../iso-k13/reverse/context-domains" pnpm exec playwright test
  ✘  1 驾驶舱标签与 baseline 一致（key / 顺序 / 标签）
    Error: 驾驶舱标签与 baseline 不一致。
      期望（顺序）：["设计系统","架构建模","Horon 记忆","Horon 图谱","Horon 配置","凭证库","Horon 维护","技能","技能预设","插件更新"]
      实际（顺序）：["设计系统","架构建模","Horon 记忆","Horon 图谱","Horon 配置","凭证库","Horon 维护","技能","插件更新"]
      缺失页面：技能预设（context-domains-presets）
      多出标签：无
  ✘ 10 页面可打开：技能预设（context-domains-presets）
    Error: 页面「技能预设」（context-domains-presets）检查失败：… 不在驾驶舱标签里。实际标签：[…]
  ✘ 12 汇总 … Error: 以下页面没有跑出结果（测试失败或未执行）：技能预设（context-domains-presets）
  3 failed / 9 passed   EXIT=1
```
红并点名「技能预设（context-domains-presets）」。完整输出 `evidence/reverse-B-red.txt`；
截图/trace 在 `evidence/reverse-B-*`。

### 还原（不带 `K13_PACKAGE_OVERRIDE` 重跑同一命令）

```
$ cd packages/dsh-harness && pnpm exec playwright test
  ✓ 1..12   12 passed (1.7m)   EXIT=0
```
（即验收 1 的输出；`evidence/green-run.txt`。两次反向验证之后都还原并得到这条绿。）

## 验收 3：清理

```
$ ss -ltnp | grep 13187
（空）
$ pgrep -af "lib/bin.js web .*--port 13187"
（无 K13 自己的进程；只剩主会话的 13080 实例）
$ ls -d /home/xirizhi/work/tmp/2026-12-23/iso-k13
（已删除；测试自己也在成功收尾时删 home/home-user/stage/certs/artifacts）
$ rm -rf packages/dsh-harness/test-results   # runner 收尾写的 .last-run.json，见 BLOCKED.md 提示 1
$ git status --porcelain
?? docs/plan/worklog/k13/
?? packages/dsh-harness/
```
隔离证据：DSH 进程用 `/proc/<pid>/environ` 核对 `DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-k13/home`
（每轮都打印「DSH 进程 /proc environ 已核对」）；`HOME` 也指到 `iso-k13/home-user`，不碰 `~/.dsh`/`~/.horon`。

## 验收 4：每页耗时（点开标签 → 页面根元素可见；只记录，不设门槛）

最终绿跑（`evidence/green-run.txt`，restore 那次）：

| 页面 | 耗时 |
| --- | --- |
| 设计系统（design-system） | 93 ms |
| 架构建模（archify-projects） | 76 ms |
| Horon 记忆（dsh-horon） | 70 ms |
| Horon 图谱（horon-graph） | 78 ms |
| Horon 配置（horon-settings） | 88 ms |
| 凭证库（credentials-vaultwarden） | 87 ms |
| Horon 维护（horon-maintenance） | 89 ms |
| 技能（context-domains） | 66 ms |
| 技能预设（context-domains-presets） | 80 ms |
| 插件更新（plugin-updater） | 94 ms |

首跑录基线那次（冷启动后）：66–162 ms（Horon 图谱 162、Horon 维护 145、凭证库 81…）。
逐页结果同时落 `iso-k13/artifacts/results/<key>.json` 与 `page-timings.json`（成功收尾时随临时目录删除）。

## 换了什么（M1-RULES 允许替换的外部进程）

只替换了**外部服务 Vaultwarden** 这一个边界，其余（八个插件、DSH、真 Chrome、真 HTTP/TLS）都是真的：

| 被替换的 | 替身 | 为什么 |
| --- | --- | --- |
| 私有 Vaultwarden 账号/服务 | `mock-vaultwarden.mjs`：复用 `packages/dsh-credentials-vaultwarden/test/mock-vault.mjs`（假账号 `tester@example.com` / `test-master-password`，随机 loopback 端口），外面套一层本机 HTTPS 反向代理（openssl 现场生成自签证书，`subjectAltName=IP:127.0.0.1`） | `credentials-vaultwarden` bundle 会停用内置 `credentials` 行并换成 Vaultwarden provider；`serverUrl/account/password` 三项缺一不可，缺了 DSH 的 `authentication-token` 行报 `Vaultwarden credentials are not configured`，**不会打印带 `?token=` 的地址**（实测）。要让「凭证库」页面真的出现并可打开，隔离 profile 需要一个能登录、能同步的 Vaultwarden。 |
| 证书信任 | `NODE_EXTRA_CA_CERTS=<自签证书>`（只对 DSH 子进程），**不开** `NODE_TLS_REJECT_UNAUTHORIZED` | 插件 `normalizeServerUrl` 只接受 `https://`；用额外可信 CA 而不是全局关校验。 |
| archify 构建产物 | 在 `iso-k13/stage/` 里构建**副本**（`tsdown` + `tsc -p tsconfig.host.json`），再把副本 link 进 profile | 工作树里 `dist/`、`lib/` 是 `.gitignore` 产物；K13 不许写现有八个包，所以构建落在隔离副本里。 |

没换的：八个插件的 Host/Client 代码、DSH 0.3.0-rc.1、Playwright 驱动的本机 `google-chrome-stable`（157）、
HTTP 请求、`dsh plugin` 安装路径、驾驶舱与 leftpanel 的真实交互。假账号/自签证书只在 `iso-k13` 里且
随验收结束删除。

## 范围与已知限制

- **只覆盖驾驶舱的 10 个 `cockpit.page` 页面**；DSH Settings / 会话面板等不在本测试范围。
- **horon 两页在无 `horon-src/` 的 checkout 里只验证降级形态**（白名单 503/404）；带 `horon-src` 的发布形态没测。
- **中文标签**：所有 context 固定 `locale: 'zh-CN'`；语言变了 baseline 对比会红（有意）。
- **失败会重启 worker**：Playwright 在测试失败后重跑 `beforeAll`（DSH 重起约 10s/次），所以红跑比绿跑慢；
  失败标记/逐页结果跨 worker 放在 `iso-k13/`。
- **Playwright 默认 `test-results/` 落点**与 **mock 跨包引用**、**archify 构建副本** 三点交接给 K6，
  见 `BLOCKED.md`。
- **整包测试当前约 1.7 分钟**（10 个页面各开一个新 context + 每次 `openCockpit` 约 3–4 秒；真实渲染只 60–160ms）。
  如果以后要提速，可以复用同一 context 逐页切换，但那样一页崩掉会污染后面的页，K13 选了隔离 context 换取
  失败归因干净。

## 证据

`docs/plan/worklog/k13/evidence/`（日志统一 `.txt`，避免被根 `.gitignore` 的 `*.log` 吞掉）：

- 第一轮：`green-run.txt`、`first-run-record.txt`、`reverse-A-red.txt`、`reverse-B-red.txt`、
  `reverse-A-fail-plugin-updater.png` / `-trace.zip`、`reverse-B-fail-context-domains-presets.png` / `-trace.zip`、
  `reverse-A/B-dsh-web.txt`
- 第二轮：`round2-green-run.txt`、`round2-baseline-rerecord.txt`、`round2-key-rename-red.txt`（+png/trace）、
  `round2-post404-red.txt`（+png/trace）、`round2-catalog-drift-red.txt`、`round2-env-override.txt`

测试 `README.md` 里有跑法、环境变量与 K6 交接说明。
