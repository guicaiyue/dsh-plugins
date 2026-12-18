// dsh-credentials-vaultwarden — Client half.
//
// Registers a Status section under Settings → Vaultwarden credentials. It only
// talks to the authenticated Host route /api/credentials-vaultwarden/state and
// never sees or renders a password, token, key, or record payload.
window.__ModuleLoader__.load({
  id: '@xirizhi/dsh-credentials-vaultwarden',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'credentialsVaultwarden'
    const API = '/api/credentials-vaultwarden/state'
    const POLL_MS = 10000

    const zh = {
      sectionTitle: 'Vaultwarden 凭证',
      status: '状态',
      stateUnconfigured: '未配置',
      stateConnecting: '连接中',
      stateReady: '已连接',
      stateDegraded: '降级（仅缓存）',
      stateError: '错误',
      server: '服务器',
      account: '账号',
      lastSync: '上次同步',
      never: '从未',
      refs: '引用（refs）',
      records: '记录（records）',
      legacy: '旧 .credentials.yaml',
      legacyAvailable: '可用（只读回退）',
      legacyUnavailable: '不可用',
      legacyImported: '已导入',
      legacyNotImported: '未导入',
      readOnly: '只读',
      readOnlyHint: '开启只读后，来自 DSH 的所有写入都会被拒绝。如果旧凭证文件尚未迁移，它仍可只读回退；关闭只读后才会执行迁移。',
      refresh: '刷新 / 重连',
      refreshing: '刷新中…',
      retry: '重试',
      loading: '加载中…',
      loadFailed: '无法读取状态：{message}',
      actionFailed: '操作失败：{message}',
      error: '最近错误',
      unknown: '未知',
    }

    const en = {
      sectionTitle: 'Vaultwarden credentials',
      status: 'Status',
      stateUnconfigured: 'Not configured',
      stateConnecting: 'Connecting',
      stateReady: 'Connected',
      stateDegraded: 'Degraded (cache only)',
      stateError: 'Error',
      server: 'Server',
      account: 'Account',
      lastSync: 'Last sync',
      never: 'Never',
      refs: 'References',
      records: 'Records',
      legacy: 'Legacy .credentials.yaml',
      legacyAvailable: 'Available (read-only fallback)',
      legacyUnavailable: 'Not available',
      legacyImported: 'Imported',
      legacyNotImported: 'Not imported',
      readOnly: 'Read-only',
      readOnlyHint: 'When read-only is on, all writes from DSH are refused. If the legacy file has not been migrated, it stays available read-only; turn read-only off to let migration run.',
      refresh: 'Refresh / reconnect',
      refreshing: 'Refreshing…',
      retry: 'Retry',
      loading: 'Loading…',
      loadFailed: 'Could not read status: {message}',
      actionFailed: 'Action failed: {message}',
      error: 'Last error',
      unknown: 'Unknown',
    }

    const CSS = `
.dsh-cv{display:flex;flex-direction:column;gap:14px;max-width:760px;color:var(--dsw-alias-label-primary);font-size:13px;}
.dsh-cv-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;}
.dsh-cv-head h3{margin:0;font-size:14px;}
.dsh-cv-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
.dsh-cv-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;padding:5px 10px;cursor:pointer;}
.dsh-cv-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);}
.dsh-cv-btn:disabled{opacity:.55;cursor:default;}
.dsh-cv-card{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:12px 14px;display:flex;flex-direction:column;gap:8px;}
.dsh-cv-row{display:grid;grid-template-columns:minmax(110px,170px) 1fr;gap:10px;align-items:baseline;}
.dsh-cv-label{color:var(--dsw-alias-label-secondary);font-size:12px;}
.dsh-cv-value{min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);}
.dsh-cv-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;}
.dsh-cv-muted{color:var(--dsw-alias-label-tertiary);font-size:11.5px;}
.dsh-cv-error{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:1.5;}
.dsh-cv-state{border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:1px 8px;font-size:11.5px;display:inline-block;}
.dsh-cv-state-ready{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary);}
.dsh-cv-state-degraded,.dsh-cv-state-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}
.dsh-cv-switch{appearance:none;display:inline-flex;align-items:center;gap:8px;border:0;background:transparent;padding:0;font:inherit;color:var(--dsw-alias-label-primary);cursor:pointer;}
.dsh-cv-switch:disabled{opacity:.55;cursor:default;}
.dsh-cv-track{width:30px;height:17px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);position:relative;flex:0 0 auto;}
.dsh-cv-knob{position:absolute;top:1px;left:1px;width:13px;height:13px;border-radius:50%;background:var(--dsw-alias-label-secondary);transition:transform .12s ease;}
.dsh-cv-switch[aria-checked="true"] .dsh-cv-track{border-color:var(--dsw-alias-brand-primary);}
.dsh-cv-switch[aria-checked="true"] .dsh-cv-knob{transform:translateX(13px);background:var(--dsw-alias-brand-primary);}
.dsh-cv-hint{margin:0;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.5;}
@media (max-width:720px){
  .dsh-cv-row{grid-template-columns:1fr;gap:2px;}
}
`

    function ensureStyles() {
      if (typeof document === 'undefined' || !document.head || typeof document.createElement !== 'function') return null
      if (typeof document.querySelector === 'function') {
        const existing = document.querySelector('style[data-dsh-credentials-vaultwarden]')
        if (existing) return existing
      }
      const style = document.createElement('style')
      style.setAttribute('data-dsh-credentials-vaultwarden', '')
      style.textContent = CSS
      document.head.appendChild(style)
      return style
    }

    const STATE_KEYS = {
      unconfigured: 'stateUnconfigured',
      connecting: 'stateConnecting',
      ready: 'stateReady',
      degraded: 'stateDegraded',
      error: 'stateError',
    }

    function stateLabel(state, t) {
      return t(STATE_KEYS[state] ?? 'unknown')
    }

    function formatTime(value, t) {
      if (typeof value !== 'string' || value.length === 0) return t('never')
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return t('unknown')
      try {
        return date.toLocaleString()
      } catch {
        return value
      }
    }

    async function callState(method, body) {
      const init = {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json' },
      }
      if (body !== undefined) {
        init.headers['content-type'] = 'application/json'
        init.body = JSON.stringify(body)
      }
      const response = await fetch(API, init)
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || !payload || payload.ok !== true) {
        const code = payload && payload.error && typeof payload.error.code === 'string'
          ? payload.error.code
          : `http-${response.status}`
        const error = new Error(code)
        error.code = code
        throw error
      }
      return payload.value
    }

    function row(key, label, value, extraClass) {
      return h(
        'div',
        { className: 'dsh-cv-row', key },
        h('div', { className: 'dsh-cv-label' }, label),
        h('div', { className: `dsh-cv-value${extraClass === undefined ? '' : ` ${extraClass}`}` }, value),
      )
    }

    function noticeMessage(notice, t) {
      if (!notice || typeof notice !== 'object') return t('actionFailed', { message: 'unknown' })
      const key = notice.kind === 'load' ? 'loadFailed' : 'actionFailed'
      return t(key, { message: notice.code ?? 'unknown' })
    }

    function VaultwardenSection(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const [data, setData] = React.useState(null)
      const [phase, setPhase] = React.useState('loading')
      const [notice, setNotice] = React.useState(null)
      const [busy, setBusy] = React.useState(null)
      const requestId = React.useRef(0)

      const load = React.useCallback(async (silent) => {
        const id = ++requestId.current
        if (!silent) setPhase((current) => (current === 'ready' ? current : 'loading'))
        try {
          const value = await callState('GET')
          if (requestId.current !== id) return
          if (value && typeof value === 'object') setData(value)
          setPhase('ready')
          setNotice(null)
        } catch (error) {
          if (requestId.current !== id) return
          setNotice({ kind: 'load', code: error && error.code ? String(error.code) : 'load-failed' })
          setPhase((current) => (current === 'ready' ? current : 'error'))
        }
      }, [])

      React.useEffect(() => {
        load(false)
        const timer = setInterval(() => {
          if (typeof document === 'undefined' || document.visibilityState === 'visible') load(true)
        }, POLL_MS)
        return () => clearInterval(timer)
      }, [load])

      const runAction = React.useCallback(async (body) => {
        setBusy(body.action)
        setNotice(null)
        try {
          const value = await callState('POST', body)
          if (value && typeof value === 'object') setData(value)
          setPhase('ready')
        } catch (error) {
          setNotice({ kind: 'action', code: error && error.code ? String(error.code) : 'action-failed' })
        } finally {
          setBusy(null)
        }
      }, [])

      const refreshButton = h(
        'button',
        {
          type: 'button',
          className: 'dsh-cv-btn',
          disabled: busy !== null || phase === 'loading',
          onClick: () => runAction({ action: 'refresh' }),
        },
        busy === 'refresh' ? t('refreshing') : t('refresh'),
      )

      const head = h(
        'div',
        { className: 'dsh-cv-head' },
        h('h3', null, t('sectionTitle')),
        h('div', { className: 'dsh-cv-actions' }, refreshButton),
      )

      if (data === null) {
        const loading = phase === 'loading'
        const retry = h(
          'button',
          { type: 'button', className: 'dsh-cv-btn', onClick: () => load(false) },
          t('retry'),
        )
        return h(
          'div',
          { className: 'dsh-cv' },
          head,
          loading
            ? h('p', { className: 'dsh-cv-muted' }, t('loading'))
            : h('div', { className: 'dsh-cv-card' },
                h('p', { className: 'dsh-cv-error' }, noticeMessage(notice, t)),
                retry),
        )
      }

      const legacy = data.legacy && typeof data.legacy === 'object' ? data.legacy : {}
      const counts = data.counts && typeof data.counts === 'object' ? data.counts : {}
      const state = typeof data.state === 'string' ? data.state : 'unknown'
      const legacyText = `${legacy.available === true ? t('legacyAvailable') : t('legacyUnavailable')} · ${
        legacy.imported === true ? t('legacyImported') : t('legacyNotImported')}`
      const readOnly = data.readOnly === true

      return h(
        'div',
        { className: 'dsh-cv' },
        head,
        notice === null
          ? null
          : h('p', { className: 'dsh-cv-error' }, noticeMessage(notice, t)),
        h(
          'div',
          { className: 'dsh-cv-card' },
          row('status', t('status'), h('span', {
            className: `dsh-cv-state dsh-cv-state-${state === 'ready' ? 'ready' : state === 'degraded' || state === 'error' ? state : 'other'}`,
          }, stateLabel(state, t))),
          row('server', t('server'), typeof data.serverUrl === 'string' && data.serverUrl.length > 0 ? data.serverUrl : t('unknown'), 'dsh-cv-mono'),
          row('account', t('account'), typeof data.account === 'string' && data.account.length > 0 ? data.account : t('unknown'), 'dsh-cv-mono'),
          row('lastSync', t('lastSync'), formatTime(data.lastSyncAt, t)),
          row('refs', t('refs'), String(typeof counts.refs === 'number' ? counts.refs : 0)),
          row('records', t('records'), String(typeof counts.records === 'number' ? counts.records : 0)),
          row('legacy', t('legacy'), legacyText),
          data.lastError && typeof data.lastError === 'object'
            ? row('lastError', t('error'), typeof data.lastError.code === 'string' ? data.lastError.code : t('unknown'), 'dsh-cv-mono')
            : null,
        ),
        h(
          'div',
          { className: 'dsh-cv-card' },
          h(
            'button',
            {
              type: 'button',
              role: 'switch',
              'aria-checked': readOnly ? 'true' : 'false',
              className: 'dsh-cv-switch',
              disabled: busy !== null,
              onClick: () => runAction({ action: 'setReadOnly', readOnly: !readOnly }),
            },
            h('span', { className: 'dsh-cv-track' }, h('span', { className: 'dsh-cv-knob' })),
            h('span', null, t('readOnly')),
          ),
          h('p', { className: 'dsh-cv-hint' }, t('readOnlyHint')),
        ),
      )
    }

    return {
      name: '@xirizhi/dsh-credentials-vaultwarden',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          const style = ensureStyles()
          return () => {
            if (style && typeof style.remove === 'function') style.remove()
          }
        }, 'credentials-vaultwarden: styles')
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'credentials-vaultwarden: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'credentials-vaultwarden',
              order: 40,
              label: () => t('sectionTitle'),
              locale: NS,
            },
            VaultwardenSection,
          ),
        )
      },
    }
  },
})
