# modules/memory（记忆 · 宿主侧）

旧包 `packages/dsh-horon` 搬进这里的 M2 模块（宿主半边 ME1、浏览器四页 ME2、审核/解剖两页 ME3）：
本地无服务运行时（内置 Horon 源码 + uv 管理的 Python 3.12）、`horon` 工具、生命周期钩子、
两个 skill、`/dsh-horon/_dsh/*` 与 `/dsh-horon/api/*` 接口，以及驾驶舱六页（旧静态控制台
`/dsh-horon/` 已删，现在返回 404）
（Horon 记忆 / Horon 图谱 / Horon 配置 / Horon 维护 / 审核 / 解剖，`src/client/**`）。驾驶舱把这六个兼容 page key 收拢到一个 Horon 工作台，图谱、配置、维护、审核、解剖通过工作台内的二级导航切换。旧包与旧控制台的
删除已在 ME4 完成：`packages/dsh-horon` 不存在了，这里就是唯一来源。

## 结构

| 路径 | 职责 |
| --- | --- |
| `module.json` | 单一真源：宿主行 `harness-memory`（行名 `dsh-harness/memory`）与驾驶舱六页（key `dsh-horon` / `horon-graph` / `horon-settings` / `horon-maintenance` / `horon-review` / `horon-dissection`，order 20/22/25/30/31/32） |
| `src/host/index.ts` | Loader 行：`/dsh-horon` prefix 路由装配、凭证刷新、运行时预热；最小夹具（无 `inject`）只注册 K6 匿名信息路由 |
| `src/host/config.ts` | 配置读法（`settings` / 可编辑字段 / 配置描述 / 凭证解析） |
| `src/host/harness.ts` | Harness 半边装配（工具 / 提示词 / 钩子） |
| `src/host/tool.ts` | `horon` 工具（正常模型命令白名单 + `project` 子命令） |
| `src/host/hooks.ts` | dsh 生命周期事件 → Horon 网关（fail-open） |
| `src/host/policy.ts` `messages.ts` `python.ts` | 记忆策略段落、消息清洗、Python spawn |
| `src/host/project*.ts` | `horon project` 项目知识库（默认 `docs/horon`，冻结）；模板 `horon-project/SKILL.md` 带归属判定 |
| `src/host/local*.ts` | 本地运行时：路径 / 状态机 / uv + venv / 子进程 |
| `src/host/outbound.ts` | 三个模型服务（embedding / namer / jev）统一外发策略：每服务 `off`（默认，零外发）/ `remote`（显式开启），子进程 env 钉子、`/status` 的 `outbound` 段 |
| `src/host/embedding.ts` | F1a 的兼容层（导出名保留）：嵌入设置/钉子/`Post-commit hook failed` 的收走与降级（策略本体在 `outbound.ts`） |
| `dsh_gateway.py` | 模块资产：网关包装脚本（`hooks.ts` 用它代替直接 spawn 上游 `run_gateway.py`）。Jev off 时不问 Jev、不按正则单独激活带 `--jev` 题的传感器、不写 `jev_check`、显式提示；Jev remote 失败打 `DSH_HORON_JEV_FAILED` 信号。**不改上游源码** |
| `src/host/api.ts` `graph.ts` `console.ts` `maintenance.ts` | `/dsh-horon/_dsh/*`；`console.ts` 只剩 `/dsh-horon/api/*`（旧静态控制台已删，`/dsh-horon/` 404） |
| `src/host/skills.ts` | `horon-cli` / `horon-project` 两个 skill provider（`harness-memory`） |
| `src/client/install.ts` `styles.ts` | 浏览器入口：样式注入（`installStyles`，可清理）、`dsh-horon` 文案字典注册、非 UI 共享套件发布（`__dshMemoryKit`：`t` / `api` / 维护命令口径 / `consoleApi`）。`styles.ts` 只留布局、图谱画布、阅读器与模块特有部分；共享组件外观归 `@dsh-harness/ui-react` 与 `.ds-*` kit，颜色走角色变量（`--bg` / `--text*` / `--accent` / `--ok` / `--warn` / `--danger` …） |
| `src/client/kit/**` | 文案表（zh/en，逐字搬旧包 `client.js` + 审核/解剖两页）、请求层 `/dsh-horon/_dsh`、旧控制台 `/dsh-horon/api/*` 客户端（`console-api.ts`，逐字搬旧 `web/api.js`）、共享类型（`types.ts`）、维护命令口径（`commands.ts`）。**页面侧 React 共享件**：`atoms.tsx`（Field/TextField/TextArea/SelectField/LocalStatus，包 `ui-react` 的 `Field`/`Input`/`Textarea`/`Select`/`StatusAlert`）与 `result.tsx`（维护结果块）；构建器把它们拆成 `dist/client.atoms.js` / `dist/client.result.js`（都 `require` `react` + `./client.src.js`），入口块 `dist/client.js` 仍只 `require` `react` / `react/jsx-runtime` |
| `src/client/ConsolePage.tsx` + `Overview.tsx` | 「Horon 记忆」工作台（key `dsh-horon`，order 20）。共享运行时状态轮询与重试，总览按需读取图谱和待审列表 |
| `src/client/GraphPage.tsx` + `graph/**` | 「Horon 图谱」页（key `horon-graph`，order 22）：数据归一 / 力导向布局 / 过滤条 / SVG 画布 / 节点详情与读取正文 |
| `src/client/SettingsPage.tsx` | 「Horon 配置」页（key `horon-settings`，order 25）：数据目录 / 代理 / `HORON_*` 非密钥环境变量草稿，保存与准备 |
| `src/client/MaintenancePage.tsx` + `maintenance/**` | 「Horon 维护」页（key `horon-maintenance`，order 30）：说明书、只读命令、节点浏览、内容编辑、删除、Tag 管理、推荐边、电路属性、最近维护操作（写操作二次确认） |
| `src/client/ReviewPage.tsx` | 「审核」页（key `horon-review`，order 31）：待审快照列表、字段差异（修改前/修改后）、同意/回滚（成功后重拉）、刷新、审计（`POST /dsh-horon/api/audit`） |
| `src/client/DissectionPage.tsx` + `dissection/**` | 「解剖」页（key `horon-dissection`，order 32）：会话下拉（`/dsh-horon/api/sessions`）、搜索防抖（`/dsh-horon/api/concepts/search`）、按 ID 或搜索结果解剖（`/dsh-horon/api/neighborhood/{id}`）、概念详情 / 电路邻居 / 抑制 / 建议阅读路径 |
| `console_api.py` `graph.py` | 控制台/图谱的 Python 入口（原样搬，路径按模块资产解析） |
| `horon.lock.json` `requirements.lock.txt` `env.example` | 运行时锁定与示例（冻结） |
| `tag_plugins/` `horon-project/` | 内置 tag 插件、skill 模板（`locale/` 只在源树保留：安装形态按包 `exports` 读不到，运行文案走构建内联字典，不进发布包） |
| `horon-src/` `skills/` | **发布生成物**（`.gitignore`）：上游 Horon 运行时源码与三份手册的模块内兜底副本，由 `tools/harness-manifest/assemble-horon.mjs` 按 `horon.lock.json` 的锁定 commit 组装；`release:pack` / `release:probe` / `check-isolated` 强制要求它们在包里 |
| `src/shared/theme.ts` | 旧控制台暗色主题键 `horon:theme`（契约 `storage.horon.theme`；旧静态控制台已删，键名作为旧浏览器 profile 的兼容面保留） |
| `test/` | 旧包 `tests/` 搬入的宿主与页面行为测试（`node --test modules/memory/test` 共 450 条，断言未放宽；E1/F1a 的嵌入与代理回归之外，G1 新增 `outbound.test.mjs` 9 条、`gateway.test.mjs` 7 条与页面 2 条三服务/网关 Jev 策略用例；DSG6 阶段 4 新增 `pages-a11y.test.mjs` 5 条：字段 aria 关联、保存/审核/维护写操作的提交中与反馈、reduced-motion） |

## 设计系统（DSG6 阶段 4：六页迁到 `@dsh-harness/ui-react`）

六页的按钮 / 输入 / 下拉 / 复选框 / 徽标 / 卡片 / 提示条 / 空态 / 加载态 / 列表项现在都来自
`@dsh-harness/ui-react`（`.ds-*` kit），页面样式只留布局、图谱画布、解剖/审核/维护的模块特有类
（`.dshhw-*` 钩子类保留，旧 `.dshhw-field/.dshhw-input/.dshhw-ok/.dshhw-error/.dshhw-note`
等皮肤已删）。完整记录（文件清单、共享组件用法表、构建共享块、测试结果、3080 证据、逐页迁移状态）
见 [`docs/plan/design-system/MIGRATION-MEMORY.md`](../../docs/plan/design-system/MIGRATION-MEMORY.md)，
采集脚本与 78 张截图在 `docs/plan/design-system/evidence/migrate-memory/`。

- 页面块直接 import `@dsh-harness/ui-react`；`kit/atoms.tsx` / `kit/result.tsx` 是页面侧共享原子，被构建器拆成
  `dist/client.atoms.js` / `dist/client.result.js`。入口块不 import UI 组件（`packages/dsh-harness/test/entry.test.mjs`
  要求入口只 `require` `react` / `react/jsx-runtime`），`__dshMemoryKit` 只发布非 UI 帮助。
- 驾驶舱只显示「Horon 记忆」一个顶层入口。六个视图共用原来的 `dsh-cockpit:active`，刷新可恢复到原子页。
  工作台按需加载五个工具页，宽屏左侧导航，容器宽度小于 48rem 时用共享 `Drawer`。各视图保留独立挂载能力。
- 总览的记忆节点、关系、标签与关联节点来自 `GET /dsh-horon/_dsh/graph`。关联排名包含阅读路径，
  详情里的电路连接数只计电路。近期待审变更从 `GET /dsh-horon/api/reviews` 按记录和字段最新时间排序。
  选择一条记录进入相应差异，选择关联节点打开图谱详情。图谱和解剖通过节点 ID 相互定位。
- 图谱选中节点后通过只读 `GET /dsh-horon/api/concepts/{id}` 获取正文，切换或关闭时取消旧请求。
  图谱和解剖共用正文阅读器，支持标题、段落、列表和代码块。解剖从菜单进入时提供高关联节点作为起点。
- 审核队列可按名称或 ID 筛选，队列和差异独立滚动，紧凑视图单栏切换。等行数时逐行标记改动，
  行数不同时按整段共同前后缀定位改动范围。
  配置使用 `SettingsRow` 和可折叠设置组，维护使用 `Tabs`，写操作经页内确认，说明书在打开对应分组时读取。
- 图谱使用按需打包的 `d3-force`。标签辐条与电路参与模拟，阅读路径只在悬停、键盘聚焦或选中时显示。
  拖动节点牵引邻居，拖动空白平移，滚轮、捏合或工具栏缩放。适应画布可恢复全景。
  减少动态效果偏好直接显示稳定布局。工具栏可暂停动画，页面不可见时停止漂移。
- 可访问性检查覆盖表单标签、提示关联、反馈和提交状态。图谱只占一个 Tab 停靠点，
  方向键移动，Enter 或空格查看详情。窄屏抽屉沿用共享组件的焦点和 Esc 行为。
- 当前视觉检查用 `node tools/design/visual/check.mjs --viewports 1440x900,390x844 --pages dsh-horon,horon-graph,horon-settings,horon-maintenance,horon-review,horon-dissection`。
  早期迁移截图只记录当时的布局。使用真实开发库时截图可能包含记忆正文，留在本地检查。
- 相关检查：`node tools/design/cli.mjs lint --project modules/memory --fail`（当前 0）；K13 的 `PENDING_MIGRATION`
  摘除与代表性断言由 guard 在 `packages/dsh-harness/tests/pages/**` 处理。

## 嵌入（向量）外发策略（E1；F1a 补代理隐私缺陷）

默认 **`off`**：写 `when_to_read` 时插件把子进程的 `HORON_EMBEDDING_BASE_URL` 钉到**非网络
scheme** `off://embedding.invalid`、把 `HORON_EMBEDDING_API_KEY` / `OPENROUTER_API_KEY` 清成空串
（空串也算「env 里已有」，上游 `load_dotenv(override=False)` 不会再拿 `~/.horon/.env` 里的旧 key
覆盖）。`urllib.request.urlopen` 在 `unknown url type: off` 处立刻抛错：**不建 socket、不读代理
环境变量、不等待**，本地读写 / 检索 / 审核 / 回退照常。**不改上游源码，也不改写用户的 `.env`**
（只靠子进程 env 覆盖）。

- F1a 修掉的缺陷：E1 曾把 off 钉到本机不可达回环 `http://127.0.0.1:1`。但上游 `urllib` 会读
  宿主 `http_proxy`/`HTTP_PROXY`/`all_proxy`/`ALL_PROXY` 等变量；宿主设了代理且 `no_proxy`
  没排除 127.0.0.1 时，请求以绝对 URL 发给代理，**完整 `when_to_read` 文本就出本机了**
  （用户实测：无代理 0 条 / 有代理且无 no_proxy 1 条带全文 / no_proxy 排除回环 0 条）。
  现在 off 根本不建连接；同时子进程 env 里再补一层 `no_proxy`/`NO_PROXY` 合并回环做双保险
  （只追加回环，保留用户外部条目，不改用户 `process.env`）。
- `remote` 且 base URL 是本地回环（`127.0.0.1` / `localhost` / `::1`）时同样合并回环进
  `no_proxy`/`NO_PROXY`，避免本地端点被宿主代理劫持；外部端点不注入，用户代理用法原样保留。

- 显式开启：profile 里把 `embeddingMode` 写成 `remote`（配置页「嵌入（向量）外发」下拉，或
  `POST /dsh-horon/_dsh/config { config: { embeddingMode: "remote" } }`），key 由 DSH 原生
  credentials（`HORON_EMBEDDING_API_KEY`）或 profile 里的 `embeddingApiKey` 提供。之后行为与上游一致。
- 地址：**显式 `HORON_EMBEDDING_BASE_URL` 是被锁定上游支持的**（`backend/llm.py:84-88` 的
  `_endpoint`：`env("BASE_URL") or default_base_url`），所以可以把它指到任何 OpenAI 兼容的
  `/v1/embeddings`（本地 llama.cpp / 自建网关都行）。off 模式下这个地址不生效（被钉子覆盖）。
- `GET /dsh-horon/_dsh/status` 的 `embedding` 段：`{ mode, configured, degraded, lastError, suppressed }`
  —— `configured` 只在 remote 且能真的用（拿到 key，或 base URL 是回环的本地服务）时为真；
  `suppressed` 是 off 模式收走的上游钩子失败行数（证明钩子确实跑过、但请求被钉在本机）。
- `GET /dsh-horon/_dsh/config` 的 `config.embeddingMode` 与 `embedding` 段同形（默认 `off`）。
- 钩子失败不再算成功：上游 `backend/_db_common.py:210-220` 把嵌入钩子的异常吞成
  `Post-commit hook failed: …` warning，写操作照样 `Success.`。插件在工具输出里收走这一行：
  **remote** 模式记 `degraded=true` + `lastError`，并在输出末尾补「向量未写入：<原因>」；
  **off** 模式是预期内的本地拒绝（只计数 `suppressed`，不报降级、不污染输出）。
- 自检里 `embedding-mode`：off 判 ok「已关闭」，remote 但没 key（且不是本地回环）判失败。

上游三条关键事实（锁定 commit `99ae275e`，改设计前先核对）：`backend/llm.py:199-219`
`_post_json` 在 key 为空时**只是不发 Authorization、照样发请求**（不是「没 key 就先抛错」）；
`backend/env_file.py:32-33,62-72` 会在读 `.env` 前把旧名 `OPENROUTER_API_KEY` 改写成
`HORON_*_API_KEY`；`load_dotenv(override=False)` 让进程 env 里已有的变量（空串也算）不被文件覆盖。

## 三模型服务外发策略（G1：embedding / namer / jev 统一）

同一个策略层 `src/host/outbound.ts` 管三个服务，**默认全部 `off`**；各自显式开启：

| 服务 | 开关（默认 `off`） | 配置的本地服务（key 可空） | 上游入口 |
| --- | --- | --- | --- |
| 嵌入 embedding | `embeddingMode: remote` | `HORON_EMBEDDING_BASE_URL`（或 `embedding.baseUrl`） | 写 `when_to_read` 的 Post-commit 钩子 |
| 起名 namer | `namerMode: remote` | `HORON_NAMER_BASE_URL`（或 `namer.baseUrl`） | 维护页 `suggest_name`、`audit --concept` 的名字检查 |
| 语义判定 jev | `jevMode: remote` | `HORON_JEV_BASE_URL`（或 `jev.baseUrl`） | 维护页 `audit --concept`、网关带 `--jev` 题的 sensor_hook |

- 兼容别名：嵌套 `embedding` / `namer` / `jev`: `{ mode, baseUrl, apiKey, model }` 与扁平
  `*Mode` / `*ApiKey` / `HORON_*_BASE_URL` / `HORON_*_MODEL` 等价。`key` 优先 DSH 原生 credentials 的
  `HORON_<SVC>_API_KEY`，其次 `*ApiKey`、宿主环境、旧名 `OPENROUTER_API_KEY`。
- **off**：子进程 env 里把该服务钉到非网络 scheme `off://embedding.invalid` / `off://namer.invalid` /
  `off://jev.invalid`，清空自己的 `HORON_<SVC>_API_KEY` 与 `OPENROUTER_API_KEY`，并合并回环
  `no_proxy`/`NO_PROXY`（只追加、不改用户 env）。任何入口（CLI、维护页、网关、tag 插件）都发不出去。
- **remote**：原样透传配置的 base URL / key / model。**明确配置的本地服务** = `remote` + 回环
  baseUrl（`http://127.0.0.1:<port>`、`localhost`、`::1`），key 可空（上游 `_post_json` 本来就不要求
  key）；回环端点同样排除宿主代理，外部端点不注入 `no_proxy`。
- `GET /dsh-horon/_dsh/status` 增 `outbound: { embedding, namer, jev }`，每项
  `{ mode, configured, degraded, lastError, suppressed }`；旧字段 `embedding` 保留且同形同值。
  `suppressed`：嵌入是 off 时收走的 `Post-commit hook failed` 行数；namer/jev 是 off 时被拦下没发出去
  的调用/题数（维护页阻断、网关跳过的题）。`configured` 含义见上（remote 且能真的用）。
- `memory` 自检扩到三条：`embedding-mode` / `namer-mode` / `jev-mode`；off 判 ok「已关闭（默认…）」，
  remote 但没 key（且不是本地回环）判失败并说明后果。
- **维护页**：`suggest_name` 需要 Namer，`audit --concept` 需要 Namer + Jev。对应服务 off 时
  **不 spawn、不外发**，`POST /dsh-horon/_dsh/maintenance/run` 返回
  `{ ok: true, code: 0, skipped: true, notice: "Namer（起名）已关闭（默认）：未发送。…" }`，页面显示
  「已关闭，未发送」；整库 `audit`（无参数 / 只给 Tag）与 `POST /dsh-horon/api/audit` 不调模型，照旧可用。
  remote 模式真失败时结果 `ok:false` 并带 stderr，同时把对应服务记 `degraded` + `lastError`。
- **网关 + 旧库带 Jev 题的传感器**：`hooks.ts` 不再直接 spawn 上游 `run_gateway.py`，而是 spawn 模块
  资产 `dsh_gateway.py`（同一份 Python、同一份 `HORON_*` env，**上游源码原样**）。Jev off 时：
  带 `--jev` 题的 sensor_hook 正则命中后**不做语义判定、不写 `jev_check`、不走上游「ask_jev 失败 →
  按正则单独激活」分支**，按未命中处理，并在返回的上下文里显式提示
  「Jev 已关闭：带 Jev 题的传感器未做语义判定（按未命中处理）…」；纯正则传感器（无 Jev 题）照旧点火。
  Jev 显式开启时按上游语义问 Jev、按阈值命中、写 `jev_check`；失败按上游退化（提示 `Jev call failed`
  + 正则单独激活），同时 stderr 打 `DSH_HORON_JEV_FAILED: <原因>`，宿主据此记 `outbound.jev.degraded`
  + `lastError`（不静默）。为什么用包装脚本而不是 sitecustomize / 改上游：作用面只在 DSH 网关这一条
  路径，不影响 CLI / console_api / graph，也不动锁定的 `horon-src` 生成物。

## 运行时随包与首次准备（H1）

- 发布包 `lib/modules/memory/assets/` 里带 `horon-src/`（上游 `frontend/`、`backend/`（不含
  `backend/harness/dsh-plugin`）、`run_gateway.py`、`requirements.lock.txt`、`LICENSE`/`NOTICE`、
  `.agents/skills/*`）与 `skills/`；仓库里的 `modules/memory/{horon-src,skills}` 是同一份生成物，
  `.gitignore` 不入库。
- 组装：`node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>`（校验 HEAD 等于
  `horon.lock.json` 的 commit，脏工作区拒绝打包）。发布流水线在 pack 前把锁定 commit checkout 到
  `.horon-src` 再跑它；`release:pack` / `release:probe` / `check-isolated` 缺这些文件就红。
- 首次准备需要网络：`uv` 拉 Python 3.12，再按 `requirements.lock.txt` 装依赖（之后一律直接 spawn
  本地 Python，没有常驻服务）。本机已有 uv / Python 时用 `HORON_UV=<uv 路径>` /
  `HORON_PYTHON=<解释器>` 跳过下载；`UV_PYTHON_INSTALL_DIR` / `UV_CACHE_DIR` 会透传给 uv，复用已有
  Python 与 wheel 缓存。
- 验收：`pnpm -s release:runtime-check`（装 tarball 进隔离 DSH → 真准备运行时 → 工具 / 技能 / HTTP
  接口 / 审核回退 → K13 发布态 17 条，白名单 0 条）。

## 冻结面（一个字都不能改）

- 路由前缀 `/dsh-horon`，接口 `/dsh-horon/_dsh/{status,config,prepare,graph,maintenance/run,maintenance/manual}`。
- 工具名 `horon` 与参数形状（`{ args: string[] }`）；正常模型命令白名单与维护接口的命令/参数校验。
- 本地运行时与控制台端口协议：没有常驻 HTTP 服务，一律 spawn `frontend/cli.py` / `run_gateway.py` 数组参数。
- 数据目录 `~/.horon`（`horon.db`、`.env`、`runtime/local/{src,venv}`、`tag_plugins`、`local/`）。
- `horon.lock.json` 只锁上游 commit；`horon-project/SKILL.md` 的 `{{HORON_INDEX}}` / `{{HORON_PROJECT_DIR}}` 占位；skill 名 `horon-cli` / `horon-project`。
- `horon-project/SKILL.md` 的规则面（结构与「边界与归属判定」一节）：只有本仓库自身、能在仓库内核实的事实进 `docs/horon/`；上游机制、环境事实、个人经验进 Horon 记忆，叶子不设 `paths: []`。仓库知识库现状见 `docs/horon/index.md`（`workspace/` / `plugins/` / `design/` / `mobile/` 四个领域）。
- 驾驶舱六页 key / 标签 / order：`dsh-horon`（Horon 记忆，20）、`horon-graph`（Horon 图谱，22）、`horon-settings`（Horon 配置，25）、`horon-maintenance`（Horon 维护，30）、`horon-review`（审核，31）、`horon-dissection`（解剖，32）；页面根与模块钩子类 `.dshhw-*`（布局 / 图谱 / 解剖 / 审核 / 维护 / 阅读器）、共享组件 `.ds-*`、K13 选择器与 `data-harness-page="memory:<key>"` 形状（ME2 四页冻结、ME3 加两页；DSG6 阶段 4 删旧皮肤类但不改这些钩子与页面根）。
- 旧控制台接口 `/dsh-horon/api/*`（`console.ts`）：路径与语义沿用旧控制台（`reviews` / `reviews/{id}/approve|rollback` / `audit` / `sessions` / `concepts/search` / `neighborhood/{id}` 等），ME3 未改。

## 怎么跑

```bash
pnpm -s nx run mod-memory:verify            # 类型检查 + 450 条宿主行为测试 + 页面测试（不起 DSH）
pnpm -s nx run mod-memory:test              # 只跑测试
node tools/design/cli.mjs lint --project modules/memory --fail   # 设计约束检查（当前 0）
pnpm -s nx run dsh-harness:manifest:write    # 改 module.json 后重生成装配产物
pnpm -s nx run dsh-harness:verify            # 清单 → 构建 → 类型 → 30 条装配测试
pnpm agent:verify                            # 全仓门禁
```

隔离 DSH 实测脚本：`docs/plan/worklog/me1/isolated-dsh.mjs`（端口 13212、隔离
`/home/xirizhi/work/tmp/2026-12-23/iso-me1/home`，只装 `dsh-harness`）。
