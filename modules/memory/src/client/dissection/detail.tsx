/** 共享节点阅读器，关联列表与主区分别滚动。 */
import { createElement as h, Fragment } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { Badge, Button, List, ListRow, Text } from '@dsh-harness/ui-react'
import type {
  DissectionDetailProps,
  FocalDetail,
  NeighborItem,
  Translate,
} from '../kit/types.ts'
import { ConceptBody } from '../kit/ConceptBody.tsx'
import { formatBytes, neighborMeta, roleText, stateText } from './model.ts'

/** 角色 → `Badge` 语气（旧 `roleBadge` 的 `ds-badge--*` 后辍）。 */
function roleBadgeTone(role: string | undefined): 'neutral' | 'accent' | 'warn' | 'danger' {
  if (role === 'sensor') return 'accent'
  if (role === 'logic') return 'warn'
  if (role === 'guard') return 'danger'
  return 'neutral'
}

/** 角色徽标（旧 `roleBadge`）。 */
function roleBadge(t: Translate, role: string | undefined): ReactElement {
  return h(Badge, { tone: roleBadgeTone(role), children: roleText(t, role) })
}

/** 状态徽标（旧 `stateBadge`）。 */
function stateBadge(t: Translate, role: string | undefined, active: unknown): ReactElement {
  return h(Badge, {
    tone: Number(active) ? 'ok' : 'neutral',
    children: stateText(t, role, active),
  })
}

/** 侧栏 / 主区的小节（旧 `section(title, ...children)`）。 */
function section(title: string, ...children: ReactNode[]): ReactElement {
  return h('section', { className: 'dshhw-panel-section' }, h('h2', null, title), ...children)
}

/** 一条邻居 / 相关节点（旧 `neighborItem` → ui-react `ListRow`）。 */
function neighborItem(t: Translate, item: NeighborItem, onOpen: DissectionDetailProps['onOpen'], key: string): ReactElement {
  const id = item.concept_id ?? item.id
  const name = item.concept_name ?? item.name
  const meta = neighborMeta(t, item)
  return h(ListRow, {
    key,
    className: 'dshhw-neighbor-item',
    label: h('span', { title: name }, name),
    description:
      item.when_to_read || meta.length > 0
        ? h(
            Fragment,
            null,
            item.when_to_read
              ? h('span', { className: 'dshhw-link-when', title: item.when_to_read }, item.when_to_read)
              : null,
            meta.length > 0 ? h('span', null, meta.join(' · ')) : null,
          )
        : undefined,
    onSelect: () => {
      onOpen(id)
    },
  })
}

/** 邻居列表（旧 `neighborList`）。 */
function neighborList(
  t: Translate,
  items: readonly NeighborItem[],
  onOpen: DissectionDetailProps['onOpen'],
  prefix: string,
): ReactElement {
  return h(
    List,
    null,
    items.map((item, index) =>
      neighborItem(t, item, onOpen, `${prefix}-${String(item.concept_id ?? item.id ?? index)}-${String(index)}`),
    ),
  )
}

/** 抑制关系里的名字（旧 `inh.inhibitor_name ?? inh.inhibitor_concept_id`）。 */
function nameOrId(name: string | undefined, id: number | undefined): string {
  if (name !== undefined) return name
  return id === undefined || id === null ? '' : `#${String(id)}`
}

/** 一条抑制关系（旧 `rule-item`）。 */
function inhibitionItem(key: string, text: string): ReactElement {
  return h('div', { className: 'dshhw-rule-item', key }, text)
}

/** 抑制关系小节（旧 `detail.inhibitions` + `detail.inhibiting`）。 */
function inhibitionLines(detail: FocalDetail): string[] {
  const lines: string[] = []
  for (const inh of detail.inhibitions ?? []) {
    lines.push(`${nameOrId(inh.inhibitor_name, inh.inhibitor_concept_id)} ─⊣ ${detail.name ?? ''}`)
  }
  for (const inh of detail.inhibiting ?? []) {
    lines.push(`${detail.name ?? ''} ─⊣ ${nameOrId(inh.target_name, inh.target_concept_id)}`)
  }
  return lines
}

/** 元信息行（旧 `meta` 数组：生命周期 / 激活类型 / 激活规则 / 点火 / 体积）。 */
function metaLines(t: Translate, detail: FocalDetail): [string, string][] {
  const meta: [string, string][] = []
  if (detail.lifespan) meta.push([t('dissLifecycle'), String(detail.lifespan)])
  if (detail.activation_type) meta.push([t('dissActivationType'), String(detail.activation_type)])
  if (detail.activation_rule) meta.push([t('dissActivationRule'), String(detail.activation_rule)])
  if (detail.on_fire) meta.push([t('dissOnFire'), String(detail.on_fire)])
  meta.push([t('dissSize'), formatBytes(detail.byte_size)])
  return meta
}

/** 传感器钩子区（旧 `detail.sensor_hooks.map(...)`）。 */
function sensorHookList(t: Translate, detail: FocalDetail): ReactElement {
  return h(
    'section',
    { className: 'dshhw-panel-section' },
    h('h2', null, t('dissSensorHooks', { count: detail.sensor_hooks?.length ?? 0 })),
    (detail.sensor_hooks ?? []).map((hook, index) => {
      const eventLine = h(
        'div',
        null,
        hook.tool
          ? `${t('dissEvent', { event: String(hook.event_type ?? '') })} · ${t('dissTool', { tool: hook.tool })}`
          : t('dissEvent', { event: String(hook.event_type ?? '') }),
      )
      const questions = hook.jev_questions ?? []
      return h(
        'div',
        { className: 'dshhw-rule-item', key: `hook-${String(index)}` },
        eventLine,
        hook.match_pattern ? h('code', null, hook.match_pattern) : null,
        questions.length > 0
          ? h('div', null, t('dissJev', { questions: questions.join('；') }))
          : null,
      )
    }),
  )
}

/** 工具守卫区（旧 `detail.tool_guards.map(...)`）。 */
function toolGuardList(t: Translate, detail: FocalDetail): ReactElement {
  return h(
    'section',
    { className: 'dshhw-panel-section' },
    h('h2', null, t('dissToolGuards', { count: detail.tool_guards?.length ?? 0 })),
    (detail.tool_guards ?? []).map((guard, index) =>
      h(
        'div',
        { className: 'dshhw-rule-item', key: `guard-${String(index)}` },
        h('div', null, t('dissTool', { tool: String(guard.tool ?? '') })),
        guard.args_pattern ? h('code', null, guard.args_pattern) : null,
      ),
    ),
  )
}

/** 相关节点（侧栏）：读完常接着读 / 读完什么常来读它 / 电路邻居；都没有时显示关系占位。 */
function relatedSections(t: Translate, nb: DissectionDetailProps['nb'], detail: FocalDetail, onOpen: DissectionDetailProps['onOpen']): ReactElement[] {
  const related: ReactElement[] = []
  if ((detail.suggested_next ?? []).length > 0) {
    related.push(section(t('dissSuggestedNext'), neighborList(t, detail.suggested_next ?? [], onOpen, 'next')))
  }
  if ((nb.incoming ?? []).length > 0) {
    related.push(section(t('dissIncoming'), neighborList(t, nb.incoming ?? [], onOpen, 'incoming')))
  }
  if ((nb.neighbors ?? []).length > 0) {
    related.push(section(t('dissNeighbors'), neighborList(t, nb.neighbors ?? [], onOpen, 'neighbor')))
  }
  if (related.length === 0) {
    related.push(
      section(
        t('dissRelations'),
        h(Text, { as: 'p', variant: 'caption', muted: true, className: 'dshhw-muted' }, t('dissNoRelations')),
      ),
    )
  }
  return related
}

/** 解剖详情：概念头部 + 主区 + 侧栏。 */
export function DissectionDetail({ nb, t, onOpen, onBack }: DissectionDetailProps): ReactElement {
  const detail: FocalDetail = nb.focal ?? {}
  const meta = metaLines(t, detail)
  const members = detail.members ?? []
  const hooks = detail.sensor_hooks ?? []
  const guards = detail.tool_guards ?? []
  const inhibitions = inhibitionLines(detail)
  const title = detail.name ?? `#${String(detail.id ?? detail.concept_id ?? '')}`
  const aliases = detail.aliases ?? []

  const header = h(
    'header',
    { className: 'dshhw-concept-head' },
    h(Button, { variant: 'ghost', size: 'sm', onClick: onBack }, t('dissBack')),
    h('h1', { className: 'dshhw-concept-title' }, title),
    h(
      'div',
      { className: 'dshhw-concept-badges' },
      roleBadge(t, detail.role),
      stateBadge(t, detail.role, detail.is_active),
      (detail.tags ?? []).map((tag, index) =>
        h(Badge, { key: `tag-${String(index)}-${tag}`, children: `# ${tag}` }),
      ),
    ),
  )

  const main = h(
    'article',
    { className: 'dshhw-dissection-main ds-split__main' },
    detail.when_to_read
      ? h('div', { className: 'dshhw-when-box' }, h('strong', null, t('dissWhenToRead')), detail.when_to_read)
      : null,
    h(ConceptBody, { content: detail.content || t('dissNoContent') }),
    aliases.length > 0
      ? h(
          Text,
          { as: 'p', variant: 'caption', muted: true, className: 'dshhw-aliases' },
          t('dissAliases', { names: aliases.join('、') }),
        )
      : null,
    meta.length > 0
      ? h(
          'dl',
          { className: 'dshhw-meta-grid' },
          meta.map(([label, value]) =>
            h(Fragment, { key: label }, h('dt', null, label), h('dd', null, String(value))),
          ),
        )
      : null,
    members.length > 0
      ? section(
          t('dissMembers', { count: members.length }),
          neighborList(t, members, onOpen, 'member'),
        )
      : null,
    hooks.length > 0 ? sensorHookList(t, detail) : null,
    guards.length > 0 ? toolGuardList(t, detail) : null,
    inhibitions.length > 0
      ? section(
          t('dissInhibitions'),
          ...inhibitions.map((line, index) => inhibitionItem(`inhibition-${String(index)}`, line)),
        )
      : null,
  )

  const aside = h(
    'aside',
    { className: 'dshhw-dissection-side ds-split__side' },
    relatedSections(t, nb, detail, onOpen),
  )

  return h(
    'div',
    { className: 'dshhw-dissection' },
    header,
    h(
      'div',
      { className: 'dshhw-dissection-body ds-split' },
      main,
      aside,
    ),
  )
}
