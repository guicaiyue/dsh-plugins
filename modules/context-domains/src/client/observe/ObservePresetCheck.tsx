import { Badge, Button, Card, Dialog, EmptyState, Skeleton, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useState } from 'react'
import type { ObservePresetCheckResult, ObservePresetTargetCheck, ObservePresetSource } from '../../shared/observe/types.ts'
import { contextRequest, errorMessage, formatDate } from './api.ts'

function sourceLabel(source: ObservePresetSource): string {
  if (source === 'header') return '会话头记录'
  if (source === 'selection-event') return '选择事件还原'
  return '未记录'
}

function TargetCard({ target }: { target: ObservePresetTargetCheck }) {
  const registration = target.registered === null
    ? <Badge tone="warn">宿主清单未读到</Badge>
    : target.registered
      ? <Badge tone="ok">宿主已注册</Badge>
      : <Badge tone="danger">宿主未注册</Badge>
  const customText = target.custom === undefined
    ? undefined
    : target.custom.inStore
      ? `本模块自定义 Preset：${target.custom.name ?? '未命名'} · 当前 v${target.custom.version ?? '?'}（注册 ID ${target.custom.presetId ?? target.id}）`
      : `不在当前 Profile 的本模块 agents.json 生效配置中${target.id.startsWith('hc-') ? '' : '（非本模块稳定 ID）'}`
  return (
    <Card title={target.name !== undefined && target.name !== target.id ? `${target.name}（${target.id}）` : target.id}>
      <div className="cdx-so-stack">
        <div className="cdx-so-badges">
          {target.roles.map((role) => <Badge key={role} tone={role === 'initial' ? 'accent' : 'neutral'}>{role === 'initial' ? '初始预设' : '当前预设'}</Badge>)}
          {target.isDefault === true && <Badge tone="accent">全局默认</Badge>}
        </div>
        <dl className="cdx-so-meta-line">
          <div><dt>宿主注册状态</dt><dd className="cdx-so-badges">{registration}</dd></div>
          <div><dt>声明插件行</dt><dd>{target.composition === undefined
            ? '未读取'
            : `${target.composition.rowCount} 行（启用 ${target.composition.enabledCount} · 停用 ${target.composition.disabledCount}）`}</dd></div>
        </dl>
        {target.description !== undefined && <p className="cdx-so-muted">{target.description}</p>}
        {customText !== undefined && (
          <p className="cdx-so-muted">{customText}</p>
        )}
        {target.broken !== undefined && (
          <p className="cdx-so-muted">装配诊断（broken）：{target.broken}</p>
        )}
      </div>
    </Card>
  )
}

export function ObservePresetCheckDialog({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const [data, setData] = useState<ObservePresetCheckResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setBusy(true)
    contextRequest<ObservePresetCheckResult>(`/observe/preset?sessionId=${encodeURIComponent(sessionId)}`, undefined, controller.signal).then(
      (value) => { if (!controller.signal.aborted) { setData(value); setError('') } },
      (cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)) },
    ).finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => controller.abort()
  }, [sessionId, attempt])

  return (
    <Dialog
      open
      title="Preset 预设检查"
      description="从会话头与已提交事件追溯最开始预设，并核对当前预设与宿主注册状态（只读，不修改会话）。"
      size="lg"
      onClose={onClose}
      footer={(
        <>
          <Button size="md" variant="ghost" loading={busy} onClick={() => setAttempt((n) => n + 1)}>重新检查</Button>
          <Button size="md" variant="primary" onClick={onClose}>关闭</Button>
        </>
      )}
    >
      <div className="cdx-so-stack" data-testid="preset-check-body">
        {data === null && busy && (
          <div className="cdx-so-stack" role="status">
            <p className="cdx-so-muted">正在读取会话预设事件与宿主注册状态…</p>
            <Skeleton variant="block" />
          </div>
        )}
        {error !== '' && (
          <StatusAlert tone="danger" title="预设检查读取失败">{error}</StatusAlert>
        )}
        {data !== null && (
          <>
            <Card title="追溯结果">
              <div className="cdx-so-stack">
                <dl className="cdx-so-meta-line">
                  <div><dt>最开始预设</dt><dd className="cdx-so-badges"><strong>{data.initialPreset ?? '未记录'}</strong><Badge tone={data.initialSource === 'unrecorded' ? 'warn' : 'neutral'}>{sourceLabel(data.initialSource)}</Badge></dd></div>
                  <div><dt>当前记录预设</dt><dd className="cdx-so-badges"><strong>{data.currentPreset ?? '未记录'}</strong><Badge tone="neutral">{sourceLabel(data.currentSource)}</Badge></dd></div>
                  <div><dt>实时挂载预设</dt><dd>{data.livePreset ?? (data.running ? '未读到' : '会话未运行（冷会话看记录预设）')}</dd></div>
                  <div><dt>首轮锁定状态</dt><dd>{data.started ? '已锁定（首轮已开始，不能再切换）' : '未锁定（首轮前仍可切换）'}</dd></div>
                  <div><dt>宿主全局默认</dt><dd>{data.globalDefaultPreset ?? (data.globalDefaultStatus === 'not-configured' ? '未配置' : '未读到')}</dd></div>
                </dl>
              </div>
            </Card>

            {data.findings.map((item, index) => (
              <StatusAlert key={index} tone={item.tone}>{item.text}</StatusAlert>
            ))}
            {data.reasons.length > 0 && (
              <StatusAlert tone="info" title="检查降级说明">{data.reasons.join('；')}</StatusAlert>
            )}

            <section className="cdx-so-stack" aria-label="目标预设检查">
              <h4 className="cdx-so-h4">目标预设注册与配置核对</h4>
              {data.targets.length === 0
                ? <EmptyState title="没有可核对的预设 ID" description="会话事件和会话头里都没有记录预设 ID。" />
                : data.targets.map((target) => <TargetCard key={target.id} target={target} />)}
            </section>

            <Card title={`预设选择时间线（共 ${data.selectionTotal} 条）`}>
              <div className="cdx-so-stack">
                {data.selections.length === 0
                  ? <p className="cdx-so-muted">没有 agent-preset/selected 事件。{data.headerPreset !== undefined ? `该会话自创建起按会话头预设 ${data.headerPreset} 生效。` : '会话头也未记录预设。'}</p>
                  : (
                    <ol className="cdx-so-list-plain">
                      {data.selections.map((item, index) => (
                        <li key={`${item.seq ?? index}-${index}`}>
                          <div className="cdx-so-line">
                            <span className="cdx-so-code">{item.agentPreset}</span>
                            <span className="cdx-so-muted">{formatDate(item.time)}</span>
                            <Badge tone={item.beforeFirstTurn ? 'neutral' : 'warn'}>{item.beforeFirstTurn ? '首轮前' : '首轮后'}</Badge>
                            {item.seq !== undefined && <span className="cdx-so-muted">seq {item.seq}</span>}
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                {data.selectionsTruncated && <p className="cdx-so-muted">仅显示前 {data.selections.length} 条，完整共 {data.selectionTotal} 条。</p>}
                <p className="cdx-so-muted">原理：会话头 header.agentPreset 是创建时冻结的初始值，不随后续切换改写；DSH 按「会话头初值 + 子会话自有 agent-preset/selected 事件」还原当前预设，首轮 turn/start 后锁定。</p>
              </div>
            </Card>
          </>
        )}
      </div>
    </Dialog>
  )
}
