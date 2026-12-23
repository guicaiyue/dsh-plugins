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
| `check-isolated.mjs` | 隔离 DSH（13189）装配验证：装包、`--dump-config`、行状态、页面、关行反向验证、清理 |
| `test/` | 生成器校验 / `--check` 红绿 / 浏览器产物检查（`node --test`） |

```bash
node tools/harness-manifest/generate.mjs [--check]
node tools/harness-manifest/build.mjs
node tools/harness-manifest/check-isolated.mjs
node --test tools/harness-manifest/test
```

## 隔离规矩（`check-isolated.mjs`）

脚本开头无条件 `process.env.DSH_HOME = /home/xirizhi/work/tmp/2026-12-23/iso-k6/home`，并让一个
子进程回报它实际拿到的值；每次起 DSH 前再复核一次。只访问 `127.0.0.1:13189`；不读写 `~/.dsh`；
结束前杀掉自己起的 DSH（进程组）与浏览器并确认端口已释放。
