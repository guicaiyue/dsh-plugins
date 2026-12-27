# DSG3 · 阶段 3 资料库：上游固定源码融合（数据 / 检索 / 存储 / 宿主服务）

你是 `upstream` 代理。先读 `docs/plan/dsh-design-system.md` 的 §「上游源码融合」「隔离规则」
「数据恢复」与 §「实施次序与验收」阶段 3，以及 `docs/plan/design-system/LEDGER.md`。
`theme` 代理正在改 `libs/ui` 与 `modules/shell/src/client`；`uikit` 正在建 `libs/ui-react`。
本轮你只做**资料库的宿主侧/数据/检索/存储/许可**，不碰设计页 UI（`modules/shell/src/client/**`）。

## 上游源码

- 仓库 `https://github.com/xuekele0717/dsh-ui-design-pro`，固定 commit
  `3f86dcbacb64a381cac963ea01d7cd69b4ada8ad`（2026-12-26 已确认可访问）。
- 克隆到 `~/work/upstream/dsh-ui-design-pro`（只读参考，不入本仓；按本机目录规范）。
  先 `git clone` 后 `git checkout 3f86dcb...`（或 `git init` + fetch 单 commit，浅克隆即可），
  确认 `HEAD` 与 commit 一致。不要从别的位置引用它。
- 上游包含：`data/`、`设计规范.md`、`lib/search.js`、同义词、`lib/embedding.js`、`lib/store.js`、
  `index.js`、`lib/tool.js`、`client.js`、`locale/`；约 974 个唯一 ID 均带 `demoHtml`。
  先盘点（条目数、总大小、字段、分类、搜索实现、工具名、存储键、locale）再动手。

## 允许写的范围

- `modules/shell/src/host/design-library/**`（新建）
- `modules/shell/src/host/design-library.ts` 或同类（由 `modules/shell/src/host/index.ts` 接入；
  只追加注册，不改现有行为；如需新增 host row 先给 lead 报告）
- `modules/shell/assets/design-library/**`（新建：内置只读数据、规范、许可、可能的压缩/索引）
- `tools/harness-manifest/assets.mjs`（给 `shell` 加资产条目；改后构建会拷到 `lib/modules/shell/assets/`）
- `modules/shell/test/design-library*.test.mjs`（新建）
- `docs/plan/design-system/UPSTREAM-MAP.md`（固定来源/commit/原文件→移植位置对照表、数据协议、接口清单）
- `docs/plan/design-system/evidence/library/**`（只读测试输出）

不要改：`libs/ui/**`、`modules/shell/src/client/**`、`modules/shell/src/client/DesignSystemPage.tsx`、
`modules/shell/module.json`（要改先报告）、`tools/contract-guard/identifiers.json`
（新 storage key/路由等对外标识先写进你的交付报告，由 lead 统一登记）、其他模块。

## 方案要求（逐条落地）

1. **数据与资产**：`data/`、`设计规范.md` 用 `tools/harness-manifest/assets.mjs` 纳入 shell 资产。
   内置库**只读**；检索按页返回元数据（分页/限制），详情按 ID 取，列表/预览**只在可视范围
   加载**（设计接口：索引/元数据 → 详情 → demo/预览分开返回，禁止一次把 974 条 demoHtml 全吐给
   客户端）。补齐本仓校验脚本（上游快照未附其 scripts）。
2. **检索**：移植中文分词、同义词、字段权重、兜底检索到一个纯 Node 模块（无第三方依赖优先）；
   默认完全本地；可选语义重排只留独立适配接口/配置（默认关，不能默认外发）。测试：中文分词、
   同义词、字段权重、无结果兜底、分页/详情一致性（974 条索引与详情一致）。
3. **存储恢复**：包内只读库 + 独立用户目录（建议 `$DSH_HOME/design-library/` 下，路径写进报告；
   用户数据**只在使用管理功能后写入**）。每条修改或删除标记保存为**同一 ID 的一份原子记录**，
   校验版本并串行写入；检索索引可重建。测试：并发冲突、写一半退出、重启重建、升级保留编辑与
   删除结果。资料增删改**不改变**生产主题、组件代码或开发规则。
4. **宿主资料服务**：在 shell 宿主增加独立资料服务，复用 kernel 鉴权与原子写；页面和工具共享
   检索、详情、标签、指南、增改删。检查现有工具名与路由避免重名/双写（现有 `plugin_updater`
   工具、各模块路由前缀）；已有上游数据可显式导入（导入动作与路径写清）。
   路由前缀建议 `/api/harness/design-library/...` 或 `.../shell/design-library/...`，按仓库现有
   宿主路由/鉴权方式实现，写进 `UPSTREAM-MAP.md`。
5. **隔离规则（宿主/数据侧）**：查询与写入做准入校验（ID 合法、体积上限、批量上限）；
   用户新增/修改的未审内容默认只返回源码/静态预览标记，不返回可自动执行的 HTML 让 UI 执行；
   资料增删改不影响生产主题/组件/规则。示例的沙箱 iframe/CSP 由波次 2 的 UI 实现，你负责数据侧
   标注（是否已审、来源、demo 与字段分离）与准入。
6. **许可**：保留 MIT 全文与 philomelcc、xuekele0717 双方版权，随源码与发布资产保留；在
   `UPSTREAM-MAP.md` 写清固定 commit 与文件对照。

## 先做评估再动工

克隆与盘点后，先给 lead 发一条 ≤15 行消息：条目数/总大小/是否需要压缩/建议的目录与路由/是否有
阻塞（例如数据 >20 MB、需要新 host row、工具名冲突）。然后继续实现（lead 不反对即按建议做）。

## 验证与交接

- `node --test modules/shell/test/design-library*.test.mjs`（不依赖 3080）。
- `node tools/harness-manifest/build.mjs` 确认资产进了 `lib/modules/shell/assets/design-library/`；
  如与 `theme` 代理的构建并发冲突，可只跑 assets 相关检查或稍后由 lead 重跑。
- 走共享任务板 claim/complete `DSG3`，给 lead 发消息：文件清单、路由/工具名、用户数据目录、
  新对外标识（待登记）、测试命令与结果、未完成项/风险。
