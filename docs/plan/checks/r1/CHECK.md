# R1 · CHECK（发版 · 打包与 GitHub Release 通道）

**总判断：要加限定条件**——打包/安装/Release 通道的核心行为站得住：`release:pack` 产出 181 文件 / 129 资产、`release:probe` 23 PASS、tarball 用 `dsh plugin add` 真装进全新隔离 DSH 59 PASS（端口 13236 / `chk-r1/iso`）；我另补的「12 页逐个打开」22 PASS、独立反向 A/B/C 红→还原 23 PASS 绿、标签边界红绿、`release.yml` 12 步无 npm/市场/-latest、`distribution` 更新器对拍一致；但有 5 条限定/待裁决（`eslint … tools` 被 K1 故意坏夹具挡红、R1 的 tarball 验收只点开 7/12 页、4 个模块 locale 是安装形态死资产、worktree 全量 verify 的 devtools 根目录名断言预存红、RESULT 目录级资产计数写错），均不要求 R1 返工，见文末「给主会话的建议」。

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/r1`（分支 `wp/r1`，HEAD `d749580`，基线 `7d4b3e1`）；检查产物只写 `docs/plan/checks/r1/**` 与 `/home/xirizhi/work/tmp/2026-12-23/chk-r1/`；开发文件一个字节未改（`git status --porcelain` 最终 0，检查目录除外）。全部探测可用 `bash docs/plan/checks/r1/check/run-check.sh` 从零重跑；最后一次输出在 `check/last-run.txt`，证据节选在 `check/evidence/`。

---

## 探测 1 · tarball 内容对不对 —— **对（129 资产清单齐全；4 个 locale 是死资产；RESULT 的分目录计数写错）**

命令：`pnpm -s release:pack`（`tools/release/pack.mjs`，`pack.mjs:38-131`）

```
harness build ok: lib/index.js + 7 个模块行入口；… 页面 12 个，require.async 12 处
harness build ok: 模块资产 129 个文件 → lib/modules/<id>/assets/
release:pack ok: 0.1.0
  版本化资产：build/release/dsh-harness-0.1.0.tgz（181 个文件；模块资产 129 个）
  稳定别名  ：build/release/dsh-harness.tgz
```

- 解包后实测：根 `package.json` / `cordis.patch.yml` / `README.md`（3）+ `lib` 非资产 23 + `dist` 26 + assets 129 = **181**；`package/lib` 下没有 `modules/`、`src/`、`test/`（`find`/`pack.mjs:115-122` 双重校验）；tarball `package.json` 的 `name=dsh-harness`、`version=0.1.0`、`files=["lib","dist","cordis.patch.yml","README.md"]`；稳定别名与版本化 tarball `cmp` 相同。
- 129 个资产按模块实测：`memory 20`（`console_api.py`、`graph.py`、`horon.lock.json`、`requirements.lock.txt`、`env.example`、`tag_plugins/记忆入库.py`、`horon-project/SKILL.md`、`web/` 11、`locale/` 2）、`archify 108`（`skills/archify/**` 106 + `locale/` 2）、`shell 1`（`skills/dsh-design/SKILL.md`）。清单源 `tools/harness-manifest/assets.mjs:24-38`，拷贝 `build.mjs:53-55`，唯一真源、无手写第二份。
- **没有漏拷**：Horon 的 `web/`、`horon-project/`、`horon.lock.json`、`requirements.lock.txt`、`env.example`、`console_api.py`、`graph.py`、`tag_plugins/`、archify/shell skills、两个模块的 locale 都在；`modules/memory` 下除 `src/test/module.json/project.json/README/tsconfig` 外没有未进清单的运行时文件（我逐目录盘点过）。
- **多拷/死资产**：4 个模块 `locale/{en,zh}.json` 随包，但合包安装形态下不可达。DSH 的插件元数据读法是 `<specifier>/locale/<language>.json`（`@deepseek-ai/dsh-app-boot` 的 `readPluginMeta` → `dictionariesOf`）；本包 `package.json` 的 `exports` 是显式子路径，没有根 `locale/`，也没有 `./archify/locale/*`。实测：
  ```
  OK   dsh-harness/archify
  FAIL dsh-harness/archify/locale/en.json -> ERR_PACKAGE_PATH_NOT_EXPORTED
  FAIL dsh-harness/locale/en.json -> ERR_PACKAGE_PATH_NOT_EXPORTED
  ```
  所以这 4 个文件在安装形态不被任何代码读（页面文案在 `src/client/*` 的 TS 字典里，不走它们）。这是「129 个资产都运行时需要」这一说法的唯一例外；不影响运行。
- **RESULT 分目录计数写错**（`docs/plan/worklog/r1/RESULT.md:83-86`）：写 `web/（13）`、`archify skills（101）`；实测 web 11、archify skills 106；总数 129 对。`packages/dsh-harness/README.md`、`tools/harness-manifest/README.md` 只写总数 129/181，没有这个错。
- 版本一致：`packages/dsh-harness/package.json` 0.1.0、tarball `package.json` 0.1.0、`/health.version` 0.1.0（下面实测）；`modules/archify/package.json` 仍 0.2.3（本轮未动，符合「各自现状」）。

## 探测 2 · 安装形态路径 —— **站得住（不再回落源码树；有 1 个潜在候选歧义，当前无碰撞）**

- `pnpm -s release:probe`：**23 PASS / 0 FAIL**（`tools/release/npm-layout-probe.mjs:92-169`；解 tarball 到临时 `node_modules/dsh-harness`，子进程 `HOME=fakeHome`、清 `DSH_HOME/DSH_PROFILE_DIR`、cwd 在临时目录）。覆盖 memory 9 项资产、archify 两个解析入口、shell skill、credentials/其它入口加载。
- 我另写的独立探针（`check/installed-probe.mjs`，直接 import tarball 安装副本，不经过开发的探针）**19 PASS / 0 FAIL**：
  ```
  memory 候选 0/1 里没有任何资产（不回落源码树） — ["…/node_modules/dsh-harness/lib","…/profiles/web/modules/memory","…/node_modules/dsh-harness/lib/modules/memory/assets"]
  memory 候选 2 = 安装包 assets 且存在
  memory console_api.py / graph.py / horon.lock.json / requirements.lock.txt / env.example / tag_plugins / horon-project / web / locale → 安装包内且存在
  archify 解析到安装包 assets/skills；archify skill 目录在安装包内
  shell dsh-design 解析到安装包内
  context-domains 最近 package.json = 安装包根且 version=0.1.0
  安装包外无 package.json 时 context.js 仍能加载（版本回落不抛）
  ```
- `context-domains` 的 `version.ts`（`modules/context-domains/src/host/version.ts:13-21`）用 `packageRootOf(import.meta.url)` 向上找最近 `package.json`。安装形态链：`lib/modules/context-domains` → `lib/modules` → `lib` → `node_modules/dsh-harness [HAS package.json 0.1.0]`；读取的正是 **dsh-harness 0.1.0**，不是 profile 的 `package.json`。若把安装包复制到没有任何 `package.json` 的孤立目录，`packageRootOf` 抛 `no package.json found above`，`readVersion()` 的 `catch` 退回 `'0.0.0'`，`context.js` 仍能加载（实测）。
- **潜在歧义（不是当前 bug）**：`memory.moduleDirCandidates()` 的第 1 个候选在构建/安装形态是 `HERE/../..` = 包内 `lib/`（目录存在），不是「源码树 modules/memory」；只是当前 9 个资产相对路径在 `lib/` 下都不存在，所以不会误命中。第 2 个候选在 profile 安装形态是 `profiles/web/modules/memory`（不存在）。将来若资产名与 `lib/` 下文件同名，`moduleFile` 会静默返回错文件；建议把候选 1 按「源码树才存在」或按 `packageRootOf` 收窄（属后续加固，不是 R1 返工）。
- 没有代码路径悄悄读仓库根：`modules/*/src/host` 里只有 `archify` 的 `process.cwd()` 作为 `@tt-a1i/archify-dsh` 的解析基准（旧行为，用于外部包优先；安装包里没有该包，探针 cwd 在临时目录时仍走自带 assets）。`~/.dsh`/`~/.horon` 只在 memory 数据目录（`paths.ts:49-50`）与 credentials 的默认 home 出现，是数据目录设计，不是资产回退；`--dump-config` 与隔离 DSH 的 HOME/DSH_HOME 都在 `chk-r1` 下的隔离目录（tarball 安装是 `chk-r1/iso`，base-only 是 `chk-r1/work/base`）。

## 探测 3 · tarball 真装 DSH（我的 13236）—— **站得住；「12 页」是补测出来的，R1 脚本自己只点了 7 页**

命令（隔离根 `/home/xirizhi/work/tmp/2026-12-23/chk-r1/iso`，`HOME=…/iso/user-home`，`DSH_HOME=…/iso/home`；脚本无条件钉住并拒绝非隔离）：

```
node tools/release/check-tarball-install.mjs --tgz build/release/dsh-harness-0.1.0.tgz --keep-iso
… PASS plugin add <tarball> 退出码 0；profile 依赖指向 .tgz；tarball 解进 profile 的 node_modules/dsh-harness
… PASS 安装后的 dsh-harness 版本 = 0.1.0；安装包内 129 个模块资产齐全
… PASS --dump-config 8 个行都在；内置 credentials 行 disabled: true
… PASS /context-domains/api/health 200；/health.version 报 0.1.0
… PASS updater state 报 installed: true 且 installedVersion = 0.1.0
… PASS 8 个行都 present 且 ACTIVE；activeModules = archify, context-domains, credentials, distribution, memory, shell
… PASS 驾驶舱出现 12 个页面且按 order 顺序；六页 Horon 渲染（503/404 四条白名单）
… PASS 关 harness-shell 行反向：设计系统页消失、六页 Horon 与其它页照常
结果：59 PASS / 0 FAIL
```

- 我另写的 `check/all-pages.mjs`（同隔离 profile、13236）逐个点开 **12 页**：**22 PASS / 0 FAIL**。12 个标签顺序正确（设计系统/架构建模/Horon 记忆/图谱/配置/凭证库/维护/审核/解剖/技能/技能预设/插件更新），12 个页面根选择器都唯一可见，**12 个页面块都按需请求**（含 `client.ArchifyPage.js`、`client.CredentialsPage.js`、`client.SkillsPage.js`、`client.SkillPresetManagerPage.js`、`client.PluginUpdaterPage.js`），0 pageerror，console error 只有 4 条 503/404，HTTP 失败响应只有 4 条白名单；`/api/credentials-vaultwarden/state` = `{backend:"local", state:"unconfigured", writable:false}`（匿名 401）；`/context-domains/api/health` 的 version=0.1.0。
- **限定**：R1 的 `check-isolated.mjs` tarball 模式只点了「设计系统 + 六页 Horon」7 页；`tab` 列表只证明 12 个标签存在，没有点开架构建模/凭证库/技能/技能预设/插件更新（合并态 `refactor/harness` 的 check-isolated 增加了凭证库页 = 8 页，仍余 4 页）。**行为本身没问题**（我的补测全绿），但 R1 的「12 页能打开」在提交里没有对应断言；建议把 all-pages 的逐页断言并进 `check-isolated`（可直接用 `packages/dsh-harness/tests/pages/page-catalog.mjs`）。
- **不装 dsh-harness（只 base）**：新建隔离 profile，`--dump-config` 里 `@deepseek-ai/dsh-base, @deepseek-ai/dsh-web-app`，内置
  ```
  - id: credentials
    name: '@deepseek-ai/dsh-credentials-local'
  ```
  **没有 `disabled: true`**，也没有 `harness-credentials` 行；说明「停用/卸载整个 bundle 会没有任何 provider」的回退文案与「不装 bundle 时内置行恢复启用」一致。

## 探测 4 · 发版通道 —— **对得上（YAML 12 步、只 dsh-harness-v*、标签/版本校验红绿、updater 有对拍）**

- `.github/workflows/release.yml` 用 `yaml` 包解析：`on = push(tags:['dsh-harness-v*']) + workflow_dispatch(tag,dry_run)`；`jobs.release.steps` **12 步**（checkout / pnpm action / setup-node / Resolve and validate release tag / Install / Verify / Pack / Probe npm layout / Checksums / Create versioned GitHub Release / Verify the download URLs / Summary）；全文无 `npm publish` / `NPM_TOKEN` / `market-submit` / `dsh-mobile-plugin` / `tailcat` / `-latest` Release（只有 `ubuntu-latest`）。标签/版本校验在 `tools/release/check-tag.mjs:31-48`，workflow 第 69-79 行调用并 `tee -a $GITHUB_OUTPUT`。
- 标签矩阵（自己跑）：`dsh-harness-v0.1.0` 绿；`dsh-harness-v0.2.0`（版本不一致）、`dsh-horizon-v0.1.0`、`dsh-mobile-plugin-v0.1.0`、`dsh-harness-latest`、`DSH-HARNESS-v0.1.0`、`dsh-harness-v0.1.0-rc.1`、`dsh-harness-v0.1.0+build`、`dsh-harness-v0.1.0.` 全红（exit=1）；还原绿。代码还校验 `dsh.bundle.patch` 与 `files` 含 `lib`。
- 资产名：workflow 上传 `dsh-harness-<version>.tgz` + `dsh-harness.tgz` + `SHA256SUMS.txt`；`Checksums` 步骤先 `test -f` 两个 tgz；下载地址校验用 `GITHUB_SERVER_URL/.../releases/download/<tag>/<asset>` 轮询 200。
- `distribution` 对拍：`SELF_ENTRY={dir/name/pack:'dsh-harness'}`（`config.ts:24-31`）→ `releases.ts:104-113` 认 `dsh-harness-v<version>` 标签、优先 `dsh-harness-<version>.tgz`（别名兜底）；`updater.ts:74-78` 的 `installedVersion` 读 `pluginManager.listBundles` 的 bundle `version`。我用 workflow 的资产形状喂真 `latestFromRelease`/`collectLatestReleases`：`version=0.1.0 asset=dsh-harness-0.1.0.tgz versionedTag=true`，`managed` 只有本包、repo `guicaiyue/dsh-plugins`；隔离 DSH 实测 `installedVersion=0.1.0`。分布模块 49 条测试也全绿。
- **限定（操作面）**：`workflow_dispatch` 的 `tag` 若指向尚未存在的标签，`gh release create` 会在默认分支 HEAD 建标签（旧 workflow 同样行为）；建议要人用 `dry_run` 或改为只接受已存在标签。不是 R1 逻辑错误。
- 没有连真 GitHub：tarball 模式在隔离 profile 补丁里把 updater `apiBase` 钉到 `http://127.0.0.1:9`，`state.errors` 只有 `fetch failed`；我未 push、未打标签、未发版（`git tag -l 'dsh-harness-v*'` 空）。

## 探测 5 · 测试真假与反向 —— **7 条新测试真跑、无 skip/todo；反向比开发多做了两条**

- 直接跑新测试（不经 `nx` 缓存）：`paths.test.mjs` 2 pass、`archify-skill.test.mjs` 2 pass、`harness-manifest/test` 13 pass（assets 2 + bundle 4 + manifest 7）、`shell.host.test.mjs` 4 pass；所有输出 `skipped 0`、`todo 0`。shell 的改动只是把候选数断言 2→3 并钉住第三个路径，没有删/放宽旧断言（`git show aa0e74b -- modules/shell/test/shell.host.test.mjs`）。
- **独立反向（`check/reverse.mjs`，不复用开发的日志）**：
  ```
  PASS 反向 A：tarball 缺 console_api.py → 探针红（exit=1，命中 2 条失败断言）  [21 PASS / 2 FAIL]
  PASS 反向 B：删 memory 第 3 候选 → 探针红（exit=1）  [13 PASS / 10 FAIL]
  PASS 反向 C：删 archify/shell 第 3 候选 → 探针红（exit=1）  [18 PASS / 5 FAIL]
  PASS 还原原始 tarball → 23 PASS / 0 FAIL（绿）
  ```
- 另外做了「装后必红」：用缺 `console_api.py` 的 tarball 真装隔离 DSH → `58 PASS / 1 FAIL`（唯一失败是「安装包内 129 个模块资产齐全」），脚本 exit=1；证明安装验收不是只看标签。还原原 tarball 59/0 绿。
- **测试质量的两处小问题**（不影响结论）：
  1. `tools/harness-manifest/test/assets.test.mjs` 的「清单列了不存在的模块」负向：测试传 `validateAssetManifest(root,[{id:'ghost'}])`，实际命中的是「memory/archify/shell 不在 known 里」的报文，而不是 ghost；如果将来 `validateAssetManifest` 对「已知模块之外」的清单项静默跳过，这条测试仍会绿。建议改成直接构造 `MODULE_ASSETS` 里多一个 ghost 键，或断言报文含 `ghost`。
  2. memory/archify 的新单测钉的是源码树形态的 `src/host/assets`（构建后才变 `lib/modules/<id>/assets`），属于形态钉死；真正安装形态由 `release:probe` 与我的 19 条探针覆盖，不能只靠这两条单测。
- 没有跑 `record.mjs`（符合 R1 说法：基线仍 1179，`agent:verify` 报 3 个包「基线可更新」，不阻断）。合并态基线 1190 的 `dsh-harness 35 / mod-credentials 146` 包含其它工作包的新增，R1 的 +7 是 34/240/385，与合并态差 4 条来自别的包。

## 探测 6 · 全量门禁口径 —— **agent:verify 与全仓 verify 都站得住；worktree 的两条红是预存口径，不是 R1 引入**

- `pnpm -s agent:verify`（本 worktree）：`agent:verify → OK`，`7/7 道门禁通过；9 个包 1186 个测试（fail=0, skipped=0）`；dsh-harness 34（基线 31，+3）、mod-archify 240（+2）、mod-memory 385（+2），其余 6 包与基线一致。
- **全量 `pnpm run verify`**：worktree 根名是 `r1`，`packages/devtools/test/devtools.test.mjs:23` 的 `assert.ok(paths.root.endsWith('dsh-plugins'))` 预存红（`root=…/worktrees/dsh-plugins/r1`）；R1 的 `git diff 7d4b3e1..HEAD -- packages/devtools` 为空，不是 R1 引入。为区分「worktree 名」与「真红」，我把工作树复制成 `/home/xirizhi/work/tmp/2026-12-23/chk-r1/work/ci/dsh-plugins`（根名 dsh-plugins），跑 `pnpm run verify`：**exit 0**，`Successfully ran targets verify, lint:design for 18 projects and 29 tasks they depend on`（1m58s）。所以 release.yml 的 `Verify` 步骤在 GitHub Actions（checkout 根名 dsh-plugins）可行；R1 的「九项 verify」与全量口径不矛盾。
- **`eslint modules libs packages/dsh-harness tools`**：exit=1，只有 `tools/selftest/fixtures/eslint/floating.ts` 的 3 条（no-floating-promises / await-thenable / no-misused-promises）——这是 K1（`c787aa1`）故意造错的夹具，`tools/eslint.types.config.mjs` 特意覆盖 `tools/selftest/**` 供 selftest 验红，R1 没有改它；`eslint modules libs packages/dsh-harness`（不含 tools）exit=0，`eslint tools/release tools/harness-manifest` exit=0。**R1 验收第 1 条的字面命令因此不是全绿**，需要主会话定口径（见建议 1）。
- 其余门禁：全量副本 verify 覆盖 18 projects 的 verify + lint:design；`agent:verify` 覆盖 selftest/boundaries/dsh-compat/mobile-runtime/contract-guard（41 条）/nx-verify；`tools:test` 与 `dsh-api` 在 `dsh-harness:verify` 的依赖链里随全量 verify 通过。我没有重复跑 K13/默认 check-isolated（主会话已确认 17 passed / 约 54 PASS），只跑了 tarball 模式与 12 页补测。

## 探测 7 · 地界与残留 —— **干净**

- `git -C r1 status --porcelain | wc -l` = **0**（最终提交检查文件后仍为 0）；`git diff 7d4b3e1..HEAD -- packages/devtools` 空；`git tag -l 'dsh-harness-v*'` 空；未 push（分支无 upstream）。
- 端口/进程：13233–13236 均无监听；`pgrep -af "dsh/lib/bin.js web"` 只剩用户自己的 13080 进程（未触碰）；我起的 DSH 都由脚本按进程组停掉，收尾打印 `端口 13236 已释放：true`、`残留进程：无`。
- 临时目录：`/tmp/dsh-harness-npm-layout-*` 无残留（探针 `finally` 清理）；我自己的 `chk-r1` 隔离/副本/反向目录在 run-check 末尾清理；`build/release/tarball-evidence` 是 `pack`/`check-isolated` 的 gitignore 证据（非源码区），正跑后被我的负向运行覆盖过一次，已从正跑 ISO 证据还原。
- 没有让被检查代码读写 `~/.dsh` / `~/.horon`：隔离 DSH 的 `HOME`/`DSH_HOME` 都在 `chk-r1/iso`；`--dump-config` 也用隔离 HOME/DSH_HOME；收尾只用 `ls -ld` 看 mtime，没有打开这两个目录的内容。
- `tools/release/*` 不写源码区：`pack.mjs` 只写 `build/release`（gitignore），`npm-layout-probe` 用 `os.tmpdir()` 并清理，`check-tarball-install` 证据写 `build/release/tarball-evidence`，`check-tag` 只打印。

## 给主会话的建议（每条一句）

1. **定 `eslint … tools` 的验收口径**：改成 `eslint modules libs packages/dsh-harness tools/release tools/harness-manifest`，或在根配置显式忽略 `tools/selftest/fixtures/eslint/floating.ts`（selftest 继续用单文件调用验那 3 条），否则 R1 验收第 1 条字面永远红。
2. **把「12 页逐个打开」并进 `check-isolated` tarball 模式**：复用 `packages/dsh-harness/tests/pages/page-catalog.mjs` 逐个点标签 + 断言页面根/块请求，别只断言 `.dwc-tab` 列表；否则「12 页能打开」在 R1 提交里没有证据（合并态也只到 8 页）。
3. **处置 4 个模块 locale**：要么在 `packages/dsh-harness/locale/<lang>.json` 放合并后的插件元数据并让 DSH 读到，要么从 `assets.mjs` 清单删掉这 4 个死文件；别让「129 个资产」暗示它们都是运行时必需。
4. **决定 devtools 根目录断言**：把 `endsWith('dsh-plugins')` 放宽成 `includes('/dsh-plugins/')`，或在所有验收口径里明确「worktree 里只跑九包 verify、全量 verify 只在 checkout 根名 dsh-plugins 时跑」。
5. **修正 RESULT/提交的分目录计数**：`web` 11（不是 13）、`archify skills` 106（不是 101），memory 20 / archify 108 / shell 1，总数 129；避免后续审计把数字当资产契约。
6. **（可选）`workflow_dispatch` 防误发**：`dry_run` 默认改 true，或校验输入标签已存在/由受保护分支触发；现在手填一个未推送的版本标签也会触发创建 Release/标签。
7. **（可选）`check-tarball-install` 的负向证据**：失败时不要覆盖 `build/release/tarball-evidence`（或在子目录按正/负分档），否则一次负向探测会把正跑证据冲掉。
