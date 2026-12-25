# MB3 · PROGRESS

## 已做（2026-12-25 12:16）
- 基线记录：`before-head=1631463`；`nx show projects` 20 个、带 verify target 17 个；`du -sh node_modules` = **790M**；agent:verify 9 包基线 1367（G3 记录）。
- 已 `git rm` 并清盘（1531 文件）：`packages/dsh-mobile-plugin`(823)、`apps/mobile`(468)、`apps/panel`(82)、`tailcat-host`(55)、`packages/{protocol(44),remote-engine(26),test-fixtures(24),devtools(6)}`、`tools/mobile`(2)、`tools/build-tailcat-helper.mjs`(1)、4 个移动 workflow（release-app / extension-registry-label / extension-registry-scan / model-meta-sync）、`docs/mobile`(2)、`docs/horon/mobile`(3)、selftest circular 的 device-ota/manager 夹具（换成 alpha/beta）。
- 已改：`pnpm-workspace.yaml`（去 apps/*、去 nodeLinker/autoInstallPeers RN 设置）、根 `package.json`（description、去 build:tailcat-helper、去 eslint-plugin-react-hooks）、`.gitignore`、`nx.json`（去 workspace-tools:mobile-runtime 依赖与 apps/* 输入）、`tools/project.json`（去 mobile-runtime target、去 apps 扫描与 mobile 输入）、`.github/workflows/{verify,release}.yml`、`tools/release/check-tag.mjs` 注释、`tools/depcruise.config.mjs`（去 mobile 豁免与 apps 排除）、`tools/eslint.boundaries.config.mjs`（去旧插件包名清单/devtools allow/react-hooks/apps）、`tools/selftest/run.mjs`（去 mobile 豁免断言）、`tools/agent/{lib/files,lib/docs,lib/verify,README,test/verify,test/summary}`（去 mobile-runtime 门禁与 mobile 夹具/说明）、`libs/dsh-api/{scripts/inventory.mjs,project.json,README.md}`、`tools/contract-guard/{identifiers.json（m4Relocate 8→0）,README,report.mjs}`、`modules/{credentials,dsh-modules.ts; distribution tests}` 的 mobile 说明/夹具。

## 下一步
1. 文档：README.md / AGENTS.md / skills/harness/SKILL.md / docs/horon/{index,plugins/plugin-map,plugins/index,workspace/monorepo,workspace/release,workspace/index} / docs/dsh-0.3-compat.md 中移动端说明移走（指向旧仓）。
2. `tools/release/check-runtime.mjs` ALLOWED_PORTS 加 13374–13375（及说明）。
3. `pnpm install` 重生成锁；`node tools/contract-guard/report.mjs` 重生成 external-identifiers.md；`node libs/dsh-api/scripts/inventory.mjs --write` 重录 71/37。
4. 实跑验收（verify / agent:verify / release:pack+probe / check-runtime / check-isolated / check-tarball-install / check-migration / du 后对比），写 RESULT/BLOCKED。
