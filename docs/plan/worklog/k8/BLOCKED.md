# K8 阻塞 / 越界事项

> 第二轮（合入 `refactor/harness` `45ee13c` 之后）的状态更新在每节开头标「第二轮」。

## 1. `pnpm agent:verify` 的测试数棘轮不覆盖新模块（验收 5 的红→绿只能在副本里证明）

**第二轮**：集成分支的基线已扩到 **10 个包、合计 1021**（八旧包 902 + `kernel` 104 + `dsh-harness` 15）——
`dsh-harness` / `kernel` **进了**棘轮（删它们的测试会真的红，这也是「加模块后 dsh-harness:test 假红」
必须修的原因，见 RESULT 第二轮 §1）。但新模块 `mod-<id>` 仍**不在**名单里。

- 现状：`tools/agent/lib/verify.mjs` 的 `nx-verify` 范围 = `tools/baseline/verify-baseline.json` 的键。
  新模块是独立 Nx 项目 `mod-<id>`，不在其中。
- 实测（本工作树，probe 在）：删掉 `modules/probe/test/probe.host.test.mjs`（2 条用例）后
  `pnpm -s nx run mod-probe:verify` 仍 exit 0（`ℹ tests 2`），`pnpm agent:verify` 仍 exit 0
  （7/7 道门禁，10 包 1022 不变）。
- K8 的处理：`node tools/generators/drill.mjs --reverse` 在 `/tmp` 副本里把 `mod-probe` 补进副本的基线
  （`expectedPerPackage['mod-probe']=4`、合计 1025，模拟「基线主人重录之后」），再删同一个测试：
  `agent:verify` exit 1，`[baseline-regression] mod-probe: 测试数 2 < 基线期望 4（少了 2 个）`；
  还原后 exit 0。**工作树的基线文件一个字节没动**（归 K1 / 主会话）。
- 主会话已说明：M2 每次合入后把 `mod-*` 加进基线。在那之前新模块的测试只有
  `pnpm -s nx run mod-<id>:verify` 的用例数可看，**没有棘轮保护**。

## 2. 接口清单（`dsh-api:inventory:check`）—— 第二轮已修（生成器代跑 `--write`）

**第二轮**：`add-module` / `add-page` / `remove-module` 的 callback 在重写三份装配产物之后，
再跑 `node libs/dsh-api/scripts/inventory.mjs --write`（`tools/generators/lib/harness.mjs` 的 `writeInventory`）。
实测：加 probe 后清单 122 → 123 处使用（inject 36 → 37），`dsh-api:verify` 绿；删 probe 后回到 122，
`api-inventory.json` / `dsh-api.md` 与 HEAD 逐字节相同（evidence/round2-red-green.txt §3/§4/§7）。

- 地界说明：这一步会写 `libs/dsh-api/api-inventory.json` 与 `dsh-api.md`（K3 的目录）。
  主会话在第二轮明确要求「生成器顺手跑 `--write`」，所以 K8 照做；**没改** `libs/dsh-api` 的脚本与口径。
- 残余口径（留给人决定，不阻塞）：生成器产出的骨架 `export const inject = ['webServer']` 会被
  接口清单当成一条真实使用处。现在由 `--write` 跟着更新，所以不红；如果以后希望「骨架 inject 不进清单」，
  那是 `libs/dsh-api` 的口径问题（K3），不是生成器的事。
- 手工改模块源码（不走生成器）后要自己跑一次 `inventory.mjs --write`，`--check` 会点名。

## 3. `tools/*` 不进 pnpm-workspace 的约定有一个例外（`tools/generators`）

- 事实：Nx 解析 `nx g <collection>:<generator>` 只认「node_modules 里的包」或「pnpm workspace 包 +
  `package.json.generators`」（见 `node_modules/nx/dist/src/command-line/generate/generator-utils.js`
  与 `project-graph/plugins/local-plugin-project.js`）。所以本地生成器不放 workspace 里就没有
  `pnpm nx g tools:add-module ...` 这个入口。
- 已做：`pnpm-workspace.yaml` 加 `- tools/generators`。该包零依赖；集成分支的 `pnpm-lock.yaml`
  已带 `tools/generators: {}` importer（主会话补的），`pnpm install --frozen-lockfile` 通过。
- 仍待补：`tools/agent/README.md:12` 还写着「`tools/*` 不进 `pnpm-workspace.yaml`」。
  那个文件在 `tools/agent/`（K7 地界），K8 没改；建议主会话补一句「例外：`tools/generators`（本地生成器集合）」。

## 4. `@nx/devkit` 只有传递依赖（不是阻塞，记录用）

- 任务书要求先确认 `@nx/devkit` 在不在：**在**（`node_modules/@nx/devkit`，nx 24.1.1 的依赖），
  但根 `package.json` 没声明它（根 package.json 归 K1）。
- 处理：生成器**不 import `@nx/devkit`**，只用 Nx 传进来的 tree（`exists` / `read` / `write` / `delete`）
  和 Node 内置模块——不需要 K1 加依赖、也不需要改 `pnpm-lock.yaml`。
- 以后若要用 devkit 的 helper（`generateFiles` / `names` / `formatFiles`），需要 K1 在根
  `devDependencies` 加 `@nx/devkit` 并更新锁文件。

## 5. `skills/harness/SKILL.md` 的发现路径 —— 第二轮已由主会话解决

**第二轮**：集成分支的 `tools/agent/lib/docs.mjs` 已把仓库根 `skills/<名字>/SKILL.md` 认作 `repo-skill`。
实测（合并后）：`pnpm -s agent:context skills/harness/SKILL.md` → `1 个 skill — repo-skill`。本项关闭。

## 6. 地界扩展记录（第二轮，主会话明确要求）

第二轮改了这些**原本不在 K8 地界**的文件，都是主会话在退回意见里点名的：

| 文件 | 改了什么 | 为什么 |
| --- | --- | --- |
| `packages/dsh-harness/test/kernel.test.mjs` | 期望从 `HOST_ROWS`/`MODULES` 推导；新增 1 条覆盖用例 | 加模块后 2 条假红（`CHECK.md` §7） |
| `tools/harness-manifest/test/bundle.test.mjs` | React 断言放宽成 `react` 或 `react/jsx-runtime` | 不用 hook 的页面块只有后者（`CHECK.md` 建议 3） |
| `libs/dsh-api/api-inventory.json`、`dsh-api.md` | 由生成器 `--write` 写（加/删模块时） | 接口清单跟着源码走（`CHECK.md` 建议 2） |

其余（`tools/baseline/`、`tools/agent/`、`libs/dsh-api/scripts/`、根 `package.json`、`pnpm-lock.yaml`、
`packages/dsh-harness/src/**`）K8 一个字节没动。
