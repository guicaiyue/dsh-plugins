/**
 * K13 · 驾驶舱页面目录（静态事实，来自各包 client 入口的 `cockpit.page` 登记）。
 *
 * 这里只做两件事：
 *   1. 首次跑（没有 baseline.json）时，用它把「点开标签 → 哪个页面」对上号，
 *      再把运行期实测到的顺序 / 标签 / key / 选择器写进 baseline.json；
 *   2. 记录允许的失败请求白名单（见 DEFAULT_ALLOWED_FAILURES）。
 *
 * 下面是 12 个页面；其中 10 个 key 已进 K10 的对外标识契约（tools/contract-guard/identifiers.json
 * 的 10 条 `cockpit.page.*`），ME3 新加的 `horon-review` / `horon-dissection` 两个 key 还没进契约。
 * 顺序来自各登记里的 `order` 选项。
 * 标签是 zh 文案，随 DSH 默认语言；语言变了 baseline 对比会红（这是有意的）。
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
 * 12 个页面，按 `order` 升序（同 order 时按标签 localeCompare，实测见 baseline）。
 * selector 是「页面根元素」的 Playwright 选择器：每次切换后它必须唯一可见。
 * 共享同一个 client 的页面（horon 六页、context-domains 两页）用标题或结构区分。
 */
export const PAGE_CATALOG = [
  {
    key: 'design-system',
    label: '设计系统',
    declaredOrder: 5,
    plugin: 'dsh-harness',
    selector: '.dsg-root[data-dsh-design-system]',
    source: 'modules/shell/module.json:22',
  },
  {
    key: 'archify-projects',
    label: '架构建模',
    declaredOrder: 16,
    plugin: 'dsh-harness',
    selector: '.dap-page',
    source: 'modules/archify/module.json:16',
  },
  {
    key: 'dsh-horon',
    label: 'Horon 记忆',
    declaredOrder: 20,
    plugin: 'dsh-harness',
    selector: '.dshhw-page:has(h3:text-is("Horon 记忆"))',
    source: 'modules/memory/module.json:16',
  },
  {
    key: 'horon-graph',
    label: 'Horon 图谱',
    declaredOrder: 22,
    plugin: 'dsh-harness',
    selector: '.dshhw-graph-page',
    source: 'modules/memory/module.json:23',
  },
  {
    key: 'horon-settings',
    label: 'Horon 配置',
    declaredOrder: 25,
    plugin: 'dsh-harness',
    selector: '.dshhw-page:has(h3:text-is("Horon 配置"))',
    source: 'modules/memory/module.json:30',
  },
  {
    key: 'credentials-vaultwarden',
    label: '凭证库',
    declaredOrder: 30,
    plugin: 'dsh-harness',
    selector: '.dsh-cv-page',
    source: 'modules/credentials/module.json:22',
  },
  {
    key: 'horon-maintenance',
    label: 'Horon 维护',
    declaredOrder: 30,
    plugin: 'dsh-harness',
    selector: '.dshhw-page:has(h3:text-is("Horon 维护"))',
    source: 'modules/memory/module.json:37',
  },
  {
    key: 'horon-review',
    label: '审核',
    declaredOrder: 31,
    plugin: 'dsh-harness',
    selector: '.dshhw-page:has(h3:text-is("审核"))',
    source: 'modules/memory/module.json:44',
  },
  {
    key: 'horon-dissection',
    label: '解剖',
    declaredOrder: 32,
    plugin: 'dsh-harness',
    selector: '.dshhw-page:has(h3:text-is("解剖"))',
    source: 'modules/memory/module.json:51',
  },
  {
    key: 'context-domains',
    label: '技能',
    declaredOrder: 35,
    plugin: 'dsh-harness',
    selector: '.cdx-page:has(.cdx-list)',
    source: 'modules/context-domains/module.json:16',
  },
  {
    key: 'context-domains-presets',
    label: '技能预设',
    declaredOrder: 36,
    plugin: 'dsh-harness',
    selector: '.cdx-page:has(button:has-text("新建预设"))',
    source: 'modules/context-domains/module.json:23',
  },
  {
    key: 'plugin-updater',
    label: '插件更新',
    declaredOrder: 40,
    plugin: 'dsh-harness',
    selector: '.dsh-pu-cockpit [data-plugin-tab="plugin-updater"]',
    source: 'modules/distribution/module.json:16',
  },
]

/**
 * 允许的失败请求（白名单）。
 *
 * 四条都来自记忆模块（原 dsh-horon）的宿主路由，根因是**工作树里没有 `horon-src/`**：
 * horon 的上游源码是发布生成物（`modules/memory/README.md`、LEDGER「没装」一节），
 * 仓库 checkout 里只有 `horon.lock.json`。所以：
 *   - Horon 图谱页挂载时 GET /dsh-horon/_dsh/graph → 503（运行时未就绪）；
 *   - Horon 维护页挂载时 GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli → 404。
 * 页面本身照常渲染（显示「找不到内置 Horon 源码」的提示），浏览器同时会打一条
 * 「Failed to load resource: ... 503/404」的 console error —— 只放行**这两条 method + URL 路径
 * + 状态码**都对得上的请求及其资源错误，其余任何 console error / 失败请求 / 未捕获异常都算红。
 * method 必须一起比：同路径的 POST 404 不能被 GET 404 的白名单放行。
 */
export const DEFAULT_ALLOWED_FAILURES = [
  {
    method: 'GET',
    path: '/dsh-horon/_dsh/graph',
    status: 503,
    why: '工作树没有 horon-src（发布生成物）；Horon 图谱页挂载时的状态探测，页面显示「找不到内置 Horon 源码」',
  },
  {
    method: 'GET',
    path: '/dsh-horon/_dsh/maintenance/manual?name=horon-cli',
    status: 404,
    why: '工作树没有 horon-src；Horon 维护页读取 horon-cli 说明文档失败，页面显示运行时未就绪',
  },
  {
    method: 'GET',
    path: '/dsh-horon/api/reviews',
    status: 503,
    why: '工作树没有 horon-src（发布生成物）；Horon 审核页挂载时读取待审列表失败，页面显示「读取失败」',
  },
  {
    method: 'GET',
    path: '/dsh-horon/api/sessions',
    status: 503,
    why: '工作树没有 horon-src（发布生成物）；Horon 解剖页读取会话下拉失败，页面显示「读取会话列表失败」',
  },
]

/** 按 key 取目录项。 */
export function catalogByKey(key) {
  return PAGE_CATALOG.find((page) => page.key === key)
}
