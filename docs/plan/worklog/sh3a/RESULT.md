# SH3a（左侧面板 · 宿主侧）RESULT

分支 `wp/sh3a`，基于 WIP `63946a1`（`wp/sh3` 交接）。本包只做宿主侧；浏览器 UI、`client.js` 拆分、
bug①、DOM 测试归 SH3b。

## 结论

- 宿主行为已从旧包 `packages/dsh-leftpanel/index.js` 搬进
  `modules/shell/src/host/leftpanel.ts`（行入口）+ `leftpanel-state.ts`（文档/归一化/存储/路由），
  契约与旧包逐字段一致（路由、方法、响应形状、错误码、文件位置与形状）。
- K12a 复现的 bug②（并发 POST `hidden` 与 `collection` 丢更新）已修：`store.patch()` 把
  「读当前文档 → 合并补丁 → 原子写盘」整个放进同一条串行 promise 链，handler 不再先 `read()` 再
  `write()`。路由层与 store 层各一条并发回归测试；去掉串行化两条都红（见下）。
- 旧数据兼容：缺 `collection` 的老文件按默认（`enabled: true`）回落；坏 JSON / 空文件 / 顶层非对象
  回落空文档并 warn；多余字段丢弃；`version` 统一 1；写入仍是 2 空格 + 末尾换行、权限 0600、
  临时文件 + rename。
- 验收全绿：`mod-shell:verify` 32/0/0（原 15）、`dsh-harness:verify` 16/0/0、八旧包 902/0/0、
  `agent:verify` OK、`eslint modules` 0、`deps`/`manifest:check`/`build` 0。

## 宿主接口约定（SH3b 照这个做浏览器侧）

### 行与路由

| 项 | 值 |
| --- | --- |
| 宿主行 id（Loader 单行开关） | `harness-leftpanel` |
| 行名 / patch 行 name | `dsh-harness/leftpanel`（`module.json` hostRows `subpath: leftpanel`） |
| 宿主入口 | `modules/shell/src/host/leftpanel.ts`（`export const name = 'harness-leftpanel'`、`inject = ['webServer']`、`apply`） |
| 装配 exports | `packages/dsh-harness/package.json` → `"./leftpanel": "./lib/modules/shell/leftpanel.js"` |
| 路由 | `GET|POST /api/left-panel/state`（`kind: 'exact'`，`auth: 'required'`） |
| 鉴权 | DSH 0.3 webServer 按 `required` 准入（未认证由 WebServer 自己回 401/503）；kernel 闸再按 peer 约定检一次：handler 第三参为 `undefined` → 401 `unauthorized`（`text/plain`、`no-store`）。旧包挂在 `connection.fetch` 栅栏里，等价于 required。 |
| 数据文件 | `$DSH_HOME/left-panel.json`（**DSH_HOME 根，不是 `modules/shell/`**；`DSH_HOME` 空/未设 → `~/.dsh`，`~` 展开）。文件名是 K10 冻结标识，别改。 |
| 响应头 | `content-type: application/json; charset=utf-8`、`cache-control: no-store` |

### 文档形状（GET 响应 / POST 响应 / 落盘文件三者同形）

```json
{ "version": 1, "hidden": ["a", "b"], "collection": { "enabled": true, "selectedId": null } }
```

- 键顺序固定：`version` → `hidden` → `collection`；`collection` 内 `enabled` → `selectedId`。
- 落盘格式：`JSON.stringify(doc, null, 2) + "\n"`，权限 `0600`，临时文件 + `rename`（不留 `.tmp`）。
- 默认文档：`{ version: 1, hidden: [], collection: { enabled: true, selectedId: null } }`。

### GET

- 200 + 当前文档；**读不创建文件**。
- 文件不存在 / 坏 JSON / 空文件 / 顶层不是对象 → 默认文档（不报错）；ENOENT 不 warn，其余 warn
  一次 `[left-panel] ignoring unreadable state file: …`。
- 读到的文档会归一化：`hidden` 只留干净 id 并去重升序；`collection.enabled` 缺省 = `true`（老文件
  没有这个键 = 新装默认开）；`selectedId` 非干净 id → `null`；多余字段丢弃。

### POST

- 正文：原始 JSON 文本（不要求 `content-type`）。空正文 / 非法 JSON → `400 {"error":"unreadable-body"}`；
  正文 > 64 KiB（`MAX_BODY_BYTES`）→ 同样 `400 unreadable-body`，不写文件。
- 正文不是对象（`null` / 数组 / 标量）→ 视作 `{}`，**不改文档**，仍回当前文档。
- 字段语义：**只有字段缺省（`undefined` / 不带这个键）才表示“不改”**；
  - `hidden`：给了就整份替换。非数组 → `[]`；元素只留字符串，`trim` 后非空、长度 ≤ 120、不含空白；
    去重 + 升序排序。`hidden: null` 也算“给了”，归一成 `[]`。
  - `collection`：给了就整份替换。非对象 → 默认值；`enabled` 只有字面 `true` 才算开（缺省 `true`，
    `"true"` / `1` 之类 → `false`）；`selectedId` 只留干净 id，否则 `null`。
- 响应：200 + **合并落盘后的整份文档**（客户端以它为准更新本地镜像，不用猜什么被接受）。
- 并发：同一时刻的多个 POST 串行合并；一个只带 `hidden`、一个只带 `collection` 同时发，最终两份都在。
- 不支持的方法（PUT/PATCH/DELETE…）→ `405 {"error":"method-not-allowed"}`，不碰文件。
- 读写异常（如 home 不可写）→ 200 `{"error":"state-failed","hidden":[]}` + warn
  `[left-panel] state request failed: …`（与旧包逐字一致，页面据此显示“只保存在本标签页”）。
- 路由注册失败只 warn `[left-panel] state route registration skipped: …`，`apply` 返回 `false`，不抛。

### 浏览器侧兼容键（SH3b 用，全部冻结）

| 名称 | 值 | 格式 |
| --- | --- | --- |
| hidden 镜像键 | `dsh-leftpanel:hidden` | `JSON.stringify(string[])`，空为 `"[]"` |
| collection 镜像键 | `dsh-leftpanel:collection` | `JSON.stringify({enabled, selectedId})` |
| 隐藏行属性 | `data-dsh-leftpanel-hidden` | 存在即隐藏 |
| 集合行属性 | `data-dsh-leftpanel-collection` | 注入的合成行 |
| 集合卡片属性 | `data-dsh-leftpanel-card` | 悬浮/点击展开的卡片 |
| 更多入口隐藏属性 | `data-dsh-leftpanel-more-hidden` | 外壳“更多”被折叠时标记 |
| 钉住行列表属性 | `data-dsh-leftpanel-pinned` | 行列表钉在滚动区顶部 |
| 子卡片属性 | `data-dsh-leftpanel-subcard` | 卡片里的“更多”嵌套卡 |
| slot | `sidebar.panellist` | 行列表来源 |
| 设置节 id | `left-panel` | `settings.section` |
| locale 命名空间 | `leftPanel` | `ctx.locale.register('leftPanel', {zh,en})` |

旧包读镜像的容错与归一化规则（`normalizeIds` / `normalizeCollection`）与本包宿主一致：镜像坏了
回 `[]` / 默认，宿主文件始终是权威。

### 代码入口（测试可直接用）

```ts
import {
  STATE_PATH, STATE_VERSION, COLLECTION_DEFAULT, resolveStateFile,
  normalizeHidden, normalizeCollection, normalizeDocument,
  createLeftpanelStore, createStateHandler, applyLeftpanel,
} from './leftpanel-state.ts'
import { name, inject, apply } from './leftpanel.ts'
```

- `createLeftpanelStore({ homeDir?, logger? })` → `{ file, read(), patch(patch), write(hidden, collection?) }`；
  `patch` 是并发安全的补丁写，`write` 保留旧包签名。
- `createStateHandler(store, logger?)` → node 风格 `(req, res) => Promise<void>`（已过 kernel 闸的用法见
  `applyLeftpanel`）。

## 改动与提交

| 提交 | 内容 |
| --- | --- |
| `63946a1`（WIP，继承） | 宿主状态层 + 浏览器骨架 |
| `302d78e` | 新增宿主行为测试 17 条；`shell.module.test.mjs` 两行宿主断言；module.json 描述 + `manifest:write`；WIP 骨架两处类型修补（`messages.ts` / `collection-row.ts`） |
| `9c3cb93` | `libs/dsh-api/{api-inventory.json,dsh-api.md}` 重生成（新增 `leftpanel.ts` 的 `inject webServer`；122→123 / inject 36→37），**单独提交，供主会话裁决** |
| 本工作记录 | `docs/plan/worklog/sh3a/**` |

改动文件：

- `modules/shell/test/shell.leftpanel.host.test.mjs`（新，17 条）
- `modules/shell/test/shell.module.test.mjs`（hostRows 1→2 + leftpanel 入口/装配断言）
- `modules/shell/module.json`（description 补 leftpanel 行；hostRows 行本身在 WIP 已加）
- `packages/dsh-harness/src/generated/modules.ts`（manifest:write 生成，随 description）
- `modules/shell/src/client/leftpanel/messages.ts`、`collection-row.ts`（仅类型修补，见 BLOCKED §2）
- `libs/dsh-api/api-inventory.json`、`dsh-api.md`（生成物，见 BLOCKED §1）

## 验收证据（实际命令与输出）

### 1. `mod-shell:verify`（要求 >15、0 fail、0 skip）

```
$ pnpm -s nx run mod-shell:verify --skip-nx-cache
ℹ tests 32
ℹ pass 32
ℹ fail 0
ℹ skipped 0
 NX   Successfully ran target verify for project mod-shell and 4 tasks it depends on
exit=0
```

（日志：`evidence/05-mod-shell-verify.log`；测试数 15 → 32，新增 17 条。`typecheck` 也在这个 target 里。）

### 2. `dsh-harness:verify`

```
$ pnpm -s nx run dsh-harness:verify --skip-nx-cache
ℹ tests 16
ℹ pass 16
ℹ fail 0
 NX   Successfully ran target verify for project dsh-harness and 10 tasks it depends on
exit=0
```

`kernel.test.mjs` / `bundle.test.mjs` **未改**：加的是纯宿主行（无页面、无 client 块），两条期望不用动。

### 3. `manifest:write` / `manifest:check` / `build`

```
$ pnpm -s nx run dsh-harness:manifest:write   → NX Successfully ran target manifest:write, exit=0
$ pnpm -s nx run dsh-harness:manifest:check   → NX Successfully ran target manifest:check, exit=0
$ pnpm -s nx run dsh-harness:build            → NX Successfully ran target build, exit=0
```

`cordis.patch.yml` 生成行：`- id: harness-leftpanel` / `name: dsh-harness/leftpanel`；
`lib/modules/shell/leftpanel.js` 已产出。

### 4. 八旧包 verify + `agent:verify`

```
$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；12 个包 1067 个测试（fail=0, skipped=0）
  package dsh-archify-projects  — tests=217 · 基线 217
  package dsh-cockpit           — tests=15  · 基线 15
  package dsh-context-domains   — tests=83  · 基线 83
  package dsh-credentials-vaultwarden — tests=110 · 基线 110
  package dsh-design-system     — tests=14  · 基线 14
  package dsh-horon             — tests=360 · 基线 360
  package dsh-leftpanel         — tests=69  · 基线 69
  package dsh-plugin-updater    — tests=34  · 基线 34
  package dsh-harness           — tests=16  · 基线 16
  package kernel                — tests=104 · 基线 104
  package mod-shell             — tests=32  · 基线 15，+17（基线可更新）
  package ui                    — tests=13  · 基线 13
exit=0
```

八旧包 = 217+15+83+110+14+360+69+34 = **902 / 0 fail / 0 skip**。`mod-shell` 15→32，属“基线可更新”
（主会话合并后用 `node tools/baseline/record.mjs` 重录；本包未动 `tools/baseline/**`）。

### 5. 其他门禁

```
$ pnpm exec eslint modules        → exit=0（无输出）
$ pnpm -s nx run workspace-tools:deps → NX Successfully ran target deps, exit=0
```

## 反向验证（红 → 还原绿）

全部日志在 `docs/plan/worklog/sh3a/evidence/`。

### A. 去掉写串行化（bug② 必须被抓到）

`leftpanel-state.ts` 的 `patch`/`write` 从 `serialized(async () => applyPatch(...))` 改成直接
`applyPatch(...)`：

```
$ node --test modules/shell/test/shell.leftpanel.host.test.mjs
✖ 并发 POST hidden 与 collection：两个字段都保留，不丢更新（bug ② 回归）
✖ store 层并发 patch：串行合并，后一个读到前一个的结果
ℹ tests 17  ℹ pass 15  ℹ fail 2        exit=1
  actual:   { version: 1, hidden: [], collection: { enabled: false, selectedId: 'horon' } }
  expected: { version: 1, hidden: [ 'plugins' ], collection: { enabled: false, selectedId: 'horon' } }
```

还原后：

```
$ node --test modules/shell/test/shell.leftpanel.host.test.mjs
ℹ tests 17  ℹ pass 17  ℹ fail 0        exit=0
```

（日志：`02-reverse-serialization.log`。）

### B. POST「缺省不改」改成「缺省覆盖」

`applyPatch` 里 `patch.hidden === undefined ? current.hidden : …` 改成 `normalizeHidden(patch.hidden)`，
`collection` 同理：

```
$ node --test modules/shell/test/shell.leftpanel.host.test.mjs
✖ POST 缺省不改：只带一半只改那一半；{} / null / 数组都不动文档
✖ 旧文件兼容：缺 collection 按默认值回落；…
✖ 老文件根本没有 collection 键…
✖ 并发 POST hidden 与 collection…
✖ store 层并发 patch…
✖ store：读盘后 hidden-only write 保留 collection…
ℹ tests 17  ℹ pass 11  ℹ fail 6        exit=1
```

还原后 17/17 绿。（日志：`03-reverse-omit-overwrites.log`。）

### C. 写盘丢掉 `hidden` 字段（SH3 任务书 §6 的例子）

`applyPatch` 的 `hidden` 改成恒 `[]`：

```
$ node --test modules/shell/test/shell.leftpanel.host.test.mjs
ℹ tests 17  ℹ pass 9  ℹ fail 8         exit=1
✖ POST 两份字段… ✖ POST 缺省不改… ✖ 旧文件兼容… ✖ 并发 POST… ✖ store 层并发…
✖ store：读盘后 hidden-only write… ✖ store：写失败不毒化… （等）
```

还原后 17/17 绿。（日志：`04-reverse-drop-hidden.log`。）

## 数据兼容实测（不启动 DSH，直接跑新实现 + 旧格式文件）

- 旧格式（`{version: 7, hidden: ['b','a','a'], collection: {selectedId: ' horon '}, extra}`）→ GET 得
  `{1, ['a','b'], {enabled: true, selectedId: 'horon'}}`；POST 只改 hidden 后，读到的 collection 仍在，
  落盘只剩三个键。
- 根本没有 `collection` 键的老文件 → GET 默认 `enabled: true`；再 POST collection 后写回带完整
  collection。
- 坏 JSON / 空文件 / 顶层数组 → 默认文档 + 一次 warn，不报错。
- 旧包读法（`createStateStore` 规则）读新写的文件：`version === 1`、`hidden` 为字符串数组、
  `collection` 为 `{boolean, string|null}`，可原样继续用。

## 进程与端口

- 本包**没有启动 DSH、没有监听端口、没有留后台进程**（测试都是 `node --test` 直接跑源码，跑完退出）。
- 末端 `ss -ltnp`：`127.0.0.1:13194` 由 **外部进程** pid 3604732 监听（19:21:25 启动，cwd
  `/home/xirizhi/work/tmp/2026-12-23/iso-sh3`，`DSH_HOME=…/iso-sh3/home`，不是本包起的，未触碰）；
  `127.0.0.1:13080` 是主 GUI；`:3080` 是 `dsh-dev` 容器——均未访问、未改动。

## 未做（按拆包留给 SH3b / 主会话）

1. 浏览器侧：`modules/shell/src/client/leftpanel/**` UI 组件、`client.js` 1660 行拆分、收纳/隐藏/排序、
   两个存储键读写、bug①（关掉集合模式后清理注入的 row/card/pin）、DOM 测试。
2. 隔离 DSH 实测（SH3 验收 5）需要浏览器侧完成后再做；SH3a 按任务书不启动 DSH。
3. `libs/dsh-api` 生成物 diff 已单独提交 `9c3cb93`，主会话可保留或丢弃（见 BLOCKED §1）。
