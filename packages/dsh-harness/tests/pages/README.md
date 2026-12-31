# K13 · 整包页面测试（Playwright）

只安装 `dsh-harness`，打开 DSH 驾驶舱并逐页验证设计系统、架构建模、Horon 六页、凭证库、
Preset 及其两个管理页、插件更新、会话观测和 GitNexus 索引页。
这是合包后界面搬运的第一把尺子：装配出错、页面白屏、控制台报错、请求 4xx/5xx，都会在这里红。

历史：SH5 删掉旧 `dsh-cockpit` / `dsh-leftpanel` / `dsh-design-system` 三包；OLD3 又删掉已搬进模块的
`dsh-context-domains` / `dsh-archify-projects` / `dsh-plugin-updater`；CR2 搬完凭证库页并删掉最后一个旧包
`dsh-credentials-vaultwarden`；ME4 又删掉最后一个旧包 `dsh-horon`（Memory 六页搬进 `modules/memory`）——
`packages/` 下再也没有别的插件包，所有页面随 `dsh-harness` 的模块清单装配。

## 怎么跑

**干净 checkout 先准备 Horon 运行时源码**（`modules/memory/horon-src` 与 `modules/memory/skills` 是
`.gitignore` 的发布生成物；缺了它 `beforeAll` 会在准备运行时时失败、六页 Horon 拿不到真数据）：

```bash
node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>   # HEAD 必须等于 modules/memory/horon.lock.json
```

然后在 `packages/dsh-harness` 下跑：

```bash
cd packages/dsh-harness
pnpm exec playwright test tests/pages
```

录/重录页面基线：`K13_UPDATE_BASELINE=1 pnpm exec playwright test tests/pages`（只改 `baseline.json`，
`page-catalog.mjs` 的选择器仍要手写；加页后先跑 `node tools/harness-manifest/pages-check.mjs`
看还要改哪些文件）。

- 不需要先起 DSH：`beforeAll` 会用 `start-dsh.mjs` 起一个隔离实例并装好现役装配（约 5 秒 + 一次 harness 构建副本），结束自己杀干净。
- 不开 `--config`：验收命令就是上面这一句，所以没有 `playwright.config.*`；浏览器路径、超时、
  视口、locale 都在 `pages.spec.mjs` 里用 `test.use(...)` / `test.setTimeout(...)` 指定。
- 浏览器用本机 `google-chrome-stable`（`/usr/bin/google-chrome-stable`，可用 `K13_CHROME` 覆盖），
  不依赖 `~/.cache/ms-playwright` 里下载的 Chromium。
- 页面语言固定 `zh-CN`：DSH 界面语言跟浏览器 `navigator.language` 走（Playwright 默认 en-US），
  baseline 的标签按 zh 录。语言变了 baseline 对比会红，这是有意的。

## 它做了什么

| 步骤 | 位置 | 说明 |
| --- | --- | --- |
| 隔离检查 | `start-dsh.mjs` `assertIsolatedHome()` | 无条件 `export DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-k13/home`，再让子进程回报它读到的值；不等于就 `拒绝运行`。每次调 DSH 都在同一命令里显式带 `DSH_HOME`，并核对 `/proc/<pid>/environ`。 |
| 清工作区 + 端口检查 | `start-dsh.mjs` `prepareWorkspace()` | 清 `iso-k13/{home,home-user,stage,certs,artifacts}`；`ss -ltnp | grep 13187` 有人就拒绝运行（不杀未知进程）。 |
| harness 构建副本 | `start-dsh.mjs` `buildHarnessStage()` | `dsh-harness` 的 `lib/` 与 `dist/` 是 `.gitignore` 产物，checkout 里没有。把 `packages/dsh-harness` + `modules/` + `libs/` + `tools/harness-manifest/` + 根 `tsconfig*.json` 拷到 `iso-k13/stage/harness-root/`、`node_modules` 链回工作树，在副本里跑 `tools/harness-manifest/build.mjs`，再把**副本** link 进 profile。**工作树一个字节都不写。** |
| 装现役装配 | `start-dsh.mjs` `installPackages()` | **只装 `dsh-harness`**：`node <dsh>/lib/bin.js plugin --profile web add <包目录>`（本地 link）；装完核对 `profiles/web/package.json` 的 `dsh.profile.bundles` 包含 `dsh-harness`、`link:` 目标存在。`PACKAGES` 里只有 `dsh-harness` 一项——旧插件包都已删掉，不再装别的包。 |
| 停用内置 credentials 行 | `packages/dsh-harness/cordis.patch.yml`（bundle 补丁，生成物） | 模块清单 `modules/credentials/module.json` 的 `disableRows` 生成了顶层 `- id: credentials` / `name: '@deepseek-ai/dsh-credentials-local'` / `disabled: true`，位置在 `- insert:` 之前。不关它，内置行和门面行 `harness-credentials` 会抢同一个 `credentials` 服务名（Cordis 抛 `service "credentials" has been registered`）。用户层补丁**不**写任何 `disabled: true`。 |
| 假 Vaultwarden | `mock-vaultwarden.mjs` + `writeProfileConfig()` | 凭证门面行 `harness-credentials`（`dsh-harness/credentials`，模块 `modules/credentials`）切到 vaultwarden 后端：`serverUrl/account/password` 三项缺一不可。「Vaultwarden 默认关」的口径是——门面行默认后端 `local`，只配三个连接字段不会切后端，用户层补丁必须显式写 `backend: vaultwarden`（配在 `- id: harness-credentials` / `name: dsh-harness/credentials` 的 `config:` 下）。假 Vaultwarden 复用 `modules/credentials/test/mock-vault.mjs`（前面套一层自签 HTTPS 反向代理），因为后端的 `normalizeServerUrl` 只接受 `https://`；DSH 用 `NODE_EXTRA_CA_CERTS` 信任自签证书（不开 `NODE_TLS_REJECT_UNAUTHORIZED`）。**K13 整套跑的是一份带 vaultwarden 用户层补丁的装配**（所以凭证库页显示「已连接」）；**不带补丁的默认 `local` 装配**（凭证库页显示「Vaultwarden 后端未启用」、`/state` 的 `backend: 'local'`）由 `tools/harness-manifest/check-isolated.mjs` 端到端覆盖。不配这份补丁 DSH 照样启动、照样打印带 `?token=` 的地址（默认 local 后端也提供 `credentials`）。 |
| 起 DSH | `start-dsh.mjs` `startDsh()` | `node <dsh>/lib/bin.js web --no-open --host 127.0.0.1 --port 13187 --trusted-host 127.0.0.1:13187`，等它打印 `dsh web: http://127.0.0.1:13187/?token=...`，再确认带令牌请求得到 303。 |
| 进驾驶舱 | `pages.spec.mjs` `openCockpit()` | 带令牌 `goto` → 关掉 DSH 自带的两层开屏弹窗（预览版说明「继续」、登录提示「关闭」）→ hover 左栏「集合」按钮打开 leftpanel 浮层 → 点 `.lp-fly-item[data-id="cockpit"]` → 等 `.dwc-root`。 |
| 逐页检查 | `pages.spec.mjs` 每个页面一条测试 | 点该页标签 → 等页面根元素可见并量耗时 → 断言宿主包装 `data-plugin` 对得上 → 断言：无未捕获异常、无不在白名单的控制台 error、无不在白名单的失败请求、无网络层失败请求。 |

## 文件

- `pages.spec.mjs` — 基线一致性（`page-catalog.mjs` ↔ `baseline.json`）+ 驾驶舱标签与 baseline 一致 +
  12 条「页面可打开：<标签>（<key>）」+ 默认装配自洽（只装 `dsh-harness`、内置 `credentials` 行被补丁
  停用、启动日志无 `did not activate` / `has been registered`、registry 里 `harness-credentials` ACTIVE）+
  凭证库页（默认装配 + 假 Vaultwarden）+ 逐页汇总 + **设计系统矩阵**（3 设计 × 2 明暗 × 13 页 + 汇总，
  见下节）+ **行为场景**（明暗切换、冷启动直达、离开设计页样式不消失、跨窗口同步、弹窗内切主题、键盘、
  窄面板 390px、第三方 `--dsw-*` 共存、设计资料 503）+ **首屏网络**（设计页 / 冷启动直达业务页）。
  矩阵 / 行为 / 首屏结果写 `iso-k13/artifacts/{matrix,behavior,first-screen}.json`，`afterAll` 导出到
  `docs/plan/design-system/evidence/constraints/k13/`。
- `matrix-targets.mjs` — 矩阵的期望值与探针（动态 import `tools/design/system/lib/design-data.mjs`，
  不抄第二份数值表）：`REPRESENTATIVE_PROBES`（12 个 `.ds-*`/`.ds-*__*` 探针：button / button-primary /
  input / select / card / badge / chip / tabs-tab / list-item / switch / alert / checkbox）、
  `PAGE_ELEMENT_REQUIREMENTS`（每页默认状态必须出现的代表元素下限 + 数据到达等待选择器 `ready`）、
  `DESIGN_SYSTEM_ON_DEMAND`（设计系统页「按需示例」：示例区只渲染当前选中的契约，所以 card / list-item /
  switch 由矩阵在该页真的检索并选中契约后再按同一套探针口径断言）、
  `PENDING_MIGRATION`（**已清空**：阶段 4 迁移完成，新未迁移页才登记到这里）。
- `start-dsh.mjs` — 启动脚本（也被 spec import）。可单独跑：`node packages/dsh-harness/tests/pages/start-dsh.mjs`（起好后 Ctrl+C 清理；`--keep` 保留隔离目录）。
- `mock-vaultwarden.mjs` — 本机假 Vaultwarden（HTTPS 包装），mock 模块是 `modules/credentials/test/mock-vault.mjs`。
- `page-catalog.mjs` — 12 个页面的 key / 标签 / 选择器（首次录 baseline 时用来把标签对上 key）与允许失败白名单。
- `baseline.json` — 录好的基线：页面 key、顺序、标签、宿主插件、关键选择器，以及允许的失败白名单（当前为空）。

## baseline.json

首次跑（没有 `baseline.json`）或 `K13_UPDATE_BASELINE=1` 时，`beforeAll` 会实测一遍：
核对驾驶舱顶层标签，再逐一打开目录中的 12 个页面，验证页面根标记和驾驶舱 key，
记录页面目录和实测的宿主 `data-plugin`。之后每次跑：

- 「page-catalog 与 baseline 一致」：`page-catalog.mjs` 的页面目录（key / 顺序 / 标签 / 选择器）与
  `baseline.json` 的 `cockpit.pages` **逐条相等**；`DEFAULT_ALLOWED_FAILURES` 与
  `baseline.json` 的 `allowedFailures`（method / 路径 / 状态码 / why）也逐条相等。改目录或白名单只改一处
  就会红，避免双源漂移。
- 「驾驶舱标签与 baseline 一致」：8 个顶层标签的顺序必须逐项相等；**并逐个点开标签，从驾驶舱自己的
  `localStorage['dsh-cockpit:active']` 读运行期 key**，与 baseline 的 key（顺序）逐条相等。
  不一致时输出期望/实际、缺失页面（标签 + key）、多出标签，以及每个位置的 baseline key vs 运行期 key
  —— **缺页、key 改名都会点名是哪个页面**。
- 每个页面的测试用 baseline 中的 `selector` 等根元素、`plugin` 核对宿主包装。Horon 子页从「Horon 记忆」
  进入，使用工作台导航，窄屏使用导航抽屉。子页的根标记和驾驶舱记录均保留各自的 key。
  每个 Horon 视图最多显示一个主按钮，维护页默认显示节点浏览，点开「说明书」后才显示手册。

`baseline.json` 里 `recordedAt` / `dshHome` / `dshVersion` 只是录制时的元数据，**不参与任何对比**；
参与对比的是 `cockpit.entry`、`cockpit.pages`（key / position / label / plugin / selector）与
`allowedFailures`。

当前基线（2026-12-23 首录，2026-12-26 把 12 页根选择器统一成稳定锚 `[data-harness-page="<模块>:<页>"]` 后重录；DSH 0.3.0-rc.1，zh-CN）：

| # | key | 标签 | 宿主插件（模块） | 根元素选择器 |
| --- | --- | --- | --- | --- |
| 0 | design-system | 设计系统 | dsh-harness（`modules/shell`） | `[data-harness-page="shell:design-system"]` |
| 1 | archify-projects | 架构建模 | dsh-harness（`modules/archify`） | `[data-harness-page="archify:archify-projects"]` |
| 2 | dsh-horon | Horon 记忆 | dsh-harness（`modules/memory`） | `[data-harness-page="memory:dsh-horon"]` |
| 3 | horon-graph | Horon 图谱 | dsh-harness（`modules/memory`） | `[data-harness-page="memory:horon-graph"]` |
| 4 | horon-settings | Horon 配置 | dsh-harness（`modules/memory`） | `[data-harness-page="memory:horon-settings"]` |
| 5 | credentials-vaultwarden | 凭证库 | dsh-harness（`modules/credentials`） | `[data-harness-page="credentials:credentials-vaultwarden"]` |
| 6 | horon-maintenance | Horon 维护 | dsh-harness（`modules/memory`） | `[data-harness-page="memory:horon-maintenance"]` |
| 7 | horon-review | 审核 | dsh-harness（`modules/memory`） | `[data-harness-page="memory:horon-review"]` |
| 8 | horon-dissection | 解剖 | dsh-harness（`modules/memory`） | `[data-harness-page="memory:horon-dissection"]` |
| 9 | context-domains | 环境管理 | dsh-harness（`modules/context-domains`） | `[data-harness-page="context-domains:context-domains"]` |
| 10 | context-domains-presets | 旧技能名单迁移 | dsh-harness（`modules/context-domains`） | `[data-harness-page="context-domains:context-domains-presets"]` |
| 11 | context-domains-agents | Preset | dsh-harness（`modules/context-domains`） | `[data-harness-page="context-domains:context-domains-agents"]` |
| 12 | session-observe | 会话观测 | dsh-harness（`modules/context-domains`） | `[data-harness-page="context-domains:session-observe"]` |
| 13 | gitnexus-watch | GitNexus 索引 | dsh-harness（`modules/shell`） | `[data-harness-page="shell:gitnexus-watch"]` |
| 14 | plugin-updater | 插件更新 | dsh-harness（`modules/distribution`） | `[data-harness-page="distribution:plugin-updater"]` |

按清单 `order` 升序，同 order 按 key 升序。浏览器从「Preset」列表点击 `[data-profile-view="context-domains"]`
打开环境管理页。旧技能名单迁移兼容页由测试在 Preset 页根派发 `dsh-cockpit:profile-view` 事件打开。

## 设计系统矩阵与行为场景（K13）

- **矩阵**（`makeMatrixTest`）：3 设计 × 2 明暗 × 清单页面全跑。每页断言：页根
  `[data-harness-page="<模块>:<页>"]` 且 class 含 `.dsh-ds`；`html[data-ds-design]` /
  `html[data-ds-theme-source]` / `body[data-ds-dark-theme]`；页面根 20 个角色 token + 24 个阶梯 token
  与 `expectedDesign(design, mode)` 一致；宿主 `--dsw-*` 可比项一致（`color-mix(...)` 跳过并记数）。
  最近一次全量（2026-12-26 20:4x）：**35 passed / 0 failed，6.0 分钟**；72/72 组合；12 探针 × 12 页 ×
  6 组合 = **864 条代表元素记录（命中 324 / 缺失 540）**；12 页 required 每组合 46 条（共 **276 条，全过**）。
  设计系统页的 card / list-item / switch 已改为「按需示例」探针：required 降到每组合 43 条（共 258 条），
  另加 3 条 / 组合（共 18 条）在真实页面上点选契约后量到的记录（`combo.requirements.onDemand`）。
- **代表元素（硬断言）**：命中 `.ds-*` 探针就按 `expectedComponent(design, component, size)`
  （`ui-spec.json` slots + `designs/*.json` recipes）逐项比 height / borderRadius / fontSize / paddingX。
  `PENDING_MIGRATION` **已清空**（阶段 4 已把 12 页迁到 `@dsh-harness/ui-react`），所以 12 页的命中元素
  全是硬断言；switch 与 alert 没有 recipe（ui-spec 无 slots / designs 无 recipe），只做存在性断言。
  新增的 `checkbox` 探针指到 `.ds-checkbox__box`（圆角在该元素上，recipe 是 `--r-sm`），`alert` 探针是
  `.ds-alert`。
- **每页必需代表元素**（`matrix-targets.mjs` 的 `PAGE_ELEMENT_REQUIREMENTS`，按 `page.key` 登记）：
  `required` 是「探针名 → 最少命中数」，缺了就是硬失败（`required-element`，消息里点名页 + 探针 + 期望/实际）。
  命中数按**匹配元素总数**（`matching`，含 disabled / `.is-*` 状态类：空库下解剖页的「解剖」按钮因概念 ID
  为空而 disabled，但组件确实渲染了；recipe 样式断言另只对 clean 元素生效，`clean` 计数另记）；
  `ready` 是数据到达的等待选择器（任一可见就继续，最多等 8 秒），避免把加载态当缺口。清单只钉 K13 隔离
  实例**默认渲染状态**一定出现的元素（K13 的 Horon 库为空、archify 无项目、context-domains 无预设，所以
  审核卡片 / 图谱详情 / 解剖邻居 / 预设行等「有数据才出现」的元素不在 required，那些状态由迁移证据
  `evidence/migrate-*` 与模块测试覆盖）。设计系统页的示例是**按需展示**（只渲染当前选中的契约），
  `card` / `list-item` / `switch` 不在默认态 required 里，改由 `DESIGN_SYSTEM_ON_DEMAND` 驱动矩阵在
  六种组合里真正检索并选中对应契约后断言：存在（`matching >= 1`）、可见（`.isVisible()`）与 recipe
  样式逐项比对，口径与静态探针完全一致，结束后切回「主题」恢复默认态。
- **设计资料 503 行为**（`design-library-503`）：首屏（主题视图）0 条资料库请求；切到「设计库」才发 1 条
  `/list?offset=0&limit=24`（不预取 get/preview）；`/list` 503 → 「列表读取失败」+ `[data-action="retry-list"]`，
  点重试恢复（列表回来、错误态消失）；点条目 + 预览 → 沙箱 iframe 起来后把 `/preview` 翻 503 再点
  「重新加载预览」→ 旧 iframe 从 DOM 移除、显示「预览读取失败」+ 重试，重试后 iframe 回来；业务页根与 token
  不受影响。预览 iframe 内第三方 demo HTML 的 console 错误（`about:srcdoc`）与被 CSP 拦掉的外链请求
  不算本应用错误，其余控制台错误 / 失败请求照常断言 0。
- **首屏网络**：设计页首屏不请求任何 `/api/harness/design-library/*`（含 `/list`）、不请求资料详情、不加载
  其他页面块；冷启动直达业务页不加载设计页块。Horon 总览不提前加载五个工具页，重开驾驶舱恢复图谱子页。请求证据会移除登录 token。

## 白名单（allowedFailures）

**空（`DEFAULT_ALLOWED_FAILURES = []`，`baseline.json` 的 `allowedFailures` 也是 `[]`）**。
H1 起 Horon 运行时源码与手册随包（`modules/memory/horon-src`、`skills/`，干净 checkout 先
`assemble-horon` 组装，见上）；`beforeAll` 会真准备运行时（`uv` + Python 3.12 +
`requirements.lock.txt`），六页 Horon 的请求都该是 200，所以没有可放行的失败。

匹配是 **method + URL 路径（含 query）+ 状态码** 三者一起比：同路径的 `POST 404` 不会被 `GET 404`
放行。浏览器给失败请求打的 `Failed to load resource: ... 503/404` console error 不带 method，
所以按「已放行的失败请求」逐条配发额度——同路径同状态码只能抵掉同样多的资源错误，多出来的算红。
其余任何 console error / 4xx / 5xx / 网络层失败 / 未捕获异常都算红。白名单两处必须一致
（`baseline.json` 的 `allowedFailures` 与 `page-catalog.mjs` 的 `DEFAULT_ALLOWED_FAILURES`，
含 `why`；目录一致性测试会拦漂移）。

## 耗时

每页记录「点开标签 → 页面根元素可见」的耗时（只记录，不设门槛；`> 0` 的断言只是防 0 值）。
逐页结果写到 `iso-k13/artifacts/results/<key>.json`，汇总测试把它们打印出来。

## 失败时留下什么、成功时清什么

- 失败：`iso-k13/artifacts/` 保留 `fail-<key>.png`（截图）、`fail-<key>-trace.zip`（Playwright trace）、
  `dsh-web.log`（DSH 启动日志）、`results/*.json`；隔离 `home/`、`home-user/`、`stage/`、`certs/` 照样删。
- 成功：`iso-k13/{home,home-user,stage,certs,artifacts}` 全删；`afterAll` 还核对端口 13187 已释放。
- Playwright 自己的默认输出目录 `packages/dsh-harness/test-results/` 已由包根 `.gitignore` 忽略
  （失败时的 `error-context.md`、收尾的 `.last-run.json`），跑完 `git status --porcelain` 干净。
- 两种情况下都杀 DSH 与假 Vaultwarden 进程组（`SIGTERM` → 5 秒 → `SIGKILL`），并等端口空出来。

## 与其它脚本的分工（凭证库页）

- **K13（本目录）**：带 `harness-credentials` 的 Vaultwarden 用户层补丁（`backend: vaultwarden` + 三字段）——
  凭证库页断言「已连接」徽章与连接设置里的假账号/地址；「默认装配自洽」那条断言装配层（bundle patch 里内置
  `credentials` 行 `disabled: true`、启动日志无 `did not activate`/`has been registered`、registry 行 ACTIVE）。
- **`tools/harness-manifest/check-isolated.mjs`**：默认装配（**无**用户层补丁、`backend` 默认 `local`）——
  点开「凭证库」页断言显示「Vaultwarden 后端未启用」（`backendOffTitle`/`backendOffHint`，且没有旧的
  `unconfiguredHint` 横幅）、带会话 cookie 的 `/api/credentials-vaultwarden/state` 是
  `{ backend: 'local', state: 'unconfigured', writable: false }`、匿名 401、0 console error。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `K13_ISO_ROOT` | 隔离工作目录（默认 `/home/xirizhi/work/tmp/2026-12-23/iso-k13`；`home`/`home-user`/`stage`/`certs`/`artifacts` 都从它派生）。 |
| `K13_PORT` | web 端口（默认 `13187`；必须是 1..65535 的整数）。 |
| `K13_DSH_BIN` | DSH 的 `lib/bin.js`（默认 `/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js`）。 |
| `K13_CHROME` | 覆盖 Chrome 路径（默认 `/usr/bin/google-chrome-stable`）。 |
| `K13_UPDATE_BASELINE=1` | 重新录 baseline（仍跑全部断言）。 |
| `K13_PACKAGE_OVERRIDE` | 反向验证/调试：`"<包目录名>=<绝对路径>[,<包目录名>=<绝对路径>]"`，用副本替换某个包再装。 |
| `K13_RUN_ID` | 内部用（主进程生成、worker 继承），一轮运行（含失败后重启的 worker）共用一个。 |

## 已知限制 / 给 K6 的交接

1. **假 Vaultwarden 复用 `modules/credentials/test/mock-vault.mjs`**（CR2 起 mock 随凭证模块走，旧包
   `dsh-credentials-vaultwarden` 已删）。`start-dsh.mjs` 从工作树 `modules/credentials/test/` 读它，
   用 `buildHarnessStage()` 复制出来的 `modules/` 不参与（mock 是测试替身，不进构建产物）。
2. ~~archify 需要构建副本~~：OLD3 删掉旧 archify 包后不再需要（模块页面随 `dsh-harness` 构建，
   `buildArchifyStage()` 已删）。
3. **Playwright 默认输出目录**：验收命令不带 `--config`，所以 Playwright 的 `outputDir` 是
   `packages/dsh-harness/test-results/`（`.last-run.json`，失败时还有 `error-context.md`）。测试的
   `afterAll` 会清一次，runner 在 worker 退出后又会写 `.last-run.json`；包根 `.gitignore` 已忽略
   `test-results/` / `playwright-report/`，所以跑完 `git status` 干净。K6 若在包根放
   `playwright.config.mjs`（把 `outputDir` 指到临时目录）也可，二者留一即可。
4. **worker 重启**：Playwright 在测试失败后会重启 worker 并重跑 `beforeAll`。本测试为此把失败标记
   （`iso-k13/failed.flag`）和逐页结果（`iso-k13/artifacts/results/`）放在隔离目录，跨 worker 保留；
   失败后 DSH 会重新起一遍（多数 ~10 秒）。
5. **horon 六页需要先 `assemble-horon`**：干净 checkout 没有 `horon-src/` 时 `beforeAll` 会失败并提示
   组装命令；组装后运行时真准备好，六页请求都是 200（白名单 0 条）。
6. **只测驾驶舱页面**：DSH Settings 里的设置页、会话面板等不在本测试范围（K10 的 10 个
   `cockpit.page.*` key 全部覆盖）。
