# 设计系统改造 · 测试台（阶段 0 基线环境）

> 这份文档记录阶段 0 的失败用例跑在**哪台实例、怎么构建/刷新、怎么进页面、哪些坑**。
> 阶段 1/2/3 改完产品代码后，按同一套命令复跑；断言与期望值在 `tools/design/system/`，本文只记环境。
> 快照时间：2026-12-26 14:5x（Asia/Shanghai）；容器 `dsh-dev`（`Up 47 minutes`、镜像 `dsh-dev:0.3.0-rc.4`）。
> 共享工作区：其他代理同时改 `libs/ui`、`modules/shell`、`libs/ui-react`；跑用例前先看当前构建（见 §2、§5）。

## 1. 目标实例与登录

| 项 | 值 |
| --- | --- |
| URL | `http://127.0.0.1:3080` |
| 容器 | `dsh-dev`（`~/Projects/dsh-docker/compose.yaml`，service `dsh`） |
| profile | `/data/dsh/profiles/web`（`DSH_HOME=/data/dsh`） |
| cookie jar | `~/.local/state/dsh-dev/cookies.txt`（Netscape 格式，`dsh-auth-*` cookie 行带 `#HttpOnly_` 前缀） |
| 登录/检查 | `~/Projects/dsh-docker/dev-url.sh --check` → `cookie valid`（退出码 0） |
| 测试台入口 | `tools/design/system/run-cases.mjs`（默认 `--out docs/plan/design-system/evidence/stage0`） |

- 不打印、不写入文档/证据 cookie 值。用例从 jar 读 `dsh-auth-*` 的 name/value 后 `context.addCookies()`；`#HttpOnly_` 前缀在 `lib/browser.mjs:readAuthCookies` 里剥掉。
- cookie 失效时 `dev-url.sh --check` 退出 1；直接跑 `~/Projects/dsh-docker/dev-url.sh` 会自动从容器日志取启动 token 重新登录（会改写 jar）。用例自身**不**刷新 cookie，过期时按环境错误（退出码 2）处理。
- 容器里 Horon local runtime 初始化失败的日志与本改造无关（`~/.horon-dev` / `/workspace/horon` 的旧数据问题），不要当成本次回归。

### profile 的装配链路（2026-12-26 清理后）

- `/data/dsh/profiles/web/package.json`：`dependencies["dsh-harness"] = "link:/workspace/dsh-plugins/packages/dsh-harness"`；`dsh.profile.bundles` 含 `dsh-harness`。
- `/data/dsh/profiles/web/node_modules/dsh-harness` 是指向 `/workspace/dsh-plugins/packages/dsh-harness` 的 symlink。
  即：**容器直接加载本仓的 `packages/dsh-harness` 构建产物**（`lib/` 宿主、`dist/` 浏览器块）。
- `cordis.yml` 是空数组 `[]`；根行 `data-harness` 与 `harness-*` 模块行由 bundle 的自带 patch 提供；`cordis.patch.yml` 只放模型路由/ui-theme 等用户层配置（不含 harness 行）。
- 备份：`/data/dsh/profiles/web/cordis.patch.yml.bak-20261226-before-link`、`package.json.bak-20261226-before-link`、`pnpm-lock.yaml.bak-20261226-before-link`。
- dev overlay：容器 env `DSH_PATCHES=/workspace/dev.patch.yml`（宿主机 `~/Projects/dsh-docker/workspace/dev.patch.yml`）：
  - `hmr`：`root: [/workspace/dsh-plugins/packages]`、`debounce: 300`、忽略 `**/node_modules`、`**/.*`、`cache`、`data`、`**/build/**`、`**/rootfs/**`；
  - `harness-memory`：`root: /workspace/horon`、`dataDir: /home/dev/.horon-dev`。
- 若重装 profile 或 link 坏了：先看 `docker exec dsh-dev cat /data/dsh/profiles/web/package.json` 和 `node_modules/dsh-harness` 是否仍指向本仓；必要时用上面的备份回退。阶段 0 没有改 profile。

## 2. 本地构建与刷新

本仓的「宿主 + 浏览器块」构建入口：

```bash
cd /home/xirizhi/Projects/dsh-plugins
node tools/harness-manifest/build.mjs
```

它做：清单一致性检查（`syncOutputs(check)`）→ 模块资产清单校验 → 清目录 → tsdown 宿主构建 → 浏览器构建 → 模块资产拷贝 → 产物检查；输出 `packages/dsh-harness/{lib,dist}`（约 0.5s，~14 个 `dist/client*.js`）。

- **何时需要跑**：阶段 1/2/3 改了 `packages/dsh-harness/src/**`、`modules/**/src/**`、`libs/ui/**` 生成物或 `module.json` 之后。
  `hmr` 只 watch `/workspace/dsh-plugins/packages`；`modules/`、`libs/` 源码本身不在 watch root，必须重新构建 `packages/dsh-harness/dist` 才会被 HMR 发现。
- **重建后的生效链路**：`build.mjs` 写 `packages/dsh-harness` → HMR（debounce 300ms）重载宿主插件/浏览器入口 → 浏览器刷新（或新开 context）拿新的 `dist/client*.js`。阶段 0 的用例每次新建 context，等价于硬刷新。
- **并发注意**：阶段 0 执行期间有其他代理在改 `modules/shell/src/host/**`、`libs/ui`、`libs/ui-react` 并重建 dist。
  **不要在别人正在写源码/构建时顺手跑 `build.mjs`**；先 `git status --short` + 看 `packages/dsh-harness/dist` 的 mtime，必要时问 lead 要一个干净的构建窗口。构建被改坏时只报告，不代修。
- **本次快照**（run1，2026-12-26 14:53 左右）：`git HEAD=5df8818`；`dist/client.js` sha256 前 16 位 `e92f26759d91b830`，mtime `2026-12-26T06:30:31.573Z`（本地 14:30:31），即本次结果对应当前 14:30 的构建。每次 `result.json` 的 `env.fingerprint` 记录了 `dist/client*.js`、`libs/ui/design/**` 与关键源码的 sha256 前 16 位 + bytes + mtime，复跑后先比这个。

### 确认「本地构建已生效」

```bash
# 1) 模块/页面清单（要 cookie；会列出 activeModules 与 pages）
curl -s -b ~/.local/state/dsh-dev/cookies.txt http://127.0.0.1:3080/api/harness/registry \
  | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("package"), d.get("activeModules")); print([ (m["id"], [p["key"] for p in m.get("pages",[])]) for m in d.get("modules",[]) ])'

# 2) shell 宿主行活着
curl -s -b ~/.local/state/dsh-dev/cookies.txt http://127.0.0.1:3080/api/harness/shell/info
# → {"ok":true,"module":"shell","rowId":"harness-shell","rowName":"dsh-harness/shell"}

# 3) 构建产物指纹（与 result.json 的 env.fingerprint 对照）
sha256sum packages/dsh-harness/dist/client.js packages/dsh-harness/dist/client.DesignSystemPage.js | cut -c1-16
ls -l --time-style=+%F_%T packages/dsh-harness/dist/client*.js | head

# 4) 容器日志（HMR/重载/错误）
docker logs --tail 100 dsh-dev 2>&1 | tail -40
```

- `registry` 里 6 个 activeModules（archify、context-domains、credentials、distribution、memory、shell）与 12 个页面是测试台的前置条件；页面列表来自各模块 `module.json`。
- 如果 `registry` 的 `modules[].pages` 与 `docs/plan/design-system/inventory.json` 的 pages 不一致，先修 `module.json`/清单生成，再跑用例。
- 浏览器侧的新代码是否真的被服务：看新 context 里 `style` 标签、`html[data-ds-design]`、`window` 上的产物，或直接看 `result.json` 的 `env.fingerprint` 与截图。

## 3. 跑用例

```bash
# 前置：3080 活着 + cookie 有效 + 构建是你要测的那一版
~/Projects/dsh-docker/dev-url.sh --check

# 三个用例（真实证据目录）
node tools/design/system/run-cases.mjs
# 退出码：0 = 全过；1 = 有断言失败（阶段 0 期望 1）；2 = 环境/脚本错误（3080 不可达、cookie 失效、Chrome/Playwright 起不来等）

# 单用例 / 调试
node tools/design/system/run-cases.mjs --case business-page-direct --out /tmp/dsg0/out --headed
node tools/design/system/cases/host-theme-not-applied.mjs --out /tmp/dsg0/one --headed

# 页面盘点（不改产品源码；确定性输出）
node tools/design/system/inventory.mjs
# → docs/plan/design-system/inventory.json + INVENTORY.md；连跑两次应逐字节相同（无时间戳）
```

输出：

```
<out>/summary.json
<out>/<case>/result.json
<out>/<case>/*.png
```

- `result.json`：`case, title, scheme, startedAt, durationMs, passed, failedAssertions, checks[], evidence{}, screenshots[], consoleErrors[], error, env{baseUrl, node, gitHead, fingerprint}`。
- `summary.json`：顺序聚合的 `cases[]`（`exitCode/checks/resultFile/...`）+ `passed/passedCount/failedCount` + `env`。
- `--out` 相对路径按 **cwd** 解析（在仓库根跑就是仓库根）；`resultFile` 打印仓库相对路径。
- 每个 case 都是**全新 browser context**（独立 localStorage）：这是刻意的——避免上一个 case 写过的 `dsh-design-system:design` / `dsh-cockpit:active` 串到下一个。
- `--case` 可重复 `--case a --case b`（`run-cases.mjs` 取子集）；未知 case 会以退出码 2 报错。

## 4. 驾驶舱导航（用例里怎么走）

页面导航**不是 URL 路由**，是 SPA 状态：

1. `gotoHome`：新 context 打开 `/`（带 cookie），等待左侧面板/首页出现，再等 1.5s。
2. `openCockpit`：点左侧面板的可见入口 `[data-dsh-leftpanel-collection]`（aria-label 形如 `集合 / 驾驶舱`，带计数）→ 等 `.dwc-root` 出现。
   - **坑**：`button[aria-label="驾驶舱"]` 在现役构建里是隐藏行（祖先 `data-dsh-leftpanel-hidden`，rect 0×0），Playwright 直接点会超时或点到不可见元素；不要用它。
   - 兜底：`.lp-fly-item[data-id="cockpit"]`（浮层项），再不行按可见文本找。
3. `switchPage(key)`：在驾驶舱标签栏（`.dwc-tab`）点对应标签，然后 `waitForPage` 等 `[data-harness-page="<moduleId:key>"]`。
4. **`dsh-cockpit:active`**：点击前先写这个 localStorage 键（值 = 页面 key），刷新后保留上次激活页；否则冷启动可能落回默认标签。
5. 页面根标记选择器是 `[data-harness-page="moduleId:key"]`（`PAGE_MARKER_ATTR`），所有 12 页都有（`inventory.json` 已核对 12/12；archify 的标记在其 `page.tsx` 的 `.dap-page` 上，不在入口组件 `ArchifyPage.tsx` 里）。
6. 设计系统页默认 tab 是「牌面」；切到「纸本」用牌面卡 `.dsg-set-card`（文本「纸本」），`host-theme-not-applied` 里会尝试点击它并记录结果（`designPageSelection`）。该选择器属于 DSG3/阶段 3 的 UI，变了只影响这一条辅助路径，不影响冷启动硬断言。

## 5. 已知坑（阶段 0 实测）

1. **设计系统样式是「设计系统页拥有」的**：`DesignSystemPage.tsx` 挂载时 `document.head.appendChild(style)`（`style[data-dsh-design-system]`，约 120,061 字符），卸载时 `remove()`；`html[data-ds-design]` 与 `localStorage['dsh-design-system:design']` 只有 `store.ts` 的 `initDesign/setDesignId` 会写。因此直接进业务页（没挂过设计系统页）时：root 变量全空、`.dsh-pu`/`.ds-btn` 是宿主默认值、`designStyle.present=false`。
2. **根变量挂在页面根元素上**（`*.dsh-ds` 上的 `--bg/--text/--fs-*/--sp-*/--r-*`），不是 `:root`；`probePage` 读的是页面根（`[data-harness-page]` 或 `.dsh-ds`）的 computed 变量。设计页在的时候能读到 `#fcfcfb`/`#1d1c1a`，离开即空。
3. **作用域选择器**：生成 CSS 同时有 `:where(html[data-ds-design="stone"]) .dsh-ds` 与 `.dsh-ds[data-ds-design="stone"]`；深色版本用 `:where(body[data-ds-dark-theme])`。只设 `html[data-ds-design]` 不够，元素还需落在 `.dsh-ds` 里（现在 12 页根都带 `.dsh-ds`）。
4. **宿主 `--dsw-*` 默认值**（body 上 computed，2026-12-26 快照）：`--dsw-alias-bg-base:#fff`、`--dsw-alias-bg-layer-1:#fff`、`--dsw-alias-border-l1:#0000000a`、`--dsw-alias-brand-primary:#0f1115`、`--dsw-radius-panel:28px`、`--dsw-alias-bg-module-platform:#f5f6f7`、body computed background `rgb(255,255,255)`。
   期望的 paper 值（来自 `libs/ui/design/designs/paper.json`）：`--dsw-alias-bg-base:#f6f1e8`、`--dsw-alias-bg-layer-1:#fffdf8`、`--dsw-alias-border-l1:#e2d9ca`、`--dsw-alias-brand-primary:#a85c24`、`--dsw-radius-panel:26px`。
   注意 `--dsw-specific-sidebar-fill` **不在** 106 个 `--dsw-*` alias 映射里，不要拿它做断言；侧栏目前只断言 `--dsw-alias-bg-base`。
5. **业务页/外壳自带的 style 标签**（它们**不是**设计系统样式，别混为一谈）：
   - 插件更新页：`style[data-dsh-plugin-updater]`；凭证库：`style[data-dsh-credentials-vaultwarden]`（页面自己挂/摘）。
   - 驾驶舱：`style[data-dsh-harness-cockpit]`（`shell/src/client/cockpit/install.ts`）；左侧栏：`style[data-plugin="dsh-leftpanel"]`（`leftpanel/mount.ts`，纯 DOM）。
   - 模块级样式常由**非页面文件** `modules/<id>/src/client/styles.ts` 注入：`data-plugin="dsh-archify-projects"`、`data-plugin="dsh-horon"`+`data-plugin-css="dsh-horon/plugin.css"`、`data-plugin="context-domains"`+`data-plugin-css="context-domains/plugin.css"`；它们在页面 import 图外，随模块入口常驻（见 `INVENTORY.md` §2 每页「模块级样式注入」与 §3）。
   - 设计系统页只有 `style[data-dsh-design-system]`；`business-page-direct` 的 `styleTags` 证据会列出当时存在的所有带 `data-dsh-*` 的 style，用来证明设计 sheet 不在。
6. **侧栏/左侧面板是纯 DOM**：`modules/shell/src/client/leftpanel/**` 用 `createElement`/`appendChild`/自注入 `<style>`，不在 React 页面树里；宿主换肤若只覆盖 React 页面会漏它。INVENTORY 里 `nonPageContributions` 把 shell 的 28 个非页面文件单列。
7. **`[data-harness-page]` 只在页面根上**；驾驶舱容器 `.dwc-root` 不带页面标记。`switchPage` 后要等 marker 变化，不要只看 `.dwc-tab` 的 active 类。
8. **`DesignSystemPage` 的 `style` 挂载/卸载与 `html[data-ds-design]` 不同步**：即使 `html data-ds-design` 已经被 store 设为 `paper`（如 `host-theme-not-applied` 里点牌面卡之后），host 的 `--dsw-*` 也不会变——这正是缺口 2。
9. **设计页的样式出现需要挂载页面**：直接新开业务页时 `designStyle.present=false`；不要用「先打开设计页再切业务页」来证明业务页直开有样式（`leave-design-system-page` 是另一条：设计页卸载后样式是否还在）。
10. **`hmr` 只 watch `packages/`**；改 `modules/**` 或 `libs/**` 必须重跑 `node tools/harness-manifest/build.mjs` 才会进 dist。
11. **并发构建会让结果漂移**：`result.json` 的 `env.fingerprint` 里 `dist/client*.js` 的 sha256/mtime 是最直接的判据；对比两次运行前先确认测试的是同一版 dist。阶段 0 的失败集合在两次运行中一致（见 `STAGE0.md` §3）。
12. **cookie jar 的 `#HttpOnly_` 前缀**由 `readAuthCookies` 处理；直接 `curl -b ~/.local/state/dsh-dev/cookies.txt` 也能用（curl 自己认 Netscape 格式）。
13. **Chrome**：`CHROME_PATH = /usr/bin/google-chrome-stable`，headless 启动带 `--no-sandbox`（容器里必须）；Playwright 用仓库根 `node_modules/playwright/index.mjs`（动态 import）。换机器时改 `lib/browser.mjs` 顶部常量。
14. **默认视口 1440×900**；截图是整页视口（`page.screenshot`），不是全页 scroll 图。需要看更窄的布局（侧栏折叠等）时另开 case/视口，不要在阶段 0 的断言里加。
15. **Horon 日志噪声**：容器里 `horon` local runtime 启动失败与页面无关；判断回归看 `result.json` 的 `consoleErrors`（三个用例目前都是 `[]`）与断言，不看容器历史日志。
16. **不要删除/重命名** `cases/` 下三份用例或改断言语义；阶段 1 的改动点是产品侧（见 `STAGE0.md` §5）。交互入口若被 DSG1/DSG3 改动（驾驶舱入口、设计页牌面卡），只改 `lib/browser.mjs` 的选择器/辅助函数，并同步更新本文 §4/§5。

## 6. 干净复现步骤

```bash
cd /home/xirizhi/Projects/dsh-plugins

# 0) 确认 3080 / cookie；确认容器仍 link 到本仓
~/Projects/dsh-docker/dev-url.sh --check
docker exec dsh-dev readlink -f /data/dsh/profiles/web/node_modules/dsh-harness

# 1) 确认构建与当前源码一致（如有必要，在构建窗口跑；阶段 0 没改产品源码）
node tools/harness-manifest/build.mjs
sha256sum packages/dsh-harness/dist/client.js | cut -c1-16

# 2) 盘点（两次，比对）
node tools/design/system/inventory.mjs
cp docs/plan/design-system/inventory.json /tmp/inv1.json
node tools/design/system/inventory.mjs
cmp /tmp/inv1.json docs/plan/design-system/inventory.json && echo deterministic

# 3) 用例（阶段 0 期望 exit 1、0/3 passed；证据写 docs/plan/design-system/evidence/stage0）
node tools/design/system/run-cases.mjs

# 4) 看结果
cat docs/plan/design-system/evidence/stage0/summary.json
# 截图：evidence/stage0/<case>/*.png；断言：evidence/stage0/<case>/result.json 的 checks[]
```

## 7. 阶段 1/2/3 改动后怎么用这个测试台

- **阶段 1 改注入方式/接管宿主 token 后**：先 `node tools/harness-manifest/build.mjs`（等 HMR），再 `node tools/design/system/run-cases.mjs`。三条用例的断言**不应修改**；如果 `design-sheet-after-leave` 仍标 `evidence` 而期望值已满足，可把它升级为 `assert`（只改 severity）。
- **驾驶舱入口/设计页 UI 变了**：改 `lib/browser.mjs` 的 `openCockpit` / `switchPage` / 选择器；不要改断言规则。
- **设计 token 数据变了**（`libs/ui/design/*.json`）：期望值由 `design-data.mjs` 自动更新；`result.json` 的 `env.fingerprint` 会记下数据文件哈希，不用手改用例。
- **要加新页面/新场景**：在 `cases/` 新增 case（含 `NAME/TITLE/SCHEME/run`，底部 `isMainCase` 自跑），在 `run-cases.mjs` 的 `CASES` 注册；不要改阶段 0 三份用例的语义。
