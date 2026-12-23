# SH5 · BLOCKED / 待主会话与其它工作包处理的遗留（第二轮更新）

第一轮检查（`docs/plan/checks/sh5/CHECK.md`）退回的 6 条已全部修掉并实测（见 PROGRESS「第二轮」与
RESULT「第二轮」），锁文件与 `verify-baseline.json` 由主会话分别以 `fb293da`、`30ed8c5` 收掉。
下面只剩**不在 SH5 地界**的项。

## 1. 其它工作包地盘（只读）

- `packages/dsh-plugin-updater/lib/config.js` 的 `DEFAULT_MANAGED` 仍列 `dsh-leftpanel` / `dsh-cockpit` /
  `dsh-design-system` 三个已删包（其 verify 34 仍过：测试不校验包是否存在）。「插件更新」页会显示三个
  永远找不到 Release 的条目。**交接 DS1（分发模块只做自更新）或 plugin-updater 侧清理。**
- `packages/dsh-horon/scripts/sync-design-system.mjs` 的 `SOURCE` 仍指
  `../dsh-design-system/client/client.js`；`--check` 现在打印 `skipping sync check` 且 exit 0（静默跳过），
  `web/design-system.css` 冻结在旧设计。**交给 horon 模块包**（源应改 `libs/ui` 的产物；`--check` 要么失败
  要么删掉静默跳过）。浏览器不读旧包，运行不受影响。

## 2. 主会话收尾的文档/配置残留（检查 §7 点名；本轮只改了 6 条要求里的，其余未顺手改）

- `.github/workflows/release.yml` 的注释/示例仍写 `dsh-leftpanel-v0.1.5`（纯示例文字）。
- `tools/eslint.boundaries.config.mjs` 的旧包清单（八个旧包名，已删三个）。
- `libs/kernel/README.md` 的旧包例子。
- `libs/ui/design/ui-spec.json` 的 `ignore` 仍含 `packages/dsh-design-system/**`（旧 spec.mjs lint 配置，
  路径已不存在，无害）。
- `libs/ui/scripts/{build,cli}.mjs` 的注释里仍提旧包（`packages/dsh-design-system`）。
- `tools/design/install-targets.mjs` 的 `PROJECTS` 只列五个旧插件包（`--check` 现为 exit 0；
  新项目 `ui`/`mod-shell`/`dsh-harness` 的 `lint:design` target 写在各自 `project.json` 里，未纳入它，
  它也不在任何门禁里）。是否把它扩成覆盖 9 个/删掉，由主会话定。

## 3. K13 页面基线里的 memory 页（设计决定，留主会话重录时拍板）

- 装上 `dsh-harness` 默认会多出 `harness-memory` 页（标签「Memory」，order 91）。SH5 冻结了 10 页基线
  （只允许改 `design-system` 页的 plugin/source），所以 `start-dsh.mjs` 的 `writeProfileConfig()` 在隔离
  profile 的用户层补丁里写 `- id: harness-memory / disabled: true`，基线 = **默认装配减 memory 页**。
- 主会话重录页面基线时二选一：①把 `harness-memory` 纳入基线（11 页）并删掉 `start-dsh.mjs` 里那条
  `disabled` 补丁；②保留补丁，并在 `packages/dsh-harness/tests/pages/README.md` 写明「10 页 = 默认装配
  减 memory」。现在 README 已写明这条补丁与理由。

## 4. 契约守卫的两条「只能当文档」的声明（检查 L7/L8）

- `check.mjs` 不判定 `value`（只判 `match` 与源码/声明行），`value` 改动不会红；要让它有效得在
  `check.mjs` 里加「value 必须被 match 命中」的规则。
- 3 条 mutable `package.*` 的声明行指 `packages/dsh-harness/package.json:2`，但那一行里没有旧包名
  （旧包已删，声明行只能指到新家）。建议在下一个契约相关包里改指真实位置或删掉，免得像声明。

## 5. 说明（不是阻塞）

- 旧三包的 **98 条行为测试**（cockpit 15 / leftpanel 69 / design-system 14）按 SH5 任务书「测试随包删掉」
  随包删除；外壳现役覆盖在 `modules/shell/test`（84）与 `libs/ui/test`（13）。M2 通用规矩「902 不许删」与
  SH5 任务书在这一处冲突，按更具体的 SH5 执行；`tools/baseline/record.mjs` 的 `EXPECTED` 已写 1035。
- `packages/dsh-harness` 目前 `private: true`，装配包不进 Release 分发（旧三包删除后，用户侧外壳来自
  本仓库源码 link 装）；正式分发口径留 M3 发版决定。
- 第一轮的 `libs/dsh-api/**` 越界改动（删掉已删包的排除项并重生成清单）已在 PROGRESS「关键决定 6」披露，
  检查认为必要但流程上应单独提交/BLOCKED；此处补记。
