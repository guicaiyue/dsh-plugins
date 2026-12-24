/**
 * 旧静态控制台的暗色主题键（对外契约 `storage.horon.theme`，值 `horon:theme` 不许改）。
 *
 * 静态控制台（`modules/memory/web/`，含 theme.js）已随 ME4 删除，`/dsh-horon/` 现在 404；但用户
 * 浏览器 profile 里可能还留着这个 localStorage 键，它是数据兼容面的一部分（`check-migration` 的 M12
 * 会核「旧浏览器 profile 原样」）。新页面跟设计系统走（`dsh-design-system:design` +
 * `body[data-ds-dark-theme]`），所以这里只保留键名这一个常量，不再有主题切换逻辑。
 */
export const HORON_THEME_KEY = 'horon:theme'
