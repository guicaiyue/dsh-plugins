/**
 * 「基础规范」二级页（`SpecView section="rules"`）：规则检索/分级，加上角色、刻度、模式、
 * 维护流程与程序检查命令（按需展开）。
 *
 * 两个二级页由同一个 `SpecView` 按 `section` 分派：
 *   - `section='rules'`（本文件）——规则 + 规范资料；
 *   - `section='usage'`——`UsageView.tsx` 的页面检查。
 * 外层（组件与规范视图）把两个实例**同时常驻挂载**、用 `hidden` 切换：切走再切回保留检索词、
 * 检查方式筛选与各折叠的展开状态；`active=false` 时只把页面检查的详情弹窗关掉（portal 到 body
 * 的浮层不受 wrapper `hidden` 影响），不清任何筛选状态。
 *
 * 首屏只放「人读得懂」的东西：一行说明（程序检查自动拦、评审准则靠评审）+ 检索 + 分级筛选 +
 * 规则清单。规则行是**共享列**（说明 / 检查方式 / id）：说明占主列、用正文色，id 是次要的
 * 等宽小字贴右；窄屏改成「说明一行 + 徽章与 id 一行」，不截断、不横向溢出。生成物路径、
 * 命令这类维护向信息只在折叠里。
 *
 * 数据全部来自生成物 `generated/catalog.ts`（经 `tokens.ts`）：规则、角色、刻度、模式、维护流程
 * 都由 `libs/ui/design/ui-spec.json` 生成，页面不手写、不另做推断，`--check` 校验生成物与源码一致。
 * 样式不在 `styles.ts`：本视图自带 `spec-styles.ts`（`.dsg-spec-*` 限域），引用计数注入
 * `<style data-dsh-design-spec>`，两个实例只注入一次、卸载即移除。
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Badge,
  Button,
  Chip,
  Collapsible,
  EmptyState,
  Filter,
  Input,
} from '@dsh-harness/ui-react'
import { acquireSpecViewStyles } from '../spec-styles.ts'
import {
  MAINTAIN_FLOW,
  ROLE_TOKENS,
  SCALE_GROUPS,
  SPEC_PATTERNS,
  SPEC_RULES,
} from '../tokens.ts'
import type { PatternItem, RoleToken, RuleItem, ScaleGroup } from '../tokens.ts'
import { UsageView } from './UsageView.tsx'

export type SpecSection = 'rules' | 'usage'

export interface SpecViewProps {
  /** 渲染哪一半：`rules` 基础规范 / `usage` 页面检查。默认 `rules`。 */
  readonly section?: SpecSection | undefined
  /** 当前时间（毫秒）；默认取系统时间。只用于判断扫描快照是否超过 7 天。 */
  readonly now?: number | undefined
  /** 外层是否正显示本分段；false 时关掉详情弹窗（不动筛选状态）。默认 true。 */
  readonly active?: boolean | undefined
}

type RuleCheckFilter = 'all' | 'program' | 'model'

const RULE_CHECK_OPTIONS: readonly { readonly value: RuleCheckFilter; readonly label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'program', label: '程序检查' },
  { value: 'model', label: '评审准则' },
]

const PROGRAM_RULE_COUNT = SPEC_RULES.filter((rule) => rule.check === 'program').length
const MODEL_RULE_COUNT = SPEC_RULES.length - PROGRAM_RULE_COUNT

/** 程序检查命令（与 `package.json` 的 `lint:design`、`tools/design/cli.mjs` 的用法一致）。 */
const CHECK_COMMANDS: readonly { readonly label: string; readonly command: string }[] = [
  { label: '全仓检查', command: 'pnpm -s run lint:design' },
  { label: '单个项目（CI 同款）', command: 'node tools/design/cli.mjs lint --project <dir> --fail' },
  { label: '自动修（只改静态、高置信项）', command: 'node tools/design/cli.mjs fix --project <dir> --write' },
  { label: '基线新鲜度', command: 'node tools/design/cli.mjs baseline --check' },
]

function checkLabel(check: string): string {
  if (check === 'program') return '程序检查'
  if (check === 'model') return '评审准则'
  return check
}

function ruleMatches(rule: RuleItem, query: string, filter: RuleCheckFilter): boolean {
  if (filter !== 'all' && rule.check !== filter) return false
  const needle = query.trim().toLowerCase()
  if (needle === '') return true
  return rule.id.toLowerCase().includes(needle) || rule.text.toLowerCase().includes(needle)
}

type FoldKey = 'roles' | 'scales' | 'patterns' | 'flow' | 'check'

type FoldState = Readonly<Record<FoldKey, boolean>>

function foldToggle(state: FoldState, key: FoldKey, next: boolean): FoldState {
  return { ...state, [key]: next }
}

function Fold(props: {
  readonly id: FoldKey
  readonly title: string
  readonly open: boolean
  readonly onToggle: (next: boolean) => void
  readonly children: ReactNode
}) {
  return (
    <div data-spec-fold={props.id}>
      <Collapsible title={props.title} open={props.open} onToggle={props.onToggle}>
        {props.children}
      </Collapsible>
    </div>
  )
}

function RulesView() {
  const [query, setQuery] = useState('')
  const [check, setCheck] = useState<RuleCheckFilter>('all')
  const [folds, setFolds] = useState<FoldState>({
    roles: false,
    scales: false,
    patterns: false,
    flow: false,
    check: false,
  })

  const rules = SPEC_RULES.filter((rule) => ruleMatches(rule, query, check))

  function clearRuleFilters(): void {
    setQuery('')
    setCheck('all')
  }

  return (
    <>
      <header className="dsg-spec-head">
        <div className="dsg-spec-head-top">
          <div className="dsg-spec-head-main">
            <h2 className="dsg-spec-title" id="dsg-spec-rules-title">
              基础规范
            </h2>
            <p className="dsg-spec-desc">
              {'程序检查由工具自动拦截，评审准则由评审判断。'}
            </p>
          </div>
        </div>
      </header>

      <section className="dsg-spec-section" aria-labelledby="dsg-spec-rules-title">
        <div className="dsg-spec-section-head">
          <h3 className="dsg-spec-section-title">规则</h3>
          <p className="dsg-spec-count" data-spec-rule-count="">
            匹配 {rules.length} / 共 {SPEC_RULES.length} 条
          </p>
        </div>
        <div className="dsg-spec-toolbar">
          <div className="dsg-spec-search">
            <Filter
              label="查找规则"
              actions={
                <Button
                  size="sm"
                  variant="ghost"
                  data-action="clear-rule-search"
                  disabled={query === ''}
                  onClick={() => setQuery('')}
                >
                  清除
                </Button>
              }
            >
              <Input
                size="md"
                value={query}
                placeholder="按规则 id 或说明查找…"
                aria-label="规则关键字"
                data-field="rule-search"
                onChange={(event) => setQuery(event.target.value)}
              />
            </Filter>
          </div>
          <div className="dsg-spec-chips" role="group" aria-label="规则检查方式筛选">
            {RULE_CHECK_OPTIONS.map((option) => {
              const count =
                option.value === 'program'
                  ? PROGRAM_RULE_COUNT
                  : option.value === 'model'
                    ? MODEL_RULE_COUNT
                    : SPEC_RULES.length
              return (
                <Chip
                  key={option.value}
                  size="sm"
                  label={`${option.label} ${String(count)}`}
                  selected={check === option.value}
                  onClick={() => setCheck(option.value)}
                />
              )
            })}
          </div>
        </div>

        {rules.length === 0 ? (
          <div data-rule-empty="">
            <EmptyState
              title="没有匹配的规则"
              description="换个关键字，或把检查方式切回全部。"
              action={
                <Button size="sm" data-action="clear-rule-filters" onClick={clearRuleFilters}>
                  清空筛选
                </Button>
              }
            />
          </div>
        ) : (
          <ul className="dsg-spec-rules" data-rule-list="" data-spec-rule-list="">
            {rules.map((rule: RuleItem) => (
              <li
                className="dsg-spec-rule"
                key={rule.id}
                data-rule-id={rule.id}
                data-spec-rule-id={rule.id}
                data-rule-check={rule.check}
              >
                <p className="dsg-spec-rule-text">{rule.text}</p>
                <span className="dsg-spec-rule-meta">
                  <Badge tone={rule.check === 'program' ? 'accent' : 'neutral'}>
                    {checkLabel(rule.check)}
                  </Badge>
                  <span className="dsg-spec-rule-id dsg-spec-mono">{rule.id}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="dsg-spec-folds" aria-label="规范资料">
        <Fold
          id="roles"
          title={`角色 token（${ROLE_TOKENS.length} 个）`}
          open={folds.roles}
          onToggle={(next) => setFolds((state) => foldToggle(state, 'roles', next))}
        >
          <ul className="dsg-spec-kv-list" data-role-list="">
            {ROLE_TOKENS.map((role: RoleToken) => (
              <li className="dsg-spec-kv-item" key={role.name}>
                <span className="dsg-spec-mono">--{role.name}</span>
                <span className="dsg-spec-note">{role.desc}</span>
              </li>
            ))}
          </ul>
        </Fold>

        <Fold
          id="scales"
          title={`刻度阶梯（${SCALE_GROUPS.length} 组）`}
          open={folds.scales}
          onToggle={(next) => setFolds((state) => foldToggle(state, 'scales', next))}
        >
          <div data-scale-list="">
            {SCALE_GROUPS.map((group: ScaleGroup) => (
              <div className="dsg-spec-scale" key={group.key}>
                <div className="dsg-spec-scale-head">
                  <span className="dsg-spec-strong">{group.key}</span>
                  <span className="dsg-spec-mono">{group.var}</span>
                </div>
                <p className="dsg-spec-note">{group.desc}</p>
                <div className="dsg-spec-refs">
                  {group.steps.map((step) => (
                    <span className="dsg-spec-ref" key={step.step}>
                      {step.step} → {step.token}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Fold>

        <Fold
          id="patterns"
          title={`模式（${SPEC_PATTERNS.length} 个）`}
          open={folds.patterns}
          onToggle={(next) => setFolds((state) => foldToggle(state, 'patterns', next))}
        >
          <ul className="dsg-spec-list" data-pattern-list="">
            {SPEC_PATTERNS.map((pattern: PatternItem) => (
              <li className="dsg-spec-pattern" key={pattern.id}>
                <span className="dsg-spec-rule-id dsg-spec-mono">{pattern.id}</span>
                <p className="dsg-spec-rule-text">
                  {pattern.desc}
                  <span className="dsg-spec-note"> 用：{pattern.uses.join(' / ')}</span>
                </p>
              </li>
            ))}
          </ul>
        </Fold>

        <Fold
          id="flow"
          title={`维护流程（${MAINTAIN_FLOW.length} 步）`}
          open={folds.flow}
          onToggle={(next) => setFolds((state) => foldToggle(state, 'flow', next))}
        >
          <ol className="dsg-spec-flow" data-maintain-flow="">
            {MAINTAIN_FLOW.map((step) => (
              <li className="dsg-spec-flow-item" key={step.step}>
                <span className="dsg-spec-step">{step.step}</span>
                <span className="dsg-spec-rule-text">{step.text}</span>
              </li>
            ))}
          </ol>
        </Fold>

        <Fold
          id="check"
          title="程序检查怎么跑"
          open={folds.check}
          onToggle={(next) => setFolds((state) => foldToggle(state, 'check', next))}
        >
          <dl className="dsg-spec-kv" data-spec-check-commands="">
            {CHECK_COMMANDS.map((item) => (
              <div className="dsg-spec-kv-group" key={item.label}>
                <dt>{item.label}</dt>
                <dd className="dsg-spec-mono">{item.command}</dd>
              </div>
            ))}
          </dl>
          <p className="dsg-spec-note">
            「评审准则」没有自动检查，靠评审看；新增 / 替换组件先补规范与 kit，再回到页面使用。
          </p>
        </Fold>
      </section>
    </>
  )
}

export function SpecView({ section = 'rules', now, active = true }: SpecViewProps) {
  useEffect(() => acquireSpecViewStyles(), [])

  if (section === 'usage') {
    return (
      <div className="dsg-spec" data-view="spec" data-spec-section="usage">
        <UsageView now={now} active={active} />
      </div>
    )
  }

  return (
    <div className="dsg-spec" data-view="spec" data-spec-section="rules">
      <RulesView />
    </div>
  )
}
