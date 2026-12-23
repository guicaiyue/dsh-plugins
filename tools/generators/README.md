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
modules/<id>/project.json         Nx 项目 mod-<id>：targets typecheck / test / verify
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

## 落盘之后做什么

生成器返回的 `callback` 会跑 `node tools/harness-manifest/generate.mjs`（等价
`pnpm -s nx run dsh-harness:manifest:write`），把三份装配产物按新清单重写。之后自己再跑：

```bash
pnpm -s nx run dsh-harness:manifest:check
pnpm -s nx run mod-<id>:verify
pnpm -s nx run dsh-harness:build
pnpm agent:verify
```

## 生成器不代写的东西（故意的）

- **测试数基线** `tools/baseline/verify-baseline.json`：归 K1 / 主会话，用
  `node tools/baseline/record.mjs` 重录。新模块不在这个棘轮里，详见 `skills/harness/SKILL.md`
  的「棘轮只咬基线八包」。
- **整包页面基线** `packages/dsh-harness/tests/pages/baseline.json`：要起隔离 DSH 实测，
  用 `K13_UPDATE_BASELINE=1` 重录。生成器只在收尾提示里点名，不猜数字。
- **接口清单** `libs/dsh-api/api-inventory.json`：生成出来的模块会多一条
  `inject: webServer` 使用记录，`node libs/dsh-api/scripts/inventory.mjs --check` 因此会红；
  删掉演练模块后恢复。这条口径由 `libs/dsh-api` 说话。

## 自测与演练

```bash
pnpm -s nx run tools:verify                  # 生成器自测（node --test，22 条）
node tools/generators/drill.mjs              # 演练：add-module → 四道门禁 → add-page → 再来一遍 → remove-module → agent:verify
node tools/generators/drill.mjs --reverse    # 反向验证：在 /tmp 副本里把 mod-probe 补进基线，删掉生成的测试 → agent:verify 必红 → 还原 → 绿
```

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
