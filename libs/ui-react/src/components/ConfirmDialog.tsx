import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from './Button.tsx'
import { Checkbox } from './Checkbox.tsx'
import { Dialog } from './Dialog.tsx'

export interface ConfirmDialogProps {
  open: boolean
  title: string
  description?: ReactNode
  confirmLabel: string
  cancelLabel?: string
  /** 危险操作：确认按钮用 danger 样式。 */
  tone?: 'default' | 'danger'
  /** 进行中：按钮 loading、禁用关闭（Escape/遮罩/取消），防重复提交。 */
  busy?: boolean
  /** 提供时要求先勾选该项才能确认（危险操作二次确认）。 */
  acknowledgeLabel?: string
  onConfirm: () => void
  onCancel: () => void
}

/**
 * 确认对话框（组合 Dialog + Button + 可选 Checkbox）。
 * 危险操作用 tone="danger"，并建议配 acknowledgeLabel 做二次确认；
 * busy 期间不能通过 Escape/遮罩/取消关闭，确认按钮也禁用，避免重复提交。
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = '取消',
  tone = 'default',
  busy = false,
  acknowledgeLabel,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [acknowledged, setAcknowledged] = useState(false)
  useEffect(() => {
    if (!open) setAcknowledged(false)
  }, [open])
  const needsAck = acknowledgeLabel !== undefined
  const confirmDisabled = busy || (needsAck && !acknowledged)
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      size="md"
      busy={busy}
      showClose={false}
      footer={(
        <>
          <Button variant="ghost" modalAutofocus={!needsAck} disabled={busy} onClick={onCancel}>{cancelLabel}</Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={busy}
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      )}
    >
      {description !== undefined && <p className="ds-dialog__text">{description}</p>}
      {needsAck && (
        <Checkbox
          checked={acknowledged}
          onChange={setAcknowledged}
          label={acknowledgeLabel}
          disabled={busy}
          modalAutofocus
        />
      )}
    </Dialog>
  )
}
