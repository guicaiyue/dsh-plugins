# tools/harness-manifest —— 模块清单生成器与装配构建

`dsh-harness` 的补丁行、`exports`/`files` 与运行时模块元数据只有一个真源：
`modules/<id>/module.json`。这个目录负责读取、校验、生成，以及构建与隔离 DSH 验证。

| 文件 | 作用 |
| --- | --- |
| `module.schema.json` | 模块清单的 JSON Schema（字段、约束、语义） |
| `lib.mjs` | 读取 / 校验 / 计算三份生成物（`cordis.patch.yml`、`package.json` 的 `exports`+`files`、`src/generated/modules.ts`） |
| `generate.mjs` | CLI：默认重写生成物；`--check` 只比对，不一致退出 1 并逐条指出文件；`--root <dir>` 供测试 |
| `assets.mjs` | 模块资产清单（不进 TS 构建、但要随包走）：memory 仓内 8 项（`console_api.py`/`graph.py`/`dsh_gateway.py`/`horon.lock.json`/`requirements.lock.txt`/`env.example`/`tag_plugins`/`horon-project`，另有发布生成物 `horon-src/` 与 `skills/`）、archify（`skills/archify`）、shell（`skills/dsh-design`）；展开 125 个文件（memory 18 / archify skills 106 / shell 1），目标 `lib/modules/<id>/assets/...`。**不收 `locale/{en,zh}.json`**：安装形态按包 `exports` 读不到（`ERR_PACKAGE_PATH_NOT_EXPORTED`），运行文案在构建内联字典里，是死资产；`validateAssetManifest` / `listAssetFiles` / `copyModuleAssets` / `missingBuiltAssets` |
| `build.mjs` | 清单 check → 清 `lib`/`dist` → tsdown 宿主构建 → tsdown 浏览器构建 → **模块资产拷到 `lib/modules/<id>/assets/`** → 产物检查（入口/块/资产齐全） |
| `typecheck.mjs` | `tsc -p` 跑 harness 与所有模块的 `tsconfig.json` |
| `pages-check.mjs` | **静态页面接线（F3，0.1s、纯 Node、不启动 DSH）**：比对 `modules/*/module.json` 的 pages 与 K13 `page-catalog.mjs` / `baseline.json` 的 key / label / order（**不看 `source` 行号**），逐条点名缺页 / 多页 / 顺序 / 标签 / order，并打印要改的文件 + 命令（含 `assemble-horon` 与 `K13_UPDATE_BASELINE=1` 录基线）；`workspace-tools:pages` 与 `agent:verify` 都跑它。不自动写 `baseline.json` |
| `check-isolated.mjs` | 隔离 DSH 装配验证（默认 13189）：只装 `dsh-harness`（旧插件包全部已删：CR2 删 `dsh-credentials-vaultwarden`，ME4 删最后一个 `dsh-horon`）；期望的行 / 页面 / 标签 / 块名从 `modules/*/module.json`（`loadManifestsStrict`）与 K13 页面目录（`page-catalog.mjs`）推导 —— 当前 8 行、12 页（设计系统、架构建模、六页 Horon、凭证库、技能/技能预设、插件更新）；核对 `--dump-config` 行名与「内置 `credentials` 行 `disabled: true`」、启动日志（无 `did not activate` / `has been registered`）、行状态 ACTIVE、shell 匿名信息路由与 memory 鉴权状态路由（匿名 401 / cookie 200）、**驾驶舱 12 页逐个打开**（每页断言 `data-harness-page` 标记 / K13 目录选择器 / 文本含标签 / 按需块请求到 / 本页 0 未捕获异常）、凭证库页默认 local 口径与 `/state`、配置页「还原」交互；关 `harness-shell` 行反向验证（设计系统页消失、六页 Horon 与其它页照常）；**H1 起运行时真准备好（`allowedFailures` 空），任何 ≥400 / 未捕获异常都算失败**；清理。**`HARNESS_CHECK_TARBALL=<tgz>` 切到发布态**：`plugin add <tarball>` 安装（不现构建），额外核对 profile 依赖指向 tarball、安装后的版本与 125 个资产、`/context-domains/api/health` 的 `version`、`/api/plugin-updater/state` 的 `installed: true` + `installedVersion`（updater 的 `apiBase` 在隔离 profile 补丁里钉到 `http://127.0.0.1:9`，不连真 GitHub） |
| `test/` | 生成器校验 / `--check` 红绿 / 浏览器产物检查（`node --test`） |

```bash
node tools/harness-manifest/generate.mjs [--check]
node tools/harness-manifest/build.mjs
node tools/harness-manifest/check-isolated.mjs
node --test tools/harness-manifest/test
```

## 模块资产与发布形态（R1）

- 资产清单在 `assets.mjs`（单一真源）；`build.mjs` 拷到 `packages/dsh-harness/lib/modules/<id>/assets/<rel>`，
  `files: ["lib", ...]` 让它们随 `npm pack` 进 tarball。宿主定位候选见
  `packages/dsh-harness/README.md` 的「模块资产」表（源码树 → 仓库构建产物 → 安装包 `assets/`）。
- 发布/验收工具在 `tools/release/`：`pack.mjs`（`release:pack`）、`npm-layout-probe.mjs`（`release:probe`，
  解 tarball 到临时 `node_modules/dsh-harness/` 跑解析，32 PASS）、`check-tag.mjs`（标签/版本校验）、
  `check-tarball-install.mjs`（调本脚本的 tarball 模式，端口 13233 / `iso-r1`）。
- 构建产物描述：`lib/index.js` + `lib/modules/<id>/<subpath>.js`（7 个宿主行）+ `lib/modules/<id>/assets/**`
  （187 个模块资产）+ `lib/chunks/*` + `dist/client.js` + 12 个页面块；`npm pack` 的 tarball 共 255 个文件。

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
- 回归：`tools/harness-manifest/test/manifest.test.mjs` 的「disableRows」用例钉住生成位置与三种校验报错；
  `check-isolated.mjs` 在真实隔离 DSH 里钉住「内置行被停用 + 门面行 ACTIVE + 启动日志干净」。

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

**干净 checkout 的前置**：`modules/memory/horon-src` 与 `skills/` 是发布生成物（`.gitignore`），
缺了它们构建产物里就没有 Horon 运行时，六页 Horon 会 503/404、运行时准备会失败。先跑
`node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>`（或
`HARNESS_CHECK_TARBALL=<带 horon-src 的发布 tarball>` 走发布态安装）。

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
H1 起 Horon 运行时源码与手册随包（`modules/memory/horon-src`、`skills/` 是 `.gitignore` 生成物）：
**干净 checkout 先跑** `node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>`
（锁定 commit 见 `modules/memory/horon.lock.json`），否则 K13 / 本脚本会在准备运行时（或构建产物缺
`horon-src`）时失败。运行时真准备好后六页 Horon 的请求都是 200，`allowedFailures` 是**空**
（与 K13 `DEFAULT_ALLOWED_FAILURES` 同口径）；任何 ≥400 / 未捕获异常仍算失败。

**诊断面断言（K5b，「2b. 诊断面」段）**：匿名 `GET /api/harness/diagnostics` 200 且只给脱敏摘要——
含生成时间 / 模块计数 / 六个模块名 + 内核与埋点自检；每模块的检查项只有 `name + ok`（无 `detail`）；
响应文本里不得出现隔离根、`/home/`、`DSH_HOME`、`node_modules`、堆栈片段；匿名 `tracing` / `spans`
段不得有 `absoluteFile` 与 span 记录；六个模块必须是**真自检**（不是 `skipped` 占位）。
span 文件 `$DSH_HOME/harness-spans/spans.jsonl` 在调用后非空：根行两条路由（`/api/harness/registry`、
`/api/harness/diagnostics`）都有 span 且 `http.request.method` / `http.response.status_code` / `source`
正确，memory `/dsh-horon/api/*` 与 context-domains `/context-domains/api/*` 也有 span，属性里不含隔离根
（不记环境变量值 / 参数值）；另核对安装包根行入口里注册了 `harness_diagnostics` 工具（工具无法从外部
触发，真实注册与返回由 `packages/dsh-harness/test/diagnostics.test.mjs` 用假 ctx 证明）。

```bash
# 默认坐标（13189 + iso-k6）
node tools/harness-manifest/check-isolated.mjs
# SH5 的隔离坐标（13201 + iso-sh5）
HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-sh5 HARNESS_CHECK_PORT=13201 \
  node tools/harness-manifest/check-isolated.mjs
# ME2 验收的隔离坐标（13219 + iso-me2-chk）
HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-me2-chk HARNESS_CHECK_PORT=13219 \
  node tools/harness-manifest/check-isolated.mjs
# K5b 验收的隔离坐标（13273 + iso-k5b）
HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-k5b HARNESS_CHECK_PORT=13273 \
  node tools/harness-manifest/check-isolated.mjs
```
