# `libs/ui-react` 契约映射（51 项）

来源：`libs/ui/design/ui-spec.json` 是唯一真源；`src/contracts.json` 由脚本按同一顺序生成
（`name` / `class` / `tier` / `status` / `export` / `notes`），**不要手改 `ui-spec.json`**。
`test/contracts.test.ts` 断言两者 51 个键、`class`、`tier` 完全一致，且 ready 项的导出名确实在
`src/components/index.ts` 里。当前统计：**43 ready / 8 planned / 0 deprecated**。

状态图例：**可直接使用（导出名）** = 组件已实现并有行为测试；**待实现** = planned，暂无导出。

## 总表

| 契约 | kit 类 | tier | 状态 | 导出 |
| --- | --- | --- | --- | --- |
| button | `ds-btn` | core | 可直接使用 | `Button` |
| icon-button | `ds-icon-btn` | core | 可直接使用 | `IconButton` |
| toggle-group | `ds-toggle-group` | core | 可直接使用 | `ToggleGroup` |
| link | `ds-link` | core | 可直接使用 | `Link` |
| text-field | `ds-input` | core | 可直接使用 | `Input` |
| textarea | `ds-textarea` | core | 可直接使用 | `Textarea` |
| select | `ds-select` | core | 可直接使用 | `Select` |
| checkbox | `ds-checkbox` | core | 可直接使用 | `Checkbox` |
| radio | `ds-radio` | core | 可直接使用 | `Radio` |
| switch | `ds-switch` | core | 可直接使用 | `Switch` |
| slider | `ds-slider` | core | 待实现 | — |
| segmented-control | `ds-seg` | core | 可直接使用 | `SegmentedControl` |
| form-field | `ds-field` | core | 可直接使用 | `Field` |
| badge | `ds-badge` | core | 可直接使用 | `Badge` |
| chip | `ds-chip` | core | 可直接使用 | `Chip` |
| card | `ds-card` | core | 可直接使用 | `Card` |
| list | `ds-list` | core | 可直接使用 | `List`, `ListRow` |
| sortable-list | `ds-sortable` | optional | 待实现 | — |
| divider | `ds-divider` | core | 可直接使用 | `Divider` |
| tooltip | `ds-tooltip` | core | 可直接使用 | `Tooltip` |
| toast | `ds-toast` | core | 可直接使用 | `Toast` |
| progress | `ds-progress` | core | 可直接使用 | `Progress` |
| skeleton | `ds-skeleton` | core | 可直接使用 | `Skeleton` |
| popover | `ds-popover` | core | 可直接使用 | `Popover` |
| dropdown-menu | `ds-menu` | core | 可直接使用 | `Menu` |
| dialog | `ds-dialog` | core | 可直接使用 | `Dialog`, `ConfirmDialog` |
| tabs | `ds-tabs` | core | 可直接使用 | `Tabs` |
| collapsible | `ds-collapsible` | core | 可直接使用 | `Collapsible` |
| text | `ds-text` | core | 可直接使用 | `Text` |
| combobox | `ds-combobox` | optional | 待实现 | — |
| file-upload | `ds-upload` | optional | 待实现 | — |
| date-picker | `ds-date` | optional | 待实现 | — |
| avatar | `ds-avatar` | optional | 可直接使用 | `Avatar` |
| table | `ds-table` | optional | 可直接使用 | `Table` |
| kbd | `ds-kbd` | optional | 可直接使用 | `Kbd` |
| alert | `ds-alert` | optional | 可直接使用 | `StatusAlert` |
| spinner | `ds-spinner` | optional | 可直接使用 | `Spinner`, `Loading` |
| empty-state | `ds-empty` | optional | 可直接使用 | `EmptyState` |
| context-menu | `ds-context-menu` | optional | 待实现 | — |
| drawer | `ds-drawer` | optional | 可直接使用 | `Drawer` |
| hover-card | `ds-hover-card` | optional | 待实现 | — |
| breadcrumb | `ds-breadcrumb` | optional | 可直接使用 | `Breadcrumb` |
| pagination | `ds-pagination` | optional | 可直接使用 | `Pagination` |
| command-palette | `ds-command` | optional | 待实现 | — |
| stack | `ds-stack` | layout | 可直接使用 | `Stack` |
| row | `ds-row` | layout | 可直接使用 | `Row` |
| grid | `ds-grid` | layout | 可直接使用 | `Grid` |
| split | `ds-split` | layout | 可直接使用 | `Split`, `ListDetail` |
| surface | `ds-surface` | layout | 可直接使用 | `Surface` |
| scroll-area | `ds-scroll` | layout | 可直接使用 | `ScrollArea` |
| spacer | `ds-spacer` | layout | 可直接使用 | `Spacer` |

## ready 组件：props / 用法 / 行为

所有组件都从 `@dsh-harness/ui-react` 导入；除特别说明外，透传对应原生元素的 props。

### 表单与控件

- **`Button`** — `variant?: 'neutral'|'ghost'|'primary'|'danger'`、`size?: 'sm'|'md'`、
  `loading?: boolean`、`disabled`、`icon` / `iconAfter`（装饰性，`aria-hidden`）、
  `block?: boolean`、`type?: 'button'|'submit'|'reset'`（默认 `button`）、
  `modalAutofocus?: boolean`（`data-modal-autofocus`）；`forwardRef<HTMLButtonElement>`。
  行为：`loading` → `disabled` + `aria-busy` + `.is-loading` + `data-loading`，不触发 click。
  用法：`<Button variant="primary" loading={saving} onClick={save}>保存</Button>`。
- **`IconButton`** — 仅图标按钮：`label: string`（必填 `aria-label`）、`icon: ReactNode`、
  `variant?: 'ghost'|'neutral'`、`size?`、`loading?`、`disabled?`、`tooltip?: string | false`
  （默认用 `label` 作为 Tooltip 文案；`false` 关闭提示）、`type?`、`modalAutofocus?`；
  `forwardRef<HTMLButtonElement>`。行为：`loading` 禁用 + `aria-busy` + `.is-loading`（CSS 伪元素
  spinner）。用法：`<IconButton label="设置" icon={<GearIcon />} />`。
- **`ToggleGroup`** — `label`（toolbar 可访问名称）、`options: {value,label,disabled?}[]`、`size?`；
  单选 `value: string; onChange(value)` 或 `multiple: true; value: readonly string[];
  onChange(string[])`。行为：`role="toolbar"` + `aria-pressed` + `is-selected`；单选保留当前项，
  多选数组增删；方向键 **roving focus 只移焦点不改值**，Enter/Space 走原生点击；禁用项跳过。
- **`Link`** — `variant?: 'inline'|'subtle'`、`external?: boolean`（`target="_blank"` +
  `rel="noreferrer noopener"`）；`forwardRef<HTMLAnchorElement>`；透传 `<a>` props。
- **`Input`** — `size?: 'sm'|'md'`、`invalid?: boolean`（`aria-invalid` + `.is-invalid`；
  在 `Field` 内由 Field 注入）、`icon?` / `suffix?`（有其一就渲染 `.ds-input-wrap` 外壳，前缀
  `aria-hidden`）、`wrapClassName?`、`modalAutofocus?`；透传 `<input>` props。`aria-invalid`
  也会从 rest 推导。用法：`<Input value={q} onChange={…} placeholder="搜索" invalid={!!error} />`。
- **`Textarea`** — `invalid?`、`modalAutofocus?`；透传 `<textarea>` props（`.ds-textarea`）。
- **`Select`** — `size?: 'sm'|'md'`、`invalid?`、`options?: {value,label,disabled?}[]`（也可写
  `<option>` children）、`placeholder?: string`（空 value 占位项）、`modalAutofocus?`；透传
  `<select>` props（`.ds-select`）。
- **`Field`** — `label?`、`hint?`、`error?`、`id?`、`required?`、`disabled?`、
  `children: ReactNode | ((aria) => ReactNode)`。行为：给子控件 `cloneElement` 注入 `id` /
  `aria-invalid` / `aria-describedby` / `aria-required`（或把同一份 aria 传给 render prop）；
  出错时 `aria-describedby` **只指向** `-error`（`role="alert"`），否则指向 `-hint`；已有
  `aria-describedby` 会追加在 `-hint` 后；`required` 渲染 `aria-hidden` 星号；容器 `.ds-field`
  加 `is-invalid` + `aria-invalid="true"`。没有 `label` 时控件必须自带 `aria-label`。
  用法：`<Field label="邮箱" error={err} hint="用于登录"><Input value={v} onChange={…} /></Field>`。
- **`Checkbox`** — `checked`、`onChange(next: boolean)`、`label: ReactNode`、`disabled?`、
  `indeterminate?: boolean`（`aria-checked="mixed"` + DOM `indeterminate`）、`modalAutofocus?`、
  `title?`、`id?`、`className?`。原生 `<input type=checkbox>` 包在 `<label class="ds-checkbox">` 里；
  `is-checked` / `is-disabled`。用法：`<Checkbox checked={ok} onChange={setOk} label="同意条款" />`。
- **`Radio`** — `name`、`value`、`checked`、`onChange(value)`、`label`、`disabled?`、`id?`、
  `className?`。原生 `<input type=radio>` 包在 `<label class="ds-radio">`，同 `name` 单选。
- **`Switch`** — `checked`、`onChange(next: boolean)`、`label`（`aria-label`）、`size?`、
  `tone?: 'default'|'ok'`、`disabled?`、`busy?: boolean`、`describedBy?`、`title?`、`id?`、
  `children?`（传了就渲染 `.ds-switch-field` label 外壳 + 文本）。行为：`role="switch"` +
  `aria-checked`；`busy`/`disabled` 都禁用并阻断点击，`busy` 另标 `aria-busy` /
  `aria-disabled`。用法：`<Switch checked={dark} onChange={setDark} label="深色模式" />`。
- **`SegmentedControl`** — `options: {value,label,disabled?,title?}[]`、`value`、`onChange(value)`、
  `label`、`size?`、`panelId?: (value)=>string`。行为同 Tabs：`role=tablist/tab`、
  `aria-selected`、roving `tabIndex`、方向键自动激活并跳过禁用；`panelId` 提供时设 tab id 与
  `aria-controls`；reduced-motion 时不做平滑滚动。
- **`Filter`** — `label`（`role="search"` 可访问名称）、`children`、`actions?`、`className?`。
  组合件（套 `.ds-filter`），不是 51 项契约之一。

### 浮层与反馈

- **`Dialog`** — `open`、`onClose`、`title: string`、`description?`、`size?: 'sm'|'md'|'lg'|'xl'|'2xl'|'3xl'`、
  `closeLabel?`（默认「关闭」）、`showClose?`、`busy?`、`headless?`、`portal?`（默认 `true`）、
  `children?`、`footer?`、`className?`、`bodyClassName?`。行为：宿主 `useModalLayer` —
  初始焦点 `[data-modal-autofocus]` → 首个可聚焦控件 → dialog；Tab 首尾回绕；Escape 只顶层且
  非 repeat；焦点在内部时 Tab 循环；关闭后焦点还给触发控件；`busy` 时 Escape / 遮罩 /
  关闭按钮 / `onClose` 全部不生效（`aria-busy`）。`portal` 时挂到 `body` 下，**根包裹
  `.dsh-ds`**（`data-ds-portal`）；`headless` 用 `aria-label=title` 且不渲染 `.ds-dialog__head`。
  用法：`<Dialog open={open} title="设置" onClose={() => setOpen(false)} footer={<Button>保存</Button>}>…</Dialog>`。
- **`ConfirmDialog`** — `open`、`title`、`description?`、`confirmLabel`、`cancelLabel?`（默认
  「取消」）、`tone?: 'default'|'danger'`、`busy?`、`acknowledgeLabel?`、`onConfirm`、`onCancel`。
  行为：基于 Dialog（无右上角关闭按钮）；`acknowledgeLabel` 提供时先勾选该项才能确认（确认按钮
  `disabled`，Checkbox 自动聚焦）；无二次确认时初始焦点落在取消按钮；`busy` 时确认按钮
  `loading` + 禁用取消/Escape；`tone="danger"` 确认按钮 `.ds-btn--danger`。
- **`Drawer`** — `open`、`onClose`、`title`、`description?`、`side?: 'left'|'right'`（默认
  right）、`width?: 'sm'|'md'|'lg'`、`closeLabel?`、`showClose?`、`busy?`、`portal?`、
  `children?`、`footer?`。行为同 Dialog（`useModalLayer`），样式 `.ds-drawer` +
  `--left/--right` + `--sm/--md/--lg`；portal 根同样包裹 `.dsh-ds`。
- **`Menu`** — `label`、`trigger: ReactNode`、`items: {value,label,disabled?,danger?}[]`、
  `onSelect(value)`、`align?: 'start'|'end'`、`variant?: 'neutral'|'ghost'`、`size?`、
  `disabled?`、`className?`、`menuClassName?`。行为：trigger 是 `Button`（`aria-haspopup="menu"`、
  `aria-expanded`、`aria-controls`、`aria-label=label`）；`role="menu"`/`menuitem`；
  打开聚焦首个可用项；上下键/Home/End roving 跳过禁用并回绕；Escape `stopPropagation` 关闭并
  还焦点 trigger（在 Dialog 内只关菜单）；Tab 关闭；外部 pointerdown 由宿主
  `useDismissOnOutsidePointer` 关闭；item 点击先还焦点 trigger 再 `onSelect(value)`。
- **`Popover`** — `label`、`trigger`、`children`、`variant?`、`size?`、`align?`、`disabled?`、
  `className?`、`panelClassName?`。行为：非模态锚定面板 `role="dialog"`（**无** `aria-modal`、
  不锁焦点）；打开聚焦面板内首个可聚焦元素，没有则聚焦面板本身（`tabIndex=-1`）；Escape
  `stopPropagation` 关闭并还焦点 trigger；外部 pointerdown 关闭（宿主 hook）。
- **`Tooltip`** — `label: ReactNode`、`children: ReactElement`（单个可交互子元素）、
  `className?`、`id?`。行为：克隆子元素并注入 `aria-describedby`（**只在气泡可见时**）、
  `onMouseEnter/Leave`、`onFocus/Blur`、`onKeyDown`（Escape 收起）；气泡 `role="tooltip"`
  `.ds-tooltip`，定位由 CSS `.ds-tooltip-anchor` 负责。
- **`Toast`** — `tone?: 'neutral'|'ok'|'warn'|'danger'`、`children`、
  `action?: { label: ReactNode; onClick: () => void }`、`className?`。行为：`role="status"`，
  `.ds-toast--{tone}`，动作渲染为按钮。瞬时提示；常驻页内提示用 `StatusAlert`。
- **`StatusAlert`** — `tone?: 'info'|'ok'|'warn'|'danger'`、`title?`、`children?`、`action?`、
  `role?: 'status'|'alert'`、`className?`。行为：默认 danger → `role="alert"`，其余 →
  `role="status"`；`.ds-alert` + `.ds-alert--{tone}` + `__body/__title/__text/__action`。
- **`EmptyState`** — `title: ReactNode`、`description?`、`action?`、`icon?`（装饰性）、
  `className?`。`role="status"`；`.ds-empty` 结构。
- **`Loading`** — `children?`（默认「加载中…」）、`className?`。行为：`role="status"`，内含
  `Spinner label=""`（装饰化，避免嵌套第二个 status）+ `.ds-loading__text`。
- **`Spinner`** — `size?: 'sm'|'md'`、`label?: string`（默认「加载中」）、`className?`。
  行为：`label !== ''` 时 `role="status"` + `aria-label=label`；`label=""` 时
  `aria-hidden="true"` 且不设 role。
- **`Progress`** — `value?: number`（0..100）、`indeterminate?: boolean`、`label?: string`、
  `showValue?`、`className?`。行为：`role="progressbar"` + `aria-valuemin/max/now`（
  indeterminate 不设 `aria-valuenow`）；进度用内联自定义属性 `--ds-progress-val`（设计 lint 安全）。
- **`Skeleton`** — `variant?: 'line'|'block'|'circle'`、`className?`、透传 span props。
  `.ds-skeleton--{variant}`；加载占位，`aria-hidden` 由调用方按需加。
- **`Collapsible`** — `title: ReactNode`、`open`、`onToggle(next: boolean)`、`disabled?`、
  `className?`。行为：trigger `aria-expanded` + `aria-controls`；面板 `role="region"` +
  `aria-labelledby` + `hidden={!open}`；根 `data-state=open|closed`。

### 展示与数据

- **`Badge`** — `tone?: 'neutral'|'accent'|'ok'|'warn'|'danger'`、`children`；透传 span props；
  `.ds-badge--{tone}`。
- **`Chip`** — `label`、`size?`、`selected?`、`accent?`、`disabled?`、`onClick?`、
  `onRemove?`、`removeLabel?`（默认「移除」）、`className?`。行为：可点击时是 `<button>` 且
  `aria-pressed=selected`；传 `onRemove` 时外层改为 `<span>`，内部 body 按钮 + remove 按钮
  （`aria-label=removeLabel`），避免按钮嵌套。
- **`Card`** — `title?: ReactNode`、`header?`、`footer?`、`variant?: 'default'|'raised'|'glass'`、
  `children?`；`title` 渲染为 `h4.ds-card__title`（**不**落到 HTML `title` 属性，props 已
  `Omit<HTMLAttributes,'title'>`）；`.ds-card--raised/--glass`。
- **`List` / `ListRow`** — `List`: `label?`、`selectable?`、`children`；`ListRow`: `label`、
  `description?`、`meta?`、`selected?`、`disabled?`、`onSelect?`。行为：`selectable` 时
  `<ul role="listbox">`；`ListRow` 有 `onSelect` 且未禁用时 `role="option"` + `tabIndex=0` +
  `aria-selected` + Enter/Space/click 触发；上下键/Home/End roving 跳过 `aria-disabled` 并回绕；
  禁用无 `tabIndex` 且不触发。非交互行是普通 `<li>`（`ds-list__main/__desc/__meta`）。
- **`Table<Row>`** — `columns: {key, header, render(row,index), align?: 'left'|'center'|'right'}[]`、
  `rows`、`rowKey(row,index)`（**必填**）、`label`（`aria-label`）、`empty?`、`className?`。
  行为：原生 `<table>` 语义（`.ds-table-wrap` 横向滚动）；`align` → `ds-table__align-*`；
  `rows.length===0 && empty` 时**只**渲染 `empty`（不渲染 table）。
- **`Pagination`** — `page`（1 起）、`pageCount`、`onChange(page)`、`label?`（默认「分页」）、
  `className?`；另导出纯函数 `pageItems(page, pageCount): (number|'gap')[]`。行为：`nav` +
  页码按钮 `aria-label="第 N 页"`、当前页 `aria-current="page"`；上一页/下一页 `aria-label`，
  边界 `disabled`；≤7 页全显，否则保留首尾 + 当前邻域 + `…`，`go` 拒绝越界/重复页。
- **`Breadcrumb`** — `items: {label, href?, onClick?, current?}[]`、`label?`（默认「面包屑」）。
  行为：`nav`；父级有 `href` → `<a>`，否则 `<button>`；最后一项默认 `aria-current="page"`，
  但**只要显式标了 `current` 就只认显式项**；分隔符 `aria-hidden`。
- **`Avatar`** — `name: string`（必填，`role="img"` + `aria-label`）、`src?`、`size?`、
  `className?`。行为：有 `src` 渲染 `<img alt="">`；无图显示首字母（空格分词取前两词首字母，
  CJK 取首字，空名 `?`），initials 元素 `aria-hidden`；`.ds-avatar--{sm|md|lg}`。
- **`Kbd`** — `children`；透传元素 props；`.ds-kbd`（kbd 语义由调用方包 `<kbd>` 或组件本身？
  **本组件渲染 `<kbd>`**）。
- **`Text`** — `as?: 'span'|'p'|'div'|'h1'|'h2'|'h3'|'h4'`（默认 span）、
  `variant?: 'body'|'title'|'heading'|'caption'`、`muted?`、`truncate?`。附加
  `ds-text--{variant|muted|truncate}` 类；基础样式由 kit `.ds-text` 提供。
- **`Divider`** — `orientation?: 'horizontal'|'vertical'`；透传 `<hr>` props；
  `.ds-divider` + `--vertical`。

### 布局

- **`Stack`** — `align?: 'start'|'center'|'end'|'stretch'`；`.ds-stack` + `--align-*`。
- **`Row`** — `wrap?`（默认 true）、`align?: 'start'|'center'|'end'|'baseline'`、
  `justify?: 'start'|'center'|'end'|'between'`、`collapse?`（窄屏折纵向）。
- **`Grid`** — `minColumnWidth?: string`（默认 kit 220px；内联自定义属性 `--ds-grid-min`）、
  `columns?: number`（固定列数，`--ds-grid-cols` + `.ds-grid--fixed`）。
- **`Split`** — `sidebar`、`side?: 'left'|'right'`、`sidebarLabel?`、`collapseMedium?`；
  `.ds-split` + `--end`/`--collapse-medium`，侧栏 `<aside class="ds-split__side">`、主区
  `<main class="ds-split__main">`。
- **`ListDetail`** — 同 `Split` 的列表-详情组合件（`.ds-split`），props：`sidebar`、`children`、
  `side?`（默认 left）、`sidebarLabel?`、`collapseMedium?`。窄屏（<600px）kit 默认隐藏侧栏，
  需要展开时由页面给根加 `is-open` 并自备触发按钮。
- **`Surface`** — `variant?: 'default'|'raised'|'glass'`；`.ds-surface`。
- **`ScrollArea`** — `axis?: 'y'|'x'|'both'`、`height?: 'sm'|'md'|'lg'`（120/200/360px）、
  `label?`（提供时 `role="region"` + `aria-label`）、`focusable?`（`tabIndex=0`）；`.ds-scroll`。
- **`Spacer`** — 弹性留白 `.ds-spacer`，在 `Row` 里把两侧内容推开。

### 非契约的补充导出

- **`SettingsGroup` / `SettingsRow`** — 设置页分组与行：`SettingsGroup {title?, description?,
  children}`；`SettingsRow {label, hint?, children}`；`.ds-settings-group*` / `.ds-settings-row*`
  （本包 `styles.ts` 提供）。设计资料库/设置页使用，不属于 51 项契约。
- **`Filter`** — 见上（`.ds-filter` 组合件）。
- **`pageItems`** — 分页页码折叠算法（纯函数，便于页面自绘分页）。
- **行为层与工具**（`/behavior` 与根入口）：`mountDialog`、`getFocusable`、`focusInitial`、
  `trapTabKey`、`createFocusReturn`、`rovingKeydown`、`enabledEdge`、`prefersReducedMotion`、
  `subscribeReducedMotion`、`motionDurationMs`、`useReducedMotion`、`fieldIds`、`fieldAria`、
  `mergeDescribedBy`、`createIdFactory`、`cx`。

## 未实现的 8 项（planned）

| 契约 | kit 类 | 说明 |
| --- | --- | --- |
| slider | `ds-slider` | 范围滑块；需要键盘/aria 规范与 `ds-slider` kit 补齐 |
| sortable-list | `ds-sortable` | 拖拽排序列表；kit 有 `.ds-sortable` 相关类但组件与键盘替代方案未做 |
| combobox | `ds-combobox` | 可搜索下拉（`aria-activedescendant`/listbox）；kit 缺 `ds-combobox` |
| file-upload | `ds-upload` | 文件选择/拖放；kit 缺 `ds-upload`，需上传状态语义 |
| date-picker | `ds-date` | 日历弹层；kit 缺 `ds-date` |
| context-menu | `ds-context-menu` | 右键/长按菜单；kit 缺 `ds-context-menu` |
| hover-card | `ds-hover-card` | 悬停富内容卡（延迟显示、可交互）；kit 缺 `ds-hover-card` |
| command-palette | `ds-command` | 全局命令面板（搜索 + 键盘）；kit 缺 `ds-command` |

## kit 缺失的 15 个类

`src/contracts.json` 的 `kitGaps` 列出 `libs/ui/spec/kit.css` 尚未定义的契约类：

`combobox(ds-combobox)`、`file-upload(ds-upload)`、`date-picker(ds-date)`、`avatar(ds-avatar)`、
`table(ds-table)`、`kbd(ds-kbd)`、`alert(ds-alert)`、`spinner(ds-spinner)`、
`empty-state(ds-empty)`、`context-menu(ds-context-menu)`、`drawer(ds-drawer)`、
`hover-card(ds-hover-card)`、`breadcrumb(ds-breadcrumb)`、`pagination(ds-pagination)`、
`command-palette(ds-command)`。

其中 10 个（avatar/table/kbd/alert/spinner/empty-state/drawer/breadcrumb/pagination +
drawer 相关）已由本包 `src/styles.ts` 补齐（限域到 `.dsh-ds`）；其余 5 个随 planned 组件留待
theme/kit 补（或后续实现时一起补）。`test/contracts.test.ts` 断言：ready 的 gap 类必须出现在
`UI_REACT_CSS`，planned 的 gap 类不要求。

## 维护规则

1. 契约真源是 `libs/ui/design/ui-spec.json`；`src/contracts.json` 只是映射，改契约先改 ui-spec
   再同步生成（不要手改 ui-spec 的 class/tier）。
2. 新增 ready 组件时：在 `src/components/*.tsx` 实现 → 在 `src/components/index.ts` 导出值与
   `XxxProps` 类型 → 更新 `contracts.json` 的 `status`/`export` → 在 `test/components/` 补行为
   测试 → 若依赖 kit 缺的类，在 `src/styles.ts` 补（必须 `.dsh-ds ` 限定 + `dsh-ds-` 动画前缀）。
3. `src/styles.ts` 保持**零 import**、纯字符串；不要从根入口导出它。
4. 生产源码只从宿主 `@deepseek-ai/dsh-client-ui-primitives` 包根导入。
