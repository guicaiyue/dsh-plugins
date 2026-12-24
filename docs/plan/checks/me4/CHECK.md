# ME4（记忆 · 收尾）检查报告

**总判断：要加限定条件（条件见下，均不改变「ME4 验收通过」这个结论）。** 删最后一个旧包、契约守卫 13 条 source 迁 `modules/memory`、九项 verify 1179、`agent:verify` 7/7、`tools:test` 22、`tools/design/test` 104、K13 17 passed、check-isolated 50 PASS、契约反向红→绿，我都独立复现为绿，没有发现门禁造绿或断言放宽。限定条件是 8 条：①旧包 `test/host-smoke.mjs` 删掉后，skills provider / skill 正文渲染在 `modules/memory/test` 里没有任何测试覆盖（ME1 CHECK §1.4 已知，ME4 未在 BLOCKED 追加）；②生成器「页面 key 撞名」分支已无测试覆盖（BLOCKED 1 已披露，我另做了变异证明）；③4 个文件的改动不在 ME4 地界清单里（都是小改，其中生成器测试是让 `tools:test` 转绿所必需）；④ME4 已改/可写的文件里仍留着一批旧页数/旧口径文字；⑤发版缺口未清完（可选 npm 发布仍在、`horon-src/`+`skills/` 未进包、README 与移动端市场条目仍和「只走 GitHub Release」相左）；⑥mutable `package.dsh-horon` 的 source 不在 `modules/memory`（在 `packages/dsh-harness/package.json:2`，与其它已删包同口径，只报告不判失败）；⑦ME3 CHECK 建议 2 未收尾（`consoleApi.graph()/concept()` 死代码与 `me3/RESULT.md:144` 旧说法）；⑧`worklog/me4/RESULT.md` 的 worklog 提交哈希 `09a9a52` 是悬挂提交，分支上实际是 `c6cebd9`。

检查坐标：工作树 `/home/xirizhi/work/worktrees/dsh-plugins/me4`（`wp/me4`，HEAD `c6cebd9`），基线 `c41dd25`。**ME4 合入态是 `2471548`（9 项 1179）**；我检查期间 `refactor/harness` 已被 CR2 返修 / R1 继续推进到 `c301670`（基线 1190），所以本报告不复用移动后的 `refactor/harness` 当 ME4 的合入态。检查只写了 `docs/plan/checks/me4/**` 与 `/home/xirizhi/work/tmp/2026-12-23/chk-me4/`；所有改坏/还原都在 `git archive` 副本里做，开发文件一个字节未改；没有读写 `~/.dsh`、`~/.horon`，没碰 `dsh-dev`，没访问 `:13080`/`:3080`，没 push、没全局安装。

一键重跑：`bash docs/plan/checks/me4/check/run-check.sh`。最后一次运行 **48 PASS / 0 FAIL / 14 NOTE**（exit 0，临时根已删），完整输出见 `check/evidence/run-check.out`。

## 1. 删得干净吗

**结论：干净。** 旧包不在磁盘、不在索引、不在锁文件、不被现役代码 import；`packages/` 只剩预期的 6 个目录。

```console
$ git ls-files | grep -i dsh-horon
docs/plan/worklog/ds1/evidence/acceptance/dsh-horon-verify.txt
docs/plan/worklog/me3/evidence/dsh-horon-verify.txt
docs/plan/worklog/old3/evidence/old3-dsh-horon.out      # 3 个都是历史 worklog 证据
$ test ! -e packages/dsh-horon && echo absent
absent
$ ls packages/
devtools  dsh-harness  dsh-mobile-plugin  protocol  remote-engine  test-fixtures
$ git grep -l "packages/dsh-horon" -- . ':!docs/plan/**'
AGENTS.md                         # 历史交代
docs/mobile/architecture-review.md # 历史评审
modules/memory/{README,src/client/*,test/*}  # 「搬自旧包」出处注释
tools/mobile/test/check-mobile-runtime.test.mjs:448  # 夹具字符串
$ grep -rn "packages/dsh-horon" modules/memory |（去掉 README/注释后）→ 0 行
$ grep -n "dsh-horon" .github/workflows/*.yml |（去掉注释行）→ 0 行
$ grep -c dsh-horon pnpm-lock.yaml
0
$ pnpm install --frozen-lockfile --offline
Lockfile is up to date, resolution step is skipped
Done in 44ms using pnpm v12.16.1          # exit=0
```

- 全仓（排除 `docs/plan/**`）仍有 90 个文件含 `dsh-horon` 字面量，但逐类看只剩：冻结值（路由 `/dsh-horon`、页面 key `dsh-horon`、`horon:theme`、locale key `page.dsh-horon.title`、`STAMP_FILE='.dsh-horon-source.json'`）、历史文档、`modules/memory` 的出处注释、以及测试夹具/旧基线期望；**没有**现役 `import`/`require` 旧包路径。
- `modules/memory` 已自带旧包运行期资产，逐字节相同 **20/20**：`console_api.py`、`graph.py`、`horon.lock.json`、`requirements.lock.txt`、`env.example`、`horon-project/SKILL.md`、`locale/{zh,en}.json`、`tag_plugins/记忆入库.py`、`web/` 11 个文件。
- `tools/design/install-targets.mjs` 的 `PROJECTS` 已是 7 个模块/lib（无旧包），`--check` exit 0；`tools/design/{lib,visual,test}`、`tools/agent/README.md`、`tools/harness-manifest/**`、`.github/workflows/release.yml` 的旧包引用都清到注释/历史。
- `wp/me4` 里唯一仍按旧口径写的是 `tools/baseline/verify-baseline.json`（10 包 1539，含 `dsh-horon:360`）。这不是漏改：任务书要求本轮不动、留主会话重录；ME4 合入态 `2471548` 已重录为 9 项 1179。
- 旧包非测试文件里没有搬走的：`icon.svg`（`./icon` 导出）、`docs/deployment.md`、`market/dsh-horon.json`、`scripts/{verify,market-entry,sync-design-system}.mjs`；现役 grep 只命中注释/README，`assemble.mjs` 的缺口见 §5/§6。

## 2. 契约守卫

**结论：11 条 immutable 的 source 全部落在 `modules/memory/**` 的声明行上且逐条匹配；value/match/kind 相对 `c41dd25` 一字未变。** mutable 一条在 `modules/memory`、一条在 `packages/dsh-harness/package.json:2`（见限定条件 ⑥）。

```console
$ pnpm -s nx run contract-guard:verify --skip-nx-cache
contract-guard: 扫描根 packages, modules, libs；源码文件 927 个
...
OK   route.horon.prefix  ... @ modules/memory/src/host/console.ts:15
OK   data.horon.dir      ... @ modules/memory/src/host/paths.ts:50
...
contract-guard: 不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条（后两组不参与失败判定）。
contract-guard: PASS
report.mjs: docs/contracts/external-identifiers.md 已同步（不可变 41 + 允许变更 11 + 随 M4 搬走 8 = 60 条）
```

逐条 `sed -n` 核对（脚本用 `match` 正则再过一遍，11/11 命中）：

| id | source | 声明行 |
| --- | --- | --- |
| `route.horon.prefix` | `modules/memory/src/host/console.ts:15` | `const ROUTE = '/dsh-horon'` |
| `data.horon.dir` | `modules/memory/src/host/paths.ts:50` | `return path.join(os.homedir(), '.horon')` |
| `data.horon.project-dir` | `modules/memory/src/host/project.ts:11` | `export const DEFAULT_PROJECT_DIR = 'docs/horon'` |
| `storage.horon.theme` | `modules/memory/web/theme.js:9` | `const DARK_KEY = 'horon:theme'` |
| `cockpit.page.horon` | `modules/memory/module.json:16` | `"key": "dsh-horon"` |
| `cockpit.page.horon-graph` | `modules/memory/module.json:23` | `"key": "horon-graph"` |
| `cockpit.page.horon-settings` | `modules/memory/module.json:30` | `"key": "horon-settings"` |
| `cockpit.page.horon-maintenance` | `modules/memory/module.json:37` | `"key": "horon-maintenance"` |
| `skill.horon-cli` | `modules/memory/src/host/skills.ts:238` | `name: 'horon-cli'` |
| `skill.horon-project` | `modules/memory/src/host/skills.ts:252` | `name: 'horon-project'` |
| `tool.horon` | `modules/memory/src/host/tool.ts:73` | `name: 'horon'` |
| mutable `skill-provider.horon` | `modules/memory/src/host/skills.ts:14` | `export const SKILL_PROVIDER = 'harness-memory'` |
| mutable `package.dsh-horon` | `packages/dsh-harness/package.json:2` | `"name": "dsh-harness"`（声明行不含 `dsh-horon`） |

- 相对基线比较：`source` 移动 13 条；`value`/`match`/`kind` 变化 **0**；除 source 外只改了 `verification` 与 `cockpit.page.horon` 的 `why`（加「旧包」两字），没有改冻结值。
- `report.mjs --check` 与 `identifiers.json` 同步；我把 `docs/contracts/external-identifiers.md` 手改一处后 `report.mjs --check` exit 1，还原后 exit 0。
- 反向（副本里做）：把 `route.horon.prefix` 的 match 改成 `/dsh-horon-v2` → `check.mjs` exit 1，输出 `FAIL route.horon.prefix` / `不可变 41 条（失败 1 条）`；还原后 exit 0、41 条 0 失败。

## 3. 两处既有红修复

**结论：两处都真的在合并态 `c41dd25` 是红的，修后 22/22、104/104；没有放宽断言。** 生成器那处把「页面 key 撞名」换成了同一 fail 分支的「组件文件已存在」，断言反而多了两条，但页面 key 撞名这一支确实失去覆盖（BLOCKED 1 已披露；我另做变异证明）。

```console
$ pnpm -s nx run tools:test --skip-nx-cache
ℹ tests 22 / ℹ pass 22 / ℹ fail 0                    # exit 0
$ node --test tools/design/test
ℹ tests 104 / ℹ pass 104 / ℹ fail 0                  # exit 0
```

- 旧版（`c41dd25`）测试在**当前仓库**上确实是红的：`generators.test.mjs` exit 1（`夹具模块 modules/memory 的页面 key 应是 harness-*（实际 dsh-horon）`）；`extract.test.mjs` exit 1（discover 快照 deepEqual 不符）。
- 生成器变异 A（副本里删掉 `tree.exists('…组件又存在')` 撞车分支）→ 测试 exit 1；变异 B（删掉 `usage.pageKeys.has(pageKey)` 分支）→ 测试仍 exit 0。说明新测试只钉住「组件文件撞车」，**页面 key 撞名没有覆盖**；现役 12 个页面 key 逐个列出确认没有以 `harness-` 开头的（新页 key 恒为 `harness-<page-id>`），所以这一支在真实清单上确实构造不出来。
- 设计快照仍是精确 `assert.deepEqual(files, [...])`，127 项、不含 `packages/dsh-horon`；我在副本里插一条假文件 → exit 1，还原 → 通过。没有 skip/todo、没有改宽断言。
- `tools/design/lib/contracts.mjs` 的 `VENDORED_PATHS` 从 `packages/dsh-horon/web/design-system.css` 改到 `modules/memory/web/design-system.css`，注释里的「模块 glob 只扫 `src/client/**`，当前不会命中」与 `discover.mjs` 的 `MODULE_FRONTEND_GLOBS` 一致；`lint --all --fail` exit 0。

## 4. 行为等价 / 没丢东西

**结论：运行期资产逐字节全等，行为门禁与隔离 DSH 都复现；唯一实质覆盖空白是旧包 `test/host-smoke.mjs` 里的 skills provider / skill 正文渲染断言。**

- 20/20 运行期资产逐字节相同（见 §1）；`horon.lock.json`、`requirements.lock.txt` 内容未变。
- K13：`K13_PORT=13232`、`K13_ISO_ROOT=…/chk-me4/iso` → **17 passed (2.1m)**，exit 0；输出含「DSH 进程 /proc environ 已核对」「端口 13232 空闲」「临时目录已删除」。
- check-isolated：`HARNESS_CHECK_PORT=13232`、`HARNESS_CHECK_ISO_ROOT=…/chk-me4/iso` → **50 PASS / 0 FAIL**，exit 0；输出含「13232 端口已释放：true / 残留进程（13232）：无」。
- 中途有一次环境碰撞：另一检查会话（cr2 的 `en-probe`）也起了 13232 的 DSH，我第一次 check-isolated 被脚本按设计自拒（`2 PASS / 3 FAIL`，`端口 13232 已被别的进程占用，拒绝继续`），等端口释放后重跑才得到 50 PASS。这不是 ME4 的问题；脚本现在会等端口/重试，不会杀别人的进程。
- **覆盖空白**：旧包 `packages/dsh-horon/test/host-smoke.mjs` 有 88 条 `assert.`，旧 `scripts/verify.mjs` 会跑它；删包后 `modules/memory/test` 里 `skills: true` / `provider.list` / `provider.get` / `renderHoronSkill` / `registerSkills` / `horonSkillFile` 全部 0 命中（测试统一 `skills:false`，`support.mjs` 的 `providers` 只赋值不断言），而生产默认 `skills=true`（`modules/memory/src/host/config.ts:86`）。我把旧 host-smoke 的内容断言（47 行 `assert.match/doesNotMatch/includes`，去重成 43 个 needle）与 `modules/memory/test` 全量文本对拍：27 个找不到，集中在 horon-cli 正文改写与 horon-project skill 渲染；local runtime、hooks、tool、console 页/API、路由等其余断言已在模块测试里有对应。ME1 CHECK §1.4 早已指出「360 条测试全 skills:false」，ME4 的 PROGRESS/BLOCKED 没有登记这条删包后的覆盖变化。
- 旧包非测试文件去向：`icon.svg`、`docs/deployment.md`、`market/dsh-horon.json`、`scripts/{verify,market-entry,sync-design-system}.mjs` 随包删；现役 grep 只命中注释/README（`modules/memory/web/design-system.css:1` 仍写着旧 `scripts/sync-design-system.mjs` 出处）。`assemble.mjs` 的发布组装缺口见 §5。

## 5. 基线与门禁

**结论：九项 verify 1179/0/0、`agent:verify` 7/7、其它门禁全绿；`release.yml` 结构没坏；按「只走 GitHub Release」口径仍有 4 处缺口，已列清。**

九项 verify（`NODE_ENV=test pnpm -s nx run-many -t verify -p … --skip-nx-cache`，exit 0）：

| 项目 | 实测 |
| --- | --- |
| kernel | 104/104 |
| dsh-harness | 31/31 |
| ui | 13/13 |
| mod-shell | 84/84 |
| mod-context-domains | 134/134 |
| mod-archify | 238（8 node:test + 230 vitest） |
| mod-distribution | 49/49 |
| mod-memory | 383/383 |
| mod-credentials | 143/143 |
| 合计 | **1179**，fail=0，skipped=0 |

- `tools/baseline/record.mjs` 的 `PACKAGES`/`EXPECTED` 是 9 项 1179；ME4 合入态 `2471548` 的 `verify-baseline.json` 与它逐项一致（package 顺序、expectedPerPackage、totals、expectedBaseline、command 全对，`problems=none`，无 `dsh-horon`）。`wp/me4` 自己的 `verify-baseline.json` 未动（10 包 1539），是任务书要求。
- 合入态副本 `node tools/agent/cli.mjs verify --json` → `ok=true`、7/7 道门禁、9 个包 1179 全部与基线一致、errors=0。
- 其它门禁逐条 exit 0：`dsh-harness:manifest:check`、`eslint modules`、`workspace-tools:deps`、设计三件（`lint --all --fail` / `baseline --check` / `tokens audit`）、`install-targets --check`、`dsh-compat`、`mobile-runtime`、`dsh-api inventory --check`、`agent:test`、`tools:test`、`node --test tools/design/test`。
- `release.yml`：YAML 可解析；step 数 19 → 16；dsh-horon 专属的「Read pinned Horon source」「Generate package inputs」已删；dsh-harness 的 Verify → Pack → 版本化 Release → `<dir>-latest` 别名 → 下载 URL 自检路径齐全；没有 `steps.dep` 悬挂引用。`node tools/release-meta.mjs dsh-harness-v0.0.0` 正常，`dsh-horon-v1.8.0` 按预期失败（`packages/dsh-horon` 不存在）。本机没有执行 workflow。

**发版缺口（按用户已定「不做市场条目、只走 GitHub Release」列清）**：

1. `release.yml` 仍保留 `Publish to npm (optional)`（`HAS_NPM_TOKEN=='1'` 才跑）；若仓库配了 `NPM_TOKEN`，推 `dsh-harness-v*` 仍会发 npm，与「只走 GitHub Release」不完全一致。原处已有 `TODO(ME4)` 待主会话确认删不删。
2. `horon-src/` + `skills/` 的组装没有搬：`dsh-harness` 的 `files` 只有 `lib`/`dist`/`cordis.patch.yml`/`README.md`，发布包里没有 Horon 运行时与 skill 手册，记忆各页按降级状态渲染；`scripts/assemble.mjs` 随旧包删除，原位置有 2 处 `TODO(ME4)`（ME1 BLOCKED 2/3 的延续，后续 R1 已另做 0.1.0 打包，但 ME4 合入态没有）。
3. `README.md` 仍有两段旧口径：`:45-48` 教「市场条目写成 `docs/market/…yml`」、`:172` 写「需要配 `NPM_TOKEN` 才能自动 `npm publish`；`dsh-plugin` topic 供插件市场校验」，与同文件 `:149-151`、`AGENTS.md:78-80` 的「市场条目停更、只走 GitHub Release」矛盾。
4. 移动端的市场条目仍在：`packages/dsh-mobile-plugin/docs/market/guicaiyue__…dsh-mobile-plugin.yml` + `verify.yml` 的 `Extension market manifest guard`；`AGENTS.md` 却写「不再维护市场条目」。它不在 ME4 可写清单（`packages/dsh-mobile-plugin/docs/**`），只报不改。

## 6. 地界与残留

**结论：工作树干净、`modules/memory` 零改动、端口/进程/临时目录清干净；有 4 个越界小改与一批旧口径文字，另有 worklog 哈希写错一处。**

- `git status --porcelain` 除本检查的 `docs/plan/checks/me4/` 外为空；`git diff c41dd25..HEAD -- modules/memory` 为空。
- 越界小改（不在 ME4 地界清单，改动量小）：`package.json`（description 去掉 dsh-horon）、`tools/eslint.boundaries.config.mjs`（`OLD_PLUGIN_PACKAGES` 去掉 `dsh-horon`，`**/packages/dsh-*` 相对路径规则仍在）、`tools/generators/drill.mjs`（注释）、`tools/generators/test/generators.test.mjs`（既有红夹具）。`BLOCKED.md` 第 4 条自己写「`tools/generators/**` 非任务书列举项」，却又改了其中两个文件，口径不一致；生成器测试那处是验收项 `tools:test` 转绿所必需，不算「顺手越界」。
- 生成物重生成（`report.mjs` / `inventory --write` 的产物，属任务书动作的隐含范围）：`docs/contracts/external-identifiers.md`、`libs/dsh-api/{api-inventory.json,dsh-api.md}`。
- 旧口径文字残留（ME4 已改/可写文件）：
  - `packages/dsh-harness/tests/pages/README.md:3/4/9/42/49`：仍写「十个模块页面 / Memory 四页 / 十个页面 / 15 条测试 / 10 个页面」；实际 12 页、17 条。后来 `refactor/harness` 的 `44c1a8b` 把其中一部分对齐了（现在仍留 `10 条「页面可打开」` 这处子计数）。
  - `packages/dsh-harness/tests/pages/page-catalog.mjs:10/37`：`12 条 cockpit.page.*`（契约里实际 10 条 immutable 页面 key）与 `horon 四页`。
  - `docs/dsh-0.3-compat.md:19`：`10 页基线`（现役 12 页）。
  - `libs/dsh-api/dsh-api.md:27`：`10 个页面 key 对应 30 条使用`（生成物；文案源在 `libs/dsh-api/scripts/inventory.mjs:535`，不在 ME4 地界）。
  - `modules/memory/README.md:5-6`：「旧包与旧控制台的删除留 ME4」——ME4 已删。
  - `modules/shell/src/client/cockpit/pages.ts:8`：「现役只剩 dsh-horon」——不在 ME4 可写清单，BLOCKED 4 已记录。
- `docs/plan/worklog/me4/RESULT.md:12` 把 worklog 提交写成 `09a9a52`；`09a9a52` 是悬挂提交（`git merge-base --is-ancestor 09a9a52 HEAD` 为假），分支上实际是 `c6cebd9`；`PROGRESS.md` 写的「`git log -1`」是对的。
- 端口与进程：最后一次运行结束后 `ss -ltn` 无 13232 监听、`pgrep -af chk-me4` 为空；K13/check-isolated 各自的临时根已清；`check/run-check.sh` 成功时会删掉 `/home/xirizhi/work/tmp/2026-12-23/chk-me4/`（失败才保留供排查）。

## 未做 / 限制

- 没有在 `refactor/harness` 的**当前** tip 上复跑：我检查期间它已从 ME4 合入态 `2471548` 前进到 `c301670`（R1，基线 1190）；本报告按 `2471548` 复现 ME4 的 1179，避免把后续包的基线当成 ME4 的。
- 没有执行 GitHub Actions workflow、没有做真实 Release/npm 发布；只做了 YAML 解析、step 检查与 `release-meta` 解析。
- 没有跑 `visual:design`（要真实浏览器页面截图）与 `pnpm run verify` 全量聚合命令；其组成门禁已在 §5 逐条跑。
- 旧包 host-smoke 的 88 条断言没有逐条重跑（旧包已删）；我用 needle 对拍判断覆盖去向，结论是只有 skills provider/渲染这块缺。

## 给主会话的建议

1. 引用 ME4 基线时用 `2471548`（9 项 1179），不要用移动后的 `refactor/harness` 或 `wp/me4` 里未重录的 `verify-baseline.json`（10 包 1539）。
2. 决定是否在 `modules/memory/test` 补 1–2 条 skills provider / `renderHoronSkill` 测试：host-smoke 删后这是模块里唯一完全没有覆盖的默认开启行为（ME1 CHECK §1.4 已提）。
3. 若要保留「生成器不许漏掉撞车」的原意，给 `add-page` 的页面 key 碰撞留一个可注入的 usage/tree 测试口，否则页面 key 撞名分支会一直无覆盖（当前变异 B 仍绿）。
4. 认可或回退 4 个越界小改；其中 `tools/generators/test/generators.test.mjs` 是 `tools:test` 转绿必需，`tools/eslint.boundaries.config.mjs` 去掉 `dsh-horon` 后仍有 `**/packages/dsh-*` 相对路径规则兜底。
5. 按「只走 GitHub Release」收尾：删或明确保留 `Publish to npm (optional)`，修 `README.md:45-48/172`，并给 `packages/dsh-mobile-plugin/docs/market/*.yml` 与 `verify.yml` 的市场 guard 一个明确归属。
6. 发版包缺 `horon-src/skills` 这一条在 ME4 合入态仍是 TODO；R1 之后已在 `refactor/harness` 做 0.1.0，引用时用新证据、别再用 ME4 的 TODO 当现役缺口。
7. 把 K13 文档剩余旧数字、`docs/dsh-0.3-compat.md:19`、`modules/memory/README.md:5-6`、`module.json` 的旧措辞一并清掉（`libs/dsh-api` 的 10 页文案要改 `inventory.mjs` 才会同步）。
8. 收尾 ME3 CHECK 建议 2：`consoleApi.graph()/concept()` 要么删、要么注明「旧控制台遗留」，并修 `worklog/me3/RESULT.md:144`；ME4 没有做这一步。
9. 修 `worklog/me4/RESULT.md` 的 worklog 提交哈希（`09a9a52` → `c6cebd9`），别把悬挂提交当分支事实引用。
