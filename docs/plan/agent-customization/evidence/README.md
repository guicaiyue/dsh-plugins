# P0 实测与复跑

2026-12-26，Linux、Node 26.15.1。分别在仓库外的空目录安装 npm 发布的 `@deepseek-ai/dsh@0.3.0-rc.1` 和 `0.3.0-rc.4`。两个版本都通过 [probe.mjs](probe.mjs) 和 [cold.mjs](cold.mjs)。前者导入本仓的 `createPresetMasker`，其余业务模块未加载。后者用新进程打开同一批测试数据。测试使用 DSH 内部启动 API，升级版本时先检查导出路径。

## 在仓库根运行

用 Bash 执行。依赖装在临时目录，不改工作区锁文件。启动两次仅监听回环随机端口的 Web。保留临时目录便于查证。不要公开原始 Web 日志，其中有登录链接。

```bash
set -euo pipefail
root="$PWD"
scripts="$root/docs/plan/agent-customization/evidence"
for version in 0.3.0-rc.1 0.3.0-rc.4; do
  lab=$(mktemp -d)
  npm install --prefix "$lab" --no-fund --no-audit --ignore-scripts "@deepseek-ai/dsh@$version"
  base="$lab/node_modules/@deepseek-ai"
  env -i PATH="$PATH" CI=1 node "$scripts/probe.mjs" "$base" "$root" | grep '^LAB ' | tee "$lab/result"
  grep -q '^LAB PASS true' "$lab/result"
  data=$(awk -F'"' '/^LAB root /{print $2}' "$lab/result")
  env -i PATH="$PATH" CI=1 node "$scripts/cold.mjs" "$base" "$data" | grep '^LAB cold PASS'
done
```

每次 probe 自建空 HOME、DSH_HOME 和工作目录。cold 只接收同次 probe 打印的临时目录，rename 会写测试会话。子代理到 agent/created 即停止，另有 pre-step 阻断。仅在隔离进程运行这些监听器。脚本没有发模型请求，没有导入真实项目指令、凭证或用户技能。

## 两次运行的共同观测

| 输入 | 观察 |
| --- | --- |
| 注册缺少插件名的定义 | 返回释放句柄，resolve 带 broken |
| 注册两个 preset，再用 controller 分别直接建主会话 | 主组合只见 subagent，子组合也能直接创建，见 read、skill |
| 同一子组合建 A、B，只给 A 应用本仓技能预设 | hide-me 的模型可见性依次为 false、true，用户可见性均 true。释放后 A 恢复 true |
| 对主会话手动 assemble | 有 persona、委派指引和子 preset 枚举。工具一项，另有目录、审批、沙箱等上下文来源。未提交 systemUpdates |
| 直接执行委派工具定义，省略选择或选 standard | 仅有名单时沿用 probe-inherit，另配默认值后指向 probe-child。名单外的 standard 在参数校验时报 INVALID_ARGS |
| 直接调 startActivation | spawn 显式选子组合见 read、skill。省略时和空历史 fork 都见父组合 subagent。fork 指定独立 preset 报 UNSUPPORTED_CAPABILITY |
| 将 A 切到 chat | header 是 probe-child，日志选择和在线组合都是 chat |
| 注销后同 ID 注册空名单 | 在线 B 仍见 read、skill，新会话工具数 0 |
| 冷启动，调用 rename 触发恢复 | A 恢复为 chat。B 在定义缺失时失败，补注册同 ID 空名单后恢复成空工具表 |

另用本机 rc.1 隔离 CLI 验证过两项。第一，profile 的 system-prompt 同时设 prefix 和 suffix，home 只写 prefix，dump 中原 suffix 消失。再叠两次 --patch，最后一层 prefix 胜出。第二，仅设 allowedAgentPresets、没设 agentPreset 时，工具省略选择沿用父组合。本机有改过的默认深度及提示文案，未将其作为发行版默认值。上述两项可分别核查 [加载顺序](../loading.md) 的 applyPatches 和 SubagentPresetSelection.resolve。

## 未覆盖范围

手调工具定义跳过了完整请求管道。阻断创建不覆盖成功交付、审批、真实模型路由、费用、压缩、历史非空的 fork 或子级冷恢复。本实验不能证明完整产品已经可用。待验收行为见[测试计划](../acceptance.md)。
