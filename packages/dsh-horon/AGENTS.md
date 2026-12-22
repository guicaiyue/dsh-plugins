# AGENTS.md — dsh-horon

把 Horon 记忆图谱接进 DeepSeek Harness（dsh）的插件，**只支持无服务本地运行时**：npm 包里带锁定的 Horon 源码，首次使用下载 uv + Python 3.12 + 依赖，`horon` 工具与生命周期钩子直接 spawn CLI / 网关；没有常驻服务、Docker、远端 URL 或预构建产物。

宿主侧：`horon` 工具、生命周期钩子、`/dsh-horon/_dsh/*` 配置接口、驾驶舱图谱接口与维护接口、skills provider。客户端侧：向 `dsh-cockpit` 的 `cockpit.page` 注册「Horon 记忆」（order 20）、「Horon 图谱」（order 22）、「Horon 配置」（order 25）与「Horon 维护」（order 30）；不注册自己的 `sidebar.panellist` / `main` / `settings.section`。npm 包名 `dsh-horon`，上游是 `Dataojitori/horon`。

## 怎么跑

```bash
node --check index.js && node --check harness.js && node --check project.js && node --check local.js && node --check client.js
node test/host-smoke.mjs
npm pack --dry-run
node scripts/verify.mjs
```

本地模式需要的 `horon-src/` 是生成物（git 忽略），发布时由 release workflow 生成：

```bash
node scripts/assemble.mjs --repo ~/horon --out .build/ctx --skills --source
```

没有构建步骤：`index.js` / `harness.js` / `local.js` / `client.js` 就是发布物，`cordis.patch.yml` 被 dsh 当作 bundle patch 读。

`test/host-smoke.mjs` 覆盖本地运行时准备、`horon` 工具、hooks、credentials 注入、`/dsh-horon/_dsh/*` 状态/配置接口，以及 `/dsh-horon/` 控制台页面（`web/` 源码 + `console_api.py`）的响应。

## 技术栈

Node `^24.22.3 || >=26.13.1` ESM（与 DSH 0.3 的 `engines.node` 对齐；无打包器、无运行时依赖）；`client.js` 是 dsh 客户端插件的预打包脚本（`require` 由宿主注入）；运行时是 Horon 自带 Python 源码（上游 `frontend/cli.py` / `run_gateway.py`）。

## 目录与约定

- `horon.lock.json` 只锁定上游 Horon commit；`scripts/assemble.mjs --source` 用它生成的 `horon-src/` 是本地运行时源码。
- `skills/` 是生成物（`scripts/assemble.mjs --skills` 从锁定 commit 复制），不要手改，也不进 git。
- `requirements.lock.txt` 是本地运行时依赖锁；`env.example` 是本地 `.env` 示例。
- `local.js`：把内置 `horon-src/` 复制到 `<dataDir>/runtime/local/src`，用 uv 建 `<dataDir>/runtime/local/venv`（优先复用 uv 自带的 Python 3.12 安装目录，缺了才下载），按 `requirements.lock.txt` 装依赖、同步 `<dataDir>/tag_plugins`、播种内置 tag 插件。`harness.js` 通过 `config.env` / `ensureRuntime` 直接用准备好的 Python spawn CLI 与 `run_gateway.py`；没有常驻 HTTP 服务。`/dsh-horon/` 由插件 webServer 路由直接提供控制台页面（`web/` 源码，页面相对 `api/*` 请求由 `console_api.py` 按请求调用本地运行时数据库的 `backend/web_api.py` 端点函数），`/dsh-horon/_dsh/*` 配置、图谱与驾驶舱接口保留。
- 驾驶舱维护接口（只给驾驶舱页面用，不注册为模型工具或 skill）：`POST /dsh-horon/_dsh/maintenance/run` 只允许只读命令 `audit` / `compile` / `suggest_name` / `read_hook` / `list_concepts` / `read_concept` / `list_tags` 与写操作 `create_tag` / `delete_tag` / `place` / `cut` / `set` / `update` / `delete`；`args` 必须是字符串数组（最多 64 个、每个最多 8192 字符）并按命令校验参数形态：`set` 仅限 `role` / `lifespan` / `active` / `on_fire` / `sensor_hook` / `tool_guard` 及其允许的选项；`update` 只允许 `<concept> content --append <text>` 或 `<concept> content --old <old> --new <new>`，拒绝 `--old-file` / `--new-file` / `--append-file` 等文件参数和其它 flag；`delete` 只允许 `<concept>` 或 `<concept> <kind> [value]`，`kind` 限定 `name` / `activation-rule` / `tag` / `when_to_read` / `sensor_hook` / `tool_guard` / `inhibition`（含下划线别名），`name` / `tag` / `inhibition` 必带 value、其余不带。所有参数经 `runLocalCli` 的 spawn 数组传参（不拼 shell），只读命令超时 120 秒、写操作超时 60 秒，返回 `{ ok, code, stdout, stderr, timedOut? }`；页面里的写操作会显示完整命令并要求二次确认，错误输出保留在页面上；写操作执行期间所有写按钮禁用；页面内「最近维护操作」只保存在当前页面状态（最多 10 条，可手动清空，刷新或切换标签页清空，不持久化）。`GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli|horon-circuit|horon-plugin` 从当前运行时源码的 `.agents/skills/<name>/SKILL.md` 读取，名称白名单防路径穿越。正常模型的工具/skill 白名单不受影响。
- 图谱接口（只给驾驶舱页面用，不注册为模型工具或 skill）：`GET /dsh-horon/_dsh/graph?session=<optional>` 返回 `{nodes, links, stats}`；`graph.py` 读取 `HORON_DB`，按上游 `web_api.get_graph` 生成 compose/inhibition/reading association 边、tag 与激活状态；session 默认 `devonly`，非法 session 返回 400，运行时未就绪返回 503，脚本失败/超时/JSON 非法返回 500。`local.js` 的 `runLocalScript` 用 spawn 数组执行本地 Python 脚本，不经过 shell。正常模型工具/skill 白名单不受影响。
- `env.js` 只复制 `.env` 并固定 `HORON_DB`，不做变量改名；`model-env.js` 定义 Horon 源码的 `HORON_*` 环境变量，`HORON_*_API_KEY` 由 DSH 原生 credentials 解析。
- 配置页只显示 Horon 源码的非密钥环境变量；**不要在插件里自建 API key 表单、保存接口或凭证状态**，密钥由 DSH 原生 credentials（例如凭证库页面）管理，host 在启动时通过 `ctx.credentials.resolve()` 解析注入。
- `horon-src/` 是生成物（git 忽略，`assemble.mjs --source` 生成）：只带运行时需要的后端/CLI/网关/手册/requirements/LICENSE/NOTICE，排除 `backend/harness/dsh-plugin`、web 控制台、个人 tag 插件；发布 workflow 在 pack 前生成并断言包内有 `horon-src/frontend/cli.py`。不要手改，也不进 git。
- 控制台页面（`web/`，随包提交，**本项目自己的源码，无构建步骤**）：`index.html` + `app.css` + `app.js`（顶栏 / 模式切换 / 搜索 / 会话）+ `api.js`（`api/*` 客户端）+ `dom.js`（DOM 构造小工具）+ `theme.js` + `graph-view.js`（图谱 canvas 力导向、缩放平移、悬浮提示、点击进解剖）+ `dissection-view.js`（概念详情 + 邻居 / 进边 / 出边）+ `review-view.js`（待审修改的同意 / 回滚）。顶部 `MODES` 数组 + 每个 view 是独立模块：以后加面板/动作（如 agent 维护的保留 / 删除 / 新增节点）只需新增一个 view 模块并往 `MODES` 加一项。`index.js` 的 `/dsh-horon/` 路由静态提供 `web/`（`GET /dsh-horon` 302 到斜杠，路径穿越被拒）；页面里相对 `api/*` 请求由 `console_api.py`（宿主 Python 通过本地运行时 spawn）调用 `backend/web_api.py` 的 `sessions` / `graph` / `concepts/search` / `concepts/{id}` / `neighborhood/{id}` / `reviews` / `reviews/{id}/approve|rollback` / `audit` 端点函数，返回 `{status, body}`。`assemble.mjs` 的 `SKIP_NAMES` 含 `dist`，所以上游 web 不进 `horon-src`；这里用的是本仓库自己的 `web/`。
- 控制台页面按 `dsh-design-system` 规范写：根元素 `.dsh-ds`（`#app`），颜色只用角色变量（`--bg` / `--bg-elev` / `--bg-hover` / `--bg-menu` / `--bg-input` / `--bg-sidebar` / `--border` / `--border-strong` / `--text` / `--text-2` / `--text-3` / `--accent` / `--on-accent` / `--ok` / `--warn` / `--danger`），尺寸只用阶梯（`--fs-*` / `--r-*` / `--sp-*` / `--ctl-*`），组件用 `.ds-*`（`.ds-seg` 模式切换、`.ds-btn`、`.ds-icon-btn`、`.ds-input`、`.ds-select`、`.ds-badge`、`.ds-card`、`.ds-list`、`.ds-tooltip`、`.ds-menu`、`.ds-text` 等），不自造按钮/徽标/卡片类，不写死颜色或字号。设计切换走 `html[data-ds-design]`（`localStorage['dsh-design-system:design']`），深浅色走 `body[data-ds-dark-theme]`。`web/design-system.css` 是从 `../dsh-design-system/client/client.js` 抽出的生成 CSS 副本（`node scripts/sync-design-system.mjs` 生成、`--check` 校验，勿手改；设计系统改了要重跑）；`tools/design` 的 `FRONTEND_GLOBS` 现在也扫 `web/**/*.css|js`，该副本在 `VENDORED_PATHS` 里不参与检查。
- 正常模型注册两个 skill：`horon-cli`（记忆）与 `horon-project`（项目知识，`project` 开启时）。`horon-cli` 正文取运行时源码 `.agents/skills/horon-cli/SKILL.md`（缺了退回包内 `skills/`），由 `index.js` 在 `get(candidate, options)` 时改写后再给出：①「每次新会话先跑 `login`」改成「需要背景时自己跑」；②删除「在线与离线」；③`## 四种角色` 收成「你只写 plain，其余由后台维护」；④「自省」只留「现场只追加、改写交给后台」；⑤删掉起名的「电路节点与 Tag」一节并把「自检与改名」重编号为 2；⑥`## Tag` 收成「只挂已有 Tag」；⑦`# 3. 电路…`、`# 4. 图谱维护与插件` 换成「由 Horon 后台维护」的说明，只保留「被守卫拦截时」；⑧`## 节点超长` 收成一句；⑨删除「模型与现实的校正」；⑩清掉工具面没有的 `list_concepts` / `place` / `cut` 与 `horon-circuit` 链接，并写入 `delete` 用法；⑪不再携带项目知识。`horon-project` 正文取包内 `horon-project/SKILL.md` 模板，由 `project.js` 的 `renderProjectSkill` 按 `options.cwd` 替换 `{{HORON_INDEX}}` / `{{HORON_PROJECT_DIR}}`（命令入口、第一层索引、最多 3 轮读取流程、写入规范与知识库不符格式、边界、目录结构与叶子格式）。不注册 `horon-circuit` / `horon-plugin`。
- 正常 `horon` 工具只接受 `login` / `recent` / `search_keyword` / `search_semantic` / `read_concept` / `list_tags` / `create_concept` / `update` / `add name|tag` / `set name|when_to_read` / `delete`（仅整节点或 `name` / `tag` / `when_to_read`，`name`/`tag` 必带值、`when_to_read` 不带值；`activation-rule` / `sensor_hook` / `tool_guard` / `inhibition` 仍被拒）与 `project <root|open|read|miss|check>`；`login` 不自动执行，但每会话（含压缩后）注入一条开局提醒：需要背景时 `login`、涉及本仓库时先加载 `horon-project`；`compile` / `audit` / `suggest_name` / `read_hook` / `batch` / `place` / `cut` 等维护命令不暴露。`login` 输出与 `read_concept` 输出会去掉规则元数据。模型收到运行时提醒/拦截时直接遵守，不查找规则来源、不换工具绕过。
- 项目知识约定：用户项目仓库内 `docs/horon/index.md`（≤300 字）、`docs/horon/<domain>/index.md`（≤300 字）、`docs/horon/<domain>/<leaf>.md`（约 1500 字；frontmatter `paths:`、`## 概要` / `## 踩坑` / `## 关键变更`）。配置 `project`（默认 true）与 `projectDir`（默认 `docs/horon`，仓库内相对路径，禁止绝对路径与 `..`）。`horon project root` 保留；子命令是 `root` / `open` / `read`（含 `--path`）/ `miss` / `check`，不再有 `kb`。

## 当前状态（2026-12-19 校订）

- 锁在上游 `99ae275`（0.1.6）；`package.json` 待发 `1.8.0`（local-only 收敛 + `horon-cli` / `horon-project` 两个 skill + `horon project`）。
- 只保留 `local`：已删除 `artifact` / `docker` / `url` / `spawn` 模式及其模块、镜像/构建物工作流、模型补丁与旧环境变量迁移。`horon.lock.json` 只保留上游 commit。
- 模型环境变量：配置字段直接使用 `HORON_{EMBEDDING,NAMER,JEV}_{BASE_URL,MODEL}` 与 `HORON_EMBEDDING_DIMENSIONS`；`HORON_*_API_KEY` 由 DSH 原生 credentials 提供，host 通过 `ctx.credentials.resolve()` 注入；配置页不管理密钥。
- 开发在 `dsh-dev` 容器里做（仓库 bind mount + `link:` 依赖）；宿主 `~/.dsh/profiles/web` 只装 npm 发布版，不要手改它的 `node_modules`。
