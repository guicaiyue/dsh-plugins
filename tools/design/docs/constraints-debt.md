# DSG7 §1 待清项快照（规则 × 模块）与清零轨迹

快照日期：2026-12-26。当前状态（20:5x 重跑，`node tools/design/cli.mjs lint --all --json`）：
**0 条 / 201 文件**，`total 0`、`byRule {}`、`fixable 0`；`lint --all --fail` exit 0；`baseline --check` exit 0
（基线 0 / 当前 0 / 无变化）；`design/lint-baseline.json` 仍 `{}`、`design/lint-allow.json` 仍空（两者都未刷新）。

> 下面保留的是 **18:0x 的 97 条待清项快照**（阶段 4 迁移进行中的时间点），用来核对「97 条 → 0 条」是怎么清的；
> 数字以重跑命令的输出为准（现在应为 0）。当前结论与 K13/视觉证据见 `docs/plan/design-system/CONSTRAINTS.md`。

## 清零轨迹（121 → 0）

| 时间 | 事件 | 条数 |
| --- | --- | ---: |
| 16:5x | 新规则上线，全仓首扫 | 121 |
| 16:55 | shell 入口级常驻贡献（`cockpit/`、`theme/`、`leftpanel/`、`install.ts`）加入 `no-custom-component` 排除面，去掉 `DesignThemeSelector.tsx:44`、`CockpitPanel.tsx:101` 2 条 | 119 |
| 17:4x | 按 lead 决定把「入口级常驻贡献」一般化（`lib/entry-contributions.mjs`：`modules/*/src/client/install.ts` 静态 import 闭包 − `module.json` 页面组件）；去掉 context-domains 8 条（`SkillDock.tsx` 3、`SkillPresetHeroOption.tsx` 1、`kit/SkillReaderModal.tsx` 4）+ memory 3 条（`kit/atoms.tsx` 3） | 108 |
| 17:5x | DSG6 并发迁移进行中（memory `ConsolePage.tsx` +1 → 去掉 1 条） | 107 |
| 18:0x | memory 页面/维护块迁到 ui-react（43 → 30）；17:5x 的 `no-inline-style-literal` 1 条随迁移清掉 | 97 |
| 20:3x–20:5x | 阶段 4 四个模块迁移收口（context-domains `styles.ts` 重写清 3 条 `no-shared-override` 与 22 条 `no-custom-component`；archify 42 条；memory 30 条；shell 0 条不变）；**重新扫描：0 条 / 201 文件** | **0** |

重新生成：

```bash
node tools/design/cli.mjs lint --all --json > /tmp/checker-lint.json
node -e '
const j=require("/tmp/checker-lint.json");
const per={};
for (const i of j.issues) {
  const pkg=i.file.split("/").slice(0,2).join("/");
  per[pkg]??={};
  per[pkg][i.rule]=(per[pkg][i.rule]||0)+1;
}
console.log(j.total, j.byRule, per);
'
```

## 规则 × 模块（18:0x 快照；现在 0）

| 规则 | archify | context-domains | memory | shell | packages/libs | 合计 |
|---|---:|---:|---:|---:|---:|---:|
| `no-custom-component` | 42 | 22 | 30 | 0 | 0 | 94 |
| `no-shared-override` | 0 | 3 | 0 | 0 | 0 | 3 |
| `no-inline-style-literal` | 0 | 0 | 0 | 0 | 0 | 0 |
| 其余 6 条（color / fs / radius / ctl / tw / fixed-width） | 0 | 0 | 0 | 0 | 0 | 0 |
| 合计 | 42 | 25 | 30 | 0 | 0 | 97 |

> 20:5x 重跑：上表每一格都是 0（`total 0`，`byRule {}`）。`modules/shell` 从 97 条快照起就是 0（入口级贡献豁免生效；页面块仍判，但已经迁移完）。

## 按种类（`no-custom-component` 94；18:0x，按全仓消息聚合）

| 种类 | 条数 | 归零方式 |
|---|---:|---|
| 原生 `<button>` | 75 | 迁到 `@dsh-harness/ui-react` 的 `Button` |
| 原生 `<input>` | 10 | 迁到 `Input`/`Field`（含 `h('input', …)` 改 JSX） |
| 原生 `<select>` | 4 | 迁到 `Select` |
| 原生 `<textarea>` | 2 | 迁到 `Textarea` |
| `role="dialog"` | 3 | 迁到 `Dialog`/`AlertDialog` |

- 其中 `memory` 多数是 `h('input'|'textarea'|'select', …)`（`React.createElement` 别名 `h`）而不是 JSX；`archify` / `context-domains` 基本是 JSX 标签。
- `modules/shell` 0 条：`theme/DesignThemeSelector.tsx` 与 `cockpit/CockpitPanel.tsx` 是**入口级常驻贡献**（定义见 `RULES.md`：`modules/*/src/client/install.ts` 静态 import 闭包 − `module.json` 页面组件；入口块只许 `require` 宿主 react，不能 import ui-react），已排除；shell 页面块仍判（`DesignSystemPage.tsx` / `design/**`）。
- `context-domains` 的 `SkillDock.tsx` / `SkillPresetHeroOption.tsx` / `kit/SkillReaderModal.tsx` 与 `memory` 的 `kit/atoms.tsx` 同属入口级常驻贡献，豁免后不计（共 11 条：cdx 8 + memory 3）。
- 自造组件类（`.xxx-card` 类选择器）为 0；className 事实命中 0。

## 热点文件（18:0x 的全部 20 个文件；现在全部 0）

| 文件 | 条数 | 归属迁移 |
|---|---:|---|
| `modules/archify/src/client/components.tsx` | 21 | archify 迁移（→ ui-react） |
| `modules/archify/src/client/page.tsx` | 21 | archify 迁移（→ ui-react） |
| `modules/context-domains/src/client/PresetEditor.tsx` | 6 | context-domains 迁移 |
| `modules/context-domains/src/client/SkillPresetManagerPage.tsx` | 5 | context-domains 迁移 |
| `modules/context-domains/src/client/SkillsPage.tsx` | 5 | context-domains 迁移 |
| `modules/memory/src/client/DissectionPage.tsx` | 5 | memory 迁移 |
| `modules/memory/src/client/ReviewPage.tsx` | 4 | memory 迁移 |
| `modules/memory/src/client/maintenance/sections-edges.tsx` | 4 | memory 迁移 |
| `modules/context-domains/src/client/skills-controls.tsx` | 3 | context-domains 迁移 |
| `modules/context-domains/src/client/styles.ts`（3 条 `no-shared-override`） | 3 | `styles.ts` 重写：co-class 只留布局 |
| `modules/memory/src/client/maintenance/sections-manual.tsx` | 3 | memory 迁移 |
| `modules/memory/src/client/maintenance/sections-tags.tsx` | 3 | memory 迁移 |
| `modules/context-domains/src/client/skills-sections.tsx` | 2 | context-domains 迁移 |
| `modules/memory/src/client/GraphPage.tsx` | 2 | memory 迁移 |
| `modules/memory/src/client/dissection/detail.tsx` | 2 | memory 迁移 |
| `modules/memory/src/client/maintenance/panels.tsx` | 2 | memory 迁移 |
| `modules/memory/src/client/maintenance/sections-edit.tsx` | 2 | memory 迁移 |
| `modules/memory/src/client/maintenance/sections-nodes.tsx` | 2 | memory 迁移 |
| `modules/context-domains/src/client/Switch.tsx` | 1 | context-domains 迁移 |
| `modules/memory/src/client/maintenance/sections-history.tsx` | 1 | memory 迁移 |

## 分类：第四阶段存量 vs 需人工确认（18:0x 口径，均已清）

### 第四阶段迁移存量（当时可直接按 `@dsh-harness/ui-react` 组件替换）

- **94 条 `no-custom-component`**：全部是业务页里的原生控件 / `role="dialog"`；`libs/ui*`、`leftpanel`/`host`/`entry` DOM adapter 与入口级常驻贡献均未命中（排除规则生效）。51 项组件契约里有 `button` `text-field` `textarea` `select` `checkbox` `file-upload` `dialog` `alert-dialog` 等对应项，没有「缺组件」型假阳性。**已由阶段 4 四个模块迁移全部清掉**（见 `MIGRATION-{MEMORY,ARCHIFY,CONTEXT-DOMAINS,SHELL}.md` 与 `evidence/constraints/`）。
- **1 条 `no-inline-style-literal`**（`modules/memory/src/client/SettingsPage.tsx:182` 的 `h('h4', { style: { marginTop: '10px' } })`）→ 随 memory 迁移清掉。

### 需人工确认（当时是策略选择，不是检测不确定）→ 已按迁移方案消除

- **3 条 `no-shared-override`**（`modules/context-domains/src/client/styles.ts:187/195/197`：`.ds-field.cdx-field` 的 `color`、`.ds-checkbox.cdx-check-row` 的 `padding/border-radius/cursor/font-size/color` 与 `:hover` 的 `background`）→ context-domains 重写 `styles.ts` 后，co-class 只做布局包装（`no-shared-override` 只判外观属性），**没有**用 `lint-allow.json` 或 `dsh-design-allow` 注释，也没有进基线。

### 未发现假阳性（18:0x 口径，现在扫描仍 0 条）

- `no-raw-color` / `fs-on-scale` / `radius-on-scale` / `ctl-on-scale` / `no-tw-arbitrary` / `no-fixed-width` 全仓 0 条。
- `no-shared-override` 正确放过了 `.ds-select.cdx-fit-select`（仅 `width/min-width/max-width` 布局属性）、`:root`/`html[data-ds-design]`/`body:not([data-ds-dark-theme])` 全局主题根、`--dsw-*` 宿主变量，以及 `.ds-list .demopage-item`（subject 是业务类）。
- `entries`：12 页，根标记 12/12、page-catalog 12/12、visual targets 12/12，0 待清项。

## 已知盲区

- `no-custom-component`：`className` 挂在原生控件上的块会被控件 finding 吸收（不重复报类名）；`document.createElement(...)` 不算（只有裸 `createElement`/`h` 算）；`<option>`、`<label>` 等非控件标签不报；`libs/ui*`、DOM adapter（`leftpanel`/`host`/`src/client/entry`）与入口级常驻贡献（定义与推导见 `RULES.md`；`install.ts` 静态 import 闭包 − `module.json` 页面组件）上的原生控件/`role`/`className` 事实不判，页面块与入口里的 CSS 自造组件类选择器仍判。入口闭包按当前树派生（`lib/entry-contributions.mjs`）：迁移把某个 kit 模块从 `install.ts` 摘掉，它就不再算入口贡献、重新受规则约束；新模块同布局自动纳入；`import type`/`export type` 与非相对说明符不跟进。
- `no-raw-color` / `no-inline-style-literal` 在 DOM 颜色写入上**双重报告**（一条给角色映射，一条指出行内写法）；`attr`/`dom`/`jsx` 上的发现永不自动修（`fixable: false`）；`setAttribute('style', 'color:…; background:…')` 的 `no-inline-style-literal` 只报第一个属性（`no-raw-color` 会逐个声明报）。
- 无单位数字只在 `font-size` / `border-radius` 两个属性上按 px 解释（`font` 简写不判）；`element` 块（原生控件/role/className）只是事实，不算声明。
- `no-shared-override`：只看每个选择器 part 的最后一个 compound 是否带 `.ds-*`（`.ds-btn .icon` 不报）；只列固定外观属性白名单（`margin*`/`width`/`flex` 等布局属性不算）；`allow` 注释窗口 400 字符；JS 逻辑里传给组件的颜色常量不判。
- `entries`：同一 key 多个根标记只取最后一个；不校验 `component` 文件存在、`order` 重复、visual `package` 字段。
- `report` 的采用度：只统计 `@dsh-harness/ui-react` 根入口与 `styles` 子路径的值导入；`SettingsGroup`/`SettingsRow` 在组件库有导出但 `contracts.json` 未登记，计入「未映射符号」。页面迁移只看「`module.json` 指向的页面组件文件本身是否直接 import ui-react」——archify 的 `ArchifyPage.tsx` 是薄包装（本体 `page.tsx` 已迁移），所以报 0/1（`11/12`），是启发式下限，不是未迁移。

## 基线现状（lead 决定：不刷新；20:5x 已恢复绿）

`design/lint-baseline.json` 保持 `{}`（2026-12-21 清零的旧口径，0 条）。本阶段**从未**跑过
`baseline --update` / `--force`；18:0x 时 `baseline --check` 如实退 1（新增 97 条，4 处）是预期的阶段 4
待清项；四个模块迁移收口后，20:5x 重跑：

- `baseline --check` → `基线检查：基线 0 条；当前 0 条；无变化`（exit 0）；
- `lint --all --json` → `total 0` / `201 文件`；`lint --all --fail` → exit 0；
- `design/lint-allow.json` 仍 `{"version":1,"packages":{}}`（没有被用来「放过」任何一条）。

当前状态与例外政策见 `docs/plan/design-system/CONSTRAINTS.md` §2；以后新增的结构上换不掉的项，按那里的
例外政策逐条走 `lint-allow.json`（reason/owner/until）或 `dsh-design-allow` 注释，**不要**把它们记进基线。
