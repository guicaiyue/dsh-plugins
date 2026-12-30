---
paths:
  - packages/dsh-harness/src
  - packages/dsh-harness/project.json
  - packages/dsh-harness/cordis.patch.yml
  - packages/dsh-harness/tsdown.client.config.mjs
  - tools/harness-manifest
  - tools/generators
  - libs/kernel
---

# 从模块清单到运行中的页面

## 概要
1. 在 `modules/<id>/module.json` 声明 `hostRows` 和 `pages`。运行 `pnpm -s nx run dsh-harness:manifest:write` 更新装配包的 `cordis.patch.yml`、`package.json` 的 exports/files 与 `src/generated/modules.ts`。`manifest:check` 只比对，构建依赖它（`packages/dsh-harness/project.json:10-45`）。
2. `packages/dsh-harness/tsdown.client.config.mjs` 用虚拟模块收集安装器与页面。非页面贡献放模块 `src/client/install.ts`，随 `dist/client.js` 加载。页面组件按需加载为同目录的 `client.*.js`。手册、模板等文件另查 `tools/harness-manifest/assets.mjs:39-56`，目标在 `lib/modules/<id>/assets/`。
3. 查 `GET /api/harness/registry`。先看 `loaderAvailable`，再对 `rows` 的 `present`、`disabled`、`fiberState`。根行按 `options.name` 匹配加载器条目，只有存在、未禁用且 ACTIVE 的行算活跃（`packages/dsh-harness/src/kernel.ts:129-176`，`libs/kernel/src/loader-state.ts:115`）。

## 踩坑
- 内置 Archify 发布包独立于模块 `src/`；`packages/dsh-harness/project.json` 的 `build` 和 `test` 都显式跟踪 `modules/archify/skills/archify/**`，避免单独升级 Skill 仍命中旧产物缓存。`tools/depcruise.config.mjs` 单独记录 v3.5.0 自带的两个 CLI 文件形成的已知环，不排除整个 Skill 或第一方代码。
- `activeModules` 取每个模块的首行。只关 `harness-leftpanel` 仍保留 shell 页面。整包根行不活跃时客户端跳过页面登记（`src/client/entry/apply.ts:147-190`）。
- 自检先看匿名摘要 `GET /api/harness/diagnostics`。详细检查结果与 span 尾部由 `harness_diagnostics` 工具提供，文件在 `$DSH_HOME/harness-spans/spans.jsonl`（`packages/dsh-harness/src/index.ts:1-15`）。

## 关键变更
`677c3df` 让页面入口和驾驶舱共用 `libs/kernel/src/registry-payload.ts`，合并同路径的并发读取。
