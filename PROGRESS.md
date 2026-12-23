# PROGRESS · K10（对外标识契约清单与防退化检查）

工作树：`~/work/worktrees/dsh-plugins/k10`，分支 `wp/k10`，起点 `aa56e3d`。

## 当前清单规模（第 3 轮返修后）

- 不可变：**41 条** = **31 条非页面** + **10 个驾驶舱页面 key**
- 允许变更：**14 条**（不参与失败判定）
- 随 M4 搬走（仅记录）：**8 条**（不参与失败判定）
- 合计：**63 条**

（第 1 轮基线为 34 条不可变 = 24 条非页面 + 10 个页面 key，14 条允许变更，共 48 条；第 3 轮补齐 7 条非页面漏项后为 41 = 31 + 10。）

## 进度

- [x] 读 `M1-RULES.md`、`K10.md`
- [x] 逐条到源码核实标识的文件与行号（不照抄任务书）
- [x] 建独立 Nx 项目 `tools/contract-guard/`：`package.json`、`project.json`、`lib.mjs`、`check.mjs`、`report.mjs`、`identifiers.json`、`README.md`
- [x] 第 1 轮：不可变 34 条（24 非页面 + 10 页面 key）+ 允许变更 14 条 = 48 条；反向验证改 `/dsh-archify-projects` 红→绿
- [x] 第 2 轮（验收返修）：`scan.roots = ["packages", "modules", "libs"]`，缺失根跳过；README 补 M2 搬移时同步更新 `source.file:line` 的说明
- [x] 第 3 轮（独立检查返修）：
  - 补 7 条不可变漏项：`horon:theme`（`web/theme.js:9`）、archify 生成物 4 个 localStorage 键（`template.html:26/7136/9386/9387`）、`$DSH_HOME/.credentials.yaml`（`lib/config.js:109`）、`docs/horon`（`project.js:11`）
  - 收紧 `data-path` / `*prefix` 的 `match`：路由用完整带引号字面量；数据路径钉住完整路径构造（基址 + 各段）
  - 新增 `m4Relocate` 组（8 条，仅记录）：`/api/mobile/v1`、`/api/relay`、`$DSH_HOME/relay.json`、`$DSH_HOME/storages/mobile-plugin/remote-computers.json`、`dsh-mobile-plugin.feedback.deviceId`、`dsh-mobile-kb`、`skill-authoring`、`standard`
- [x] 第 3 轮自测：`$DSH_HOME/context-domains/` → `context-domains2` 必须红（已红→绿）；另测基址 `dshHome(env)`→`dshHome2(env)` 红、子路由 `/dsh-horon`→`/dsh-horon/_dsh` 红
- [x] `pnpm -s nx run contract-guard:verify`、`report.mjs --check` 通过
- [x] 写 `BLOCKED.md`（无）、提交 `wp/k10`

## 关键命令与结果

```text
$ pnpm -s nx run contract-guard:verify
contract-guard: 扫描根 packages, modules, libs（不存在的根跳过: modules, libs）；源码文件 757 个
... 41 条 OK ...
... 14 条 MUTABLE ...
... 8 条 M4-RELOCATE ...
contract-guard: 不可变 41 条（失败 0 条），允许变更 14 条，随 M4 搬走 8 条（后两组不参与失败判定）。
contract-guard: PASS
report.mjs: docs/contracts/external-identifiers.md 已同步（不可变 41 + 允许变更 14 + 随 M4 搬走 8 = 63 条）
NX Successfully ran target verify for project contract-guard
exit 0

$ node tools/contract-guard/report.mjs
report.mjs: wrote docs/contracts/external-identifiers.md（不可变 41 + 允许变更 14 + 随 M4 搬走 8 = 63 条）

$ node tools/contract-guard/report.mjs --check
report.mjs: docs/contracts/external-identifiers.md 已同步（不可变 41 + 允许变更 14 + 随 M4 搬走 8 = 63 条）
```

反向验证（第 3 轮，临时副本 `/tmp/k10-reverse2`，已删除；未改工作树其他包）：

```text
GREEN-BEFORE exit=0
$ sed -i "s/'context-domains'/'context-domains2'/" packages/dsh-context-domains/lib/paths.js
RED exit=1
FAIL data.context-domains.dir  [data-dir]  $DSH_HOME/context-domains/  @ packages/dsh-context-domains/lib/paths.js:13
contract-guard: MISSING 1 条不可变标识：
- MISSING data.context-domains.dir ($DSH_HOME/context-domains/) @ ...:13: 声明行 ... 不含 /path\.join\(dshHome\(env\),\s*'context-domains'\)/（实际: return path.join(dshHome(env), 'context-domains2')）；全仓源码扫描 0 处匹配 ...
GREEN-AFTER exit=0（还原 paths.js 后）

# 追加自测
基址 dshHome(env) → dshHome2(env)：BASE-RED exit=1（MISSING data.context-domains.dir）
子路由 /dsh-horon → /dsh-horon/_dsh：SUBROUTE-RED exit=1（MISSING route.horon.prefix）
还原后 GREEN exit=0
```

## 备注

- 未启动 DSH、未起任何常驻进程、未访问 127.0.0.1:13080 / :3080、未碰 `~/.dsh` / `dsh-dev`。
- 根 `package.json`、`pnpm-lock.yaml`、`nx.json`、`tsconfig.base.json`、`eslint.config.mjs` 未改；未新增根目录 `check/` 或 `CHECK.md`。
- 运行 `pnpm -s nx run ...` 时 pnpm 按工作区锁文件自动装了 `node_modules`（被 `.gitignore` 忽略，未改锁文件）。
- `PROGRESS.md` / `BLOCKED.md` 按 `M1-RULES.md` 交付节放在工作树根；其余改动在 `tools/contract-guard/**` 与 `docs/contracts/**`。
- 检查产物位置不变（`tools/contract-guard/`、`docs/contracts/external-identifiers.md`）；后续统一归集到 `docs/plan/checks/k10/` 由主会话合入时处理。
