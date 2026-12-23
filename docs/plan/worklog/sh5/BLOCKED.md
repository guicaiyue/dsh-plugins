# SH5 · BLOCKED / 待主会话处理的遗留

SH5 任务书范围内的验收全部通过；下面几项是**不在 SH5 地界**（只读文件 / 其它工作包地盘）但还指着已删
三个旧包的遗留，如实列出，未顺手改（`libs/dsh-api` 那条例外：验收第 3 条要求它通过，已做最小改动，见
PROGRESS「关键决定」6）。

## 1. 根配置（主会话地界）

- `package.json`（根）：
  - `description` 仍写「dsh-leftpanel, ..., dsh-cockpit, ...」。
  - `scripts.model:design` 仍是 `node tools/design/cli.mjs model --out packages/dsh-design-system/design/model.json`
    —— 目标目录已删，现在跑会写进不存在的路径/报错；正确值应为
    `--out libs/ui/design/model.json`（`node tools/design/cli.mjs model` 的默认值已经是 `libs/ui/design/model.json`）。
- `nx.json` 的 `targetDefaults["lint:design"].inputs` 仍写
  `{workspaceRoot}/packages/dsh-design-system/design/**` 与 `.../spec/kit.css`（已删）。
  当前不影响运行（`pnpm -s nx run-many -t lint:design` exit 0，8 个项目），但**缓存键不含
  `libs/ui/design/**` 与 `libs/ui/spec/kit.css`**：改了设计源之后 `lint:design` 可能命中旧缓存。
  建议改成 `{workspaceRoot}/libs/ui/design/**`、`{workspaceRoot}/libs/ui/spec/kit.css`（或加两条）。
- `.github/workflows/release.yml` 的注释/description 示例仍写 `dsh-leftpanel-v0.1.5`（纯示例文字，不影响运行）。

## 2. 其它工作包地盘（只读）

- `packages/dsh-plugin-updater/lib/config.js` 的 `DEFAULT_MANAGED` 仍列 `dsh-leftpanel` / `dsh-cockpit` /
  `dsh-design-system` 三个已删包（其 verify 34 仍过：测试不校验包是否存在）。要由 plugin-updater 侧或
  主会话清掉，否则「插件更新」页会显示三个永远找不到 Release 的条目。
- `packages/dsh-horon/scripts/sync-design-system.mjs` 的 `SOURCE` 仍指
  `../dsh-design-system/client/client.js`（horon 的作者脚本；`web/design-system.css` 是既存拷贝，浏览器
  不读旧包）。
- `libs/ui/design/ui-spec.json` 的 `ignore` 仍含 `packages/dsh-design-system/**`（旧 spec.mjs lint 配置，
  路径已不存在，无害；spec.mjs 已搬到 `libs/ui/scripts/spec.mjs`，真正的门禁是 `tools/design`）。

## 3. 基线重录（留主会话，SH5 按规矩不动 `verify-baseline.json`）

- `tools/baseline/record.mjs` 已改：`PACKAGES` 删三项 → `dsh-context-domains, dsh-horon, dsh-plugin-updater,
  dsh-credentials-vaultwarden, dsh-archify-projects, kernel, dsh-harness, ui, mod-shell`；
  `EXPECTED` 合计 **1133 → 1035**（83+360+34+110+217+104+30+13+84），各项与实测一致。
- `tools/baseline/verify-baseline.json` **没动**（仍是上一轮 1133，含已删的三个项目），所以现在
  `pnpm agent:verify` **exit 1**，仅因为这三条：
  `verify-target-missing: dsh-cockpit / dsh-leftpanel / dsh-design-system`。
  其余证据（本次实跑，见 `RESULT.md`）：6 道门禁全 ok、`nx-verify` 9 个包 1035 tests / 0 fail、
  每个包计数与基线一致、`baseline` item 判「每个包的测试数都与基线一致」。
  主会话跑 `node tools/baseline/record.mjs` 重录到 1035 后，`pnpm agent:verify` 应回到 exit 0。

## 4. 说明（不是阻塞，但接手要知道）

- 旧三包的 **98 条行为测试**（cockpit 15 / leftpanel 69 / design-system 14）按 SH5 任务书
  「它们的测试随包删掉」随包删除；外壳的现役行为测试在 `modules/shell/test`（84 条）与
  `libs/ui/test`（13 条）。M2 准则里「902 不许删」与 SH5 这份任务书在这一处冲突，按更具体的 SH5 执行，
  数字已在 `record.mjs` 的 `EXPECTED` 与 `SKILL.md` 里写清。
- K13 页面测试的隔离 profile 里关了 `harness-memory` 空壳行（见 PROGRESS「关键决定」1）。若后续
  `modules/memory` 改成真页面或改 key，需要重新评估这条补丁。
