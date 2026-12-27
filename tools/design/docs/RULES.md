# tools/design 规则参考

`tools/design` 是 monorepo 级设计检查器：AST/PostCSS 提取样式 → 九条程序规则 + 语义映射 → 修复/基线/报告。
接口契约在 `lib/contracts.mjs`（`RULES`、`Violation`、`Baseline`、`GENERATED_PATHS`、`FRONTEND_GLOBS`、
`LIB_FRONTEND_GLOBS`、`MODULE_FRONTEND_GLOBS`、`LIB_PROJECTS`、`CLI`），
本文只解释"规则在查什么、怎么修、什么时候可信、例外怎么写"。

分层与目录见 `tools/design/README.md`；现行违规量与收敛口径见 `design/lint-baseline.json`
与 `tools/design/README.md`。

## 管线

```
discover（找项目/文件：packages/*、libs/ui、modules/*/src/client，排除生成物）
  → parse/extract（CSS 文件、模板字符串、数组 join、style.textContent、JSX 行内、
                  SVG/JSX 呈现属性、createElement/h、DOM style 写入、innerHTML 的 style 属性）
  → rules（本文件九条）＋ map（OKLCH 最近角色、px 最近阶梯、类名 → .ds-*）
  → fix（按绝对偏移生成 patch，默认 dry-run）
  → baseline（只拦新增）
  → report（json / markdown / sarif / agent）
```

提取阶段把模板字符串里的动态表达式替换成哨兵符，所以规则看到的是**静态 CSS**；
落在动态表达式里的值一律不判违规，也不自动修。

合成块（`jsx` / `attr` / `dom` / `element` 等）只带 `line`，不带可编辑的字符区间；
它们上面的发现一律 `fixable: false`（`fix --write` 永不碰）。静态 `innerHTML` 里的
`style="…"` 是文件原文的切片，仍是可编辑的 `inline` 块。

## 九条规则

规则 id 与 `design/ui-spec.json` 的 `rules`、`lib/contracts.mjs` 的 `RULES` 一致，改名会让基线/报告对不上。

| 规则 | 检出什么 | 建议修法 | confidence | fixable |
|---|---|---|---|---|
| `no-raw-color` | 颜色字面量：`#hex`、`rgb()/rgba()`、`hsl()/hsla()`、`oklch()/oklab()`、`color(...)`，包括写在 `var(--x, <字面量>)` 里的兜底色；扫描 CSS/模板/JSON 样式的 `css` 块、静态 `innerHTML`（`inline`）、SVG/JSX 呈现属性（`attr`，如 `fill="#fff"`）与 DOM 写入（`dom`，`el.style.color = '#...'`、`setProperty`、`setAttribute('style', …)`）。JSX `style={{…}}` 归 `no-inline-style-literal` | 换成颜色角色变量：`--bg` `--bg-elev` `--bg-hover` `--bg-input` `--bg-menu` `--bg-sidebar` `--border` `--border-strong` `--text` `--text-2` `--text-3` `--accent` `--on-accent` `--ok` `--warn` `--danger`；映射层用 OKLCH 最近角色给出候选。`attr` 不支持 `var()`，建议移到 class（或用 `fill="currentColor"`）；DOM 写入建议改走组件/class | 直接声明 0.9+；`var()` 兜底 0.6–0.8 | 直接字面量且有足够近的角色且是静态可编辑块 → `true`；兜底值/无合适角色/`attr`/`dom`/`jsx` → `false` |
| `fs-on-scale` | `font-size` 不在 `--fs-3xs … --fs-xl` 阶梯上（`13px`、`0.85rem` 这类）；DOM/JSX 里的无单位数字按 px 解释（`fontSize: 15` → `15px`） | 换成最近的 `--fs-*` 阶梯变量，语义上取小不取大（避免撑破布局） | 0.9 | `true`（静态 CSS px/rem → 最近阶梯）；JSX/DOM/`attr` 合成块 → `false` |
| `radius-on-scale` | `border-radius` 不在 `--r-xs … --r-pill` 阶梯上（`10px`、`6px 6px 0 0` 里的单值）；DOM/JSX 的无单位数字同样按 px 解释（`borderRadius: 8` → `8px`） | 换最近 `--r-*`；胶囊/圆形一律 `--r-pill` | 0.9 | 同上 |
| `ctl-on-scale` | 控件高度不在 `--ctl-xs … --ctl-xl` 阶梯上：按钮/输入/选择器/开关的 `height`、`min-height`、固定 `line-height` | 换最近 `--ctl-*`；不要用 padding 硬凑高度 | 0.8 | `true`（静态声明）；靠 `calc()`/动态值凑出来的高度 `false` |
| `no-custom-component` | 自造组件：① 自造组件类 `.xxx-card`、`.cdx-pop`、`.lp-*` 这类把组件外观写进页面样式的选择器（`ds-*`、宿主 `dsw-*` 之外的新外观类；也扫 JSX `className` 与 `createElement`/`h` 的 `className`）；② 业务代码直接用的原生控件标签 `<button>` `<input>` `<select>` `<textarea>`（JSX 或 `createElement`/`h`）；③ 自造弹层 `role="dialog"` / `role="alertdialog"`。**不判**：`libs/ui*`（设计系统自身）与**入口级常驻贡献**上的原生控件/`role`/`className` 事实（定义见下：从 `modules/*/src/client/install.ts` 的静态 import 闭包可达、且不是 `module.json` 页面组件的文件——shell `cockpit/` `theme/` `leftpanel/` `install.ts`、context-domains `SkillDock.tsx` `SkillPresetHeroOption.tsx` `kit/*`、memory `kit/*` 等；另含 DOM adapter `leftpanel`/`host`/`src/client/entry`）——它们被打进入口块 `dist/client.js`、只有宿主 primitives、不能 import ui-react 页面组件；页面块（`SkillsPage` / `SkillPresetManagerPage` / memory 六页 / shell `DesignSystemPage.tsx` `design/**`）仍判，入口文件里的 CSS 自造组件类选择器仍按类名判 | 换成 `@dsh-harness/ui-react` 的组件（`Button` `Input` `Select` `Textarea` `Dialog` `ConfirmDialog`…）或 `.ds-*` 组件类（`.ds-btn` `.ds-card` `.ds-list` `.ds-menu` `.ds-dialog` …）；确实缺组件时先补 `design/ui-spec.json` + `spec/kit.css` 再 `build`；入口级常驻贡献若确实要控件，用宿主 primitives（`@deepseek-ai/dsh-client-ui-primitives`） | 类名 0.6–0.8；原生控件 0.75；`role=dialog` 0.7 | `false`（必须人做决定） |
| `no-inline-style-literal` | 行内样式里的静态字面量：JSX/对象字面量 `style={{ color: '#fff' }}`、`style={{ fontSize: 13 }}`、`` style={`background:${x}`} ``，以及 DOM 写入 `el.style.* = '…'`、`setProperty`、`setAttribute('style', …)`；`attr` 呈现属性与 `element` 事实不在此列 | 抽成 class（`.ds-*` + 角色变量/阶梯）；确实需要按数据变色时用 CSS 自定义属性（`--bg: var(--accent)`）而不是字面量 | 0.85（静态键值）；动态拼接给低分或跳过 | `false`（改法涉及结构，交给人） |
| `no-tw-arbitrary` | Tailwind 任意值写法：`w-[320px]`、`text-[13px]`、`bg-[#fff]`、`rounded-[10px]` | 换成阶梯/角色对应的工具类（`text-sm` 类档位 → `--fs-*`），或退回角色变量 | 0.95（字面量识别明确） | `false`（没有 theme 映射就无法安全替换） |
| `no-fixed-width` | 写死宽度：`width: 320px`、`width: 24rem`、`min-width: 220px` 这类与容器无关的固定宽度 | 用 `max-width` + 百分比 / `flex` / `grid` / `minmax()`；驾驶舱/主容器里的页面不要按整页 app shell 写死 | 0.8 | `false`（布局意图要人判断） |
| `no-shared-override` | 业务样式覆盖共享控件外观或局部重定义角色/阶梯变量：① 选择器 subject（最后一个 compound）里带 `.ds-*` 类且声明了外观属性（`color`/`background*`/`border*`/`box-shadow`/`font*`/`padding*`/`height`/`min-height`/`max-height`/`opacity`/`transition*`/`animation*`/`cursor` 等）；`margin*`/`width`/`flex` 等布局属性不算；② 任何块（CSS/模板/JSX `style`/DOM 写入/`setAttribute`）里声明 `--text` `--bg` `--fs-*` `--r-*` `--ctl-*` 等角色/阶梯变量；`--dsw-*` 宿主变量不算。只扫业务前端（`modules\|packages/<x>/src/client`）；`:root`/`html…`/`body…` 全局主题根与 `libs/ui*` 不判（DOM adapter 里的 `.ds-*` 覆盖仍会判） | 覆盖 `.ds-*` 外观：删掉该声明，用 `.ds-*` 的 modifier/组件 prop；需要局部布局时只写 margin/width/flex；重定义变量：改主题根或让 `@dsh-harness/ui` 的 token 承担。块内、规则前或块前写 `/* dsh-design-allow no-shared-override: 原因 */` 可豁免 | 0.85 | `false`（要人决定删哪条、换哪个 prop） |

补充约定：

- 生成物与已打包产物不扫也不修（`lib/**`、`dist/**`、`generated/**`、`panel/index.html`）；`modules/distribution/src/client/**`（TS 手写源）与 `modules/credentials/src/client/**`（CR2 起凭证页在模块内）参与检查与修复；
  旧 `dsh-design-system` 包在 SH5 已删除，`EXCLUDED_PROJECTS` 现在是空表；设计数据与 kit 在 `libs/ui`（`libs/ui/src/**` 照常检查，`design/**` 与 `spec/**` 不扫）。
- 只判"样式声明与行内样式/呈现属性/DOM 写入"，不判 JS 逻辑里传给别处的颜色常量；要把那种也管住，先把它抽成 CSS 自定义属性。
- 扫描面：`css`（样式文件/模板/`style.textContent`/数组 join）、`array`、`inline`（静态 `innerHTML` 的 `style="…"`）、`jsx`（JSX `style={{…}}` 与 `createElement` 的 `style` 对象）、`attr`（SVG/JSX/`setAttribute` 的呈现属性：`fill` `stroke` `color` `background*` `font-size` `border-radius` `width` `height` 等）、`dom`（`el.style.*`、`setProperty`、`setAttribute('style')`、动态 `innerHTML` 模板）、`element`（原生控件/`role`/`className` 事实，不含声明）。DOM 颜色写入会同时命中 `no-raw-color` 与 `no-inline-style-literal`（前者给角色映射，后者说你写在了行内）；`attr`/`dom` 上的颜色不自动改，`attr` 的 suggestion 会提示呈现属性不支持 `var()`。
- `no-custom-component` 的原生控件/`role`/`className` 扫描面在 `libs/ui*` 与**入口级常驻贡献**里不判。
  - **入口级常驻贡献的定义**（`lib/entry-contributions.mjs` 的 `entryContributionFiles()` 从树派生，不是逐文件白名单）：`modules/<id>/src/client/install.ts` 的静态 import 闭包（含 `import` 与 `export … from`；`import type`/`export type` 编译期擦除、不计；只看相对说明符）里可达、且不是该模块 `module.json` `pages[].component` 的文件。当前实测覆盖 shell `cockpit/` `theme/` `leftpanel/`（另按既有路径模式整体豁免）、context-domains `install.ts` `SkillDock.tsx` `SkillPresetHeroOption.tsx` `kit/*` `styles.ts`、memory `install.ts` `kit/*` `styles.ts`、archify `install.ts`；新模块同布局自动纳入。
  - **为什么**：这些文件被 `packages/dsh-harness` 的入口静态 import、打进**入口块** `dist/client.js`；入口块只许 `require` 宿主的 `react` / `react/jsx-runtime`（冻结约束：`packages/dsh-harness/test/entry.test.mjs`——入口一旦 import `@dsh-harness/ui-react` 就会拆共享块并让该测试红）。因此入口级代码只能写原生元素 + `.ds-*` kit 类（kit 类本身就是共享外观），不是「自造皮肤」，`no-custom-component` 不应报。
  - 不含在豁免里：页面组件（`module.json` pages 指向的文件）、页面依赖的非入口组件（如 `PresetEditor.tsx`、`Switch.tsx`、`skills-controls.tsx`、memory 的 `maintenance/*` `graph/*`）、以及任何非 `install.ts` 闭包文件——它们仍强制 `@dsh-harness/ui-react`。`no-shared-override` 也不在豁免内（入口 CSS 覆盖 `.ds-*` 外观仍报，见 `modules/context-domains/src/client/styles.ts:187/195/197`）。
  - DOM adapter（`leftpanel`、`host`、`src/client/entry`）照旧不判；入口文件里用 CSS 写的自造组件类选择器仍按类名规则判。`document.createElement('button')` 不是 React 造控件，不判。
- `no-shared-override` 的允许注释：`/* dsh-design-allow no-shared-override: 原因 */` 写在块内、规则前或块前 400 字符内（`source` 窗口）可豁免该块/该规则。
- 一条 finding 里 `edit`（绝对偏移 + 替换文本）只在能精确定位到一处声明时才有。

## confidence 与 fixable 的语义

| 字段 | 含义 | 怎么用 |
|---|---|---|
| `confidence` | 0..1，"这条确实违规、且替换后语义不变"的把握度 | ≥0.9 高：可放心 `--write`；0.7–0.9 中：先看报告再改；<0.7 低（类名/布局类候选）：只当线索 |
| `fixable` | `true` = 有确定的一处声明替换，`fix --write` 改完不破坏语义；`false` = 需要人判断（换哪个组件、布局意图、动态表达式） | `fix` 只落盘"高置信度且 fixable"的声明；`fixable: false` 永远跳过，只出现在报告里 |

`fix` 的边界：

- 默认 dry-run，落盘要显式 `--write`；`--rules=color,scale` 这类过滤只作用在 `no-raw-color` / 阶梯类规则上（映射层能给出唯一候选的那些）。
- 动态片段（模板表达式、`calc()` 里的运行时值）跳过并保持原样，不会"猜着改"。
- 改完必须重跑 lint：`fix --write` 之后计数应持平或下降；上升说明映射选错了角色，回滚该文件再手工改。

## 例外清单：`design/lint-allow.json`

用途只有一个：把**结构上就无法**换成角色变量/阶梯的地方登记成合法例外，并让它有到期日。
"暂时没空改"用基线（见下一节），不要往这里塞。

```json
{
  "version": 1,
  "packages": {
    "modules/context-domains": {
      "rules": {
        "no-raw-color": [
          {
            "reason": "宿主 --dsw-alias-* 变量的兜底色：宿主未注入时回退到 rgba，必须保留字面量",
            "owner": "guicaiyue",
            "until": "2026-12-31"
          }
        ]
      }
    }
  }
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `version` | 是 | 固定 `1` |
| `packages.<包目录>` | 是 | 相对仓库根的包目录，写法同 `packageOf()`：`packages/<目录名>` |
| `packages.<包>.rules.<规则 id>` | 是 | 必须是 `RULES` 里的九条之一；拼错的规则名不生效 |
| 条目 `reason` | 是 | 一句话说明**为什么**是合法例外（结构原因），不写"以后再改" |
| 条目 `owner` | 是 | 复核责任人（GitHub handle），过期复核时找他 |
| 条目 `until` | 是 | ISO 日期 `YYYY-MM-DD`，到期即失效 |

语义与约束：

- 一个条目豁免该包该规则的**一条**违规，按文件路径 + 行号顺序先到先得；要豁免 N 条就写 N 个条目。
  需要豁免"一整类"时先改规范/组件，不要堆条目。
- `reason` / `owner` / `until` 任一缺失、或 `until` 不是合法日期 → 条目**无效**，该违规照常计入，`lint` 会把它列成待修条目。
- `until` 已过期 → 条目失效，被豁免的违规重新计数；过期条目在 `lint` 输出里单独提醒，别靠"再改一个日期"续命。
- 例外清单**不参与**基线比较：基线记的是"豁免之后的存量"，所以条目过期会表现为新增，`verify` 会拦——这正是设计意图。
- 审计入口：`node tools/design/cli.mjs lint --project modules/context-domains --format=agent`
  会把有效/无效/过期条目分别列出来；报告（`report --format=markdown`）里同样分节呈现。

## 基线与 `--fail`

- 基线是 `包 -> 规则 -> 条数`（`Baseline`），由 `baseline --update` 写入，只拦**新增**：
  当前条数 > 基线条数才失败；下降不拦，也不自动收紧（收紧要显式 `--update`）。
- `baseline --check` 是 CI 的“基线新鲜度”门：**新增**或**下降未收紧**都退 1；它只读，不写。
- `--force` 只用于确实要放宽基线的 PR，必须写清理由并经 CODEOWNER 复核；CI 永不跑 `--update`。
- `lint --fail` 在"存在未被基线覆盖、也未被有效例外覆盖的违规"时退 1；`--format=agent` 给的是给 agent 读的短清单。
- `lint --all --fail` 还会顺带跑入口一致性检查（见下一节）：条目不一致时同样退 1；`--json`/`--sarif` 的 stdout 保持合法，entries 摘要走 stderr。
- 存量违规量、逐包收敛顺序与基线 ratchet 的操作规程见 `tools/design/README.md` 与 `design/lint-baseline.json`。

## 入口一致性（entries）

「页面」有四处登记，`entries` 检查它们是否一致（只读，不改文件）：

| 表面 | 位置 | 检查什么 |
|---|---|---|
| 根标记 | `modules/<id>/src/client/**` 里的 `data-harness-page="<id>:<key>"`（JSX 属性或对象属性两种写法） | 每个 `module.json` 页面至少有一个标记；标记不能指向不存在的页面 |
| K13 目录 | `packages/dsh-harness/tests/pages/page-catalog.mjs` 的 `PAGE_CATALOG` | 每个页面登记了 key / label / module / order；label 与 order 与 `module.json` 一致；没有多余 key |
| 视觉目标 | `tools/design/visual/targets.json` 的 `targets[]` | 每个页面有 `key` / `module` / `label` / `order`；label 与 order 一致；没有多余 key；缺 `key` 的条目会被单列 |
| 真源 | `modules/*/module.json` 的 `pages[]` | key 唯一；`component` 只记录、不校验文件存在 |

```bash
node tools/design/cli.mjs entries --check          # 默认就是 check；不一致退 1
node tools/design/cli.mjs entries --json           # 机器可读（含 pages/issues/errors/surfaces）
node tools/design/cli.mjs entries --root <dir>     # 对同布局的测试目录跑（fixtures 用）
```

`catalog` 的 `module` 字段可以是 `modules/<id>` 或 `<id>`，`targets.json` 同；检查时会归一化后再比。
`--root` 缺 `page-catalog.mjs` 或 `targets.json` 记为 `errors`（整根失败），不会逐页刷"缺 key"。
`lint --all` 内部也会跑同一检查：失败时 `--fail` 退 1，其余情况只影响退出码。
盲区：同一 key 多个根标记只取最后一个；`component` 文件缺失、`order` 重复、`visual/targets.json` 的 `package` 字段都不校验。

## 维护

- 加/改规则：改 `lib/rules/` 与 `lib/contracts.mjs` 的 `RULES`，同步更新本文件的表格，
  并跑 `node --test tools/design/test/*.mjs`；规则集合变了要一起更新 `libs/ui/design/ui-spec.json` 的 `rules`。
- 加/改提取面：`lib/extract/` 的块类型写进 `contracts.mjs` 的 `StyleBlock.kind`；合成块（`jsx`/`attr`/`dom`/`element`）不带可编辑区间，规则里 `fixable` 必须为 `false`。
- 入口清单变了（新增页面/模块）：同步 `module.json`、根标记、`page-catalog.mjs`、`visual/targets.json`，跑 `entries --check`；`visual/targets.mjs --check` 是同一事实的第三处校验。
- 加/改修复：只允许"静态、高置信度、语义不变"的替换；新增可修项时在 `fixtures/` 里放正反例。
- 颜色修复分级：`exact`（ΔE-ok2 ≤1 JND）可自动；`near`（≤2.5 JND 且 alpha≥0.95、单字面量）可自动；`unsafe`、`color-mix`、`light-dark`、相对色、alpha/渐变只建议。`--changed-lines` 只改 diff 新增/修改行。
- 视觉意图规则（`no-fixed-width`、`no-custom-component`、`no-inline-style-literal`）默认 suggestion-only；要自动写需显式 policy。
