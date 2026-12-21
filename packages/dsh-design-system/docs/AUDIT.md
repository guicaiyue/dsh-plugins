# 设计检查现状与收敛计划（AUDIT）

`tools/design` 把"插件页面是否符合设计系统"变成可跑的检查：AST/PostCSS 提取样式，八条规则判违规，
能自动修的给出 patch，存量用基线锁住，只拦新增。
规则语义、`confidence`/`fixable` 与例外清单格式见 `tools/design/docs/RULES.md`。

## 检查范围

- 扫：`packages/*/` 下 7 个前端包的 `client.js`、`client/**/*.js`、`client/**/*.tsx`、`src/client/**/*.ts`、`src/client/**/*.tsx`、`src/client/**/*.js`
  以及这些文件里模板字符串/数组 join/`style.textContent` 里的 CSS。
- 不扫：`packages/dsh-design-system/client/client.js`、`lib/**`、`dist/**`、`panel/index.html`（生成物）；`dsh-design-system` 整包排除（它含 kit 的合法字面量）。`dsh-leftpanel` / `dsh-plugin-updater` / `dsh-credentials-vaultwarden` 的 `client/client.js` 是手写源，照常检查。
- 例外清单：`design/lint-allow.json`（现在是空骨架 `{"version": 1, "packages": {}}`，所有违规都计入基线）。

## 怎么跑

命令与 `tools/design/README.md` 一致（`node tools/design/cli.mjs ...` 是唯一真相；根 `pnpm` 脚本只是包装）：

```bash
# 全仓体检（有违规退 1；日常预检用这条）
node tools/design/cli.mjs lint --all --fail

# 单包、给 agent 读的短清单（排查时用）
node tools/design/cli.mjs lint --project packages/dsh-context-domains --format=agent

# 自动修复：先 dry-run 看 diff，再按规则分批落盘
node tools/design/cli.mjs fix --project packages/dsh-context-domains --dry-run
node tools/design/cli.mjs fix --project packages/dsh-context-domains --write --rules=color,scale

# 收基线（只在真的修掉/合规豁免之后）
node tools/design/cli.mjs baseline --update --project packages/dsh-context-domains

# 出报告（给人看的现状/收敛依据）
node tools/design/cli.mjs report --format=markdown --out design-report.md

# 重新生成机器模型（规范/设计/kit 变了之后）
node tools/design/cli.mjs model --out packages/dsh-design-system/design/model.json
```

包装脚本（根 `package.json`）：`pnpm lint:design` / `pnpm lint:design:affected` / `pnpm fix:design` /
`pnpm baseline:design` / `pnpm report:design` / `pnpm model:design`；单包用 Nx target：

```bash
pnpm nx run dsh-context-domains:lint:design
```

## 当前状态：0 条（2026-12-21 清零）

13 个前端文件、7 个包，`node tools/design/cli.mjs lint --all` 为 **0**；`design/lint-baseline.json` 已收紧为 `{}`（0 条），之后任何新增都会被 `--fail` 拦下。

起始账本（同一天早些时候，保留作记录）：

| 规则 | 起始 |
|---|---:|
| `no-raw-color` | 51 |
| `fs-on-scale` | 51 |
| `radius-on-scale` | 23 |
| `no-custom-component` | 22 |
| `ctl-on-scale` | 13 |
| `no-inline-style-literal` | 8 |
| `no-fixed-width` | 8 |
| `no-tw-arbitrary` | 0 |

按包：`dsh-context-domains` 80、`dsh-archify-projects` 46、`dsh-leftpanel` 22、`dsh-plugin-updater` 14、`dsh-credentials-vaultwarden` 7、`dsh-horon` 5、`dsh-cockpit` 2。

> 旧口径的 115 条只覆盖了 10 个文件：漏了 archify 的 `src/client/styles.ts`（+38）和 leftpanel 的数组 join CSS（+22，旧实现记 0）。新口径才是“所有前端页面”的真实账本。

## 逐包清零记录

| 阶段 | 包 | 起始 | 结果 | 主要手段 |
|---|---|---:|---:|---|
| 1 | `dsh-cockpit` | 2 | 0 | 字号自动修 |
| 2 | `dsh-horon` | 5 | 0 | `.ds-btn` / `.ds-badge`，圆角阶梯 |
| 3 | `dsh-credentials-vaultwarden` | 7 | 0 | kit 按钮/卡片/徽章，控件高 |
| 4 | `dsh-plugin-updater` | 14 | 0 | 颜色/阶梯自动修 + kit 组件，宽度改弹性 |
| 5 | `dsh-leftpanel` | 22 | 0 | 字号/圆角/控件高，局部类名改非组件名词 |
| 6 | `dsh-archify-projects` | 46 | 0 | `styles.ts` 阶梯 + 行内间距抽 class + `.ds-*` 组件 |
| 7 | `dsh-context-domains` | 80 | 0 | 兜底色换角色变量、阶梯、`.ds-*` 组件、弹性宽度 |

清零后的两点观察：

- **按钮变高**：`--ds-btn-sm-height` 在本套设计里是 `var(--ctl-xl)`=36px，context-domains 侧栏的 `＋ 新建` 从 24px 变 36px；如需更紧凑，给该页加 `--ds-btn-sm-height: var(--ctl-sm)` 覆盖，不要回退到自造类。
- **e2e 未跑**：`settings-perf.mjs` / `settings-race.mjs` 需要活着的 DSH，选择器已更新但未在运行时验证；下次有环境时补跑。

## 基线 ratchet

- 基线是 `包 -> 规则 -> 条数`，`baseline --update` 写入，代表"目前允许的存量"。
- **`verify` / CI 只拦"比基线多"**：计数 > 基线才失败；持平或下降都通过，且不会自动收紧。
- 不要为了让 CI 变绿而 `--update`：只有同一提交里**真的修掉**了（计数下降）或**登记了合法例外**（有 `reason`/`owner`/`until`）才收基线。
- 收紧是单向的：每批修完都往回收，越收越紧；需要放宽时说明理由并挂在 review 里。
- 例外清单到期失效 → 那些违规重新计数 → 看起来是"新增"被 CI 拦下，这是预期行为；复核后要么修掉，要么改 `until` 并更新 `reason`。

## 收尾验收

```bash
node tools/design/cli.mjs lint --all --fail          # 全仓：新增违规为 0
node tools/design/cli.mjs report --format=markdown --out design-report.md
node --test tools/design/test/*.mjs                  # 检查器自身测试
```

并确认：没有为了让检查通过而改 `client/client.js`、`lib/**`、`dist/**`、`panel/index.html`；
`design/lint-allow.json` 里没有过期/缺字段条目；改过 `design/` 或 `spec/kit.css` 时已 `node scripts/build.mjs`。

## Token 审计与采用度

- `node tools/design/tokens.mjs audit`：主题/模式值齐全、跨设计阶梯一致、WCAG 2.2 对比度（66 项）；当前 **66/66 通过**。2026-12-21 修掉了 paper `text-3`、stone `ok`、三套 `warn`/`bg-elev` 的对比度。
- `node tools/design/tokens.mjs dtcg`：导出 `design/tokens.dtcg.json`（DTCG-like，light/dark 与三套设计值在 `$extensions`）。
- `node tools/design/tokens.mjs adoption`：按包统计 token 声明、原生颜色、`.ds-*`、自造组件类/布局类；`tokenCoverage` 100%，`compCov` 26.6%（47 个自造组件类 / 17 个 `.ds-*` 使用，布局类不计入）。
- 视觉/a11y：`tools/design/visual/check.mjs` 是可选 harness（Playwright + axe），需手动安装依赖并启动 DSH；不在 CI 必过步骤里。

## 组件类型与提升

- `design/kit.d.ts` 由 `scripts/kit-types.mjs` 从 `design/model.json` 生成：`DsClass`（183 个 `.ds-*` 类）、`DsRole` / `DsRoleVar`、`DsFontSize` / `DsRadius` / `DsControlHeight` / `DsSpace` 的联合类型。TSX 页面（如 `dsh-archify-projects`）可直接用这些类型约束 className 和 token 变量。
- `report` 的 JSON/Markdown 会列出「重复组件（可提升到 kit）」：同一自造组件类出现在 ≥2 个包时提示提升到 `spec/kit.css` 与 `design/ui-spec.json`，再回到页面使用。
- 生成/校验：`node packages/dsh-design-system/scripts/kit-types.mjs`（`--check` 在 `verify` 里）。

## CI 与 PR 报告

`verify.yml` 在 `Design system lint (affected)` 之后：

- `Design system report`：生成 `design-report.md` 与 `design-report.sarif`；
- `Upload design report`：上传 `design-report` artifact（即使 lint 失败也上传）；
- `Comment design report on PR`：用 marker `<!-- design-system-report -->` 创建或更新 PR 评论（不会重复刷屏）。
- agent 闭环：`node tools/design/cli.mjs lint --project <包> --format=agent` 输出 JSONL（含 `edit` 偏移），agent 可按 `edit` 应用后重跑 `lint` / `fix`，直到基线内。
