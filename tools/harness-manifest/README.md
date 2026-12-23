# tools/harness-manifest —— 模块清单生成器与装配构建

`dsh-harness` 的补丁行、`exports`/`files` 与运行时模块元数据只有一个真源：
`modules/<id>/module.json`。这个目录负责读取、校验、生成，以及构建与隔离 DSH 验证。

| 文件 | 作用 |
| --- | --- |
| `module.schema.json` | 模块清单的 JSON Schema（字段、约束、语义） |
| `lib.mjs` | 读取 / 校验 / 计算三份生成物（`cordis.patch.yml`、`package.json` 的 `exports`+`files`、`src/generated/modules.ts`） |
| `generate.mjs` | CLI：默认重写生成物；`--check` 只比对，不一致退出 1 并逐条指出文件；`--root <dir>` 供测试 |
| `build.mjs` | 清单 check → 清 `lib`/`dist` → tsdown 宿主构建 → tsdown 浏览器构建 → 产物检查 |
| `typecheck.mjs` | `tsc -p` 跑 harness 与所有模块的 `tsconfig.json` |
| `check-isolated.mjs` | 隔离 DSH 装配验证（默认 13189）：只装 `dsh-harness`（旧插件包全部已删：CR2 删 `dsh-credentials-vaultwarden`，ME4 删最后一个 `dsh-horon`）；期望的行 / 页面 / 标签 / 块名从 `modules/*/module.json`（`loadManifestsStrict`）与 K13 页面目录（`page-catalog.mjs`）推导 —— 当前 8 行、12 页（设计系统、架构建模、六页 Horon、凭证库、技能/技能预设、插件更新）；核对 `--dump-config` 行名与「内置 `credentials` 行 `disabled: true`」、启动日志（无 `did not activate` / `has been registered`）、行状态 ACTIVE、shell 匿名信息路由与 memory 鉴权状态路由（匿名 401 / cookie 200）、驾驶舱 12 页与六页 Horon 的渲染和按需块（`client.ConsolePage.js` 等）、配置页「还原」交互；**默认装配（无用户层补丁）下点开「凭证库」页**——显示「Vaultwarden 后端未启用」（`backendOffTitle`/`backendOffHint`，且没有旧的 `unconfiguredHint`）、带 cookie 的 `/api/credentials-vaultwarden/state` 是 `{backend:'local',state:'unconfigured',writable:false}`、匿名 401（带 vaultwarden 补丁的凭证库页由 K13 覆盖）；关 `harness-shell` 行反向验证（设计系统页消失、六页 Horon 与其它页照常）；K13 允许失败（graph / reviews / sessions 503、maintenance manual 404）放行；清理 |
| `test/` | 生成器校验 / `--check` 红绿 / 浏览器产物检查（`node --test`） |

```bash
node tools/harness-manifest/generate.mjs [--check]
node tools/harness-manifest/build.mjs
node tools/harness-manifest/check-isolated.mjs
node --test tools/harness-manifest/test
```

## 模块清单可选的 `disableRows`（停用内置/其它行）

`module.json` 可以声明 `disableRows: [{ id, name? }]`（见 `module.schema.json`）：生成器把每一项写进
`packages/dsh-harness/cordis.patch.yml` 的**顶层**（在 `- insert:` 之前）：

```yaml
- id: credentials
  name: '@deepseek-ai/dsh-credentials-local'
  disabled: true
```

- 用途：模块行和 DSH 内置行抢同一个服务名时（凭证门面 `harness-credentials` vs 内置 `credentials`），
  在 bundle 层把内置行停掉。DSH 的 patch 按 `id` 覆盖整行，`disabled: true` 生效；`name` 写不写都行，
  写了就和旧 bundle 补丁长得一样（`@` 开头的包名会自动加单引号，见 `yamlScalar`）。
- 约束：`id` 不能是根行 `dsh-harness`，也不能是任何模块清单里声明的宿主行（停用自己/别的模块行是配置错误，
  校验会报错）；同一行不能被两个模块重复停用。
- 不只是 `modules/credentials`：任何模块都能用；期望的行/页面推导不受影响（停用行不进 `HOST_ROWS`）。
- **快门禁（CR2 L4）**：`lib.mjs` 的 `missingDisableRows(content, modules)` 检查「清单声明了 `disableRows` → patch 里
  在 `- insert:` 之前有 `- id: <row>` 且紧跟 `disabled: true`」；三处用上它：
  1. `buildOutputs` 渲染 patch 后自检（生成器掉了这段就直接 `ManifestError`，不会写出坏 patch）；
  2. `generate --check` 比对存量 `cordis.patch.yml` 时，缺停用行给的 reason 会点名 `disableRows` / 停用行（不是
     含糊的「内容不一致」）；
  3. 回归测试：`tools/harness-manifest/test/manifest.test.mjs` 的「disableRows」与「disableRows 快门禁」两条用例
     （正：合成模块声明后 patch 有块、`--check` 绿；反：手工删块 → `--check` 红、`missingDisableRows` 认出三种坏形状）。
  还有模块自己的断言：`modules/credentials/test/credentials.module.test.mjs` 钉住「清单声明的 `disableRows` 恰为停用
  内置 `credentials` 行」+「bundle 补丁的顶层块在」——**删掉声明或删掉生成条目都会让单测红**（`--check` 本身在
  「清单与补丁一起删」时看不出来，所以这条必须由模块测试守）。
- 真实隔离 DSH 里的回归：`check-isolated.mjs` 断言 `--dump-config` 里内置 `credentials` 行 `disabled: true`、
  启动日志无 `did not activate` / `has been registered`、8 行全 ACTIVE（含 `harness-credentials`）。

## 隔离规矩（`check-isolated.mjs`）

脚本开头无条件把 `DSH_HOME` 钉到隔离目录，并让一个子进程回报它实际拿到的值；每次起 DSH 前再复核一次。
默认坐标 `/home/xirizhi/work/tmp/2026-12-23/iso-k6/home` 与端口 `13189`，可用环境变量覆盖
（`HARNESS_CHECK_ISO_ROOT` / `HARNESS_CHECK_PORT`）；隔离根必须在 `/home/xirizhi/work/tmp/` 下
（拒绝落到 `~/.dsh` 或别处）。不读写 `~/.dsh`；结束前杀掉自己起的 DSH（进程组）与浏览器并确认端口已释放。

SH5 起只装 `packages/dsh-harness` 一个包（旧 `dsh-cockpit` / `dsh-leftpanel` / `dsh-design-system`
已删除，驾驶舱 / 左侧面板 / 设计系统页在 `modules/shell` + `libs/ui`）。脚本预检会先跑
`node tools/harness-manifest/build.mjs` 现构建 `lib/` 与 `dist/`（`.gitignore` 产物，不动已跟踪文件），
因为 checkout 里没有这两份构建物。驾驶舱用现役选择器（左侧面板「集合」行 `.lp-fly-item[data-id="cockpit"]`，
打不开时退回 `[data-plugin="dsh-harness"][data-slot-item]`）。

期望值不写死：行名来自 `module.json` 的 `hostRows`（当前根行 + archify/context/credentials/distribution/memory/shell/leftpanel
共 8 行），页面顺序/标签/块名来自 `pages`（当前 12 页，含凭证模块的 `credentials-vaultwarden`；memory 六页 `dsh-horon` / `horon-graph` /
`horon-settings` / `horon-maintenance` / `horon-review` / `horon-dissection` 各占一个按需块），根选择器来自 K13 `page-catalog.mjs`。

**「同服务名别打架」的断言（CR2）**：门面行 `harness-credentials` 自己 provide `credentials`，DSH 内置的
`@deepseek-ai/dsh-credentials-local` 行必须在 bundle 补丁里停掉（见下面 `disableRows`）——否则启动日志会出现
`service "credentials" has been registered at ...` 和 `dsh: warning: 1 entry did not activate`。
所以脚本另外断言：启动日志里**没有** `did not activate`、**没有** `has been registered`；`--dump-config` 里
`- id: credentials` 那块是 `name: '@deepseek-ai/dsh-credentials-local'` + `disabled: true`；注册表里
`harness-credentials` 行的 `fiberState === 'ACTIVE'`。
`harness-memory` 行在真实 cordis ctx 里走 `/dsh-horon/_dsh/*` 鉴权路由（`/api/harness/memory/info`
匿名信息路由只留给 K6 的最小夹具），所以脚本核对 `/dsh-horon/_dsh/status` 的匿名 401 与带令牌 cookie 的 200。
工作树没有 `horon-src`（发布生成物）：图谱 / 审核 / 解剖页的 503 与维护页的 404（四条，
`GET /dsh-horon/_dsh/graph`、`GET /dsh-horon/_dsh/maintenance/manual`、`GET /dsh-horon/api/reviews`、
`GET /dsh-horon/api/sessions`）是 K13 `baseline.json` 的 allowedFailures，脚本只放行这四条资源加载
console error 与这四条 ≥400 响应，其余 ≥400 / 未捕获异常仍算失败。

```bash
# 默认坐标（13189 + iso-k6）
node tools/harness-manifest/check-isolated.mjs
# SH5 的隔离坐标（13201 + iso-sh5）
HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-sh5 HARNESS_CHECK_PORT=13201 \
  node tools/harness-manifest/check-isolated.mjs
# ME2 验收的隔离坐标（13219 + iso-me2-chk）
HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-me2-chk HARNESS_CHECK_PORT=13219 \
  node tools/harness-manifest/check-isolated.mjs
```
