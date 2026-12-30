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
- `SKILL.md` 规定两项准入：结论属于本仓库且能在仓库内核实；个人偏好、本机、上游与推测归用户图谱；冲突以代码为准。
- `horon` 工具按会话 cwd 定位工作树，直接调用 `runProject`（无 Python）；知识库在 Git 顶层的 `docs/horon/`（`tool.ts:98-119`，`project.ts:72-91`）。
- 读取按叶子 `paths` 附最近五条提交（`project.ts:265-276`）。

## 用户路径与验收
- 入口与前置：`harness-memory` 启用（`skills` 开、`project` 不为 false），cwd 指向仓库且有 `docs/horon/index.md`（缺则提示初始化）。
- skill：`horon-project` 经 provider 渲染（`skills.ts:225-276`），正文应含本仓库一层索引、`docs/horon/` 与「用户路径与验收」，无未替换占位符；缺 cwd 显示「本会话没有工作目录」。
- 工具（`project-run.ts:46-345`）：`project root` 输出一层索引；`open <domain>` 输出 `=== <domain>/index.md ===`；`read <domain/leaf>` 输出叶子并附最近提交；`read --path <file>` 按最长前缀命中；`check` 按 300/1500 字报告超限但返回 0；`miss` 输出「已本地记录未命中」，配置 `projectMissLog` 时追加 JSONL。
- 执行入口：`node --test modules/memory/test/{skills-provider,tool}.test.mjs`；`isolateHome` 隔离 HOME/DSH_HOME，`cleanupTempDirs` 清理临时目录。

## 踩坑
- 工具缺项目命令时查 `project: false` 与非法 `projectDir`（`config.ts:87-100`）；缺 cwd 报错。
- `read --path` 按路径或目录边界匹配，每篇取最长命中，最多三篇；未知返回「未找到与路径…」，绝对路径与 `..` 报非法（`project-run.ts:119-174`）。
- `check` 超限也返回 0（`project-run.ts:309-339`）；`miss` 只尽力追加 `project-miss.jsonl`，写错误被忽略（`project-run.ts:281-307`）。

## 关键变更
`ffa476d` 把归属判定写入项目模板；索引由 `renderProjectSkill` 在读取 skill 时填入。
