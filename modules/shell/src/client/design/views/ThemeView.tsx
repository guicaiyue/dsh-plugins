/**
 * 主题视图（默认视图）。
 *
 * 三个区块：
 *   1. 当前全局外观：经运行时桥读快照（设计 / 明暗 / 宿主连接 / 存储），并渲染入口共享的
 *      `Selector variant="page"`（与设置 → 通用里的「外观主题」是同一个组件与同一份状态）；
 *   2. 局部试色：候选设计只通过内联自定义属性挂在预览容器 `.dsg-preview` 上（不改全局、
 *      不碰 `html[data-ds-design]` 与 localStorage），「应用到 DSH」才调 `bridge.select(id)`；
 *   3. 设计 token：角色与刻度值从预览容器的计算样式读取（取不到时回落到生成物同设计值），
 *      所以切换候选设计/明暗时读数跟着变。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  List,
  ListRow,
  SegmentedControl,
  StatusAlert,
  Switch,
  Table,
} from '@dsh-harness/ui-react'
import type { ThemeBridge } from '../bridge.ts'
import { storeOf } from '../bridge.ts'
import {
  DESIGNS,
  ROLE_TOKENS,
  SCALE_GROUPS,
  designById,
  designName,
  readTokenValues,
  tokenStyle,
} from '../tokens.ts'

interface RoleRow {
  readonly name: string
  readonly value: string
  readonly source: 'computed' | 'generated'
  readonly desc: string
  readonly label: string
}

export interface ThemeViewProps {
  readonly bridge: ThemeBridge | null
}

function swatchStyle(value: string): CSSProperties {
  const vars: Record<string, string> = { '--dsg-swatch': value }
  return vars as unknown as CSSProperties
}

/** 局部试色选项（三套设计；标签用设计名，测试按可见文字点击）。 */
const DESIGN_OPTIONS = DESIGNS.map((design) => ({ value: design.id, label: design.name }))

export function ThemeView({ bridge }: ThemeViewProps) {
  const store = storeOf(bridge)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [candidateId, setCandidateId] = useState<string | null>(null)
  const [applyNote, setApplyNote] = useState<string | null>(null)
  const [applyError, setApplyError] = useState<string | null>(null)
  const [, setTick] = useState(0)
  const previewRef = useRef<HTMLDivElement | null>(null)

  const currentDesign = snapshot.design
  const candidate = candidateId ?? currentDesign
  const candidateInfo = designById(candidate)
  const mode = snapshot.colorScheme
  const schemeLabel = mode === 'dark' ? '深色' : '浅色'
  const sameAsGlobal = candidate === currentDesign

  // 预览容器挂载后再读一次计算样式（首帧 ref 为空，读的是生成物回落值）。
  useEffect(() => {
    setTick((value) => value + 1)
  }, [])
  // 候选设计 / 当前设计 / 明暗变化后重读计算样式。
  useEffect(() => {
    setTick((value) => value + 1)
  }, [candidate, currentDesign, mode])

  const previewStyle = tokenStyle(candidate, mode)
  const roleNames = ROLE_TOKENS.map((role) => `--${role.name}`)
  const scaleNames: string[] = []
  for (const group of SCALE_GROUPS) for (const step of group.steps) scaleNames.push(step.token)
  const tokenValues = readTokenValues(previewRef.current, candidate, mode, [...roleNames, ...scaleNames])

  const roleRows: RoleRow[] = ROLE_TOKENS.map((role) => {
    const name = `--${role.name}`
    return {
      name,
      label: role.name,
      desc: role.desc,
      value: tokenValues.values[name] ?? '',
      source: tokenValues.sources[name] ?? 'generated',
    }
  })

  function chooseCandidate(id: string): void {
    setCandidateId(id)
    setApplyNote(null)
    setApplyError(null)
  }

  function applyCandidate(): void {
    const select = bridge?.select
    if (typeof select !== 'function') {
      setApplyError('主题桥未安装或未提供切换函数：本次应用没有生效，全局仍保持原设计。')
      return
    }
    let applied = false
    try {
      applied = select(candidate) === true
    } catch (error) {
      setApplyError(`应用失败：${error instanceof Error ? error.message : String(error)}`)
      return
    }
    if (!applied) {
      setApplyError('应用失败：主题服务当前不可用（全局仍保持原设计）。可以稍后重试，或到设置 → 通用切换。')
      return
    }
    setCandidateId(null)
    setApplyError(null)
    setApplyNote(`已应用到 DSH：${designName(candidate)}（全局与所有 .dsh-ds 页面一起换装）。`)
  }

  function cancelPreview(): void {
    setCandidateId(null)
    setApplyNote(null)
    setApplyError(null)
  }

  const Selector = bridge?.Selector

  return (
    <div className="dsg-view-body" data-view="theme">
      <section className="dsg-panel" aria-labelledby="dsg-theme-current-title">
        <div className="dsg-panel-head">
          <div>
            <h2 className="dsg-panel-title" id="dsg-theme-current-title">
              当前全局外观
            </h2>
            <p className="dsg-panel-desc">
              全局设计由 DSH 主题服务管理：这里的切换与设置 → 通用里的「外观主题」是同一个状态；明暗始终跟随
              DSH 外观，不由设计决定。
            </p>
          </div>
          <div className="dsg-row" data-current-design={currentDesign} data-current-scheme={mode}>
            <Badge tone="accent">{designName(currentDesign)}</Badge>
            <Badge tone="neutral">{schemeLabel}</Badge>
            <Badge tone={snapshot.host === 'connected' ? 'ok' : 'warn'}>
              {snapshot.host === 'connected' ? '宿主主题服务已连接' : '宿主主题服务未连接'}
            </Badge>
          </div>
        </div>
        <div className="dsg-panel-body">
          {typeof Selector === 'function' ? (
            <Selector variant="page" />
          ) : (
            <StatusAlert tone="warn" title="主题桥未安装">
              入口尚未安装运行时桥（或当前在测试环境）：选择器与全局切换不可用，下面的局部试色仍可查看三套设计。
            </StatusAlert>
          )}
          <dl className="dsg-kv">
            <dt>当前设计</dt>
            <dd>{designName(currentDesign)}（{currentDesign}）</dd>
            <dt>明暗</dt>
            <dd>{schemeLabel}（跟随 DSH 外观）</dd>
            <dt>宿主</dt>
            <dd>
              {snapshot.host === 'connected'
                ? '已连接：切换会写入宿主 token 覆盖层'
                : '未连接：切换先落在本地状态，宿主就绪后自动对齐'}
            </dd>
            <dt>存储</dt>
            <dd>{snapshot.storage === 'available' ? '可写' : '不可用（仅本次会话生效）'}</dd>
            {snapshot.error === null ? null : (
              <>
                <dt>最近错误</dt>
                <dd>{snapshot.error}</dd>
              </>
            )}
          </dl>
        </div>
      </section>

      <section className="dsg-panel" aria-labelledby="dsg-theme-preview-title">
        <div className="dsg-panel-head">
          <div>
            <h2 className="dsg-panel-title" id="dsg-theme-preview-title">
              局部试色
            </h2>
            <p className="dsg-panel-desc">
              先在这里看候选设计：只把候选 token 挂到预览容器（不改全局、不写存储）；点「应用到 DSH」才真正切换全局。
            </p>
          </div>
          <SegmentedControl
            options={DESIGN_OPTIONS}
            value={candidate}
            onChange={chooseCandidate}
            label="局部试色设计"
            size="sm"
          />
        </div>
        <div className="dsg-panel-body">
          <div
            className="dsh-ds dsg-preview"
            ref={previewRef}
            style={previewStyle}
            data-preview-design={candidate}
            data-preview-mode={mode}
          >
            <div className="dsg-preview-head">
              <span className="dsg-strong">{candidateInfo?.name ?? candidate}</span>
              <span className="dsg-muted">{candidateInfo?.desc ?? '候选设计'}</span>
              <Badge tone={sameAsGlobal ? 'neutral' : 'warn'}>{sameAsGlobal ? '与全局一致' : '仅本面板预览'}</Badge>
              <Badge tone="neutral">{schemeLabel}</Badge>
            </div>
            <div className="dsg-preview-canvas">
              <div className="dsg-sample-grid">
                <div className="dsg-sample">
                  <h3 className="dsg-sample-title">输入与开关</h3>
                  <Field label="项目名称" hint="输入框与字段说明跟着设计变">
                    <Input value="设计系统" onChange={noop} />
                  </Field>
                  <Switch checked onChange={noop} label="自动同步" />
                </div>
                <div className="dsg-sample">
                  <h3 className="dsg-sample-title">按钮与标记</h3>
                  <div className="dsg-demo-actions">
                    <Button variant="primary">保存</Button>
                    <Button variant="neutral">取消</Button>
                    <Button variant="ghost">查看详情</Button>
                  </div>
                  <div className="dsg-demo-actions">
                    <Badge tone="ok">正常</Badge>
                    <Badge tone="warn">注意</Badge>
                    <Badge tone="danger">错误</Badge>
                  </div>
                </div>
                <div className="dsg-sample">
                  <h3 className="dsg-sample-title">列表</h3>
                  <List label="示例列表">
                    <ListRow label="纸本" description="暖纸色、大圆角" meta="浅色" />
                    <ListRow label="暖石墨" description="暖中性、磨砂" meta="深色" />
                  </List>
                </div>
                <div className="dsg-sample">
                  <h3 className="dsg-sample-title">卡片与提示</h3>
                  <Card title="设计示例卡片">
                    正文用来观察底色、边框与文字层级。
                  </Card>
                  <StatusAlert tone="info" title="提示">
                    角色 token 由当前设计决定。
                  </StatusAlert>
                </div>
              </div>
            </div>
          </div>
          <div className="dsg-panel-foot">
            <Button
              variant="primary"
              data-action="apply-design"
              disabled={sameAsGlobal}
              onClick={applyCandidate}
            >
              应用到 DSH
            </Button>
            <Button variant="ghost" data-action="cancel-preview" disabled={sameAsGlobal} onClick={cancelPreview}>
              取消预览
            </Button>
            <span className="dsg-note">应用后全局与所有 .dsh-ds 页面一起换装；取消预览恢复到当前生效设计。</span>
          </div>
          {applyNote === null ? null : (
            <StatusAlert tone="ok" title="已应用">
              {applyNote}
            </StatusAlert>
          )}
          {applyError === null ? null : (
            <StatusAlert tone="danger" title="未应用">
              {applyError}
            </StatusAlert>
          )}
        </div>
      </section>

      <section className="dsg-panel" aria-labelledby="dsg-theme-token-title">
        <div className="dsg-panel-head">
          <div>
            <h2 className="dsg-panel-title" id="dsg-theme-token-title">
              设计 token（{designName(candidate)} · {schemeLabel}）
            </h2>
            <p className="dsg-panel-desc">
              读数来自预览容器的计算样式（滑动/入参由生成物回落）；与入口常驻基础样式同一份 DESIGN_CSS。
            </p>
          </div>
          <Badge tone="neutral" data-token-design={candidate} data-token-mode={mode}>
            共 {roleRows.length + scaleNames.length} 个自定义属性
          </Badge>
        </div>
        <div className="dsg-panel-body">
          <Table<RoleRow>
            label="角色 token"
            rows={roleRows}
            rowKey={(row) => row.name}
            columns={[
              {
                key: 'name',
                header: '角色',
                render: (row) => (
                  <span className="dsg-swatch-row">
                    <span
                      className="dsg-swatch"
                      style={swatchStyle(row.value)}
                      aria-hidden="true"
                    />
                    <span className="dsg-mono">{row.name}</span>
                  </span>
                ),
              },
              {
                key: 'value',
                header: '当前值',
                render: (row) => (
                  <span
                    className="dsg-token-value"
                    data-token-name={row.name}
                    data-token-value={row.value}
                    data-token-source={row.source}
                  >
                    {row.value === '' ? '—' : row.value}
                  </span>
                ),
              },
              { key: 'desc', header: '用途', render: (row) => row.desc },
              {
                key: 'source',
                header: '来源',
                render: (row) => (
                  <span className="dsg-token-source">{row.source === 'computed' ? '实时读取' : '生成物'}</span>
                ),
              },
            ]}
          />
          <div className="dsg-grid-3">
            {SCALE_GROUPS.map((group) => (
              <div className="dsg-sample" key={group.key} data-scale-group={group.key}>
                <h3 className="dsg-sample-title">
                  {group.desc}（{group.var}）
                </h3>
                <dl className="dsg-kv">
                  {group.steps.map((step) => (
                    <div className="dsg-kv-group" key={step.token}>
                      <dt className="dsg-mono">{step.token}</dt>
                      <dd>
                        <span
                          className="dsg-token-value"
                          data-token-name={step.token}
                          data-token-value={tokenValues.values[step.token] ?? ''}
                          data-token-source={tokenValues.sources[step.token] ?? 'generated'}
                        >
                          {tokenValues.values[step.token] ?? '—'}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}

function noop(): void {
  // 预览里的组件只需要展示外观；交互示例在「组件」视图。
}
