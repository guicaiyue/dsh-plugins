# T1 · PROGRESS

分支 `wp/t1`，工作树 `/home/xirizhi/work/worktrees/dsh-plugins/t1`，基于 `refactor/harness` 的 `efbfd7e`。
只改文档：`docs/horon/**`、`modules/memory/horon-project/SKILL.md`、`modules/memory/README.md`、
`docs/plan/worklog/t1/**`。未起 DSH、未 push、未打标签、未写主工作区。

## 步骤

1. 读 `M2-RULES.md` / `T1.md`；`pnpm install --frozen-lockfile --offline`（1.5s，exit 0）。
2. 比对主工作区（未提交版）与分支版 `horon-project/SKILL.md`：主工作区版新增「归属判定 / 证据要求 /
   边界」三类规则（+26 行），分支版是重写前版本。按 T1 合并进模块版，保留 `{{HORON_INDEX}}` /
   `{{HORON_PROJECT_DIR}}` 占位与现有结构。
3. **冲突（已报 lead 裁决，选 A）**：主工作区新 SKILL 写「不设 `upstream` 领域、外部内容只进 Horon 记忆、
   叶子 `paths: []` 不允许」，但同一批未提交改动里的新树 `docs/horon/upstream/`（6 叶，3 个 `paths: []`）
   正好违反这条。→ 不建 `upstream/` 领域；只把本仓库代码里能核实的技能机制并进
   `plugins/context-domains.md`（每条带 `file:line`）。
4. 逐条核实主工作区新树的事实（模块清单、12 页与 order、路由、数据目录、storage 键、skill/工具名、
   preset、发版流水线、设计系统、移动端）→ 按现状重写成分支知识库（16 个文件，4 个领域）。
5. 用模块自带的 `runProject` 验证知识库可用：`root` / `open` / `read` / `read --path` / `check` 全 exit 0；
   字数全部在限内。
6. `mod-memory:verify` 393 pass / 0 fail；`contract-guard:verify` exit 0。

## 关键判断

- 旧树 4 个文件（`README.md`、`dsh-agent-runtime.md`、`dsh-skill-loading.md`、`cosyee-control-notes.md`）
  是「合包前的上游笔记」，按 T1 删除；其中能在本仓库代码里核实的那部分（skill 级别来源、软隐藏 stub、
  用户级搬目录、压缩阈值步进）改写进 `plugins/context-domains.md`。
- 主工作区新树里指向旧包的 `paths:`（`packages/dsh-design-system`、`packages/dsh-cockpit`、
  `packages/dsh-horon` 等）全部换成现状路径（`libs/ui`、`modules/*`、`tools/design`），并逐条确认存在。
- `release` 域按现状重写：只发 `dsh-harness`（标签 `dsh-harness-v*`）、不发 npm、不做市场条目；
  旧树里的 `<包目录>-v<version>` / `-latest` 别名 Release / 市场条目说法全部作废。
- 六页 → 12 页（`packages/dsh-harness/tests/pages/baseline.json`），order 5/16/20/22/25/30/30/31/32/35/36/40。
- `mobile/` 两个叶子按 T1 标注「M4 搬回后随移动端仓库走」。
