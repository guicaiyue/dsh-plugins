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
| `check-isolated.mjs` | 隔离 DSH 装配验证（默认 13189）：只装 `dsh-harness`（SH5 起外壳三旧包已删）；期望的行 / 页面 / 标签 / 块名从 `modules/*/module.json`（`loadManifestsStrict`）与 K13 页面目录（`page-catalog.mjs`）推导 —— 当前 7 行、9 页（设计系统、架构建模、四页 Horon、技能/技能预设、插件更新）；核对 `--dump-config` 行名、行状态、shell 匿名信息路由与 memory 鉴权状态路由（匿名 401 / cookie 200）、驾驶舱 9 页与四页 Horon 的渲染和按需块（`client.ConsolePage.js` 等）、配置页「还原」交互；关 `harness-shell` 行反向验证（设计系统页消失、四页 Horon 与其它页照常）；K13 允许失败（graph 503 / maintenance manual 404）放行；清理 |
| `test/` | 生成器校验 / `--check` 红绿 / 浏览器产物检查（`node --test`） |

```bash
node tools/harness-manifest/generate.mjs [--check]
node tools/harness-manifest/build.mjs
node tools/harness-manifest/check-isolated.mjs
node --test tools/harness-manifest/test
```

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

期望值不写死：行名来自 `module.json` 的 `hostRows`（当前根行 + archify/context/distribution/memory/shell/leftpanel
共 7 行），页面顺序/标签/块名来自 `pages`（当前 9 页；memory 四页 `dsh-horon` / `horon-graph` /
`horon-settings` / `horon-maintenance` 各占一个按需块），根选择器来自 K13 `page-catalog.mjs`。
`harness-memory` 行在真实 cordis ctx 里走 `/dsh-horon/_dsh/*` 鉴权路由（`/api/harness/memory/info`
匿名信息路由只留给 K6 的最小夹具），所以脚本核对 `/dsh-horon/_dsh/status` 的匿名 401 与带令牌 cookie 的 200。
工作树没有 `horon-src`（发布生成物）：图谱页 `GET /_dsh/graph` 503 与维护页 `GET maintenance/manual` 404
是 K13 `baseline.json` 的 allowedFailures，脚本只放行这两条资源加载 console error 与这两条 ≥400 响应，
其余 ≥400 / 未捕获异常仍算失败。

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
