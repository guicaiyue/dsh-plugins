---
paths:
  - modules/archify/src/host/presets.ts
  - packages/dsh-harness/cordis.patch.yml
  - docs/plan/agent-customization/evidence/cold.mjs
---

# Harness 如何把配置装进 DSH 会话

## 概要

本仓有两次装配。查不到模块时先查 [bundle 装配](../workspace/assembly.md)，会话能力不符时再查 preset。

1. `modules/*/module.json` 生成 `packages/dsh-harness/cordis.patch.yml`。Profile 叠加 bundle、profile 补丁、home 补丁和启动补丁。同一行的 config 会整体替换。用隔离的 `dsh web --dump-config` 查最终的宿主行，不能据此判断某个 Agent 的可见工具。
2. `modules/archify/src/host/presets.ts` 的 `archifyPresetDefinitions` 和 `registerArchifyPresets` 示范在宿主行内注册独立的 persona、工具和技能来源。宿主行 id、preset id、会话 id 各有用途。关闭宿主同名插件行也可能保留 preset 内的插件。
3. [仓内探针](../../plan/agent-customization/evidence/README.md)以两个干净 DSH Web 版本验证。缺 name 的插件行注册能返回释放函数，但 resolve 结果有 broken。宿主启动完成后再检查激活结果。注册表只保留内存定义。

## 在目标 Profile 注册和启动

在仓库根用 `pnpm -s release:pack` 生成本地包，将与源环境相同代码构建的 tarball 安装到目标 Profile。未发布改动使用本地包。用 `dsh --profile <name> --host 127.0.0.1 --port 0 --no-open` 单独启动，打开终端显示的地址。详细命令见[页面操作](../../plan/agent-customization/ui.md#在另一个-profile-启动会话)。

启动时只恢复当前 Profile 的 Preset 历史版本。跨 Profile 复制产生目标草稿，需在目标核对能力后启用。冷恢复同时依赖目标的会话目录和原 Preset 版本。检查目标最终补丁中的 `session-persistence-jsonl` 根目录，避免多个进程共用同一批会话文件。

## 踩坑

- 初始 header 不跟随空白会话切换。探针把 probe-child 切到 chat，header 仍是 probe-child。查日志选择用 `presetForSession`，查在线装配用 `composedPreset(agent.ctx)` 和 `inspectCompositions(agent.ctx)`。
- 注销后用原 ID 注册空工具表，已在线的另一个会话仍见 read、skill，新建会话没有工具。冷启动执行 `cold.mjs`，切换过的会话恢复到 chat，另一条缺少原 ID 时恢复失败。补注册原 ID 后恢复为新的空工具表。只存 ID 无法保留原来的插件组合。
- 本仓接入边界和源码定位见[加载顺序](../../plan/agent-customization/loading.md)。探针只创建隔离测试会话，不执行模型推理。

## 关键变更

Archify 把受限 preset 放在宿主实现里注册。原因见 `presets.ts:1-18`，模块清单只装配宿主行和页面。
