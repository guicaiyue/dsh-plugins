---
paths:
  - docs/horon
  - modules/memory/horon-project
  - modules/memory/src/host/project.ts
  - modules/memory/src/host/project-run.ts
  - modules/memory/src/host/skills.ts
  - modules/memory/src/host/tool.ts
  - modules/memory/test/tool-project-config.test.mjs
---

# 项目记忆的归属与路径查询

## 概要
- `modules/memory/horon-project/SKILL.md` 规定两项准入条件。结论属于当前仓库，且有文件、配置或命令输出佐证。个人偏好、本机情况、上游机制和推测归用户图谱。仓库事实冲突时回到当前代码核实。
- `horon` 工具收到 `["project", ...]` 时从 `exec.agent.session.header.cwd` 定位当前工作树，直接调用 `runProject`。知识库默认在 Git 顶层的 `docs/horon/`，非 Git 目录用会话 cwd（`modules/memory/src/host/tool.ts:98-119`，`project.ts:72-91`）。这条路径无需 Python。
- 加知识时同步维护根索引和领域索引。叶子用 `paths` 指向真实仓库相对路径，列概要、踩坑与有证据的设计原因。`project read` 会按路径附最近五条提交，省去手写提交清单（`project.ts:265-276`）。

## 踩坑
- 工具缺项目命令时先查 `project: false` 和非法 `projectDir`（`modules/memory/src/host/config.ts:87-100`）。工具缺 cwd 会报错。skill 渲染用调用方传入的 cwd，缺失时显示提示（`project-run.ts:352-372`）。
- `project read --path <文件>` 按完整路径或目录边界匹配，每篇取最长命中，最多返回三篇。绝对路径与 `..` 被拒绝（`project-run.ts:119-174`）。写完用真实源码路径确认目标叶子排在前面。
- `project check` 按字符数报告索引 300、叶子 1500 的上限。即使超限也返回 0，需读输出并另外检查链接与路径（`project-run.ts:309-339`）。
- `project miss` 只尽力追加本地 `project-miss.jsonl`，不会生成知识文档。写入错误会被忽略（`project-run.ts:281-307`）。

## 关键变更
`ffa476d` 将归属判定写入项目模板。项目索引在读取 skill 时由 `renderProjectSkill` 填入模板。保留 `{{HORON_INDEX}}` 和 `{{HORON_PROJECT_DIR}}` 两个占位符。
