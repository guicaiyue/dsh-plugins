# K12a · RESULT

分支 `wp/k12a`，基于 `refactor/harness` `aa56e3d`。只新增了三个包的 `test/**` 与工作树根的
`PROGRESS.md` / `BLOCKED.md` / `RESULT.md`；**没有改任何业务代码、没有改 `package.json`、没有引入依赖、没有改根配置。**

## 做了什么（测试数只增不减）

| 包 | 基线 | 现在 | 新增文件 |
| --- | --- | --- | --- |
| dsh-cockpit | 4 | **15**（+11） | `test/pages.test.mjs` |
| dsh-leftpanel | 49 | **69**（+20） | `test/client-boundaries.test.mjs`（+12）、`test/host-state.test.mjs`（+8）、`test/helpers/browser.mjs`（共用桩，不是测试文件） |
| dsh-design-system | 6 | **14**（+8） | `test/design-switch.test.mjs`（+8）、`test/helpers/browser.mjs`（共用桩） |

覆盖内容：

- **cockpit**：`cockpit.page` 登记协议——只收非空字符串 `key`、`order` 升序（缺失/非有限当 0、同 order 按
  label）、`label` 字符串或 thunk 及空白/缺字段/非字符串回退到 key、locale 切换重读 label；keyed 投影下一个
  key 一个标签；同一页面列表重复读取不通知订阅者、坏订阅者不拦其它订阅者；`dsh-cockpit:active` 的读
  （含失效 key / 无值回退第一页、选中页下架后回退）与写（点标签写 key）、storage 不可用时仍能渲染与点击。
- **leftpanel**：
  - `test/host-state.test.mjs`：`/api/left-panel/state` 的 GET 默认值 + JSON 头、POST 返回落盘文档、
  405/400 不碰文件、只改一半/非数组 hidden 的归一化、旧文件/手改文件读取归一化且未知字段下次写被丢、
  store 级「只写 hidden 保留 collection」、`normalizeCollection`/`normalizeHidden` 边界、不可写 home 降级为
  200 `state-failed` + warn。
  - `test/client-boundaries.test.mjs`：面板投影（排序、按 id 去重、缺字段/空台账/非对象、label 解析）、
  hidden 集合边界（镜像里的重复/空白/非字符串、未知 id 不隐藏任何行并进入 stale 区、清除 stale 只留 live）、
  集合模式边界（空面板列表退化为不隐藏、失效 `selectedId` 退化为未选、两列逐行铺、溢出菜单条目接在后面）、
  集合行点击（首次只开卡片不导航，选中后打开该面板并持久化）、设置页开关各自只持久化自己那一半、
  启动时 host 为权威（成功覆盖镜像；失败保留镜像并报 `load`）。
- **design-system**：三套设计数据与 `design/designs/*.json` 的名称/描述/swatch 对齐；`HOST_TOKENS` 与
  `design/dsh-map.json` 对齐且每个 token 都有 light/dark；`dsh-design-system:design` 的读（合法 id 启动、
  未知/空白/大小写不符/写到别的键都回退 `design.active`）与写（切卡写 key、html dataset、调
  `ctx.theme.overrideTokens` 并 dispose 上一次、通知订阅者）；storage 不可用时仍能启动和切；陈列页跟随当前
  设计与 `body[data-ds-dark-theme]`；注册契约（`cockpit.page` key `design-system` order 5、
  `settings.general.item` id `dsh-design-theme` order 9、样式/字典/effect 命名空间、卸载清理）。

### 为让浏览器端代码在 node 里跑起来，换掉了什么

- **没有启动 DSH、没有起浏览器、没有任何外部进程**；也没有改业务代码把状态从 DOM 里拆出来——三个包里
  被测的纯函数/状态机都原样保留，测试在 `node:vm` 里用进程内桩执行 bundle：
  - React 换成只返回普通对象树的最小桩（不渲染、不跑真实 hooks 调度）；
  - `document` / `localStorage` / `fetch` / `ctx.slots` / `ctx.locale` / `ctx.theme` 换成记录型桩；
  - leftpanel 的 `/api/left-panel/state` 直接 `apply()` 取到注册的 `fetch` handler，用真实
    `Request`/`Response` 在进程内调用，状态落临时目录的真实文件。
- 这些都是 M1 允许替换的外部进程/浏览器边界；没有跳过、删除、弱化任何已有断言，也没有改阈值/验收脚本。

## 反向验证（写完测试后再改坏被测纯函数）

三段都是：改坏 → 跑对应测试红 → 还原 → 跑绿。日志在 `/tmp/k12a-{red,green}-*.log`。

1. **cockpit**：`packages/dsh-cockpit/client.js` 的 `readPages` 排序 `a.order - b.order` 改成
   `b.order - a.order`。

   ```bash
   cd packages/dsh-cockpit && node --test test/pages.test.mjs
   # 红：tests 11 / pass 2 / fail 9，exit=1
   #   ✖ pages sort by order, missing or non-finite order is 0, ties sort by label
   #   ✖ only entries with a non-empty string key become pages
   #   ✖ clicking a tab writes its key to dsh-cockpit:active ...（共 9 个失败）
   # 还原后：
   # 绿：tests 11 / pass 11 / fail 0，exit=0
   ```

2. **leftpanel**：`packages/dsh-leftpanel/client/client.js` 的 `projectPanels` 排序
   `out.sort((a, b) => a.order - b.order)` 改成 `b.order - a.order`。

   ```bash
   cd packages/dsh-leftpanel && node --test "test/*.mjs"
   # 红：tests 69 / pass 59 / fail 10，exit=1
   #   ✖ the panel projection sorts by order, keeps one row per id and resolves labels
   #   ✖ an unknown hidden id never hides a row and is reported as stale
   #   ✖ several hidden rows are all marked ...（共 10 个失败）
   # 还原后：
   # 绿：tests 69 / pass 69 / fail 0，exit=0
   ```

3. **design-system**：`packages/dsh-design-system/src/client.js` 的 `DESIGN_KEY` 从
   `'dsh-design-system:design'` 改成 `'dsh-design-system:theme'`，`node scripts/build.mjs` 重新生成
   `client/client.js`（生成物是 bundle 的一部分，按包 AGENTS 约束走 build，不手改 client）。

   ```bash
   cd packages/dsh-design-system && node scripts/build.mjs && node --test test/design-switch.test.mjs
   # 红：tests 8 / pass 4 / fail 4，exit=1
   #   ✖ a stored design boots that design, writes the key and applies its host tokens → no other storage key is written
   #   ✖ an unusable stored value falls back to the active design
   #   ✖ clicking a settings card switches design, storage, host tokens and subscribers
   #   ✖ the cockpit page shows the current design name, gallery and the host light/dark mode
   # 还原 src/client.js 并再次 build 后：
   # 绿：tests 14 / pass 14 / fail 0，exit=0
   ```

还原后 `git diff --stat` 为空（三个业务文件与 HEAD 完全一致）。

## 验收命令与结果（还原后、最终状态）

```bash
pnpm -s nx run dsh-cockpit:verify --outputStyle=static
# tests 15 / pass 15 / fail 0 / skipped 0 / todo 0，exit=0
pnpm -s nx run dsh-leftpanel:verify --outputStyle=static
# tests 69 / pass 69 / fail 0 / skipped 0 / todo 0，exit=0
pnpm -s nx run dsh-design-system:verify --outputStyle=static
# tests 14 / pass 14 / fail 0 / skipped 0 / todo 0，exit=0
pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system --outputStyle=static
# Successfully ran target verify for 3 projects and 3 tasks they depend on，exit=0
```

（`workspace-tools:boundaries` 里 eslint 的 10 条 warning 全是 `apps/mobile` 与 `dsh-mobile-plugin`
原有的 unused-disable，0 error。）

## 发现但没动手

见 `BLOCKED.md`（无阻塞项；记录 3 个实测/读码到的既有 bug：leftpanel 运行时关集合模式不卸载行/卡片、
leftpanel 并发 POST 半更新互相覆盖、cockpit label thunk 抛错无兜底）。均未改业务代码，也未用测试钉住错误行为。
