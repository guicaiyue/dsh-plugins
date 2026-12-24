# modules/memory（记忆 · 宿主侧）

旧包 `packages/dsh-horon` 搬进这里的 M2 模块（宿主半边 ME1、浏览器四页 ME2、审核/解剖两页 ME3）：
本地无服务运行时（内置 Horon 源码 + uv 管理的 Python 3.12）、`horon` 工具、生命周期钩子、
两个 skill、`/dsh-horon/_dsh/*` 与 `/dsh-horon/api/*` 接口，以及驾驶舱六页（旧静态控制台
`/dsh-horon/` 已删，现在返回 404）
（Horon 记忆 / Horon 图谱 / Horon 配置 / Horon 维护 / 审核 / 解剖，`src/client/**`）。旧包与旧控制台的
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
| `src/host/embedding.ts` | 嵌入（向量）外发策略：`off`（默认，零外发）/ `remote`（显式开启），子进程 env 钉子、`/status` 的 `embedding` 段、上游 `Post-commit hook failed` 的收走与降级 |
| `src/host/api.ts` `graph.ts` `console.ts` `maintenance.ts` | `/dsh-horon/_dsh/*`；`console.ts` 只剩 `/dsh-horon/api/*`（旧静态控制台已删，`/dsh-horon/` 404） |
| `src/host/skills.ts` | `horon-cli` / `horon-project` 两个 skill provider（`harness-memory`） |
| `src/client/install.ts` `styles.ts` | 浏览器入口：样式注入（`installStyles`，可清理）、`dsh-horon` 文案字典注册、共享套件发布（`__dshMemoryKit`） |
| `src/client/kit/**` | 文案表（zh/en，逐字搬旧包 `client.js` + 审核/解剖两页）、请求层 `/dsh-horon/_dsh`、旧控制台 `/dsh-horon/api/*` 客户端（`console-api.ts`，逐字搬旧 `web/api.js`）、共享原子（Field/TextField/TextArea/SelectField/LocalStatus）、维护命令口径与维护结果块 |
| `src/client/ConsolePage.tsx` | 「Horon 记忆」页（key `dsh-horon`，order 20）：运行时状态轮询与准备/重试 |
| `src/client/GraphPage.tsx` + `graph/**` | 「Horon 图谱」页（key `horon-graph`，order 22）：数据归一 / 确定性布局 / 过滤条 / SVG 画布 / 节点详情与读取正文 |
| `src/client/SettingsPage.tsx` | 「Horon 配置」页（key `horon-settings`，order 25）：数据目录 / 代理 / `HORON_*` 非密钥环境变量草稿，保存与准备 |
| `src/client/MaintenancePage.tsx` + `maintenance/**` | 「Horon 维护」页（key `horon-maintenance`，order 30）：说明书、只读命令、节点浏览、内容编辑、删除、Tag 管理、推荐边、电路属性、最近维护操作（写操作二次确认） |
| `src/client/ReviewPage.tsx` | 「审核」页（key `horon-review`，order 31）：待审快照列表、字段差异（修改前/修改后）、同意/回滚（成功后重拉）、刷新、审计（`POST /dsh-horon/api/audit`） |
| `src/client/DissectionPage.tsx` + `dissection/**` | 「解剖」页（key `horon-dissection`，order 32）：会话下拉（`/dsh-horon/api/sessions`）、搜索防抖（`/dsh-horon/api/concepts/search`）、按 ID 或搜索结果解剖（`/dsh-horon/api/neighborhood/{id}`）、概念详情 / 电路邻居 / 抑制 / 建议阅读路径 |
| `console_api.py` `graph.py` | 控制台/图谱的 Python 入口（原样搬，路径按模块资产解析） |
| `horon.lock.json` `requirements.lock.txt` `env.example` | 运行时锁定与示例（冻结） |
| `tag_plugins/` `horon-project/` | 内置 tag 插件、skill 模板（`locale/` 只在源树保留：安装形态按包 `exports` 读不到，运行文案走构建内联字典，不进发布包） |
| `horon-src/` `skills/` | **发布生成物**（`.gitignore`）：上游 Horon 运行时源码与三份手册的模块内兜底副本，由 `tools/harness-manifest/assemble-horon.mjs` 按 `horon.lock.json` 的锁定 commit 组装；`release:pack` / `release:probe` / `check-isolated` 强制要求它们在包里 |
| `src/shared/theme.ts` | 旧控制台暗色主题键 `horon:theme`（契约 `storage.horon.theme`；旧静态控制台已删，键名作为旧浏览器 profile 的兼容面保留） |
| `test/` | 旧包 `tests/` 搬入的宿主与页面行为测试（`node --test modules/memory/test` 共 422 条，断言未放宽；E1 新增 `embedding.test.mjs` 7 条与 `tool.test.mjs` 1 条 remote 透传；F1a 再增 `embedding.test.mjs` 4 条代理外发回归） |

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
  —— `configured` 只在 remote 且拿到 key 时为真；`suppressed` 是 off 模式收走的上游钩子失败行数
  （证明钩子确实跑过、但请求被钉在本机）。
- `GET /dsh-horon/_dsh/config` 的 `config.embeddingMode` 与 `embedding` 段同形（默认 `off`）。
- 钩子失败不再算成功：上游 `backend/_db_common.py:210-220` 把嵌入钩子的异常吞成
  `Post-commit hook failed: …` warning，写操作照样 `Success.`。插件在工具输出里收走这一行：
  **remote** 模式记 `degraded=true` + `lastError`，并在输出末尾补「向量未写入：<原因>」；
  **off** 模式是预期内的本地拒绝（只计数 `suppressed`，不报降级、不污染输出）。
- 六模块自检里 `memory` 多一条 `embedding-mode`：off 判 ok「已关闭」，remote 但没 key 判失败。

上游三条关键事实（锁定 commit `99ae275e`，改设计前先核对）：`backend/llm.py:199-219`
`_post_json` 在 key 为空时**只是不发 Authorization、照样发请求**（不是「没 key 就先抛错」）；
`backend/env_file.py:32-33,62-72` 会在读 `.env` 前把旧名 `OPENROUTER_API_KEY` 改写成
`HORON_*_API_KEY`；`load_dotenv(override=False)` 让进程 env 里已有的变量（空串也算）不被文件覆盖。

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
- 驾驶舱六页 key / 标签 / order：`dsh-horon`（Horon 记忆，20）、`horon-graph`（Horon 图谱，22）、`horon-settings`（Horon 配置，25）、`horon-maintenance`（Horon 维护，30）、`horon-review`（审核，31）、`horon-dissection`（解剖，32）；DOM 类名 `.dshhw-*`、K13 选择器与 `data-harness-page="memory:<key>"` 形状（ME2 四页冻结、ME3 加两页）。
- 旧控制台接口 `/dsh-horon/api/*`（`console.ts`）：路径与语义沿用旧控制台（`reviews` / `reviews/{id}/approve|rollback` / `audit` / `sessions` / `concepts/search` / `neighborhood/{id}` 等），ME3 未改。

## 怎么跑

```bash
pnpm -s nx run mod-memory:verify            # 类型检查 + 397 条宿主行为测试 + 页面测试（不起 DSH）
pnpm -s nx run mod-memory:test              # 只跑测试
pnpm -s nx run dsh-harness:manifest:write    # 改 module.json 后重生成装配产物
pnpm -s nx run dsh-harness:verify            # 清单 → 构建 → 类型 → 30 条装配测试
pnpm agent:verify                            # 全仓门禁
```

隔离 DSH 实测脚本：`docs/plan/worklog/me1/isolated-dsh.mjs`（端口 13212、隔离
`/home/xirizhi/work/tmp/2026-12-23/iso-me1/home`，只装 `dsh-harness`）。
