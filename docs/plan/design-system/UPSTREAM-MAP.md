# UPSTREAM-MAP · 上游设计资料库 → 本仓（DSG3 / 阶段 3）

本文件是阶段 3 的交接真源：固定来源、许可、文件对照、数据协议、接口清单、用户数据与导入规则、
一致性校验、测试命令与未完成项。路由/工具/数据目录/记录文件的对外标识以本文为准，待 lead 统一登记进
`tools/contract-guard/identifiers.json`。

## 1. 固定来源与许可

| 项 | 值 |
| --- | --- |
| 上游仓库 | `https://github.com/xuekele0717/dsh-ui-design-pro` |
| 固定 commit | `3f86dcbacb64a381cac963ea01d7cd69b4ada8ad`（`2026-12-22T11:02:05+08:00`，本机 `~/work/upstream/dsh-ui-design-pro` 只读参考，不入本仓） |
| 许可 | MIT。保留全文，版权 `Copyright (c) 2025 philomelcc` 与 `Copyright (c) 2026 xuekele0717` 双方 |
| 许可文件 | `modules/shell/design-library/LICENSE`（随包资产与发布 tarball 一起走） |
| 来源记录 | `modules/shell/design-library/PROVENANCE.json`（commit、counts、sha256 校验和） |
| 导入日期 | 2026-12-26 |
| 导入条目 | 974 条唯一 ID（索引 974、详情文件 974、全部有 `demoHtml`）；52 组同义词；《设计规范》35,444 字节（491 行） |

资产原样拷贝、不压缩：974 条详情合计约 12 MB（构建后 `lib/modules/shell/assets/design-library/` 979 个文件）。
构建由 `tools/harness-manifest/assets.mjs` 的 `MODULE_ASSETS.shell = ['skills/dsh-design', 'design-library']` 驱动，
源在 `modules/shell/design-library/`（相对模块根），构建落点是
`packages/dsh-harness/lib/modules/shell/assets/design-library/`；运行时 `assets.ts` 依次找源码树、仓库构建产物、
npm 安装包三个位置。

## 2. 上游原文件 → 本仓位置

| 上游文件（commit `3f86dcb`） | 本仓位置 | 说明 |
| --- | --- | --- |
| `data/index.json` | `modules/shell/design-library/data/index.json` | 974 条元数据（`version: 2`、`updatedAt`、`designs[]`），**不含** prompt/demoHtml |
| `data/designs/<id>.json` | `modules/shell/design-library/data/designs/<id>.json` | 974 个详情（元数据 + `prompt` + `demoHtml`），逐 ID 一文件 |
| `data/synonyms.json` | `modules/shell/design-library/data/synonyms.json` | 52 组同义词（字符串数组的数组） |
| `设计规范.md` | `modules/shell/design-library/design-guide.zh.md` | 35,444 字节；标题仍为 `# UI 设计演示规范`；仅改名避免与源码目录/文档混淆 |
| `LICENSE` | `modules/shell/design-library/LICENSE` | MIT 全文 + 双方版权 |
| —（新增） | `modules/shell/design-library/PROVENANCE.json` | 来源、计数、sha256（index/synonyms/designGuide/license/designsAggregate）与聚合算法说明 |
| `lib/search.js` | `modules/shell/src/host/design-library/search.ts` | 中文 2 字滑窗、停用词、同义词展开（原词 1.0 / 同义词 0.6）、字段权重、bigram 兜底；纯同步函数、零依赖、不外发 |
| `lib/store.js` | `modules/shell/src/host/design-library/{library,sanitize,assets}.ts` | 拆成三块：资料服务与合并/持久化（`library.ts`）、输入归一化与准入（`sanitize.ts`）、内置库读取（`assets.ts`）；用户数据目录/记录格式见 §5 |
| `index.js` | `modules/shell/src/host/design-library/{http,tool}.ts` + `modules/shell/src/host/design-library.ts` + `modules/shell/src/host/index.ts` 末尾接入 | 拆成 HTTP 路由、工具、宿主注册三块；不新增宿主行、不改 `inject`（仍 `['webServer']`，工具走动态 `ctx.inject(['tools'], ...)`） |
| `lib/tool.js` | `modules/shell/src/host/design-library/tool.ts` | 工具 schema 与 `execute`；统一返回 JSON 文本（`{ok:true,...}` / `{ok:false,error}`），不抛异常给宿主 |
| `lib/embedding.js` | `modules/shell/src/host/design-library/rerank.ts`（只留接口与默认关闭配置） | **不移植**上游实现：上游默认关，但启用后会向用户配置的 OpenAI 兼容端点发 query/摘要（外发）。本仓不读 `config.json`、不发网络请求、也不接进 `searchDesigns`；仅保留 `SemanticRerankAdapter` 接口、`SemanticRerankRegistry` 与 `SEMANTIC_RERANK_DEFAULT_CONFIG`（`enabled:false`），以后接本地/自托管向量须显式注册并显式启用 |
| `lib/seeds.js` | 不移植 | 上游从种子生成 `data/` 的构建期数据；本仓直接用已固定的 `data/` 快照，种子不再是真源 |
| `client.js`、`locale/` | 下一波（DSG5）UI，本轮不做 | 宿主只提供数据/预览隔离标记；页面与组件由阶段 2/4 迁移 |
| `cordis.patch.yml`、`package.json`、`icon.svg` | 不适用 / 不移植 | 本仓把能力追加进现有 `harness-shell` 宿主行，不建独立插件与独立行 |
| 上游 `/ui-design-pro/*`、`/wb/ui-design-pro/*` 路由 | 由 `/api/harness/design-library/*` 取代 | 上游路由名与 `/wb/...` 兼容入口不保留；本仓只有一条 prefix 路由，无匿名子路径 |

## 3. 数据协议（三层分离）

**原则**：列表只给元数据、详情给 prompt、demo 单独走 `/preview`；974 条 `demoHtml`（约 6.3 MB）绝不会随列表/检索下发。
只有未被用户改动过的内置条目算已审（`reviewStatus: 'reviewed'`）；任何用户新增/修改/导入内容一律
`reviewStatus: 'unreviewed'`。

### 3.1 字段（`DesignMeta` / `Design`）

| 字段 | 类型 | 说明 / 上限 |
| --- | --- | --- |
| `id` | string | `[A-Za-z0-9][A-Za-z0-9._-]{0,79}`（内置最长 26）；记录文件名 `<id>.json`；`update/delete` 也接受精确名字（先按 id、再按名字，名字忽略大小写） |
| `name` | string | 必填，≤60 字符（去空白），**可见集内唯一**（忽略大小写；改名撞车 → `duplicate-name` 409） |
| `tags` | string[] | ≤8 项，单项 ≤20 字符；输入也接受 `'、'` 或 `','` 分隔的字符串 |
| `aliases` | string[] | ≤8 项，单项 ≤40 字符；输入也接受分隔字符串 |
| `summary` | string | ≤300 字符 |
| `usage` | string | ≤240 字符 |
| `caution` | string | ≤240 字符 |
| `hint` | string | ≤120 字符 |
| `inspiration` | string | ≤300 字符 |
| `related` | string[] | ≤8 项，单项 ≤60 字符；可写 id 或名字，详情里解析成 `{ref,resolved,id?,name?}` |
| `createdAt` / `updatedAt` | number (ms) | 宿主时钟决定；`update` 保留原 `createdAt` |
| `prompt` | string | 详情/预览里才出现；必填（create），≤32768 字节 |
| `demoHtml` | string | 只在 `/preview` 与工具 `get(includeDemo)`/`preview` 出现；必填（create），≤409600 字节 |

字段上限常量在 `constants.ts` 的 `FIELD_LIMITS`；超限错误码 `field-too-large` / `too-many-items` / `demo-too-large` / `invalid-field`；
未知字段被忽略；`id`/时间戳/`deleted` 等不可通过 patch 改。

### 3.2 列表（`GET /list` 和工具 `search`/`list`）

```
{ ok: true, value: { designs: DesignViewMeta[], total, libraryTotal, offset, limit, mode, tags } }
```

- `DesignViewMeta` = `DesignMeta` + `{ origin, source, reviewStatus, edited, revision }`：
  - `origin`: `builtin`（id 属于当前内置库）| `user`；
  - `source`: 当前内容来自 `builtin`（未改动的内置）还是 `user`（用户记录/用户新增）；
  - `reviewStatus`: `reviewed` 仅当 `source === 'builtin'`，否则 `unreviewed`；
  - `edited`: `origin === 'builtin' && source === 'user'`；
  - `revision`: 内置未改写为 0；每次用户写入（create/update/delete/import）`+1`。
- **列表项永不包含 `prompt`/`demoHtml`**；`tags` 是标签计数 `{tag,count}[]`（按数量、tag 排序）。
- 参数：`q`（≤200 字符，按字符数算；超长 → `query-too-long` 400）、`tag`（≤40，`tag-too-long` 400）、
  `offset`（≥0）、`limit`（1..200，默认 24，>200 截到 200；非整数/负数 → `invalid-field` 400）。
- `mode`: `keyword`（词面+同义词命中）| `fuzzy`（词面全不命中时按相邻字 bigram 重合兜底）| `all`（无 `q`，按 `createdAt` 倒序、同分按 id 升序）。
- `total` = 当前筛选命中数；`libraryTotal` = 可见全集大小（不随筛选变）。
- 同一可见集 + 同参数分页稳定、不重复；974 条按默认 24 / 上限 200 翻页并集 = 索引全集。

### 3.3 详情（`GET /get?id=` 和工具 `get`）

```
{ ok: true, value: { design: DesignViewMeta, prompt, related: RelatedRef[] } }
```

- **不含 `demoHtml`**；`related` 逐项解析为 `{ref, resolved, id?, name?}`，解析不到的项 `resolved:false` 且没有 `id`/`name` 键
  （内置 1312 条引用：606 按 id、672 按名字、34 条解析不到）。
- 缺 `id` → `invalid-field` 400；未知 → `not-found` 404。
- 工具 `get`：`includeDemo:true` 时额外返回 `demoHtml` 与 `demo: {reviewStatus, executable, origin, source, bytes, signals}`；
  不带时与 HTTP 详情一致（无 `demoHtml` 键）。

### 3.4 预览（`GET /preview?id=` 和工具 `preview`）

```
{ ok: true, value: DesignPreview }
DesignPreview = {
  id, name, revision, origin, source, reviewStatus,
  executable: boolean,
  mode: 'sandboxed-iframe' | 'source',
  html: string | null,        // 仅 reviewed 非 null
  sourceText: string | null,  // 仅 unreviewed 非 null
  sandbox: string | null,     // 仅 reviewed 为 'allow-scripts'
  csp: string | null,         // 仅 reviewed 为 PREVIEW_CSP
  bytes: number,
  signals: { hasScript, hasForm, hasIframe, hasInlineHandler, hasJavascriptUrl, externalUrls: string[] }
}
```

- `executable === true` 等价于 `reviewStatus === 'reviewed'`（只有未改动的内置条目）；UI 才可把 `html` 放进沙箱 iframe。
- **所有用户新增/修改（含改过的内置）→ `executable:false`、`mode:'source'`、`html:null`、`sandbox:null`、`csp:null`，只给 `sourceText`**；
  UI 不得执行它。
- `sandbox = 'allow-scripts'`（不给 same-origin / forms / popups / top-navigation）。
- `csp` 是建议值（由 UI 注入 iframe），全文：

```
default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; navigate-to 'none'
```

- `signals` 只报告、不阻止：974 条中 970 条含 `<script>`、3 条含真外链（`https://cdn.example.com`、`https://d.design/...`、`https://team.dev/...`；
  另有 14 条只出现 SVG `xmlns` 的 `http://www.w3.org/2000/svg`，不算外链）、3 条含内联事件处理器。
- 工具 `preview` 直接展开 `DesignPreview` 字段（`ok:true` 顶层带 `executable/html/sourceText/...`）。

## 4. 宿主接口

### 4.1 路由（prefix `/api/harness/design-library`，`auth: 'required'`）

一条 prefix 路由，经 kernel `createGuardedRoutes`（不传 `requestRejection`；无 peer 时由闸门返回 401 纯文本 `unauthorized`）。
**没有匿名子路径**。注册挂在 `ctx.effect(fn, 'harness-shell: design-library routes')` 上；失败只 warn 不抛。

| 方法 | 子路径 | 参数 | 成功 `value` |
| --- | --- | --- | --- |
| GET | `/list` | query: `q?`、`tag?`、`offset?`、`limit?` | `ListResult`（§3.2） |
| GET | `/get` | query: `id`（id 或名字，必填） | `DesignDetail`（§3.3） |
| GET | `/preview` | query: `id`（必填） | `DesignPreview`（§3.4） |
| GET | `/tags` | — | `{ tags: TagCount[], total }` |
| GET | `/guide` | — | `{ text, available }`（不可用时 `{text:'',available:false}`） |
| GET | `/status` | — | `LibraryStatus`（§4.3） |
| POST | `/create` | JSON body = 设计字段（`id?`、`name`、`prompt`、`demoHtml` 必填；其余可选） | `{ design: DesignViewMeta, revision }` |
| POST | `/update` | JSON body = `{ id, expectedRevision?, patch? }`（平铺字段也接受；`patch` 覆盖顶层） | `{ design, revision }` |
| POST | `/delete` | JSON body = `{ id, expectedRevision? }`，或 `{ items: [{id, expectedRevision?}] }`，或 `{ ids: string[] }` | 单条也返回 `{ deleted: [DeleteResult], missing: [], conflicts: [] }`；批量返回 `{ deleted, missing, conflicts }` |
| POST | `/import` | JSON body = `{ source?: 'ui-design-pro', overwrite?: boolean }` | `ImportResult`（§6） |

信封：成功 `{ ok: true, value }`；失败 `{ ok: false, error: { code, message } }`（`details` 不进响应）。
响应头 `content-type: application/json; charset=utf-8`、`cache-control: no-store`；原子写用 kernel 的 `writeNodeJson`。

错误码/状态：

- `invalid-field` 400、`invalid-id` 400、`invalid-body` 400、`invalid-request` 400、`too-many-items` 400、`field-too-large` 400、
  `demo-too-large` 400、`query-too-long` 400、`tag-too-long` 400、`batch-too-large` 400、`body-too-large` 413；
- `duplicate-name` 409、`id-exists` 409、`revision-conflict` 409（message 含「当前是 N」，供刷新调和）；
- `not-found` 404、`method-not-allowed` 405（响应头 `allow` 列出允许的方法）；
- `import-source-missing` 404、`import-source-empty` 404；`library-unavailable` 503、`library-incomplete` 503、`user-store-unavailable` 503；
- 其它异常 → `internal` 500（日志 warn 记录原始 message）。

请求体：空体视为 `{}`；> 2 MB → `body-too-large` 413（读体即拒，不解析）；坏 JSON / 不是对象 → `invalid-body` 400。
query 的整数参数非整数/负数 → `invalid-field` 400。未知子路径 → 404 `not-found`；方法不对 → 405。

路由实现：`http.ts`（`createDesignLibraryDispatch` 可直接单测；`registerDesignLibraryHttp` 包 `lazyNodeRoute` + `createGuardedRoutes`）。
`modules/shell/src/host/index.ts` 的 `apply` 末尾只追加一次 `registerDesignLibrary(ctx as unknown as DesignLibraryHostCtx)`，
现有 info 路由、`dsh-design` skill、自检登记与 `inject: ['webServer']` 都不变。

### 4.2 agent 工具 `design_library`

- 名称：**`design_library`**（上游叫 `ui_design_pro`；改名避免与上游插件同时启用时工具重名；现有 `plugin_updater` 不冲突）。
- 注册：`ctx.inject(['tools'], scoped => registerDesignLibraryTool(scoped, library, logger))`；没有 tools / 没有
  `register` 就静默跳过；挂在 `ctx.effect(install, 'harness-shell: design_library tool')`；失败只 warn。
- 与页面共用**同一个** `DesignLibrary` 实例（HTTP 与工具看到同一可见集；写入都会落盘）。
- `parameters`：`{ type:'object', properties:{ action, q, tag, offset, limit, id, ids, includeDemo, expectedRevision, name, tags, aliases, related, summary, usage, caution, hint, inspiration, prompt, demoHtml }, required:['action'], additionalProperties:false }`。
- `action` enum（10 个）：`search`、`list`、`get`、`preview`、`tags`、`guide`、`create`、`update`、`delete`、`status`。
  **没有 `import`**（旧数据导入只走 HTTP `POST /import` 或 `library.importLegacy()`；工具不暴露迁移动作）。
- 传参约定：`search` 用 `q`、`tag`；`list` 用 `tag`、`offset`、`limit`（`q` 被忽略）；`get`/`preview` 用 `id`；
  `create` 不接受显式 `id`（自动生成 `d<base36 time><4 hex>`）；`update` 用 `id` + 字段（或 `patch` 对象）+
  `expectedRevision?`；`delete` 用 `id` 单条或 `ids: string[]` 批量（≤200）；`offset`/`limit`/`expectedRevision`
  必须是非负整数（`limit` 非法 → `invalid-field`）。
- 输出：`output.schema = { type:'string' }`；`output.render = (_args, value) => [{ type:'text', text: String(value) }]`；
  `execute` 永远返回 JSON 文本，**不抛**：
  - 成功 `{ ok:true, action, ... }`：`search`/`list` → `{ mode, total, libraryTotal, offset, limit, designs }`（search/list 只返回元数据，不含 prompt/demoHtml）；
    `get` → `{ design, prompt, related }`（`includeDemo:true` 再加 `demoHtml` 与 `demo` 信号）；
    `preview` → 展开 `DesignPreview`；`tags` → `{ tags, total }`；`guide` → `{ text, available }`；`status` → `{ status }`；
    `create`/`update` → `{ design, revision }`；`delete` → `{ deleted, missing, conflicts }`；
  - 失败 `{ ok:false, action, error:{ code, message } }`；非法 action → `invalid-action`；参数非法 → `invalid-field`；找不到 → `not-found`；冲突 → `revision-conflict`。

### 4.3 `LibraryStatus`（`/status`、工具 `status`）

`{ visibleTotal, builtinTotal, userRecords, deletions, userDir, recordsDir, assetsDir, assetsAvailable, synonyms, guideAvailable, importSourceAvailable, importSourcePath, upstreamCommit, builtinError? }`。
`userRecords` 只数未删的合法记录；`deletions` 数 tombstone；内置资产不可用时 `status` 仍成功返回（`assetsAvailable:false`、`builtinError` 说明原因、`visibleTotal:0`），
而 `list/get/preview` 抛 `library-unavailable` 503（`guide` 返回 `{text:'',available:false}`）。`status` 不落盘。

## 5. 用户数据、并发与升级

- 数据目录：**`$DSH_HOME/design-library/`**（`lib.kernel` 的 `resolveDshHome`；与上游 `$DSH_HOME/storages/ui-design-pro/` 分开）。
- 记录文件：**`$DSH_HOME/design-library/records/<id>.json`**，一条 id 一份原子记录（修改与删除都落同一文件）：

```
{
  "version": 1,
  "id": "alpha",
  "deleted": false,
  "design": { ...完整 Design，含 prompt/demoHtml... },   // tombstone 时没有 design
  "base": "builtin" | "user",                            // 写入时该 id 是否在内置库（审计用；合并以实时内置库为准）
  "revision": 1,                                         // 乐观并发版本；内置未改写=0
  "createdAt": 1797000000000,
  "updatedAt": 1797000000000
}
```

- 写入：`kernel.writeJsonFile`（tmp + fsync + rename，mode 0600，`beforeRename` 钩子可做半写故障注入）；**只读路径不建目录、不写任何文件**
  （首次写入才 `mkdir -p records`）。
- 串行：同一 `DesignLibrary` 实例内所有写入走一条 Promise 写链（`Promise.allSettled` 同 revision 并发只有一个成功，其余 409 `revision-conflict`；
  不带 `expectedRevision` 的并发写按到达顺序串行、版本递增、全部保留）。**跨进程/多实例没有文件锁**（见 §8）。
- 半写失败：写失败时旧记录、内存索引与磁盘上都保持旧状态，不留 tmp；重试成功。
- 读取容错：坏 JSON / 未知 `version` / 字段超限 / 文件 id 与内容 id 不符的记录被跳过并 `warn`（不使整库不可用）；隐藏文件、非 `.json`、临时文件忽略；
  坏记录对应的内置 id 回退显示内置原样。
- 合并（每次从内置索引 + 记录实时算可见集）：内置 id 有未删记录 → 用记录内容（`origin:'builtin'`、`source:'user'`、`unreviewed`、`edited:true`、记录 revision）；
  内置 id 有 tombstone → 隐藏；记录 id 不在内置库 → `origin:'user'`、`source:'user'`。
- 升级：只换 `modules/shell/design-library/` 资产并重建，用户记录不动。新内置条目自动出现（`reviewed`、revision 0）；旧内置被删除的条目因旧墓碑或用户记录仍隐藏；
  用户对内置的修改/删除继续生效；用户自建 id 的条目保留。
- 删除：`remove` 写 tombstone（`deleted:true`、无 `design`、revision+1、name 释放）；被删 id 可再次 `create` 复活（`origin` 按实时内置库判定；rev 继续递增；未审）；
  批量删除上限 200，`missing` 报找不到的 key（按去掉空白/归一后的字符串），`conflicts` 报 `{id,currentRevision}` 且不删冲突项；同批重复删除的 id 当缺失处理、不重复写墓碑。
- 批量删除不是跨条目事务：逐条原子写，前面的条目成功后中途失败会留下已删部分。

## 6. 上游旧数据导入（显式动作）

- 来源（只读）：**`$DSH_HOME/storages/ui-design-pro/`**。
  - v2：`index.json` 不使用；读 `designs/*.json`（逐文件，`{design}` 对象或数组/`{designs:[]}` 都兼容）+ `deleted.json`；
  - v1：没有 `designs/` 时读 `designs.json`（单文件 `{version:1,updatedAt,designs:[...]}`）+ `deleted.json`；
  - `$DSH_HOME/storages/ui-design/`（上游 embedding 配置）不读、不迁移。
- 触发：`POST /import` body `{ source?: 'ui-design-pro', overwrite?: boolean }`（`source` 只接受 `'ui-design-pro'` 或缺省；`overwrite` 必须布尔）或 `library.importLegacy({overwrite})`。
  工具 `design_library` **没有** import action。
- `ImportResult`：`{ source:'ui-design-pro', sourcePath, imported, overwritten, skippedIdentical, skippedExisting, deleted, skippedInvalid, totalLegacy }`。
- 规则（逐条，串行写入；**绝不修改旧库文件**）：
  1. 旧设计 id 与当前内置详情**内容全同**（比较 11 个内容字段，不含时间戳）→ `skippedIdentical`（不写用户记录）；
  2. 已有用户记录且非 `overwrite` → `skippedExisting`；`overwrite:true` → 覆盖写（`overwritten`，revision = 旧记录 +1）；
  3. 否则写入用户记录（`imported`；`base` 按当前内置库是否含该 id；`revision` 从 0/旧记录递增）；旧设计的时间戳保留 `createdAt`，`updatedAt` 用宿主 now；
  4. 旧库 `deleted.json` 条目：若该 id 也出现在旧库 designs → 忽略；既非内置也无记录 → 忽略；已有非删记录且 `!overwrite` → 忽略；`overwrite` 时写 tombstone（`deleted` 计数）；已删记录不重复写；
  5. 旧库坏条目/坏文件 → `skippedInvalid` 计数，不阻断其余条目；`totalLegacy` = 解析出的有效旧设计数；
  6. 上限：>2000 条 → `import-too-large` 400；旧库目录不存在 → `import-source-missing` 404；目录存在但无有效设计且无删除记录 → `import-source-empty` 404。
- 属性：`status.importSourceAvailable` 表示旧库目录存在；`status.importSourcePath` 给出绝对路径。

## 7. 一致性校验与 PROVENANCE

`modules/shell/src/host/design-library/validate.ts`：

- 命令：`node modules/shell/src/host/design-library/validate.ts [assetsDir]`（无参数自动定位源码树资产；stdout 输出 JSON 报告；失败 exit 1）。
- 校验内容：资产目录/`data/index.json`（`version:2`、974 元数据、id 唯一合法）/`data/designs/*.json` 与索引 id 集合（缺详情、孤儿、非法文件名）/
  逐条字段一致（元数据 12 字段，归一后比较）/`related` 解析统计（warning）/同义词组/《设计规范》非空/LICENSE 含
  `MIT License` + 双方版权 + `Permission is hereby granted`/PROVENANCE 固定 commit、counts 与实际一致、sha256（index/synonyms/designGuide/license/designsAggregate）/demo 信号统计与字段上限。
- 固定值：`EXPECTED_DESIGN_COUNT = 974`、`UPSTREAM_COMMIT = 3f86dcb…`。**升级资产时须同步改这两个常量与 PROVENANCE 的 commit/checksums**。
- `PROVENANCE.json` 的 `checksums.designsAggregate` 算法（写实现/复核都要照它）：
  sha256 over the **sorted** `data/designs/*.json` files of lines `<basename>\0<sha256(file)>\n`（basename 例 `dropdown-nav.json`，**不带** `designs/` 前缀）。
- 2026-12-26 实测（`ok:true`、errors `[]`）：
  `indexEntries:974, detailFiles:974, designsParsed:974, mismatched:0, tagCount:26, synonymGroups:52, guideBytes:35444,
  licenseOk:true, provenanceCommit:3f86dcb…, checksumsVerified:true, relatedRefs:1312, relatedResolvedById:606, relatedResolvedByName:672,
  relatedUnresolved:34, demosWithScript:970, demosWithExternalUrls:3, demosWithInlineHandler:3, maxPromptBytes:8314, maxDemoBytes:21066,
  maxNameLength:20, maxSummaryLength:131`。warnings 3 条（34 条 related 解析不到、970 个 demo 含 `<script>`、3 个 demo 含外链）。
  报告存 `docs/plan/design-system/evidence/library/validate-report.json`。

## 8. 测试、构建与已知边界

测试命令（不依赖 3080；临时 `$DSH_HOME` 用 `mkdtemp`，真实资产只读用于检索与校验）：

```
node --test modules/shell/test/design-library.search.test.mjs
node --test modules/shell/test/design-library.library.test.mjs
node --test modules/shell/test/design-library.host.test.mjs
node --test modules/shell/test/design-library.validate.test.mjs
node --test modules/shell/test/shell.host.test.mjs modules/shell/test/harness-self-check.test.mjs
node --test packages/dsh-harness/test   # kernel.test.mjs 的「模块宿主行各自注册匿名信息路由」已按路径挑 info 路由（shell 行现在还有资料库 prefix 路由）
```

- `design-library.search.test.mjs`：中文滑窗/停用词/同义词权重/字段权重/强弱字段/同 score 稳定排序/bigram 兜底/标签过滤/974 分页并集/列表字段隔离/读不落盘/真实中文检索/`guide`/可选语义重排默认关闭。
- `design-library.library.test.mjs`：只读不落盘、create 归一与准入、记录文件 0600 与原子写、update 冲突、同 revision 并发、半写失败保持旧状态、重启恢复、
  坏记录跳过、内置库升级合并、删除 tombstone/复活/批量 missing+conflicts/200 上限、旧库 v2/v1 导入与 overwrite/坏条目/空库、related 解析、资产不可用 503。
- `design-library.host.test.mjs`：prefix 路由/鉴权闸（无 peer 401 纯文本）、10 条子路由、错误码/405/413/400/404/409、10 个 HTTP 动作与工具往返、
  工具与 HTTP 共用实例、注册容错（无 inject/无 tools/register 抛错）。
- `design-library.validate.test.mjs`：真实 974 条统计与 PROVENANCE/校验和、篡改夹具（不一致/缺详情/孤儿/counts/commit/校验和/许可/规范/同义词/坏详情/目录不存在）、CLI exit 0/1。
- 两个既有 host 测试只改精确断言：`shell.host.test.mjs`（routes 2 条、effects 3 条、injectCalls 加 `['tools']`）、`harness-self-check.test.mjs`（effects 标签 3 项）。
- `packages/dsh-harness/test/kernel.test.mjs` 只改一处精确断言：不再假设每个模块行只注册 1 条路由，改为按 `expected.path` 找匿名信息路由（shell 行另注册 `/api/harness/design-library` prefix 路由）；`node --test packages/dsh-harness/test` 30/30 通过。
- 构建：`node tools/harness-manifest/build.mjs` → 模块资产 1094 个文件（`lib/modules/shell/assets/design-library/` 979 个：974 designs + `data/index.json` + `data/synonyms.json` + `design-guide.zh.md` + `LICENSE` + `PROVENANCE.json`）。
- 证据：`docs/plan/design-system/evidence/library/{test-output.txt,validate-report.json,typecheck.txt,build-output.txt}`。

已知边界 / 未完成（本轮范围外或明确不做）：

1. **页面 UI**：设计系统页的资料库浏览/管理 UI 属 DSG5（波次 2/4）；本轮只交付数据与接口，并给出 `executable`/`sandbox`/`csp` 标记。
2. **语义重排**：只留接口与默认关闭配置（`rerank.ts`），未接进检索、无网络调用、无 `config.json`。
3. **跨进程锁**：同一 `homeDir` 的多个 `DesignLibrary` 实例/进程未加文件锁；单进程内串行、`expectedRevision` 乐观并发。多进程同时写可能后写覆盖先写（记录整份覆盖，不合并）。
4. **工具无 import**：旧库导入只走 HTTP；如需要 agent 触发迁移，需另立动作并先过准入审查。
5. **`validate.ts` 的 974 固定值**：升级资产时与 `PROVENANCE.json` 一起更新。
6. **批量删除非事务**：逐条原子，中途失败可能留下部分删除；单条失败不报冲突/缺失逐个回滚。
7. **`$DSH_HOME/storages/ui-design/`**（旧 embedding 配置与向量缓存）不读不迁；旧数据目录 `storages/ui-design-pro/` 只读。

## 9. 待 lead 登记/处理的新对外标识与写范围外项

- 路由前缀 `route.shell.design-library`（拟）→ `/api/harness/design-library`（10 条子路由，全部 `auth: 'required'`）；
- 工具名 `design_library`；
- 数据目录 `design-library`（`$DSH_HOME/design-library/`）；记录模式 `records/<id>.json`；
- 无新增 localStorage/storage 键、无新增页面 key、无新增 skill、无新宿主行；
- `tools/contract-guard/identifiers.json`：请 lead 按上面几项登记；
- `tools/harness-manifest/test/assets.test.mjs`：shell 资产数/文件数变化（原 115，现 1094 总文件中的 shell 部分由 lead 更新）；
- `libs/dsh-api` inventory：新增 `tools` 动态注入与路由（请 lead `--write`）；
- 根 `AGENTS.md` 的 `modules/shell` 描述可补一句资料库（lead 维护）；
- `modules/shell/test/shell.module.test.mjs` 的页面断言（`from '@dsh-harness/ui'`）由 theme/lead 随页面迁移更新；
- 资产源码目录是 `modules/shell/design-library/`（不在 `modules/shell/assets/` 下）：因为 `MODULE_ASSETS` 的条目相对模块根，构建落点必须是 `lib/modules/shell/assets/design-library/`；已在 `assets.ts` 注释与常量注释同步。
