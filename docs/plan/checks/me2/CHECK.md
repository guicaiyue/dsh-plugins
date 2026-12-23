要加限定条件（三条条件见「总判断」；四页搬运保真、374 测试、共享测试改法、check-isolated 45 PASS 均复现，未发现产品功能回归）

# ME2 检查报告（检查子代理 me2-check）

- 检查对象：工作树 `/home/xirizhi/work/worktrees/dsh-plugins/me2`，分支 `wp/me2`，HEAD `df28d01`（ME2 提交 `e0a41a1`、`b7c8077`、`ec49f53`、`df28d01`；旧包 `packages/dsh-horon/**` 只读）。
- 我**没有**写过被检查的代码。只写了本工作树的 `docs/plan/checks/me2/**` 与 `/home/xirizhi/work/tmp/2026-12-23/chk-me2/`；所有改坏/构建都在副本里做，工作树里开发文件一个字节没改（脚本第 6 节核对：`git status --porcelain` 除 `docs/plan/checks/me2` 外为空、`git diff 2416652..HEAD -- packages/dsh-horon` 为空）。
- 没读写 `~/.dsh`、没碰 `~/.horon`、没碰 `dsh-dev`、没访问 `:13080`/`:3080`、没 push、没全局安装。
- 一键重跑：`bash docs/plan/checks/me2/check/run-check.sh`（最后一次运行：**31 PASS / 0 FAIL**，见文末）。

## 总判断：要加限定条件

产品与验收命令本身站得住：四页搬运逐项对得上、`mod-memory` 374/0/0、共享测试改动没有放宽原意、`check-isolated` 45 PASS 可复现、地界干净。**但有三条必须写进结论**：

1. **`check-isolated.mjs` 只钉 `DSH_HOME`，不隔离 `HOME`/`HORON_HOME`。** 开发记录的那次 45 PASS 是在真实 `HOME` 下跑的：`docs/plan/worklog/me2/evidence/check-isolated.txt` 里配置页文本写着「默认：/home/xirizhi/.horon」，说明四页 Horon 把默认数据目录解析到了真 `~/.horon`；`/dsh-horon/_dsh/status` 会对 `~/.horon/runtime/local/venv/bin/python` 做 `existsSync`、存在时 `readFileSync(.horon-lock-hash)`（只读、不写；工作树无 horon-src 时 `ready=false`，维护页不会自动 `list_tags`）。我在外部加 `HOME=/home/xirizhi/work/tmp/2026-12-23/chk-me2/iso/home` 后 45 PASS 复现，且隔离 HOME 下没有创建 `.horon`。→ **以后复跑必须额外隔离 HOME（或给脚本补 HOME / 给 memory 行配 `dataDir`）**；在带 horon-src 的发布构建上，若真实 `~/.horon` 里 venv 已就绪，维护页会自动对真数据跑 `list_tags`，这条隔离缺口就不是只读了。
2. **`mod-memory:test` 的 nx `inputs` 不含它实际执行的 `packages/dsh-harness/dist/**`。** 实测：在副本里改 `packages/dsh-harness/src/client/entry/labels.ts` 后，`dsh-harness:build` 重跑，但 `mod-memory:test` 直接「existing outputs match the cache」缓存命中；只跑 `pnpm nx run mod-memory:verify` 会拿到旧结果（`dsh-harness:test` 的 inputs 是项目文件，会兜住入口变化；`modules/shell/test` 的 inputs 已显式列了 `dist/client.js` 与它的页面块，`mod-memory` 没列）。→ **建议把 `dist/client.js` 与四个 Horon 块（或 `dist/**/*.js`）加进 `modules/memory/project.json` 的 `test.inputs`**。
3. **`check-isolated.mjs` 依赖 zh 界面。** 我用 `LANG=C.UTF-8` 复跑：开屏弹窗按钮变成英文，`dismissDialogs` 只找「继续 / 关闭」，遮罩挡住左侧「集合」行，`hover` 10s 超时，22 PASS 后 FAIL（`FAIL 异常：locator.hover: Timeout 10000ms exceeded`）；用默认 `LANG=zh_CN.UTF-8` 复跑 45 PASS / 0 FAIL。→ **复跑要写清 `LANG=zh_CN.UTF-8`**（或把弹窗关闭改成不依赖中文按钮名）。

除此之外没找到功能回归。

---

## 1. 页面搬运保真：旧 `packages/dsh-horon/client.js`（3172 行）vs `modules/memory/src/client/**`

**做法**：先逐文件通读旧四页与新拆件（`ConsolePage`/`GraphPage`+`graph/*`/`SettingsPage`/`MaintenancePage`+`maintenance/*`、`install.ts`、`styles.ts`、`kit/*`），再跑机器对比（脚本第 2 节）。

机器对比（脚本实际输出）：

```console
== 2. 页面搬运保真：旧 client.js vs modules/memory/src/client/**
    zh: old=218 new=218 missing=[] extra=[] diff=0
    en: old=218 new=218 missing=[] extra=[] diff=0
    CSS: old=7770B new=7770B equal=true
    className: old=45 new=45 旧有新无=[] 新有旧无=[]
    元素 tag 计数差: [["style",1,0]]
    属性: 旧有新无=[] 新有旧无=["data-harness-page"]
    t() 键: old=216 new=213 只在旧代码里=["graphNav","maintNav","nav"]
  PASS 文案 218 键 zh/en 逐字一致、CSS 逐字一致、45 个类名一致、元素 tag 计数一致、t() 键只少页面标签 3 键
```

逐项判断：

- **文案**：中英文各 218 键，key 集合与字串逐字相同（含 `{name}` 占位符）。`nav`/`graphNav`/`maintNav` 三个键仍在表里，只是不再被 `t()` 调用 —— 页面标签改由 `modules/memory/module.json` 的 `label` + 内核文案表 `page.<key>.title` 提供（见第 3 节）。中文标签与旧 `nav`/`graphNav`/`sectionTitle`/`maintNav` 逐字一致；英文标签 `page.dsh-horon.title` 是「Horon Memory」，旧 `client.js` 字典 `nav` 是「Horon memory」，但旧包 `locale/en.json` 的 `nav` 就是「Horon Memory」，任务书要求「en label 照旧 `locale`」，所以按 `locale/` 为准没有错。
- **CSS**：7770 字节逐字相同（`.dshhw-*` 全保留）；唯一差别是 `<style>` 从每页的 `Styles` 组件改成入口 `installStyles()` 注入（可清理），`style` 元素计数 1→0 正是这处，符合任务书「改成可清理的注入」。
- **类名/属性/元素结构**：45 个 `className` 完全一致；元素 tag 计数（div 111 / button 23 / span 16 / strong 9 / svg 5 / g 5 / circle 9 / path 2 / rect 2 / line 1 / text 1 / input 4 / select 4 / option 6 / label 3 / dt 9 / dd 9 / dl 1 / textarea 1 / pre 3）除 `style` 外完全一致；`aria-label`/`aria-hidden`/`role`/`data-node-id`/`pointerEvents` 全保留，只多了要求的 `data-harness-page`。React `key` 字面量除页面 key（移到清单）与 `PANEL_ID` 外全保留。
- **交互/状态/降级态**（逐条对照旧实现与 `maintenance/` 九个 section 的 JSX，未发现丢失）：
  - 记忆页：首屏 `GET /status` + 2s 轮询、`POST /prepare`、`LocalStatus` 四态（就绪/准备中/失败/找不到 horon-src）、错误条「操作失败：{message}」、按钮 busy 文案 `saving`。
  - 配置页：`GET /config` 填 `draft`/`initial`、`GET /status` 3s 轮询、保存 `POST /config {config:draft}` + 「已保存，插件正在重载。」、还原回 `initial`、`POST /prepare {config:draft}`、`editable===false` 禁用保存并显示 `editBlocked`、加载中/失败分支、8 个环境变量字段与 placeholder/hint。
  - 图谱页：`GET /graph`、加载中「正在读取图谱…」、失败「加载图谱失败：{message}」+ 重试、刷新（loading 时禁用）、搜索/Tag/角色过滤、`显示 Tag 连线` 开关、选节点/悬浮/关闭详情、详情字段（ID/角色/Tag/when_to_read/degree/字节大小/active/lifespan/activation）、`读取正文` → `POST /maintenance/run {command:'read_concept',args:[String(id)]}`、读取中/失败文案、空图/过滤空两种占位、`当前显示 x / y 个节点`、图例统计与后端 `stats` 覆盖、确定性布局（黄金角/半径/标签避重叠/`maxLabels` 80/200）全部同值。
  - 维护页：九段顺序（说明书 / 只读命令 / 节点浏览 / 编辑 / 删除 / Tag 管理 / 推荐边 / 电路属性 / 最近操作）、三个说明书切换、`list_tags` 在 `ready` 时自动拉（不记历史）、只读命令 `audit/compile/suggest_name/read_hook/list_concepts` 的 `maintenanceArgs` 拼法、`commandPreview`/`commandSummary` 口径、写操作七类参数校验（`place` rank 1..1000000、`set` 的 role/lifespan/activation-rule/sensor_hook/tool_guard 与 `--jev-threshold` 0..1、`update` 拒绝 `-` 开头、`delete` 的 value kinds）、二次确认面板（完整命令预览 + 危险提示 + 确认/取消 + `writeBusy || !ready` 禁用）、写失败反馈、`create_tag`/`delete_tag` 成功后 `loadTags({record:false})`、历史最多 10 条/可清空/成功超时失败与 exit code/error、`local !== undefined && !ready` 的 `maintNotReady` 提示 —— 与旧代码逐条一致。
- **一处**：`adapterOptions` / `commandFields` 在 `model.ts` 用 `useMemo`（deps 分别是 `[]` 与 `[command, inputs]`），旧代码每次渲染重算；若页面因切换语言被父级重渲染，维护页这几个下拉/输入框的文案会停留旧语言直到命令或输入变化。当前不触发（页面自身不订阅 locale），属低风险提示，见「给主会话的建议」。

结论：**保真检查通过**，没有丢功能/丢文案/丢类名。

## 2. 共享套件与全局键

- **全局键不冲突**（grep 实际输出）：

```console
modules/archify/src/client/i18n.ts:22:export const TRANSLATE_GLOBAL = '__dshArchifyTranslate'
modules/context-domains/src/client/kit/index.ts:48:export const KIT_GLOBAL = '__dshContextDomainsKit'
modules/memory/src/client/kit/index.ts:23:export const KIT_GLOBAL = '__dshMemoryKit'
```

构建产物里也各 2 处（发布 + 摘除/读取）：`__dshMemoryKit`、`__dshContextDomainsKit`、`__dshArchifyTranslate` 互不覆盖。

- **卸载清理 + 重入（我自己跑的 vm 探针，脚本第 4 节）**：

```console
  ok apply#1 后套件已发布（页面块能拿到 __dshMemoryKit）
  ok apply#1 后活跃 dsh-horon 样式 1 份
  ok dispose#1 后套件摘掉（页面块因 __dshMemoryKit 缺失而拒绝挂载）
  ok dispose#1 后活跃样式 0 份
  ok apply#2（重入）后套件重新发布
  ok apply#2 后活跃样式仍 1 份（不叠标签）
  ok apply#3（未 dispose 再 apply）样式仍 1 份（幂等）
  ok 全部 dispose 后活跃样式 0 份
  PASS 重入探针：kit undefined→object、活跃样式各 1 份
```

结论：`dispose→apply` 后 kit undefined→object、活跃样式各 1 份，符合 M0 V1；记忆模块自己的测试覆盖了「dispose 后样式移除 + 套件摘除（再挂页报 `__dshMemoryKit`）」，但**没覆盖 dispose→再 apply**（`modules/context-domains/test/context-domains.entry.test.mjs` 有这条）；不是缺陷，是覆盖差。

- **一个边界**（不阻塞）：连续两次 `install(ctx)` 不 dispose，再 dispose 第二次，会把全局 kit 删掉而第一次的 install 还活着（`publishKit` 无引用计数；样式因为有 `querySelector` 幂等所以不受影响）。`context-domains` 同构同病。正常路径（harness 入口只装一次）不触发。**M3 统一建议**：把「发布全局套件 + 摘除」与「幂等注入样式 + 卸载」收进 `libs/ui` 或 kernel browser 的共享小工具（带引用计数或「最后一个 dispose 才摘」），三处（archify / context-domains / memory）共用，页面块里重复的 `kit()` 字面量桥也一并收口。

## 3. K13 四页归属（真 DSH：13221，只装 `dsh-harness`）

**做法**：把工作树复制到 `chk-me2/repo`（不在工作树里构建，避免写 `lib/`、`dist/`），用 `HARNESS_CHECK_PORT=13221`、`HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/chk-me2/iso`、外部 `HOME=.../iso/home` 跑 `tools/harness-manifest/check-isolated.mjs`。实际结果（脚本第 5 节）：

```console
    结果：45 PASS / 0 FAIL
  PASS check-isolated（zh 界面、隔离 HOME）：45 PASS / 0 FAIL
  PASS 四页 Horon 的默认数据目录落在隔离 HOME（不是真 ~/.horon）
  PASS 隔离 HOME 下没有创建 .horon（四页只读状态，未落数据）
  INFO check-isolated.mjs 自身不设置 HOME（只钉 DSH_HOME）→ 必须像本脚本这样从外部给 HOME 才能保证不碰真 ~/.horon
```

关键事实（均在该次运行的 `check-isolated-zh.log` 里）：

- profile bundles 只有 `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app`、`dsh-harness`（没有旧 `dsh-horon`）；`--dump-config` 7 行（根行 + archify/context/distribution/memory/shell/leftpanel）；`/api/harness/registry` 7 行 ACTIVE、`activeModules = archify, context-domains, distribution, memory, shell`。
- 驾驶舱标签页逐字为 `["设计系统","架构建模","Horon 记忆","Horon 图谱","Horon 配置","Horon 维护","技能","技能预设","插件更新"]`（9 页、order 5/16/20/22/25/30/35/36/40）。
- 四页 Horon 由 memory 模块提供：页面块 `client.ConsolePage.js` / `client.GraphPage.js` / `client.SettingsPage.js` / `client.MaintenancePage.js` 各自按需请求，根选择器与 `data-harness-page="memory:<key>"` 同时命中；K13 的 `.dshhw-page:has(h3:text-is("Horon 记忆"))` / `.dshhw-graph-page` / `.dshhw-page:has(h3:text-is("Horon 配置"))` / `.dshhw-page:has(h3:text-is("Horon 维护"))` 都 count≥1。
- 控制台：无未捕获异常；console error 只有 K13 白名单里的两条资源加载（`GET /dsh-horon/_dsh/graph` 503、`GET /dsh-horon/_dsh/maintenance/manual` 404，工作树没有 horon-src 的预期降级），`unexpectedBad=[]`。
- 数据落隔离目录：`DSH_HOME=.../chk-me2/iso/home`，`dsh-archify-projects/`、`left-panel.json`、`.credentials.yaml` 等都在隔离 HOME 下；隔离 HOME 下没有 `.horon`。
- 反向（脚本第 4 节）：关 `harness-shell` 行后 8 页（设计系统消失、四页 Horon 与其它页照常），`client.ConsolePage.js` 照常按需加载，浏览器 0 报错、0 ≥400。

## 4. 测试真假（374 条）

- **数量与跳过**（脚本第 1 节，实际输出）：

```console
    mod-memory（含 14 条新页面测试）: tests=374 pass=374 fail=0 skipped=0 todo=0
  PASS mod-memory（含 14 条新页面测试） 374/0/0（0 skipped 0 todo）
```

`grep -rn '\.skip\|\.todo\|\.only' modules/memory/test/` 无命中；新增 14 条（`pages.test.mjs` 9 + `pages-contract.test.mjs` 5）无 skip/todo/only、无 `|| true`。

- **真假**：`pages.test.mjs` 用 `modules/memory/test/_client-harness.mjs` 在 `node:vm` 里跑**真实构建产物**（`packages/dsh-harness/dist/client.js` + 四个页面块，`require('react')` 换成本地小 hooks 运行时），断言 DOM 形状、`data-harness-page`、K13 类名、真实 `fetch` 调用（路径/方法/请求体）、二次确认面板文案、历史条目等；`pages-contract.test.mjs` 查清单/生成物/冻结面/边界。不是只 grep 文本或只看存在性。
- **我自己重做的反向验证**（6 段，全部在副本里；脚本第 3 节实际输出）：

```console
    ℹ tests 14
    ℹ pass 12
    ℹ fail 2
  PASS R1 红：GraphPage 标记改坏 → 契约测试与真实产物测试都失败（12/2）
  PASS R1 还原绿：14/14
  PASS R2 红：manifest:check 发现生成物未重生成
  PASS R2 红：契约测试报冻结面不一致
  PASS R2 还原绿：manifest:check ok
  PASS R3 红：去掉套件清理 → 入口卸载测试失败（pass 8 / fail 1）
  PASS R3 还原绿：9/9
  PASS R5 红：去掉旧插件优先 → 同 key 冲突测试失败（12/1）
  PASS R5 还原绿：13/13
  PASS R6 红：入口跳过 memory 页 → 驾驶舱两条测试失败（16/2）
  PASS R6 还原绿：18/18
  PASS R7 红：标签兜底改坏 → locale 标签测试失败（12/1）
  PASS R7 还原绿：13/13
```

  - R1：把 `GraphPage.tsx` 的 `data-harness-page` 改成 `memory:broken-graph`（开发改的是 `ConsolePage`）→ 契约测试报「根元素缺 data-harness-page」，真实产物测试「图谱页：挂载渲染」失败，12/2；还原 14/14。
  - R2：`module.json` 的 `horon-graph` order 22→21、不重生成（开发改的是 order 20）→ `manifest:check` 报「未重新生成」，契约测试报「页面 key / 标签 / order 必须与旧包一致」；还原绿。
  - R3：删掉 `install.ts` 里的 `publishKit(null)`（开发删的是样式清理）→ 入口卸载测试失败 8/1；还原 9/9。
  - R5/R6/R7 见第 5 节。

- **缓存**（脚本第 3b 节，我自己发现的问题）：见「总判断」第 2 条；实测输出：

```console
== 3b. nx 缓存探针：改 harness 入口源码后 mod-memory:test 会不会重跑
  INFO 改 harness 入口源码后：dsh-harness:build 重跑，但 mod-memory:test 缓存命中（project.json 的 test inputs 没含它实际执行的 dist/**）→ 单跑 mod-memory:verify 可能拿到旧结果；dsh-harness:test 会兜住入口变化
```

- **测试局限**（不是缺陷，写清）：`pages.test.mjs` 的小 React 只实现 `useState/useEffect/useMemo/useCallback/useRef` 与按路径的 hook 槽；真实浏览器里只由 `check-isolated` 点了配置页「还原」（不报错），保存/准备/图谱选节点/维护写确认等只在 vm 里验证过。要更强可让 K13/Playwright 覆盖一两个写前确认交互（会动真实数据，建议在隔离数据目录下做）。

## 5. 共享测试改动复核

看的是 `2416652..HEAD` 对 `packages/dsh-harness/test/entry.test.mjs`（3 处）与 `modules/shell/test/shell.cockpit.test.mjs`（3 处）的 diff（实际 `git diff 2416652..HEAD -- ...`）：

- **`entry.test.mjs` 关 shell 行**：`offPages.includes('harness-memory')` → 从 `ALL_PAGES` 取所有 `moduleId !== 'shell'` 的 key 逐个断言仍在 `offPages`（并断言至少 2 页）。原意「关 shell 行后只剩非 shell 模块页」保住且覆盖面变大。
- **`entry.test.mjs` 同 key 冲突**：`keys.includes('harness-memory')` → 取 `ALL_PAGES.find(moduleId !== 'shell' && key !== shellPage.key)` 断言它照常登记；冲突胜者、只留一条、跳过诊断、不误报注册表失败的断言都还在。R5 反向（`slotHasKey` 恒 false）→ 该条失败 12/1，**守得住「同 key 冲突旧插件优先」**。
- **`entry.test.mjs` en 标签**：原「内核表没有的页退回 module.json label」用 `harness-memory` 验；现在四个 Horon 页都在内核表里，改成 ①按内核表推导 `other` 页的 en 期望（`KERNEL_MESSAGES['page.<key>.title'].en ?? label`）并断言；②用入口同一个 `createPageLabeler(en.ctx)` 对合成 key `not-in-kernel-table` 断言 `label === 'Fallback Label'`。R7 反向（兜底改返回 `page.key`）→ 该条失败 12/1，**兜底原意守住**。
- **`shell.cockpit.test.mjs` 标签栏**：`tabs.some(label==='Memory')` → 从 `expectedKeys(registryPayload())` 推导「至少一个非 design-system 的模块页在标签栏上」。这条新断言本身偏弱（上方 `tabs.map(key)` 已 `deepEqual expectedKeys`，必然包含四页 Horon），但**没有丢守卫**：四页 Horon 在标签栏/顺序由那条 deepEqual 守着。
- **`shell.cockpit.test.mjs` 入口登记**：入口登记顺序与 `expectedKeys` 的 `deepEqual` 改成排序后集合比较（标签栏顺序仍由上方 `keys` 的 deepEqual 守）。原因成立：入口按 `MODULES` 顺序登记、驾驶舱按 order 排，四页 memory 让两者不再相等。R6 反向（入口 `selectPages` 跳过 memory）→ 该条与「入口按模块清单把页面登记进 cockpit.page」两条失败 16/2，**集合与显示顺序都守得住**。
- **`shell.cockpit.test.mjs` en 标签**：`enTabs.includes('Memory')` → `expectedLabelsFor(payload,'en')` 按内核表推导（有词条取 en、没有退回 label）并 `deepEqual enTabs` + 每个 label 非空。原意（en 走 locale、缺词条回退）保住。

结论：**共享测试改动没放宽原意**；3 条反向都红、还原都绿。

## 6. `check-isolated` 更新

- 45 PASS 复现：见第 3 节（我加了 HOME 隔离）。**无写死残留**：行（7）、页（9）、标签/顺序、memory 四页块名、页面根选择器都从 `modules/*/module.json`（`loadManifestsStrict`）与 K13 `page-catalog.mjs` 推导；`--dump-config` 行名、`/api/harness/registry`、`/dsh-horon/_dsh/status` 匿名 401/cookie 200、关 shell 行后的 8 页与块都核对。
- 不碰真 `~/.horon`：**脚本自己做不到**（只钉 `DSH_HOME`）；我在外部给 `HOME` 后成立（见「总判断」第 1 条）。证据：脚本里 `grep -nE 'process\.env\.HOME|HOME=' check-isolated.mjs` 无命中；开发 evidence 里是「默认：/home/xirizhi/.horon」。
- 小硬编码（记录，不阻塞）：
  - `check('模块清单里 memory 是四页…', HORON_PAGES.length === 4 && … !== 'client.MemoryPage.js')`：`length === 4` 与 `client.MemoryPage.js` 是 ME2 回归锚，若以后 memory 加页要改；其余都推导。
  - `expectedChunks = ['client.DesignSystemPage.js', ...HORON_PAGES.map(chunk)]` 里设计系统块是写死的（可由 `ALL_PAGES.filter(moduleId==='shell')` 推导）。
  - `ALLOWED_FAILURES` 两条（graph 503 / maintenance manual 404）与 K13 baseline 同口径，且断言 `allowedBad.length === ALLOWED_FAILURES.length`（要求两条都真的发生）——在带 horon-src 的发布构建上会变成 FAIL 而不是 PASS（工作树口径，可接受，但值得知道）。
  - `dismissDialogs` 的中文按钮名使脚本依赖 zh 界面（第 3 条限定条件）。
- 备注：我是在副本 `chk-me2/repo` 里跑的 `check-isolated`（它会在预检里 `build` 写 `lib/`、`dist/`），避免把 `.gitignore` 构建物写进工作树；副本与工作树同提交、同内容。

## 7. 地界与残留

脚本第 6 节实际输出：

```console
== 6. 地界与残留
  PASS 分支 wp/me2
  PASS 工作树除检查产物外干净
  PASS packages/dsh-horon 一行未改（2416652..HEAD）
  PASS HEAD = df28d01（被检查的提交）
  PASS 端口 13221 已释放
  PASS 无残留 DSH 进程（13221）
```

- `packages/dsh-horon/**`：`git log 2416652..HEAD -- packages/dsh-horon` 为空、`git diff --quiet 2416652..HEAD -- packages/dsh-horon` 通过。
- 工作树干净：`git status --porcelain` 在提交后为空（检查产物也在本次提交里）。
- 端口/进程：每次 `check-isolated` 收尾都打「13221 端口已释放：true / 残留进程（13221）：无」；我起的进程只有脚本里的 DSH（已退出）与 Playwright 的临时 Chrome（已关闭）；`pgrep -af "dsh/lib/bin.js web"` 只剩用户自己在 13080 上的 GUI 进程（未碰）。
- 临时目录：脚本默认跑完清理 `chk-me2`；本次为留证据用 `CHK_KEEP=1`，交回前已手工清掉（见最后一条消息的 `ls` 输出）。
- **给主会话的一个跨包事项**（不属 ME2 地界，ME2 也没在 BLOCKED 里提）：`tools/contract-guard/identifiers.json` 里仍有 **13 条**（11 不可变 + 2 可变）`source.file` 指向 `packages/dsh-horon/**`：

```console
IMM route.horon.prefix | /dsh-horon | packages/dsh-horon/index.js:34
IMM data.horon.dir | ~/.horon/ | packages/dsh-horon/paths.js:18
IMM data.horon.project-dir | docs/horon | packages/dsh-horon/project.js:11
IMM storage.horon.theme | horon:theme | packages/dsh-horon/web/theme.js:9
IMM cockpit.page.horon | dsh-horon | packages/dsh-horon/client.js:22
IMM cockpit.page.horon-graph | horon-graph | packages/dsh-horon/client.js:3132
IMM cockpit.page.horon-settings | horon-settings | packages/dsh-horon/client.js:3146
IMM cockpit.page.horon-maintenance | horon-maintenance | packages/dsh-horon/client.js:3160
IMM skill.horon-cli | horon-cli | packages/dsh-horon/index.js:970
IMM skill.horon-project | horon-project | packages/dsh-horon/index.js:984
IMM tool.horon | horon | packages/dsh-horon/harness.js:306
MUT package.dsh-horon | dsh-horon | packages/dsh-horon/package.json:2
MUT skill-provider.horon | dsh-horon | packages/dsh-horon/index.js:38
```

现在守卫能过是因为旧包还在；**删旧包（M2 收尾/ME3-ME4）时必须同时把这 13 条的 source 重指到模块**（4 条 `cockpit.page.horon*` → `modules/memory/module.json:16/23/30/37`；`storage.horon.theme` 可指 `modules/memory/web/theme.js:9`；其余在 `modules/memory/src/host/*`），否则 `contract-guard:verify` 会红。

## 给主会话的建议

1. 复跑 `check-isolated` 时**必须额外隔离 HOME**（`HOME=<隔离根>/home`），或给脚本补 `HOME`/给 memory 行配 `dataDir`；否则四页 Horon 会把默认数据目录解析到真 `~/.horon`，在带 horon-src 的构建上维护页会自动对真数据跑 `list_tags`。
2. 跑 `check-isolated` 用 `LANG=zh_CN.UTF-8`（英文界面下开屏弹窗关不掉，会在 hover 超时）；要么把 `dismissDialogs` 改成不依赖中文按钮名。
3. 给 `modules/memory/project.json` 的 `test.inputs` 补 `packages/dsh-harness/dist/client.js` 与四个 Horon 块（参照 `modules/shell/project.json`），避免改 harness 入口后 `mod-memory:verify` 吃旧缓存。
4. 删 `packages/dsh-horon` 前，把 `tools/contract-guard/identifiers.json` 里 13 条以旧包为 source 的标识重指到模块（第 7 节清单）。
5. M3 统一：把「全局套件发布/摘除 + 幂等样式注入」做成 `libs/ui` 或 kernel browser 的共享小工具（带引用计数），archify / context-domains / memory 三处共用；顺手给 `modules/memory/test` 补一条 dispose→再 apply 的重入断言（对齐 context-domains）。
6. 维护页 `maintenance/model.ts` 的 `useMemo`（`adapterOptions` deps `[]`、`commandFields` deps `[command, inputs]`）把 `t` 一起进依赖，避免切语言后这几个控件文案滞后。
7. `modules/memory/module.json` 的 `client.inject` 建议加上 `locale`（`install.ts` 用 `ctx.locale`；今天靠 shell/archify 的并集兜着，单独装 memory 时会缺）。
8. 记忆模块自己的 14 条测试是真实产物行为测试，可以继续按这个模板写；真实浏览器交互仍只有「配置页还原」一条，若要更硬的页面验收可在隔离数据目录下让 K13 补一两个写前确认/选节点交互。

## 重跑

`bash docs/plan/checks/me2/check/run-check.sh`（默认跑完清理自己的临时目录；`CHK_KEEP=1` 保留 `chk-me2/run.log` 与 `check-isolated-zh.log`）。最后一次运行结果：**31 PASS / 0 FAIL**（见最后一条消息的实际输出）。
