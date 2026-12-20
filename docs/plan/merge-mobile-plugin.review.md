# 评审：`merge-mobile-plugin.md`（重构评估轮 · 检查侧）

> 评审人：检查轮（未参与写方案）。评审对象：`docs/plan/merge-mobile-plugin.md`（1231 行）。
> 只读复核，未改方案、未改两仓任何文件、未 commit。实验一律在 `/tmp` 隔离拷贝里做。
> 复核时间 2026-12-20；`dsh-plugins @ 8d960a4`、`dsh-mobile-plugin @ 07a7b3fe`（与方案基线一致）。
> 取数环境：`node v26.13.1`、`pnpm 12.16.1`、`semver 7.8.6`、registry 可达。

## 结论：**打回**

方案的结构（边界迁移、先提交、先拆「包根=仓库根」假设再纯移动、发版线收敛）方向正确，且**大部分数字经我独立复跑属实**（见「已核通过的事实」18 条）。

但方案在最关键的「跨包路径清单」上算错：它把「搬完会断的脚本」数成 3 行 + 7 个脚本，实测是 **4 行 + 12 个脚本**，其中 5 个脚本根本不在清单里（`check-vectors`/`check-api-contract`/`check-docs`/`sync-route-table`/`reload-dev`）。这直接推翻阶段 4「纯移动，只允许 3 行修正」这条承诺，并让 §6 里 B6/B7/B8/B10 四条验收在「阶段 1 已把 root 改对」的假前提上给出假绿。此外还有 3 处会在上线后静默失效的链路（第 9 条 workflow 完全没处置、打标 workflow 的名字绑定、`model-meta-sync` 的两个 secret）和 1 处会先废掉回滚通道的顺序错误。

**阻断项 7 条，应修项 15 条。** 修完 7 条阻断项后可以按阶段开工，不必重写整份方案。

---

## 1. 阻断项（必须改方案才能开工）

### D1 · §3.10 的跨包路径清单漏 5 个脚本、少 1 行 —— 阶段 4「纯移动 + 3 行」不成立

**位置**：`docs/plan/merge-mobile-plugin.md:640-646`（§3.10-A 三行表）、`648-658`（§3.10-B 七脚本表）、`852-857`（阶段 4.2「只改这 3 行」）、`1222`（§12「~1500 文件 / 5 行」）

**证据（我自己跑的）**：

```
$ grep -rn "ROOT, 'packages'\|ROOT, 'apps'" scripts/
scripts/check-api-contract.mjs:26:  path.join(ROOT, 'packages', 'protocol', 'src', 'routes.js')
scripts/check-api-contract.mjs:28:  path.join(ROOT, 'apps', 'mobile', 'src', 'api', 'client.ts')
scripts/check-docs.mjs:146:        path.join(ROOT, 'apps', 'mobile')
scripts/check-docs.mjs:177:        path.join(ROOT, 'apps', 'mobile', 'README.md')
scripts/check-vectors.mjs:19:      path.join(ROOT, 'packages', 'protocol', 'src')
scripts/check-vectors.mjs:21:      path.join(ROOT, 'packages', 'protocol', 'vectors', 'e2ee-vectors.json')
scripts/sync-route-table.mjs:23:   path.join(ROOT, 'packages', 'protocol', 'src', 'routes.js')

$ grep -n "PLUGIN_ROOT, 'apps'" scripts/reload-dev.mjs
513: if (!fs.existsSync(path.join(PLUGIN_ROOT, 'apps', 'panel', 'node_modules'))) {
518: execFileSync(..., { cwd: path.join(PLUGIN_ROOT, 'apps', 'panel'), ... })

$ grep -n packages scripts/gen-e2ee-vectors.cjs
19: const e2ee = require('../packages/protocol/src/e2ee.js');
91: const out = path.join(__dirname, '..', 'packages', 'protocol', 'vectors', 'e2ee-vectors.json');
```

我把宿主包按方案 4.1 的 rsync 参数复制到 `/tmp/merge-review/packages/dsh-mobile-plugin/`，然后直接跑搬家后应有的验收命令：

```
$ cd /tmp/merge-review/packages/dsh-mobile-plugin && node scripts/check-vectors.mjs
✘ 向量校验失败：缺少协议 E2EE 真源：packages/protocol/src/runtime.js、packages/protocol/src/bytes.js、packages/protocol/src/e2ee.js
```

路径算术对照（在同一个 /tmp 拷贝里，把 `protocol/src` 放到兄弟位置）：

```
sibling protocol at ROOT/../protocol        : true
plan-style join ROOT/packages/protocol/src  : false
```

即：搬家后 `ROOT`（= 脚本的 `..`）= 包根，兄弟包在 `ROOT/../protocol`，方案里那 7 个脚本之外的这些脚本全部指空。

**要求改成什么**：

1. §3.10-A 由 3 行补到 **4 行**：加 `scripts/gen-e2ee-vectors.cjs:91`（方案只列了 19 行）。
2. §3.10-B 由 7 行补到 **12 行**：新增 `check-vectors.mjs`、`sync-route-table.mjs`、`check-api-contract.mjs`、`check-docs.mjs`、`reload-dev.mjs`（后两个读 `apps/mobile` 与 `apps/panel`，要改成读 `repoPaths().appRoot` / `panelRoot`）。
3. 阶段 4.2 的「只改这 3 行」与 §12 的「5 行」按补全后的真实行数重写；阶段 1.2 的「改一个验一个」清单补上这 5 个脚本，并给每个一条可跑的 `--check`。
4. §6 的 B7（`check-vectors`）注释「阶段 1 已把 root 改对」删掉或补上对应步骤；B6/B8/B10 同理。

---

### D2 · 4.1 的 rsync 与 4.4 自相矛盾：`monorepo-maintenance-plan.md` 会被复制进包内，正好踩中方案自己在 §3.10-C 标出的地雷

**位置**：`docs/plan/merge-mobile-plugin.md:832-850`（4.1 五条 rsync 的 exclude 清单）、`863`（4.4「不要放进 `packages/dsh-mobile-plugin/docs/`」）、`662-677`（§3.10-C）

**证据**：

```
$ sed -n '832,839p' docs/plan/merge-mobile-plugin.md
rsync -a --exclude node_modules --exclude .git --exclude apps --exclude packages \
      --exclude tailcat-host --exclude reverse --exclude build --exclude .pnpm-store \
      --exclude .nx --exclude .open-design --exclude P2 --exclude .changeset --exclude .npmrc \
      --exclude .gitignore --exclude pnpm-lock.yaml --exclude pnpm-workspace.yaml \
      dsh-mobile-plugin/ dsh-plugins/packages/dsh-mobile-plugin/
      ↑ 没有 --exclude docs：docs/ 整棵会被复制进包根

$ ls /home/xirizhi/Projects/dsh-mobile-plugin/docs | head -3
app-scope.md  chat-embed.md  compatibility-plan… → 含 monorepo-maintenance-plan.md（22 项）

$ sed -n '56,60p' packages/devtools/src/repo-root.mjs
function isRepoRoot(dir) {
  if (isFile(path.join(dir, 'pnpm-workspace.yaml'))) return true;
  if (isFile(path.join(dir, 'docs', 'monorepo-maintenance-plan.md'))) return true;
  return isPluginPackage(dir);
}
```

4.1 的第一步就会把该文档放进 `packages/dsh-mobile-plugin/docs/`；4.4 却写「留在 `docs/mobile/`，**不要**放进包内」。两者不可能同时成立。而该文件的第 58 行正是「从包内向上找仓库根」的第一命中项：只要它在包里，任何从 `packages/dsh-mobile-plugin/scripts/` 起算的 `findRepoRoot()` 都会把**包根当成仓库根**，于是 D1 的路径问题会以更隐蔽的方式复发（`repoPaths().root === pluginRoot`，所有 `ROOT/../packages/*` 又指错一次）。

另外 4.1 与第 5 条（`847` 行 `rsync docs/ → docs/mobile/`）会让整棵 `docs/` 在**两个位置各存一份**，方案没提这个代价。

**要求改成什么**：4.1 增加 `--exclude docs/monorepo-maintenance-plan.md`（或改成"docs 先按名单分拣"的一步），4.4 改成一条可执行的删除/移动指令；并加一条阶段 4 验收：`node -e "import('./packages/dsh-mobile-plugin/packages/devtools/src/repo-root.mjs').then(m=>{const p=m.repoPaths(); if(p.root===p.pluginRoot) process.exit(1); console.log(p.root, p.pluginRoot)})"` —— 必须打印出两个不同路径。

---

### D3 · 迁移后能不能发 npm 没核：包名在 npm 上属 `wnluo`，且线上版本 0.5.207 已高于本仓库的 0.5.197

**位置**：`docs/plan/merge-mobile-plugin.md:933-947`（§7.5「改用 NPM_TOKEN 路线」）、`926-931`（阶段 7 演练标签 `dsh-mobile-plugin-v0.5.198`）

**证据**：

```
$ npm view dsh-mobile-plugin version maintainers repository.url --json
[ { "version": "0.5.207",
    "maintainers": [ "wnluo <wnluo2@gmail.com>" ],
    "repository.url": "git+https://github.com/WNLUO/dsh-mobile-plugin.git" } ]

$ node -e "console.log(require('./package.json').version)"   # dsh-mobile-plugin 本地
0.5.197
```

两个独立问题：

1. **所有权**。方案把「改用 monorepo 的 `NPM_TOKEN` + `--provenance`」当成零成本选项，但 `dsh-mobile-plugin` 这个 npm 包的 maintainer 是 `wnluo`。换仓库、换 token 并不转移 npm 包所有权；新 token 若不属于被授权的账号，`npm publish` 会 403。方案整数节没提这件事（§7.5 只讨论了 trusted publisher 的仓库/文件名绑定）。
2. **版本号**。线上已到 `0.5.207`，本地 `0.5.197`。阶段 7 的演练标签 `dsh-mobile-plugin-v0.5.198` 一旦真发，`npm publish` 必然拒绝（版本低于线上）；`release-meta.mjs` 那一步还会因为「标签必须等于包内 version」先失败。方案给的期望输出 `dir=…/version=0.5.198` 本身也跑不出来（见「已核通过的事实」第 5 行的实测）。

**要求改成什么**：§7.5 增一节「npm 包所有权与版本下限」：`npm owner ls dsh-mobile-plugin`（需人跑）确认新发布身份是否已是 maintainer；把「包版本必须 ≥ 0.5.208」写成阶段 0 的前置；演练标签换成 `dsh-mobile-plugin-v0.5.208`（或写成 `<线上+1>`）。若无权发布，`release.yml` 的 NPM_TOKEN 路线对这一个包不成立，必须保留 OIDC 或走 `npm owner add`。

---

### D4 · 移动仓库有 9 条 workflow，方案只处置了 8 条：`extension-registry-scan.yml` 完全没提

**位置**：`docs/plan/merge-mobile-plugin.md:505-516`（§3.6 四条+四条 workflow 处置表）、`906-910`（阶段 6）

**证据**：

```
$ ls /home/xirizhi/Projects/dsh-mobile-plugin/.github/workflows
ci.yml  extension-registry-label.yml  extension-registry-scan.yml  model-meta-sync.yml
nightly.yml  publish.yml  quality.yml  release-app.yml  release-packages.yml      ← 9 条

$ grep -n "extension-registry\|scan-result" .github/workflows/extension-registry-scan.yml
27: node extension-registry/scripts/scan.mjs --json > scan-result.json
（cron '17 3 * * *'，cwd = 仓库根；读 extension-registry/，写仓库根 scan-result.json）
```

方案的处置表里有 `ci.yml`、`quality.yml`、`nightly.yml`、`release-app.yml`、`release-packages.yml`、`publish.yml`、`model-meta-sync.yml`、`extension-registry-label.yml` = 8 条，**没有 scan**。搬家后 `extension-registry/` 落在 `packages/dsh-mobile-plugin/` 下，这条每日扫描会因路径不存在而红；它（而不是 ci.yml）是唯一会写 `scan-result.json` 的 workflow，也没人管这个文件会不会进库。

**要求改成什么**：§3.6 表补第 9 行：搬进根 `.github/workflows/extension-registry-scan.yml`，路径前缀改成 `packages/dsh-mobile-plugin/extension-registry/`，`scan-result.json` 写明只写 `$RUNNER_TEMP`；或者明确「不搬」并写清代价（失去每日失效扫描）。阶段 6 的「搬 3 条」跟着改数。

---

### D5 · `extension-registry-label.yml` 的 `workflow_run` 绑的是工作流名 `CI`；`ci.yml` 并进 `verify.yml` 后打标链路静默死掉

**位置**：`docs/plan/merge-mobile-plugin.md:509`（`ci.yml` → 并进根 `verify.yml`）、`516`（label.yml「搬进根，独立保留」）、`909`（阶段 6.4「合并 `extension-registry-label.yml`」）

**证据**：

```
$ sed -n '20,26p' .github/workflows/extension-registry-label.yml
on:
  workflow_run:
    workflows: ['CI']        ← 按「工作流 name」绑定，不是按文件
    types: [completed]
```

`workflow_run` 按 `name:` 匹配。根 `verify.yml` 的 `name: verify`，且它同时 `paths` 不设限地跑 push/PR —— 把 `ci.yml` 的内容并进 `verify.yml` 后，`workflows: ['CI']` 指向一个不存在的工作流名，GitHub 不会报错，只是**永不触发**。同理，`label-registry-pr.mjs` 里对 `CONCLUSION`/`PR_NUMBER` 的假设也要重新对齐（`verify.yml` 目前没有 `pull_requests` 之外的额外条件）。

**要求改成什么**：阶段 6.4 写成「`workflows: ['verify']`（或保留一条独立的、name 仍为 `CI` 的最小 workflow 专门给打标用），并在 PR 里给一条验证：开一个只改 `packages/dsh-mobile-plugin/extension-registry/**` 的 PR，确认打标 workflow 真的跑了」。这条属于「不做就会静默失效」，不能只写「与构建无关」。

---

### D6 · 红线 R3 的 secret 清单不全：`SHIYAN_DEPLOY_KEY` / `SHIYAN_HOST` / `NPM_TOKEN` 都不在表里

**位置**：`docs/plan/merge-mobile-plugin.md:949-957`（§7.5 的 4 行 secret 表）、`982`（R3）

**证据**：

```
$ grep -ho "secrets\.[A-Z_]*" /home/xirizhi/Projects/dsh-mobile-plugin/.github/workflows/*.yml | sort -u
secrets.ANDROID_RELEASE_KEYSTORE_BASE64   secrets.ANDROID_RELEASE_KEY_ALIAS
secrets.ANDROID_RELEASE_KEY_PASSWORD      secrets.ANDROID_RELEASE_STORE_PASSWORD
secrets.DSH_RELEASE_KEYSTORE_BASE64       (nightly 用，方案说不搬 → 可暂不计)
secrets.DSH_RELEASE_STORE_FILE  …
secrets.SHIYAN_DEPLOY_KEY                 ← model-meta-sync.yml:57
secrets.SHIYAN_HOST                       ← model-meta-sync.yml:58
```

方案 §7.5 的 secret 表只有 4 个 `ANDROID_RELEASE_*`。但被搬入的 `model-meta-sync.yml` 依赖 `SHIYAN_DEPLOY_KEY` + `SHIYAN_HOST`（`scp` 到国内官网固定路径），而根 `AGENTS.md` 规则 6 还要求本仓配 `NPM_TOKEN`。缺任何一个，搬完的 workflow 第一次定时触发就红，而这两条是「数据同步」不是门禁，红了没人盯。

**要求改成什么**：secret 表补 3 行（`SHIYAN_DEPLOY_KEY`、`SHIYAN_HOST`、`NPM_TOKEN`），并在 R3 里把「agent 不能代办，需人在 Settings 新建」的清单从 4 条改为 7 条。

---

### D7 · 阶段 3.2 在旧仓库里改 `repository.url`，会先废掉旧仓库的 OIDC 发版权——与 §3.7/§7.5 的「双跑期／并行期」直接冲突

**位置**：`docs/plan/merge-mobile-plugin.md:820`（3.2「`repository.url` 改成 `guicaiyue/dsh-plugins`」）、`110`（§1.4 要求「双跑期：旧仓库继续可发版」）、`947`（§7.5「先登记新的…再撤销旧的，顺序不能反」）

**证据**：旧仓库 `publish.yml` 头注释把这件事写成了硬前置：

```
$ sed -n '17,22p' /home/xirizhi/Projects/dsh-mobile-plugin/.github/workflows/publish.yml
#   3. package.json 的 repository.url 指向本仓库（npm 用它校验发布者身份）；
#   1. npm 包设置页登记了 WNluO/dsh-mobile-plugin + publish.yml，且勾了「允许直接发布」；
```

一旦按 3.2 把 `repository.url` 指向 `guicaiyue/dsh-plugins`，旧仓库的 `publish.yml`（OIDC + provenance）在下一次发版时就过不了身份校验 —— 而这一步发生在**阶段 3**，早于阶段 7 的凭据切换，也早于方案自己要求的「并行期」。也就是说，按现在的阶段顺序执行，**回滚通道在还没建好新通道前就被关掉了**。

**要求改成什么**：把 `repository.url` / `repository.directory` 的修改从 3.2 挪到阶段 7（最后一版从旧仓库发完之后、与凭据切换同一步），3.2 只保留 `engines.dsh` / `engines.node` / `packageManager` 三项；或者删掉「旧仓库继续可发版」这句话，并把 R3 升级为「阶段 3 起就不可回滚」。

---

## 2. 应修项（不阻断，但会被下一环打回）

### S1 · §3.10-D 的「6 + 20」拆分与实测「8 + 18」不符（总数 26 对）

`docs/plan/merge-mobile-plugin.md:683-687`。我按两种模式分别数：

```
经 ROOT 拼仓库目录（A 组）：8 个
e2ee-protocol-sync / feedback / lockfile-sync / mobile-routes /
panel-feedback / panel-network-page / panel-skip / panel-update-version
内联 __dirname,'..' 拼仓库目录（B 组）：18 个
client-factory / config-ip-version / control-plane-routes / demo-panel /
device-headers / panel-address-ux / panel-devices / panel-download-channels /
panel-error-i18n / panel-i18n / panel-loading / panel-remote-computers /
panel-rendering / panel-selfcheck-rows / panel-window-actions /
relay-admission / session-local-image / stream-liveness
并集 = 26 ✅（方案的总数对）
```

方案说「6 个把 ROOT 定义成包根 + 其余 20 个内联」，实测是 8 个经 ROOT、18 个内联；而且方案列的 6 个里**不含** `lockfile-sync.test.cjs` 和 `mobile-routes.test.cjs`——恰好就是它在 §3.10-D 后半段拿来讲「静默 skip」的那两个。要求按 A/B 两组重列名单，阶段 2.1/2.2 的条数改成 8/18。

### S2 · §2/§1.3/阶段 4.1 的文件计数与实测不符

| 方案说法 | 位置 | 实测 |
|---|---|---|
| `apps/mobile` … **398 tracked 文件** | 135 | `git ls-files apps/mobile \| wc -l` → **308** |
| `test/` **419 个文件** / **357 个 node:test 文件** | 102 / 143 | `find test -type f \| wc -l` → **362** |
| `docs/` **17 个文件** | 102 | `ls docs` → **22 项**，`find docs -type f` → **24** |
| `scripts/` **30 个脚本** | 144 | `find scripts -type f` → **38** |
| 阶段 4.1 期望「宿主 ~1000 + apps 398 + 共享包 ~96 + go 52」 | 850 | apps → 308+90（panel）= 398 恰好对上；但 shared 47、go 52、宿主侧按 `git ls-files` 剩余部分需要重算 |

`apps/panel` 90 + `apps/mobile` 308 = 398，所以 4.1 的 398 是对的；**§2 树里把它标在 `apps/mobile` 上**才是错的。要求：改正归属，并给每条一个可复跑命令。

### S3 · §3.2 的锁文件 importer 计数「从 9 个变 9 个」没有意义

`docs/plan/merge-mobile-plugin.md:322`。实测：`dsh-plugins/pnpm-lock.yaml` 现有 **7 个 importer**（`.` + 6 个包；`dsh-cockpit` 尚未入库/未安装），移动仓库 **8 个**（`.` + `apps/mobile` + `apps/panel` + `dsh-mobile-credentials` + 4 个共享包）。合并后应为 **15 个**（根 + 现有 7 包 + 4 共享包 + 宿主 + `apps/mobile` + `apps/panel`；`dsh-mobile-credentials` 内嵌不单列）。要求写成具体的「从 7 到 15」并给 `node -e` 计数命令。

### S4 · §3.2 的验收 `grep -rn "11\.22" .github/` 为空，与阶段 6.2 搬入 `release-app.yml` 冲突

`docs/plan/merge-mobile-plugin.md:309` vs `907`。实测：

```
$ grep -rn "11\.22" /home/xirizhi/Projects/dsh-mobile-plugin/.github/workflows/
release-app.yml:102:   version: 11.22.0     ← 方案要搬进来的那条
release-packages.yml:91 / publish.yml:79 / quality.yml:172,196,230,262,283,305 / nightly.yml:43,94,168
```

方案说「`publish.yml` 里的 `11.22.0` 随工作流一起消失」，但 `release-app.yml` 同样钉着 `11.22.0` 且**要搬**。要么阶段 6.2 明确写「`version: 11.22.0` → `12.16.1`」，要么把这条 grep 验收改成「已搬入的 workflow 不含 11.22」。

### S5 · 验收 A5「12 个包全成功」不可执行：4 个共享包没有 `verify`/`pack-check` 目标

`docs/plan/merge-mobile-plugin.md:1017`。实测：`packages/` 下 7 个包的 `package.json` 都有 `verify` script（`pack-check` 在 `project.json`）；而 4 个共享包里 `devtools` 只有 `test`、`protocol` 有 `test`+`typecheck`、`remote-engine` 只有 `test`、`test-fixtures` 连 test 都没有、**四个都没有 `verify`**。`nx run-many -t verify` 对没有该 target 的项目是**静默跳过**，所以「12 个包全成功」既跑不出来也证明不了什么。要求：要么给 4 个共享包加 `verify`（= `test` + `typecheck`）脚本并入 §5.1，要么把 A5 改成「列名断言：这 9 个项目跑了 verify，这 7 个跑了 pack-check」。

### S6 · A4 的源码文件数不会只是 315

`docs/plan/merge-mobile-plugin.md:1016`。`tools/check-dsh-compat.mjs` 从 `packages/` **递归**扫描，`SKIP_DIRS` 不含 `scripts`/`config`/`extensions`/`extension-registry`（`tools/check-dsh-compat.mjs:22-36`），所以宿主进包后 N = 现有 113 + `lib/**` 315 + `scripts/` 38 + 其它。要求把「315 个 lib/** 文件」从"预期 N"降级成"其中 lib 贡献 315"，N 以实测为准（方案已经这么写了，但同一句里把 315 当预期值，容易被抄进 PR）。

### S7 · `type:app` 只加 `depConstraints` 不会生效：boundaries 的命令是位置参数 `eslint packages`

`docs/plan/merge-mobile-plugin.md:433-437`（§3.4）、`996`（Y2）、`1136`（§9）。实测：

```
$ cat tools/project.json | grep command
"command": "node tools/check-workspace-protocol.mjs && eslint packages"   ← 位置参数
$ grep -n "files:" tools/eslint.boundaries.config.mjs
  files: ['packages/**/*.{js,mjs,cjs,jsx,ts,tsx}'],
```

方案只说「glob 暂不扩，先声明约束」。但即便扩了 glob，`pnpm run lint:boundaries` 仍然只 `eslint packages`，`apps/**` 一次都不会被 lint —— 那时约束依然是死的，等于"声明了但连声明都没人读"。要求二选一并写清：① 同时改 `tools/project.json` 的命令为 `eslint packages apps`（并说明 RN lint 会进来，风险由 Y2 承担）；② 按方案自己的退路只加 tags、**不动** `tools/`，并把 Y7 从「未生效」改成「不声明」。

### S8 · `.gitignore` 合并只搬了一条 `build/`

`docs/plan/merge-mobile-plugin.md:464`（3.5 只提 `build/`）。实测源仓根 `.gitignore` 有 `/native/`、`*.tgz`、`*.tsbuildinfo`、`.build/`、`/reverse/`、`*.apk`、`*.aab`、`dist/`、`/.dsh/`；monorepo 根 `.gitignore` 一条都没有。虽然 `apps/mobile/.gitignore` 会随 rsync 一起进来（覆盖 `build/ .gradle .cxx/ *.apk *.aab keystore.properties`），但**宿主包根没有 `.gitignore`**，`/native/` 这条没人接 —— 本机编过原生助手后再 `git add -A` 会把二进制带进库。要求：在阶段 4 里加一步「把源仓根 `.gitignore` 的 6 条合进 monorepo 根」，并列出这 6 条。

### S9 · 4.1 的 rsync 不尊重源仓 `.gitignore`：会搬 3.2G 构建产物 + 98M APK

`docs/plan/merge-mobile-plugin.md:835-843`（只排除 `node_modules` 与几个顶层目录）。实测：

```
$ du -sh apps/mobile/android
3.2G    apps/mobile/android          （app/build 2.1G、app/.cxx 1.1G、.gradle 34M）
$ ls -lh apps/mobile/android/app/build/outputs/apk/*/app-*.apk
71M  app-debug.apk      27M  app-release.apk
$ du -sh apps/           → 3.4G        （整仓除 node_modules/.git/reverse/build 只有 629M）
```

git 层面安全（`apps/mobile/.gitignore` 挡住了，`git status --ignored` 里那 9 条都是 `!!`），但「纯移动」这一条不该以 3.4G 的落盘和一次 5 倍冗余的 I/O 作为代价，4.1 的 `git status --porcelain | wc -l` 期望值也会被这些路径干扰。建议给 rsync 加 `--exclude 'android/**/build' --exclude 'android/.gradle' --exclude 'android/.cxx' --exclude '*.apk' --exclude '*.aab'`。

### S10 · 阶段 1.1 要「去掉 `isRepoRoot` 对 `docs/monorepo-maintenance-plan.md` 的唯一依赖」——它本来就是三条 OR 之一

`docs/plan/merge-mobile-plugin.md:759` vs `packages/devtools/src/repo-root.mjs:56-60`（我贴过原文，见 D2）。没有「唯一依赖」可去；这一步的真实内容是「别把这个文档放进包内」（见 D2）。要求改写这一步，否则执行者会去删一条本来正确的判据，把旧布局的仓库根识别也一起弄坏。

### S11 · 市场条目：`dsh-cockpit` 是 6 个键不是 5 个，`name:` 的取值没写

`docs/plan/merge-mobile-plugin.md:921`。实测 `packages/dsh-cockpit/docs/market/guicaiyue__dsh-plugins--packages-dsh-cockpit.yml` 的键是 `url` / `name` / `category` / `description{en,zh}` / `tarball` / `icon`，且 `name: guicaiyue/dsh-plugins#dsh-cockpit`。要求给出新条目的 `name:` 值（建议 `guicaiyue/dsh-plugins#dsh-mobile-plugin`）与 `category`（宿主插件不属于 `ui`，需选一个并说明）。

### S12 · 交叉引用错位 4 处

- `:16` 把「APK 方向」指到 **§9**（实为 §7「未来 APK 承载所有插件」）。
- `:18` 把「具体清单」指到 **§4**（实为 §3.10）。
- `:24` 「见 **§3.4**」（9 脚本/26 测试）实为 §3.10。
- `:326` 「实测不需要（见 **§3.8**）」的 eslint 实验实为 **§11**。

方案自己把 R8 写成「不许猜」，引用错位会让执行者按错节干活。

### S13 · 「用户目标 vs 本轮交付」的落差没在开头声明

`docs/plan/merge-mobile-plugin.md:1077-1086`（§7.2）明确本轮只做路线 1、**不做**「插件向 App 注册移动端页面」。这与用户的「未来 APK 是所有插件的 APK」是两件事，但 §0.1 的措辞（`:16`「这个方向第一次有地方落地」）读起来像目标已交付。要求把「本轮不交付插件向 App 注册能力，只交付承载接口的位置与边界」提到 §0 顶部，作为范围声明 —— 否则验收时会被当成「没做到」。

### S14 · 「热重载链路完全不受影响」不成立

`docs/plan/merge-mobile-plugin.md:183`（§2.1 结论 B）、`:452`（§3.5 第 2 条）。我对 `native-drift.mjs` 那半句没有异议（`workspace` 由调用方传入，仓库根布局不变），但 `scripts/reload-dev.mjs:513,518` 用的是 `PLUGIN_ROOT = dirname(dirname(脚本))` = 包根，再去拼 `apps/panel`；搬家后包根下没有 `apps/panel`，`execFileSync` 以不存在的 cwd 启动会直接抛。要求把这句话改成「热重载的原生漂移检查不受影响；面板重建分支需要改读 `repoPaths().panelRoot`（并入 D1 清单）」。

### S15 · `dsh-plugin-updater` 纳入后注释要同步

`packages/dsh-plugin-updater/lib/config.js:9-12` 的注释写「only touches the other six rows」。加第 7 条 `dsh-mobile-plugin` 后该注释失真（`lib/config.js:13-32` 的 `DEFAULT_MANAGED` 也会变 7 条，`test/` 里若有按 6 条断言的用例要一起改）。方案只说「加一条 `Object.freeze(...)`」，没提注释与测试。

---

## 3. 已核通过的事实（我自己跑出来的，18 条）

| # | 方案的断言 | 我的命令 | 实测结果 |
|---|---|---|---|
| 1 | `>=0.2.0-0 \|\| ^0.3.0-0` 会被 `check-dsh-compat` 拒绝 | `node -e "semver.satisfies('0.4.0','>=0.2.0-0 \|\| ^0.3.0-0',{includePrerelease:true})"` + 读 `tools/check-dsh-compat.mjs:117-121` | `true`，且脚本里确有 `satisfies('0.4.0', dshRange…) → errors.push(…unbounded into 0.4.0…)` ⇒ 搬进 `packages/` 立刻红。**属实** |
| 2 | 改成 `^0.2.2-rc.1 \|\| ^0.3.0-rc.1` 后接受 rc.3/rc.4、拒绝 0.4.0；`dsh-cockpit` 同款 | 同上，逐个 0.2.2-rc.1/0.3.0-rc.1/0.3.0-rc.3/0.3.0-rc.4/0.4.0；再读 7 个包的 `engines` | `true/true/true/true/false`；`dsh-cockpit`、`dsh-archify-projects`、`dsh-context-domains` 三家都是这个范围。**属实** |
| 3 | `npm pack` 基线 = 371 文件 / 6041672 / 2035575，且目录分布为 lib 323 / config 26 / root 8 / docs 7 / credentials 2 / extensions 2 / locale 2 / extension-registry 1 | `cd dsh-mobile-plugin && npm pack --dry-run --json` | 逐项一致；`host.js`、`lib/panel/index.html`、`dsh-mobile-credentials/lib/credentials.js`、`cordis.patch.yml`、`icon.png` 全在包里。**完全属实** |
| 4 | 搬家后同一条 `npm pack` 应得到同一份路径集合（阶段 4 的验收可重放） | 按 4.1 的 rsync 参数复制到 `/tmp/merge-review/packages/dsh-mobile-plugin/` 后 `npm pack --dry-run --json`，与基线做 path 集合比对 | `371 371 / IDENTICAL: true / only-before: [] / only-after: []`。连 `EN-README.md`、`README.ru.md`、`PRIVACY.md`、`SECURITY.md`、`SUPPORT.md`、`CONTRIBUTING.md`、`screenshots.json` 一起带进包目录也不改变清单（npm 的自动收集只认 `README*`/`LICENSE`，`README.ru.md` 今天就已经在包里）。**验收可重放，属实** |
| 5 | `*-v*` 是贪婪命名空间，四条旧标签线都会被抓然后红 | `node tools/release-meta.mjs <tag>` 逐个跑 | `app-v0.5.178` → 「packages/app 不存在」；`protocol-v0.1.0` →「packages/protocol 不存在」；`remote-engine-v0.1.0` → 同；`mobile-app-v0.5.178` → 同；`v0.5.197` →「不是 `<package-dir>-v<version>` 形式」；`dsh-plugin-updater-v0.1.2` 正常输出。**属实** |
| 6 | `dsh-plugin-updater` 对 `dsh-mobile-plugin` 是零代码改动纳管 | 读 `packages/dsh-plugin-updater/lib/config.js:13-32` 与 `lib/releases.js:73-118` | `DEFAULT_MANAGED` 6 条 `{dir,name,pack}`；`latestFromRelease` 依次判 `` `${dir}-v` ``、精确 `${pack}-${version}.tgz`、回退 `${pack}.tgz`、别名 `${dir}-latest` 再用 `${pack}-` 前缀解析版本 —— 与方案描述逐行对上。**属实**（注释「other six rows」需同步，见 S15） |
| 7 | 26 个测试把包根当仓库根 | `path.join((ROOT\|__dirname,'..'), 'apps'\|'packages'\|'.github'\|'docs')` 分类统计 | 并集 **26**，其中经 `ROOT` 8 个、内联 18 个。**总数属实**，6/20 拆分错（S1） |
| 8 | 这些对账会**静默 skip** 而不是红 | 读 `test/lockfile-sync.test.cjs:35`、`test/mobile-routes.test.cjs:33-39` | `const MONOREPO = fs.existsSync(path.join(ROOT,'apps','mobile','package.json'))`；`const NO_APP = !fs.existsSync(APP_SOURCE)` + `SKIP_NO_APP = NO_APP && '…跳过跨仓对账'`。搬家后两者都变 false/true ⇒ 绿着跳过。**属实，且这是本轮最容易骗过验收的地方** |
| 9 | `react: 19.3.0` 与 `^19.3.1` 在 hoisted 下会产生两份 | `/tmp/rv`：`pnpm-workspace.yaml`（`apps/*`,`packages/*`, hoisted, autoInstallPeers:false）+ mobile 精确 19.3.0 + packages/x `^19.3.1`，`pnpm install --ignore-scripts` | `node_modules/react = 19.3.0`、`packages/x/node_modules/react = 19.3.1` ⇒ **两份**，与方案结论一致。**属实** |
| 10 | eslint 8.57.1（App）与 10.17.0（根）会分层，`--filter` 拿到的仍是 8.x | `/tmp/eslinttest` 同法装 `eslint@10.17.0` + `apps/mobile` `eslint@8.57.1` | 根 `10.17.0`、`apps/mobile/node_modules/eslint 8.57.1`、`apps/mobile/node_modules/.bin/eslint` 存在、`pnpm --filter mobile exec eslint --version` → `v8.57.1`。方案「不需要 `publicHoistPattern`、只需要 C7 验收」成立。**属实** |
| 11 | parity 门禁 = 76 条：57/3/16 | `cd dsh-mobile-plugin && node apps/mobile/scripts/check-parity.cjs` | 「功能对比条目 76：已实现 57 / 部分 3 / 未实现 16；覆盖基线章节 16 个」。**属实** |
| 12 | `check-workspace-protocol` 只扫 `packages/*` 一层，且只查运行时三字段 | 读 `tools/check-workspace-protocol.mjs:8-31` + 实跑 | `workspace protocol check ok: 7 packages`；`fs.readdirSync(PACKAGES)` 非递归、字段只 `dependencies/peerDependencies/optionalDependencies`。4 个共享包的 `package.json` 我逐个看过：**没有一个 `workspace:`**（`@noble/*` 是 registry 版本），所以搬进 `packages/` 不会红。**属实** |
| 13 | 4 个共享包今天只缺 `engines.dsh`，`engines.node` 已能过 | 读 4 个 `package.json` + `semver.satisfies('24.22.3'/'26.13.1', '>=18' / '>=20.19')` | `>=18`、`>=20.19` 都接受 24.22.3 与 26.13.1 ⇒ 只需补 `engines.dsh`。**属实** |
| 14 | Nx 允许在项目级覆盖 `namedInputs`（§3.4/§5.3 的手法） | `node -e "require('./node_modules/nx/schemas/project-schema.json').properties"` | `name, root, sourceRoot, projectType, generators, namedInputs, targets, tags, …` ⇒ `namedInputs` 是合法的 project 级字段。**手法成立** |
| 15 | `lib/remote/tunnel-helper.cjs` 的开发期回退会失效、且失败模式是落到 `resolveBinary()` | 读 `lib/remote/tunnel-helper.cjs:19-35` | 先查 `packageRoot/native/<platform>/<name>`（`packageRoot = __dirname/../..`，搬家后仍对）、再查 `root/tailcat-host/runtime-version.json`（`root = __dirname/../../..`，搬家后 = `packages/` ⇒ 失效）、最后 `return (options.fallback \|\| resolveBinary)()`。**取舍 B 的判断成立**（但 `reload-dev.mjs` 那半句不成立，见 S14） |
| 16 | 分片与 pass/fail/skipped 断言可重放 | `node scripts/run-tests.mjs test/panel-skip.test.cjs`；读 `scripts/run-tests.mjs:1-56` | 输出含 `ℹ tests 9 / ℹ pass 9 / ℹ fail 0 / ℹ skipped 0`；`--shard <i/n>` 已实现且「各片并集等于全量，e2e/facade 只在第 1 片」。**B1/B2 的验收形式可执行** |
| 17 | `.gitattributes` 的 CRLF 风险只有 1 个文件 | `git ls-files --eol \| grep -c i/crlf` | `1`（`apps/mobile/android/gradlew.bat`）。**属实** |
| 18 | 两个仓库都是脏的：460 staged / 513 unstaged / 134 untracked；79 文件改删 | `git status --porcelain \| awk '{print $1}' \| sort \| uniq -c`（两仓）+ `git diff --cached --shortstat` / `git diff --shortstat` | 移动侧 `283R 221M 195D 134?? 95RM 39RD 2AM 2A`，`460 files +1189/−23198`、`513 files +22714/−85918`；monorepo `17?? 18D 61M`，`git diff --shortstat` = `79 files changed, 8357(+), 6699(-)`。**全部属实** |

另外复核了两条「方案说它自己核过、但我认为结论对、依据不足」的：

- **`git subtree` 不可行**（§3.7）：我认可它的结论，但它的论证里有一条是我**没能用命令验证**的——「`git subtree split --prefix` 只对已存在的子目录有历史意义」。这条是 Git 的语义推理，不是实测；方案把它和实测混排在同一节。建议把该节拆成「实测（工作树未提交量、1433 文件）」与「推理（subtree 不能按文件分发历史）」两段，别让推理沾实测的可信度。真正的硬理由是第 3 条（460+513+134 未提交），这条是实测。
- **`pnpm-workspace.yaml` 必须全仓 `nodeLinker`**（§3.2）：我只能核到「本机 pnpm 12.16.1 的行为与方案描述一致」（`pnpm config get node-linker` 这条我没在仓库里跑，避免动 `.npmrc`/config）。这条建议保留，但在方案里标成「依据 pnpm 文档 + /tmp 实验，未在两仓实跑」。

---

## 4. 方案漏掉的硬约束 / 步骤（清单）

1. **第 9 条 workflow** `extension-registry-scan.yml`（见 D4）。
2. **`workflow_run` 的工作流名绑定**（见 D5）。
3. **3 个 secret**：`SHIYAN_DEPLOY_KEY`、`SHIYAN_HOST`、`NPM_TOKEN`（见 D6，`AGENTS.md` 规则 6）。
4. **npm 包所有权与版本下限**（见 D3）——这条在 `AGENTS.md` 规则 6 的射程里，但方案只写了「secret 不会自动带过来」。
5. **`tools/project.json` 的 `eslint packages` 是位置参数**（见 S7）——扩 glob 不扩命令，`apps/**` 永远不会被 lint。
6. **`nx.json` 的 `namedInputs.workspaceBoundaries` 不含 `apps/**`**：它被 `workspace-tools:boundaries` 与 `dsh-compat` 当 `inputs` 用（`tools/project.json:19,24`），加 `apps/*` 的项目后，改 `apps/**` 不会让这两条门禁的缓存失效。
7. **`.gitignore` 的 6 条没合并**（见 S8）；注意 rsync 会把 `apps/mobile/.gitignore` 带进来，这是「不搬 `.gitignore`」策略的例外，方案没意识到。
8. **`docs/` 会存两份**（见 D2）。
9. **旧仓 `publish.yml` 的 `repository.url` 前置**（见 D7）。
10. **`verify:all` 对没有 target 的项目静默跳过**（见 S5）：加包之后「全绿」这个说法本身需要重新定义。
11. **`apps/mobile` 的 `engines.node` 是 `>= 22.11.0`**（`apps/mobile/package.json`），与根 `^24.22.3 || >=26.13.1` 不一致。方案在 S9 里记了一笔并判「不阻断」，我同意；但要补一句「`pnpm` 不会因此报错」的依据，否则执行者会以为要一起改。
12. **`dsh-mobile-credentials/package.json` 对两个门禁都不可见**（方案 S6 已记）：补一条盲区兜底——建议在宿主 `pack-check` 里断言它的 `files`/`engines` 形状，否则内嵌包的清单坏了没人守。

---

## 5. 对方案自认的 3 个弱点 + `type:app` 的逐条判定

**① `lib/remote/tunnel-helper.cjs` 开发期回退失效（§2.1 取舍 B）→ 判定：不必修，但表述要改。**

代码顺序已核实（事实表第 15 行）：`packageRoot/native/...` 分支搬后仍对，只有 `root/tailcat-host` 那条开发期分支失效，失败模式是落到 `resolveBinary()`。这是可接受的已知偏差，方案把它排除在迁移之外是对的。**但同一段里「热重载链路完全不受影响」必须改**（S14）：`reload-dev.mjs:513/518` 走的是 `PLUGIN_ROOT/apps/panel`，搬后会抛，必须并进 D1 的清单。

**② archify 的 react 降到 19.3.0 没跑 vitest（§11 实验 2）→ 判定：修法正确，证据必须补。**

我复现了「两份 react」（事实表第 9 行），所以「range 必须完全一致、光加 `overrides` 不够」的结论成立。但 `packages/dsh-archify-projects/tests/component/page.test.tsx` 与 `tests/support/setup.ts` 确实 import react（我 grep 到了），改 devDep 版本后必须补一次 `pnpm nx run dsh-archify-projects:test`（jsdom 组件测试）的全绿证据，并写进阶段 5 的退出条件；否则这就是「改了依赖但没证明」，下一环必然退回。

**③ `release.yml` 的 job 级 `if:` 会留一个 skipped run（§3.6）→ 判定：可接受，但要写成可断言的形式。**

`on.push.tags: ['*-v*']` + `jobs.release.if: !startsWith(github.ref_name,'mobile-app-')` 的结果是：每次 APK 发版都多一条「0 job / skipped」的 run。这不算错，但要求：a) 在 PR 描述里写明这条噪音；b) 阶段 6 的验收里加一条「推 `mobile-app-v*` 后，`release` workflow 的结论是 skipped 而不是 failed」；c) 注意 `mobile-app-` 这个前缀与 `<目录>-v*` 命名空间的冲突——将来若有目录名以 `mobile-app-` 开头会被守卫误伤，注释里要写。

**④ `type:app` 声明了但 lint glob 没扩（§3.4 / Y2 / Y7）→ 判定：必须修，且不能只修一半。**

见 S7：真正让约束失效的不是 glob，而是 `tools/project.json` 里那句 `eslint packages`（位置参数）。当前形态（加 tag + 加 constraint + 不扩 glob + 不改命令）连「声明」都读不到，是负资产：以后有人看到 `depConstraints` 里写着 `type:app` 会以为 App 的依赖被守住了。要求二选一：① 同时改 glob 与 `eslint packages apps`，并把 RN lint 的风险写进 Y2 的代价栏；② 按方案自己给的退路「只加 tags、不动 `tools/`」，把 Y7 从「声明了未生效」改成「不声明」。**不能停在中间。**

---

## 6. 「价值 / 依据 / 没动的东西 / 疑似问题」四节是否齐、有没有把诊断当价值

- **依据**：齐，且质量是这份方案最强的地方 —— 大量 `文件:行` 引用我都逐条核过，绝大多数准确（少数行号漂 3–5 行，如 `tunnel-helper.cjs` 方案写 28-31、实际 19-35；`eslint.boundaries.config.mjs` 的 `ignores` 方案写第 8 行、实际第 6-14 行）。§11 的两条 `/tmp` 实验我用 pnpm 12.16.1 独立复现，结论一致。
- **没动的东西**（§9）：齐，且对 `reverse/`、`P2`、`build/`、`app-scope.md` 的判断与我实测的体量/引用一致。缺 1 条：本评审的 S8（`.gitignore`）与 S9（rsync 搬 3.4G）属于「动了的代价」，不该只写在 §0.4。
- **疑似问题**（§10，12 条）：齐，S2（测试基线四个数字互不相同）、S3（本机 `node_modules` 是混的、不能当证据）、S4（`*-v*` 贪婪）三条我都独立复核为真。**漏了 3 条**：npm 包所有权与线上版本（D3）、第 9 条 workflow（D4）、`workflow_run` 名字绑定（D5）。
- **价值**：**部分成立，但有一处把诊断当价值**。§0.1 的四条「现在要付的代价」里，第 1 条（改一条移动路由要动四处、跨仓对账会自己 skip）是**可验证的真实成本**（我跑了 `mobile-routes.test.cjs:33-39` 的 skip 逻辑，属实）；第 2、3、4 条更多是「两仓并行的心智负担」这类诊断，不属于「下一件事会变快在哪」。更实质的问题是：**用户目标（APK 承载所有插件）本轮不交付**，被放在 §7.2 才说（见 S13）。价值节应当先声明这一点，再讲「本轮买到的是位置与边界」，否则读者会按「目标已达成」去验收。

---

## 7. planner 必须重写的节（按优先级）

1. **§3.10 全表**（A 组 4 行、B 组 12 行）+ **阶段 4.2** + **§12 的行数**：这是唯一硬错，其他都可以算「不完备」。
2. **阶段 4.1 与 4.4**：把「哪些 docs 进包、哪些进 `docs/mobile/`」写成唯一一份清单，并修掉 rsync 的 exclude。
3. **§3.6 → §7.5 的凭据与 workflow 拓扑**：补第 9 条 workflow、`workflow_run` 名字、3 个 secret、npm 所有权与版本下限。
4. **阶段 3.2 与阶段 7 的次序**：`repository.url` 后置。
5. **§6 验收**：A5 改成列名断言、B6/B7/B8/B10 的前提重写、A4 的 315 降级、S4 的 grep 冲突。
6. **§2.1 / §3.5 的「热重载不受影响」**与 **§2/§1.3/阶段 4.1 的文件计数**：改成实测值。

---

## 8. 第二轮定向复核（D1–D7 闭环）

> 范围：只核 D1–D7 闭环、3 处部分不采纳、planner 自报的未闭环点、以及「阶段 0–2 会不会跑不通」。不重评方向，不新增应修清单。
> 复核对象：`docs/plan/merge-mobile-plugin.md` @ 1420 行（含 §0.0 / §3.10 重写 / §3.11 / §6.5 / §13）。
> 实验环境：在 `/tmp/mg2` 按新 §4.1 的 rsync 参数重建合并布局（宿主 → `packages/dsh-mobile-plugin/`，兄弟包 → `packages/{protocol,remote-engine,test-fixtures,devtools}`，apps → `apps/{mobile,panel}`，`pnpm-workspace.yaml` 在 `/tmp/mg2`，`node_modules/@dsh-mobile/*` 指向**副本内**的包，`typescript`/`@noble` 软链到源仓），两仓仍零改动（`git diff --shortstat` 保持 `79 files changed`）。

### 结论：**有条件通过**

D2 / D4 / D5 / D6 / D7 **闭环**，D1 的 A 组（含 A′）、B-2 组、C 组、D 组 **闭环**，S1 / S7 两处「不采纳」**成立**（S1 是我错、planner 对）。剩 **3 条未闭环**，都落在 D1 的 `check-docs` 一行与 D3 的一处残余上，且**都不影响阶段 0–2**。

### 8.1 未闭环条目（3 条）

**N1 · `check-docs` 的修法在 §3.10-B2 里写少了 3 处，按表改会得到「绿但只校验 1 个文档」**

- 位置：`merge-mobile-plugin.md:705`（B-2 表 check-docs 行只写 `:146,177`）、`:1193`（§6.5 修后记录）。
- 证据：`check-docs.mjs` 决定「验哪些文件、按哪个根解链接」的是四处，不是两处：

```
$ grep -n "PLUGIN\|path.join(ROOT" /tmp/mg2/packages/dsh-mobile-plugin/scripts/check-docs.mjs | sed -n '1,12p'
22: PLUGIN = path.resolve(...)          ← 我按表加的两个常量
23: ROOT   = repoPaths().root
81: const baseDir = path.dirname(path.join(ROOT, file));   ← ① 链接基准仍按 ROOT
104: const relative = path.relative(ROOT, abs)...            ← ②
189: for (const file of coreFiles) { const abs = path.join(ROOT, file);  ← ③ 逐文件基准
190:   if (!fs.existsSync(abs)) continue;                     ← ④ 取不到就静默丢
```

只按 B-2 表改 `146,177`（我实际连 122/123/169/172 一起改了）后跑出来是：

```
$ cd /tmp/mg2/packages/dsh-mobile-plugin && node scripts/check-docs.mjs
  核心 Markdown：1 个
  相对链接：检查 13 条
  parity 证据：功能对比条目 76：已实现 57 / 部分 3 / 未实现 16
✔ 文档校验通过          [exit 0]
```

`24` 个核心文档只剩 `apps/mobile/README.md` 一个被校验，其余 23 个被第 190 行的 `continue` **静默丢掉**，而验收 B6 只要求 `exit 0` ⇒ 这条路会被判绿。把基准按文件传进去（`file.startsWith('apps/') ? ROOT : PLUGIN`，并把 `baseRoot` 透传到 `checkFileLinks` 的 81/104 行）后才是真绿：

```
$ cd /tmp/mg2/packages/dsh-mobile-plugin && node scripts/check-docs.mjs
  核心 Markdown：23 个
  相对链接：检查 57 条（忽略 … 48 条）
✔ 文档校验通过          [exit 0]
```

- 要求：B-2 表那一行改成「`:81,104,146,177,189` + 把 base 透传进 `checkFileLinks`」，并在 §6.2 B6 加一条**断言条数**（`核心 Markdown：23`、`相对链接：57`），否则 B6 的 `exit 0` 挡不住这一类静默降级 —— 这正是 B10 已经在防的同一个毛病（`check-api-contract` 的「未检查（app 缺失）」）。

**N2 · §6.5 的 check-docs 记录自相矛盾、且两个数都对不上**

- 位置：`:1193`（`核心 Markdown：22 个` / `相对链接：检查 44 条` / `✔ 文档校验通过`）。
- 证据：`22` 只在**把 `monorepo-maintenance-plan.md` 排除出包**时出现，而那个状态 `check-docs` 必红 —— 我按 D2 的做法把该文档移走复现：

```
$ cd /tmp/mg2/packages/dsh-mobile-plugin && mv docs/monorepo-maintenance-plan.md /tmp/x && node scripts/check-docs.mjs
  核心 Markdown：22 个
  相对链接：检查 56 条
文档校验失败（1 项）：
  - README.md: 相对链接目标不存在 → docs/monorepo-maintenance-plan.md     [exit 1]
```

即：`22 个` 属于「文档不在包内」的状态，`✔ 通过` 属于「文档在包内」的状态，两者不能同时成立；而「文档在包内」的真值是 `23 个 / 57 条`（见 N1）。`44` 这个数我三种状态都没跑出来（旧布局 22 文件时是 44？`/` 拷贝里没复现）。
- 要求：§6.5 那行的数字换成 `23 / 57`，或直接删掉数字只留「exit 0 + 与 N1 的断言条数一致」。D2 的判定本身不受影响（见 8.2）。

**N3 · D3 的 15 条改名清单少一处待定性：`loadProfile` / `loadOverlayPatches` 的第一个参数是不是包身份**

- 位置：`:801-802`（清单第 6、7 条）。
- 证据：`host.js` 里有 4 处把包名传给外部函数，方案只处置了其中 2 处（`dropBareNameSelfMounts`、`installedDir`）：

```
$ grep -n "BIN_NAME" host.js | sed -n '1,8p'
56: const BIN_NAME = 'dsh-mobile-plugin'
81:   const profile = loadProfile(BIN_NAME, PROFILE_NAME, INSTALL_ANCHOR, home, …)
100:  const installedDir = join(profileDir, 'node_modules', BIN_NAME)      ← 方案已改（#7）
102:  const selfPatches = loadOverlayPatches(BIN_NAME, join(PACKAGE_DIR,'cordis.patch.yml'))
229:  ...dropBareNameSelfMounts(selfPatches, BIN_NAME),                    ← 方案已改（#6）
247:  ...dropInsertRows(loadOverlayPatches(BIN_NAME, …cordis.mobile-host.yml), …)

$ ls node_modules/@deepseek-ai/dsh-app-boot
ls: 无法访问 'node_modules/@deepseek-ai/dsh-app-boot': 没有那个文件或目录
```

`loadProfile`/`loadOverlayPatches` 来自 `@deepseek-ai/dsh-app-boot`，本机未安装，**无法从本仓判定这两个函数拿第一个参数当「展示名/profile 名」还是「包身份」**。我核实过的两个面都是真的：`lib/host-patches.cjs:25` 的 `row.name === binName`（拿错值会摘不掉那行 ⇒ 整棵插件树加载失败）、`host.js:100` 的 `installedDir`（scoped 包装在 `node_modules/@xirizhi/` 下 ⇒ `selfInstalled=false` ⇒ 挂 `lib/impl.js`、丢自更新外壳）。
- 要求：阶段 7 改名后加一条**必须先跑**的验证：在装了 DSH 的机器上 `grep -n "export function loadProfile\|export function loadOverlayPatches" -A15 <dsh>/node_modules/@deepseek-ai/dsh-app-boot/**/*.js`，确认首参用途；若其中任一按包身份解析，把 `BIN_NAME` 的拆分从 2 处扩到 3–4 处。这条属于「低概率、高代价」，写进 §10 即可，不必改正文。

### 8.2 D1–D7 逐条结论（含我复跑的输出）

| 条目 | 判定 | 我的证据（命令 → 输出） |
| --- | --- | --- |
| **D1** A 组 / A′ | **闭环** | A 组 4 行齐全（`:663-666` 含 `gen-e2ee-vectors.cjs:19` 与 `:91`）。A′ 的换根发现在副本里实跑：`node scripts/gen-e2ee-vectors.cjs` → `wrote /tmp/mg2/packages/protocol/vectors/e2ee-vectors.json`，`ls -l` = **2465 字节**，与提交物一致；`check-vectors` 的 tmp 路径也仍绿（它把生成器拷进 `tmp/scripts/`，A′ 的 `findVectorsRoot` 在 tmp 里命中 `tmp/packages/protocol/src/e2ee.js`） |
| **D1** B-2 组 5 个脚本 | **闭环** | 修前 5 红、修后 5 绿，我逐条复现：`check-vectors` → `✘ 缺少协议 E2EE 真源…` ／ 修后 `✔ …2465 字节`；`sync-route-table` → `✘ 缺少协议路由表…` ／ 修后 `215 条：guarded 213 / anonymous 2；源：packages/dsh-mobile-plugin/lib/routes/mobile-api.js；目标：packages/protocol/src/routes.js`；`sync-protocol-e2ee` → `✘ 不一致（lib/shared/e2ee.js）` ／ 修后 `✔ 一致（…packages/dsh-mobile-plugin/lib/shared/e2ee.js、packages/remote-engine/shared/e2ee.cjs）`；`check-api-contract` → `App client.ts 路径：未检查（app 缺失）` + `✘ 缺少协议路由表` ／ 修后 `112 条字面量 + 0 条模板` + `✔ 严重项 0`；`check-docs` → 见 N1/N2（这是唯一没干净闭环的） |
| **D1** C 组 `root === pluginRoot` | **闭环** | 副本里未修：`root= /tmp/mg2  pluginRoot= /tmp/mg2  differ? false`（与方案 `:714` 一致）；加 `packages/dsh-mobile-plugin` 候选后：`root= /tmp/mg2  pluginRoot= /tmp/mg2/packages/dsh-mobile-plugin  differ? true`。B11 这条断言可执行 |
| **D1** D 组 27 个测试 | **闭环（并纠正了我上一轮的结论）** | `remote-route-policy.test.cjs:16-20` 用的是 `path.resolve(__dirname,'..','apps'|'packages',…)`，我上一轮只 grep 了 `path.join` 所以少了它。按 `path.join\|path.resolve` 两种写法重数：A 组 8（e2ee-protocol-sync / feedback / lockfile-sync / mobile-routes / panel-feedback / panel-network-page / panel-skip / panel-update-version）、B 组 19（含 remote-route-policy）、并集 **27** ⇒ 方案 `:721-735` 的 8+19 正确 |
| **D2** docs 反向处置 | **闭环（方向对）** | 「排除出包会让 check-docs 红」我复现了（见 N2 的命令：`- README.md: 相对链接目标不存在 → docs/monorepo-maintenance-plan.md`，exit 1）。「文档留包内不会让 `findRepoRoot` 提前停在包根」也实测成立：文档在包内时 `repoPaths()` 给出 `root = /tmp/mg2`（不是包根），因为 `findRepoRoot` 从 **devtools 模块**位置向上走，压根不进宿主包。§4.1 删掉 `--exclude docs` 与第 ⑤ 条 rsync 后，pack 仍是 `371 371 IDENTICAL`（上一轮已验证该 rsync 参数不改变产物）。**唯一瑕疵是引用**：方案说「`README.md:26,210`、`EN-README.md:28`、`CONTRIBUTING.md:3` 都链到它」，我 grep 只有 `README.md:210` 与 `CONTRIBUTING.md:3`（另两行是 App 范围的引用块）；且 `CONTRIBUTING.md` 不在 `check-docs` 的 coreFiles 里，所以红只有 README 一条（见 N2） |
| **D3** 改名 B 支 | **闭环（除 N3）** | `npm view dsh-mobile-plugin` → `0.5.207 / wnluo`；`npm view @xirizhi/dsh-leftpanel version` → `0.1.4`（scope 真实存在）；`npm view @xirizhi/dsh-mobile-plugin` → 404（名字空闲）⇒ 方案 `:783-789` 三条依据全属实。清单第 6/7 两条我按代码核过：`lib/host-patches.cjs:25` `row.name === binName`、`host.js:100` `installedDir = join(profileDir,'node_modules',BIN_NAME)` + `selfInstalled = existsSync(join(installedDir,'package.json'))`，scoped 包名下必假 ⇒ 挂 `lib/impl.js`、丢自更新外壳，**方案描述的后果准确** |
| **D4** 第 9 条 workflow | **闭环** | `:516` 表第 2 行写了 `extension-registry-scan.yml`：搬入、前缀 `packages/dsh-mobile-plugin/extension-registry/`、`scan-result.json` 改 `$RUNNER_TEMP/`；阶段 6.5 与 §6.1 同步 |
| **D5** `workflow_run` 名字 | **闭环** | `:509`/`:531-535` 写明按 name 绑定、改 `['verify']`，并给了 PR 级验证（`gh run list --workflow=extension-registry-label.yml`）；R12 单列 |
| **D6** 7 个 secret | **闭环** | `:1049-1057` 表 7 行（`NPM_TOKEN` + 4 个 `ANDROID_RELEASE_*` + `SHIYAN_DEPLOY_KEY` + `SHIYAN_HOST`），并对「本机只能证明 workflow 引用了它、不能证明旧仓真配了」做了诚实声明；R3 同步 |
| **D7** `repository.url` 后置 | **闭环** | 阶段 3.2 现写「**只动 3 项**，`repository.url` 留到阶段 7」，并引 `publish.yml:17-22` 作依据；阶段 7.2 与之同一步，另外补了一条我没提的正确约束（不要在旧仓改 `name`，否则旧仓 `v*` 标签会去发新包名） |

### 8.3 三处「部分不采纳」的判定

1. **S1（我错，planner 对）——成立。** 见 8.2 D1-D 组：`remote-route-policy.test.cjs` 用 `path.resolve` 而非 `path.join`，我的 grep 漏了它；8+19=27 才对，阶段 2 的 27 与「13–39 个文件」的估算都跟着成立。
2. **D2 反向（不 exclude docs、不建 `docs/mobile/`）——成立，且比我的建议好。** 我只盯着 `findRepoRoot` 那条地雷，没算「README 链到该文档」的机会成本；实测两条都站在 planner 这边（排除 → check-docs 红；留包内 → `root` 仍是 `/tmp/mg2`，地雷并未引爆）。我上一轮 D2 的要求「4.1 加 `--exclude docs/monorepo-maintenance-plan.md`」应作废，改由 N1/N2 的条数断言替代。
3. **S7 选项②（只加 tags、`tools/` 一行不改、删掉 `type:app` 声明）——成立。** `:439` 明确选②，`:1106` Y7 改成「不声明」，`:1305` S17 把「App 的依赖方向没有机器约束」记成已知缺口，`:1275` §9 写「`tools/eslint.boundaries.config.mjs`、`tools/project.json` 一行不改」。全文再无「声明了 type:app 却未生效」的表述（`grep -n type:app` 只剩上述 4 处「不做」的说明）。

### 8.4 planner 自报未闭环点的判定（挑 4 个）

- **`verify` / `pack-check` 的数量是理论值 → 可接受。** 基线我实测：`nx show projects` = **8**、`--with-target verify` = **7**、`--with-target pack-check` = **7**，与 §6.1「当前基线」逐字一致；整合后 13 / 8 的算术成立（7 + 宿主 + 4 共享 + `apps/mobile` = 13；panel 只有 `typecheck`；pack-check = 7 + 宿主 = 8）。A5 已改成「列名断言 + 允许 `nx show projects --with-target` 实测」，这条不再是隐患。
- **`@xirizhi` scope 写权限只能人确认 → 可接受。** 我能证的都证了（scope 有包、新名 404）；写权限本质上是人的凭据问题，方案已写明由人配 `NPM_TOKEN`。
- **archify react 降到 19.3.0 未跑 vitest → 已从「未闭环」变成「排进阶段 5.4」。** `:992-994` 给了 `pnpm nx run dsh-archify-projects:test`，C10 与 Y8 都挂了它。判定：**必须按阶段 5 的退出条件执行**，不是「以后再补」；只要它没跑绿，阶段 5 不许关。
- **`apps/mobile` 的 `engines.node >= 22.11.0` 与根不一致「那句是推理」→ 这条不是推理，可判定。** `tools/check-dsh-compat.mjs:107-112` 是 `fs.readdirSync(PACKAGES)` 一层 + 只看 `packages/*/package.json`，`apps/mobile` 根本不进门禁 ⇒ 「不一致但不阻断」**成立**（剩下的只是清单整洁问题）。
- 我另外补一条 planner 没列的：**N3**（`loadProfile` / `loadOverlayPatches` 首参语义），属同级别残余，但只在阶段 7 生效。

### 8.5 「阶段 0–2 跑不通的硬错」：**没有**

逐条查过：阶段 1 的 12 个消费者（B-1 7 + B-2 5）覆盖了我原报告找出的全部漏项，每步都给了可跑的 `--check`；阶段 2 的 27 个测试分组与实测一致；阶段 0 已按用户拍板写成「按主题拆提交、不 push、先出 diff 摘要」，`P2` 写成「不迁移、不删除」。N1/N2 的后果都在**阶段 4 之后**才显形（旧布局下 `root === 包根`，改法行为保持，阶段 1 的「输出逐字相同」门禁挡不住也不会误伤）。所以：阶段 0–2 可以开工；N1 必须在阶段 4 之前补进 §3.10-B2 与 B6，否则阶段 4 会拿到一个「绿但只校验 1 个文档」的 check-docs。
