---
paths:
  - modules/archify
---

# 架构建模（模块 `archify`）

## 概要
- `modules/archify`（`mod-archify`，宿主行 `harness-archify`）：代码库项目台账、Git 感知、受限 archify agent 出图；页面 `archify-projects`（「架构建模」，order 16）。
- 路由前缀 `/dsh-archify-projects`（`src/shared/protocol.ts:19`），数据目录 `$DSH_HOME/dsh-archify-projects/`（`src/host/config.ts:64`）。
- 两个 agent preset：`archify-projects`（出图：persona + 只读 fs / fs-search + shell + 只供应 `archify` skill）与 `archify-projects-ask`（只读问答，无 shell、无写工具）（`src/host/presets.ts:5-15,46-48`）；preset id 冻结在契约守卫。
- 隔离写法：`dsh-skill-filesystem` 的 `bundledSkillDir` 指向本模块 `skills/`（里面只有 `archify` 一份），配合 `tool-skill` 后该 preset 只看得到这一个 skill（`src/host/presets.ts:15`）。
- 页面与产物的主题键 `archify-theme` / `archify-motion` / `archify-rail-*` 冻结在契约守卫（`skills/archify/assets/template.html`）。

## 踩坑
- 别把 `archify` skill 复制到别的 skill 根：preset 靠 `bundledSkillDir` 隔离，多一份就破坏了「只看得到这一个」。
- 出图与只读问答是两个 preset，混用会给出写权限或让出图会话缺 shell。

## 关键变更
- 无。
