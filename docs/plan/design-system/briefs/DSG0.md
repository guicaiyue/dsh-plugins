# DSG0 · 测试台 + 阶段 0（盘点与防回退）

你是 `stage0` 代理。开工前先读 `docs/plan/dsh-design-system.md` 的「已核实的缺口」与
「实施次序与验收」阶段 0/1 两段，以及 `docs/plan/design-system/LEDGER.md` 的测试台现状。

## 目标

交付可重复运行的 3080 测试台、页面/风险盘点、以及**当前代码下会失败**的回归用例
（主题改造完成后应变绿）。只做测试与盘点，**不改产品源码**。

## 允许写的范围

- `tools/design/system/**`（新建目录）
- `docs/plan/design-system/**`

不要改 `libs/ui/**`、`modules/**`、`packages/**`、`tools/design/visual/baseline`、
`tools/contract-guard/**`。不要改 dsh-dev profile（lead 已链接本地包：备份在
`/data/dsh/profiles/web/*.bak-20261226-before-link`）。

## 交付物

1. `tools/design/system/inventory.mjs`：从 `modules/*/module.json` 生成页面清单（当前应为
   12 页，以生成结果为准），补充每页的浏览器组件文件、插槽/浮层/非 React DOM/SVG/iframe/
   加载失败态线索（可做源码静态扫描，标出命中位置；不确定的标「需人工」）。输出
   `docs/plan/design-system/INVENTORY.md` 与 `inventory.json`（或同目录的机器可读文件）。
2. 浏览器测试工具（`tools/design/system/lib/browser.mjs` + 可执行脚本，命名自定，但要能
   被 `node` 直接运行，可从仓库根目录跑）：
   - 读 `~/.local/state/dsh-dev/cookies.txt` 的 `dsh-auth-*` cookie 登录 3080；
   - 用仓库里的 `playwright` + `/usr/bin/google-chrome-stable`（`--no-sandbox`）打开页面；
   - 打开驾驶舱并切到指定页面 key；识别页面主容器（例如 `[data-harness-page]`）；
   - 设置/读取设计（`localStorage['dsh-design-system:design']` 与
     `document.documentElement.dataset.dsDesign`），读取计算样式；
   - 截图到 `docs/plan/design-system/evidence/stage0/<case>/<name>.png`；
   - 输出结构化 JSON 结果到 stdout（写明期望值/实际值/通过与否）。
   - 参考临时脚本 `docs/plan/design-system/evidence/quick-shot.example.mjs`。
3. 失败回归用例（现在运行应失败／断言不满足），至少覆盖三条：
   - **业务页直达缺样式**：不打开「设计系统」页，打开某个业务页（例如凭证库或插件更新），
     页面根有 `.dsh-ds` 但角色变量（`--bg` 等）未定义，或视觉/计算样式与设计不符。
     用证据说明（截图 + 计算样式 + 页面 DOM 是否挂上样式块）。
   - **离开展示页样式消失**：进入设计系统页，再切到业务页，之前由设计系统页注入的
     `style[data-dsh-design-system]` 消失，业务页样式/变量恢复缺失。
   - **宿主没被接管**：在设计系统页选择 `paper`（或直接设置 localStorage 后刷新），
     宿主原生界面（会话画布/侧栏）的 `--dsw-alias-bg-base` 或计算背景色仍是默认值，
     或页面根 `--dsw-*` 未改变。先做一份现状记录再写断言。
4. `docs/plan/design-system/STAGE0.md`：命令、当前红/绿输出、每条断言对应方案哪一条。
5. `docs/plan/design-system/TESTBED.md`：3080 链接状态、构建/重载/登录/截图步骤、
   怎么确认本地构建生效（例如 `/api/harness/registry`、`api/harness/shell/info`）、已知坑。

## 验证与交接

- 先自测工具本身可重复运行（连续跑两次结果稳定）。
- 失败用例在当前（尚未改造）代码上必须**红**；把失败输出节选写进 `STAGE0.md`，不要把断言
  放宽到「以后好过」。改造后由 lead 复跑。
- 如果主题 agent 已经开始改 `libs/ui` 或 `modules/shell/src/client`，3080 上的表现可能中途变化；
  以你开始测试时的构建为准，记下时间，必要时 `node tools/harness-manifest/build.mjs` 重建一次
  再测（重建会覆盖 `packages/dsh-harness/dist`，正常）。若发现构建被别人的半成品改坏，
  只报告，不要改产品源码修。
- 完成时走共享任务板：claim `DSG0` → complete，并给 lead 发一条消息：文件路径/命令/
  当前红绿结果/发现的风险或缺口。**不要**扩大范围去实现主题修复。
