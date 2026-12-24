# tools/generators —— 加模块 / 加页面的本地 Nx 生成器

给合包 `dsh-harness` 加东西时用这两条命令，别手抄 `modules/shell`：

```bash
pnpm nx g tools:add-module <id> --dry-run      # 先看会建哪些文件（不落盘）
pnpm nx g tools:add-module <id>                # 建 modules/<id>/ 并重生成三份装配产物
pnpm nx g tools:add-page <module> <page-id>    # 给已有模块加页面
pnpm nx g tools:remove-module <id>             # 删模块（add-module 的逆操作）
```

面向人的完整说明在 `skills/harness/SKILL.md`；这里只讲这套生成器自己怎么组织、怎么改、怎么自测。

## 为什么是 Nx 本地生成器

- 生成物不是「复制一份模板」：行 id / subpath / 页面 key / 页面组件文件名都要求**全仓唯一**，
  装配产物（`cordis.patch.yml`、`packages/dsh-harness/package.json` 的 `exports`+`files`、
  `src/generated/modules.ts`）必须由 `tools/harness-manifest/generate.mjs` 从清单算出来。
  这些约束写在生成器里，比写在文档里难绕过。
- 走 Nx 的 tree：`--dry-run` 时 Nx 不落盘，只打印 `CREATE` / `UPDATE` 清单；真实运行时
  落盘之后 Nx 才执行生成器返回的 `callback`（重生成装配产物）。

## 集合是怎么被 `pnpm nx g tools:...` 找到的

Nx 解析 `nx g <collection>:<generator>` 时，先把 `<collection>` 当包名解析；解析不到就退回
「工作区里的本地插件」，而本地插件要求**是 pnpm workspace 包**并且 `package.json` 里有
`generators` 字段（见 `node_modules/nx/dist/src/command-line/generate/generator-utils.js`）。
所以这里有三个小东西：

| 文件 | 作用 |
| --- | --- |
| `package.json` | `name: "tools"`（集合名）、`generators: "./generators.json"`、`main` 指向同一个文件（Nx 靠入口表找到这个项目） |
| `generators.json` | 三个生成器的 `factory` + `schema` |
| `project.json` | Nx 项目 `tools`（`type:tool`）；`test` 跑自测，`verify` 包一层，`drill` 跑演练 |

`tools/generators` 因此是 `pnpm-workspace.yaml` 里 `tools/*` 的唯一例外
（`- tools/generators` 一行）。它没有依赖，所以 **`pnpm-lock.yaml` 不产生 importer 条目**：
加这一行后 `pnpm install --frozen-lockfile` 仍通过、锁文件零改动（实测，见
`docs/plan/worklog/k8/RESULT.md`）。

## add-module 产出什么

```
modules/<id>/module.json          清单（单一真源：宿主行 + 页面 + client.slot/inject）
modules/<id>/project.json         Nx 项目 mod-<id>：targets lint:design / typecheck / test / verify
modules/<id>/tsconfig.json        继承 tsconfig.harness.json
modules/<id>/src/host/index.ts    宿主行入口（name=harness-<id>，inject=['webServer']，匿名信息路由）
modules/<id>/src/client/<N>Page.tsx
modules/<id>/test/<id>.module.test.mjs   清单 ↔ 文件 ↔ 装配产物
modules/<id>/test/<id>.host.test.mjs     宿主行行为（import .ts + 假 ctx，不启动 DSH）
modules/<id>/README.md / AGENTS.md
```

命名：模块 id = 目录名 = subpath；行 id `harness-<id>`；行名 `dsh-harness/<id>`；
页面 key `harness-<id>`；页面组件 `<Pascal>Page.tsx`（`add-page` 用 `<Pascal(PageId)>Panel.tsx`，
避免与模块首页组件重名——浏览器块名 `client.<组件文件名>.js` 全仓唯一）。

`add-page` 会拦「页面 key 已被占用」「组件文件已存在」两种撞车。新页 key 恒为 `harness-<page-id>`，
现役 12 个页面 key 都是冻结的旧 key（`dsh-horon` / `design-system` / …，没有以 `harness-` 开头的），
所以页面 key 撞车在真实清单上构造不出来——自测用 `addPage(tree, { …, usage })` 注入一份
带 `harness-<page-id>` 的 usage 把它钉住（`options.usage` 是测试口，Nx schema 不暴露；
见 `test/generators.test.mjs` 的「名字撞车」用例）。

## 落盘之后做什么

生成器返回的 `callback` 会**依次**跑三件事（都在落盘之后）：

1. `node tools/harness-manifest/generate.mjs`（等价 `pnpm -s nx run dsh-harness:manifest:write`）——
   按新清单重写三份装配产物；
2. `node libs/dsh-api/scripts/inventory.mjs --write`——重生成接口清单
   （`libs/dsh-api/api-inventory.json` + `dsh-api.md`）。
3. `node tools/harness-manifest/pages-check.mjs`（静态页面接线，0.1s）——比对
   `modules/*/module.json` 的 pages 与 K13 `page-catalog.mjs` / `baseline.json` 的 key/label/order，
   把**还要手改的文件**（模块 pin 测试 / 跨模块顺序 pin / 页面目录 / K13 基线 / 文案表）和命令
   一次性点名打印出来。

第 2 步是必须的：生成的模块带 `export const inject = ['webServer']` 这类使用处，
`dsh-api:inventory:check` 的 `inject` 使用处会变，不跟着重写的话
`dsh-api:verify` 与根 `pnpm verify` 都会红。`remove-module` 同样重生成（清单会回到原样）。

收尾打印的「测试数基线」数字**从 `tools/baseline/verify-baseline.json` 现算**（包数 / 测试数 /
录制时间），不再写死在生成器里；当前值以该文件与 `node tools/baseline/record.mjs` 为准。

之后自己再跑：

```bash
pnpm -s nx run dsh-harness:manifest:check
pnpm -s nx run mod-<id>:verify
pnpm -s nx run dsh-harness:build
pnpm -s nx run dsh-harness:test        # kernel 行状态 + 浏览器产物检查（加行/加页后最容易红）
pnpm -s nx run dsh-api:verify          # 接口清单 --check + tsc
pnpm -s nx run workspace-tools:pages   # 静态页面接线（缺页/多页/顺序错直接点名）
pnpm agent:verify
```

## 生成器不代写的东西（故意的）

- **测试数基线** `tools/baseline/verify-baseline.json`：归 K1 / 主会话，用
  `node tools/baseline/record.mjs` 重录。包清单与测试数看 `tools/baseline/verify-baseline.json`
  （`expectedPerPackage` / `expectedBaseline`），生成器收尾会现算；新模块 `mod-<id>` 不在这个棘轮里。
  详见 `skills/harness/SKILL.md` 的「棘轮只咬基线里登记的包」。
- **整包页面基线** `packages/dsh-harness/tests/pages/baseline.json`：K13 的 Playwright 测试
  装的是**现役装配**（`start-dsh.mjs` 的 `PACKAGES` = `dsh-harness`，旧插件包全删了），
  `pages.spec.mjs` 要求 `page-catalog.mjs` 里有手写条目（选择器必须来自真实 DOM，不能猜）——
  生成器加出来的页面**不在**这份基线里。`pages-check` 会点名缺页与要改的文件/命令，
  但**不自动写** `baseline.json`（只能真跑隔离 DSH 用 `K13_UPDATE_BASELINE=1` 录）。
  干净 checkout 没有 `modules/memory/horon-src`（发布生成物），录之前先
  `node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>`。
- **接口清单** 不由人写：生成器已经代跑 `--write`（见上）。手工改过模块源码后自己跑一次
  `node libs/dsh-api/scripts/inventory.mjs --write`，用 `--check` 验。

## 自测与演练

```bash
pnpm -s nx run tools:verify                  # 生成器自测（node --test tools/generators/test）
node tools/generators/drill.mjs              # 演练：add-module → manifest:check / mod-probe:verify / build / dsh-harness:test /
                                             #   dsh-api:verify / agent:verify → add-page → 再来一遍 → remove-module → 再来一遍
                                             #   → 三份装配产物 + 接口清单 sha256 逐字节回到演练前
node tools/generators/drill.mjs --reverse    # 反向验证：在 /tmp 副本里把 mod-probe 补进基线，删掉生成的测试 → agent:verify 必红 → 还原 → 绿
```

> 演练的 `agent:verify` 步骤：加模块/加页面后 `workspace-tools:pages` 会红（新页面不在
> `page-catalog.mjs` / `baseline.json` 里，这是设计意图），`modules/memory` 的跨模块顺序 pin 也会红；
> 要只验生成物本身用 `node tools/generators/drill.mjs --skip-verify`。页面基线由主会话真跑 K13 重录。

自测用内存 tree（`test/fake-tree.mjs`）驱动三个生成器，断言「会建哪些文件、内容对不对、
撞车会不会被拦住」，**不碰真实工作树**；真链路由 `drill.mjs` 负责（它会真的建 `modules/probe`
再删掉，收尾核对 `git status` 里没有残留）。

## 改这套生成器时的注意

1. 模板在 `lib/templates.mjs`：改它等于改「以后新模块长什么样」，同步改
   `skills/harness/SKILL.md`、`modules/*/AGENTS.md` 模板与自测。
2. 只写仓库内相对路径，写盘一律走 `tree`；不要 `fs.writeFileSync`（否则 `--dry-run` 会骗人）。
3. 生成产物里别出现 DSH 0.3 已移除的 API 名（`findDOMNode`、`requestRejection`、
   `tools.definitions`、`ReactDOM.render`）——`workspace-tools:dsh-compat` 会扫。
4. 生成产物里别 import 旧插件包（`packages/dsh-*`）——`modules/**` 有 `no-restricted-imports`。
