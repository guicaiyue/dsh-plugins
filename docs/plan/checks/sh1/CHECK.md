# SH1 检查结论：**要加限定条件**

搬迁保真、13 条 `ui:verify`、15 条 `mod-shell:verify`（页面测试真的在 `node:vm` 里跑构建产物）、装配与产物、隔离 DSH 里的页面/切三套设计/关行/冲突实测、两段反向验证红→绿，都亲手复现了。**但「设计门禁全绿」「dsh-design skill 跟着模块走」「页面 key 与基线一致」这三句都有必须在主会话层面处理的前提**：

必须加的条件（按重要性）：

1. **「设计门禁绿」不代表搬进 `libs/ui` 的数据合规。** `tools/design/tokens.mjs` 与 `cli.mjs` 仍硬编码读 `packages/dsh-design-system/design`（旧包）。我把 `libs/ui/design/designs/stone.json` 的 `palette.light.text` 改成与 `bg` 相同（对比度 1:1）并重新生成，`tokens audit` 仍 `66/66 项达标` exit 0、`ui:verify` 仍 13/13。SH5 删旧包前必须把审计指向 `libs/ui`（或至少双份比对），否则「设计门禁全绿」审计的是旧副本。
2. **`lint:design` 的默认扫描面不覆盖 SH1 的新代码（wp/sh1）。** `discoverProjects()` 只遍历 `packages/*`，`FRONTEND_GLOBS` 不含 `modules/` 与 `libs/`。实测 `--project modules/shell` 能扫到 `DesignSystemPage.tsx`（0 违规；注入 `style={{ padding: 24 }}` 后 total=1），但 `lint --all` 的文件列表里没有 `modules/` 与 `libs/`（注入后 total 仍 2）。所以「设计门禁绿」对 SH1 的页面与 `libs/ui` 没有约束力。（注：合入集成分支的 **SH1b** 已把扫描面扩到 `libs/ui` 与 `modules/*/src/client`，见文末「分支现状」；SH1 的页面在新扫描面下 0 违规。）
3. **M3 发布包里 `dsh-design` skill 不会存在。** `packages/dsh-harness/package.json` 的 `files` 只有 `lib`、`dist`、`cordis.patch.yml`、`README.md`；`module.schema.json` 是 `additionalProperties: false` 且没有 `skills` 字段；`modules/shell/src/host/skill.ts` 的 `BUILT_CANDIDATE` 依赖仓库根的 `modules/shell/skills/dsh-design/SKILL.md`。按发布包布局（只拷 `files` 列出的东西）实测：`apply()` 不再调用 `inject(['skills'])`、`providers=0`，且**静默不注册**。开发态/链接装法（仓库根有 `modules/`）与 `mod-shell:verify` 都是绿的，看不出来。
4. **旧包删掉时 K13 基线与 K10 契约守卫会同时红（SH5 前必须一起动）。** `tools/contract-guard/identifiers.json` 的 3 条 design-system 标识（`cockpit.page.design-system`、`storage.design-system.design`、`skill.dsh-design`）`source` 仍指 `packages/dsh-design-system/**`；`packages/dsh-harness/tests/pages/baseline.json` 里该页 `plugin: "dsh-design-system"`、`source: packages/dsh-design-system/src/client.js:305`。而模块登记的页面在驾驶舱里的宿主包装实测是 `data-plugin="dsh-harness"`（`dsh-wrapper.mjs` 3/3）。K13 的页面断言按 `baseline` 的 `plugin` 找包装（`pages.spec.mjs:538`），旧包一删就找不到。这与 M2-RULES「K13 基线不许改期望」冲突，需要主会话裁决（改基线 `plugin`/`source`，或让页面登记保留旧 plugin id）。
5. **旧包与新模块同时装时，新页面完全不生效（M2 SH2 要解决的实测现象）。** 隔离 profile 同时装 `dsh-harness` 与 `dsh-design-system`：驾驶舱仍只 1 个「设计系统」标签，渲染的是**旧包页面**（新页面的 3 张切换卡片 `setCards=0`，正文写「在 DSH 设置 → 通用 → 外观主题 里切换」）；`dsh-harness` 侧只有一条 warning：`keyed slot "cockpit.page" already has an entry for key "design-system" at priority 0 (registered by dsh-design-system)`，但被 `entry.tsx` 的 catch 打成 `[dsh-harness] 读取模块注册表失败`（措辞误导），且 `.then` 循环在第一个冲突处中断——本次 `memory` 排在 `shell` 前所以还在，若冲突页在它之前，后面的页面会全部漏登记。没有 console error、没有 page error。
6. **只看 `wp/sh1`（69536a8）的话，SH1 验收 1/4/5 并不成立**：`lint:design`/`baseline --check` 因 `packages/dsh-harness/src/client/entry.tsx:74,81` 的 legacy `padding: 24` 红；`dsh-harness:verify` 14/15（`bundle.test.mjs` 写死 `ShellPage`/「点击计数」）；`dsh-api` 接口清单行号漂移（`modules/shell/src/host/index.ts` 10→21）。这些都在主会话集成分支修掉了（`cb1cf55`），SH1 的 BLOCKED §1/§2/§3 已如实记录。
7. **行为缩减（开发已记 BLOCKED §5/§7，这里给判断）**：模块页没有旧包的宿主级 `ctx.theme.overrideTokens` 整站换装与设置页「外观主题」卡片（改在页头，读写同一存储键）；页面标签/文案是写死中文（旧包 `t('nav')` 有 en「Design system」）；`buildVarBlocks`（约 30 行）在 `libs/ui/scripts/build.mjs` 是旧 `spec.mjs` 的副本，`spec.mjs` 整份（1550 行）**没有**复制——过渡期这两处要同步改。

检查对象：工作树 `/home/xirizhi/work/worktrees/dsh-plugins/sh1`（分支 `wp/sh1`，HEAD `69536a8`；提交 `149b125` / `dbcfa02` / `69536a8`），只读。所有改坏文件的反向验证都在 `/home/xirizhi/work/tmp/2026-12-23/chk-sh1/copy` 副本里做；工作树只跑只读命令与构建（`dist/`、`lib/` 是 `.gitignore` 产物）。

**分支现状（检查时 2026-12-23 20:0x）**：`refactor/harness` 已前进到 `e1aa3f1`，合入了 **SH1b**（设计门禁扩到 `libs/ui` 与 `modules/*/src/client`，`ea5e4de`）、**SH2**（驾驶舱搬进外壳、页面改注册表，`692d402`）、**SH3**（左侧面板完整搬迁，`34a695a`），基线重录为 **12 包 1136 条**（`mod-shell` 101、`ui` 13、`dsh-harness` 16）。主会话消息里的「12 包 1050」是 SH1 刚合入（`cb1cf55`）时的数，现在不是 HEAD 的数。

检查方法：全部用 `check/run-check.sh` 从零复跑（87 条断言，最后一次 `FAIL=0`，输出在 `check/evidence/run-check-final.txt`）。**起过隔离 DSH**：只用端口 13192、`DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/chk-sh1/iso/home`、`HOME=.../iso/home-user`，并核对 DSH 进程 `/proc/<pid>/environ` 的 `DSH_HOME`；没读写 `~/.dsh`、没碰 13080/:3080、没 push、没改开发文件一个字节。

---

## 1. 探测 1：搬迁保真

**文件级哈希**（`packages/dsh-design-system` ↔ `libs/ui`）：`design/{active,dsh-map,ui-spec}.json`、`design/designs/{stone,mist,paper}.json`、`spec/{kit.css,samples.json,schema.json}` 全部 sha256 相同。旧包独有的只有作者/生成侧产物：`design/{kit.d.ts,model.json,tokens.css,tokens.dtcg.json,ui-spec.md}`、`spec/presets/**`、`spec/starter/**`；新包独有 `spec/gallery.css`（从旧包 `src/client.js` 的 `GALLERY_CSS` 抽出，逐字节相同，5957 字符）。

**生成物逐字节**（旧包 `client/client.js` 常量 ↔ `libs/ui/src/generated/design-data.ts`）：

```
$ node check/compare-fidelity.mjs
PASS DESIGN_CSS ≡ DESIGN_CSS（逐字节） :: oldChars=114103 newChars=114103 oldBytes=114419 newBytes=114419
PASS GALLERY ≡ GALLERY_HTML（逐字节） :: oldChars=63393 newChars=63393 oldBytes=68630 newBytes=68630
PASS META ≡ DESIGN_META（逐字节） :: oldChars=4615 newChars=4615 oldBytes=6227 newBytes=6227
PASS HOST_TOKENS ≡ HOST_TOKENS（逐字节） :: oldChars=27440 newChars=27440 oldBytes=27440 newBytes=27440
PASS 旧包 GALLERY_CSS ≡ libs/ui/spec/gallery.css :: oldChars=5957 newChars=5957
PASS 存储键不变（旧包 ≡ libs/ui/store.ts） :: old=dsh-design-system:design new=dsh-design-system:design
PASS libs/ui 里没有复制作者侧 spec.mjs :: []
PASS buildVarBlocks 的重复边界（旧 spec.mjs 有，新 build.mjs 也有；只复制了这一个生成辅助函数） :: old spec.mjs=1551 行，libs/ui build.mjs=297 行
SUMMARY fail=0
```

- `GALLERY` 与 `DESIGN_CSS` 互相一致（按旧包口径逐字节）；页里注入的 `<style>` 实际长度 120061 = `DESIGN_CSS` 114103 + `\n` + `PAGE_CSS` 5957，与旧包 `${DESIGN_CSS}\n${GALLERY_CSS}` 同。
- **没有**把作者侧 `spec.mjs`（1550 行）整份复制进 `libs/ui`；但 `buildVarBlocks`（约 30 行，含 `MODES` 的用法）是旧 `spec.mjs` 的副本，`gallery.css` 是旧 `client.js` 模板里模板字符串的副本——SH5 前这两处与旧包是两份真源（BLOCKED §7 已写 `spec.mjs` 未搬）。
- `libs/ui` 零运行时依赖（`package.json` 无 `dependencies`/`peerDependencies`），`package.json` 的 `exports` 指向 `src/index.ts`，TS 只在构建时被 tsdown 打进 `dsh-harness/dist`。

结论：搬迁保真成立；差异只有「旧包保留的生成侧产物没搬」与「作者侧脚本未整份复制」，无数据/样式漂移。

## 2. 探测 2：`ui:verify` 13 条是不是真测试

`pnpm -s nx run ui:verify --skip-nx-cache` → exit 0，`tests 13 / pass 13 / fail 0 / skipped 0`（完整输出 `check/evidence/verifies.txt`）：

```
✔ 三套设计：id / 名称 / 说明 / 色板都来自 design/designs/*.json
✔ 陈列页元数据：颜色角色 / 阶梯 / 组件目录都来自 ui-spec.json
✔ 宿主 token 映射：每套设计每个 token 都有 light/dark，取值来自色板与阶梯
✔ 作用域 CSS：宿主别名映射到角色变量、三套设计可切换、kit 全文都在
✔ 陈列页 HTML：颜色角色 / 阶梯 / 组件 / 三套设计四段齐全且没有残留占位符
✔ 陈列页外壳样式：.dsg-* 齐备，且与 kit.css 分开（页面样式不混进 .ds-* kit）
✔ 生成物是最新的：design/ 或 spec/ 改了没重跑 build 就红
✔ 唯一持久化键：dsh-design-system:design（对外契约，改名会让用户已选主题重置）
✔ 存了合法设计就用它；空的 / 未知的 / 大小写不对的 / 别的键都回退到默认设计
✔ 切换设计：html 属性 + 存储 + 订阅者都更新，非法 id 被忽略
✔ 沙箱存储：读不了也写不进，但本次挂载仍然能切
✔ 没有 document / localStorage 时也不炸（宿主侧 import 不会产生副作用）
✔ isKnownDesign / designIds 只认三套设计
ℹ tests 13 / pass 13 / fail 0 / skipped 0
```

逐条看源码（`libs/ui/test/data.test.ts`、`store.test.ts`）：不是 grep 文本或只看退出码——三套设计**逐值**比对 `design/designs/*.json`（name/desc/swatch/色板）、kit 全文 `endsWith(kit.css)`、陈列页断言 4 段标题 + 每角色/阶梯/三套设计都在 + `$mod|$attrs|undefined` 无残留 + `.dsg-cell ≥ 100`、新鲜度直接 `spawnSync(build.mjs --check)`、store 用假 `localStorage/document` 断言存储键唯一/非法值回退/沙箱/订阅/无全局对象不炸。没有 `skip`/`todo`/`.only`/`|| true`。

**自己重做的反向验证（副本）**：把 `libs/ui/design/designs/stone.json` 的 `palette.light.bg` `#fcfcfb → #fcfcfc`，不重新生成：

```
$ node libs/ui/scripts/build.mjs --check
libs/ui/src/generated/design-data.ts 已过期：运行 node libs/ui/scripts/build.mjs 重新生成
exit=1
$ node --test libs/ui/test/data.test.ts
✖ 三套设计：id / 名称 / 说明 / 色板都来自 design/designs/*.json
✖ 宿主 token 映射：每套设计每个 token 都有 light/dark，取值来自色板与阶梯
✖ 作用域 CSS：宿主别名映射到角色变量、三套设计可切换、kit 全文都在
✖ 生成物是最新的：design/ 或 spec/ 改了没重跑 build 就红
ℹ tests 7 / pass 3 / fail 4   （exit=1）
$ pnpm -s nx run ui:verify --skip-nx-cache
Failed tasks: - ui:styles:check  - ui:test   （exit=1）
--- 还原 ---
$ node libs/ui/scripts/build.mjs --check
libs/ui/src/generated/design-data.ts 是最新的（218.6 KB）   exit=0
$ pnpm -s nx run ui:verify --skip-nx-cache → exit 0（13/13）
```

结论：13 条是真断言，且能红；还原后绿。

## 3. 探测 3：`mod-shell:verify` 15 条

`pnpm -s nx run mod-shell:verify --skip-nx-cache` → exit 0，`tests 15 / pass 15 / fail 0 / skipped 0`（`check/evidence/verifies.txt`），由 5 条清单/契约、4 条宿主、6 条页面组成。

- **6 条页面测试确实在跑产物**：`shell.page.test.mjs` 读 `packages/dsh-harness/dist/client.DesignSystemPage.js`，在 `node:vm` 里只给 `react`/`react/jsx-runtime` 桩。**反向证明**（副本里改 dist 的 `data-harness-page` 值、不改源码）：

```
$ python3 -c "...replace 'data-harness-page\": \"shell:design-system\"' -> 'shell:broken' in dist chunk..."
$ node --test modules/shell/test/shell.page.test.mjs
✖ 页面渲染：根元素带 .dsh-ds 作用域、K13 选择器属性与页面标记
  actual: 'shell:broken'  expected: 'shell:design-system'
ℹ tests 6 / pass 5 / fail 1   （exit=1）
--- 还原 dist ---
ℹ tests 6 / pass 6 / fail 0
```

- **页面 key / 标签 / 顺序三处一致**（`check/consistency.mjs`）：

```
PASS 页面 key 三处一致（module.json / baseline / identifiers） :: module=design-system baseline=design-system identifiers=design-system
PASS 页面标签与顺序（module.json ↔ baseline） :: module.label=设计系统 module.order=5 baseline.label=设计系统 baseline.declaredOrder=5 baseline.position=0
PASS K13 选择器仍是页面根的真实属性 :: .dsg-root[data-dsh-design-system] / source ok=true
PASS 宿主行 id / 行名不变（module.json ↔ cordis.patch.yml） :: row=harness-shell subpath=shell
PASS 存储键对外契约不变且由 libs/ui 持有 :: dsh-design-system:design
PASS skill 名对外契约不变 :: dsh-design
PASS 清单 schema：additionalProperties=false 且没有 skills 字段（skill 只能靠宿主行代码注册） :: properties=$schema,id,name,description,hostRows,pages,client
PASS 发布包 files 不含 modules/*/skills（M3 前必须补，见 CHECK.md） :: ["lib","dist","cordis.patch.yml","README.md"]
```

- **`dsh-design` skill 的注册方式**：`module.json` 没有 `skills` 字段（schema 也不允许加）；skill 由宿主行代码 `src/host/skill.ts` 的 `registerSkill(ctx)` 通过 `ctx.inject(['skills'], scope => scope.skills.registerProvider(...))` 动态注册，候选路径两条（源码树 `modules/shell/src/host/../../skills/...`、构建产物 `packages/dsh-harness/lib/modules/shell/../../../../../modules/shell/skills/...`）。开发态命中源码树/仓库根，`mod-shell:verify` 的 4 条宿主测试绿。**发布包布局实测**：

```
$ node check/installed-skill-check.mjs /.../installed/dsh-harness   # 只拷 files：lib dist cordis.patch.yml package.json README.md
PASS 宿主行仍注册信息路由 :: routes=1
PASS 发布包布局里 inject 未被调用（resolveSkillFile() 返回 null） :: []
PASS 发布包布局里 dsh-design skill 没有注册（providers=0） :: providers=0
```

  → **M3 发版时 skill 不会进包**（也没法在 `module.json` 里登记）：需要在打包口径里把 `modules/*/skills` 加进 `files` 或把 SKILL.md 打进 `lib`，否则发布后 skill 静默消失。BLOCKED §4 已写这条，这里补了「发布包布局实测」。

- **K13 基线 / K10 守卫的旧包指针**：`baseline.json` 该页 `plugin: "dsh-design-system"`、`source: packages/dsh-design-system/src/client.js:305`；`identifiers.json` 3 条 design-system 的 `source` 也都在旧包（旧包还在，所以当前一致，`consistency.mjs` 验证文件都存在）。**但模块登记后驾驶舱宿主包装的 `data-plugin` 实测是 `dsh-harness`**（见 §5），旧包一删 K13 按 `baseline.plugin` 找包装就会失败。

结论：15 条真实（页面测试跑构建产物）；key/标签/顺序一致；skill 注册在开发态成立、**发布包不成立**；K13/K10 的旧包指针是 SH5 的硬前置。

## 4. 探测 4：装配与产物

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）   exit=0
$ pnpm -s nx run dsh-harness:build --skip-nx-cache
harness build ok: lib/index.js + 2 个模块行入口；dist 入口 client.js + 块 client.DesignSystemPage.js, client.MemoryPage.js；页面 2 个，require.async 2 处   exit=0
```

- `dist/` 的 JS 恰好三个：`client.js`、`client.DesignSystemPage.js`、`client.MemoryPage.js`；入口两处 `require.async("./client.X.js")`（另 1 处 `require.async` 在文件头注释里，不是调用）；入口不含 `data-harness-page": "` / `data-dsh-design-system`；块带 `chunk:"client.X.js"`；没有第二份 React。
- `lib/modules/shell/shell.js` 可被 Node 直接 `import`：导出 `INFO_PATH`、`apply`、`inject = ['webServer']`、`name = 'harness-shell'`。
- `cordis.patch.yml` 的 shell 行与基线 `f843ff6` 完全一致（`- id: harness-shell` / `name: dsh-harness/shell` / `config: {}`）；`packages/dsh-harness/package.json` 在 SH1 的 diff 里 0 行改动；`exports ./shell → ./lib/modules/shell/shell.js`；生成物 `modules.ts` 有 `"key":"design-system"`、无 `"key":"harness-shell"`。
- `pnpm exec eslint modules libs/ui` exit 0；`workspace-tools:boundaries` exit 0；`workspace-tools:deps` exit 0（`✔ no dependency violations found (1514 modules, 6105 dependencies cruised)`）。

## 5. 探测 5：隔离 DSH 实测（端口 13192）

装法：`DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/chk-sh1/iso/home`，`HOME=.../iso/home-user`，`dsh plugin --profile web add` 只装 `dsh-cockpit` 与 `dsh-harness`（两个 bundle）；起 `dsh web --no-open --host 127.0.0.1 --port 13192`；核对 `/proc/<pid>/environ` 的 `DSH_HOME`。驾驶舱入口从侧栏「驾驶舱」按钮进（没装 leftpanel）。

**A. 页面与切换（18/18，`check/evidence/artifacts/02-design-system-result.json` + 截图）**

```
PASS 驾驶舱标签页 = 设计系统 + Memory :: ["设计系统","Memory"]
PASS 页面根 .dsg-root[data-dsh-design-system] 可见 :: count=1
PASS 根元素带 data-harness-page="shell:design-system" :: shell:design-system
PASS 只注入一个 <style data-dsh-design-system>，含 .dsh-ds/.ds-*/.dsg-* :: {"count":1,"hasScope":true,"hasKit":true,"hasPage":true,"length":120061}
PASS 陈列页四段标题（颜色角色 / 组件 / 设计 + 阶梯） :: {"h2":["颜色角色","组件","设计"],"h3":["字号","圆角","间距","控件高度"]}
PASS 颜色角色 20 个、组件 35 个、格子 >= 100 :: {"roles":20,"comps":35,"cells":197}
PASS 三套设计预览卡 3 张
PASS 三张设计切换卡片，正好一张选中 :: {"cards":3,"selected":1}
PASS 默认设计 stone：html[data-ds-design]=stone、--bg=#fcfcfb :: {"design":"stone","bg":"#fcfcfb","stored":null, ...}
PASS 初始未写存储键（只有切换才写） :: null
PASS 切到 mist：html 属性 / --bg / 存储键 / 选中卡 / 页头文案 :: {"design":"mist","bg":"#f7f8fa","stored":"mist",...}
PASS 切到 paper：... {"design":"paper","bg":"#f6f1e8","stored":"paper",...}
PASS 切到 stone：... {"design":"stone","bg":"#fcfcfb","stored":"stone",...}
PASS 按需块 client.DesignSystemPage.js 被真实加载 :: ["200 http://127.0.0.1:13192/plugins/dsh-harness/client.DesignSystemPage.js?rev=76ae04a46b98"]
PASS 控制台 0 error :: []
PASS 无未捕获异常 :: []
PASS 无失败请求 :: []
PASS 无 4xx/5xx 响应 :: []
SUMMARY pass=18 fail=0
```

**B. 关掉 `harness-shell` 行**（`--patch` 叠加层 `- id: harness-shell / disabled: true`，`check/evidence/artifacts/04-shell-disabled.json`）：

```
$ curl -s http://127.0.0.1:13192/api/harness/registry | ...   # activeModules: ["memory"]；harness-shell：disabled=true、active=false、fiberState=NO_FIBER
PASS 关掉 harness-shell 后驾驶舱只剩 Memory（设计系统页消失） :: ["Memory"]
PASS 页面 DOM 里没有 .dsg-root / [data-dsh-design-system] :: count=0
PASS 没有设计系统切换卡片 :: 0
PASS 正文里没有「颜色角色」陈列内容
PASS 控制台 0 error :: []
PASS 无未捕获异常 :: []
SUMMARY pass=6 fail=0
```

`/api/harness/shell/info` 在关行后返回 401（路由随宿主行消失），开行时 200。

**C. 模块页面在驾驶舱里的宿主包装**（只装 dsh-harness 与 dsh-cockpit）：

```
{"data-plugin": "dsh-harness", "data-slot": "cockpit.page", "style": "display: contents;"}
PASS 页面宿主包装 data-plugin=dsh-harness、data-slot=cockpit.page
PASS 驾驶舱标签 = 设计系统 + Memory（设计系统在最前 = order 5）
PASS 新页面渲染（3 张设计切换卡片 + 1 个 .dsg-root）
SUMMARY pass=3 fail=0
```

**D. 冲突：再装旧包 `dsh-design-system`（同一个 `design-system` key 两处登记）**（`check/evidence/artifacts/05-duplicate-page-conflict.json`）：

```
tabs ['设计系统', 'Memory']; rootCount 1; setCards 0; galleryCells 197
consoleErrors []
consoleWarnings ['[dsh-harness] 读取模块注册表失败：keyed slot "cockpit.page" already has an entry for key "design-system" at priority 0 (registered by dsh-design-system) — register at a different priority to shadow it (lowest renders)']
pageErrors []
PASS 两处登记时驾驶舱只显示 1 个「设计系统」标签（keyed slot 去重）
PASS 实际渲染的是旧包页面（没有新页面的 3 张设计切换卡片） :: setCards=0
PASS 旧包页面仍显示陈列（197 个格子）
PASS dsh-harness 报 slot 冲突 warning（不是 error）
PASS 控制台 0 error / 无未捕获异常
SUMMARY pass=6 fail=0
```

即：两处登记不报 error、不崩，但**新页面完全不生效**，且 `dsh-harness` 把 slot 冲突报成「读取模块注册表失败」并中断登记循环（本次 `memory` 在 `shell` 之前所以还在）。这正是 M2 SH2 要解决的；检查时集成分支的 SH2 已合入（`entry.tsx` 的注册循环与 catch 仍在，未加优先级/冲突处理；是否已在 SH2 的地址上消除旧包，见 SH2 的检查）。

## 6. 探测 6：反向验证重做（副本）

**A（token）**：见 §2。

**B（页面 key）**：把 `modules/shell/module.json` 的 `pages[0].key` `design-system → design-system-broken`，不重新生成：

```
$ node tools/harness-manifest/generate.mjs --check
harness-manifest:check failed —— 以下生成物与模块清单不一致 …：
  - packages/dsh-harness/src/generated/modules.ts: 内容与模块清单不一致（未重新生成）
exit=1
$ node --test modules/shell/test
✖ module.json 与目录名一致；宿主行仍是 harness-shell，页面是 design-system
  AssertionError: 页面 key 保持旧包的值（cockpit.page 契约） actual: 'design-system-broken' expected: 'design-system'
✖ 页面 key / 标签 / 顺序与 K13 页面基线和 K10 契约守卫一致
ℹ tests 15 / pass 13 / fail 2   （exit=1）
--- 还原 ---
$ node tools/harness-manifest/generate.mjs --check → exit 0
$ node --test modules/shell/test → tests 15 / pass 15 / fail 0
```

**C（dist）**：见 §3（改坏 dist 块 → 页面测试红，证明跑的是产物）。

## 7. 探测 7：残留与地界

```
$ git status --porcelain -- . ":(exclude)docs/plan/checks/sh1" | wc -l   → 0
$ git diff --stat f843ff6..69536a8 -- packages/dsh-design-system pnpm-lock.yaml tools/generators tools/baseline \
    packages/dsh-harness/test/kernel.test.mjs tools/harness-manifest/test/bundle.test.mjs \
    tools/design design tools/contract-guard packages/dsh-harness/tests/pages/baseline.json
（空）
$ git diff --stat f843ff6..69536a8 -- packages/dsh-harness/cordis.patch.yml packages/dsh-harness/package.json
（空）
$ git merge-base --is-ancestor 149b125 HEAD && ... dbcfa02 ... && ... 69536a8 ...   → exit 0
$ pnpm -s nx run dsh-design-system:verify --skip-nx-cache → tests 14 / pass 14 / fail 0，exit 0
```

- 旧包 `packages/dsh-design-system/**` 一个字节没动；`pnpm-lock.yaml` 0 行；`tools/generators`、`tools/baseline`、`kernel.test.mjs`、`bundle.test.mjs`、`tools/design`、`design/`、`tools/contract-guard`、K13 `baseline.json` 在 `wp/sh1` 的 diff 里全是 0 行（`design/lint-baseline.json` 仍是 `{}`，没有靠 `--update` 放宽）。
- SH1 只改：`libs/ui/**`（新增）、`modules/shell/**`（改）、`packages/dsh-harness/src/generated/modules.ts`（重生成）、`docs/plan/worklog/sh1/**`。

## 8. 额外的覆盖缺口（开发没写明后果的）

- **tokens audit / design model 读旧包**：见条件 1。实测把 `libs/ui/design/designs/stone.json` 的 `palette.light.text = palette.light.bg` 后重生成，`node tools/design/tokens.mjs audit` 仍：
  ```
  Token 审计：3 个设计，20 个角色，66 项对比
  ✔ 对比度 66/66 项达标
  ✔ Token 审计通过   exit=0
  ```
  且 `node --test libs/ui/test/data.test.ts` 仍绿（数据测试只对 JSON 比对，不审对比度）。`tools/design` 在合入集成分支（`e1aa3f1` / SH1b）里 `DESIGN_SYSTEM_DIR` 还是旧包。
- **`lint:design` 扫描面**：见条件 2。`node tools/design/cli.mjs lint --project modules/shell --json` 的 `files` 是 `["modules/shell/src/client/DesignSystemPage.tsx"]`、`total: 0`；`lint --all --json` 的 `files` 里没有 `modules/`、`libs/`；把 `style={{ padding: 24 }}` 注入该页面后 `--project` 的 `total` 变 1，而 `--all` 仍是 2（只有 `entry.tsx` 的两条）。即 SH1 交付的页面/共享件在「设计门禁」下是**未检查**状态。合入的 SH1b 已扩面。
- **`dsh-harness:verify` 在 wp/sh1 上是 14/15**：失败的是 `tools/harness-manifest/test/bundle.test.mjs` 的「每个页面各占一个按需块」（写死 `ShellPage` / `点击计数` / `data-harness-page="shell"`），以及依赖里的 `dsh-api:verify`（`inventory:check FAILED`，`modules/shell/src/host/index.ts` 行号 21 vs 10）。`dsh-harness` 基线在 SH1 合入前是 15 条；合入集成分支的基线记录 `dsh-harness 16`（主会话报告 `dsh-harness:verify 16/0/0`，本次未在集成分支上复跑）。

## 9. 给主会话的建议

1. SH5 删旧包之前，先把 `tools/design/tokens.mjs` 与 `cli.mjs` 的 `DESIGN_SYSTEM_DIR` 指到 `libs/ui`（或双份比对），否则「Token 审计通过」审计的是旧副本。
2. 把设计门禁的扫描面扩展（SH1b 已做）当成 SH1 验收的一部分，别用「三件全绿」证明 `libs/ui`/`modules/shell` 合规——在 `wp/sh1` 上它们根本不在默认扫描面里。
3. M3 发版前必须解决 `modules/*/skills` 进包（`files` 或打进 `lib`），并在发布包布局下跑一次 `dsh-design` 注册检查（`check/installed-skill-check.mjs`）。
4. SH5 删 `dsh-design-system` 时，一起改 K10 `identifiers.json` 的 3 条 `source.file:line` 与 K13 `baseline.json` 的 `plugin`/`source`（`data-plugin` 会从 `dsh-design-system` 变成 `dsh-harness`）；先裁决「K13 基线不许改期望」这条规矩在搬迁时怎么豁免。
5. SH2 处理同 key 两处登记：要么在页面登记前把旧包关掉/移除（迁移期），要么给 keyed slot 冲突加明确处理（现在的 catch 会把 slot 冲突误报成「读取模块注册表失败」，并中断后面的页面登记）。
6. 过渡期把 `buildVarBlocks`（`libs/ui/scripts/build.mjs` ↔ `packages/dsh-design-system/scripts/spec.mjs`）与 `gallery.css`（↔ 旧 `src/client.js` 的 `GALLERY_CSS`）列为「两份真源」，SH5 之前改一边必须同时改另一边，或提前收敛。
7. 宿主级换装与设置页卡片、页面标签 i18n 是相对旧包的真实行为缩减，SH5 删旧包前要有人决定是否补回（至少别让英文界面里标签从 Design system 变回中文）。

---

### 证据文件

- `check/run-check.sh` —— 从零复跑（87 条断言；可 `SKIP_DSH=1` 跳过 DSH；`KEEP=1` 保留副本）。
- `check/evidence/run-check-final.txt` —— 最后一次运行输出（`FAIL=0`）。
- `check/evidence/verifies.txt`、`gates.log` —— `ui:verify` / `mod-shell:verify` / 设计门禁 / `dsh-harness:verify` / `inventory --check` 的原始输出节选。
- `check/evidence/artifacts/02-design-system-result.json`（18/18）、`04-shell-disabled.json`（6/6）、`05-duplicate-page-conflict.json`（6/6）与截图 `02-design-system-stone.png`、`03-design-system-mist.png`、`05-duplicate-page-conflict.png`。
- `check/`（脚本）：`compare-fidelity.mjs`、`consistency.mjs`、`artifacts-check.mjs`、`installed-skill-check.mjs`、`registry-check.mjs`、`dsh-design-page.mjs`、`dsh-shell-disabled.mjs`、`dsh-wrapper.mjs`、`dsh-conflict.mjs`。
