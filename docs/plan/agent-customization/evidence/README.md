# P0 实测与复跑

> 历史资料：涉及草稿、启用、归档和回档的方案及旧接口脚本仅对应当时的实现。当前接口见[模块说明](../../../../modules/context-domains/README.md#自定义-preset)，即时编辑验收使用 `inplace-update.mjs`。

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

## MCP 工具与独立技能

使用 DSH 0.3.0-rc.4 的独立安装目录，复跑 [mcp-preset.mjs](mcp-preset.mjs)。脚本自建空 HOME、DSH_HOME、工作目录与两个本地技能，并用 [MCP 夹具](mcp-preset-fixture.cjs) 注册两个无副作用的工具。

```bash
set -o pipefail
node docs/plan/agent-customization/evidence/mcp-preset.mjs /path/to/dsh/node_modules/@deepseek-ai | sed -n '/^LAB/p'
```

通过时输出 `LAB PASS true`。目录列出两个 MCP 工具及两个技能。所启用的主 Preset 只放行选中的 MCP 工具及派生的 `skill` 和 `preset_subagent`，模型只可发现选中的技能。真实请求在宿主的发送事件中被探针阻截。

## 会话基础项

核对 npm 发行的 DSH 0.3.0-rc.1 与 rc.4 中 `@deepseek-ai/dsh-sdk-preset/presets/*.patch.yml`、`@deepseek-ai/dsh-sdk-preset/cordis.patch.yml` 和 `@deepseek-ai/dsh-base/cordis.patch.yml`。

| 系统 Preset | 两版的会话插件差异 |
| --- | --- |
| `standard` | 挂 persona、目录指令、时间、文件与搜索、技能、带结果裁剪的压缩组、委派及其他工具。原生注册表来自 Profile。 |
| `minimal` | 挂完整 persona、文件工具、基本压缩与平台对应的持久终端。原生注册表来自 Profile。 |
| `chat` | 挂完整 persona、网页工具和基本压缩。rc.4 增加可选工作目录上下文和限定 `web_search`、`web_fetch` 的会话原生注册表。 |
| `ptc` | 挂 persona、目录指令、时间、文件与搜索、技能及带裁剪的压缩组。会话使用 PTC 注册表。 |
| `cordis` | 挂 persona、目录指令、时间、文件与搜索、技能、带结果裁剪的压缩组、委派和 `tool-cordis`，也装配插件管理与市场工具。原生注册表来自 Profile。 |

五套共同装配 persona、基本压缩和 `/compact`，具体的工具集合随 Preset 变化。Harness 主、子和兼用配置固定装配 persona 和本会话的原生工具注册表。rc.1 还使用宿主作用域限制执行，rc.4 由注册表执行允许名单。平台相关终端、写入、网页、技能来源和 Profile 工具由各自分组配置。新草稿推荐可用的 `read`、`glob`、`grep`。目录指令、时间、可选运行时上下文、隔离压缩组分别由草稿字段设置。

在两版隔离宿主中，[session-defaults.mjs](session-defaults.mjs) 启用一个关闭压缩的子用途 Preset 和一个保留压缩的主用途 Preset，再退出进程并冷恢复。子用途取消 `grep`，仍可解析 `glob` 和 `read`，且没有 `/compact`。主用途取消 `glob`，仍可解析 `grep` 和 `read`，且保有 `/compact`。两次启动中，两版 DSH 的执行入口均对已取消项返回 `UNKNOWN_TOOL`。探针直接创建两种用途的会话，检查注册表、分发和命令存在性，未发起模型请求或执行压缩。

```bash
set -o pipefail
scratch=$(mktemp -d)
base=/path/to/dsh/node_modules/@deepseek-ai
script=docs/plan/agent-customization/evidence/session-defaults.mjs
node "$script" "$base" "$scratch" activate | sed -n '/^LAB/p'
node "$script" "$base" "$scratch" cold | sed -n '/^LAB/p'
```

## 动态子 Preset 与原生 spawn

[child-preset-spawn.mjs](child-preset-spawn.mjs) 已在 npm 发布的 DSH 0.3.0-rc.1 和 rc.4 上通过。使用对应版本独立安装目录，从仓库根执行。

```bash
set -o pipefail
env -i PATH="$PATH" CI=1 node docs/plan/agent-customization/evidence/child-preset-spawn.mjs \
  /path/to/dsh/node_modules/@deepseek-ai | grep '^Verified '
```

脚本直接装配本仓 Context Domains 服务，在临时 HOME、DSH_HOME 和目录内启动随机回环端口。它核对 standard 与自定义主会话实际工具表同时包含默认 `subagent` 和 `preset_subagent`。探针使用真实原生 spawn 得到活动与真实子会话 ID，验证独立历史、父 ID、cwd、深度和子工具表，并验证局部绑定、越权拒绝、归档与重新启用、旧显式版本拒绝，以及 `agent_config` 的模型侧范围。已打开的父会话可看到发布变化。两版的 standard、minimal 都在原生工具表提供动态入口。PTC 根只列 `run_code`，受控入口在 PTC 内层注册。rc.1 的 chat 能看到动态入口，rc.4 的默认 chat 根只开放网页工具，目录据此标为不可用。探针同时注册了同名 Profile 工具，自定义主会话仍使用自己的定义，原生默认 spawn 创建的子实例看不到同名 Profile 工具。通过隔离宿主插件管理器卸载 spawn 提供者后，正在运行的自定义主组合仍排除同名 Profile 工具，而其他主组合作用域的 Profile 工具照常保留。

探针直接调用已登记的工具定义，并在宿主步骤前拦截模型执行，请求计数为零。它覆盖工具表、作用域校验和成功创建，尚未覆盖模型如何选工具、完整执行管道、实际审批裁决、结果送达或子会话冷恢复。

## 整包回环验收

[installed.mjs](installed.mjs) 使用本地 `dsh-harness.tgz`，通过 DSH CLI 安装到临时 Web Profile。验收在 npm 发布的 DSH 0.3.0-rc.1 和 rc.4 上分别通过了 fresh 与 cold。以下 Bash 命令只启用隔离网络命名空间的回环接口。每个宿主版本用独立目录。原始日志可能含宿主登录链接，请保留在权限受限的临时目录。

```bash
set -euo pipefail
umask 077
base=/absolute/path/to/dsh/node_modules/@deepseek-ai
tarball=/absolute/path/to/dsh-harness.tgz
lab=$(mktemp -d)
node_bin=$(node -p process.execPath)
script="$PWD/docs/plan/agent-customization/evidence/installed.mjs"
unshare -Urn sh -eu -c '
  ip link set lo up
  for mode in fresh cold; do
    env -i PATH="$PATH" CI=1 "$1" "$2" "$3" "$4/state" "$5" "$mode" >"$4/$mode.log" 2>&1
    grep "^installed Agent probe PASS " "$4/$mode.log"
  done
' sh "$node_bin" "$script" "$base" "$lab" "$tarball"
```

fresh 保留旧版固定名单的原生 `subagent` 验收。动态用例由回环 HTTP 模型先发 `preset_subagent` 的 list，再使用返回的局部子 Preset ID 发 spawn。测试核对名单不含绑定到其他主 Preset 的条目、父子工具表、子会话目录与独立对话，以及子模型回答实际出现在父模型的后续请求中。cold 以新宿主进程打开同一批数据，检查两组父子会话的 Preset 与父子关系，并确认动态父会话仍能读到此前的子代理结果。临时数据目录中的 `result.json` 和 `cold.json` 记录相关会话和请求断言。

## 独立 Web Profile

使用 DSH 发布包中 `node_modules/@deepseek-ai` 的实际目录和本地构建的 Harness 压缩包。
在 Linux 下用只启用回环接口的网络命名空间运行：

```bash
unshare -Urn sh -ec '
  ip link set lo up
  exec node docs/plan/agent-customization/evidence/independent-profile.mjs "$1" "$2"
' sh \
  /absolute/path/to/dsh/node_modules/@deepseek-ai \
  /absolute/path/to/dsh-harness.tgz
```

省略压缩包时在真实 DSH 宿主中挂载工作区源代码。传入压缩包时，两边均由对应版本的 DSH CLI 安装压缩包。
脚本创建临时 `HOME` 和 `DSH_HOME`，以普通 Web 登录凭证完成各自的 owner 请求，在两个回环子进程分别运行源
与目标。探针检查未认证、跨源和非法输入的拒绝、新目标的创建和重名拒绝，确认目标的预览、启用和空会话启动在
目标宿主执行。目标原生会话列表和检查路由可读取该会话，源宿主的原生列表无此会话。两端使用独立会话根目录。
源启用主 Preset 后修改草稿，再指定复制已启用版本。目标草稿保留已启用版本的名称和工具。
子 Preset 副本以空的局部父名单写入，预览指出缺失绑定，启用请求返回 422。给副本绑定目标主 Preset 后可启用，
目标能力目录只在该主 Preset 下列出副本，源目录和目标的其他主 Preset 不可见。
脚本阻止模型步骤，退出时关闭子进程并清理临时目录。登录凭证只留在各自子进程内存中。

## 原地反复编辑（2026-12-29）

[inplace-update.mjs](inplace-update.mjs) 在装了本仓 `dsh-harness` 的实例上跑「同一个自定义 Preset 反复编辑」的实机验收。
先取登录 cookie（`curl -c jar -L "<web 登录链接>"`），再运行 `node inplace-update.mjs <baseUrl> <cookie 文件>`。
仅在隔离实例上运行：脚本会创建 `inplace-check`、启动会话并发送一条消息，最后删除测试 Preset。检查：

- 连续三次保存都使用 `hc-inplace-check`，详情只含当前配置；
- `save` 返回的 `rebound` 记录切换的空白会话数，空白会话工具集随修改变化；
- 已发首轮的会话保留原工具集；
- 删除前可在工作区默认列表中选择，删除后从管理列表和宿主注册表消失。
