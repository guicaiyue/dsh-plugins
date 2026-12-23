# tools/design/visual —— 页面视觉 + 无障碍检查（可选）

针对 7 个 DSH 前端插件页面的可选 harness：Playwright 截图 + `@axe-core/playwright` 的
wcag2a / wcag2aa 扫描，按 viewport × 主题出图，与 `baseline/` 里的基线做对比，最后写
`out/report.json`。

它是**可选**工具：不接入 `pnpm run verify`、不在 CI 里跑，依赖也不写进
`package.json`（动态 import，缺了会打印安装命令并退出 2）。`tools/design/cli.mjs`
的 AST 设计检查仍是默认门禁，这里补的是“页面真的长什么样、能不能用键盘/读屏访问”。

## 1. 前置

### 依赖（手动装，不进 package.json）

```bash
pnpm add -D -w playwright @axe-core/playwright && pnpm exec playwright install chromium
```

- 本目录的 `check.mjs` 只动态 `import('playwright')` 与 `import('@axe-core/playwright')`；
  缺任一（或没装 chromium）都会打印上面这条命令并以 **退出码 2** 结束。
- 安装会改根 `package.json` / `pnpm-lock.yaml`；是否提交这两个文件由你决定，本 harness 不代劳。
- CI 里同样需要 `pnpm exec playwright install --with-deps chromium`。

### 跑着的 DSH

```bash
# 任选其一：本机 dsh web，或仓库惯例的 dsh-dev 容器
dsh web
# 或（参考各包 README 里的 dsh-dev 用法）
docker exec dsh-dev dsh --profile web
```

默认地址 `http://127.0.0.1:3080`。检查前确认：

1. 页面能打开，且 7 个插件都已装进当前 profile（驾驶舱里有对应标签）；
2. 浏览器有登录态。DSH 用 `dsh-auth` cookie；两种传法：
   - `--cookie-file ~/.local/state/dsh-dev/cookies.txt`（Netscape cookies.txt，脚本取 `dsh-auth` 行）
   - `--cookie 'dsh-auth=…'`
   - 或环境变量 `DSH_VISUAL_COOKIE_FILE` / `DSH_VISUAL_COOKIE`

不传 cookie 也会跑，但页面可能停在登录页，截图和 axe 结果都没有意义。

## 2. 跑

```bash
# 默认：读 targets.json，打到 127.0.0.1:3080，三主题 × 两视口
node tools/design/visual/check.mjs

# 指定地址 / 路由 / 输出
node tools/design/visual/check.mjs \
  --base-url http://127.0.0.1:3080 \
  --routes tools/design/visual/targets.json \
  --themes stone,mist,paper \
  --viewports 1440x900,390x844 \
  --out tools/design/visual/out \
  --cookie-file ~/.local/state/dsh-dev/cookies.txt

# 只查一条路由（逗号分隔，可直接传 URL 路径）
node tools/design/visual/check.mjs --routes /,/settings
```

| 选项 | 默认 | 说明 |
|---|---|---|
| `--base-url` | `http://127.0.0.1:3080` | DSH Web 地址 |
| `--routes` | `tools/design/visual/targets.json` | 逗号分隔路由，或 targets JSON 文件 |
| `--out` | `tools/design/visual/out` | 截图与报告输出目录 |
| `--update` | 关 | 把本次截图写入 `baseline/`；axe 违规仍会让退出码为 1 |
| `--themes` | `stone,mist,paper` | 逗号分隔主题 |
| `--viewports` | `1440x900,390x844` | 逗号分隔视口（`宽x高`） |
| `--cookie-file` | `$DSH_VISUAL_COOKIE_FILE` | Netscape cookies.txt |
| `--cookie` | `$DSH_VISUAL_COOKIE` | `name=value` |
| `-h, --help` | — | 帮助 |

退出码：`0` 通过；`1` 有 axe 违规 / 截图差异 / 页面错误；`2` 缺少可选依赖。

## 3. targets.json（路由是占位，需要按你的环境调）

`targets.json` 里有 7 个条目，对应 7 个前端页面（SH5 起外壳在装配包 `dsh-harness` 下；OLD3 起架构建模/技能/插件更新三页也随 harness 的模块装配）：

| package | 页面 |
|---|---|
| `dsh-harness` | 驾驶舱（`modules/shell`） |
| `dsh-harness` | Horon 记忆（模块 `memory`；另有图谱/配置/维护/审核/解剖标签） |
| `dsh-harness` | 架构建模（模块 `archify`） |
| `dsh-harness` | 凭证库（模块 `credentials`） |
| `dsh-harness` | 插件更新（模块 `distribution`） |
| `dsh-harness` | 技能 / 技能预设（模块 `context-domains`） |
| `dsh-harness` | 设置 → 左栏菜单（`modules/shell`） |

**DSH Web 是单页应用**：这些页面大多没有独立 URL，而是挂在 `/` 的驾驶舱标签（`cockpit.page`）
或设置弹窗（`settings.section`）里。所以 `route` 现在统一写成 `/` 占位，直接跑会得到 7 张
相同的根页面截图。真正要检查某一页时，按下面两种方式之一改：

1. **改成真实路由**（如果你们的 DSH 版本会给页面独立 URL）；
2. **加可选选择器**（单页应用更常用），条目支持两个额外的可选字段：

```json
{
  "package": "dsh-harness",
  "route": "/",
  "label": "Horon 记忆",
  "click": "[role=\"tab\"]:has-text(\"Horon 记忆\")",
  "waitFor": ".dwc-content"
}
```

- `click`：`page.click(selector)`，在主题应用之后执行；
- `waitFor`：`page.waitForSelector(selector)`，在主题应用之后、截图之前等待。
- 选择器依赖当前 DSH 版本的 DOM（驾驶舱标签是 `.dwc-tab`，设置入口在
  `[data-slot="settings.launcher"]`），版本变了就要跟着改；改坏了会记进
  `results[].errors`，不会静默通过。
- 只想跑部分目标时，用 `--routes` 传逗号列表，或复制一份 JSON 再删条目。

## 4. 基线、输出与报告

```
tools/design/visual/
├─ baseline/<slug>/<theme>__<WxH>.png   # 入库，作为对比基准
├─ out/                                  # git 忽略（见 .gitignore）
│  ├─ screenshots/<slug>/<theme>__<WxH>.png
│  └─ report.json
├─ targets.json
└─ check.mjs
```

- **首次 / 有意改版**：`--update` 生成或刷新基线；之后正常跑只拦新增差异。
- **没基线**：记为 `new`，不算失败（提示用 `--update` 生成）。
- **对比方式**：简单 PNG 字节比较（报 `baselineBytes`、`currentBytes`、`diffBytes`、
  `diffRatio`、`firstDiffIndex`）。压缩流一个字节差异可能对应很多像素，所以它只适合当
  “变没变”的门禁。**更好的做法是 Playwright 的 `toHaveScreenshot()`**：内置 pixelmatch、
  可设阈值、`--update-snapshots` 直接更新、按平台分目录，还能生成 diff 图。以后若把这个
  harness 迁到 `@playwright/test`，优先换成它。
- **主题**：脚本设置 `document.documentElement.dataset.dsDesign = 'stone'|'mist'|'paper'`
  和 `localStorage['dsh-design-system:design']`（与驾驶舱「设计系统」页一致）。
  深浅色没在这里切；需要深色时另加一步给 `body` 加 `data-ds-dark-theme`。

### 读 report.json

```jsonc
{
  "summary": {
    "targets": 7,
    "screenshots": 42,
    "screenshotPassed": 0,
    "screenshotDiffs": 0,
    "screenshotNew": 42,
    "axeViolations": 0,
    "axeViolationNodes": 0,
    "errors": 0
  },
  "results": [
    {
      "package": "dsh-harness",
      "label": "驾驶舱",
      "route": "/",
      "url": "http://127.0.0.1:3080/",
      "slug": "dsh-harness",
      "screenshots": [
        { "theme": "stone", "viewport": "1440x900", "status": "new", "file": "…", "baseline": "…" }
      ],
      "axe": [
        {
          "theme": "stone",
          "viewport": "1440x900",
          "violationNodes": 2,
          "violations": [
            {
              "id": "color-contrast",
              "impact": "serious",
              "help": "Elements must meet minimum color contrast ratio thresholds",
              "helpUrl": "https://dequeuniversity.com/rules/axe/4.x/color-contrast",
              "nodes": [{ "target": ["…"], "failureSummary": "…" }]
            }
          ],
          "passes": 12,
          "incomplete": 0
        }
      ],
      "errors": []
    }
  ]
}
```

看三处：`summary` 判断整轮是否过；`results[].screenshots[].status` 找 `diff`/`error`；
`results[].axe[].violations` 按 `impact`（critical/serious/moderate/minor）排优先级。
axe 每个 viewport × theme 各跑一次，所以同一规则可能在多组里重复出现——这是有意为之，
不同视口下被隐藏/收起的元素会产生不同结果。

## 5. CI（单独一步，未接线）

本 harness 目前**不接** GitHub Actions / Nx，也不改 `cli.mjs`、根 `package.json` 或任何
workflow。要接 CI，至少需要：

1. 一个可访问的 DSH：CI 里起 `dsh web` 或复用 dsh-dev 容器，监听 `127.0.0.1:3080`；
2. 登录态：准备 `dsh-auth` cookie（Secrets 或临时 profile 登录后导出 cookies.txt）；
3. 浏览器：`pnpm exec playwright install --with-deps chromium`（Linux runner 需要 `--with-deps`）；
4. 基线：`baseline/` 必须入库；runner 字体/缩放差异会让截图 diff，建议先只跑 axe，
   或把 runner 固定到同一镜像、显式设置 `deviceScaleFactor: 1` 并在容器里跑；
5. 命令：`node tools/design/visual/check.mjs --cookie-file "$COOKIE"`；首次或有意改版才跑
   `--update` 并提交基线。

在此之前，用本地 `dsh-dev` 手动跑即可；它和 `tools/design/cli.mjs lint` 是互补的：
后者查代码里的硬编码颜色/字号/组件类，这里查浏览器里真实渲染出的可访问性问题。

## 6. 约束

- 不改生成物，不改 `tools/design/cli.mjs`、根 `package.json`、任何 workflow。
- 不把 `playwright` / `@axe-core/playwright` 写进依赖清单；安装命令只在这里和脚本缺依赖时出现。
- `out/` 已被本目录 `.gitignore` 忽略；`baseline/` 需要入库，否则对比会一直记 `new`。
