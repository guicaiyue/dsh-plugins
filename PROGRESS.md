# PROGRESS · K10（对外标识契约清单与防退化检查）

工作树：`~/work/worktrees/dsh-plugins/k10`，分支 `wp/k10`，起点 `aa56e3d`。

## 进度

- [x] 读 `M1-RULES.md`、`K10.md`
- [x] 逐条到源码核实 34 条不可变标识与 14 条允许变更标识的文件与行号（不照抄任务书）
- [x] 建独立 Nx 项目 `tools/contract-guard/`：`package.json`、`project.json`、`lib.mjs`、`check.mjs`、`report.mjs`、`identifiers.json`、`README.md`
- [x] `identifiers.json`：不可变 34 条 + 允许变更 14 条 = 48 条；每条含值、种类、`file:line`、不可变/允许变、原因、验证方式
- [x] `check.mjs`：校验不可变条目的声明源码行 + 全仓源码扫描，缺失非 0 退出并打印 `MISSING <id>`；允许变更组只报告来源
- [x] `report.mjs`：从 `identifiers.json` 生成 `docs/contracts/external-identifiers.md`；`--check` 检查同步
- [x] `pnpm -s nx run contract-guard:verify` 通过
- [x] 反向验证：临时副本 `/tmp/k10-reverse` 改掉 `/dsh-archify-projects` 字面量 → exit 1（`MISSING route.archify.prefix`）；还原 → exit 0
- [x] 抽查 5 条 `file:line` 与源码一致
- [x] 写 `BLOCKED.md`（无）、提交 `wp/k10`

## 关键命令与结果

```text
$ node tools/contract-guard/check.mjs
contract-guard: 扫描根 packages；源码文件 757 个
... 34 条 OK ...
contract-guard: 不可变 34 条（失败 0 条），允许变更 14 条（不参与失败判定）。
contract-guard: PASS
exit 0

$ pnpm -s nx run contract-guard:verify
...
contract-guard: PASS
report.mjs: docs/contracts/external-identifiers.md 已同步（不可变 34 + 允许变更 14 = 48 条）
NX Successfully ran target verify for project contract-guard
exit 0

$ node tools/contract-guard/report.mjs
report.mjs: wrote docs/contracts/external-identifiers.md（不可变 34 + 允许变更 14 = 48 条）
```

反向验证（临时副本 `/tmp/k10-reverse`，未改工作树里的其他包）：

```text
GREEN-BEFORE exit=0
$ sed -i "s#/dsh-archify-projects#/dsh-archify-projects-v2#g" packages/dsh-archify-projects/src/shared/protocol.ts
RED exit=1
FAIL route.archify.prefix  [http-route-prefix]  /dsh-archify-projects  @ packages/dsh-archify-projects/src/shared/protocol.ts:19
contract-guard: MISSING 1 条不可变标识：
- MISSING route.archify.prefix (/dsh-archify-projects) @ ...:19: 声明行 ... 不含 /.../；全仓源码扫描 0 处匹配 ...
GREEN-AFTER exit=0  (还原 protocol.ts 后)
```

## 备注

- 未启动 DSH、未起任何常驻进程、未访问 127.0.0.1:13080 / :3080、未碰 `~/.dsh` / `dsh-dev`。
- 根 `package.json`、`pnpm-lock.yaml`、`nx.json`、`tsconfig.base.json`、`eslint.config.mjs` 未改。
- 运行 `pnpm -s nx run ...` 时 pnpm 按工作区锁文件自动装了 `node_modules`（被 `.gitignore` 忽略，未改锁文件）。
- `PROGRESS.md` / `BLOCKED.md` 按 `M1-RULES.md` 交付节放在工作树根；其余改动严格在 `tools/contract-guard/**` 与 `docs/contracts/**`。
