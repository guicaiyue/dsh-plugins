# N1 进度

- [x] 1 Node 26.15.1 统一（详见 RESULT.md「改了什么」1）：`.nvmrc`、根与 `packages/dsh-harness` 的 `engines.node`、
      `tools/check-dsh-compat.mjs` 的 Node 判据（24/26 双值 → 只认 26.15.1，`engines.dsh` 检查保留并反向验证）、README、compat 文档。
- [x] 2 CI（RESULT 2、3）：两个 workflow `node-version: '26.15.1'` + 显式装 `@deepseek-ai/dsh@0.3.0-rc.1` + 导出 `DSH_BIN`；
      凭证自检默认 DSH_BIN 走 `DSH_BIN`/`K13_DSH_BIN` → PATH `dsh`，缺依赖明确失败（负向实测 fail 1 带安装提示）。
- [x] 3 排序确定性（RESULT 4）：`comparePages`（order → ASCII key）导出；shell 测试复用；新增跨语言用例；
      LANG=C.UTF-8 85/0/0、zh_CN.UTF-8 85/0/0；连带修 `packages/dsh-harness/test/entry.test.mjs` 的同口径期望。
- [x] 4 Nx JSON（RESULT 5）：`--json` + `parseProjectList`；新用例 5 条（单行/多行/逐行/空数组/坏输出 null）；
      Codex 环境同一输出旧解析 1 元素、新解析 18 元素。
- [x] 5 验收：九项 verify 1200/0/0；`agent:verify` 7/7（普通与 `CODEX_THREAD_ID=1`）；`dsh-compat`/`tools:test(22)`/`agent:test(31)` exit 0；
      干净副本 `dsh-plugins` 的 `LANG=C.UTF-8 pnpm run verify` exit 0（前两次仅 mobile 既有 flake 红，基线同 flake）；
      CI 步骤模拟 `docs/plan/worklog/n1/ci-simulate.sh` 全过（隔离 npm prefix 装 DSH 0.3.0-rc.1、DSH_BIN 导出、凭证自检 6/6）。
