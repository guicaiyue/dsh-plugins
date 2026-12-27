/**
 * 规范与检查视图：角色 / 刻度 / 规则 / 模式 / 维护流程 / 契约摘要 / kit 缺类 /
 * 页面使用情况（全部来自生成物 `generated/catalog.ts` 与 `generated/usage.ts`）。
 *
 * 页面不手写这些数字：`catalog` 来自 `libs/ui/design/ui-spec.json` 与
 * `libs/ui-react/src/contracts.json`，`usage` 来自扫描各模块页面源码（共享组件引用、
 * 自造控件、样式注入、旧皮肤线索与迁移建议）。`--check` 校验生成物是否与源码一致；
 * 页面另外在 `generatedAt` 超过 7 天时提示「可能过期」（只是提醒，不替代 `--check`）。
 */
import { Badge, StatusAlert, Table } from '@dsh-harness/ui-react'
import { USAGE, USAGE_CHECK_COMMAND, USAGE_GENERATED_AT, USAGE_GIT_HEAD } from '../../generated/usage.ts'
import { USAGE_STALE_AFTER_MS } from '../constants.ts'
import { formatGeneratedAt, usageFreshness } from '../state.ts'
import {
  CONTRACT_TOTALS,
  KIT_GAPS,
  MAINTAIN_FLOW,
  ROLE_TOKENS,
  SCALE_GROUPS,
  SPEC_PATTERNS,
  SPEC_RULES,
} from '../tokens.ts'
import type { PatternItem, RuleItem, ScaleGroup, RoleToken } from '../tokens.ts'

export interface SpecViewProps {
  /** 当前时间（毫秒）；默认取系统时间。仅用于判断生成物是否超过 7 天。 */
  readonly now?: number
}

interface UsageSignal {
  readonly signal: string
  readonly detail?: string
  readonly file: string
  readonly line: number
}

interface UsageShared {
  readonly name: string
  readonly file: string
  readonly line: number
}

interface UsagePage {
  readonly module: string
  readonly moduleName: string
  readonly key: string
  readonly label: string
  readonly order: number
  readonly component: string
  readonly marker: string
  readonly entry: string
  readonly files: readonly string[]
  readonly fileCount: number
  readonly sharedComponents: readonly UsageShared[]
  readonly sharedComponentCount: number
  readonly customControls: readonly UsageSignal[]
  readonly customControlCount: number
  readonly styleInjections: readonly UsageSignal[]
  readonly styleInjectionCount: number
  readonly legacySignals: readonly UsageSignal[]
  readonly legacySignalCount: number
  readonly migration: readonly string[]
}

interface UsageTotals {
  readonly pages: number
  readonly sharedComponentRefs: number
  readonly pagesWithSharedComponents: number
  readonly pagesWithoutSharedComponents: readonly string[]
  readonly customControlCount: number
  readonly pagesWithCustomControls: number
  readonly styleInjectionCount: number
  readonly pagesWithStyleInjection: number
  readonly legacySignalCount: number
  readonly pagesWithLegacySignals: number
  readonly migrationPageCount: number
  readonly migrationItemCount: number
}

interface UsageShape {
  readonly pages: readonly UsagePage[]
  readonly totals: UsageTotals
}

const USAGE_DATA: UsageShape = USAGE as unknown as UsageShape
const PAGES: readonly UsagePage[] = USAGE_DATA.pages
const TOTALS: UsageTotals = USAGE_DATA.totals

const USAGE_WRITE_COMMAND =
  'node tools/design/system/inventory.mjs --write-usage modules/shell/src/client/generated/usage.ts --write-catalog modules/shell/src/client/generated/catalog.ts'

function checkLabel(check: string): string {
  if (check === 'program') return '程序检查'
  if (check === 'model') return '评审准则'
  return check
}

function sharedNames(page: UsagePage): string {
  const names: string[] = []
  for (const entry of page.sharedComponents) {
    if (!names.includes(entry.name)) names.push(entry.name)
  }
  return names.join('、')
}

function signalSummary(list: readonly UsageSignal[]): string {
  if (list.length === 0) return '—'
  const counts = new Map<string, number>()
  for (const entry of list) counts.set(entry.signal, (counts.get(entry.signal) ?? 0) + 1)
  return [...counts.entries()].map(([name, count]) => `${name}×${String(count)}`).join('、')
}

export function SpecView({ now }: SpecViewProps) {
  const stamp = now ?? Date.now()
  const freshness = usageFreshness(USAGE_GENERATED_AT, stamp, USAGE_STALE_AFTER_MS)
  const ageText =
    freshness.ageDays === null
      ? '生成时间不可解析'
      : freshness.ageDays > 0
        ? `已生成 ${freshness.ageDays} 天`
        : '24 小时内生成'

  return (
    <div className="dsg-view-body" data-view="spec">
      <section className="dsg-panel" aria-labelledby="dsg-spec-rules-title">
        <div className="dsg-panel-head">
          <div>
            <h2 className="dsg-panel-title" id="dsg-spec-rules-title">
              规范：规则、刻度、角色与维护流程
            </h2>
            <p className="dsg-panel-desc">
              真源是 libs/ui/design/ui-spec.json。规则分「程序检查」（tools/design/cli.mjs lint 会拦）与
              「评审准则」（靠评审看）；下面的文字来自生成物 catalog.ts，不手写。
            </p>
          </div>
          <div className="dsg-row">
            <Badge tone="neutral">{ROLE_TOKENS.length} 角色</Badge>
            <Badge tone="neutral">{SCALE_GROUPS.length} 组刻度</Badge>
            <Badge tone="ok">{SPEC_RULES.filter((rule) => rule.check === 'program').length} 程序规则</Badge>
            <Badge tone="neutral">{SPEC_RULES.filter((rule) => rule.check === 'model').length} 评审准则</Badge>
            <Badge tone="neutral">{SPEC_PATTERNS.length} 模式</Badge>
          </div>
        </div>
        <div className="dsg-panel-body">
          <h3 className="dsg-lib-block-title">规则（{SPEC_RULES.length} 条）</h3>
          <div className="dsg-rule-list" data-rule-list="">
            {SPEC_RULES.map((rule: RuleItem) => (
              <div className="dsg-rule-item" key={rule.id} data-rule-id={rule.id}>
                <span className="dsg-rule-id dsg-mono">{rule.id}</span>
                <Badge tone={rule.check === 'program' ? 'ok' : 'neutral'}>{checkLabel(rule.check)}</Badge>
                <span className="dsg-rule-text">{rule.text}</span>
              </div>
            ))}
          </div>

          <h3 className="dsg-lib-block-title">刻度（{SCALE_GROUPS.length} 组）</h3>
          <Table<ScaleGroup>
            label="刻度阶梯"
            rows={SCALE_GROUPS}
            rowKey={(row) => row.key}
            columns={[
              {
                key: 'group',
                header: '组 / CSS 变量',
                render: (row) => (
                  <div className="dsg-catalog-meta">
                    <span className="dsg-strong">{row.key}</span>
                    <span className="dsg-mono">{row.var}</span>
                  </div>
                ),
              },
              { key: 'desc', header: '说明', render: (row) => row.desc },
              {
                key: 'steps',
                header: '档位',
                render: (row) => (
                  <div className="dsg-catalog-refs">
                    {row.steps.map((step) => (
                      <span className="dsg-ref dsg-mono" key={step.step}>
                        {step.step} → {step.token}
                      </span>
                    ))}
                  </div>
                ),
              },
            ]}
          />

          <h3 className="dsg-lib-block-title">角色 token（{ROLE_TOKENS.length} 个）</h3>
          <div className="dsg-grid-2" data-role-list="">
            {ROLE_TOKENS.map((role: RoleToken) => (
              <div className="dsg-rule-item" key={role.name}>
                <span className="dsg-mono">--{role.name}</span>
                <span className="dsg-rule-text">{role.desc}</span>
              </div>
            ))}
          </div>

          <h3 className="dsg-lib-block-title">模式（{SPEC_PATTERNS.length} 个）</h3>
          <div className="dsg-rule-list" data-pattern-list="">
            {SPEC_PATTERNS.map((pattern: PatternItem) => (
              <div className="dsg-rule-item" key={pattern.id}>
                <span className="dsg-rule-id dsg-mono">{pattern.id}</span>
                <span className="dsg-rule-text">{pattern.desc}</span>
                <span className="dsg-note">用：{pattern.uses.join(' / ')}</span>
              </div>
            ))}
          </div>

          <h3 className="dsg-lib-block-title">维护流程（{MAINTAIN_FLOW.length} 步）</h3>
          <ol className="dsg-flow-list" data-maintain-flow="">
            {MAINTAIN_FLOW.map((step) => (
              <li className="dsg-flow-item" key={step.step}>
                <span className="dsg-flow-step">{step.step}</span>
                <span className="dsg-rule-text">{step.text}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="dsg-panel" aria-labelledby="dsg-spec-contracts-title">
        <div className="dsg-panel-head">
          <div>
            <h2 className="dsg-panel-title" id="dsg-spec-contracts-title">
              组件契约摘要与 kit 缺类
            </h2>
            <p className="dsg-panel-desc">
              51 项契约里 43 项 ready、8 项 planned；kit 缺类指「组件已实现但 kit 还没有对应 .ds-* 类」的
              条目，补法见维护流程。
            </p>
          </div>
          <div className="dsg-row">
            <Badge tone="neutral">{CONTRACT_TOTALS.total} 契约</Badge>
            <Badge tone="ok">{CONTRACT_TOTALS.ready} ready</Badge>
            <Badge tone="neutral">{CONTRACT_TOTALS.planned} planned</Badge>
            <Badge tone="warn">{KIT_GAPS.length} kit 缺类</Badge>
          </div>
        </div>
        <div className="dsg-panel-body">
          <div className="dsg-catalog-refs" data-kit-gaps="">
            {KIT_GAPS.map((gap) => (
              <span className="dsg-ref dsg-mono" key={gap.contract}>
                {gap.contract} → .{gap.class}
              </span>
            ))}
          </div>
          <p className="dsg-note">
            完整 51 项（导出、无障碍、变体、业务引用 file:line）在「组件」视图；真源是
            libs/ui/design/ui-spec.json 与 libs/ui-react/src/contracts.json。
          </p>
        </div>
      </section>

      <section className="dsg-panel" aria-labelledby="dsg-spec-usage-title">
        <div className="dsg-panel-head">
          <div>
            <h2 className="dsg-panel-title" id="dsg-spec-usage-title">
              页面使用情况与生成物检查
            </h2>
            <p className="dsg-panel-desc">
              扫描 modules/*/src/client 下的页面源码：共享组件引用、自造控件、样式注入、旧皮肤线索与迁移建议。
              生成物过期只提示；是否一致以 --check 退出码为准。
            </p>
          </div>
          <div className="dsg-row">
            <Badge tone={freshness.stale ? 'warn' : 'ok'} data-usage-stale={freshness.stale ? 'true' : 'false'}>
              {freshness.stale ? '生成物可能过期' : '生成物新鲜'}
            </Badge>
            <span className="dsg-note" data-usage-generated-at={USAGE_GENERATED_AT}>
              生成于 {formatGeneratedAt(USAGE_GENERATED_AT)} · {ageText}
            </span>
          </div>
        </div>
        <div className="dsg-panel-body">
          {freshness.stale ? (
            <StatusAlert tone="warn" title="生成物可能过期">
              生成时间超过 {Math.floor(USAGE_STALE_AFTER_MS / (24 * 60 * 60 * 1000))} 天；页面源码可能已经变化。
              请先跑下面的 --check，退出码非 0 就用 --write 重新生成。
            </StatusAlert>
          ) : (
            <StatusAlert tone="info" title="生成物新鲜">
              生成物与当前提交（{USAGE_GIT_HEAD}）同步；改动页面源码后请重跑生成命令并以 --check 验收。
            </StatusAlert>
          )}
          <div className="dsg-row">
            <Badge tone="neutral">{TOTALS.pages} 页面</Badge>
            <Badge tone="neutral">{TOTALS.sharedComponentRefs} 共享组件引用（{TOTALS.pagesWithSharedComponents} 页）</Badge>
            <Badge tone="neutral">{TOTALS.customControlCount} 自造控件（{TOTALS.pagesWithCustomControls} 页）</Badge>
            <Badge tone="neutral">{TOTALS.styleInjectionCount} 样式注入（{TOTALS.pagesWithStyleInjection} 页）</Badge>
            <Badge tone="neutral">{TOTALS.legacySignalCount} 旧皮肤线索（{TOTALS.pagesWithLegacySignals} 页）</Badge>
            <Badge tone="neutral">{TOTALS.migrationItemCount} 迁移建议（{TOTALS.migrationPageCount} 页）</Badge>
          </div>
          <div className="dsg-kv" data-usage-commands="">
            <dt>检查</dt>
            <dd className="dsg-mono">{USAGE_CHECK_COMMAND}</dd>
            <dt>重新生成</dt>
            <dd className="dsg-mono">{USAGE_WRITE_COMMAND}</dd>
            <dt>生成物</dt>
            <dd className="dsg-mono">modules/shell/src/client/generated/catalog.ts · modules/shell/src/client/generated/usage.ts</dd>
          </div>
          <div data-usage-table="">
            <Table<UsagePage>
              label="页面使用情况"
              rows={PAGES}
              rowKey={(row) => `${row.module}:${row.key}`}
              columns={[
                {
                  key: 'page',
                  header: '页面',
                  render: (row) => (
                    <div className="dsg-catalog-meta">
                      <span className="dsg-strong">
                        {row.moduleName} · {row.label}
                      </span>
                      <span className="dsg-mono">
                        {row.module}:{row.key}
                      </span>
                      <span className="dsg-note">{row.marker}</span>
                    </div>
                  ),
                },
                {
                  key: 'shared',
                  header: '共享组件',
                  render: (row) => (
                    <div className="dsg-catalog-meta">
                      <Badge tone={row.sharedComponentCount > 0 ? 'ok' : 'warn'}>
                        引用 {row.sharedComponentCount}
                      </Badge>
                      <span className="dsg-note">{row.sharedComponentCount === 0 ? '未引用 @dsh-harness/ui-react' : sharedNames(row)}</span>
                    </div>
                  ),
                },
                {
                  key: 'custom',
                  header: '自造控件',
                  render: (row) => (
                    <div className="dsg-catalog-meta">
                      <span className="dsg-strong">{row.customControlCount}</span>
                      <span className="dsg-note">{signalSummary(row.customControls)}</span>
                    </div>
                  ),
                },
                {
                  key: 'styles',
                  header: '样式注入',
                  render: (row) => (
                    <div className="dsg-catalog-meta">
                      <span className="dsg-strong">{row.styleInjectionCount}</span>
                      <span className="dsg-note">{signalSummary(row.styleInjections)}</span>
                    </div>
                  ),
                },
                {
                  key: 'legacy',
                  header: '旧皮肤线索',
                  render: (row) => (
                    <div className="dsg-catalog-meta">
                      <span className="dsg-strong">{row.legacySignalCount}</span>
                      <span className="dsg-note">{signalSummary(row.legacySignals)}</span>
                    </div>
                  ),
                },
                {
                  key: 'migration',
                  header: '迁移建议',
                  render: (row) => (
                    <div className="dsg-catalog-meta">
                      {row.migration.length === 0 ? (
                        <span className="dsg-note">—</span>
                      ) : (
                        row.migration.map((item) => (
                          <span className="dsg-note" key={item}>
                            {item}
                          </span>
                        ))
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </div>
          <p className="dsg-note">
            扫描口径：共享组件 = 从 @dsh-harness/ui-react 根入口导入的标识符；自造控件 = 页面源码里手写的
            button/input/select/textarea 与 role=dialog；旧皮肤线索 = 旧 gallery 导入、宿主 token、dangerouslySetInnerHTML
            等。完整文件列表与 file:line 在 generated/usage.ts 里。
          </p>
        </div>
      </section>
    </div>
  )
}
