# N1 进度

- [x] 1 Node 26.15.1 统一：`.nvmrc`=26.15.1；根与 `packages/dsh-harness` 的 `engines.node`=`>=26.15.1`；
      `tools/check-dsh-compat.mjs` 的 `REQUIRED_NODE_VERSIONS` 从 24.22.3/26.13.1 收成 26.15.1（`engines.dsh` 检查未动，
      已做反向验证：engines.node 拒绝 26.15.1 → exit 1；engines.dsh 改成 ^0.2.0 → exit 1）；README:114、docs/dsh-0.3-compat.md:11/23 同步。
- [x] 2 CI：`verify.yml`（job 名 + node-version '26.15.1' + Install 后「Install locked DSH runtime」`npm i -g @deepseek-ai/dsh@0.3.0-rc.1`
      + `DSH_BIN=$(command -v dsh)` 写 `$GITHUB_ENV`）；`release.yml` 同样 node-version + 在 `pnpm run verify` 前装 DSH。
      `credentials.self-check.test.mjs` 默认 DSH_BIN：DSH_BIN/K13_DSH_BIN → PATH 上的 dsh（认符号链接/npm 垫片/包装脚本），
      都没有 → 明确失败并提示安装（负向实测：`PATH=/nonexistent` 时 1 fail 带安装提示，不 skip）。
- [x] 3 排序确定性：`pages.ts` 两处 sort 改 `comparePages`（order 升序、同 order 按 ASCII key），导出比较器；
      `shell.cockpit.test.mjs` 的 expectedKeys/expectedLabelsFor 复用同一比较器；新增「order 30 跨语言」用例（真起 node 子进程换 LANG/LC_ALL）。
      LANG=C.UTF-8 85/0/0、LANG=zh_CN.UTF-8 85/0/0（84→85 是新增那条用例）。
      连带修 `packages/dsh-harness/test/entry.test.mjs` 里同样按 label 排的期望（1 行排序表达式 + 注释，见 RESULT「地界外」）。
- [x] 4 Nx JSON：`tools/agent/lib/verify.mjs` 两处查询加 `--json`，新增导出 `parseProjectList`（JSON 数组优先、逐行兜底、坏输出 null）；
      新增 `tools/agent/test/verify.test.mjs`（31 tests）。红→绿证据：同一份 Codex 单行 JSON 输出，旧解析 1 个元素、新解析 18 个。
- [ ] 5 验收：agent:verify 7/7（普通 + CODEX_THREAD_ID=1）、九项 verify 1200/0/0、dsh-compat/tools:test/agent:test 全 exit 0 已过；
      待做：干净副本 `dsh-plugins` 的 `pnpm run verify`（LANG=C.UTF-8）+ CI 步骤模拟（隔离 npm prefix 装 DSH、DSH_BIN 导出）。
