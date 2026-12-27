/**
 * 驾驶舱「凭证库」页（`cockpit.page` key `credentials-vaultwarden`，order 30，标签「凭证库」）。
 *
 * 旧包 `packages/dsh-credentials-vaultwarden/client/client.js`（1764 行）的页面半边，CR2 拆进
 * `modules/credentials/src/client/`：
 *   - 页面容器与本文件：状态徽标、横幅、提示条、两个标签、样式注入；
 *   - 数据与动作：`useVault.ts`（列表/状态/标签/明文）+ `useVaultDialog.ts`（六种对话框）；
 *   - 视图：`CredentialsPanel.tsx`（凭证表）、`RecordsPanel.tsx`（私有状态只读表）；
 *   - 对话框：`CredentialDialogs.tsx`、`RecordDialog.tsx`、`SettingsDialog.tsx`；
 *   - 纯逻辑：`view.ts`（校验/错误码/时间/过滤）、`api.ts`（8 条 Host 路由）、`translate.ts`；
 *   - 文案：`../shared/messages.ts`、样式：`styles.ts`。
 *
 * 阶段 2 试点（DSG4）：按钮、徽标、横幅/提示、标签栏与全部对话框改用共享组件
 * `@dsh-harness/ui-react`（外观来自 `.ds-*` kit，模态行为来自宿主 `useModalLayer`）；页面只保留
 * 布局样式与旧的行为控制器。
 *
 * 与旧客户端的两处结构差别（行为不变）：
 *   1. 文案不再来自 `ctx.locale`（新架构的页面组件拿不到 props），改由 `createCredentialsTranslate()`
 *      从 `<html lang>` / `navigator.language` 取语言；页面标签「凭证库」由 `module.json` 声明。
 *   2. 样式不再在插件 `apply` 里注入，改成页面挂载时的 `useEffect`，卸载时移除 —— 所以页面
 *      **必须**在根元素上，重进页面时样式重新注入（可重入）。
 *
 * 默认关（CR2）：门面行的默认后端是 `local`；此时状态 `backend === 'local'`，页面显示
 * `backendOffTitle`/`backendOffHint` 而不是空的凭证表（见 `CredentialsPanel`）。
 *
 * 可重入（M0 V1）：组件没有模块级副作用；样式、定时器都落在 effect 里并清理。
 * 脱敏：明文只在 `useVault.revealed` / `dialog.revealed` 里；对话框标题/说明永远不传明文。
 */
import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { Badge, Button, StatusAlert, Tabs } from '@dsh-harness/ui-react'
import type { TabItem } from '@dsh-harness/ui-react'
import { CREDENTIALS_CSS, STYLE_ATTRIBUTE } from './styles.ts'
import { createCredentialsTranslate } from './translate.ts'
import { useVault } from './useVault.ts'
import { badgeTone, errorText, isVaultwardenBackend, stateLabel } from './view.ts'
import { CredentialsPanel } from './CredentialsPanel.tsx'
import { RecordsPanel } from './RecordsPanel.tsx'
import { CredentialDialogs } from './CredentialDialogs.tsx'
import { RecordDialog } from './RecordDialog.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'

/** 注入样式：已注入过（同属性节点）就复用它，卸载时一起移除。 */
function ensureStyles(): { remove?: () => void } | null {
  if (typeof document === 'undefined' || !document.head || typeof document.createElement !== 'function') return null
  if (typeof document.querySelector === 'function') {
    const existing = document.querySelector(`style[${STYLE_ATTRIBUTE}]`)
    if (existing) return existing
  }
  const style = document.createElement('style')
  style.setAttribute(STYLE_ATTRIBUTE, '')
  style.textContent = CREDENTIALS_CSS
  document.head.appendChild(style)
  return style
}

/** 标签面板 id（`Tabs` 的 `aria-controls` 与面板 `id` 共用这一份）。 */
export function panelIdFor(value: string): string {
  return `dsh-cv-panel-${value}`
}

export function CredentialsPage() {
  const t = createCredentialsTranslate()
  const vault = useVault(t)
  const { stateValue, stateName, stateError, readOnly, refreshing, notice, tab, creds, records } = vault

  useEffect(() => {
    const style = ensureStyles()
    return () => {
      if (style && typeof style.remove === 'function') style.remove()
    }
  }, [])

  const banners: ReactNode[] = []
  if (stateError !== null) {
    banners.push(
      <StatusAlert
        key="state-error"
        tone="danger"
        action={<Button onClick={() => void vault.loadState()}>{t('retry')}</Button>}
      >
        {errorText(stateError, t)}
      </StatusAlert>,
    )
  }
  // 「未配置」横幅只给 vaultwarden 后端（真的在等 serverUrl/account/password 时）。
  // 默认 local 后端下 `/state` 也是 `unconfigured`，但那时正确的口径是面板里的
  // `backendOffTitle`/`backendOffHint`（带 backend 条件）—— 不再同时显示旧的 `unconfiguredHint`（L1）。
  if (stateValue !== null && stateName === 'unconfigured' && isVaultwardenBackend(stateValue)) {
    banners.push(
      <StatusAlert key="unconfigured" tone="warn">
        {t('unconfiguredHint')}
      </StatusAlert>,
    )
  }
  if (stateValue !== null && (stateName === 'degraded' || stateName === 'error')) {
    const detail =
      stateValue.lastError && typeof stateValue.lastError === 'object' && typeof stateValue.lastError.code === 'string'
        ? errorText(stateValue.lastError.code, t)
        : t('degradedHint')
    banners.push(
      <StatusAlert
        key="degraded"
        tone="danger"
        action={<Button onClick={() => void vault.refreshAll()}>{t('retry')}</Button>}
      >
        {`${stateLabel(stateName, t)}：${detail}`}
      </StatusAlert>,
    )
  }
  if (stateValue !== null && stateName === 'connecting') {
    banners.push(
      <StatusAlert key="connecting" tone="info">
        {t('stateConnecting')}
      </StatusAlert>,
    )
  }
  if (readOnly) {
    banners.push(
      <StatusAlert key="readonly" tone="warn">
        {t('readOnlyBanner')}
      </StatusAlert>,
    )
  }

  const noticeNode =
    notice === null ? null : (
      <StatusAlert
        tone={notice.kind === 'ok' ? 'ok' : 'danger'}
        action={(
          <Button variant="ghost" size="sm" aria-label={t('close')} onClick={() => vault.setNotice(null)}>
            ×
          </Button>
        )}
      >
        {typeof notice.textKey === 'string' ? t(notice.textKey) : errorText(notice.code, t)}
      </StatusAlert>
    )

  let dialogNode: ReactNode = null
  if (vault.dialog !== null) {
    if (vault.dialog.type === 'record') dialogNode = <RecordDialog t={t} vault={vault} />
    else if (vault.dialog.type === 'settings') dialogNode = <SettingsDialog t={t} vault={vault} />
    else dialogNode = <CredentialDialogs t={t} vault={vault} />
  }

  const tabs: TabItem[] = [
    {
      value: 'credentials',
      label: (
        <span className="dsh-cv-tab-label">
          {t('tabCredentials')}
          {creds === null ? null : <span className="dsh-cv-count">{String(vault.credItems.length)}</span>}
        </span>
      ),
    },
    {
      value: 'private',
      label: (
        <span className="dsh-cv-tab-label">
          {t('tabPrivate')}
          {records === null ? null : <span className="dsh-cv-count">{String(records.length)}</span>}
        </span>
      ),
    },
  ]

  return (
    <div className="dsh-cv-page dsh-ds" data-harness-page="credentials:credentials-vaultwarden">
      <div className="dsh-cv-inner">
        <div className="dsh-cv-head">
          <div className="dsh-cv-heading">
            <h1 className="dsh-cv-title">{t('pageTitle')}</h1>
            <p className="dsh-cv-intro">{t('pageIntro')}</p>
          </div>
          <div className="dsh-cv-head-actions">
            <Badge tone={badgeTone(stateName)}>{stateLabel(stateName, t)}</Badge>
            <Button onClick={vault.openSettings}>{t('connectionSettings')}</Button>
            <Button
              loading={refreshing}
              aria-label={t('refreshLabel')}
              onClick={() => void vault.refreshAll()}
            >
              {refreshing ? t('refreshingList') : t('refreshList')}
            </Button>
          </div>
        </div>
        {banners.length > 0 ? banners : null}
        {noticeNode}
        <Tabs
          items={tabs}
          value={tab}
          onChange={(value) => vault.selectTab(value as typeof tab)}
          label={t('tabsLabel')}
          variant="pill"
          panelId={panelIdFor}
        />
        {tab === 'credentials' ? <CredentialsPanel t={t} vault={vault} /> : <RecordsPanel t={t} vault={vault} />}
      </div>
      {dialogNode}
    </div>
  )
}
