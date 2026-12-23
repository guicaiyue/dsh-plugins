/**
 * 驾驶舱（cockpit）的浏览器侧实现：界面 + 模块清单驱动的页面登记。
 *
 * 搬自旧包 `packages/dsh-cockpit/client.js`（270 行单文件），按职责拆开：
 *   - `constants.ts`：对外标识与协议常量（`cockpit` / `cockpit.page` / `dsh-cockpit:active`）；
 *   - `messages.ts`：中英文案；
 *   - `styles.ts`：样式；
 *   - `pages.ts`：页面清单的纯逻辑（模块清单 + 活跃模块 → 标签栏页面）；
 *   - `store.ts`：可订阅的页面快照（loading / ready / error）；
 *   - `registry.ts`：读根行的匿名模块注册表；
 *   - `CockpitPanel.tsx` / `PanelIcon.tsx`：面板与侧栏图标；
 *   - `install.ts`：装进宿主客户端（`installCockpit`）。
 */
export * from './constants.ts'
export * from './messages.ts'
export * from './pages.ts'
export * from './store.ts'
export * from './registry.ts'
export * from './CockpitPanel.tsx'
export * from './PanelIcon.tsx'
export * from './install.ts'
