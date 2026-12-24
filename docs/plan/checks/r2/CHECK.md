总判断：通过（R2/R3 的验收项在隔离环境里独立复跑全部可复现；无阻塞项，附 4 条非阻塞观察）

# M3 · R2 + R3 检查报告（检查子代理）

检查对象：`/home/xirizhi/work/worktrees/dsh-plugins/r2`，分支 `wp/r2`，HEAD `c975597`
（实现提交 `9d790ad`，哈希补记 `c975597`）。我没有写过被检查的代码。
我的工作根：`/home/xirizhi/work/tmp/2026-12-23/chk-r2/`；没有向任何工作树提交/写入，主工作区
`~/Projects/dsh-plugins` 仍是用户那 21 处未提交改动（复核前后都是 21）。

## 0. 复跑方式

- 全部写落在 `chk-r2/`：隔离 `DSH_HOME`/`HOME` 在 `chk-r2/iso/...`（脚本开头无条件 export，非隔离即拒绝）；
  端口只用 **13250–13255**；K13/演练的临时目录都在 `chk-r2/iso` 下，跑完删除。
- 迁移演练、发布演练、K13、check-isolated 都独立复跑，没有复用开发粘贴的日志。
- 完整重跑脚本：`out/check/run-check.sh`（从零删临时目录开始）；最后运行输出见第 5 节。

## 1. 逐条探测结论（一行一条）

1. **迁移文档准确性与可执行性**：通过。旧八包名/旧行 id 与 `main` 的 `packages/*/{package.json,cordis.patch.yml}` 逐条对上；
   新八行 id 与生成的 `dsh-harness/cordis.patch.yml` 一致；冻结数据路径/localStorage 键与 `tools/contract-guard/identifiers.json` 一致；
   `disableRows`、`~/.horon`、`horon-src` 不进包、Release 标签/资产命名都与现役一致；文档命令按原样可执行。
2. **迁移演练真假（32 PASS）+ 独立反向**：通过。旧八包确实从 `main` 用 `git archive` 解出（抽样 3 个文件与 `main` 逐字节相同）、
   旧 DSH 真起来并读到种子数据；卸旧→改补丁→装 tarball→新 DSH 12 页/8 行/6 模块，D1–D6 全是真实 HTTP/文件断言；
   我**没有用**开发的 `--reverse left-panel`，自己把 `left-panel.json` 挪走 → D1 口径红，还原 → 绿。回退路径实测 12/12 可回去。
3. **发布演练真假（46 PASS）+ 不连真 GitHub**：通过。A 的依赖 spec 就是 Release URL（不是本地 tarball 路径），K13 用同一 URL 装发布态
   17 passed；B 的 mock API/资产都在 127.0.0.1，真下载桩 tarball 装成 0.2.0，重启后 installedVersion/health 0.2.0；500/资产版本坏/404
   都不崩且失败后仍是 0.1.0。演练日志里没有任何 `api.github.com`/`github.com` 请求痕迹。
4. **`installFailureOf` 修复**：通过。改动最小（新增一个纯函数 + 一处调用）；在副本里换回 `9d790ad^` 的 `updater.ts`，
   新回归测试红；换回 HEAD 绿；`modules/distribution` 全套 50 tests / 0 fail / 0 skipped / 0 todo。
5. **K13 改动**：通过。`K13_PACKAGE_SOURCE` 空值返回 null（默认行为不变），URL 原样使用，绝对路径 tarball 校验存在，
   相对路径/不存在 tarball 抛错；tarball 与 URL 两条分支各跑一遍 K13 都是 17 passed；K13 README/兼容文档已同步。
6. **全量门禁与基线口径**：通过。`agent:verify` 7/7、9 包 **1199**（mod-distribution 49→50）；9 包 verify 全绿（fresh，cache skipped）；
   `manifest:check`/`build`/`inventory:check`/eslint×2/`deps`/设计三件/`tools:test`/`contract-guard` 41/0/`check-isolated` 60 PASS/K13 默认 17 passed 全 exit 0。
7. **地界与残留**：通过。`git status --porcelain` 0；无 release 标签、`wp/r2` 无 upstream（没 push）；主工作区 21 处未提交改动未动；
   端口 13250–13255 空、无演练/桩进程、临时目录已清；没有读写 `~/.dsh`/`~/.horon`。

## 2. 复跑与证据（按探测）

### 2.1 迁移文档准确性与可执行性

**旧八包名 / 旧行 id / 新行 id 对照**（`git show main:packages/<dir>/…` 与模块清单逐条核）：

```
dsh-cockpit            name=dsh-cockpit                         old row id=dsh-cockpit
dsh-leftpanel          name=@xirizhi/dsh-leftpanel              old row id=left-panel
dsh-design-system      name=dsh-design-system                   old row id=dsh-design-system
dsh-context-domains    name=dsh-context-domains                 old row id=context-domains
dsh-archify-projects   name=dsh-archify-projects                old row id=dsh-archify-projects（另有 preset 两行）
dsh-plugin-updater     name=@xirizhi/dsh-plugin-updater         old row id=dsh-plugin-updater
dsh-horon              name=dsh-horon                           old row id=dsh-horon
dsh-credentials-vw     name=@xirizhi/dsh-credentials-vaultwarden old row id=credentials-vaultwarden
```

文档表里 8 条映射与生成的 8 条新行（`dsh-harness` + `harness-shell/leftpanel/context/archify/distribution/memory/credentials`）一致；
`dsh-harness/cordis.patch.yml` 顶层确有 `- id: credentials / @deepseek-ai/dsh-credentials-local / disabled: true`（`disableRows` 自动关内置行）。
`identifiers.json` 的冻结值（`$DSH_HOME/left-panel.json`、`context-domains/`、`dsh-archify-projects/`、`~/.horon/`、
`state/credentials-vaultwarden/`、`.credentials.yaml`、`dsh-cockpit:active`、`dsh-leftpanel:*`、`dsh-design-system:design`、
`horon:theme`、`archify-*`）与文档第「数据在哪」两节逐条相同；`modules/context-domains` 的 `VERSION = 7` 与文档「v7」一致。
`DEFAULT_API_BASE = 'https://api.github.com'`（`modules/distribution/src/host/config.ts:19`）、
`release.yml` 只认 `dsh-harness-v*` 且资产是 `dsh-harness-<version>.tgz` + `dsh-harness.tgz` + `SHA256SUMS.txt`；
`build/release/dsh-harness-0.1.0.tgz` 里 `horon-src` 出现 0 次（与文档「不进发布包」一致）。
文档被根 `README.md`（3 处）、`AGENTS.md`、`packages/dsh-harness/README.md`、`skills/harness/SKILL.md`、
`docs/dsh-0.3-compat.md` 链接。

**可执行性**：`dsh plugin --profile web remove/add` 的真实形态由演练实际跑通（见 2.2/2.3）；本地 tarball 路径
`build/release/dsh-harness-0.1.0.tgz` 与 `pnpm -s release:pack` 对得上；回退命令由 2.2 的回退探测实测跑通。

### 2.2 迁移演练真假 + 独立反向

命令（我的隔离坐标，端口 13250）：

```
$ MIGRATION_DRILL_ISO_ROOT=.../chk-r2/iso/migration MIGRATION_DRILL_PORT=13250 \
  node tools/release/check-migration.mjs --keep-iso
== 1) 准备旧八包源码（main）并装进隔离 profile
PASS O1 旧八包全装齐（profile bundles 8 个 + dependencies 8 个、都是 link 本地源码） — bundles=10 deps=8
PASS O2 旧 /api/left-panel/state 200 且读到种子状态 — status=200
PASS O6 旧凭证服务 ready：legacy ref 迁移进 Vaultwarden … counts={"refs":1,"credentials":1,"records":3}
PASS O9 旧驾驶舱 10 页（旧八包的页面都在） — tabs=10
PASS M3 新包装上（profile 依赖是 tarball…） — dep=file:<repo>/build/release/dsh-harness-0.1.0.tgz version=0.1.0
PASS M5 8 行 ACTIVE + 6 个模块 — rows=8 modules=6
PASS M6 旧行 id 不再出现在注册表（旧八行已清） — rows=dsh-harness,harness-archify,harness-context,harness-credentials,harness-distribution,harness-memory,harness-shell,harness-leftpanel
PASS D1 旧数据：left-panel.json 原样读 — {"version":1,"hidden":["migration-demo-panel"],"collection":{"enabled":true,"selectedId":"cockpit"}}
PASS D2 旧数据：context-domains 技能预设仍生效 — presets=1
PASS D3 旧数据：archify 项目列表还在 — projects=1
PASS D4 旧数据：Horon 数据目录/数据库原样在（~/.horon/horon.db） — db=true
PASS D5 旧数据：凭证读得到 … backend=vaultwarden state=ready
PASS D6 旧文件都还在原路径（不搬数据）
PASS M9 驾驶舱 12 个标签与页面目录一致 — tabs=["设计系统","架构建模","Horon 记忆","Horon 图谱","Horon 配置","凭证库","Horon 维护","审核","解剖","技能","技能预设","插件更新"]
PASS M10 12 页逐个打开，运行期 key 逐条对得上
PASS M11 12 页 0 未预期 console error / 4xx/5xx / 网络失败（只放行 4 条 horon 503/404）
PASS M12 浏览器 localStorage 保留（horon:theme=dark，旧浏览器 profile 原样）
PASS M13 新 DSH 已停、端口释放 — port 13250
结果：32 PASS / 0 FAIL
```

补充人工抽检（保留的隔离目录里直接看文件）：

```
profile deps = { "dsh-harness": "file:.../build/release/dsh-harness-0.1.0.tgz" }，bundles 3 个
left-panel.json hidden=["migration-demo-panel"], collection.selectedId="cockpit"
context-domains/state.json version=7, skillPresets=["preset-migration"]
dsh-archify-projects/projects.json projects=[{"id":"proj-migration-1","name":"迁移演练项目",...}]
~/.horon/horon.db concepts=[{"name":"migration-demo","body":"migration drill memory row"}]
```

旧包来源抽检：`git show main:packages/<p>` 与隔离 `old-src/<p>` 对 `dsh-horon/package.json`、`dsh-cockpit/package.json`、
`dsh-leftpanel/cordis.patch.yml` 三个文件逐字节相同（`diff -q` 无输出）。

**独立反向（没有用开发的 `--reverse left-panel`）**：把迁移后新 profile 的 `left-panel.json` 自己挪走，起新 DSH 打
`/api/left-panel/state`，再还原；D1 的判据（hidden 含 seed + collection.selectedId=cockpit）必须跟着红/绿：

```
PASS 反向（自己挪走 left-panel.json）：删除后 D1 口径 红（预期）
PASS 还原后 D1 口径：绿（预期）
抽样（HTTP）：{"D2":true,"D3":true,"D5":true}
```

**回退路径实测**（文档「回退办法」）：在迁移演练保留目录的副本上执行 `remove dsh-harness` → 从 `old-src` 装回旧八包 →
用户层补丁改回旧行 → 起旧 DSH：

```
回退探测：12 PASS / 0 FAIL
PASS 回退 3：旧八包全部装回（退出码 0）
PASS 回退 5：旧 /api/left-panel/state 读到迁移前的种子值
PASS 回退 6/7：旧 /context-domains/api/presets、/dsh-archify-projects/projects 读到种子
PASS 回退 8：旧 /dsh-horon/_dsh/status 仍指向隔离 ~/.horon 且 horon.db 在
PASS 回退 11：旧驾驶舱 10 页回来了 — ["设计系统","架构建模","Horon 记忆","Horon 图谱","Horon 配置","凭证库","Horon 维护","技能","技能预设","插件更新"]
PASS 回退 12：旧 DSH 已停、端口释放 — port 13250
```

### 2.3 发布演练真假 + 不连真 GitHub

命令（端口 13251–13253）：

```
$ RELEASE_DRILL_ISO_ROOT=.../chk-r2/iso/release-drill \
  RELEASE_DRILL_PORT_A1=13251 RELEASE_DRILL_PORT_A2=13252 RELEASE_DRILL_PORT_B=13253 \
  node tools/release/check-release-drill.mjs --keep-iso
PASS A2 profile 依赖是 Release 地址（不是 link/本地路径） — http://127.0.0.1:<stub>/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.1.0/dsh-harness-0.1.0.tgz
PASS A4 安装版本 0.1.0
PASS A9 K13 整包页面测试退出码 0 — exit=0
PASS A10 K13 17 passed（12 页逐个打开 + 装配自洽 + 凭证页等） — passed=17
PASS B2 mock GitHub API 返回 500：状态仍 200（stale，不崩）
PASS B5 降级态更新请求干净失败（200 + ok:false + failed） — no GitHub Release tarball available for dsh-harness
PASS B9 资产版本号改坏：更新失败（ok:false + failed，报 expected/unexpected-package）
PASS B10 反向验证：版本号改坏后仍是 0.1.0、profile 依赖仍是 0.1.0 地址
PASS B12 资产 404：更新失败（ok:false + failed）
PASS B15 POST /api/plugin-updater/update 真下载桩 tarball 并装成 0.2.0 — status=200 result=updated to=0.2.0
PASS B16 安装目录版本 0.2.0
PASS B17 profile 依赖换成 0.2.0 资产地址
PASS B19 重启后 installedVersion = 0.2.0
PASS B22 版本路由 /context-domains/api/health 报 0.2.0
PASS B23 8 行 ACTIVE + 6 个模块（升级后装配完整） — rows=8 modules=6
PASS B25 驾驶舱 12 个标签与页面目录一致
PASS B29 更新链路走本地 mock GitHub API：请求里有 /repos/guicaiyue/dsh-plugins/releases — requests=35
PASS B30 下载走桩的 0.2.0 资产地址
结果：46 PASS / 0 FAIL
```

「按 Release 地址装」不是偷换成本地 tarball：`installFromReleaseUrl` 直接把 URL 交给
`dsh plugin --profile web add <url>`，A2 断言 profile 依赖**等于该 URL**；K13 侧同一 URL 交给
`K13_PACKAGE_SOURCE`，`start-dsh.mjs` 的 `installPackages` 在发布态下断言 `link === source` 或 `.tgz`
（若被偷换成 link 目录会抛错）。演练 B 的 profile 依赖与安装目录版本也由上面 B16/B17/B19 实测。

**不连真 GitHub**（我能查的地方）：

- 两个脚本的 `fetch` 目标只有 `${base}`（本地 127.0.0.1 桩）与 DSH 的 tokenUrl（127.0.0.1）；
  mock Releases 里的 `html_url: https://github.com/...` 只是 JSON 数据，没有代码去取它。
- 全部隔离目录的 `*.log` 里 `api.github.com` / `github.com/guicaiyue` 命中 **0 个文件**。
- 用例装配：发布演练 B 的 `apiBase` 指桩；迁移演练旧/新行都钉 `http://127.0.0.1:9`；K13 默认/发布态的用户层补丁都钉
  `apiBase: http://127.0.0.1:9`（`check-isolated` 同样钉）；B29/B30 说明 35 次请求都落在桩上。
- 唯一的「默认真 GitHub」场景：发布演练 A 的预检 DSH 没有 user patch（apiBase 默认 `https://api.github.com`），但它只打
  `/context-domains/api/health`，没有打开「插件更新」页/状态路由；updater 只在 `GET /api/plugin-updater/state`、
  `POST /api/plugin-updater/update` 或页面打开时 fetch（代码里没有启动即刷新）。产品默认真 GitHub 是文档写明的行为。

### 2.4 `installFailureOf` 修复

改动只有 `modules/distribution/src/host/updater.ts` 新增 `installFailureOf()` + 更新循环里一处 `throw`，加 1 条回归测试
（`modules/distribution/test/update-actions.test.mjs`，49→50）。反向（在 `chk-r2/copy` 副本里换回 `9d790ad^` 的 `updater.ts`）：

```
=== REVERSE (9d790ad^ updater.ts) ===
✖ updatePackage：installBundle 把拒绝折成结果（application: failed）时判失败，不报 updated（R3 演练 B 回归）
    expected: /install failed \(unexpected-package\): .*was expected/,
=== GREEN (HEAD updater.ts) ===
✔ updatePackage：installBundle 把拒绝折成结果（application: failed）时判失败，不报 updated（R3 演练 B 回归）
=== worktree full distribution suite ===
ℹ tests 50 / pass 50 / fail 0 / skipped 0 / todo 0
```

### 2.5 K13 改动

- `packageSource()`：`{}`/空串/空白 → `null`；`http(s)://…` → 原样；绝对路径 tarball 必须存在；相对路径/不存在路径抛错（实测见
  `evidence/package-source-parse.log`）。`K13_PACKAGE_SOURCE` 与 `K13_PACKAGE_OVERRIDE` 同时用会抛错。
- 默认（空）行为不变：K13 默认跑仍是 17 passed；`K13_PACKAGE_SOURCE=<tarball>` 跑也是 17 passed；
  Release URL 分支由发布演练 A 的 K13 17 passed 覆盖。发布态下 `pages.spec` 读 profile 里装好的
  `cordis.patch.yml`（`harnessStage = profile/node_modules/dsh-harness`），不是工作树副本。
- 测试装配新增 `harness-distribution` 的 `apiBase: http://127.0.0.1:9`（K13 和 check-isolated 同口径），
  `packages/dsh-harness/README.md`、`docs/dsh-0.3-compat.md`、`skills/harness/SKILL.md` 都已写明「产品默认仍是
  `https://api.github.com`」。

### 2.6 全量门禁与基线口径

`out/check/gates.sh`（fresh：`NX_SKIP_NX_CACHE=true`，9 包 verify 不用缓存）：

```
EXIT[verify-all]=0          # nx run-many -t verify --projects=<9 包>；Successfully ran target verify for 9 projects and 29 tasks
EXIT[manifest-check]=0      # harness-manifest:check ok（三份装配产物与模块清单一致）
EXIT[build]=0               # harness build ok：页面 12 个、require.async 12 处、模块资产 125 个文件
EXIT[inventory]=0           # inventory:check ok
EXIT[eslint-modules]=0      # eslint modules libs packages/dsh-harness
EXIT[eslint-tools]=0        # eslint tools/release tools/harness-manifest
EXIT[deps]=0
EXIT[design-lint]=0 / EXIT[design-baseline]=0 / EXIT[design-tokens]=0   # Token 审计通过
EXIT[contract-guard]=0      # contract-guard: 不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条
EXIT[tools-test]=0          # ℹ tests 22 / pass 22
EXIT[agent-verify]=0        # 摘要: 7/7 道门禁通过；9 个包 1199 个测试（fail=0, skipped=0）
                            # mod-distribution tests=50 · 基线 49，+1（基线可更新）；baseline 1198 → 实际 1199
```

`check-isolated`（端口 13255）：`结果：60 PASS / 0 FAIL`、`13255 端口已释放：true`、`残留进程（13255）：无`。
K13 默认（端口 13254）：`17 passed (2.1m)`、`[k13] 清理：DSH 与假 Vaultwarden 已停止；端口 13254 空闲；临时目录已删除`。
K13 tarball 分支：`17 passed`、退出码 0。

`mod-archify` 偶发红：我连续 fresh 跑 3 次（`--skip-nx-cache`），3/3 绿（每次 node --test 10 + vitest 230 = 240，fail 0）；
`modules/archify/test/` 里没有时间敏感断言（`tests/unit/shared.test.ts` 反而专门用固定 `now` 避免日期过期），
只有 `tests/component/page.test.tsx` 用 testing-library 的 `waitFor`（负载高时的潜在候选）；本轮没有复现，
且 `9d790ad` 未改 `modules/archify`，与合包无直接关系。

**非基线观察**：在这个工作树（目录名 `r2`）跑全项目 `nx run-many -t verify` 会红 1 条——
`packages/devtools/test/devtools.test.mjs` 的「从 packages/devtools/src 仍能向上找到仓库根…」断言
`paths.root.endsWith('dsh-plugins')`，而工作树根是 `.../dsh-plugins/r2`。该测试由 `a996d92`/`fcd2f74` 引入，
`9d790ad` 未改 `packages/devtools`；主工作区目录名就是 `dsh-plugins`，基线 9 包 verify 全绿。这是预存的目录名假设，
不是 R2/R3 的回归（详见 `evidence/gates-all-projects.log`、`evidence/all-projects-verify.log`）。

### 2.7 地界与残留

- `git status --porcelain | wc -l` = **0**（检查前后都是；gates/build 没有留下已跟踪改动）。
- `git status -sb`：`## wp/r2`（无 upstream）；`git branch -r` 无 `wp/r2`；`git tag --list 'dsh-harness-v*'` 空 → 没有 push/打标签。
- 主工作区 `/home/xirizhi/Projects/dsh-plugins` 的 `git status --porcelain | wc -l` = **21**（用户原有改动，未动）。
- 隔离目录/端口/进程：见第 5 节的 run-check 最后一次实际输出（residue 段）。

## 3. 发现的非阻塞问题（观察，不影响本轮验收）

1. **全项目 verify 的目录名假设**：`packages/devtools` 的测试要求仓库根以 `dsh-plugins` 结尾；工作树/CI 若克隆到别的目录名，
   全项目 verify 会红（与本包无关，但合并后如果 CI 用任意 worktree 名要注意）。
2. **失败路径的进程/文件残留**：`check-migration.mjs` 的假 Vaultwarden 是 detached 子进程，正常路径会 `mock.stop()`，
   但若在 `startMockVault()` 之后抛异常（如端口被占、startDsh 失败），脚本没有 `try/finally` 停它（这是代码审查结论）。
   我自己的独立反向脚本也用了同样的「先起 mock 再跑」写法，第一次因端口被占失败时确实留下了一个 mock 进程——
   随后按 `pgrep -af`/`ss -ltnp` 核清并 kill，也说明这类失败路径会漏。`check-release-drill.mjs` 的 `packTarballs()`
   用临时改 `packages/dsh-harness/package.json` 打 0.2.0、`finally` 还原；普通异常会还原，但 SIGKILL/强杀进程时可能
   留下改过的 `package.json`。建议（非必须）给 mock 套 finally、给 pack 加 SIGINT/SIGTERM 还原。
3. **版本号写死 0.1.0**：迁移演练 M3/M7/M8 与发布演练 `packTarballs()`（非 0.1.0 直接 throw）都写死当前版本；
   G3 发 0.1.0 没问题，之后 bump 版本要同步改这两个脚本，否则演练会红。
4. **少量弱断言（不是假绿）**：迁移演练的 M2 只是检查脚本自己写出的 patch 文本；O10 的 `designIndex >= 0` 在
   `waitFor` 之后才判；O11 的 `localStorage` 是脚本写进去的（真正被验证的是跨迁移复用同一浏览器 profile 的持久化）。
   这些都有 D1–D6 / M12 等真实 HTTP/文件/浏览器断言兜底，不构成假绿。

## 4. 给主会话的建议

1. 合并时只认基线 9 包的 `agent:verify`（7/7、1199）与 fresh 的 9 包 verify；全项目 `verify` 在本工作树会因
   `devtools` 的目录名断言红，那是预存问题，别算到 R2/R3 头上。
2. 合并后按 G3 发 `dsh-harness-v0.1.0`；发完如果想重跑演练，先确认两个演练脚本的 `0.1.0` 常量是否需要跟着 bump（见 3.3）。
3. 迁移文档可以按现状交付；唯一没有机器验证的是「新旧包同时装会 duplicate prefix route 起不来」这句警告（没为此单独构造
   双装场景），其余命令/路径/行 id/数据路径都已对齐现役并有演练兜底。
4. 接受 `mod-distribution` 49→50 的基线变化并在主会话重录 `tools/baseline/verify-baseline.json`（本轮按规矩没有跑 record.mjs）。
5. 残余风险提示：产品默认 `apiBase` 是真 GitHub 是文档写明行为；以后若给 updater 加「启动即刷新」，K13/演练里的
   `127.0.0.1:9` 钉法仍然能挡住外网，但真实用户装完就会在启动时出网——变更时要同步文档。

## 5. 交付物与最后一次 `run-check.sh` 实际输出

交付物（都在 `/home/xirizhi/work/tmp/2026-12-23/chk-r2/out/`）：

- `CHECK.md`（本文件）
- `check/run-check.sh`（从零重跑全部探测）
- `check/gates.sh`、`check/reverse-d1.mjs`（独立反向）、`check/rollback.mjs`（回退探测）
- `check/evidence/`：`migration.log`、`independent-reverse.log`、`rollback.log`、`release-drill.log`、
  `k13-default.log`、`k13-tarball-source.log`、`check-isolated.log`、`package-source-parse.log`、`archify-3x.log`、
  `installFailureOf-reverse.log`、`gates.log`、`gates-all-projects.log`、`verify-9.log`、`all-projects-verify.log`、
  `residue.log`、`run-check-steps.log`、`run-check-final.log`

最后一次 `run-check.sh` 的逐步输出（完整见 `evidence/run-check-steps.log` / `run-check-final.log`）：

-- step exit codes --
migration=0
independent-reverse=0
rollback=0
release-drill=0
k13-default=0
k13-tarball=0
check-isolated=0
package-source-parse=0
archify-3x=0
installFailureOf-reverse=0
gates=0
all-projects-verify=1
-- migration --
结果：32 PASS / 0 FAIL
migration drill 通过（旧八包 → dsh-harness，数据都在）
EXIT[migration]=0 (17s)
-- independent-reverse --
反向（自己挪走 left-panel.json）：删除后 D1 口径 红（预期）
还原后 D1 口径：绿（预期）
抽样（HTTP）：{"D2":true,"D3":true,"D5":true}
EXIT[independent-reverse]=0 (4s)
-- rollback --

回退探测：12 PASS / 0 FAIL
EXIT[rollback]=0 (7s)
-- release-drill --
结果：46 PASS / 0 FAIL
release drill 通过（演练 A + 演练 B）
EXIT[release-drill]=0 (148s)
-- k13-default --
  17 passed (2.1m)
-- k13-tarball --
  17 passed (2.1m)
-- check-isolated --
结果：60 PASS / 0 FAIL
隔离 DSH 验证通过
EXIT[check-isolated]=0 (22s)
-- package-source-parse --
{} => null
{"K13_PACKAGE_SOURCE":""} => null
{"K13_PACKAGE_SOURCE":"   "} => null
{"K13_PACKAGE_SOURCE":"http://127.0.0.1:1/x.tgz"} => "http://127.0.0.1:1/x.tgz"
{"K13_PACKAGE_SOURCE":"relative.tgz"} => throws: K13_PACKAGE_SOURCE 必须是绝对路径或 http(s) URL，实际 [relative.tgz]
{"K13_PACKAGE_SOURCE":"/tmp/does-not-exist-xyz.tgz"} => throws: K13_PACKAGE_SOURCE 指向的 tarball 不存在：[/tmp/does-not-exist-xyz.tgz]
-- archify-3x --
      Tests  230 passed (230)
RUN1 EXIT=0
      Tests  230 passed (230)
RUN2 EXIT=0
      Tests  230 passed (230)
RUN3 EXIT=0
-- installFailureOf-reverse --
===== installFailureOf-reverse =====
=== REVERSE (9d790ad^ updater.ts) ===
✔ modules/distribution/test/client-selfcheck.test.mjs (94.730247ms)
✔ modules/distribution/test/distribution.host.test.mjs (169.087079ms)
✔ modules/distribution/test/distribution.module.test.mjs (74.540239ms)
✔ modules/distribution/test/pack.test.mjs (53.181354ms)
✔ modules/distribution/test/release-e2e.test.mjs (101.101739ms)
✔ modules/distribution/test/release-parse.test.mjs (104.488988ms)
✔ modules/distribution/test/state-http.test.mjs (128.129962ms)
✖ updatePackage：installBundle 把拒绝折成结果（application: failed）时判失败，不报 updated（R3 演练 B 回归） (4.10565ms)
✔ modules/distribution/test/updater.test.mjs (162.594767ms)
ℹ tests 9
ℹ pass 8
ℹ fail 1
✖ failing tests:
✖ updatePackage：installBundle 把拒绝折成结果（application: failed）时判失败，不报 updated（R3 演练 B 回归） (4.10565ms)
=== GREEN (HEAD updater.ts) ===
✔ modules/distribution/test/client-selfcheck.test.mjs (135.018252ms)
✔ modules/distribution/test/distribution.host.test.mjs (156.511031ms)
✔ modules/distribution/test/distribution.module.test.mjs (53.493804ms)
✔ modules/distribution/test/pack.test.mjs (53.32634ms)
✔ modules/distribution/test/release-e2e.test.mjs (85.780567ms)
✔ modules/distribution/test/release-parse.test.mjs (110.615034ms)
✔ modules/distribution/test/state-http.test.mjs (152.982636ms)
✔ updatePackage：installBundle 把拒绝折成结果（application: failed）时判失败，不报 updated（R3 演练 B 回归） (3.883489ms)
✔ modules/distribution/test/updater.test.mjs (123.740181ms)
ℹ tests 9
ℹ pass 9
ℹ fail 0
=== worktree full distribution suite ===
ℹ tests 50
ℹ pass 50
ℹ fail 0
ℹ skipped 0
ℹ todo 0
=== skip/todo scan ===
no skip/todo/only
EXIT[installFailureOf-reverse]=0 (1s)
-- gates --
EXIT[verify-all]=0 (24s)
EXIT[manifest-check]=0 (24s)
EXIT[build]=0 (25s)
EXIT[inventory]=0 (26s)
EXIT[eslint-modules]=0 (34s)
EXIT[eslint-tools]=0 (35s)
EXIT[deps]=0 (37s)
EXIT[design-lint]=0 (37s)
基线检查：基线 0 条；当前 0 条；无变化
EXIT[design-baseline]=0 (37s)
EXIT[design-tokens]=0 (38s)
EXIT[contract-guard]=0 (39s)
EXIT[tools-test]=0 (39s)
摘要: 7/7 道门禁通过；9 个包 1199 个测试（fail=0, skipped=0）
  package      dsh-harness  — tests=35 · 基线 35
  package      kernel  — tests=104 · 基线 104
  package      mod-archify  — tests=240 · 基线 240
  package      mod-context-domains  — tests=134 · 基线 134
  package      mod-credentials  — tests=146 · 基线 146
  package      mod-distribution  — tests=50 · 基线 49，+1（基线可更新）
  package      mod-memory  — tests=393 · 基线 393
  package      mod-shell  — tests=84 · 基线 84
  package      ui  — tests=13 · 基线 13
  baseline     [info] tools/baseline/verify-baseline.json  — 当前实际合计 1199 · 基线文件记的是 1198 · 1 个包实际数大于基线（mod-distribution 49→50） · 数字只许长不许退：比基线多即通过，基线 JSON 可另行重录（node tools/baseline/record.mjs，归 K1 地界）
EXIT[agent-verify]=0 (84s)
-- all-projects-verify (非基线观察) --
test at test/devtools.test.mjs:23:1
✖ 从 packages/devtools/src 仍能向上找到仓库根与关键目录（双根） (0.670425ms)
      at TestContext.<anonymous> (file:///home/xirizhi/work/worktrees/dsh-plugins/r2/packages/devtools/test/devtools.test.mjs:28:10)
  │ r2/packages/devtools
- devtools:verify
EXIT[all-projects-verify]=1 (112s)

残留核对实际输出（`evidence/residue.log`）：


-- listeners on 13250..13255 --
port 13250: free
port 13251: free
port 13252: free
port 13253: free
port 13254: free
port 13255: free
-- our scripts/mock/dsh processes (chk-r2 in cmdline) --
（只剩记录本日志的 tee 自己，不是演练进程）
-- mock-vaultwarden processes --
none
-- dsh web on drill ports --
none
-- 清理后（run-check 退出后另核）--
iso / copy 目录：不存在
端口 13250–13255：全部 free
mock-vaultwarden / check-migration / check-release-drill / chk-r2 进程：none
r2 工作树 git status --porcelain：0

