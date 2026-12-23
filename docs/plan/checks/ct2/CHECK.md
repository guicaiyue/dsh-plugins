# CT2 检查报告（环境调控 · 页面：1839 行 client.js 拆件 + 技能/技能预设两页 + 两个会话插槽）

**总判断：要加限定条件（核心结论站得住：19 个 client 文件共 2714 行按职责拆完，旧 1839 行 `client.js` 的类名 101 / 中文文案 74 完整句与 137 个 CJK 片段 / role / aria / CSS 全部对得上；`mod-context-domains` 134/0/0、旧包 83/0/0、设计 lint 扫到 19 文件 total=0；隔离 DSH（13216，只装 `dsh-harness`）两页能开、阈值 ±、用户 skill 目录搬运、阅读弹层、预设新建/编辑/删除、hero 下拉写 session、会话头技能弹窗读项目 skill 全部走通，第一轮 29 PASS / 0 FAIL、控制台 0 error；根行开关在真 DSH 里热卸载/重建、不重复注入；旧包一行未改。限定：`mod-context-domains:verify` 的 134/0/0 依赖已构建的 `packages/dsh-harness/dist` —— 干净检出直接跑会 27 条 `缺少 dist/client.js` 失败；套件卸载清理没有自动化断言（改坏仍 134/134 绿）；同装旧包与新合包时旧包页面与 dock 存活、模块侧两条槽登记被拒并抛 2 个未捕获异常（且 `harness-context` 不关会启动期 fatal）。）**

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/ct2`（分支 `wp/ct2`，HEAD `349608e`，被检查代码提交 `a8a3ecb` / `349608e`，基线 `ea01921`）。我没有写过被检查代码；开发文件一个字节没改（我的写入只在 `docs/plan/checks/ct2/**` 与临时区 `/home/xirizhi/work/tmp/2026-12-23/chk-ct2/`，临时区已清理）。全部探测由 `bash docs/plan/checks/ct2/check/run-check.sh` 一条命令从零复跑，最后一次：**`PASS=31 FAIL=0`（ALL PASS）**，完整输出在 `docs/plan/checks/ct2/check/last-run.txt`。

**未重复的合入态全量门禁**（按 lead 指示不重复，主会话已确认）：`dsh-harness:verify` 30、`pnpm agent:verify` 7/7 门禁与 13 包 1816、`contract-guard:verify` 41、`deps` 0 违规、`eslint` 0、K13 13 passed、设计三件 0。我独立复核的是与本包结论直接相关的：模块/旧包测试、`manifest:check`、`inventory:check`、设计 lint（`--project` 精确命令）、两页源码/产物对照、隔离 DSH 与根行开关、反向验证。

---

## 一、限定条件（按重要度）

| # | 条件 | 证据 |
| --- | --- | --- |
| L1 | **`mod-context-domains:verify` 的 134/0/0 依赖已构建的 `packages/dsh-harness/dist`；干净检出直接跑会红。** `modules/context-domains/project.json` 的 `test` target 没有 `dependsOn: ["dsh-harness:build"]`，`inputs` 也没有 `packages/dsh-harness/dist/**`；但测试读 `dist/client.js` 与各页块。同仓 `mod-shell` / `mod-distribution` 的 test 都有 `dependsOn: ["dsh-harness:build"]` + dist inputs。单包 `nx run mod-context-domains:verify --skip-nx-cache` 删掉 dist 后：`ℹ tests 134 / pass 107 / fail 27`，失败原文 `Error: 缺少 dist/client.js；先跑 pnpm -s nx run dsh-harness:build`。根 `nx run-many` 只靠调度顺序，不能保证 harness build 先于本包 test。 | `run-check` §5；`modules/context-domains/project.json`；`last-run.txt` |
| L2 | **套件卸载清理没有自动化断言。** 实现正确（`install.ts` 的 effect 清理里 `return () => publishKit(null)`；真实 DSH 关根行后 `__dshContextDomainsKit` 为 `undefined`），但把清理改成 no-op 后 134/134 仍全绿；`entry.test.mjs` 的「卸载清理」只查样式/两处插槽/两页登记，不查全局键。 | `run-check` §3b / §6 R3 / §9；`last-run.txt` R3 |
| L3 | **同装旧包 `dsh-context-domains` 与新合包时，旧包页面与 dock 存活，模块侧两条槽 id 登记被拒并抛 2 个未捕获异常。** 关掉 `harness-context` 后可启动：驾驶舱只有一份「技能」「技能预设」，两页 `data-plugin=dsh-context-domains`；槽冲突原文两条（`conversation.hero.options` / `context-domains.skill-preset`，`conversation.session.header.utilities` / `context-domains.skill-dock`）；dock 实测是旧包实现（弹层 portal 到 body）。不关 `harness-context` 时 DSH 启动期直接 fatal `duplicate prefix route "/context-domains/api"`（开发 BLOCKED 已记，基线也存在）。主会话已把 K13 装配改为不再装旧包；但用户 profile 若两套同装仍会遇到这个现象。 | `run-check` §10；`last-run.txt`；开发 `BLOCKED.md` |
| L4 | **报告数字偏差（不影响功能）**：`RESULT.md` 写「22 个文件，2714 行」，实际 `src/client/**` 是 **19 个文件、2714 行**（行数对，文件数多 3）；表格写 `client.test` **14** 条，实际 **15** 条（总 +40 仍对：15+18+7）。 | `run-check` §3 `last-run.txt` |

---

## 二、页面搬得对不对（1839 行 `client.js` ↔ 19 个新文件）

源码逐段对照（`compare-pages.py`，只读）：
- 旧包 `className: '…'` 的 **101** 个类名全部出现在新客户端源码（`missing=0`）；
- 旧包中文文案：**137** 个连续 CJK 片段、**74** 个无占位符的完整中文句全部还在（`missing=0`）；
- `role` 集合 8 个完全一致；`aria-label` / `aria-modal` / `aria-hidden` / `data-on` / `data-off` 静态值全部还在；
- 旧 CSS 与 `styles.ts` 的 `CONTEXT_DOMAINS_CSS` 逐行 diff：只有两处**有意等价改动**（删掉无人使用的 `.cdx-page{container-type:inline-size}`；旧包行内 `style={{marginLeft:'8px'}}` 改成 `.cdx-note[role="status"] .ds-btn{margin-left:var(--sp-2,8px)}`），其余 `unexpected=0`。

功能对照：阈值 `−`/`+`（`POST /compaction {tokens}`、`×10万`、min/max 边界禁用）、用户级目录开关（`/skills/toggle`，关=搬进 `disabled/`，开=搬回；状态 `disabledSkills`）、插件启停（`/plugins/toggle` 带 provider/entryId/moduleName、未匹配走 `/plugins/link` 下拉）、预设级软隐藏（`/preset-skills/toggle` 与提示）、预设页新建/编辑/删除（confirm、空名校验、保留/标准可见徽标、老 `hidden` 兼容）、hero 下拉（`/presets?sessionId=`、`POST /session-preset`、`不限制`、保留数文案）、会话头技能弹窗（`/catalog`、项目 skill / token、`/skill/read` 阅读弹层）、四段列表与筛选、降级与错误重试、focus 重拉——逐项在源码和测试/真 DSH 里对上。

有意的等价/改进行为（不是丢功能）：
1. 阅读弹层不再 `ReactDOM.createPortal`（入口不许取 `react-dom`），改普通节点；配合删 `.cdx-page` 的 `container-type`。真 DSH 实测遮罩铺满 1440×960、内容与关闭正常。
2. 套件改为入口发布到 `globalThis.__dshContextDomainsKit`（见下节）；页面块从它取，行为不变。
3. 样式标签改用 `setAttribute`（冻结的最小 `<style>` 桩没有 `dataset`），DOM 属性等价。
4. hero 下拉的保留数改用 `keepOf(preset)`（兼容老 `hidden`）；真 DSH 老预设显示「老预设（保留 1）」。页面旧代码版本也能读到 host 归一后的 `keep`，所以这是兼容性增强，不是回归。

**结论：没有发现悄悄丢掉的按钮/提示/降级态；类名、文案、属性与 CSS 都对得上。**

## 三、套件全局键 `__dshContextDomainsKit`（取舍核实）

- 真实 DSH（只装 harness）里 `typeof window.__dshContextDomainsKit === 'object'`、11 个键（`call` / `describeCause` / `tokensOf` / `levelLabel` / `levelCount` / `isStandardVisible` / `keepOf` / `LEVEL_LABELS` / `LEVEL_FILTERS` / `EMPTY_CATALOG` / `SkillReaderModal`）；同一窗口 `typeof __dshArchifyTranslate === 'function'`，两键不同名，无冲突。两页块和阅读弹层都能取到套件并正常工作。
- 卸载清理：`kit-reentry.mjs`（node:vm 真实产物）`apply #1` → `after dispose`：`kit` 从 `object` → `undefined`，style / hero / dock / pages 全清；`apply #2`：每样各 1 份、两页各 1 条，套件重新发布。
- 真实 DSH 根行开关（插件页 `启用 dsh-harness`）：关 → `kit=undefined, style=0`，开 → `kit=object, style=1`（热卸载/重建）；重载后 `kit=object, style=1, hero=0, dock=1`，无重复注入。
- **风险**：`publishKit(null)` 这个清理点没有测试钉住（见 L2）；建议在 `context-domains.entry.test.mjs` 的卸载清理用例里加 `globalThis.__dshContextDomainsKit === undefined`（重挂后再为对象）。这套 `globalThis` 键是冻结测试（入口只许 `require react`、每块必须取 React）逼出来的权宜机制，`modules/archify` 的 `__dshArchifyTranslate` 是同类先例——**属于 M3/R1 该收口的统一机制**（见建议）。

## 四、两个插槽（真 DSH）

- `conversation.hero.options`（id `context-domains.skill-preset`、order 20）：空白会话出现 `.cdx-hero-preset`，选项 `不限制` / `老预设（保留 1）`；选择 `p-old` 后 `state.sessionPresets[sessionId]='p-old'`（`POST /session-preset`），选回 `不限制` 后键被清掉。
- `conversation.session.header.utilities`（id `context-domains.skill-dock`、order -20）：发一条消息让会话非 blank 后，会话头出现「项目技能」按钮；打开弹窗显示 `项目技能 1 条 · 约 4 tok`、`项目 · default-workspace`、`check-proj 项目级 ≈4 tok 阅读`；点「阅读」弹层渲染项目 SKILL.md 正文。无 `sessionId` 时不渲染/不请求、读取失败显示「读取失败：…」由 entry 测试覆盖。
- 可重入：真实 DSH 根行关→开热卸载/重建通过（样式仍 1 份、hero/dock ≤1）；vm 探针 dispose→apply 通过；重载后不重复。**没有残留重复注入。**

## 五、测试真假与反向验证

- 134/0/0；`skipped 0 / todo 0`；源码无 `.skip/.todo/.only`；无 `assert.ok(true)` 类恒真断言、无 `|| true` 吞失败；测试读的是真实构建产物（node:vm），断言请求体、state 落盘、DOM 类名/文案/计数，不是只 grep 文本或退出码。旧包测试 83/0/0。
- 新增测试实际条数：client **15**、pages **18**、entry **7**、module 4（原有）；共 +40 对。
- 我自己的反向验证（不复用开发三段；副本上做）：
  - R1 `module.json` 页 order 35→34（不重生成）→ `module.test` 红（`页面 key / 标签 / order 必须与旧包一致`）、`manifest:check` 红；还原全绿。
  - R2 `skills-controls.tsx` 阈值单位 `×10万`→`×1万`（重建）→ `pages.test` 红（`计数器跟上新阈值`）；还原重建全绿。
  - R3 `install.ts` 把 `return () => publishKit(null)` 改成 no-op（重建）→ **134/134 仍绿**（FINDING L2）；还原全绿。
- 覆盖缺口（非失败）：预设级 orphan / `待重启` / 插件只读原因 / `目录里遗留` / `window.confirm` 不存在 / focus 监听等 DOM 分支没有逐条页面测试；客户端纯逻辑与主线交互有覆盖。

## 六、隔离 DSH 实测（端口 13216，隔离 home `chk-ct2/iso/home`，只装 `dsh-harness`）

- 启动与 registry：`context-domains` 在 `activeModules`；两页 `key/label/order` = `context-domains/技能/35`、`context-domains-presets/技能预设/36`。
- 第一轮 **29 PASS / 0 FAIL**（节选）：驾驶舱标签 `["设计系统","架构建模","技能","技能预设","插件更新","Memory"]`；技能页宿主 `data-plugin=dsh-harness`、页面标记 `context-domains:context-domains`；阈值 +→`500000` 页面 `5×10万`，−→`400000`；用户级开关关→state `disabledSkills` + 目录搬进 `disabled/agents/demo-skill`，开→搬回；技能页阅读；预设页 old 预设、新建（`已选 1 条`、state 写入）、编辑预填、删除（confirm、老预设保留）；hero 插槽/下拉写 session；会话头 dock 读项目 skill；阅读遮罩 1440×960；**pageErrors 0 / console error 0 / ≥400 响应 0 / requestfailed 0**；根行开关热卸载/重建与重载后不重复。
- 第二轮（`dsh-harness` + 旧包 `dsh-context-domains`）：不关 `harness-context` → 启动期 `fatal load failure: Error: webserver: duplicate prefix route "/context-domains/api"`；在用户层关掉 `harness-context` 后可启动；驾驶舱只有一份「技能」「技能预设」；两页 `data-plugin=dsh-context-domains`（旧包页面仍正常、老预设仍认出）；`pageErrors` 恰好两条槽 id 撞车、无其它未捕获异常；console error / ≥400 / requestfailed 0；dock 实测是旧包（portal 到 body）。**结论：同装时旧包赢页面与槽，模块侧两条槽登记抛错。**

## 七、设计门禁

从 `modules/context-domains` 按 target 精确命令 `node ../../tools/design/cli.mjs lint --project . --fail --json`：exit 0，**files=19、total=0**（19 个文件全部是 `src/client/**`；含 `kit/` 6 个文件；`styles.ts` 也在内）。设计基线与总门禁未被本包破坏。

## 八、地界与残留

- `git diff ea01921...HEAD -- packages/dsh-context-domains` = **0 行**；旧包 `node --test packages/dsh-context-domains/test` = 83/0/0。
- CT2 改动路径全部在任务书允许范围（`modules/context-domains/**`、`packages/dsh-harness/src/generated/modules.ts`、`libs/dsh-api/{api-inventory.json,dsh-api.md}`、`docs/plan/worklog/ct2/**`）；工作树干净（除我的 `docs/plan/checks/ct2/`）。
- 结束时端口 13216 无监听；无 `dsh/lib/bin.js web --port 13216` 残留进程；`chk-ct2` 临时目录已删除。

---

## 给主会话的建议（必须遵守的规矩，每条一句）

1. **把 F1 修在 `modules/context-domains/project.json`**：`test` target 加 `dependsOn: ["dsh-harness:build"]`，`inputs` 补 `{workspaceRoot}/packages/dsh-harness/dist/**`（至少 `client.js` 与两个页面块），与 `mod-shell`/`mod-distribution` 对齐；否则任何无 `dist` 的新工作树/CI 直接跑本包 verify 都会 27 条失败，且 Nx 缓存键不含 dist 时会拿旧块假装通过。
2. **给套件卸载清理加断言**：在 `context-domains.entry.test.mjs` 的 dispose→apply 用例里断言 `globalThis.__dshContextDomainsKit` 卸载后为 `undefined`、重挂后为对象；这样 `publishKit(null)` 被改坏才会红。
3. **M3/R1 收口跨块共享机制**：不要让每个模块各自用 `globalThis.__dsh*` 传值；由 dsh-harness 在 `PageHost` 给页面块传一个受控上下文（props / React context）或提供单一共享注册表，并把 archify 的 `__dshArchifyTranslate` 与 context-domains 的套件一起迁入，统一生命周期与类型。
4. **旧包与新合包别同时装**：CT3 删旧包前，用户 profile 里两套同装会让 DSH 启动 fatal（`harness-context` 开时）或旧包页面/dock 胜出 + 模块两条槽登记抛未捕获异常（关掉后）；迁移说明里写清「先停用/移除旧包再装 harness」，K13 等测试装配不要同时装旧包。
5. **K13 用主会话改后的装配**：`ct2` 分支上的 K13 旧装配因 `duplicate prefix route` 本来就红（开发 `BLOCKED.md` 已记）；合入后按 `refactor/harness` 的「只装 harness + horon + credentials」装配跑 13 passed，不要回到同时装旧包。
6. **顺手修 `RESULT.md` 的数字**：`src/client` 是 19 个文件（不是 22），`client.test` 是 15 条（不是 14），总 +40 仍对；避免下一个人按错误数字对账。
