# K12a · BLOCKED

## 阻塞项

无。没有需要新依赖、也没有需要改根配置的地方；三个包的 `verify` 脚本原样够用
（`node --test "test/*.mjs"` 自动收新测试文件，helper 放在 `test/helpers/` 里不被当成测试文件）。

## 发现但没动手的 bug（按 M1-RULES 只记录）

### 1. leftpanel：运行时关掉「集合模式」时，集合行/卡片/固定标记不会卸掉

- 位置：`packages/dsh-leftpanel/client/client.js` 的 `paint()`（约 1263–1288 行）。
  `collection.enabled === true` 时才 `mountCollection()`，但 `enabled` 变 false 时没有调用
  `unmountCollection()`。切换入口 `toggleCollection()`（约 1362 行）与 `loadFromHost()`
  更新集合设置后都只走 `paint()`。
- 实测（桩环境，`collection` 初始开启，点设置页的集合开关把它关掉）：

  ```
  切换后 snapshot.collection = { enabled: false, selectedId: null }
  面板行恢复显示（Plugins/Schedules hidden: false）
  但：collectionRow 仍在、card 仍在、nav 仍有 data-dsh-leftpanel-pinned
  ```
  触发同一条路径的还有：启动时 localStorage 镜像是开、随后 host GET 返回关闭。
- 与 README 的「关掉它，面板入口和「更多」立刻恢复成原来的一行一个，卡片移除」不符；
  既有 `dom-pass.mjs` 只覆盖了「启动时就是关」（那时从没 mount 过，所以是干净的）。
- `unmountCollection()` 里本来就会摘掉 `PIN_ATTR`、`MORE_HIDE_ATTR` 并 remove 行/卡片，
  推测是 `paint()` 里漏了一个 `else unmountCollection()` / `unmountCollection()` 调用。
- 未改代码、也未写失败测试钉住；现有新测试只断言了「面板行会恢复显示」和 host 持久化。

### 2. leftpanel：并发的两次 POST（分别改 `hidden` 和 `collection`）会丢一次更新

- 位置：`packages/dsh-leftpanel/index.js` 的 `handleState()`（约 104–109 行）先 `store.read()`
  再 `store.write(hidden, collection)`，而 `write()` 把两半整体写入；store 的 promise 链只串行化
  写，不串行化「读-改-写」。
- 实测（先 GET 预热缓存，再并发 POST `{hidden:['plugins']}` 与
  `{collection:{enabled:false,selectedId:'horon'}}`）：

  ```
  r1: { hidden: ['plugins'], collection: { enabled: true, selectedId: null } }
  r2: { hidden: [], collection: { enabled: false, selectedId: 'horon' } }
  文件最终: hidden: [], collection: { enabled: false, selectedId: 'horon' }   ← hidden 那次更新丢了
  ```
- 顺序 POST 的既有测试（`client-selfcheck.mjs` 的 `a POST may update one half...`）覆盖不到这个交错。
- 未改代码；`host-state.test.mjs` 只测了顺序局部更新（现有契约）。

### 3. cockpit：`label` thunk 抛错会让整个 `readPages` 抛出去

- 位置：`packages/dsh-cockpit/client.js` 的 `pageLabel()`（约 104–107 行）直接调用
  `options.label()`，没有 try/catch（leftpanel 的 `resolveLabel()` 是包了 try/catch 并回退到 id 的）。
  `readPages`/`syncPages` 也没有兜底，因此一个坏插件的 label thunk 会在 slots/locale 订阅回调里抛错，
  可能影响同一条通知链上的其它页面插件。
- 这是读代码得到的，没有写失败测试（不想把「抛错」钉成契约）。
- 未改代码。
