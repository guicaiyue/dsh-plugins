/**
 * K13 · 驾驶舱页面目录（静态事实，来自各模块的 `module.json` `pages[]` 与 `cockpit.page` 登记）。
 *
 * 这里只做两件事：
 *   1. 首次跑（没有 baseline.json）时，用它把「点开标签 → 哪个页面」对上号，
 *      再把运行期实测到的顺序 / 标签 / key / 选择器写进 baseline.json；
 *   2. 记录允许的失败请求白名单（见 DEFAULT_ALLOWED_FAILURES）。
 *
 * 页面 key 的对外标识契约见 tools/contract-guard/identifiers.json 的 `cockpit.page.*`。
 * 顺序来自各登记里的 `order` 选项。
 * 标签是 zh 文案，随 DSH 默认语言；语言变了 baseline 对比会红（这是有意的）。
 *
 * 设计系统重构阶段 4/5 起：
 *   - `selector` 统一用页面根的稳定锚 `data-harness-page="<模块 id>:<页面 key>"`（模块页面自己提供，
 *     见 `tools/design/system/lib/browser.mjs` 的 `PAGE_MARKER_ATTR`），不依赖会被迁移改掉的内部类名；
 *   - 每条加 `module`（`modules/<目录>`）供检查器的入口一致性检查读取；
 *     `key`/`label`/`declaredOrder`/`module` 必须与 `modules/<id>/module.json` 的 `pages[]` 一致
 *     （K13 自己的目录一致性测试会比对；`tools/design` 的 entries 检查也读这里）。
 */

/**
 * 驾驶舱入口与骨架选择器（现役实现：`modules/shell` 的驾驶舱 + 左侧面板，装进 profile 的
 * 那一份挂在 `dsh-harness` 这个浏览器模块下；SH5 起旧 `dsh-cockpit`/`dsh-leftpanel` 已删除）。
 */
export const COCKPIT_ENTRY = {
  // 左栏「集合 / 驾驶舱」按钮：hover / focus 打开浮层；无选中项时 click 也打开浮层。
  collectionRow: '[data-dsh-leftpanel-collection]',
  // 浮层里的驾驶舱条目（data-id 是驾驶舱注册的 sidebar.panellist id）。
  flyItem: '.lp-fly-item[data-id="cockpit"]',
  // 浮层容器（打开时 hidden=false）。
  fly: '.lp-fly',
  // 驾驶舱主页面根元素（modules/shell 驾驶舱的 ConsolePage）。
  root: '.dwc-root',
  // 标签按钮（role=tab）与内容区（role=tabpanel）。
  tab: '.dwc-tab',
  content: '.dwc-content',
  // 页面在驾驶舱里的宿主包装：renderSlot 生成，带 data-plugin 与 data-slot。
  slotWrapper: '.dwc-content > [data-plugin][data-slot="cockpit.page"]',
}

/**
 * 页面按 `order` 升序（同 order 时按 key 升序；排序跨语言环境稳定，与 `modules/shell` 的 `comparePages` 同口径，实测见 baseline）。
 * selector 是「页面根元素」的 Playwright 选择器：每次切换后它必须唯一可见。
 * 共享同一个 client 的页面用模块 id 与页面 key 区分。
 */
export const PAGE_CATALOG = [
  {
    key: 'design-system',
    label: '设计系统',
    declaredOrder: 5,
    module: 'modules/shell',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="shell:design-system"]',
    source: 'modules/shell/module.json:22',
  },
  {
    key: 'archify-projects',
    label: '架构建模',
    declaredOrder: 16,
    module: 'modules/archify',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="archify:archify-projects"]',
    source: 'modules/archify/module.json:16',
  },
  {
    key: 'dsh-horon',
    label: 'Horon 记忆',
    declaredOrder: 20,
    module: 'modules/memory',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="memory:dsh-horon"]',
    source: 'modules/memory/module.json:16',
  },
  {
    key: 'horon-graph',
    label: 'Horon 图谱',
    declaredOrder: 22,
    module: 'modules/memory',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="memory:horon-graph"]',
    source: 'modules/memory/module.json:23',
  },
  {
    key: 'horon-settings',
    label: 'Horon 配置',
    declaredOrder: 25,
    module: 'modules/memory',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="memory:horon-settings"]',
    source: 'modules/memory/module.json:30',
  },
  {
    key: 'credentials-vaultwarden',
    label: '凭证库',
    declaredOrder: 30,
    module: 'modules/credentials',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="credentials:credentials-vaultwarden"]',
    source: 'modules/credentials/module.json:22',
  },
  {
    key: 'horon-maintenance',
    label: 'Horon 维护',
    declaredOrder: 30,
    module: 'modules/memory',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="memory:horon-maintenance"]',
    source: 'modules/memory/module.json:37',
  },
  {
    key: 'horon-review',
    label: '审核',
    declaredOrder: 31,
    module: 'modules/memory',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="memory:horon-review"]',
    source: 'modules/memory/module.json:44',
  },
  {
    key: 'horon-dissection',
    label: '解剖',
    declaredOrder: 32,
    module: 'modules/memory',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="memory:horon-dissection"]',
    source: 'modules/memory/module.json:51',
  },
  {
    key: 'context-domains',
    label: '环境管理',
    declaredOrder: 35,
    module: 'modules/context-domains',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="context-domains:context-domains"]',
    source: 'modules/context-domains/module.json:16',
  },
  {
    key: 'context-domains-presets',
    label: '旧技能名单迁移',
    declaredOrder: 36,
    module: 'modules/context-domains',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="context-domains:context-domains-presets"]',
    source: 'modules/context-domains/module.json:23',
  },
  {
    key: 'context-domains-agents',
    label: 'Preset',
    declaredOrder: 37,
    module: 'modules/context-domains',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="context-domains:context-domains-agents"]',
    source: 'modules/context-domains/module.json:30',
  },
  {
    key: 'session-observe',
    label: '会话观测',
    declaredOrder: 38,
    module: 'modules/context-domains',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="context-domains:session-observe"]',
    source: 'modules/context-domains/module.json:37',
  },
  {
    key: 'gitnexus-watch',
    label: 'GitNexus 索引',
    declaredOrder: 39,
    module: 'modules/shell',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="shell:gitnexus-watch"]',
    source: 'modules/shell/module.json:29',
  },
  {
    key: 'plugin-updater',
    label: '插件更新',
    declaredOrder: 40,
    module: 'modules/distribution',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="distribution:plugin-updater"]',
    source: 'modules/distribution/module.json:16',
  },
  {
    key: 'notification-center',
    label: '通知中心',
    declaredOrder: 41,
    module: 'modules/shell',
    plugin: 'dsh-harness',
    selector: '[data-harness-page="shell:notification-center"]',
    source: 'modules/shell/module.json:36',
  },
]

export const HORON_OVERVIEW = PAGE_CATALOG.find((entry) => entry.key === 'dsh-horon')
export const PRESET_OVERVIEW = PAGE_CATALOG.find((entry) => entry.key === 'context-domains-agents')

export function isHoronSubpage(entry) {
  return entry.module === HORON_OVERVIEW.module && entry.key !== HORON_OVERVIEW.key
}

export function isPresetSubpage(entry) {
  // 与 CockpitPanel 的 PRESET_MANAGEMENT_KEYS 对齐：只有这两个 key 是 Preset 页内的子视图；
  // 同模块的 session-observe（会话观测）是顶层标签。
  return entry.module === PRESET_OVERVIEW.module && (entry.key === 'context-domains' || entry.key === 'context-domains-presets')
}

export function isTopLevelPage(entry) {
  return !isPresetSubpage(entry) && !isHoronSubpage(entry)
}

/**
 * 允许的失败请求（白名单）：**空**。
 *
 * H1 起 Horon 运行时源码与手册随包（`modules/memory/horon-src`、`skills/`，发布流水线组装），
 * K13 起来后会真的准备运行时（`uv` + Python 3.12 + `requirements.lock.txt`，见 `start-dsh.mjs`
 * 的 `prepareRuntime`），所以六页 Horon 的请求都该是 200：
 *   - `GET /dsh-horon/_dsh/graph`（图谱页）、`GET /dsh-horon/api/{reviews,sessions}`（审核 / 解剖页）、
 *     `GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli`（维护页）都必须成功；旧静态控制台
 *     已删，`/dsh-horon/` 返回 404，但没有页面再请求它。
 * 这里保留数组形状（baseline.json 也记 `allowedFailures`）：要临时放行只能在本地改，不许提交。
 */
export const DEFAULT_ALLOWED_FAILURES = []

/** 按 key 取目录项。 */
export function catalogByKey(key) {
  return PAGE_CATALOG.find((page) => page.key === key)
}
