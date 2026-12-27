/**
 * 「插件更新」列表的一行（搬自旧包 `client/client.js` 的 `packages.map(...)` 渲染）。
 *
 * 一个受管条目：标题、状态徽标、包名、描述、已安装版本 / 最新 Release / 来源 / 日期、
 * 备注（本地安装、尚无 Release）与动作按钮（更新 / 安装 / 重新安装）。
 *
 * 阶段 2 试点：卡片/徽标/按钮改用共享组件（Card / Badge / Button）；行根保留
 * `data-plugin` / `data-status`，动作按钮保留 `data-plugin-action`。
 */

import { Badge, Button, Card } from '@dsh-harness/ui-react'
import type { BadgeTone } from '@dsh-harness/ui-react'
import type { PackageState } from '../shared/types.ts'
import {
  actionLabel,
  formatDate,
  packageDescription,
  packageTitle,
  sourceText,
  statusText,
} from './view.ts'
import type { Translate } from './view.ts'

export interface UpdaterItemProps {
  readonly pkg: PackageState
  readonly t: Translate
  readonly busy?: boolean
  readonly managerUnavailable?: boolean
  readonly onUpdate: (pkg: PackageState) => void
}

/** 状态 → 徽标色调：可更新用强调色，最新用成功色，其余保持中性。 */
export function statusTone(status: PackageState['status']): BadgeTone {
  if (status === 'update') return 'accent'
  if (status === 'current') return 'ok'
  return 'neutral'
}

export function UpdaterItem({ pkg, t, busy, managerUnavailable, onUpdate }: UpdaterItemProps) {
  const title = packageTitle(pkg, t)
  const desc = packageDescription(pkg, t)
  const latest = pkg.latest
  const canAct =
    pkg.action !== null && latest !== null && managerUnavailable !== true && busy !== true

  return (
    <li className="dsh-pu-row" data-plugin={pkg.dir} data-status={pkg.status}>
      <Card className="dsh-pu-item">
        <div className="dsh-pu-card-main">
          <div className="dsh-pu-card-head">
            <span className="dsh-pu-name">{title}</span>
            <Badge tone={statusTone(pkg.status)}>{statusText(pkg, t)}</Badge>
          </div>
          <code className="dsh-pu-package">{pkg.name}</code>
          {desc === '' ? null : <p className="dsh-pu-desc">{desc}</p>}
          <div className="dsh-pu-version-row">
            <span className="dsh-pu-version">
              {pkg.installed
                ? t('installedAt', { version: pkg.installedVersion ?? '?' })
                : t('notInstalled')}
            </span>
            {latest === null ? (
              <span className="dsh-pu-version-target">{t('noRelease')}</span>
            ) : (
              <span className="dsh-pu-version-target">
                {t('latestAt', { version: latest.version })}
              </span>
            )}
            <span className="dsh-pu-source">{sourceText(pkg, t)}</span>
            {latest?.publishedAt ? (
              <span className="dsh-pu-date">
                {t('publishedAt', { date: formatDate(latest.publishedAt) })}
              </span>
            ) : null}
          </div>
          {pkg.status === 'local' ? <p className="dsh-pu-note">{t('localNote')}</p> : null}
          {pkg.status === 'unavailable' ? <p className="dsh-pu-note">{t('noReleaseNote')}</p> : null}
        </div>
        <div className="dsh-pu-card-actions">
          {canAct ? (
            <Button
              variant="primary"
              onClick={() => onUpdate(pkg)}
              data-plugin-action={pkg.action}
            >
              {actionLabel(pkg, t)}
            </Button>
          ) : null}
        </div>
      </Card>
    </li>
  )
}
