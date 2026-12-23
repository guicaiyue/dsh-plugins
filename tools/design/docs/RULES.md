# tools/design 规则参考

`tools/design` 是 monorepo 级设计检查器：AST/PostCSS 提取样式 → 八条程序规则 + 语义映射 → 修复/基线/报告。
接口契约在 `lib/contracts.mjs`（`RULES`、`Violation`、`Baseline`、`GENERATED_PATHS`、`FRONTEND_GLOBS`、
`LIB_FRONTEND_GLOBS`、`MODULE_FRONTEND_GLOBS`、`LIB_PROJECTS`、`CLI`），
本文只解释"规则在查什么、怎么修、什么时候可信、例外怎么写"。

分层与目录见 `tools/design/README.md`；现行违规量与收敛口径见 `design/lint-baseline.json`
与 `tools/design/README.md`。

## 管线

```
discover（找项目/文件：packages/*、libs/ui、modules/*/src/client，排除生成物）
  → parse/extract（CSS 文件、模板字符串、数组 join、style.textContent、JSX 行内）
  → rules（本文件八条）＋ map（OKLCH 最近角色、px 最近阶梯、类名 → .ds-*）
  → fix（按绝对偏移生成 patch，默认 dry-run）
  → baseline（只拦新增）
  → report（json / markdown / sarif / agent）
```

提取阶段把模板字符串里的动态表达式替换成哨兵符，所以规则看到的是**静态 CSS**；
落在动态表达式里的值一律不判违规，也不自动修。

## 八条规则

规则 id 与 `design/ui-spec.json` 的 `rules`、`lib/contracts.mjs` 的 `RULES` 一致，改名会让基线/报告对不上。

| 规则 | 检出什么 | 建议修法 | confidence | fixable |
|---|---|---|---|---|
| `no-raw-color` | 颜色字面量：`#hex`、`rgb()/rgba()`、`hsl()/hsla()`、`oklch()/oklab()`、`color(...)`，包括写在 `var(--x, <字面量>)` 里的兜底色 | 换成颜色角色变量：`--bg` `--bg-elev` `--bg-hover` `--bg-input` `--bg-menu` `--bg-sidebar` `--border` `--border-strong` `--text` `--text-2` `--text-3` `--accent` `--on-accent` `--ok` `--warn` `--danger`；映射层用 OKLCH 最近角色给出候选 | 直接声明 0.9+；`var()` 兜底 0.6–0.8 | 直接字面量且有足够近的角色 → `true`；兜底值/无合适角色 → `false` |
| `fs-on-scale` | `font-size` 不在 `--fs-3xs … --fs-xl` 阶梯上（`13px`、`0.85rem` 这类） | 换成最近的 `--fs-*` 阶梯变量，语义上取小不取大（避免撑破布局） | 0.9 | `true`（静态 px/rem → 最近阶梯） |
| `radius-on-scale` | `border-radius` 不在 `--r-xs … --r-pill` 阶梯上（`10px`、`6px 6px 0 0` 里的单值） | 换最近 `--r-*`；胶囊/圆形一律 `--r-pill` | 0.9 | `true` |
| `ctl-on-scale` | 控件高度不在 `--ctl-xs … --ctl-xl` 阶梯上：按钮/输入/选择器/开关的 `height`、`min-height`、固定 `line-height` | 换最近 `--ctl-*`；不要用 padding 硬凑高度 | 0.8 | `true`（静态声明）；靠 `calc()`/动态值凑出来的高度 `false` |
| `no-custom-component` | 自造组件类：`.xxx-card`、`.cdx-pop`、`.lp-*` 这类"把组件外观写进页面样式"的选择器（`ds-*`、宿主的 `dsw-*`/`ds-*` 之外的新外观类） | 换成 `.ds-*` 组件类（`.ds-btn` `.ds-card` `.ds-list` `.ds-menu` `.ds-dialog` …）；确实缺组件时先补 `design/ui-spec.json` + `spec/kit.css` 再 `build` | 0.6–0.8（类名只给出候选，语义要人判断） | `false`（必须人做决定） |
| `no-inline-style-literal` | JSX/对象字面量里的行内样式：`style={{ color: '#fff' }}`、`style={{ fontSize: 13 }}`、`` style={`background:${x}`} `` 里的静态字面量部分 | 抽成 class（`.ds-*` + 角色变量/阶梯）；确实需要按数据变色时用 CSS 自定义属性（`--bg: var(--accent)`）而不是字面量 | 0.85（静态键值）；动态拼接给低分或跳过 | `false`（改法涉及结构，交给人） |
| `no-tw-arbitrary` | Tailwind 任意值写法：`w-[320px]`、`text-[13px]`、`bg-[#fff]`、`rounded-[10px]` | 换成阶梯/角色对应的工具类（`text-sm` 类档位 → `--fs-*`），或退回角色变量 | 0.95（字面量识别明确） | `false`（没有 theme 映射就无法安全替换） |
| `no-fixed-width` | 写死宽度：`width: 320px`、`width: 24rem`、`min-width: 220px` 这类与容器无关的固定宽度 | 用 `max-width` + 百分比 / `flex` / `grid` / `minmax()`；驾驶舱/主容器里的页面不要按整页 app shell 写死 | 0.8 | `false`（布局意图要人判断） |

补充约定：

- 生成物与已打包产物不扫也不修（`lib/**`、`dist/**`、`generated/**`、`panel/index.html`）；`modules/distribution/src/client/**`（TS 手写源）与 `dsh-credentials-vaultwarden` 的 `client/client.js` 参与检查与修复；
  旧 `dsh-design-system` 包在 SH5 已删除，`EXCLUDED_PROJECTS` 现在是空表；设计数据与 kit 在 `libs/ui`（`libs/ui/src/**` 照常检查，`design/**` 与 `spec/**` 不扫）。
- 只判"样式声明与行内样式"，不判 JS 逻辑里传给别处的颜色常量；要把那种也管住，先把它抽成 CSS 自定义属性。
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
| `packages.<包>.rules.<规则 id>` | 是 | 必须是 `RULES` 里的八条之一；拼错的规则名不生效 |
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
- 存量违规量、逐包收敛顺序与基线 ratchet 的操作规程见 `tools/design/README.md` 与 `design/lint-baseline.json`。

## 维护

- 加/改规则：改 `lib/rules/` 与 `lib/contracts.mjs` 的 `RULES`，同步更新本文件的表格，
  并跑 `node --test tools/design/test/*.mjs`；规则集合变了要一起更新 `libs/ui/design/ui-spec.json` 的 `rules`。
- 加/改修复：只允许"静态、高置信度、语义不变"的替换；新增可修项时在 `fixtures/` 里放正反例。
- 颜色修复分级：`exact`（ΔE-ok2 ≤1 JND）可自动；`near`（≤2.5 JND 且 alpha≥0.95、单字面量）可自动；`unsafe`、`color-mix`、`light-dark`、相对色、alpha/渐变只建议。`--changed-lines` 只改 diff 新增/修改行。
- 视觉意图规则（`no-fixed-width`、`no-custom-component`、`no-inline-style-literal`）默认 suggestion-only；要自动写需显式 policy。
