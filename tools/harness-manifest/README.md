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
| `check-isolated.mjs` | 隔离 DSH 装配验证（默认 13189）：只装 `dsh-harness`（SH5 起外壳三旧包已删），`--dump-config` 4 行、行状态/信息路由、驾驶舱 2 页（设计系统 / Memory）、关 `harness-shell` 行反向验证、清理 |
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

```bash
# 默认坐标（13189 + iso-k6）
node tools/harness-manifest/check-isolated.mjs
# SH5 的隔离坐标（13201 + iso-sh5）
HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-sh5 HARNESS_CHECK_PORT=13201 \
  node tools/harness-manifest/check-isolated.mjs
```
