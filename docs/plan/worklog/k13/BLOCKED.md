# K13 · BLOCKED

**无阻塞。** 验收四项全部通过；下面只记「不是阻塞、但需要主会话/K6 知道」的四件事。

## 提示 1（建议 K6 处理）：Playwright 默认输出目录会落在 `packages/dsh-harness/test-results/`

验收命令是固定的 `cd packages/dsh-harness && pnpm exec playwright test`，不能带 `--config`；
本工作包又不允许在 `packages/dsh-harness/` 根写 `playwright.config.mjs` 或 `.gitignore`。
结果是 Playwright 的 `outputDir` 取「cwd 最近的 package.json 目录 + test-results」：

- 失败时往 `packages/dsh-harness/test-results/<测试名>/` 写 `error-context.md`（测试的 `afterAll` 会清）；
- **runner 在 worker 退出后还会写一次 `packages/dsh-harness/test-results/.last-run.json`**，
  这个时间点在所有 hook 之后，测试自己清不掉（试过在 spec 顶层设 `PLAYWRIGHT_LAST_RUN_OUTPUT_FILE`：
  reporter 在测试文件加载之前就构造了，不生效）。

处理：每次验收跑完，我已 `rm -rf packages/dsh-harness/test-results`（提交里没有它）。
K6 合入时在包根放 `playwright.config.mjs`（`outputDir` 指到包内可忽略目录或临时目录）或
`.gitignore` 加 `test-results/` 就能根治；这两处在 K13 的写入范围之外，所以没做。

## 提示 2（建议 K6 搬文件）：假 Vaultwarden 复用了 `packages/dsh-credentials-vaultwarden/test/mock-vault.mjs`

`tests/pages/mock-vaultwarden.mjs` 用相对路径 import 另一个包的 `test/mock-vault.mjs`（它实现了
Vaultwarden 1.37.5 的登录/同步/加密形态，自己重写一份不划算）。这个包发布时 `files` 不含 `test/`，
合包后如果 `dsh-credentials-vaultwarden/test/` 不跟着走，这条 import 会断。
建议 K6 把 mock（及它依赖的 `lib/crypto/*`）搬进 `packages/dsh-harness/tests/pages/fixtures/`，
或明确保留「测试依赖另一个包的 test 目录」。

## 提示 3（合包后可删）：archify 需要构建副本才能装

`dsh-archify-projects` 的 `dist/`（浏览器入口）与 `lib/`（宿主入口）是 `.gitignore` 产物，工作树
checkout 里没有；不构建就 link 进 profile 时，`exports["./client"]` 指向不存在的文件，DSH 起不来。
`start-dsh.mjs` 的做法是：拷包到 `iso-k13/stage/dsh-archify-projects`、symlink 工作树根
`node_modules`、跑 `tsdown` + `tsc -p tsconfig.host.json`，再把副本装进 profile。工作树不写一个字节。
合包后如果产物随包提交（或 K6 的 verify 先构建），这段可以删/简化。

## 提示 4（环境事实，不是缺陷）：工作树没有 `horon-src/`

`dsh-horon` 的上游源码是发布生成物（`packages/dsh-horon/README.md`、`horon.lock.json` 只锁 commit），
checkout 里没有。于是 Horon 图谱页与维护页会各产生一条预期内的失败请求（503 / 404），页面显示
「找不到内置 Horon 源码」的降级提示。这两条已列入 `baseline.json` 的 `allowedFailures`（带 `why`），
其余任何 console error / 4xx / 5xx / 网络层失败都算红。带 `horon-src` 的发布形态没有在这里测。
