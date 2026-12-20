# 页面优化需求变更文档 v2：@xirizhi/dsh-credentials-vaultwarden

- 日期：2026-12-18
- 状态：**已按 Lead 裁决实现，待用户验收**（2026-12-19）
- 关联文档：[requirements-change-2026-12-18.md](./requirements-change-2026-12-18.md)、[Lead 裁决](./requirements-change-page-lead-decisions-2026-12-18.md)
- 实现与验证记录见文末 §11；与本文件待确认项冲突时以 Lead 裁决为准。
- 范围：只记录页面、管理功能、数据呈现与 Host API 的需求/设计契约；不涉及实现代码。

## 0. 结论摘要

1. 新增**独立页面**，入口方式参照 `dsh-horon`：左侧 `sidebar.panellist` 菜单项 + `main` 同 key 的页面组件；不是只在 Settings 里加一个小节。
2. 页面明确分为两类：
   - **凭证**：用户可管理的 `key / value / description`；
   - **插件私有状态**：DSH 内部 records（browser-session、OAuth、device 等），由插件维护。
3. **建议假设（待用户确认）**：用户凭证数据只有三个字段：`key`、`value`、`description`；“类型划分”指页面上的“凭证 / 插件私有状态”分类，不是每个凭证的第四个 `type` 字段。
4. 本迭代建议做：独立页面 + 凭证增删改查/复制/显示隐藏 + 私有状态只读查看 + Host 管理 API + 用户凭证的通用 Vaultwarden 存储映射与迁移。
5. 私有状态在本迭代**默认只读**（是否允许删除/编辑见 Q2）；Vaultwarden 中私有状态的旧命名/格式迁移建议放到后续阶段（见 §6.5）。

## 1. 背景、目标与范围

### 1.1 背景

当前插件只注册 Settings 的一个 `settings.section`（`Vaultwarden 凭证`），页面仅显示状态、刷新/重连和只读开关，不能管理凭证。Vaultwarden 后台中当前数据是 DSH 内部映射：

- 文件夹 `DSH`；
- ref → Login item，名称 `DSH ref: <NAME>`，值在 `login.password`；
- record → Secure Note，名称 `DSH record: <key>`，JSON 在隐藏字段 `dsh-payload`；
- 带 `dsh-id` / `dsh-ns` / `dsh-kind` 等内部标记。

用户希望凭证是通用的、可供其他 agent CLI 使用的数据；Vaultwarden 中不应呈现 DSH 强绑定、名称前缀不统一、部分像文本部分像密码的观感。

### 1.2 目标

- 用户能从 DSH 左侧菜单进入独立页面，在一个页面里区分并管理“凭证”和“插件私有状态”。
- 用户凭证采用通用、统一、可被其他 agent CLI 按约定读取的形态。
- 页面观感与 DSH 其他插件/设置页一致，浅色/深色主题、窄屏和键盘操作都可用。

### 1.3 本迭代范围（In Scope）

- 独立页面入口（`sidebar.panellist` + `main`）和页面布局。
- 用户凭证：列表、搜索、查看、显示/隐藏 value、复制、新增、编辑、删除（软删除）。
- 插件私有状态：列表、详情查看、敏感字段展示策略。
- 页面所需的 Host 路由与 owner 认证边界。
- 用户凭证的 Vaultwarden 存储映射调整（去 DSH 可见前缀、统一文本、key/value/description）及旧 ref 数据的迁移方案。
- 与现有 `CredentialProvider` 9 个方法/ref/record 语义的兼容性说明。

### 1.4 非目标（Out of Scope）

- 不改变 DSH `CredentialProvider` seam 的 9 个方法签名与语义。
- 不增加 keyring、交互解锁、自动锁定或 API key 登录（仍沿用原配置模型与明文密码取舍）。
- 不改变 Vaultwarden 软删除、冲突重试、legacy 只读迁移等现有安全/并发行为。
- 本迭代不提供其他 agent CLI 的专用客户端/CLI，也不承诺跨 CLI 的写入协议（见 Q4/Q10）。
- 不把插件私有状态改成用户可自由编辑的普通凭证（建议只读，待确认）。

### 1.5 两类对象的定义

| 维度 | 凭证（用户凭证） | 插件私有状态 |
| --- | --- | --- |
| 面向谁 | 用户维护，也可给其他 agent CLI 使用 | DSH 插件自己维护 |
| 数据形态 | `key`、`value`、`description`（建议三字段） | DSH record：`<scope>/<id>` + `kind`（`api-key` / `grant`）+ 内部 payload |
| 典型内容 | API key、token、其他文本凭证 | `client-connection/browser-session`、OAuth grant、DeepSeek 设备凭据等 |
| 页面操作 | 列表、搜索、新增、查看、编辑、复制、删除 | 列表、详情查看（建议只读；是否可删/改待确认） |
| Vaultwarden 可见性 | 通用、无 DSH 前缀、统一文本 | 仍是插件内部映射；去 DSH 前缀/改名的迁移建议后续做 |
| DSH seam | 对应 ref（key 满足 ref 规则时）；也可是仅页面管理的通用 key | 对应 record 的 5 个方法 |

## 2. 页面入口与信息架构

### 2.1 入口与菜单

- 新增 `sidebar.panellist` 注册：
  - `id` 建议 `credentials-vaultwarden`（或 `dsh-credentials-vaultwarden`，实现时与现有 id 统一）；
  - 菜单文案：中文「凭证库」，英文「Credential vault」；
  - 使用插件已有图标或简洁的单色 SVG 图标，遵循宿主图标尺寸与颜色 token。
- 新增 `main` 面板注册，使用同一个 `key`，渲染原生 React 页面组件（**不使用 iframe**；dsh-horon 的 iframe 是其外部 Web 应用所需，本插件页面应遵循 DSH UI 规范，直接使用 React 与主题 token）。
- **2026-12-19 用户确认：Settings 中不再注册 `settings.section`（移除「Vaultwarden 凭证」菜单/区块）**；原状态区的连接状态、服务器/账号、上次同步、counts、legacy、刷新/重连、只读开关全部集中到独立页面右上角的「连接设置」弹窗，不在 Settings 留任何入口。

### 2.2 页面整体布局

建议桌面端结构（全高、可滚动，最大内容宽度约 1040px，左右留白 24px）：

1. **页头**：标题「凭证库」、一句说明「管理可共享给 agent CLI 的凭证，以及 DSH 插件私有状态」；右侧为连接状态徽标、刷新/重连按钮。
2. **连接/只读提示条**（按需出现）：
   - 未配置：提示在 profile 中配置 `serverUrl` / `account` / `password`，管理写操作禁用；
   - 连接中/降级/错误：显示状态与最近错误码，提供重试；
   - 只读模式：显示「只读模式：仅可查看，无法新增/修改/删除」。
3. **标签页/分段导航**：
   - `凭证`（数量）
   - `插件私有状态`（数量）
   - 默认选中「凭证」；使用 `role="tablist"` / `role="tab"` / `role="tabpanel"`，支持左右方向键切换。
4. **凭证页**：
   - 工具栏：搜索框、刷新按钮、主按钮「新增凭证」；
   - 列表（桌面为表格式行，窄屏为卡片）；
   - 无结果/加载/错误状态占据列表区域。
5. **插件私有状态页**：
   - 顶部说明「这些记录由 DSH 插件自动维护，手动修改可能破坏登录或授权」；
   - 列表（key、kind、更新时间/来源说明）；
   - 点击行打开详情面板/弹窗（只读）。
6. **编辑/新增/详情**：使用页面内弹窗（`role="dialog"`、`aria-modal="true"`）或侧滑面板；关闭后回到列表并保持搜索条件。

### 2.3 状态与反馈

| 状态 | 页面表现 |
| --- | --- |
| 加载中 | 页头保留；列表区域显示骨架/「加载中…」，不显示空态 |
| 首次空态 | 列表区域居中显示「还没有凭证」+ 说明 + 「新增凭证」主按钮 |
| 搜索无结果 | 显示「没有匹配的凭证」+「清空搜索」按钮，与首次空态区分 |
| 未配置 | 页面可见但提示先配置 Vaultwarden；只读/写操作禁用并说明原因 |
| 降级/离线 | 顶部警告条；凭证列表可显示缓存（若可用）；写操作禁用并说明「Vaultwarden 不可用」 |
| 只读 | 顶部提示条；新增/编辑/删除按钮禁用或隐藏，并说明原因 |
| 错误 | 页面内错误条/卡片，显示可理解的错误码与「重试」；不得显示密码、token、value |
| 操作成功 | 轻量 toast/提示条；列表自动刷新，保持当前搜索与选中项（删除后清除选中） |
| 冲突 | 提示「该凭证已在其他地方被修改，请刷新后重试」；不自动覆盖，不丢失用户输入（保留表单内容） |

### 2.4 响应式与窄屏

- 断点建议 `max-width: 720px`：
  - 表格行转为纵向卡片：key/description 在上，操作按钮换行或收进「更多」；
  - 工具栏搜索框占满一行，按钮换行；
  - 标签页可横向滚动，不挤压内容；
  - 弹窗变为全屏或底部抽屉，按钮保持可点击高度（≥32px）；
  - 不产生横向页面滚动；长 key/description 使用 `overflow-wrap:anywhere`。
- 页面高度使用宿主 `main` 面板的全高布局，列表区域独立滚动；窄屏下避免固定双栏。

## 3. 凭证管理功能（用户凭证）

### 3.1 数据模型

建议假设（**待确认**，见 Q1）：

```text
凭证 = {
  key: string,          // 索引，唯一
  value: string,        // 值，文本
  description: string   // 描述，可为空
}
```

- **没有每个凭证的 type 字段**；“类型划分”指页面的“凭证 / 插件私有状态”两类。
- `value` 统一按文本处理（可多行，建议上限 64 KiB；是否多行/上限见 Q6）。
- `description` 为可选文本（建议单行，上限 500 字符）。
- `key` 是索引；**建议编辑时 key 不可修改**（重命名通过“新建 + 删除旧项”完成，见 Q4）。
- 当前 DSH ref 是“key 满足 POSIX 环境变量名规则”的凭证子集；DSH 的 `resolve/describe/set/unset` 继续只面向这类 key。其他合法通用 key 可供页面和其他 agent CLI 使用，但不一定作为 DSH ref 暴露（见 §7、Q5）。

### 3.2 列表与搜索

- 列表默认按 key 升序排列（是否按更新时间排序待确认；列表可提供排序，但首版简单按 key）。
- 每行显示：`key`（等宽字体）、`description`（截断，hover/title 显示全文）、`value` 的掩码（如 `••••••••`，不显示长度）、更新时间（若有）、操作。
- **列表接口只返回元数据，不返回 value**；页面不会通过列表拿到明文。
- 搜索：客户端按 key/description 做大小写不敏感的子串过滤；**不搜索 value**（避免通过搜索探测秘密）。输入时即时过滤，无需每次请求 Host。
- 显示总数/过滤结果数；搜索条件在打开/关闭编辑弹窗后保留。

### 3.3 查看、显示/隐藏 value、复制

- 默认 value 显示为掩码；每个凭证有「显示/隐藏」切换，触发显式请求（`credentials/reveal`）才取明文。
- 显示后只保留在组件内存中；切换标签页、关闭详情、刷新列表或页面卸载后重新隐藏并清除。
- 「复制」按钮直接请求该凭证明文后写入剪贴板（`navigator.clipboard`），不要求在屏幕上显示明文；复制成功/失败给出提示。
- 提供「复制 key」和「复制 value」两个操作，图标按钮必须有 `aria-label`。
- 显示/复制属于读取操作；只读模式是否允许显示/复制见 Q8（建议只读仍允许查看/复制，或按用户确认收紧）。

### 3.4 新增凭证

- 入口：工具栏「新增凭证」。
- 表单字段：
  - `key`（必填，单行，等宽字体）；
  - `value`（必填，文本域，可多行）；
  - `description`（可选，单行）。
- 提交前校验：
  - key 非空、无首尾空白（建议 trim 后使用）、不含控制字符/斜杠（具体允许字符见 Q5）；
  - key 唯一（大小写敏感与否见 Q5）；重复时阻止提交并提示「该 key 已存在」；
  - value 非空（至少 1 个字符；是否允许空白字符串见 Q6）；
  - description 超长/非法字符提示。
- 提交时按钮进入 busy 状态，防止重复提交；成功后关闭弹窗、清空表单、刷新列表并定位/高亮新 key。
- 失败时保留表单内容并显示具体错误；`readOnly` 或 Vaultwarden 不可用时在提交前/后给出明确提示。

### 3.5 编辑凭证

- 点击行/「编辑」打开弹窗，加载当前 `key`、`description`；value 默认掩码，只有点击「显示」或「替换」才获取/输入新值。
- 建议：**key 不可编辑**（显示为只读文本）；可修改 `value` 与 `description`。
- 保存时只提交有变化的字段（或全量提交，由实现决定，但空值语义需明确：不能把空 value 当成删除；清空 value 应被拒绝）。
- 保存成功后刷新列表并显示成功提示；遇到 Vaultwarden revision 冲突，保留表单内容并提示刷新重试（不自动覆盖）。
- 取消/关闭弹窗时丢弃未保存的 value 明文。

### 3.6 删除凭证

- 操作列「删除」；必须先弹出确认对话框，显示将被删除的 key，并说明「这是软删除，可在 Vaultwarden 回收站恢复；不会修改旧 `.credentials.yaml`」。
- 确认后调用 Host 删除接口；只允许调用 Vaultwarden 软删除（`PUT /api/ciphers/{id}/delete`），不得永久删除。
- 删除成功后从列表移除并提示；删除失败保持列表与提示错误；只读模式下删除按钮不可用。
- 如果该 key 是 DSH ref，删除后应发出对应的 `credentials/reference-updated` 事件，让 DSH 消费者重新解析（与 `unset` 语义一致）。

### 3.7 校验、重复、冲突、只读的统一规则

- **服务端校验为准**：Client 做即时校验，但 Host 路由必须再次校验并拒绝非法输入。
- **重复 key**：创建时返回 `credential-exists`；不得覆盖已有凭证。编辑不可改 key，因此不会产生重复 key。
- **并发/冲突**：写前重新读取 Vaultwarden 最新 revision；revision 冲突时页面提示刷新后重试，不静默覆盖；最多按现有 provider 的重试策略执行。
- **只读开关**：开启时所有新增/编辑/删除接口返回 `read-only`（在访问 Vaultwarden 前检查）；页面按钮禁用并显示只读提示。
- **错误显示**：只显示稳定错误码和用户可理解的文案，不显示 Vaultwarden 原始响应、token、密码或 value。
- **旧文件**：页面绝不修改/删除 `$DSH_HOME/.credentials.yaml`；legacy 只读迁移规则保持现状。

## 4. 插件私有状态

### 4.1 列表

- 来源：DSH `listRecords()` 的元数据（`key`、`kind`）；可扩展显示 Vaultwarden item 的 `revisionDate` 作为「更新时间」（如果实现能提供；否则显示「未知」）。
- 每行显示：`key`（等宽字体，如 `client-connection/browser-session`）、`kind`（`api-key` / `grant`）、更新时间、操作「查看」。
- 顶部固定说明：**「这些记录由 DSH 插件自动维护；手动编辑/删除可能导致登录、授权或设备状态失效。」**
- 搜索/过滤：可按 key/kind 过滤（可选，建议提供简单搜索）。
- 只读提示：本迭代默认不提供新增；编辑/删除默认不提供（见 Q2）。

### 4.2 详情

- 点击行打开只读详情（弹窗或侧栏）：
  - `key`、`kind`、更新时间；
  - 内容摘要：
    - `api-key`：显示是否存在 `key` 字段、`env` 变量名列表；`key` 与 env 值默认掩码；
    - `grant`：显示 payload 的 JSON 结构/大小，敏感值默认掩码或折叠；
  - 提供「显示原始内容」前必须二次确认并提示「可能包含 token/密钥」；默认不显示明文。
- 不在列表中显示任何 record payload 或 secret。

### 4.3 编辑/删除建议

- **建议本迭代只读**：私有状态由 DSH 插件拥有，修改/删除可能破坏 OAuth、browser-session、device 等内部不变量；用户若需重置，建议后续提供“明确标注的高级操作”（如删除后提示重启/重新登录）。
- 如果用户确认允许删除：只允许软删除，必须有强确认（输入 key 或勾选确认），并在删除后提示受影响的 DSH 功能需要重启/重新登录；不得提供任意 JSON 编辑。
- 如果用户确认允许编辑：仅允许极少数结构化字段（不推荐本迭代），需另立需求；不得修改 `kind`/`key`。

### 4.4 敏感字段展示策略

- 所有 secret 默认掩码；只有用户显式操作才请求/显示；关闭详情即清空明文；不写入 URL、localStorage、日志或错误消息。
- 页面可以显示“是否配置/是否有值/变量名列表”，但列表接口不返回明文。

## 5. 视觉规范

### 5.1 主题与 token

- 全部颜色、字体、圆角、边框使用宿主 `--dsw-*` token（如 `--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1/2`、`--dsw-alias-border-l1/l2/l3`、`--dsw-alias-label-primary/secondary/tertiary`、`--dsw-alias-state-success/warn/error/business-primary`、`--dsw-alias-button-primary-fill/hover`、`--dsw-alias-label-primary-foreground`、`--dsw-alias-interactive-bg-hover`、`--dsw-font-*`、`--dsw-radius-*`）。
- 不使用字面色值（艺术图标除外）；不使用外部 UI 库、CSS 框架或远程字体。
- 样式类统一 `.dsh-cv-*` 前缀；Client 只 `require('react')`，不 import `@deepseek-ai/*` Client 包。
- 适配浅色/深色主题：颜色全部来自 token；在两种主题下都要检查对比度和可读性。

### 5.2 布局、字号、间距

| 元素 | 规范 |
| --- | --- |
| 页面内边距 | 桌面 24px；窄屏 16px；内容最大宽度约 1040px |
| 标题 | 页面标题 16–18px / 600；区块标题 14px / 600；正文 13px；辅助文字 12px；标签/计数 11–12px |
| 行高 | 正文 1.5；说明 1.6 |
| 间距 | 页面区块 16–20px；卡片内 12–14px；按钮组 8px；表单项 6–8px |
| 卡片/表格 | 背景 `bg-layer-1`；边框 `border-l2`；圆角 `--dsw-radius-md/lg`（约 8–10px）；行分隔 `border-l2`；hover 行背景 `interactive-bg-hover` |
| 输入框 | 背景 `bg-base`；边框 `border-l2`；focus 用 `--dsw-focus-ring-*` 或 `--dsw-alias-brand-primary` 外框；错误边框用 `--dsw-alias-state-error-primary` |
| 按钮 | 高度约 30–32px；主按钮用 `button-primary-fill` + `label-primary-foreground`；次按钮透明/`bg-layer-1` + `border-l2`；hover/active 用交互 token；disabled 降透明度且 cursor 不可用 |
| 状态徽标 | 圆角 pill；success/warn/error 用对应 state token + 文字标签，不能只靠颜色 |
| 等宽字体 | key、value、record key 使用 `ui-monospace, SFMono-Regular, Menlo, monospace`（或宿主等宽 token） |
| 图标按钮 | 至少 28×28px 点击区；带 `aria-label` 与 tooltip（hover/focus 可见） |

### 5.3 可访问性与键盘

- 所有交互控件使用原生 `button`、`input`、`textarea`、`select`；可点击图标按钮必须可聚焦且有 `aria-label`。
- 标签页：`role="tablist"`、`role="tab"`、`aria-selected`、`aria-controls`、`role="tabpanel"`；左右方向键切换，Tab 顺序合理。
- 弹窗：`role="dialog"`、`aria-modal="true"`、标题 `aria-labelledby`；打开时聚焦首个输入/关闭按钮，Tab 焦点限制在弹窗内，Escape 关闭（未保存时确认），关闭后焦点回到触发按钮。
- 只读开关使用 `role="switch"` + `aria-checked`；开关旁有文字标签。
- 错误消息用 `role="alert"` 或 `aria-live="polite"`，并与字段用 `aria-describedby` 关联；加载状态用 `aria-busy`。
- 焦点环：`outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))`，不得去掉默认焦点指示。
- 触控目标 ≥ 32px；表格行操作按钮在窄屏不重叠。

### 5.4 响应式

- 见 §2.4；桌面表格 → 窄屏卡片；工具栏、页头、弹窗按钮自适应换行；长文本换行不溢出。

## 6. Host API 契约与 Vaultwarden 存储映射

### 6.1 认证与通用响应

- 所有路由通过 `connection.fetch.register` 注册，沿用 owner 认证栅栏（仅当前 DSH owner 可访问；未认证请求由宿主返回 401，非 owner 403）。
- 响应统一 `{ ok: true, value }` 或 `{ ok: false, error: { code, message } }`；`cache-control: no-store`；错误消息不包含密码、token、value 或 Vaultwarden 原始响应。
- 所有写路由在服务端先检查 `readOnly`，并在写前执行现有并发/冲突策略；不得仅依赖 UI 禁用按钮。
- 路由是固定路径（`connection.fetch.register` 当前按精确 path 注册），参数通过 JSON body 或 query 传递，不使用动态路径参数。

### 6.2 建议路由

| 方法 | 路径 | 作用 | 请求 | 响应（value） |
| --- | --- | --- | --- | --- |
| GET | `/api/credentials-vaultwarden/state` | 现有状态（保留） | — | 状态、计数、同步时间、错误码 |
| GET | `/api/credentials-vaultwarden/credentials` | 凭证元数据列表 | 可选 `?q=` 搜索（或客户端搜索） | `[{ key, description, hasValue, updatedAt? }]`，**无 value** |
| POST | `/api/credentials-vaultwarden/credentials/reveal` | 显式取某凭证明文 | `{ key }` | `{ key, value }` |
| POST | `/api/credentials-vaultwarden/credentials/create` | 新增凭证 | `{ key, value, description }` | 新凭证元数据 |
| POST | `/api/credentials-vaultwarden/credentials/update` | 修改凭证 | `{ key, value?, description? }` | 更新后元数据 |
| POST | `/api/credentials-vaultwarden/credentials/delete` | 软删除凭证 | `{ key }` | `{ deleted: true }` |
| GET | `/api/credentials-vaultwarden/private-records` | 私有状态元数据列表 | — | `[{ key, kind, updatedAt? }]`，无 payload |
| POST | `/api/credentials-vaultwarden/private-records/get` | 私有状态详情（只读） | `{ key }` | 元数据 + 摘要/受控内容；默认掩码 |

- 现有 `POST /api/credentials-vaultwarden/state` 的 `refresh` / `setReadOnly` 动作保留。
- 若列表需要排序/分页，优先客户端排序；凭证数量在个人账号下通常很小；若后续需要分页再加参数（不改变现有接口语义）。
- 是否允许通过 `GET` 查询单个凭证详情、是否提供 `GET` 形式的 reveal，需遵循“敏感值不在 GET/URL 中”原则；建议 reveal 仅用 POST。

### 6.3 错误码（页面可展示的稳定码）

建议使用稳定、可翻译的错误码，至少包括：

- `invalid-request`：请求体/字段格式非法；
- `credential-exists`：key 已存在；
- `credential-not-found`：key 不存在；
- `invalid-key` / `invalid-value` / `invalid-description`：字段校验失败；
- `read-only`：只读模式拒绝写操作；
- `vaultwarden-unavailable`：Vaultwarden 离线/超时；
- `vaultwarden-conflict`：revision 冲突，需刷新重试；
- `vaultwarden-auth-failed`：登录失败（不泄露细节）；
- `private-record-readonly`：尝试修改/删除私有状态（若只读）。

UI 显示映射后的中文/英文文案，同时可折叠显示错误码供排查；不得显示原始异常堆栈。

### 6.4 Vaultwarden 存储映射建议

#### 当前映射（现状）

| 对象 | Vaultwarden 类型 | item 名 | 值/字段 |
| --- | --- | --- | --- |
| ref `NAME` | Login (type 1) | `DSH ref: <NAME>` | `login.password`；隐藏字段 `dsh-id=ref:<NAME>`、`dsh-ns` |
| record `<scope>/<id>` | Secure Note (type 2) | `DSH record: <key>` | 隐藏字段 `dsh-id`、`dsh-ns`、`dsh-kind`、`dsh-payload=<JSON>` |

#### 用户凭证的新映射（建议，待确认）

- **Vaultwarden item 类型**：统一 Secure Note（type 2），避免 Login password 与 Secure Note 混用；
- **item 名**：直接使用 `key`，不加 `DSH` 前缀；
- **用户可见字段**（均为文本自定义字段，`type: 0`）：
  - `value`：值；
  - `description`：描述（可为空）；
  - 加上 item 名 `key`，在数据呈现上正好是 `key / value / description` 三个字段。
- **隐藏标记**：仍需保留一个本插件识别用的隐藏字段/命名空间（例如 `dsh-ns` 或新命名），但不得出现在用户可见字段/名称中；是否保留、是否改名见 Q3。
- **文件夹**：不再强制 `DSH` 文件夹；建议使用通用文件夹（如 `Agent Credentials`）或不用文件夹；具体名称/是否使用文件夹待确认（Q3）。
- **加密**：继续客户端逐项密钥加密（EncString type 2、AES-256-CBC + HMAC-SHA256）；“统一文本”只改变 Vaultwarden 的字段类型与呈现，不改变服务端只存密文。
- **其他 CLI 读取约定**：建议把“item 名 = key，文本字段 `value` / `description`”作为通用约定写入 README/迁移说明；其他 CLI 写出的条目是否自动识别（无隐藏命名空间标记）见 Q4。

#### 私有状态的映射（建议本迭代不动）

- 现有 `record` 的 Secure Note 映射与隐藏字段继续使用，保证 DSH 内部 records 的读写语义和迁移安全。
- 页面通过“插件私有状态”标签展示；其 Vaultwarden item 名中的 `DSH` 前缀/旧字段在后续阶段再评估去留（Q2、§6.5）。

### 6.5 分阶段建议（本迭代 vs 后续）

**本迭代（建议）**

1. 独立页面 + 两个标签页 + 凭证 CRUD/复制/显示隐藏 + 私有状态只读详情。
2. 新 Host 管理 API（§6.2），owner 栅栏，readOnly 与冲突语义复用现有 provider。
3. 用户凭证采用新通用映射（Secure Note + 文本 `value`/`description` + item 名=key；隐藏标记保留），并**自动迁移现有旧 `ref:` items**（6 个 refs；保留值；description 为空或按确认后的默认值）。
4. 私有状态仍按旧 `record` 映射保存；不自动改其 Vaultwarden 名称/字段。

**后续阶段（可另立需求）**

1. 私有状态 item 去 `DSH` 前缀/统一文本/统一文件夹的迁移（需评估 DSH 内部记录兼容性与回滚）。
2. 其他 agent CLI 的无标记条目识别、共享文件夹/命名空间约定、导入导出。
3. key 重命名、批量操作、凭证版本/审计、显示 value 的额外安全策略等。

> 若用户希望本迭代同时完成私有状态存储重命名，则范围会明显扩大，需要单独确认迁移与回滚方案。

## 7. 与现有 9 个 CredentialProvider 方法 / ref / record 语义的关系

**9 个方法不变**：

- Ref：`resolve` / `describe` / `set` / `unset`；
- Record：`readRecord` / `describeRecord` / `listRecords` / `modifyRecord` / `deleteRecord`。

语义保持：

- `resolve` 仍返回存储值（`source: 'file'`）或环境回退；空值视为未配置；`set` 仍拒绝空值；`unset` 仍是软删除且不存在时 no-op；`describe` 仍不返回完整值。
- `set/unset` 对合法 DSH ref 键仍对应新“凭证”模型中的同名凭证；DSH ref 只是用户凭证的一个子集（key 满足 ref 规则）。页面创建/删除这类 key 时，必须与 seam 一致地发出 `credentials/reference-updated`。
- `readRecord` / `describeRecord` / `listRecords` / `modifyRecord` / `deleteRecord` 仍只操作 DSH 私有状态，不操作“凭证”标签页中的用户凭证；私有状态页面只读时不调用写方法。
- 页面新增的列表、reveal、CRUD 接口是插件自己的 Host 管理能力，**不扩展或改变 `CredentialProvider` seam 的 9 个方法**；内部通过同一个 provider/session 访问 Vaultwarden，确保 readOnly、锁、revision 冲突重试、软删除和 legacy 行为一致。
- 事件仍为 `credentials/reference-updated`（ref 变化）与 `credentials/record-updated`（record 变化）；页面上的凭证变更若影响 ref 需触发前者；私有状态只读不触发写事件。

## 8. 验收标准与测试建议

### 8.1 验收标准（Given/When/Then 摘要）

1. **入口**：Given 插件启用，When 打开 DSH 左侧菜单，Then 看到「凭证库」入口；点击后在主区域渲染独立页面（不是 Settings section），Settings 中不再出现插件的设置区块。
2. **凭证列表**：Given 有凭证，When 打开「凭证」标签，Then 看到 key、description、掩码 value、更新时间（若有），列表响应不含明文 value；搜索 key/description 可过滤，且不搜索 value。
3. **新增**：Given 在新增弹窗输入合法 key/value/description，When 提交，Then 凭证出现在列表且 Vaultwarden 中出现通用格式 item（无 `DSH` 前缀、文本字段）；重复 key 被拒绝并显示 `credential-exists`。
4. **编辑/重命名**：Given 编辑已有凭证，When 保存，Then 列表与 Vaultwarden 更新成功；key 不可直接修改（或按 Q4 决定支持重命名）；冲突时保留表单并提示刷新重试。
5. **显示/复制**：Given 凭证默认掩码，When 点击显示/复制，Then 只有显式请求才取明文；关闭后重新掩码；无值进入日志/URL。
6. **删除**：Given 只读关闭，When 确认删除，Then 只调用软删除接口，列表移除并提示；Given 只读开启，Then 删除/新增/编辑按钮禁用且服务端返回 `read-only`。
7. **私有状态**：Given 有 records，When 打开「插件私有状态」，Then 列出 key/kind/更新时间，详情只读且敏感值默认掩码；不存在任意 JSON 编辑/删除入口（除非 Q2 确认允许）。
8. **只读/离线/错误**：Given 只读、未配置或 Vaultwarden 不可用，Then 页面显示对应提示并禁用写操作；错误显示稳定码，不泄露秘密。
9. **视觉与可访问性**：Given 浅色/深色主题，Then 页面仅使用 `--dsw-*` token、无字面色；键盘可完成标签切换、搜索、打开弹窗、保存/取消；焦点可见；窄屏 720px 以下无横向溢出。
10. **兼容性**：Given 旧数据（6 refs + 3 records），When 升级/迁移，Then DSH 的 9 个 seam 方法行为不变，refs/records 仍可读写，legacy 只读迁移规则不变，Vaultwarden 旧 ref 条目迁移成功且无数据丢失。

### 8.2 测试建议

- Host：`http.js` 路由单测（owner 栅栏、未认证 401、参数校验、readOnly、错误码、无秘密响应）；mock Vaultwarden 的 CRUD/迁移/冲突测试。
- Provider 兼容：现有 85 条测试全量通过；新增 `listCredentials`/通用 key 与 ref 映射测试；`set/unset` 事件与页面 CRUD 事件一致性测试。
- Client：沿用 VM 自检方式，验证 slot 注册（`sidebar.panellist` + `main`，且不再注册 `settings.section`）、仅 `require('react')`、无字面颜色、无密码输入/显示泄露、文案中英文键集一致。
- 视觉/交互：在运行中的 DSH Web 页面检查浅色/深色、窄屏、键盘焦点、空态/加载/错误/只读态；若无法浏览器实测，明确报告未验证项。
- 迁移：旧 `ref:`/`record:` 映射的升级测试、重复 key 冲突、失败回滚/幂等；legacy 文件不被修改。

## 9. 待用户确认的问题

- **Q1（三字段假设）**：是否确认用户凭证只有 `key` / `value` / `description` 三个字段；“类型划分”只指“凭证 vs 插件私有状态”的页面分类，不增加每个凭证的 `type` 字段？
- **Q2（私有状态权限与迁移）**：私有状态是否只读？是否允许删除/重置（如 browser-session/OAuth）？私有状态的 Vaultwarden item 命名/字段是否本迭代也去 DSH 前缀并统一文本，还是放到后续阶段？
- **Q3（Vaultwarden 命名与文件夹）**：用户凭证 item 名是否直接用 `key`？是否使用通用文件夹（如 `Agent Credentials`）或不用文件夹？隐藏识别标记是否保留/改名？
- **Q4（key 修改与跨 CLI）**：编辑时 key 是否允许修改（建议不可改，重命名=新建+删旧）？其他 agent CLI 具体如何读取/写入 Vaultwarden；是否要求本插件识别没有隐藏命名空间标记的通用条目？
- **Q5（key 规则）**：key 允许的字符与大小写规则？是否必须兼容 DSH ref 的 POSIX 环境变量名（`[A-Za-z_][A-Za-z0-9_]*`），还是允许更宽（如 `.`、`-`）的通用 key？重复 key 是否区分大小写？
- **Q6（value/description 约束）**：value 是否允许多行、最大长度多少、是否允许空白？description 是否可选、最大长度？空 value 是否禁止（建议禁止）？
- **Q7（页面入口）**：左侧菜单文案用「凭证库」/英文「Credential vault」；**Settings 区块已按用户确认移除**，连接设置在页面内「连接设置」弹窗。
- **Q8（敏感操作）**：是否允许在页面显示/复制明文 value？只读模式下是否允许显示/复制？显示后是否需要自动隐藏（如 30 秒/切换标签页）？
- **Q9（迁移）**：现有 6 个 refs 自动迁移到新凭证格式是否接受？旧 ref 的 description 默认留空还是填固定说明？旧 `.credentials.yaml` 是否继续保持只读不动（建议是）？
- **Q10（其他 CLI 契约）**：其他 agent CLI 的读取约定是否就是“item 名=key，文本字段 value/description”？是否需要本插件提供导出/CLI，或本迭代只保证 Vaultwarden 数据可读？

## 10. 变更记录

- 2026-12-18 v2：基于用户最新要求补充独立页面、凭证/插件私有状态分类、管理功能、视觉规范、Host API 与分阶段存储迁移建议；明确采用“key/value/description 三字段 + 类型划分=页面两类”的建议假设（待确认）。


## 11. 实现与验证记录（2026-12-19）

- 独立页面已实现：`sidebar.panellist`「凭证库」+ 同 key `main` 面板；Settings 中不再注册 `settings.section`，连接设置集中在页面内「连接设置」弹窗；页面含「凭证」「插件私有状态」两个标签页。
- 用户凭证已按三字段模型（`key`/`value`/`description`）落地：`Agent Credentials` 文件夹、Secure Note、item 名=key、文本字段 `value`/`description`、无 `dsh-*` 字段；旧 ref Login 自动迁移（先建新项、成功后再软删除旧项），legacy 首次导入写新格式。
- Host API 已新增：凭证列表/reveal/create/update/delete、私有状态只读列表/摘要详情；owner 栅栏、`cache-control: no-store`、readOnly 先检查、稳定错误码。
- 私有状态本迭代只读（无 payload、无编辑/删除）；Vaultwarden 中仍保留旧 `DSH record:` 映射，去前缀迁移留后续。
- 页面截图：[凭证页](./screenshots/credentials-vault.png)、[连接设置弹窗](./screenshots/credentials-settings.png)、[插件私有状态页](./screenshots/credentials-private.png)。
- 验证：`pnpm run verify:all`、`pnpm run lint:boundaries`、`pnpm run check:dsh-compat` 全部通过（109/109 包内测试）；在临时 DSH profile（0.3.0-rc.1）+ HTTPS mock Vaultwarden 中验证了启动、迁移、路由、凭证 CRUD/reveal、只读、私有状态只读，以及 headless Chrome 下的独立页面渲染。
- 待用户验收/已知限制：未重启本机 DSH 服务；真实 Vaultwarden 写入与私有状态旧命名迁移未在本轮执行；深色/窄屏/键盘未做真实浏览器实测（客户端自检覆盖）。
