# ME4 · 验收证据（实际命令与输出）

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/me4`，分支 `wp/me4`，基于 `refactor/harness` 的 `c41dd25`
（合并态 10 包 1539）。原始日志在 `docs/plan/worklog/me4/evidence/`。

## 提交

```
3ca7bfb chore(release): 删掉 dsh-horon 专属发版步骤，npm/市场残留标 TODO（ME4）
1f51bac chore(memory): 删除最后一个旧包 packages/dsh-horon；契约守卫 horon 条目 source 迁 modules/memory（ME4）
de5ce2e docs(gates): 现役引用改到模块；基线改 9 项 1179；修两处既有红（ME4）
c6cebd9 docs(plan): ME4 worklog（PROGRESS / BLOCKED / RESULT + evidence）（ME4）
```

> 第二轮（检查退回项）从 `refactor/harness` 的 `57c4fa3` 合入（`git merge refactor/harness`，含 CR2 返修与 R1）
> 后继续，提交与证据见文末「第二轮」一节。

## 1. 删包与安装

```console
$ git rm -r packages/dsh-horon && rm -rf packages/dsh-horon
$ ls packages/
devtools  dsh-harness  dsh-mobile-plugin  protocol  remote-engine  test-fixtures
$ grep -n "dsh-horon" pnpm-lock.yaml           # 无输出（只删了空的 importer 两行）
$ pnpm install --frozen-lockfile --offline
Lockfile is up to date, resolution step is skipped
Done in 48ms using pnpm v12.16.1               # exit=0
```

- 删前 `git status --porcelain packages/dsh-horon` 为空：旧包目录里没有 `lib/`、`dist/`、`.build/` 之类的
  未跟踪构建残留；删后磁盘上也没有 `packages/dsh-horon` 目录。
- 先跑过一次不带 `--frozen-lockfile` 的 `pnpm install --offline`，它把 schemastery `3.20.1→3.20.0` 等
  无关解析一起改了（锁文件 55 增 113 删）——已 `git checkout -- pnpm-lock.yaml` 回退，改成像 OLD3 那样
  只删空 importer 两行，再 `--frozen-lockfile` 复核。
- 旧包 56 个已跟踪文件删除（`git show --stat 1f51bac`）；`modules/memory` 已自带 `console_api.py` / `graph.py` / `web/` / `horon-project/` /
  `tag_plugins/` / `locale/` / `horon.lock.json` / `requirements.lock.txt`，不引用旧包路径
  （`grep -rn "packages/dsh-horon" modules/memory/test` 只命中自己的 `packages/dsh-harness/dist`）。

## 2. 九项 verify（一条命令，全部 `--skip-nx-cache`）

```console
$ NODE_ENV=test pnpm -s nx run-many -t verify \
    -p kernel,dsh-harness,ui,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials \
    --skip-nx-cache --outputStyle=static
 NX   Successfully ran target verify for 9 projects and 29 tasks they depend on
EXIT=0
```

| 项目 | 实际 | 基线 |
| --- | --- | --- |
| `kernel` | `ℹ tests 104 / pass 104 / fail 0` | 104 |
| `dsh-harness` | `ℹ tests 31 / pass 31 / fail 0` | 31 |
| `ui` | `ℹ tests 13 / pass 13 / fail 0` | 13 |
| `mod-shell` | `ℹ tests 84 / pass 84 / fail 0` | 84 |
| `mod-context-domains` | `ℹ tests 134 / pass 134 / fail 0` | 134 |
| `mod-archify` | `ℹ tests 8 / pass 8` + `Tests 230 passed (230)` = 238 | 238 |
| `mod-distribution` | `ℹ tests 49 / pass 49 / fail 0` | 49 |
| `mod-memory` | `ℹ tests 383 / pass 383 / fail 0` | 383 |
| `mod-credentials` | `ℹ tests 143 / pass 143 / fail 0` | 143 |

合计 **1179**（1539 − 360），没有一项下降。原始输出：`evidence/verify-9.out`。

## 3. 契约守卫（horon 条目迁 `modules/memory/**`）

```console
$ pnpm -s nx run contract-guard:verify --skip-nx-cache       # exit=0
contract-guard: 不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条（后两组不参与失败判定）。
contract-guard: PASS
report.mjs: docs/contracts/external-identifiers.md 已同步（不可变 41 + 允许变更 11 + 随 M4 搬走 8 = 60 条）
```

搬了 13 条 `source`（`value` / `match` / `kind` 一字未改）：

| 标识 | 新 source |
| --- | --- |
| `route.horon.prefix` `/dsh-horon` | `modules/memory/src/host/console.ts:15`（`const ROUTE`） |
| `data.horon.dir` `~/.horon/` | `modules/memory/src/host/paths.ts:50` |
| `data.horon.project-dir` `docs/horon` | `modules/memory/src/host/project.ts:11` |
| `storage.horon.theme` `horon:theme` | `modules/memory/web/theme.js:9` |
| `cockpit.page.horon` / `-graph` / `-settings` / `-maintenance` | `modules/memory/module.json:16 / 23 / 30 / 37` |
| `skill.horon-cli` / `skill.horon-project` | `modules/memory/src/host/skills.ts:238 / 252` |
| `tool.horon` `horon` | `modules/memory/src/host/tool.ts:73` |
| mutable `package.dsh-horon` | `packages/dsh-harness/package.json:2`（同 SH5/OLD3/CR2 删包口径） |
| mutable `skill-provider.horon` | `modules/memory/src/host/skills.ts:14`（provider 名现为 `harness-memory`） |

**反向验证（改坏一条 horon `match` → 红 → 还原绿）**：

```console
# 把 route.horon.prefix 的 match 改成 ['"]/dsh-horon-v2['"]
$ pnpm -s nx run contract-guard:verify --skip-nx-cache       # exit=1
FAIL route.horon.prefix  [http-route-prefix]  /dsh-horon  @ modules/memory/src/host/console.ts:15
contract-guard: 不可变 41 条（失败 1 条），…
- MISSING route.horon.prefix (/dsh-horon) @ modules/memory/src/host/console.ts:15:
  声明行 modules/memory/src/host/console.ts:15 不含 /['"]/dsh-horon-v2['"]/（实际: const ROUTE = '/dsh-horon'）；
  全仓源码扫描 0 处匹配 /['"]/dsh-horon-v2['"]/

# 用 byte-identical 备份还原（cp /tmp/me4-identifiers.json.bak tools/contract-guard/identifiers.json）
$ pnpm -s nx run contract-guard:verify --skip-nx-cache       # exit=0
contract-guard: 不可变 41 条（失败 0 条），… PASS
report.mjs: docs/contracts/external-identifiers.md 已同步（41 + 11 + 8 = 60 条）
```

证据：`evidence/reverse-red.out`、`evidence/reverse-green.out`。

## 4. 其它门禁（全部 `--skip-nx-cache`，一次跑完记录在 `evidence/gates.out`）

| 命令 | 结果 |
| --- | --- |
| `pnpm -s nx run dsh-harness:manifest:check` | exit=0（清单与三份生成物一致） |
| `pnpm -s nx run dsh-harness:build` | exit=0，`harness build ok: lib/index.js + 7 个模块行入口；dist 入口 client.js + 块 …；页面 12 个，require.async 12 处` |
| `pnpm exec eslint --no-error-on-unmatched-pattern modules` | exit=0（无输出）；另跑 `… modules libs packages/dsh-harness tools/design tools/harness-manifest tools/generators` 也 exit=0 |
| `pnpm -s nx run tools:test` | exit=0，`ℹ tests 22 / pass 22 / fail 0`（见第 6 条：修了既有红） |
| `pnpm -s nx run workspace-tools:deps` | exit=0 |
| `node tools/design/cli.mjs lint --all --fail` | exit=0，`{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0}` |
| `node tools/design/cli.mjs baseline --check` | exit=0，`基线 0 条；当前 0 条；无变化` |
| `node tools/design/tokens.mjs audit` | exit=0，`3 个设计，20 个角色，66 项对比 ✔ 通过` |
| `pnpm -s nx run workspace-tools:dsh-compat` | exit=0，`6 packages accept 0.3.0-rc.1/.3/.4; 732 files scanned, 0 unguarded removed-API` |
| `pnpm -s nx run workspace-tools:mobile-runtime` | exit=0，`errors=0 warnings=0 publishable=1` |
| `pnpm -s nx run contract-guard:verify` | exit=0（见第 3 条） |
| `node libs/dsh-api/scripts/inventory.mjs --check` | exit=0，`inventory:check ok`（先跑 `--write`：68 uses / 35 names） |
| `pnpm -s nx run agent:test` | exit=0，`ℹ fail 0` |
| `node tools/design/install-targets.mjs --check` | exit=0，`all 7 projects carry the lint:design target` |
| `node --test tools/design/test` | exit=0，`ℹ tests 104 / pass 104 / fail 0` |

## 5. K13（`K13_PORT=13229`、`K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-me4`）

```console
$ cd packages/dsh-harness && K13_PORT=13229 K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-me4 \
    K13_DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js pnpm exec playwright test
[k13] 隔离 DSH 已启动：http://127.0.0.1:13229/?token=…
[k13] DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-me4/home（DSH 进程 /proc environ 已核对）
[k13] 已装现役装配：dsh-harness
  ✓  1 页面目录 page-catalog 与 baseline 一致（key / 顺序 / 标签 / 选择器 / 白名单）
  ✓  2 驾驶舱标签与 baseline 一致（顺序 / key / 标签）
  ✓  3–16 页面可打开（设计系统 / 架构建模 / Horon 记忆 / 图谱 / 配置 / 凭证库 / 维护 / 审核 / 解剖 / 技能 / 技能预设 / 插件更新 + 默认装配自洽 + 凭证库页）
[k13] 合计：控制台 error 0；未捕获异常 0；失败请求 0（白名单命中 8 条）
[k13] 清理：DSH 与假 Vaultwarden 已停止；端口 13229 空闲；临时目录已删除（home / home-user / stage / certs / artifacts）
  ✓ 17 汇总：所有页面均已打开，控制台 0 error / 0 未捕获异常 / 0 失败请求（白名单除外）

  17 passed (2.1m)                     # EXIT=0
```

证据：`evidence/k13.out`。只装 `dsh-harness`（12 页，六页 Horon 在内），未用 `K13_UPDATE_BASELINE=1`，
没改 `baseline.json` / `page-catalog.mjs` 的期望值（只改了两处注释/文档）。

## 6. `check-isolated.mjs`（`HARNESS_CHECK_PORT=13230`、`HARNESS_CHECK_ISO_ROOT=.../iso-me4`）

```console
$ HARNESS_CHECK_PORT=13230 HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-me4 \
  node tools/harness-manifest/check-isolated.mjs
   隔离 DSH_HOME：/home/xirizhi/work/tmp/2026-12-23/iso-me4/home
   13230 端口已释放：true
   残留进程（13230）：无
结果：50 PASS / 0 FAIL
隔离 DSH 验证通过                        # EXIT=0
```

跑了两遍（改完 `packages/dsh-harness/README.md` 与 `check-isolated.mjs` 的注释后复跑一遍），都是
**50 PASS / 0 FAIL**；期望的行 / 页面从模块清单推导（根行 + 6 模块行 = 7 个宿主行 + 根行；12 页），
删旧包后仍全过。证据：`evidence/check-isolated.out`、`evidence/check-isolated-rerun.out`。

## 7. 两处既有红（合并态 `c41dd25` 就红，ME4 验收项要求绿；都没放宽断言）

1. `tools:test` 22 条里 1 条红：`generators.test.mjs:109` 的夹具断言「`modules/memory` 页面 key 以
   `harness-` 开头」——ME2 把占位页 `harness-memory` 换成六个冻结 key 后不成立。改成走同一个 `/撞车/`
   fail 分支里仍可构造的「组件文件已存在」（`FakeTree` 里预置 `modules/memory/src/client/ZzprobePanel.tsx`，
   `pageId: zzprobe`），仍断言非法 page-id 被拒、撞车被拒，并**新增**「撞车时不改清单、不写任何文件」。
   失掉的「页面 key 撞名」覆盖见 `BLOCKED.md` 2。改后 `tools:test` 22/22。
2. `node --test tools/design/test` 104 条里 1 条红：`extract.test.mjs` 的 discover 快照还列着
   `packages/dsh-horon/*` 与已不存在的 `MemoryPage.tsx`，缺 credentials 与 memory 六页。任务书把
   `tools/design/test/extract.test.mjs` 列进 ME4 清理面，按 `discoverProjects` 实际输出重写整张快照
   （127 个文件），断言仍是精确 `assert.deepEqual`。改后 104/104。

## 8. `pnpm agent:verify`（如实报红，原因见 BLOCKED 1）

```console
$ pnpm agent:verify --json        # exit=1
摘要: 6/7 道门禁通过；10 个包 1179 个测试（fail=0, skipped=0）；未通过：nx-verify
gate agent:selftest ok · workspace-tools:boundaries ok · workspace-tools:dsh-compat ok ·
workspace-tools:selftest ok · workspace-tools:mobile-runtime ok · contract-guard:verify ok
pkg [ok] dsh-harness 31 · kernel 104 · mod-archify 238 · mod-context-domains 134 · mod-credentials 143 ·
  mod-distribution 49 · mod-memory 383 · mod-shell 84 · ui 13（逐个与基线一致）
pkg [fail] dsh-horon — 没有 verify target
错误: [verify-target-missing] (nx-verify) dsh-horon: 在验证范围内，但 Nx 找不到它的 verify target
```

`tools/baseline/record.mjs`（`PACKAGES` 9 项、`EXPECTED` 合计 **1179**）与 `tools/baseline/README.md`
已改；`verify-baseline.json` 未动（任务书要求主会话重录）。证据：`evidence/agent-verify.json`。

## 9. 现役引用清理范围（残余只剩历史/出处/冻结值）

- `.github/workflows/release.yml`：删「Read pinned Horon source (dsh-horon)」（checkout `.horon-src`）与
  「Generate package inputs (dsh-horon skills + source)」；头注释/`workflow_dispatch` 例子改 `dsh-harness`；
  市场条目说法删掉，npm 发布保留为可选并标 `TODO(ME4)`；`dsh-harness` 发版路径（verify → pack → 版本化
  Release → `<dir>-latest` 别名 → 自检 200）未改；YAML 可解析、16 个 step。本地未执行 workflow。
- 根 `README.md` / `AGENTS.md` / `package.json`：删旧包条目与安装命令，记忆模块写成宿主 + 六页；
  发版章节改「只走 GitHub Release、市场条目停更」，并新增「记忆模块（原 dsh-horon）的发布 TODO」。
- `tools/design/{install-targets.mjs,lib/{baseline,contracts,discover}.mjs,test/extract.test.mjs,visual/{targets.json,README.md}}`。
- `tools/eslint.boundaries.config.mjs`（旧插件包清单去掉 `dsh-horon`）、`tools/agent/README.md`（例子 +
  现状注记）、`tools/generators/drill.mjs`（注释）、`tools/harness-manifest/{README.md,check-isolated.mjs}`。
- `docs/dsh-0.3-compat.md`（horon 行改成 `~~dsh-horon~~ 已并入 dsh-harness` 同款）、
  `packages/dsh-harness/{README.md,tests/pages/README.md,tests/pages/page-catalog.mjs}`（页数 12 / 六页 /
  四条白名单；未动期望值）。
- 生成物重生成：`docs/contracts/external-identifiers.md`（report.mjs）、`libs/dsh-api/{api-inventory.json,dsh-api.md}`
  （inventory --write；旧包的 100+ 处使用消失）。
- 残留的 `dsh-horon` 字面量只剩：冻结标识值（`/dsh-horon` 路由、`dsh-horon` 页面 key、`docs/horon`、
  `horon-cli` 等）、`docs/plan/**` 与 `docs/mobile/architecture-review.md` 等历史文档、`modules/memory/**` 的
  「搬自旧包」出处注释、以及 `tools/agent/test/summary.test.mjs` / `tools/mobile/test/check-mobile-runtime.test.mjs`
  / `libs/kernel/test/*.test.ts` / `modules/context-domains/test/*` 里当夹具用的旧包名。

## 10. 工作树与清理

```console
$ git status --porcelain | wc -l
0
$ ss -ltnp | grep -E "1322[89]|13230" || echo 空闲          # 13228 / 13229 / 13230 全空闲
$ ls /home/xirizhi/work/tmp/2026-12-23/ | grep iso-me4      # 无（跑完已删）
$ ps -eo pid,args | grep -E "iso-me4|playwright|check-isolated" | grep -v grep
 2829495 node tools/harness-manifest/check-isolated.mjs    # 不是本包的：cwd=…/chk-cr2/merged、port 13231、HOME=…/chk-cr2/…
```

本包起的 DSH / Playwright / 假 Vaultwarden 进程都随脚本收尾杀干净（K13 自己核对 13229 空闲并删临时目录；
check-isolated 输出「13230 端口已释放：true / 残留进程（13230）：无」），隔离目录 `iso-me4` 已删。
唯一还活着的那条 `check-isolated` 是别的检查会话（`chk-cr2/merged`，端口 13231）的，没动它。

---

# 第二轮（检查退回项，起点 `57c4fa3` = `refactor/harness` 合入后）

先 `git merge refactor/harness`（含 CR2 返修与 R1），主线基线变成 9 项 **1190**（`dsh-harness` 35、
`mod-archify` 240、`mod-memory` 385、`mod-credentials` 146）；R1 同时把 `release.yml` 收成「只发
`dsh-harness`、只走 GitHub Release」。本轮证据在 `evidence/r2/`。

## R2-1. 补 skills provider 覆盖（检查第 1 条，最实的一条）

新增 `modules/memory/test/skills-provider.test.mjs`（8 条），断言逐条对照现模块实现，内容对齐旧包
`test/host-smoke.mjs` 的 skills 段（`git show c41dd25:packages/dsh-horon/test/host-smoke.mjs`）：

| 测试 | 覆盖 |
| --- | --- |
| `renderHoronSkill：正常模型手册的改写` | 旧 host-smoke 的 47 条 needle 里 skills 相关的全部（登录句 / 启动清单 / 四种角色 / 自省 / 起名编号 / Tag 行 / `list_concepts`→`list_tags` / Tag 成员列表 / 电路段 / 守卫尾句 / 推荐段落 / delete 说明 / 19 个 banned 串），再加模块自己的登录句与「python → `horon` 工具」入口改写 |
| `parseSkill` | frontmatter 缺失报错、name/description/content 切分 |
| `horonSkillFile` | 源码 `.agents/skills/horon-cli/SKILL.md` 优先；源码与模块都没有 → `null`（不抛） |
| `registerSkills：两个 skill 经 provider 可列可读` | `list` 恰好 `['horon-cli','horon-project']`；每个候选的 `provider/source/invocation/resourceBase/locator/rank`；`get(horon-cli)` 正文 === `renderHoronSkill(手册)`；`get(horon-project)` 正文的 3 轮读取流程 / 不符格式 / 叶子约 1500 字 / 未初始化提示 / 无 cwd 提示 / 无遗留占位 |
| `registerSkills：skills:false 不注册；project:false 只列 horon-cli` | 关开关与「源码没有手册时只留项目 skill」 |
| `renderProjectSkill` | `{{HORON_PROJECT_DIR}}` / `{{HORON_INDEX}}` 替换、未初始化与无 cwd 两种提示、非法 projectDir 被拒 |
| `生产默认` | `settings({}).skills === true`（生产默认开启；旧 360 条测试都传 `skills:false` 的空白就在这里） |
| `装配接线` | `apply()` 在默认 `skills` 下注册一个 provider、两个 skill 可列可读且正文等于 rend 结果；`skills:false` 时 0 个 provider（真跑 local runtime fixture） |

```console
$ node --test modules/memory/test/skills-provider.test.mjs
ℹ tests 8 / pass 8 / fail 0                       # exit 0
$ NODE_ENV=test pnpm -s nx run mod-memory:verify --skip-nx-cache --outputStyle=static
ℹ tests 393 / pass 393 / fail 0 / skipped 0        # exit 0（385 → 393，+8）
 NX   Successfully ran target verify for project mod-memory and 4 tasks it depends on
```

## R2-2. 旧页面数 / 旧口径文字收尾（检查第 4、7 条）

- `packages/dsh-harness/tests/pages/README.md`：「10 条『页面可打开』」→ 12 条（R1 合入时其余
  「十个页面 / 15 条 / 10 个页面」已改，本轮补齐最后一条；表里凭证库在册、白名单已四条）。
- `packages/dsh-harness/tests/pages/{page-catalog.mjs,pages.spec.mjs}`：`12 条 cockpit.page.*` 改成
  「12 个页面 / 其中 10 个 key 在契约里（`horon-review`、`horon-dissection` 还没进契约）」；`horon 四页` →
  六页；spec 头注释「十个页面」→ 十二个。
- `docs/dsh-0.3-compat.md:19`：「10 页基线」→「12 页基线（ME3 加审核/解剖两页后）」。
- `modules/memory/README.md:5-6`：「删除留 ME4」→「删除已在 ME4 完成：`packages/dsh-horon` 不存在了」。
- `modules/shell/src/client/cockpit/{pages,registry}.ts`、`modules/shell/README.md`、
  `modules/shell/test/shell.cockpit.test.mjs:684`：双来源说明改成「ME4 后没有旧插件包，12 页全来自模块清单，
  槽通道留给独立插件」；memory 四页 → 六页 20/22/25/30/31/32。
- `modules/distribution/AGENTS.md`：「K13 装 dsh-harness + horon + credentials / 10 页基线」→「只装 dsh-harness / 12 页基线」。
- `skills/harness/SKILL.md`、`tools/generators/README.md`：棘轮口径改成 9 项 **1198** 与逐包数字；K13 口径改成
  「只装 dsh-harness / 12 页基线」。
- `tools/design/docs/CI.md`：`lint:design` 项目清单从「五个旧插件包 + …」改成现役 7 个模块/lib。
- `tools/harness-manifest/check-isolated.mjs:550` 注释「十个页面」→ 十二个。
- `libs/dsh-api`：`dsh-api.md:27` 的「10 个页面 key 对应 30 条使用」是 `inventory.mjs` 模板里的硬编码，
  只重生成不会变（现役 `page` 计数是 0：页面在装配包入口按清单遍历登记，没有字面量 key）。所以改了模板
  一处（`libs/dsh-api/scripts/inventory.mjs` 的口径句）与 `libs/dsh-api/README.md` 的同一句话，再
  `inventory.mjs --write` 重生成；`--check` 通过（68 uses / 35 names）。
- `tools/baseline/{record.mjs,README.md}` 数字对齐主线并加上本轮：9 项 **1198**（README 表逐包更新）。

## R2-3. npm / 市场残留（检查第 5 条）

合入 R1 后 `.github/workflows/release.yml` 已由 R1 收成「只发 `dsh-harness`、只走 GitHub Release」；
本轮核对并记录，不再重复改：

```console
$ node -e "…js-yaml.load(release.yml)…"
yaml ok; steps = 12
 - actions/checkout@v4 / pnpm/action-setup@v4 / actions/setup-node@v4
 - Resolve and validate release tag → Install → Verify → Pack → Probe npm layout → Checksums
 - Create versioned GitHub Release → Verify the download URLs → Summary
env keys: [ 'NODE_ENV' ]                    # 没有 HAS_NPM_TOKEN
$ grep -n "npm publish\|HAS_NPM_TOKEN\|NPM_TOKEN\|market" .github/workflows/release.yml
（无输出）
```

- 结论：**没有** `Publish to npm (optional)` 步骤、没有 `NPM_TOKEN`、没有市场步骤；`NODE_ENV` 之外没有 env。
  发布链 = `verify` → `pack:release`（构建 + 模块资产校验 + `npm pack`）→ `release:probe`（npm 布局探针）→
  校验和 → 版本化 Release `dsh-harness-v<version>`（`dsh-harness-<version>.tgz` + 稳定别名 `dsh-harness.tgz`
  + `SHA256SUMS.txt`）→ 两个下载地址 200。
- 「`latest` 别名 Release」在 R1 的设计里**已不存在**（R1 把稳定别名做成每个版本化 Release 里的
  `dsh-harness.tgz` 资产；安装地址 `releases/download/dsh-harness-v<version>/dsh-harness.tgz`）。这是主线
  决定，本轮不改；RESULT 按实际形态记录。
- 根 `README.md` / `AGENTS.md` 的 npm/市场文字在 R1 合入时已经改成「不发 npm、不做市场条目、不需要
  `NPM_TOKEN`、只走 GitHub Release」（`README.md:123-159`、`AGENTS.md:80-86`），只剩「说明为什么没有」
  的句子，不是旧教学。
- 移动端市场条目（`packages/dsh-mobile-plugin/docs/market/*.yml`、`extension-registry` 与 `verify.yml`
  的 `Extension market manifest guard`）不在 ME4 地界，归 M4 搬回旧仓时处理 → `BLOCKED.md` R2-3。

## R2-4. `consoleApi.graph()/concept()` 死代码（检查第 8 条 / ME3 建议 2）

`modules/memory/src/client/kit/console-api.ts` 删掉 `graph` / `concept` 两个方法，`kit/types.ts` 的
`ConsoleApi` 同步删掉两条签名（注释改成「七个方法」）。两个方法在新页面里零调用（审核/解剖只调用
reviews / approve / rollback / audit / sessions / search / neighborhood）。`mod-memory:verify` 的 typecheck
与 393 条测试都过。

**ME3 勘误**（`docs/plan/worklog/me3/RESULT.md` 原位加勘误段）：旧 `web/graph-view.js:412` 调过
`api.graph`（`const graph = await api.graph(session ?? getSession())`），只有 `concept` 是从未调用过的；
「旧 web 视图也没调用」说错。驾驶舱「图谱」页改用宿主 `/dsh-horon/_dsh/graph`，所以这两个方法在新页面里
才是真死代码。

## R2-5. 记录勘误（检查第 9 条）

`docs/plan/worklog/me4/RESULT.md` 的 worklog 提交哈希 `09a9a52`（悬挂，已不存在）→ `c6cebd9`（第一轮
实际提交）。本轮提交见文末。

## R2-6. 生成器 page-key 撞名分支（检查第 2 条 / BLOCKED R1-1）

不再只留 BLOCKED：给 `add-page` 加了 `options.usage` 测试口（`const usage = options.usage ?? collectUsage({ root: ROOT })`，
只给自测注入，Nx schema 不暴露），`tools/generators/test/generators.test.mjs` 现在把两文撞车都钉住：

- 真实清单事实：`[...collectUsage().pageKeys].every(k => !k.startsWith('harness-'))` 为真（12 个页面 key 都是
  冻结旧 key），所以页面 key 撞名在真实仓库不可达 —— 测试注入一份真实 usage + `harness-zzprobe`；
- A. 组件文件已存在（假 tree 预置 `ZzprobePanel.tsx`）→ `/撞车/`；
- B. 页面 key 已被占用（注入 `harness-zzprobe`）→ `/页面 key harness-zzprobe 已被占用/`；
- 两支都断言「撞车时不改清单、不写任何文件」。

**变异证明（真跑，改坏→还原）**：

```console
# 删掉 add-page 的 `if (usage.pageKeys.has(pageKey)) …` 分支
$ node --test tools/generators/test
ℹ fail 1   expected: /页面 key harness-zzprobe 已被占用/      # MUTATION_EXIT=1
# 从 /tmp 备份还原
$ node --test tools/generators/test
ℹ tests 22 / pass 22 / fail 0                                 # 绿
```

## R2-7. 本轮验收命令与输出

```console
$ pnpm -s nx run mod-memory:verify --skip-nx-cache --outputStyle=static
ℹ tests 393 / pass 393 / fail 0 / skipped 0        # exit 0
$ pnpm -s nx run tools:test --skip-nx-cache --outputStyle=static
ℹ tests 22 / pass 22 / fail 0                      # exit 0（含上面两支撞车与变异证明）
$ pnpm -s nx run dsh-harness:test --skip-nx-cache --outputStyle=static
ℹ tests 35 / pass 35 / fail 0                      # exit 0（harness-manifest:test 在 dsh-harness:test 里）
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）  # exit 0
$ NODE_ENV=test pnpm -s nx run-many -t verify -p kernel,dsh-harness,ui,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials --skip-nx-cache
 NX   Successfully ran target verify for 9 projects and 29 tasks they depend on   # exit 0
 104 + 35 + 13 + 84 + 134 + (10+230) + 49 + 393 + 146 = 1198
$ pnpm agent:verify --json
ok=true · 7/7 道门禁通过 · 9 个包 1198 个测试（fail=0, skipped=0）· errors=[]      # exit 0
 pkg mod-memory ok tests=393 · 基线 385，+8（基线可更新）   # verify-baseline.json 未改（主会话重录）
其余 8 包与基线逐项一致
```

其它门禁：`eslint`（modules/libs/dsh-harness/tools）exit 0、`dsh-api:verify` exit 0、`inventory --check` ok、
`contract-guard:verify` PASS（41/0）、`dsh-harness:build` ok（12 页 / require.async 12 处）。

隔离 DSH（改完页面代码后复跑）：

```console
$ cd packages/dsh-harness && K13_PORT=13229 K13_ISO_ROOT=…/iso-me4 pnpm exec playwright test
  ✓ 17 passed (2.1m)            # EXIT=0；[k13] 清理：端口 13229 空闲、临时目录已删除
$ HARNESS_CHECK_PORT=13230 HARNESS_CHECK_ISO_ROOT=…/iso-me4 node tools/harness-manifest/check-isolated.mjs
结果：54 PASS / 0 FAIL            # EXIT=0；13230 端口已释放：true / 残留进程（13230）：无
```

（50 → 54 是合入主线后 check-isolated 自己的断言变多，不是本轮新增要求。）

## 第二轮提交

```
c59e178 feat(memory): 补 skills provider 覆盖（旧 host-smoke 的 skills 段，+8）；删 consoleApi 的 graph/concept 死方法（ME4 R2）
6dad4ae docs(gates): 旧页面数/旧口径收尾（12 页、六页 Horon、9 项 1198）；libs/dsh-api 口径句改成现状（ME4 R2）
bf1d35d test(generators): add-page 撞名两支都覆盖（options.usage 测试口）（ME4 R2）
<本次 worklog 提交> docs(plan): ME4 第二轮 worklog（PROGRESS / BLOCKED / RESULT + evidence/r2）（ME4）
```

（worklog 提交就是本分支的 HEAD，用 `git log -1 --format=%h` 取；上面三个是它的父提交。）
