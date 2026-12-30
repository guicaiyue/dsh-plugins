# tools/verification —— 本地候选合入证据（薄工具）

只做一件事：在干净候选提交上跑出一份**不覆盖旧文件**的 `wx` JSON 回执，并在放行前用 `--check` 实时重验。
生产代码只有 `candidate.mjs` + `smoke-policy.mjs`，不接管 CI、不建日志归档目录、不自动推进任何 git ref。

## 运行

在已检出**干净候选提交**的工作树里执行：

```bash
node tools/verification/candidate.mjs \
  --target main \
  --base "$(git rev-parse refs/heads/main)" \
  --out /tmp/candidate-receipts/run-$(date +%s).json
```

放行前只读复查（exit 0 才拿这份证据去走 FF）：

```bash
node tools/verification/candidate.mjs --check /tmp/candidate-receipts/run-xxx.json
```

## 判绿条件

**前置（全过才跑验证，不做 fetch）**：
1. `--target` 是合法本地分支（`main` / `refs/heads/main`），其当前提交 **严格等于** `--base`（40 位完整 SHA）。
2. 候选 `HEAD` 包含 `base` 提交（`git merge-base --is-ancestor`），且当前检出的分支不是 target 本身。
3. 候选工作树干净（`git status --porcelain --untracked-files=all` 为空）。
4. `base` 是本地存在的 commit；隔离探针确认子进程拿到的 `DSH_HOME`、`HOME`、`os.homedir()` 都是临时目录且不是真实 profile。

**两层命令**（`cwd` 均为候选仓库根）：
- `agent:verify`：`pnpm agent:verify --all-projects --head=<候选SHA> --json --out <临时文件>`。
  要求 exit 0、未超时/中断、JSON `ok:true`、`nx-verify` 门禁 `ok` 且 scope 非空，并且 **`meta.gitHead` / `meta.gitTree` 与外层候选一致**。
- `verify:smoke`：`pnpm -s verify:smoke`。仅当 `agent:verify` 通过且 `requiresBrowserSmoke(changedFiles)` 为 true 时运行。
  `agent:verify` 失败时不启动浏览器（记 `skipReason:'agent-verify-failed'`），纯文档才记 `pure-docs-only` skip。

**变更文件与 smoke 判定**：
`git diff --no-renames --name-only -z <base> <head>`（与 CI 一致 `--no-renames`：代码文件改名成 `docs/a.md` 会同时列出旧代码路径，
不会误判纯文档）。只有非空变更全部位于 `docs/**/*.md|mdx` 才跳过浏览器冒烟；skill、契约设计、生成器、测试工具、模块宿主/客户端全跑。

**后置**：验证结束后 `HEAD`、tree、目标 ref 当前提交仍与开跑前完全一致，且工作树仍干净。任一不符即 `ok:false`。

## 隔离与环境剥离

每次运行 `mkdtemp` 新建临时目录，子进程的 `DSH_HOME`、`HOME`/`USERPROFILE`、`TMPDIR`、`XDG_*`、`NX_CACHE_DIRECTORY`、`npm_config_cache`、
`K13_EVIDENCE_DIR`（防 K13 默认往仓库 `docs/` 写证据）全部落进去，结束后删除；并设 `NX_DAEMON=false`、`NX_SKIP_NX_CACHE=true`、`NODE_ENV=test`。

子进程环境用允许列表构造：强制剥离 `K13_PACKAGE_SOURCE`、`K13_PACKAGE_OVERRIDE`、`K13_UPDATE_BASELINE` 及所有未列名 token；
只透传 `DSH_BIN`/`K13_DSH_BIN`/`K13_CHROME`/locale 等非秘密定位项。把真实 `node` 目录放到 `PATH` 最前，避免 mise shim 在隔离 XDG 下重下 node。
回执里失败层的输出尾部做脱敏（token/Authorization 与真实 HOME/DSH_HOME 路径替换）。

## 唯一一份 `wx` 回执（不半途给绿）

- `--out` 必须是绝对路径且事先不存在；若放在候选仓库内必须已被 gitignore（如 `.verify/...`），否则拒绝。
- 运行期间不落中间回执：正常结束、失败或捕获的中断统一在收尾写**唯一一份** JSON（`writeFileSync(..., { flag: 'wx', mode: 0o600 })`）。
  若进程被 `SIGKILL` 硬杀，磁盘上不会留下任何 `ok:true` 文件，`--check` 对不存在的回执直接 exit 1。
- `--out` 已存在直接 exit 2，绝不覆盖。
- 回执内容：`runId`、`ok`/`complete`、候选 `sha`/`tree`/`changedFiles`/`requiresSmoke`、`targetRef`/`baseSha`、`isolation.verified`、
  两层 `status`/`exitCode`/`timedOut`/`skipReason`/聚合 agent 结果摘要与 `errors`。

## `--check` 实时重验（只读，不改文件/ref）

- 回执 `version:1`、`complete && ok`；`agent` 层 pass 且 `metaGitHead`/`metaGitTree` 等于候选 SHA/tree；`isolation.verified` 为 true。
- `smoke` 层为 pass，或 `skipReason:'pure-docs-only'` 且 `requiresBrowserSmoke(receipt.changedFiles)` 确实为 false。
- 在回执记录的候选工作树里现场重查：当前 `HEAD`/tree == 候选、`git status` 干净、`targetRef` 当前提交仍 == `baseSha`、
  候选仍是 `baseSha` 后代、**现场 `git diff --no-renames --name-only` 与回执 `changedFiles` 完全一致**（拆穿手改回执伪造纯文档 skip）。

## 放行 FF（由 lead/人执行，工具绝不执行）

1. `node tools/verification/candidate.mjs --check <receipt>` 通过。
2. 若目标分支已检出在某工作树 `<wt>`（如 `/home/xirizhi/Projects/dsh-plugins`），先确认该工作树干净且 HEAD 仍为 `baseSha`，再执行
   `git -C <wt> merge --ff-only <candidateSha>`（由 git 做 FF 校验并同步工作树/index；对已检出分支不要裸用 `update-ref`）。
   若分支未被任何工作树检出，可用 CAS：`git update-ref <refs/heads/...> <candidateSha> <baseSha>`（仅当前值仍为 base 才推进）。

## CI 共用 smoke 判定 API

`tools/verification/smoke-policy.mjs`（import 无副作用）导出 `requiresBrowserSmoke(paths)` 与 `isExplicitPureDocsPath(p)`。
CLI：`node tools/verification/smoke-policy.mjs --stdin`（stdin 读 NUL 或换行分隔路径；需冒烟 exit 0，纯文档 exit 1）。

启用远端门禁时，先在实际 PR 查询到 `verify candidate` 检查，再用这个稳定名称更新 `main` 的 required check，开启目标同步或 merge queue。旧的带 Node 版本的检查名不会匹配新工作流。此处仓库代码不会修改 GitHub ruleset，也不能阻拦有人绕过本地验收直接更新分支。

## 自测

`node --test tools/verification/test`（全部使用 `/tmp` 临时 git 仓库与注入执行器，不碰真实 main / profile / 服务）。
