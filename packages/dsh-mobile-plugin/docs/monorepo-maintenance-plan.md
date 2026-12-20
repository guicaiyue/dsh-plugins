# dsh-mobile-plugin Monorepo 与长期维护方案

> 版本：2026-12-19 · 基于四个只读子代理审计（现状/耦合、monorepo 目标架构、App 内部重构、维护治理）与仓库实测。
> 本文是长期维护的路线图；当前已执行的代码重构见 §5.1（PR1），其余阶段待按优先级推进。
> 迁移进度（2026-12-19）：阶段 2 目录归位已落地——`app/` → `apps/mobile/`、`React/` → `apps/panel/`，根 `pnpm-workspace.yaml` 与 `pnpm-lock.yaml` 统一为 `apps/*` importer；下文 §0–§9 中仍写作 `app/`、`React/` 的段落是迁移前的现状记录。

## 0. 结论摘要

1. **仓库现在不是 monorepo，而是"一个可发布宿主插件 + 若干各自为政的子工程"**：根 `dsh-mobile-plugin@0.5.197`、`app/`（RN，npm lock，未入 Git）、`React/`（Vite，pnpm lock）、`packages/remote-engine`（无 lock、未接入主流程）、`dsh-mobile-credentials`、`tailcat-host`（Go module）各自安装/构建/测试，根没有 `pnpm-workspace.yaml`，存在三套锁文件。
2. **首要风险不是目录不好看，而是契约和流程在漂移**：
   - E2EE 有三份实现（宿主 `node:crypto`、App `@noble`、remote-engine 复制）；`remote-engine` 的 `route-order.cjs` 已缺 `verifiedWriteRoutes`，`paths.cjs` 缺 `relayStateFile`。
   - 大量根测试/脚本仍假设旧的"插件与 app 同级兄弟目录"布局，当前 `app/` 在仓库内导致它们**静默 skip**；`preflight-release.mjs` 在 1/11 步就失败；`sync-route-policy.mjs` 找不到源时直接跳过。
   - `app/` 未入 Git；PR CI 只覆盖扩展清单；release APK 仍用 `debug.keystore`。
3. **推荐目标形态**：**根目录继续作为可发布的宿主插件包 + pnpm workspace 根**；新增 `apps/mobile`、`apps/panel`、`packages/protocol`、`packages/test-fixtures`、`packages/devtools`，`packages/remote-engine` 正式纳入 workspace。不要为了目录美观把宿主搬进 `packages/`（npm 包根、`files` 白名单、内嵌凭据路径都是硬约束）。
4. **工具链**：pnpm workspace + 原生脚本编排。初期不上 Turborepo/Nx；等包数量或 CI 时长有数据支撑再评估。
5. **迁移顺序**：先统一布局与路径、把 `app/` 纳管、清产物/修预检；再抽 `packages/protocol` 与 `test-fixtures`；最后搬目录 `apps/*`、统一发布/签名/CI。禁止先搬目录后补契约。
6. **App 内部重构**：不是整体迁 `features/` 或建 `packages/app-core`；先做就近的 `src/screens/chat/` 等子目录与纯函数抽取，保持 `src/screens/*.tsx` 入口与 `MobileClient` 方法名（parity 门禁按文件文本匹配）。

## 1. 现状审计（证据）

| 面 | 实测事实 | 影响 |
| --- | --- | --- |
| 根包 | `package.json`：`dsh-mobile-plugin@0.5.197`，`"type":"module"`，`files` 白名单含 `host.js`、`lib/**`、`lib/panel/**`、`dsh-mobile-credentials` 等 | 发布身份/布局是硬约束；`npm pack` 不能混入 `app/`、`React/`、`test/` |
| `app/` | `dsh-mobile-app@0.5.178`/build 597；`git ls-files app` = 0，`git status` 显示 `?? app/`；2.3G（含 1.4G `node_modules`、Android 构建产物） | 无版本历史、无法 CI、无法 `git revert`；必须先清产物再纳管 |
| `React/` | `dsh-mobile-plugin-panel@0.0.0`，Vite `outDir: ../lib/panel`，产物 `lib/panel/index.html` 是提交物；preflight 第 7 步重建逐字节比对 | 面板是构建期产物，不是运行期依赖；迁移要同步 `outDir`/inline/宿主读取路径 |
| 锁文件 | 根 `pnpm-lock.yaml`、`React/pnpm-lock.yaml`、`app/package-lock.json` 三套；`packages/remote-engine` 无锁 | 多锁是 workspace 化第一道障碍；`remote-engine` 的 `ws` 已漂移（声明 8.23.0，实际解析根 8.23.1） |
| 协议/加密 | E2EE 三份：`lib/shared/e2ee.js`、`app/src/core/e2ee.ts`、`packages/remote-engine/shared/e2ee.cjs`；共享向量 `packages/protocol/vectors/e2ee-vectors.json`（迁移前为 `test/e2ee-vectors.json`） | 三份实现靠同名向量保持等价；协议一变就要改三处 |
| 路由/选路 | `scripts/sync-route-policy.mjs` 以 `../app/src/services/viewmodels/route-*.ts` 为源，新 app 没有该路径，`--check` 静默跳过；remote-engine 的 `route-order.cjs`/`route-channels.cjs` 已与 `lib/shared` 分叉 | 路由策略漂移不可见；App 的 `api/client.ts` 直接写路径字面量 |
| 布局假设 | `scripts/preflight-release.mjs`、`scripts/lib/version-bump.mjs`、`sync-route-policy.mjs` 与 10+ 个根测试按 `../app`、`../../app`、父目录 `dsh-desktop` 找文件；App 测试按 `../../lib`、`../../test` 找宿主 | 两套相反布局假设并存：App 测试可用，宿主跨仓测试全部 skip，preflight 1/11 失败 |
| 代码规模 | `app/src` 67 文件 / 49,235 行，其中 `screens` 31 文件 / 38,131 行（77.4%）；`ChatScreen.tsx` 6,574、`api/client.ts` 2,950、`types/api.ts` 2,178、`ForgeReviewScreen.tsx` 2,419、`FilesScreen.tsx` 2,384；根 `lib/` 352 文件 / 89,237 行 | 页面层过厚、god-file 集中；`lib/client.js` 3,187、`control-plane.js` 1,772 等也是热点 |
| 重复逻辑 | `errorText` 26 处（25 个相同 + TurnOutline 变体）；`formatTime` 8 种实现；`formatBytes` 4 种；`safeJson` 2 处相同；`looksBinary` 3 处相同；43 个 Modal 壳；30 个文件各自处理安全区 | 小改动跨屏复制，行为漂移风险 |
| 测试 | 根 `npm test` 跑 382 个 `test/*.test.cjs`；App Jest 42 suites / 388 tests；`packages/remote-engine` 4 文件 / 16 tests（根不跑）；React 无单测；`scripts/*.test.mjs` 未接入 | 四套入口、无统一门禁；UI 无自动化测试 |
| CI | `.github/workflows/ci.yml` 只在 `extension-registry/**` 改动时跑；`publish.yml` 只在 `v*` tag 跑根 `npm test`；其他 workflow 未固定 SHA | 插件/App/面板/remote-engine 回归要等发版才发现 |
| 版本 | 插件 0.5.197 与 App 0.5.178/597 独立；App 版本写在 `app/package.json`、`app/src/version.ts`、`android/app/build.gradle`、`ios/.../project.pbxproj` 四处；`check-parity` 把 App 当前版本与冻结基线 0.5.178 直接比较 | bump 即红；两条发布线没有兼容矩阵 |
| 安全 | release APK 复用 `debug.keystore`；`mock-host` 默认 `0.0.0.0:51887`；Keychain 失败时 `sessionStore` 回退 AsyncStorage 明文 | 发布签名不合规；局域网可访问 mock；凭据有明文回退风险 |
| 发布预检 | `preflight-release.mjs` 11 步绑定父目录主仓；`docs/plugin-release-notes/<version>.json` 与 `docs/plugin-release-notes.md` 当前缺失 | 发版说明链路不可重放，预检当前不能通过 |

## 2. 目标 Monorepo 架构

### 2.1 目录树

```text
dsh-mobile-plugin/
├── package.json                 # dsh-mobile-plugin（published 宿主插件）+ workspace 根
├── pnpm-workspace.yaml
├── pnpm-lock.yaml               # 唯一 JS 锁文件
├── .npmrc                       # 过渡期 node-linker=hoisted
├── host.js / cordis*.yml / lib/ # 宿主运行时（继续随包发布）
├── config/ locale/ skills/ extensions/ icon.png
├── test/                        # 宿主 node:test（保持入口与位置）
├── scripts/                     # 稳定薄入口 → packages/devtools
├── docs/
├── apps/
│   ├── mobile/                  # 现 app/（private @dsh-mobile/app）
│   └── panel/                   # 现 React/（private @dsh-mobile/panel）
└── packages/
    ├── protocol/                # @dsh-mobile/protocol：常量/codec/E2EE/envelope/路由 manifest/错误码
    ├── remote-engine/           # dsh-remote-engine（独立发布）
    ├── test-fixtures/           # @dsh-mobile/test-fixtures：向量、mock-host、mock routes
    ├── devtools/                # @dsh-mobile/devtools：repoRoot、版本坐标、preflight、parity
    └── credentials/             # dsh-mobile-credentials（过渡后迁移，发布时仍内嵌）
```

过渡期（0–4 周）不搬目录，workspace glob 先覆盖 `app`、`React`、`packages/*`、`dsh-mobile-credentials`；等 CI/锁/协议包稳定后再 `git mv` 到 `apps/*`。

### 2.2 包职责与依赖 DAG

| 包 | 职责 | 允许依赖 |
| --- | --- | --- |
| 根 `dsh-mobile-plugin` | Cordis 装配、`/api/mobile/v1/*`、控制面、relay/MQTT/tailcat/p2p、会话投影、配对、随包扩展/面板产物 | `@dsh-mobile/protocol`（打包或 workspace）、`credentials`（内嵌）；dev: `test-fixtures`、`devtools` |
| `apps/mobile` | Android/iOS 客户端：导航、UI、Keychain/AsyncStorage、outbox、QR/深链、上传下载 | `@dsh-mobile/protocol`；dev: `test-fixtures` |
| `apps/panel` | Vite Web 面板源码，构建输出 `lib/panel/index.html` | 不依赖移动协议；只共享纯常量（如有） |
| `packages/protocol` | 协议 v2 单一真源：常量、bytes、E2EE、envelope、pairing、routes、errors、route policy | 仅 `@noble/ciphers`、`@noble/hashes`；零 Node/RN/DOM |
| `packages/remote-engine` | 远程电脑协议引擎（独立 npm 包） | `@dsh-mobile/protocol`、`ws` |
| `packages/test-fixtures` | 测试向量、mock-host、mock routes、夹具 | `@dsh-mobile/protocol` |
| `packages/devtools` | 路径解析、版本 bump/坐标、preflight、parity、向量生成 | Node 内置；不得被运行时引用 |
| `packages/credentials` | 宿主/中转凭据签发校验 | 无运行时依赖；打包时内嵌到根包 `dsh-mobile-credentials/` |

```text
apps/mobile ──► packages/protocol
     │(dev)
     └──► packages/test-fixtures ──► packages/protocol

root host ──► packages/protocol（或打捆进 lib）
     │(dev)
     ├──► packages/test-fixtures
     ├──► packages/devtools
     └──► packages/credentials（内嵌）

packages/remote-engine ──► packages/protocol, ws
```

**禁止边**：`packages/*` 不得依赖根宿主或 `apps/*`；`apps/mobile` 不得 `../../lib`/`../../test`；`packages/protocol` 不得出现 `node:*`、`Buffer`、`TextEncoder`、`process`、`react`、`react-native`、DOM；面板不得进入移动协议依赖链；跨包只能通过包名，不能用相对路径跨越包边界。

**共享 vs 不共享**：共享常量/头名/错误码/E2EE/envelope/配对结构/路由清单/选路表/测试向量/mock-host；不共享宿主 handler、App 屏幕/原生模块/outbox、面板 UI、宿主业务 DTO 全量类型（先共享稳定 wire 层，按需增量）。

## 3. 工具链选择

| 方案 | 结论 | 理由 |
| --- | --- | --- |
| pnpm workspace | **采用** | 根与 React 已用 pnpm；`--filter` 足够；锁统一到根 |
| npm workspaces | 不采用 | 已有 pnpm lock；会丢 React/根现有流程 |
| Turborepo | 暂不采用 | 包少；Gradle/签名缓存收益有限；等 CI 时长数据 |
| Nx | 不采用 | 过重；主要复杂度在 Android/Gradle 与宿主运行时 |
| 原生脚本 | **保留根入口** | `npm test` 直接调 `node scripts/run-tests.mjs`，与包管理器解耦 |

关键配置：
- 根 `package.json` 增加 `"packageManager": "pnpm@11.22.0"`（与 `publish.yml` 对齐）与 `engines.node`（建议 `>=24`，与宿主部署一致）；`.nvmrc`。
- `.npmrc` 首期 `node-linker=hoisted`（RN autolinking / Gradle / Metro 看到接近 npm 的扁平 `node_modules`），`pnpm.overrides` 固定 `react`/`react-native` 单版本。
- 合并锁：删 `app/package-lock.json`、`React/pnpm-lock.yaml`，只留根 `pnpm-lock.yaml`（先备份，单独 commit）。
- Metro：`watchFolders` 包含 workspace 根与 `packages/*`；`resolver.nodeModulesPaths` 包含 `apps/mobile/node_modules` 与根 `node_modules`；验证 package exports。
- Jest：`transformIgnorePatterns` 放行 `@dsh-mobile`（或 protocol 走 CJS 构建）；`moduleNameMapper` 避免解析未构建 `dist`。
- 验收四件套：`react-native config` 含全部原生依赖；`react-native bundle` 成功；App Jest/tsc 全绿；Gradle debug/release 构建成功。失败回退：`isolated + public-hoist` 或 app 保持独立 node_modules（最后手段）。

## 4. 共享契约单一真源

### 4.1 `packages/protocol`

```text
packages/protocol/
├── src/{index,constants,bytes,e2ee,envelope,pairing,routes,errors,compat}.ts
├── src/policy/{route-order,route-channels}.ts
└── test/{e2ee,envelope,no-hostbuiltins}.test.ts
```

- 双构建：CJS `dist/cjs/index.cjs`（把 `@noble` 打捆进去，宿主/remote-engine 可直接 `require`，不依赖 `require(esm)`）；ESM `dist/esm/index.js`（外置 `@noble`，供 Vite/Metro）；`dist/types/*.d.ts`；`sideEffects:false`。
- 纯 Uint8Array/DataView 与自有 UTF-8 编解码；禁止 `Buffer`/`node:*`/`TextEncoder`/`process`，用静态测试守住。
- 宿主先保留 `lib/shared/e2ee.js` 等薄 re-export/适配层；旧路径不断，等全量迁移后再删。若 `@noble` 在宿主分块/SSE 性能不达标，允许宿主经内部适配器继续用 `node:crypto`，但接口由 protocol 定义、必须跑同一套向量与跨端测试。
- 路由：`routes.ts` 为 manifest（method/path/auth/since）；宿主注册表与 App `client.ts` 字面量分别对账；`errors.ts` 定义 `ErrorCode`，App 用穷尽映射。
- 向量与 mock-host：迁入 `packages/test-fixtures`（或 protocol/vectors）；`gen:vectors --check` 进 CI；宿主、App、remote-engine 都从同一路径读，不再跨包 `../../test`。
- 不需要短期 OpenAPI/codegen；`as const` manifest + TS 类型 + 契约测试即可。

### 4.2 文档契约

- `docs/mobile-api-contract.md` 保留人类可读契约；新增 `scripts/check-api-contract.mjs` 比对端点/请求头/向量摘要与代码，CI 跑 `--check`。
- `parity.json` 是功能声明唯一清单；`check-parity` 应把"App 当前版本"与"冻结基线 0.5.178"分离，校验 App 四处坐标互相一致，而不是锁死基线版本。
- `README`/`EN-README`/`RU` 加链接与标题结构检查；根新增 `AGENTS.md`（短，只放约束与入口）；新增 `docs/compatibility-matrix.md` 与 `CHANGELOG.md`（由 release notes 生成）。

## 5. App 内部重构方案

### 5.1 本次已执行：PR1 通用纯函数抽取

> 详见本轮交付说明与 `git diff`；原则是"逐字搬移、行为不变、单独 commit 可 revert"。

- 新增 `apps/mobile/src/core/errors.ts`：`errorText(error: unknown): string`（`error instanceof Error ? error.message : String(error)`，与 25 个 screen 的相同实现逐字一致；`TurnOutlineScreen.tsx` 的 ApiError 变体保留本地）。
- 新增 `apps/mobile/src/core/preview.ts`：`safeJson(value: unknown): string` 与 `looksBinary(bytes: Uint8Array, text: string): boolean`（原样保留 0.1 阈值、控制字符区间 `byte < 0x09 || (byte > 0x0d && byte < 0x20) || byte === 0x7f`、NUL 与 `\uFFFD` 判定）。
- 25 个 screen 删除本地 `errorText` 并改为 `import { errorText } from '../core/errors'`：AgentPresets、Artifacts、Channels、Chat、DeviceProfile、Diagnostics、Extensions、Files、ForgeReview、GitPr、Git、HostSettings、Inbox、Jobs、ModelMeta、PluginMarket、Schedules、SessionInfo、Sessions、Skills、Stats、Subagents、Upload、Workspaces、Worktree。
- 附加替换：`safeJson` → Extensions/PluginMarket；`looksBinary` → Extensions/Artifacts/Files（Extensions 合并 import）；新增 `__tests__/errors.test.ts` 与 `__tests__/preview.test.ts`。
- 不改 `formatTime`/`formatBytes`/`decodePreview` 等行为变体，不合并图片选择器/分享逻辑。
- 本次验证：`tsc --noEmit` 通过；eslint 0 error；Jest 44 suites / 404 tests 全通过；parity 76 条通过（60/10/6）。后续重构完成后 App 为 **49 suites / 488 tests**。
- 备注：Jest 默认并行下 `project-writes.integration`/`extension-dev.integration` 偶发固定端口冲突（既有测试基础设施问题，与本次重构无关）；`--runInBand` 全绿，CI 应使用 `--runInBand` 或为 mock-host 分配动态端口。

### 5.2 后续 PR 级顺序

| 步骤 | 内容 | 范围 | 风险/验收 |
| --- | --- | --- | --- |
| PR0 | 基线纳管 | 清 `app/` 产物后入 Git；记录基线 SHA；`local.properties`/真实 keystore/`reverse/` 不入库 | 无代码风险；`git status app` 干净；tsc/Jest/parity 仍绿 |
| PR2 | ChatScreen 纯模型抽取 | 新 `src/screens/chat/chatModel.ts`，搬 `98-444`、`504-621` 纯 helper/类型；`ToolBlock` 留在原处；新增 `chatModel.test.ts` | 低；ChatScreen 6,574 → 约 5,400（P3 后约 4,176） |
| PR3 | Chat 样式 + 第一批叶子 Modal | `chat/styles.ts`（搬 1,648 行样式）；先搬 longEditor/rename/goalEdit/jobs/templates 5 个 Modal（约 286 行），状态仍由父级持有 | 中低；每个 Modal 独立 commit + 模拟器 smoke |
| PR4 | `api/client.ts` 领域拆分试点 | 先拆 `relay` 6 个方法到 `api/domains/relay.ts`，`client.ts` 保留同名薄 wrapper；`ClientRequester` 只暴露 `request<T>`；现有 `relay.integration.test.js` 保护 | 中低；**必须保留 159 个 parity 方法名文本**；试点后再按 plugin-market/schedules/git/forge/sessions/files/host 逐域 |
| PR5 | 其余 helper/Modal 清理 | 第二批 Chat Modal（modelPicker/chatMenu/insight/messageAction/saveBody/process/mention）；Sessions/Files/Extensions 的 Modal 与 helper；`UploadScreen` 的 `dsh.upload-resume.v1` 收回 `storage/uploadResume.ts` | 中；纯搬移先行，行为改动另开 PR |
| PR6 | hooks/状态收拢（可选） | `useDraft`、`useModels`、后续 `useChatStream`；先补 hook/组件测试（是否引入 `@testing-library/react-native` 单独评估） | 中高；不与纯搬移混做；`useChatStream` 等有 reducer/可注入回调后再拆 |
| PR7 | `types/api.ts` 分域 | 拆 `types/api/*.ts` + barrel；纯类型搬移 | 低；单独 PR |
| 暂不做 | `formatTime`/`formatBytes` 统一、图片选择/分享合并、建 `packages/app-core`、把 screens 迁 `features/`、重写 AppContext | — | 行为变体/单消费方/parity 约束；等有第二个运行端或测试保护后再评估 |

**硬约束**：`check-parity.cjs` 检查 `src/screens/<screen>` 存在且导出组件，并对 `src/api/client.ts` 做 `\b方法名\s*\(` 文本匹配（159 个方法名）。任何 screen 路径/导出/方法名/位置变动必须先过 `npm run test:parity`；不要在同一 PR 改门禁行为。

**测试金字塔**：单元层补 `core`/`storage`/`chatModel`/`preview`/`errors`；契约层保留 27 个 mock-host 集成测试；组件/hook 层在引入 RN 测试库后补叶子 Modal 与 `useDraft`；E2E（Detox/Maestro）另立项目，不混入结构搬运。

**已知待修问题（不在结构 PR 顺手改）**：`AppContext` 在 session patch 时重建 `MobileClient`，可能引发 SSE 重连；`UploadScreen` 续传记录不在 `localData` 清理范围；AppContext/SSE 消费无自动化测试；`formatTime`/`formatBytes` 行为变体未统一。

## 6. 质量门禁与 CI 分层

### 6.1 入口盘点

| 入口 | 命令 | 说明 |
| --- | --- | --- |
| 根测试 | `npm test` → `node scripts/run-tests.mjs`（382 个 `test/*.test.cjs` + `lan-direct-e2e.cjs` + `sidecar-facade.cjs`） | 本地并发 4；CI 串行 1；约 2–25 分钟（按规模估算） |
| App 测试 | `cd app && npm test` | 42 suites / 388 tests，约 10s–2min |
| App 类型/检查 | `npm run typecheck`、`npm run lint`、`npm run test:parity` | tsc 0 error；eslint 0 error / 366 warnings；parity <1s |
| React 构建 | `cd React && pnpm run build` | 产物 `lib/panel/index.html` 必须与源码一致 |
| remote-engine | `cd packages/remote-engine && node --test test/*.test.cjs` | 16 pass；无锁、未接入根测试 |
| Gradle | `cd app/android && ./gradlew assembleRelease` | arm64-v8a；冷构建 10–30 分钟（估算） |
| 预检 | `npm run release:check` | 当前 1/11 失败（路径假设） |

### 6.2 PR 快速门禁（新增 `.github/workflows/quality.yml`）

```yaml
name: quality-pr
on: [pull_request, push]
permissions: { contents: read }
jobs:
  plugin-tests:
    runs-on: ubuntu-latest
    timeout-minutes: 25
    steps:
      - uses: actions/checkout@<SHA>
      - uses: pnpm/action-setup@<SHA> { with: { version: 11.22.0 } }
      - uses: actions/setup-node@<SHA> { with: { node-version: '24', cache: pnpm } }
      - run: pnpm install --frozen-lockfile
      - run: node scripts/run-tests.mjs
        env: { DSH_TEST_CONCURRENCY: '2' } # 稳定后再抬 4
  panel-build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<SHA>
      - uses: pnpm/action-setup@<SHA> { with: { version: 11.22.0 } }
      - uses: actions/setup-node@<SHA> { with: { node-version: '24', cache: pnpm } }
      - run: pnpm install --frozen-lockfile
        working-directory: React
      - run: pnpm run build
        working-directory: React
      - run: git diff --exit-code -- lib/panel/index.html
  app-quality: # app/ 入 Git 后启用
    runs-on: ubuntu-latest
    defaults: { run: { working-directory: app } }
    steps:
      - uses: actions/checkout@<SHA>
      - uses: actions/setup-node@<SHA> { with: { node-version: '24', cache: npm, cache-dependency-path: app/package-lock.json } }
      - run: npm ci --include=dev
      - run: npm run typecheck
      - run: npm test -- --runInBand
      - run: npm run lint -- --quiet
      - run: npm run test:parity
  remote-engine:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<SHA>
      - uses: pnpm/action-setup@<SHA> { with: { version: 11.22.0 } }
      - uses: actions/setup-node@<SHA> { with: { node-version: '24', cache: pnpm } }
      - run: pnpm install --frozen-lockfile
      - run: node --test test/*.test.cjs
        working-directory: packages/remote-engine
  contracts:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<SHA>
      - uses: actions/setup-node@<SHA> { with: { node-version: '24' } }
      - run: node scripts/sync-route-policy.mjs --check --strict
      - run: node scripts/sync-author-docs.mjs --check --strict
      - run: node --test scripts/host-range-check.test.mjs
```

要点：动作固定 SHA；所有 job 设 `timeout-minutes`；缓存只缓存包管理器 store（不缓存 `node_modules`）；`sync-*`/契约脚本加 `--strict`，缺源非零退出，禁止静默跳过。根测试若超 10 分钟，按文件分 2–4 shard，e2e/facade 单独 job。

### 6.3 Nightly / Release 门禁

- **Nightly**（`schedule` + `workflow_dispatch`）：完整根测试（并发 1）、`host-range-check`、App Jest/tsc/lint/parity、React 重建比对、`remote-engine` 测试、Android release 构建（Gradle cache）、依赖审计（`pnpm audit`、`npm audit --omit=dev`、`govulncheck`），报告 flaky/耗时基线。
- **Release 门禁**：保留 `publish.yml` 的 OIDC、tag==version、npm CLI ≥11.5.1、`npm test`、`npm pack --dry-run` 关键产物检查；补 `preflight-standalone`（版本/tag/clean/notes/面板重建/sync-route/host-range/pack/SBOM/checksum）；`npm pack` 断言不出现 `apps/`、`packages/`、`test/`、`scripts/`、`reverse/` 前缀。
- **App 发布**：新增 `release-app.yml`（tag `app-v*` 或手动）：四处版本坐标一致、buildNumber 单调、typecheck/Jest/parity、Gradle release（正式 keystore）、`apksigner verify --print-certs`、sha256 + 元数据 manifest 上传 artifact。

## 7. 版本与发布

- **两条版本线隔离**：插件 `dsh-mobile-plugin` 保持 `0.5.x` + `v*` tag；App `dsh-mobile-app` 独立 `0.5.x` + buildNumber，tag `app-v*`；panel 不独立发布、产物随插件；protocol/remote-engine 独立 semver（`protocol-v*`、`remote-engine-v*`）。
- **Changesets 有限采用**：只管理 `packages/protocol`、`packages/remote-engine`（未来 credentials）；插件/App 仍由 `scripts/lib/version-bump.mjs` 唯一写回，避免双版本真源；发布说明由 release notes JSON 汇总生成。
- **版本坐标**：App 四处（`package.json`、`src/version.ts`、`build.gradle`、`project.pbxproj`）+ buildNumber；插件 `package.json`/demo 版本；`check-parity` 的基线版本与当前版本分离；新增坐标一致性测试。
- **兼容矩阵** `docs/compatibility-matrix.md`：`PROTO_VERSION`、protocol 包版本、插件↔App 最低/最高版本、`engines.dsh`、接口引入版本与降级策略；发布预检读取常量校验依赖范围。
- **APK 签名**：release 不再用 `debug.keystore`；keystore/口令放 CI secret 或仓库外 `keystore.properties`；缺失时构建失败；发布前 `apksigner verify --print-certs`，记录证书指纹。APK/AAB/OTA 不入 Git；记录 versionName/versionCode/SHA/ABI/sha256/SBOM；保留回滚包与 `ROLLBACK.md`。
- **`app/` 纳管**：先清 `node_modules`、`android/build`、`android/app/build`、`.gradle`、`local.properties`、`Pods`、`*.apk`/`*.aab`、`.bundle`；`reverse/` 建议加入根 `.gitignore`（984M 逆向产物，不应入库）；`app/docs/screenshots`（25.7M）与 `app/package-lock.json` 需明确决策（建议截图保留、锁文件在迁 pnpm 后删）；分批 `git add`，禁止 `git add -A`；入库后开启分支保护。

## 8. 安全与隐私

1. **Keychain 回退**：`sessionStore.ts` 在 Keychain 失败时回退 AsyncStorage 明文。目标：移除明文落盘，改为加密存储或"明确告警 + 临时会话不落盘"；Keychain 选项加 `WHEN_UNLOCKED_THIS_DEVICE_ONLY`；配对/撤销时三处清理（Keychain/Fallback/内存）加测试。
2. **mock-host 隔离**：默认监听 `127.0.0.1`，需要真机/模拟器联调时显式 `--lan` 并警告；`NODE_ENV=production` 拒绝启动；确保 release bundle 不含 mock-host 字符串；测试使用临时端口/临时凭据库，不读写真实 `~/.dsh`。
3. **测试向量**：`packages/protocol/vectors/e2ee-vectors.json` 由固定输入生成；CI 重生成到临时文件逐字节比对；协议 v2 变更必须同 PR 更新向量、两端实现与文档。
4. **供应链**：Dependabot 扩到 `/app`、`/React`、`/packages/remote-engine`、`/tailcat-host`、actions；RN/原生模块禁止自动合并；冷却期 3–7 天；每周 `audit`、每月 `osv-scanner`、Go `govulncheck`；workflow 动作固定 SHA；CI 用 `npm ci`/`pnpm install --frozen-lockfile`，禁止 `--force`/`--legacy-peer-deps`。
5. **发布密钥**：keystore 离线/CI secret、双人访问；OTA 私钥离线；泄露时先撤销全部授权再轮换凭据/密钥。

## 9. 分阶段路线与验收

### 阶段 0：0–1 周 —— 止血、纳管、统一路径

| 工作 | 验收 | 回滚 |
| --- | --- | --- |
| `app/` 清产物后入 Git；`reverse/` 忽略/归档；`.gitignore` 审计 | `git ls-files app` 只含源码/配置/测试/文档/模板 debug keystore；`git status` 干净 | 单独 commit；保留原目录副本 |
| 根脚本引入 `findRepoRoot()`（找 `pnpm-workspace.yaml`/仓库标记），替换 `PLUGIN/..`、`../app` 假设；修 `sync-route-policy.mjs` 静默跳过；preflight 在单仓布局可运行 | `node scripts/preflight-release.mjs` 在正确布局跑通；`sync-route-policy --check` 缺源显式失败 | 每脚本独立 commit |
| 加 `pnpm-workspace.yaml`、`packageManager`、`.npmrc`(hoisted)；合并三锁为根锁；删嵌套锁 | `pnpm install --frozen-lockfile` 成功；根 `npm test` 绿；App typecheck/Jest 绿；React 重建一致；`react-native config` 正常；Gradle debug 构建成功 | 回退 workspace commit，恢复 `app/package-lock.json` 与 `React/pnpm-lock.yaml` |

### 阶段 1：1–4 周 —— `packages/protocol` + `test-fixtures`

- 建 protocol（bytes/e2ee/envelope/constants/pairing/routes/errors/policy）；双构建；静态纯度守卫。
- 宿主/App/remote-engine 改从 protocol 导入，旧文件保留 re-export 薄层；修 `route-channels`/`route-order` 漂移；`rg` 仅 protocol 一份 E2EE。
- 向量与 mock-host 迁入 test-fixtures；App 去掉 `../../test`/`../../lib` 引用；`gen:vectors --check` 进 CI。
- 契约测试：路由 manifest ↔ 宿主注册表 ↔ App `client.ts` 路径；错误码穷尽。
- 验收：protocol 单测/向量全绿；宿主 `npm test`、App Jest/typecheck、remote-engine `node --test` 全绿；Metro bundle 成功；改一条路由能让契约测试报出未同步一侧。

### 阶段 2：1–3 个月 —— 目录归位、发布统一

- `app`→`apps/mobile`、`React`→`apps/panel`；更新 Vite `outDir`、Metro `watchFolders`、version-bump 坐标、parity/preflight/devtools 路径；根命令保留同名入口。
- `scripts/` 可复用逻辑收敛到 `packages/devtools`；preflight 拆 `check` / `release:check --plugin|--app|--remote-engine`；加 App/remote-engine/面板 CI。
- Changesets 接入 protocol/remote-engine；tag 命名空间；兼容矩阵；release 签名与制品 manifest。
- 验收：所有根命令与 CI job 在新路径通过；面板重建一致；`pnpm pack` 不含 `apps/`/`packages/`/`test/`/`scripts/`；App release 用非 debug keystore 签出；preflight 连续两次通过。

### 阶段 3：3–6 个月 —— 治理与可选深化

- 全链路契约 CI；nightly 稳定；发版节奏化；文档/向量/截图自动校验。
- 评估是否公开发布 `@dsh-mobile/protocol`、remote-engine 发布 workflow；评估宿主迁 `packages/host`（期权）与 Turborepo（以 CI 数据触发）。
- 协议 v3 变更预案、密钥轮换/回滚演练、一次完整 dry-run 发版。
- 验收：PR 全绿门；漂移在合并前被拦；dry-run 发版与回滚演练成功。

## 10. 必须保留的不变量（CI 清单）

1. 根命令兼容：`npm test` 仍覆盖宿主 `test/*.test.cjs` + e2e/facade。
2. 发布包边界：`dsh-mobile-plugin` 的 `npm pack` 不含 `apps/`、`packages/` 源码、`test/`、`scripts/`、`node_modules/`、`reverse/`；`lib/panel/index.html`、`dsh-mobile-credentials/lib/credentials.js`、locale、icon 在包内。
3. 面板产物同源：`lib/panel/index.html` 与当前 `React/src` 重建一致。
4. 协议唯一真源：E2EE/codec/envelope/route policy 只有 `packages/protocol` 一份；其他包只允许薄 re-export。
5. 跨端等价：宿主/App/remote-engine 跑同一份向量；`--check` 无 diff。
6. 跨包不越界：无 `../../lib`、`../../test`、`../../../dsh-mobile-credentials` 等（内嵌凭据过渡期白名单）。
7. 依赖 DAG 无环：`packages/*` 不依赖根宿主或 `apps/*`。
8. 路由/错误码对账：宿主注册表、protocol manifest、App 客户端路径一致；App 对 `ErrorCode` 穷尽映射。
9. 运行时纯度：protocol 源码无 `node:*`、`Buffer`、`TextEncoder`、`process`、RN/DOM import；Hermes/Jest/Metro 三路验证。
10. 版本坐标一致：插件版本、App 四坐标 + buildNumber、protocol wire 版本、兼容矩阵常量一致；插件/App tag 隔离。
11. 签名与产物：release 不得用 debug keystore；APK/OTA 不入库；发布 manifest 记录版本/构建号/sha256/证书指纹。
12. 契约检查 fail-closed：缺源不允许静默跳过，只允许显式环境变量声明的独立检出跳过并在输出标注。

## 11. 维护节奏与责任

| 节奏 | 责任角色 | 检查表 |
| --- | --- | --- |
| 每次 PR | 提交者 + 评审人 | 测试/文档/parity/截图勾选；CI 快速门禁全绿；未改生成物或已重建；不夹带 `node_modules`/`reverse`/keystore |
| 每周 | 插件维护者 | Dependabot 处理（3 工作日）；audit/alerts；nightly 绿；flaky 记录；面板一致性；issue/安全报告（SECURITY.md 1–2 工作日） |
| 每月 | 发布负责人 | 补丁/小版本窗口；`host-range-check`；完整 preflight；APK release + 真机冒烟；parity/doc 漂移；lint warning 预算；SBOM/checksum 抽样；CHANGELOG |
| 每季 | 项目 + 安全负责人 | RN minor 评估/执行；原生模块 major 审查；Node/Java/SDK/Gradle/Go 升级；兼容矩阵复核；密钥轮换/撤销演练；许可证审查；备份恢复与回滚演练 |
| 每次发布 | 发布负责人 + 第二人 | `bump-version`（插件/App 各自坐标）；release notes 十门语言 + stamp；preflight；tag==version；registry 核对；sha256/SBOM 上传；保留回滚包 |
| 安全事件 | 安全负责人 | CVE 高危 ≤7 天补丁；凭据泄露先撤销全部授权再轮换；签名密钥疑似泄露停止发布、换密钥、公告并评估撤销旧包 |

## 12. 本轮执行与未执行（2026-12-19 更新）

### 已执行
- **阶段 0**：`app/` 清产物后纳入 Git（基线 commit `07a7b3fe`，331 文件/29M）；根 `.gitignore` 忽略 `/reverse/`、`*.apk`/`*.aab`，`apps/mobile/.gitignore` 忽略 `keystore.properties`/`.bundle/`；新增 `AGENTS.md`、`CONTRIBUTING.md`。
- **路径与预检**：`packages/devtools` 收拢 `findRepoRoot/repoPaths` 与版本抬升（`scripts/lib/*` 保留薄 re-export）；修 `preflight-release.mjs`、`bump-version.mjs`、`sync-route-policy.mjs`、`sync-author-docs.mjs`（`--strict` 缺源非零）；新增 `preflight-standalone.mjs`；补 `docs/plugin-release-notes.md` 与 `0.5.197.json`；根测试路径适配单仓/`apps/mobile`。
- **Workspace 与 CI**：`pnpm-workspace.yaml`（`apps/*`、`packages/*`、`dsh-mobile-credentials`，`nodeLinker: hoisted`）、`.npmrc`、根 `packageManager: pnpm@11.22.0`、单一根 `pnpm-lock.yaml`（8 个 importer）；删除 `apps/mobile/package-lock.json` 与 `apps/panel/pnpm-lock.yaml`；根 `pnpm install --frozen-lockfile` 与 App/面板/Gradle 配置验证通过；新增 `quality.yml`、`nightly.yml`，扩展 Dependabot 与 `check-docs`/`check-api-contract`/`check-vectors`；`docs/mobile-api-contract.md` 224 条端点与宿主对账 0 漂移。
- **安全与发布**：`mock-host` 默认 `127.0.0.1`（`--lan`/`--host` 显式开放）；`sessionStore` 去掉 Keychain 失败时 AsyncStorage 明文回退；`uploadResume` 收回 storage 并纳入 `localData` 清理；release 签名改为 `keystore.properties`/`DSH_RELEASE_*` 外部配置，拒绝 debug keystore（本地 release APK 用非 debug 证书构建并 `apksigner` 验签通过）；`check-parity` 分离当前版本坐标与历史基线；新增兼容矩阵与回滚文档。
- **协议与共享包**：`packages/protocol`（常量、错误码快照、路由 path/auth 快照、选路策略真源、**E2EE/bytes/pairing 真源与跨端向量**；`sync-route-policy` 与 `sync-protocol-e2ee` 同步宿主/remote-engine）、`packages/test-fixtures`（mock-host + 21 个 mock-routes，App 集成测试路径已切换，fixtures 直接 require 协议 E2EE）、`packages/devtools`；`packages/remote-engine` 共享副本与宿主逐字节一致、补跨包契约测试 25 条。
- **目录与发布治理**：`app/` → `apps/mobile/`、`React/` → `apps/panel/`；Vite/Metro/Jest/Gradle/CI/脚本/文档/test 路径更新；Gradle `settings.gradle`/`build.gradle` 适配根 hoisted `node_modules` 与 `hermes-compiler`；Changesets 配置（仅 `@dsh-mobile/protocol`、`dsh-remote-engine`），新增 `release-app.yml`、`release-packages.yml`，`publish.yml` tag 防呆。
- **App 内部重构**：PR1（`core/errors.ts`、`core/preview.ts`）、PR2（`chat/chatModel.ts`，ChatScreen 6,571→6,153）、PR3（`chat/styles.ts` + 5 个叶子 Modal，ChatScreen→4,277）、PR4（`api/domains/relay.ts` + 6 个同名 wrapper）、PR5（`screens/components/*`：NoticeBox/DetailField/FileEntryRow/FileCrumbBar + 3 组 helper，四屏共 -733 行；ChatScreen 全部 12 个 Modal 已抽到 `chat/modals/*`，ChatScreen→3,116 行）、PR6（抽 `chat/useSessionDraft.ts`，其余 hooks 可选项）、PR7（`types/api/*` 20 个域模块 + barrel，269 个导出名不变）。
- **验证**：App typecheck/ESLint 0 error/Jest **49 suites / 488 tests**/parity 76 条全通过；根 `npm run quality` 通过；root 全量测试 4224 项（4208 通过 / 0 失败 / 16 跳过；已安装 `zip` 并修复 `reload-dev-scope` 的 `DSH_PROFILE` 隔离）；remote-engine 25/25、protocol 23/23、devtools 3/3；Android release 构建成功并经 `apksigner` 验证 CN=DSH Mobile Release。

### 状态与后续可选深化（2026-12-19 收尾）

1. **E2EE/配对/向量单源已迁入协议包**：`packages/protocol/src/{bytes,e2ee,runtime,pairing}.js` 为真源（@noble 实现，Node 返回 Buffer、Hermes 返回 Uint8Array），`packages/protocol/vectors/e2ee-vectors.json` 为跨端向量；`lib/shared/e2ee.js`、`packages/remote-engine/shared/e2ee.cjs` 为同源生成物（`sync-protocol-e2ee.mjs --check --strict` + `e2ee-protocol-sync.test.cjs` 守卫）；移动端旧 `e2ee-pair.js` 已随配对/E2EE 相容面删除；App `core/e2ee.ts`、`bytes.ts`、`pairing.ts` 薄消费 `@dsh-mobile/protocol`；test-fixtures 直接消费协议实现。宿主 `lib/shared/e2ee-request.js` 与 App `core/envelope.ts` 已随移动端旧配对/E2EE 信封删除；共享 canonical/AAD 原语仍由 remote computer / mirror 消费。
2. **协议 manifest/错误码**：`packages/protocol/src/errors.d.ts` 已提供 `ErrorCode` 联合声明，`routes.d.ts` 提供路由类型；路由 manifest 目前记录 `path`+`auth`（宿主路由注册器不显式声明 HTTP method/`since`，DTO 属于业务层不共享），后续若宿主路由显式化 method 再补。宿主/App 已消费 E2EE/bytes/pairing/选路策略，其余常量/路由/错误码仍按现有薄入口保留。
3. **App 重构**：PR1–PR5、PR7 完成；ChatScreen 全部 12 个 Modal、Files/Extensions/PluginMarket 叶子组件与 helper 已抽出，ChatScreen 6,571→3,116 行；PR6 已抽 `useSessionDraft`，`useModels`/`useChatStream` 等属于可选后续（计划明确标注可选，需先引入 RN hook/组件测试设施）。各屏强耦合业务 Modal 按低风险原则保留。
4. **发布流水线**：`release-app.yml`/`release-packages.yml` 已落地，真实 secrets/runner 验收需维护者在 GitHub 配置 4 个 `ANDROID_RELEASE_*` secrets 后用 tag/workflow_dispatch 执行；本地已验证 APK release 构建与 `apksigner` 证书（CN=DSH Mobile Release）、`publish.yml` OIDC 未执行。
5. **根测试环境**：已安装系统 `zip` 并修复 `reload-dev-scope` 的 `DSH_PROFILE` 隔离；根全量 `node scripts/run-tests.mjs` 为 4224 项 / 4208 通过 / 0 失败 / 16 跳过，CI runner 仍应保证 `zip` 可用。

## 13. App 产品范围收敛（2026-12-19 决策，方案 B 已落地，旧代码仍在裁剪）

> 权威范围文档：[docs/app-scope.md](app-scope.md)。本节只记录决策、当前代码事实与下一步；不要把它当成已完成的功能删除。

### 已砍掉

- 账号、订阅/试用、赞助/支付
- 配对链接/深链与配对握手、相机/相册扫码、E2EE v2（HKDF/AES-GCM/HMAC、信封、设备凭据）、已配对宿主切换与添加另一台宿主
- Git 分支显示/Git 面板/写操作/分支切换/AI 提交信息/PR 检查评审评论合并/冲突/Worktree
- 技能目录与编辑/回收站、插件市场、扩展目录、WebView 桥；按同一原则也移除扩展开发包（`/extension/dev/*`）
- 语音输入、转写、朗读、语音消息、端侧模型
- 随 Tailscale 接入简化的 P2P/MQTT/Tailcat/LAN 发现与网络调度原生模块

手机端本机 Agent（本地模型、渠道、学习/备份）不属于已砍项：用户明确手机也要用 DSH，但当前先不做，作为暂缓项保留。

调整后保留 60 条：已实现 57、部分实现 3、未实现 0；逐条范围见 `docs/app-scope.md`。

### 连接与认证的当前事实

- 宿主侧内置 Tailscale 节点已落地（`lib/tailscale/`、`tailcat-host/`；面板 Tailscale 线路填 auth key，节点名 `dsh-<hostname>`），根 README 明确「手机侧的内置 Tailscale 客户端这一轮还没做」。
- **方案 B 已落地**：Tailscale 落点代理（`lib/tailscale/wiring.cjs`）转发时写入 `x-dsh-via: tailscale` 与进程内随机 `x-dsh-tailscale-token`（`lib/tailscale/trust.cjs`，转发器会覆盖客户端自带副本）；`lib/mobile/auth.js` 只在这两者同时匹配时给出全权 Tailscale 客户端身份，不要求设备凭据/E2EE；`lib/mobile/guarded.js` 对这条通道跳过 E2EE 信封。远程直连伪造 `x-dsh-via` 无进程内 token 仍为 401。
- App 新增 `ConnectScreen` 与 `MobileClient` 的 `authMode: 'tailscale'` 明文分支（JSON/文件/v3 二进制分片/SSE 明文）；`PairScreen` 已删除，设置页移除「添加另一台宿主」，引导页改为 Tailscale 连接。App `core/e2ee.ts`、`core/pairing.ts`、`core/envelope.ts`、`pairWithInvite` 与宿主旧 `/pair`/E2EE 路由已在 2026-12-19 删除。
- 安全边界：tailnet 成员身份 = 宿主全权移动客户端，仅适合个人 tailnet。手机侧内置 Tailscale 客户端仍未实现（需系统 Tailscale 客户端）。

### 验证（2026-12-19）

- 根 `npm run quality`：通过
- 根 `node scripts/run-tests.mjs`：4229 / 4213 通过 / 0 失败 / 16 跳过
- App typecheck 通过；Jest 50 suites / 490 tests 通过
- Android release x86_64 APK 在官方 emulator `story-34` 安装启动到引导页（仅启动验证）

### 下一步

1. App 剩余 `pairWithInvite`/E2EE 信封依赖与旧测试路径、宿主旧 `/pair` 兼容路由均已删除；剩余仅面板控制面配对二维码 API 的去留评估。
2. 按范围文档删除已砍的 Git/Forge/Worktree、技能/插件市场/扩展、语音屏幕与 API 方法，并同步 `parity.json` 状态/证据与摘要。
3. 手机端内置 Tailscale 客户端是否实现，作为独立后续项。

## 14. Monorepo 优化（2026-12-19，已执行）

子代理用 `monorepo-management` 与 `monorepo-env` 两个 skill 做了只读审计，本轮采纳并落地：

- App 删除 7 个已砍屏幕（Git/ForgeReview/GitPr/Worktree/Skills/Extensions/PluginMarket）及导航/设置/会话信息/工作区入口；`parity.json` 同步为 76 条：52 已实现 / 8 部分 / 16 未实现。
- 删除 QR 扫码解码与 `jpeg-js`/`jsqr`/`upng-js`，并移除 App 未使用的 `@noble/ciphers`；锁文件已更新。
- 根 `package.json` 新增 `test:packages`、`test:app`、`test:scripts`、`verify`、`panel:build`、`release:check:standalone`；`quality` 纳入 `test:scripts`；根脚本改从 `@dsh-mobile/devtools/*` 导入。
- CI `quality.yml` 新增共享包测试 job（protocol/devtools），App Jest 由 `--runInBand` 改为 `--maxWorkers=50%`（26 个集成测试已动态端口，本地连跑 3 次通过）。
- `skills/skill-authoring/` 迁到 `config/agent-presets/standard/skills/skill-authoring/`，根 `package.json` 去掉顶层 `skills/**`；`.gitignore` 增加 `/.dsh/`；`AGENTS.md`、README 仓库地图、`scripts/README.md` 同步。

第二轮（多子代理并行）完成：

- App 清理：删除已砍域（Git/Forge/Worktree/技能/扩展/插件市场/插件自更新）的 API 方法、类型、集成测试与 mock-routes；删除 App 侧 `core/e2ee.ts`、`core/pairing.ts`、`core/envelope.ts`、`pairWithInvite`、旧 E2EE/配对测试与 `UpdateScreen`；`MobileClient` 统一为 Tailscale 明文 JSON/文件/v3 分片/SSE；`MobileSession` 简化。`packages/test-fixtures/mock-host.cjs` 增加 `--plain`/`--tailscale`（或 `DSH_MOCK_PLAIN=1`）明文模式，保留的 20 个集成测试全部改用 `tailscaleSession` + plain mock-host。
- `@dsh-mobile/protocol` 增加 `./contracts`（零加密依赖：constants/errors/routes/bytes）与 `./legacy`（E2EE/pairing/runtime）导出面，旧子路径兼容；新增严格 `tsconfig.json` 与 `typecheck`，为 policy TS 补类型；protocol 测试 26 通过、typecheck 通过。
- 路由表与 DTO：`scripts/sync-route-table.mjs` 从宿主 `lib/routes/mobile-api.js` 生成 `packages/protocol/src/routes.js`（225 条 path/auth），`--check --strict` 纳入 `quality`；`check-api-contract.mjs` 改为宿主⇄协议⇄App⇄文档对账。App 的 14 个 API wire 域 DTO 全量迁到 `packages/protocol/src/contracts/api/`，App 类型文件改为 re-export（仅 `types` 导入，不加载 legacy 加密）；App 重新声明 `@dsh-mobile/protocol` workspace 依赖。
- CI：`quality.yml` 增加原生 `git diff` 路径过滤与 2 分片 matrix；`nightly.yml` 通过 `workflow_call` 复用 quality，移除重复 job；`scripts/run-tests.mjs` 支持 `--shard <i/n>`，两片合计 384 文件 / 4229 tests 与全量一致。
- 根 `test/mobile-routes.test.cjs` 的扩展目录对账改为断言 App 不再声明该路径（宿主兼容路由仍在）。

第三轮（旧兼容删除）完成：

- 宿主移动端旧配对/E2EE：删除 `/pair`、`/__lan_pair`、device-credential/*、paired-devices/*、sync/*、relay/pairing-code、`lib/mobile/pairing.js`、`lib/shared/e2ee-{pair,request,chunks,plain}.js`、宿主 voice 业务与路由；`auth/guarded` 收口为 Tailscale-only，移动数据面全部明文；保留 `lib/shared/e2ee.js` 仅服务 remote computer/mirror。
- 面板与中转控制面：删除 PairingCard/二维码/配对策略/配对检查、`lib/relay/pairing-*`、`lib/cli/pair.cjs` 二维码输出、panel voice 页；重建 `lib/panel/index.html`。
- LAN/snapshot/mock：lan-proxy 仅保留 health + remote computer pair/tunnel；snapshot-auth 改 Tailscale-only；删除 activity 旧设备交互、mock-host 旧协议 v2 配对/E2EE 分支；协议 `pairing.js` 删除。
- 路由表 208 条（guarded 206 / anonymous 2），文档/契约/生成器同步；根测试 3849 项。

**明确暂不做/后续**：Turborepo/Nx（8 个 importer、无 TS 构建图，收益不足）；OpenAPI/Zod/codegen（当前类型 re-export 已够用）。

验证（2026-12-20 第三轮后）：`pnpm run quality` 通过；`pnpm run test:app` 通过（Jest 40 suites / 409 tests，parity 76 条：49/9/18）；根 `node scripts/run-tests.mjs`：3849 项 / 3844 通过 / 0 失败 / 5 跳过；`pnpm run test:packages` 通过。
