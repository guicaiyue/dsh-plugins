/**
 * dsh-plugin-updater — browser half.
 *
 * Adds a "插件更新" page to the dsh-cockpit hub. The page reads the Host
 * route `/api/plugin-updater/state` (authenticated by Connection's own fetch
 * fence) and hands installation to the Plugins page's `install` callback, so
 * the built-in install dialog and its pnpm log remain in charge.
 *
 * Updates are intentionally versioned GitHub Release tarballs rather than
 * `<name>@<version>` registry specs: the profile dependency is rewritten to
 * the release artifact URL, and subsequent updates keep using Release assets.
 */

window.__ModuleLoader__.load({
  id: '@xirizhi/dsh-plugin-updater',
  factory(require) {
    'use strict'

    const React = require('react')
    const h = React.createElement
    const NS = 'pluginUpdater'
    const API = '/api/plugin-updater/state'
    const AUTO_CHECK_MS = 5 * 60 * 1000

    const zh = {
      title: '插件更新',
      lede: '从 GitHub Releases 下载本仓库其它插件的最新构建；不走 npm 注册表。',
      refresh: '检查更新',
      checking: '检查中…',
      lastChecked: '上次检查：{time}',
      never: '尚未检查',
      loadFailed: '读取更新状态失败：{message}',
      retry: '重试',
      staleWarning: 'GitHub 检查未成功，下面显示的是上次结果：{message}',
      managerUnavailable: '宿主没有可用的插件管理服务，暂时无法安装或更新。',
      installUnavailable: '当前页面没有提供安装入口，无法执行安装。',
      installStart: '正在安装 {title} {version}…',
      installDone: '已安装 {title} {version}，列表稍后刷新。',
      installRestart: '已安装 {title} {version}，重启 DSH 后生效。',
      installFailed: '安装失败：{message}',
      installFailedGeneric: '安装失败',
      empty: '没有配置可管理的插件。',
      updatesAvailable: '{count} 个插件可更新',
      allCurrent: '已安装的插件都是最新版',
      noReleasesYet: '尚无已发布的 Release',
      nothingInstalled: '尚未安装任何受管理的插件',
      installedAt: '已安装 {version}',
      notInstalled: '未安装',
      latestAt: 'Release {version}',
      noRelease: '尚无 GitHub Release',
      publishedAt: '发布于 {date}',
      actionUpdate: '更新到 {version}',
      actionInstall: '安装 {version}',
      actionReinstall: '重新安装 {version}',
      details: '查看详情',
      localNote: '本地 link / 路径安装，不会被 GitHub Release 覆盖',
      noReleaseNote: '该插件还没有 GitHub Release，发布后这里会自动出现升级入口。',
      statusUpdate: '可更新',
      statusCurrent: '已是最新',
      statusNotInstalled: '未安装',
      statusLocal: '本地安装',
      statusMissing: '文件缺失',
      statusAhead: '高于 Release',
      statusUnavailable: '尚未发布',
      statusUnknown: '无法判断',
      sourceNpm: '来源：npm',
      sourceRelease: '来源：GitHub Release',
      sourceLocal: '来源：本地路径',
      sourceGit: '来源：Git',
      sourceBuiltin: '来源：宿主内置',
      sourceUrl: '来源：URL',
      sourceUnknown: '来源：未知',
      pkgLeftpanel: '左侧菜单',
      pkgContextDomains: '上下文领域',
      pkgArchify: '架构建模工作台',
      pkgHoron: 'Horon 记忆',
      pkgCredentialsVaultwarden: 'Vaultwarden 凭证',
      pkgCockpit: '驾驶舱',
      descLeftpanel: '把左侧菜单面板入口收进「集合」行，并逐个隐藏或显示。',
      descContextDomains: '会话顶部领域条 + 设置页领域管理。',
      descArchify: '项目结构图与领域图的架构建模工作台。',
      descHoron: 'Horon 记忆图谱工具、生命周期钩子与记忆页面。',
      descCredentialsVaultwarden: '用私有 Vaultwarden 账号替换 DSH 内置凭证 provider。',
      descCockpit: '统一驾驶舱：集中管理其它插件的页面与插件更新。',
      repoUnknown: '仓库未知',
    }

    const en = {
      title: 'Plugin updates',
      lede: 'Download this repository’s other plugins from GitHub Releases. npm is not involved.',
      refresh: 'Check for updates',
      checking: 'Checking…',
      lastChecked: 'Last checked: {time}',
      never: 'Never checked',
      loadFailed: 'Could not read update state: {message}',
      retry: 'Retry',
      staleWarning: 'GitHub check failed; showing the previous result: {message}',
      managerUnavailable:
        'The Host has no plugin manager service available, so install and update are disabled.',
      installUnavailable: 'This page did not provide an install entry.',
      installStart: 'Installing {title} {version}…',
      installDone: 'Installed {title} {version}; the list refreshes shortly.',
      installRestart: 'Installed {title} {version}; restart DSH to activate it.',
      installFailed: 'Install failed: {message}',
      installFailedGeneric: 'Install failed',
      empty: 'No managed plugins are configured.',
      updatesAvailable: '{count} plugin update(s) available',
      allCurrent: 'Installed plugins are up to date',
      noReleasesYet: 'No published releases yet',
      nothingInstalled: 'No managed plugins are installed yet',
      installedAt: 'Installed {version}',
      notInstalled: 'Not installed',
      latestAt: 'Release {version}',
      noRelease: 'No GitHub Release yet',
      publishedAt: 'Published {date}',
      actionUpdate: 'Update to {version}',
      actionInstall: 'Install {version}',
      actionReinstall: 'Reinstall {version}',
      details: 'Details',
      localNote: 'Installed from a local link/path; a GitHub Release will not overwrite it',
      noReleaseNote:
        'This plugin has no GitHub Release yet; an update action appears here after one is published.',
      statusUpdate: 'Update available',
      statusCurrent: 'Up to date',
      statusNotInstalled: 'Not installed',
      statusLocal: 'Local install',
      statusMissing: 'Missing files',
      statusAhead: 'Ahead of release',
      statusUnavailable: 'Not released',
      statusUnknown: 'Unknown',
      sourceNpm: 'Source: npm',
      sourceRelease: 'Source: GitHub Release',
      sourceLocal: 'Source: local path',
      sourceGit: 'Source: Git',
      sourceBuiltin: 'Source: built in',
      sourceUrl: 'Source: URL',
      sourceUnknown: 'Source: unknown',
      pkgLeftpanel: 'Left menu',
      pkgContextDomains: 'Context domains',
      pkgArchify: 'Archify Projects',
      pkgHoron: 'Horon memory',
      pkgCredentialsVaultwarden: 'Vaultwarden credentials',
      pkgCockpit: 'Cockpit',
      descLeftpanel:
        'Folds every left-sidebar panel entry into one Collection row with hide/show switches.',
      descContextDomains: 'Session-header domain bar plus domain management in Settings.',
      descArchify: 'Architecture and domain diagram workspace for code repositories.',
      descHoron: 'Horon memory graph tool, lifecycle hooks, and memory page.',
      descCredentialsVaultwarden:
        'Replaces the built-in DSH credential provider with a private Vaultwarden account.',
      descCockpit: 'Unified cockpit for plugin pages and plugin updates.',
      repoUnknown: 'unknown repository',
    }

    const PACKAGE_COPY = {
      'dsh-leftpanel': { title: 'pkgLeftpanel', desc: 'descLeftpanel' },
      'dsh-context-domains': { title: 'pkgContextDomains', desc: 'descContextDomains' },
      'dsh-archify-projects': { title: 'pkgArchify', desc: 'descArchify' },
      'dsh-horon': { title: 'pkgHoron', desc: 'descHoron' },
      'dsh-credentials-vaultwarden': {
        title: 'pkgCredentialsVaultwarden',
        desc: 'descCredentialsVaultwarden',
      },
      'dsh-cockpit': { title: 'pkgCockpit', desc: 'descCockpit' },
    }

    const STATUS_KEYS = {
      update: 'statusUpdate',
      current: 'statusCurrent',
      'not-installed': 'statusNotInstalled',
      local: 'statusLocal',
      missing: 'statusMissing',
      ahead: 'statusAhead',
      unavailable: 'statusUnavailable',
      unknown: 'statusUnknown',
    }

    const SOURCE_KEYS = {
      npm: 'sourceNpm',
      release: 'sourceRelease',
      local: 'sourceLocal',
      git: 'sourceGit',
      'built-in': 'sourceBuiltin',
      url: 'sourceUrl',
      unknown: 'sourceUnknown',
    }

    const CSS = `
.dsh-pu-cockpit{display:flex;flex-direction:column;gap:10px;height:100%;min-height:0;overflow-y:auto;
  box-sizing:border-box;padding:16px 20px 24px}
.dsh-pu-cockpit .dsh-pu{padding:0 0 8px}
.dsh-pu{display:flex;flex-direction:column;gap:14px;min-width:0;padding:2px 0 24px;
  color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}
.dsh-pu-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap}
.dsh-pu-heading{display:flex;flex-direction:column;gap:4px;min-width:220px;flex:1 1 320px}
.dsh-pu-title{margin:0;font-size:15px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dsh-pu-lede{margin:0;color:var(--dsw-alias-label-secondary);font-size:12.5px}
.dsh-pu-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;color:var(--dsw-alias-label-secondary);font-size:11.5px}
.dsh-pu-repo{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-label-secondary)}
.dsh-pu-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsh-pu-button{display:inline-flex;align-items:center;justify-content:center;height:30px;padding:0 11px;
  border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);
  background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));
  color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.dsh-pu-button:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));
  border-color:var(--dsw-alias-border-l1)}
.dsh-pu-button:disabled{opacity:.55;cursor:default}
.dsh-pu-button-primary{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary);
  color:var(--dsw-alias-label-primary-foreground)}
.dsh-pu-button-primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary);
  border-color:var(--dsw-alias-brand-primary);filter:brightness(1.06)}
.dsh-pu-notice{display:flex;align-items:flex-start;gap:8px;padding:9px 11px;border-radius:var(--dsw-radius-md,8px);
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));
  color:var(--dsw-alias-label-secondary);font-size:12px}
.dsh-pu-notice-error{border-color:var(--dsw-alias-label-error);color:var(--dsw-alias-label-error)}
.dsh-pu-list{list-style:none;display:flex;flex-direction:column;gap:8px;margin:0;padding:0}
.dsh-pu-card{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;
  padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg,10px);
  background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base))}
.dsh-pu-card[data-status="update"]{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 48%,var(--dsw-alias-border-l2))}
.dsh-pu-card[data-status="local"]{opacity:.88}
.dsh-pu-card-main{display:flex;flex-direction:column;gap:5px;min-width:220px;flex:1 1 420px}
.dsh-pu-card-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsh-pu-name{font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dsh-pu-status{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:999px;
  border:1px solid var(--dsw-alias-border-l2);font-size:11px;line-height:1;color:var(--dsw-alias-label-secondary);
  background:var(--dsw-alias-bg-base)}
.dsh-pu-status-update{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.dsh-pu-status-current{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
.dsh-pu-status-missing,.dsh-pu-status-local,.dsh-pu-status-ahead{border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary)}
.dsh-pu-package{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;
  color:var(--dsw-alias-label-secondary);word-break:break-all}
.dsh-pu-desc{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px}
.dsh-pu-version-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:2px;
  color:var(--dsw-alias-label-secondary);font-size:11.5px}
.dsh-pu-version{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}
.dsh-pu-version-target{font-variant-numeric:tabular-nums}
.dsh-pu-source,.dsh-pu-date{color:var(--dsw-alias-label-secondary);font-size:11px}
.dsh-pu-note{margin:2px 0 0;color:var(--dsw-alias-label-secondary);font-size:11.5px}
.dsh-pu-card-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;flex:0 0 auto}
.dsh-pu-empty,.dsh-pu-loading{padding:18px 14px;border:1px dashed var(--dsw-alias-border-l2);
  border-radius:var(--dsw-radius-lg,10px);color:var(--dsw-alias-label-secondary);font-size:12.5px}
@media (max-width: 720px) {
  .dsh-pu-head{align-items:stretch}
  .dsh-pu-actions{justify-content:flex-start}
  .dsh-pu-card{padding:11px 12px}
  .dsh-pu-card-actions{width:100%;justify-content:flex-start}
}
`

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    function packageTitle(pkg, t) {
      const copy = PACKAGE_COPY[pkg.dir]
      return copy === undefined ? pkg.name : t(copy.title)
    }

    function packageDescription(pkg, t) {
      const copy = PACKAGE_COPY[pkg.dir]
      return copy === undefined ? '' : t(copy.desc)
    }

    function statusText(pkg, t) {
      const key = STATUS_KEYS[pkg.status]
      return key === undefined ? pkg.status : t(key)
    }

    function sourceText(pkg, t) {
      const key = SOURCE_KEYS[pkg.sourceKind]
      return t(key === undefined ? 'sourceUnknown' : key)
    }

    function formatTime(value) {
      if (typeof value !== 'string' || value === '') return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleString()
    }

    function formatDate(value) {
      if (typeof value !== 'string' || value === '') return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleDateString()
    }

    function actionLabel(pkg, t) {
      const version = pkg.latest?.version ?? ''
      if (pkg.status === 'missing') return t('actionReinstall', { version })
      if (pkg.action === 'install') return t('actionInstall', { version })
      return t('actionUpdate', { version })
    }

    function PluginUpdaterTab(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const [state, setState] = React.useState(null)
      const [phase, setPhase] = React.useState('loading')
      const [error, setError] = React.useState(null)
      const [refreshing, setRefreshing] = React.useState(false)
      const requestId = React.useRef(0)

      const load = React.useCallback(async (refresh, silent) => {
        const id = ++requestId.current
        if (!silent) {
          setRefreshing(true)
          setPhase((current) => (current === 'ready' ? current : 'loading'))
        }
        try {
          const response = await fetch(API + (refresh ? '?refresh=1' : ''), {
            cache: 'no-store',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          let payload = null
          try {
            payload = await response.json()
          } catch {
            payload = null
          }
          if (id !== requestId.current) return
          if (!response.ok || payload?.ok !== true) {
            throw new Error(payload?.error?.message ?? `HTTP ${response.status}`)
          }
          setState(payload.value)
          setError(null)
          setPhase('ready')
        } catch (err) {
          if (id !== requestId.current) return
          setError(messageOf(err))
          setPhase((current) => (current === 'ready' ? current : 'error'))
        } finally {
          if (id === requestId.current) setRefreshing(false)
        }
      }, [])

      React.useEffect(() => {
        load(true, false)
        const timer = window.setInterval(() => {
          if (document.visibilityState !== 'hidden') load(false, true)
        }, AUTO_CHECK_MS)
        const onVisible = () => {
          if (document.visibilityState === 'visible') load(false, true)
        }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          window.clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [load])

      React.useEffect(() => {
        if (typeof props.subscribe !== 'function') return undefined
        let timer = null
        const dispose = props.subscribe(() => {
          if (timer !== null) window.clearTimeout(timer)
          timer = window.setTimeout(() => load(false, true), 250)
        })
        return () => {
          if (timer !== null) window.clearTimeout(timer)
          if (typeof dispose === 'function') dispose()
        }
      }, [load, props.subscribe])

      if (phase === 'loading' && state === null) {
        return h(
          'div',
          { className: 'dsh-pu', 'data-plugin-tab': 'plugin-updater' },
          h('div', { className: 'dsh-pu-loading', role: 'status' }, t('checking')),
        )
      }

      if (phase === 'error' && state === null) {
        return h(
          'div',
          { className: 'dsh-pu', 'data-plugin-tab': 'plugin-updater' },
          h(
            'div',
            { className: 'dsh-pu-notice dsh-pu-notice-error', role: 'alert' },
            t('loadFailed', { message: error ?? 'unknown' }),
          ),
          h(
            'div',
            { className: 'dsh-pu-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-pu-button',
                onClick: () => load(true, false),
                disabled: refreshing,
              },
              t('retry'),
            ),
          ),
        )
      }

      const packages = Array.isArray(state?.packages) ? state.packages : []
      const updateCount = packages.filter((pkg) => pkg.status === 'update').length
      const installedCount = packages.filter((pkg) => pkg.installed === true).length
      const releasedCount = packages.filter((pkg) => pkg.latest !== null).length
      const summary =
        packages.length === 0
          ? t('empty')
          : updateCount > 0
            ? t('updatesAvailable', { count: updateCount })
            : installedCount > 0
              ? releasedCount > 0
                ? t('allCurrent')
                : t('noReleasesYet')
              : t('nothingInstalled')
      const installAvailable = typeof props.install === 'function'
      const needsInstall = installAvailable === false && packages.some((pkg) => pkg.action !== null)
      const staleError = state?.stale === true ? state.errors?.[0]?.message : null
      const otherErrors =
        state?.stale === true ? [] : (state?.errors ?? []).map((item) => item.message)
      const managerUnavailable = state?.manager?.available === false

      const openInstall = (pkg) => {
        if (!pkg?.latest || !installAvailable) return
        props.install({
          spec: pkg.latest.assetUrl,
          title: packageTitle(pkg, t),
          version: pkg.latest.version,
        })
      }

      return h(
        'div',
        { className: 'dsh-pu', 'data-plugin-tab': 'plugin-updater' },
        h(
          'div',
          { className: 'dsh-pu-head' },
          h(
            'div',
            { className: 'dsh-pu-heading' },
            h('h3', { className: 'dsh-pu-title' }, t('title')),
            h('p', { className: 'dsh-pu-lede' }, t('lede')),
            h(
              'div',
              { className: 'dsh-pu-meta' },
              h('span', { className: 'dsh-pu-repo' }, state?.repo ?? t('repoUnknown')),
              h('span', { 'aria-hidden': 'true' }, '·'),
              h(
                'span',
                null,
                state?.checkedAt
                  ? t('lastChecked', { time: formatTime(state.checkedAt) })
                  : t('never'),
              ),
              h('span', { 'aria-hidden': 'true' }, '·'),
              h('span', null, summary),
            ),
          ),
          h(
            'div',
            { className: 'dsh-pu-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-pu-button',
                onClick: () => load(true, false),
                disabled: refreshing,
                'aria-busy': refreshing,
                'data-plugin-action': 'refresh',
              },
              refreshing ? t('checking') : t('refresh'),
            ),
          ),
        ),
        error !== null
          ? h(
              'div',
              { className: 'dsh-pu-notice dsh-pu-notice-error', role: 'alert' },
              t('loadFailed', { message: error }),
            )
          : null,
        staleError !== null
          ? h(
              'div',
              { className: 'dsh-pu-notice', role: 'status' },
              t('staleWarning', { message: staleError }),
            )
          : null,
        otherErrors.map((message, index) =>
          h(
            'div',
            { className: 'dsh-pu-notice dsh-pu-notice-error', role: 'alert', key: `err-${index}` },
            message,
          ),
        ),
        managerUnavailable
          ? h('div', { className: 'dsh-pu-notice', role: 'status' }, t('managerUnavailable'))
          : null,
        needsInstall
          ? h('div', { className: 'dsh-pu-notice', role: 'status' }, t('installUnavailable'))
          : null,
        packages.length === 0
          ? h('div', { className: 'dsh-pu-empty' }, t('empty'))
          : h(
              'ul',
              { className: 'dsh-pu-list' },
              packages.map((pkg) => {
                const title = packageTitle(pkg, t)
                const desc = packageDescription(pkg, t)
                const latest = pkg.latest
                const canAct =
                  pkg.action !== null && latest !== null && installAvailable && !managerUnavailable
                const canOpen = pkg.installed === true && typeof props.openPackage === 'function'
                return h(
                  'li',
                  {
                    key: pkg.name,
                    className: 'dsh-pu-card',
                    'data-plugin': pkg.dir,
                    'data-status': pkg.status,
                  },
                  h(
                    'div',
                    { className: 'dsh-pu-card-main' },
                    h(
                      'div',
                      { className: 'dsh-pu-card-head' },
                      h('span', { className: 'dsh-pu-name' }, title),
                      h(
                        'span',
                        { className: `dsh-pu-status dsh-pu-status-${pkg.status}` },
                        statusText(pkg, t),
                      ),
                    ),
                    h('code', { className: 'dsh-pu-package' }, pkg.name),
                    desc === '' ? null : h('p', { className: 'dsh-pu-desc' }, desc),
                    h(
                      'div',
                      { className: 'dsh-pu-version-row' },
                      h(
                        'span',
                        { className: 'dsh-pu-version' },
                        pkg.installed
                          ? t('installedAt', { version: pkg.installedVersion ?? '?' })
                          : t('notInstalled'),
                      ),
                      latest === null
                        ? h('span', { className: 'dsh-pu-version-target' }, t('noRelease'))
                        : h(
                            'span',
                            { className: 'dsh-pu-version-target' },
                            t('latestAt', { version: latest.version }),
                          ),
                      h('span', { className: 'dsh-pu-source' }, sourceText(pkg, t)),
                      latest?.publishedAt
                        ? h(
                            'span',
                            { className: 'dsh-pu-date' },
                            t('publishedAt', { date: formatDate(latest.publishedAt) }),
                          )
                        : null,
                    ),
                    pkg.status === 'local'
                      ? h('p', { className: 'dsh-pu-note' }, t('localNote'))
                      : null,
                    pkg.status === 'unavailable'
                      ? h('p', { className: 'dsh-pu-note' }, t('noReleaseNote'))
                      : null,
                  ),
                  h(
                    'div',
                    { className: 'dsh-pu-card-actions' },
                    canAct
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-pu-button dsh-pu-button-primary',
                            onClick: () => openInstall(pkg),
                            'data-plugin-action': pkg.action,
                          },
                          actionLabel(pkg, t),
                        )
                      : null,
                    canOpen
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-pu-button',
                            onClick: () => props.openPackage(pkg.name),
                          },
                          t('details'),
                        )
                      : null,
                  ),
                )
              }),
            ),
      )
    }

    /**
     * Cockpit page wrapper: the updater UI expects the Plugins page's
     * `install` dialog owner prop. In the cockpit we call the plugin manager
     * directly and show a compact status notice instead of opening that dialog.
     */
    function CockpitUpdaterPage(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const [status, setStatus] = React.useState(null)
      const directInstall = props.install

      const install = React.useCallback(
        (target) => {
          if (typeof directInstall !== 'function' || !target) return
          const title = target.title ?? target.spec
          const version = target.version ?? ''
          setStatus({ phase: 'installing', title, version })
          Promise.resolve(directInstall(target)).then(
            (result) => {
              if (result && result.ok === false) {
                setStatus({ phase: 'error', message: result.error?.message ?? t('installFailedGeneric') })
                return
              }
              const value = result && result.ok === true ? result.value : result
              if (!value) {
                setStatus({ phase: 'error', message: t('installFailedGeneric') })
                return
              }
              if (value.application === 'failed' || value.application === 'cancelled') {
                setStatus({
                  phase: 'error',
                  message: value.error?.message ?? t('installFailedGeneric'),
                })
                return
              }
              setStatus({
                phase: value.application === 'restart-required' ? 'restart' : 'done',
                title,
                version,
              })
            },
            (error) => {
              setStatus({ phase: 'error', message: messageOf(error) })
            },
          )
        },
        [directInstall, t],
      )

      const notice =
        status === null
          ? null
          : h(
              'div',
              {
                className:
                  status.phase === 'error'
                    ? 'dsh-pu-notice dsh-pu-notice-error'
                    : 'dsh-pu-notice',
                role: status.phase === 'error' ? 'alert' : 'status',
              },
              status.phase === 'installing'
                ? t('installStart', { title: status.title, version: status.version })
                : status.phase === 'error'
                  ? t('installFailed', { message: status.message })
                  : status.phase === 'restart'
                    ? t('installRestart', { title: status.title, version: status.version })
                    : t('installDone', { title: status.title, version: status.version }),
            )

      return h(
        'div',
        { className: 'dsh-pu-cockpit' },
        notice,
        h(PluginUpdaterTab, {
          ...props,
          install: typeof directInstall === 'function' ? install : undefined,
        }),
      )
    }

    return {
      name: '@xirizhi/dsh-plugin-updater',
      inject: ['slots', 'locale', 'remote'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'plugin-updater: dictionaries')
        const t = ctx.locale.bind(NS)

        ctx.effect(() => {
          const style = document.createElement('style')
          style.setAttribute('data-dsh-plugin-updater', '')
          style.textContent = CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'plugin-updater: styles')

        const listeners = new Set()
        const notify = () => {
          for (const listener of [...listeners]) {
            try {
              listener()
            } catch {
              // A listener failure must not block other tabs.
            }
          }
        }
        ctx.effect(() => {
          const disposers = [
            ctx.remote.$on('plugin-manager/changed', notify),
            ctx.on('connection/reset', notify),
          ]
          return () => {
            for (const dispose of disposers) {
              try {
                dispose?.()
              } catch {
                // best effort
              }
            }
          }
        }, 'plugin-updater: host invalidations')
        const face = {
          subscribe(listener) {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
        }

        // `remote.pluginManager` is optional: without it the page still lists
        // releases, but the install action stays unavailable.
        let directInstall
        if (typeof ctx.inject === 'function') {
          ctx.inject(['remote.pluginManager'], (scope) => {
            const manager = scope.remote?.pluginManager
            if (typeof manager?.installBundle !== 'function') return
            directInstall = (target) => manager.installBundle(target.spec, { enabled: true })
            scope.effect(() => () => {
              directInstall = undefined
            }, 'plugin-updater: install capability')
          })
        }

        ctx.slots.inject('cockpit.page', () =>
          ctx.slots.register(
            {
              name: 'cockpit.page',
              key: 'plugin-updater',
              order: 40,
              label: () => t('title'),
              locale: NS,
              inject: () => ({ ...face, install: directInstall }),
            },
            CockpitUpdaterPage,
          ),
        )
      },
    }
  },
})
