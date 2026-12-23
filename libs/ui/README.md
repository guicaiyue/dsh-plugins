# libs/ui（`@dsh-harness/ui`）

合包后的**设计系统共享件**（Nx 项目 `ui`，`type:shared`，零运行时依赖）。

搬自旧包 `packages/dsh-design-system` 的非 DSH 依赖部分：设计规范与三套设计的数据、
`.ds-*` 组件 kit、作用域 token 与陈列页 HTML 的生成脚本、当前设计 id 的读写。
旧包在 SH5 删除前保持原样：它自己的 client 走宿主主题服务 `ctx.theme.overrideTokens`，
那部分依赖 DSH，不属于本包（见「没有搬过来的部分」）。

## 目录

```
libs/ui/
├── design/                  # 唯一来源：规范 + 三套设计 + active.json + dsh-map.json
│   ├── ui-spec.json         # 角色 / 阶梯 / 组件契约 / 版式 / 规则
│   ├── designs/*.json       # stone / mist / paper（palette + scales + recipes + passthrough）
│   ├── active.json          # 默认设计
│   └── dsh-map.json         # DSH 宿主 token 映射（--dsw-alias-* → 角色 / 混合 / 字面量）
├── spec/
│   ├── kit.css              # .ds-* 组件外观（只引用角色变量与阶梯）
│   ├── samples.json         # 陈列页样本
│   ├── gallery.css          # 陈列页外壳与设计切换卡片的 .dsg-* 样式
│   └── schema.json          # 规范/设计的 JSON Schema（作者用）
├── scripts/build.mjs        # design/ + spec/ → src/generated/design-data.ts（--check 只比对）
├── src/
│   ├── types.ts             # DesignCatalog / HostTokenMap 等公开类型
│   ├── store.ts             # 当前设计 id 的读写（唯一持久化键 + 作用域属性）
│   ├── generated/design-data.ts  # 生成物，不要手改
│   └── index.ts             # 公开入口
└── test/*.test.ts           # node --test（数据完整性、生成物新鲜度、设计切换语义）
```

## 硬约束

1. **改了 `design/` 或 `spec/kit.css` 就跑 `node libs/ui/scripts/build.mjs`**，否则
   `ui:styles:check` 会红（`--check` 逐字节比对生成物）。
2. **持久化键 `dsh-design-system:design` 不许改**（`tools/contract-guard/identifiers.json` 的
   `storage.design-system.design`）：改名会让用户已选主题重置。
3. **零运行时依赖**：这里只有数据、CSS 字符串与纯函数；不 import 任何插件包、不引 node 内置
   模块、模块顶层不碰 `document` / `localStorage`（副作用只在函数里）。
4. **只用角色变量与阶梯**：`design/` 与 `spec/kit.css` 里不写 hex/rgb/oklch、字号/圆角/控件高度
   不写死；新组件先补 `design/ui-spec.json` + 各设计 `recipes` + `spec/kit.css`，再 `build`。
5. **消费者只加 `.dsh-ds`**：页面根元素带上 `.dsh-ds` 就继承当前设计；换设计走
   `setDesignId()`（写 `html[data-ds-design]` + 存储键）。

## 没有搬过来的部分（在 SH5 之前仍归旧包）

| 部分 | 在哪 | 为什么 |
| --- | --- | --- |
| 宿主级换装 `ctx.theme.overrideTokens('dsh-design-system', tokens)` | `packages/dsh-design-system/src/client.js` | 依赖 DSH 宿主主题服务；合包后的浏览器入口只登记页面，没有把 `theme` 服务透给模块（见 `modules/shell/README.md`）。`HOST_TOKENS` 已在生成物里备着。 |
| 设置页「外观主题」三张卡片（`settings.general.item`） | 同上 | 同上：模块页面拿不到设置槽位。 |
| 作者侧脚本 `spec validate / gen / lint / baseline / codegen` | `packages/dsh-design-system/scripts/spec.mjs` | 1500 行的规范校验/生成器；旧包还在用它自己的 `verify`，SH5 删旧包时再搬。`tools/design/tokens.mjs` 也仍直接读旧包的 `design/`。 |

## 命令

```bash
node libs/ui/scripts/build.mjs            # 重新生成 design-data.ts
node libs/ui/scripts/build.mjs --check    # 只比对（新鲜度门）
pnpm -s nx run ui:verify                  # typecheck + node --test + styles:check
```
