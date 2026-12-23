/**
 * 「插件更新」页的中英文案（搬自旧包 `packages/dsh-plugin-updater/client/client.js` 的
 * `zh` / `en` 两张表：旧包各 60 键，这里 **50 键 = 保留 48 + 新增 2**）。
 *
 * 与旧包的差异（以这里为准）：
 * - **删掉 12 键**：六个旧兄弟插件的标题/描述（`pkgLeftpanel`、`pkgContextDomains`、
 *   `pkgArchify`、`pkgHoron`、`pkgCredentialsVaultwarden`、`pkgCockpit`，
 *   `descLeftpanel`、`descContextDomains`、`descArchify`、`descHoron`、
 *   `descCredentialsVaultwarden`、`descCockpit`）——它们不再受管；
 * - **新增 2 键**：`pkgHarness` / `descHarness`（本合包自己的标题与描述）；
 * - 其余 48 键的**键名保留**（旧包页面内部文案键；`test/client-selfcheck.test.mjs` 把键集合钉成恰好 50），
 *   但文案从「管理其它插件」改成「只更新本合包 dsh-harness」。
 * - **不再向 DSH 的 locale 服务注册**：旧包在 client `apply` 里
 *   `ctx.locale.register('pluginUpdater', { zh, en })`；新架构的模块页面组件拿不到 ctx，
 *   页面用 `src/client/translate.ts` 的译者直接消费这张表（原因见 `docs/plan/worklog/ds1/BLOCKED.md`）。
 *
 * 表的形状沿用共享内核 `@dsh-harness/kernel/browser` 的 `MessageCatalog`（`{ zh, en }`），
 * 只是**类型**引用，不产生运行时依赖。
 */

import type { MessageCatalog } from '@dsh-harness/kernel/browser'

const text = (zh: string, en: string) => Object.freeze({ zh, en })

export const UPDATER_MESSAGES: MessageCatalog = Object.freeze({
  title: text('插件更新', 'Plugin updates'),
  lede: text(
    '从 GitHub Releases 更新本合包 dsh-harness；不走 npm 注册表。',
    'Update the dsh-harness bundle from GitHub Releases. npm is not involved.',
  ),
  refresh: text('检查更新', 'Check for updates'),
  checking: text('检查中…', 'Checking…'),
  lastChecked: text('上次检查：{time}', 'Last checked: {time}'),
  never: text('尚未检查', 'Never checked'),
  loadFailed: text('读取更新状态失败：{message}', 'Could not read update state: {message}'),
  retry: text('重试', 'Retry'),
  staleWarning: text(
    'GitHub 检查未成功，下面显示的是上次结果：{message}',
    'GitHub check failed; showing the previous result: {message}',
  ),
  managerUnavailable: text(
    '宿主没有可用的插件管理服务，暂时无法安装或更新。',
    'The Host has no plugin manager service available, so install and update are disabled.',
  ),
  installUnavailable: text('当前页面没有提供更新入口，无法执行更新。', 'This page did not provide an update entry.'),
  installStart: text('正在更新 {title} {version}…', 'Updating {title} {version}…'),
  installDone: text('已更新 {title} {version}，列表稍后刷新。', 'Updated {title} {version}; the list refreshes shortly.'),
  installRestart: text('已更新 {title} {version}，重启 DSH 后生效。', 'Updated {title} {version}; restart DSH to activate it.'),
  installFailed: text('更新失败：{message}', 'Update failed: {message}'),
  installFailedGeneric: text('更新失败', 'Update failed'),
  empty: text('没有可更新的受管条目。', 'No managed package is configured.'),
  updatesAvailable: text('{count} 项更新可用', '{count} update(s) available'),
  allCurrent: text('已安装的版本是最新版', 'The installed bundle is up to date'),
  noReleasesYet: text('尚无已发布的 Release', 'No published releases yet'),
  nothingInstalled: text('受管的合包尚未安装', 'The managed bundle is not installed yet'),
  installedAt: text('已安装 {version}', 'Installed {version}'),
  notInstalled: text('未安装', 'Not installed'),
  latestAt: text('Release {version}', 'Release {version}'),
  noRelease: text('尚无 GitHub Release', 'No GitHub Release yet'),
  publishedAt: text('发布于 {date}', 'Published {date}'),
  actionUpdate: text('更新到 {version}', 'Update to {version}'),
  actionInstall: text('安装 {version}', 'Install {version}'),
  actionReinstall: text('重新安装 {version}', 'Reinstall {version}'),
  details: text('查看详情', 'Details'),
  localNote: text('本地 link / 路径安装，不会被 GitHub Release 覆盖', 'Installed from a local link/path; a GitHub Release will not overwrite it'),
  noReleaseNote: text(
    '该合包还没有 GitHub Release，发布后这里会自动出现升级入口。',
    'This bundle has no GitHub Release yet; an update action appears here after one is published.',
  ),
  statusUpdate: text('可更新', 'Update available'),
  statusCurrent: text('已是最新', 'Up to date'),
  statusNotInstalled: text('未安装', 'Not installed'),
  statusLocal: text('本地安装', 'Local install'),
  statusMissing: text('文件缺失', 'Missing files'),
  statusAhead: text('高于 Release', 'Ahead of release'),
  statusUnavailable: text('尚未发布', 'Not released'),
  statusUnknown: text('无法判断', 'Unknown'),
  sourceNpm: text('来源：npm', 'Source: npm'),
  sourceRelease: text('来源：GitHub Release', 'Source: GitHub Release'),
  sourceLocal: text('来源：本地路径', 'Source: local path'),
  sourceGit: text('来源：Git', 'Source: Git'),
  sourceBuiltin: text('来源：宿主内置', 'Source: built in'),
  sourceUrl: text('来源：URL', 'Source: URL'),
  sourceUnknown: text('来源：未知', 'Source: unknown'),
  pkgHarness: text('DSH Harness 合包', 'DSH Harness bundle'),
  descHarness: text(
    '一个补丁把各业务模块的宿主行插进去，一个浏览器模块把它们的页面登记进驾驶舱。',
    'One patch inserts every module host row; one browser module registers their pages in the cockpit.',
  ),
  repoUnknown: text('仓库未知', 'unknown repository'),
})

/** 受管包（只有本合包）的页面标题/描述文案键。 */
export const PACKAGE_COPY: Readonly<Record<string, { readonly title: string; readonly desc: string }>> = Object.freeze({
  'dsh-harness': { title: 'pkgHarness', desc: 'descHarness' },
})

export const STATUS_KEYS: Readonly<Record<string, string>> = Object.freeze({
  update: 'statusUpdate',
  current: 'statusCurrent',
  'not-installed': 'statusNotInstalled',
  local: 'statusLocal',
  missing: 'statusMissing',
  ahead: 'statusAhead',
  unavailable: 'statusUnavailable',
  unknown: 'statusUnknown',
})

export const SOURCE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  npm: 'sourceNpm',
  release: 'sourceRelease',
  local: 'sourceLocal',
  git: 'sourceGit',
  'built-in': 'sourceBuiltin',
  url: 'sourceUrl',
  unknown: 'sourceUnknown',
})