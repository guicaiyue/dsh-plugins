# 页面模板与迁移清单（PAGE-TEMPLATE）

> 面向：新增 DSH 插件页面、把旧页面迁到共享组件 `@dsh-harness/ui-react` 的作者。
> 规范真源：`libs/ui/design/ui-spec.json` + `libs/ui/design/designs/*.json`；组件契约：`libs/ui-react/src/contracts.json`；
> 资料库：设计系统页「设计库」视图 / 宿主路由 `/api/harness/design-library/**` / 工具 `design_library`。
> 相关文档：`docs/plan/design-system/CONSTRAINTS.md`（检查器与矩阵）、`tools/design/docs/RULES.md`（规则与例外）、
> `modules/shell/skills/dsh-design/SKILL.md`（作者 skill）。

## 一、新页面 8 步

### 1. 在 `modules/<id>/module.json` 登记

```json
{
  "pages": [
    {
      "key": "my-page",
      "label": "我的页面",
      "order": 45,
      "component": "src/client/MyPage.tsx",
      "export": "MyPage"
    }
  ]
}
```

`module.json` 的 `pages` 是**唯一真源**（key / 标签 / 顺序 / 组件 / 导出 / 插槽）。不要手写补丁行或 `exports`。
改完跑 `pnpm -s nx run dsh-harness:manifest:write` 重生成 `src/generated/modules.ts`（或构建时自动）。

### 2. 页面根：`.dsh-ds` + 稳定根标记

```tsx
// modules/<id>/src/client/MyPage.tsx
import { Button, Card, Input, EmptyState, Tabs } from '@dsh-harness/ui-react'

export function MyPage() {
  return (
    <div className="dsh-mp-root dsh-ds" data-harness-page="<moduleId>:my-page">
      <header className="dsh-mp-head">
        <h1>我的页面</h1>
        <Button variant="primary">保存</Button>
      </header>
      <Card>…</Card>
    </div>
  )
}
```

- 页面根必须同时有 **`.dsh-ds`**（作用域 token 与 `.ds-*` kit 才生效）和 **`data-harness-page="<moduleId>:<key>"`**（K13 / 视觉 / `entries --check` 的稳定锚，不依赖内部类名）。`<moduleId>` 是模块目录名（如 `shell`、`distribution`、`credentials`、`memory`、`context-domains`、`archify`）。
- 根 class 保留页面自己的前缀（`dsh-mp-root`）便于业务样式定位；不要用内部类名当测试锚。
- portal 到 `document.body` 的浮层（Dialog/Drawer/Menu/Toast）由 `@dsh-harness/ui-react` 自动带 `.dsh-ds` 根；自己写 portal 时也要带。

### 3. 控件用 `@dsh-harness/ui-react`

先查 `libs/ui-react/src/contracts.json`（契约 → 类 → 导出 → ready/planned）。有就**直接 import**；没有就先走「新增/替换」流程（见下），不要自造 `<button>` / `<input>` / `<select>` / `role="dialog"` 或 `.xxx-btn` 类。

| 场景 | 组件（示例） |
| --- | --- |
| 按钮 / 图标按钮 | `Button`（`primary`/`neutral`/`ghost`/`danger`，`sm`/`md`）、`IconButton` |
| 输入 / 表单 | `Input`、`Textarea`、`Select`、`Switch`、`Checkbox`、`Radio`、`Field`（label/hint/error 关联） |
| 容器 / 列表 | `Card`、`List`、`Table`、`EmptyState`、`Loading`/`Spinner` |
| 反馈 | `StatusAlert`、`Badge`/`Chip`、`Toast`、`Progress`、`Skeleton` |
| 浮层 / 导航 | `Dialog`、`Drawer`、`ConfirmDialog`、`Tabs`、`Menu`、`Breadcrumb`、`Pagination` |
| 文本 / 设置 | `Text`、`SettingsGroup`、`Kbd`、`Avatar` |

行为（焦点进入/恢复、Tab 循环、Esc、外部点击、错误关联、busy 禁用、reduced-motion）在共享组件里，不要自己再包一层。

### 4. 样式：角色变量 + 阶梯

```css
/* modules/<id>/src/client/my-page.css 或 styles.ts 里的模板串 */
.dsh-mp-root { display: grid; gap: var(--sp-3); color: var(--text); background: var(--bg); }
.dsh-mp-head { display: flex; align-items: center; gap: var(--sp-2); }
```

- 颜色只用 `--bg`/`--bg-elev`/`--bg-hover`/`--bg-input`/`--bg-menu`/`--bg-sidebar`/`--border`/`--border-strong`/`--text`/`--text-2`/`--text-3`/`--accent`/`--on-accent`/`--ok`/`--warn`/`--danger`；不写 hex/rgb/hsl/oklch（CSS、JSX style、SVG `fill`/`stroke`、DOM 写入都算）。
- 字号 `--fs-3xs…--fs-xl`、圆角 `--r-xs…--r-pill`、间距 `--sp-1…--sp-6`、控件高 `--ctl-xs…--ctl-xl`。
- **不覆盖共享控件**：不要写 `.ds-btn { … }`、`.dsh-ds { --text: … }` 之类的业务规则（`no-shared-override`）；布局包裹属性（`width`/`max-width`/`margin`/`grid-*`/`flex-*`）允许。
- 旧样式兼容：`.dsh-ds` 子树里宿主 `--dsw-alias-*`/`--dsw-radius-*`/`--dsw-font-family` 已映射到本设计系统；优先直接换成角色变量与共享组件。
- 深浅色跟随宿主 `body[data-ds-dark-theme]`；不要自己监听/存明暗。

### 5. 入口三处登记（自动扩展链路）

页面新增/改名/改顺序时，这条链路必须一致（`node tools/design/cli.mjs entries --check` 会点名缺哪处）：

```
modules/<id>/module.json  pages[]
        │  pnpm -s nx run dsh-harness:manifest:write
        ▼
packages/dsh-harness/src/generated/modules.ts（页面加载器 + registry）
        │  页面根 data-harness-page="<moduleId>:<key>"
        ├── packages/dsh-harness/tests/pages/page-catalog.mjs  PAGE_CATALOG（key/label/declaredOrder/module/selector）
        │        └── packages/dsh-harness/tests/pages/baseline.json（K13 逐页基线，K13_UPDATE_BASELINE=1 重录）
        └── tools/design/visual/targets.json（key/module/label/order/selector；node tools/design/visual/targets.mjs --write 生成）
```

K13 的 72 组合矩阵与视觉矩阵都**从页面目录自动派生**（不硬编码页数）；新页面进来后自动多出 6 个组合（3 设计 × 2 明暗）。
`tools/harness-manifest/pages-check.mjs`（Nx `workspace-tools:pages`）比对 module.json ↔ K13 catalog/baseline 的 key/label/order；
`tools/design/cli.mjs entries --check` 补比对「源码根标记 + visual targets」，并挂在 `lint --all --fail`（= `pnpm run lint:design`）上。

### 6. 新增 / 替换共享组件或设计 token（先规范，后页面）

- **新增**：先查生产组件目录（`libs/ui-react/src/contracts.json`）→ 再查资料库（设计系统页「设计库」/ `/api/harness/design-library/**` / `design_library` 工具）；确实没有才补：`libs/ui/design/ui-spec.json` 的 `components` + 各设计 `recipes` + `libs/ui/spec/kit.css` 或 `libs/ui-react/src/styles.ts`，补 `contracts.json` 标注、行为/主题测试与文档，跑生成物，再回页面用。
- **替换**：列出调用点 → 标明替代组件与行为差异（焦点/键盘/错误/忙碌/尺寸/主题）→ 迁移 → 验证 → 删旧实现与旧样式。资料库里的提示词只作参考，不是规范真源。

### 7. 验证（提交前）

```bash
node libs/ui/scripts/build.mjs --check
pnpm -s nx run ui:verify
pnpm -s nx run ui-react:verify
pnpm -s run lint:design                      # = lint --all --fail（含 entries 一致性）
node tools/design/cli.mjs baseline --check
node tools/design/tokens.mjs audit
node tools/design/cli.mjs entries --check
node --test tools/design/test/*.test.mjs
# 页面相关单测（模块自己的 test/）
# 真实安装包矩阵（改到主题/共享组件/页面结构时必跑全矩阵；PR 至少跑受影响页）
cd packages/dsh-harness && pnpm exec playwright test
# 3080 迭代用视觉（不是合入证据）
node tools/design/visual/check.mjs --designs stone,mist,paper --themes light,dark
```

### 8. 例外（尽量不用）

- 先问「是不是该补共享组件/规范」；结构上换不掉的才写例外。
- `design/lint-allow.json`：`{ packages: { "<包>": [{ "rule": "…", "file": "…", "reason": "…", "owner": "…", "until": "YYYY-MM-DD" }] } }`（格式见 `tools/design/docs/RULES.md`；到期自动失效）。
- 单块业务专用绘制：`/* dsh-design-allow no-shared-override: <理由> */` 写在块首/规则前（`no-shared-override` 专用）。
- **禁止**用 `baseline --update` 放过新增违规；基线只减不增（放宽要 `--force` + PR 写明理由 + CODEOWNER 复核）。

## 二、旧页面迁移清单

盘点见 `docs/plan/design-system/INVENTORY.md`；12 个页面（module.json 真源）：

| 模块 | 页面 key（order） | 页面根标记 |
| --- | --- | --- |
| shell | `design-system`(5) | `shell:design-system` |
| archify | `archify-projects`(16) | `archify:archify-projects` |
| memory | `dsh-horon`(20)、`horon-graph`(22)、`horon-settings`(25)、`horon-maintenance`(30)、`horon-review`(31)、`horon-dissection`(32) | `memory:<key>` |
| credentials | `credentials-vaultwarden`(30) | `credentials:credentials-vaultwarden` |
| context-domains | `context-domains`(35)、`context-domains-presets`(36) | `context-domains:<key>` |
| distribution | `plugin-updater`(40) | `distribution:plugin-updater` |

> 上表模块 id 以 `modules/*/module.json` 的目录名为准；实际根标记用 `data-harness-page` 现查（`grep -rn "data-harness-page" modules/*/src/client`）。

每个页面的迁移检查项：

- [ ] 页面根有 `.dsh-ds` 与 `data-harness-page="<moduleId>:<key>"`；根 class 保留（K13/视觉稳定锚）。
- [ ] 交互控件换成 `@dsh-harness/ui-react`（按钮/输入/开关/选择/弹窗/标签页…），行为不退化（焦点、键盘、Esc、错误关联、busy、reduced-motion）。
- [ ] 样式里颜色/字号/圆角/控件高/宽度改为角色变量与阶梯；`no-raw-color`/`fs-on-scale`/`radius-on-scale`/`ctl-on-scale`/`no-fixed-width` 清零。
- [ ] 删除自造组件类与本地 `.ds-*` 覆盖（`no-custom-component` / `no-shared-override` 清零）。
- [ ] 设计切换（stone/mist/paper）与明暗（`body[data-ds-dark-theme]`）下无残留硬编码颜色；portal 浮层带 `.dsh-ds`。
- [ ] 页面单测 + K13 矩阵对应 6 组合 + 视觉 6 张全绿；`page-catalog` / `baseline` / `visual targets` 同步。
- [ ] 迁移完成后把该页在 `design/lint-baseline.json` 的存量收紧（只减），或保持 `{}`。
- [ ] 旧模块页面专属 CSS 文件里不再有被新组件替代的规则（删干净，别留死样式）。

**当前阶段 4 状态**（以 `node tools/design/cli.mjs lint --all --json` 与 `docs/plan/design-system/CONSTRAINTS.md` 的「规则 × 模块」表为准）：阶段 4 页面迁移在途，新规则上线后会暴露存量待清项；这些是待清项，不是基线放宽的理由。

## 三、自动扩展与门禁速查

| 环节 | 命令 / 位置 | 触发 |
| --- | --- | --- |
| 页面清单真源 | `modules/*/module.json` | 新增/改名/调序 |
| 生成 modules.ts | `pnpm -s nx run dsh-harness:manifest:write` | 改 module.json 后 |
| K13 catalog/baseline | `packages/dsh-harness/tests/pages/{page-catalog.mjs,baseline.json}` | 新增页 / 选择器改稳定锚 |
| 视觉 targets | `node tools/design/visual/targets.mjs --write` → `tools/design/visual/targets.json` | 新增页 / 改顺序 |
| 入口一致性 | `node tools/design/cli.mjs entries --check`（也随 `lint --all --fail`） | 每次 PR |
| 静态页面接线 | `pnpm -s nx run workspace-tools:pages`（`tools/harness-manifest/pages-check.mjs`） | 每次 PR / agent:verify |
| 设计检查 | `pnpm run lint:design`（`lint --all --fail`） | 每次 PR |
| 基线新鲜度 | `node tools/design/cli.mjs baseline --check` | CI `verify.yml` 必跑 |
| token 审计 | `node tools/design/tokens.mjs audit` | CI `verify.yml` 必跑 |
| 契约守卫 | `pnpm -s nx run contract-guard:verify` | 改对外标识/页面 key/路由/skill 名时 |
| 真实安装包矩阵 | `cd packages/dsh-harness && pnpm exec playwright test` | 主题/共享组件/页面结构变更跑全矩阵；PR 跑受影响页 |
| 视觉（3080 迭代） | `node tools/design/visual/check.mjs --designs stone,mist,paper --themes light,dark` | 改样式后自检；**以 K13 为准** |

PR 门禁：`pnpm run verify`（全量，含 `baseline --check`、`tokens audit`、`lint:design`、`contract-guard:verify`、`workspace-tools:pages`）。
完整矩阵与行为场景的执行命令、耗时、证据路径、覆盖缺口见 `docs/plan/design-system/CONSTRAINTS.md`。
