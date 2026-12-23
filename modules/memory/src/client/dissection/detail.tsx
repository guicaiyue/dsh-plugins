/**
 * 解剖详情渲染（搬自旧 `packages/dsh-horon/web/dissection-view.js` 的 `render` 与条目组件）。
 *
 * 逐条保留：
 *   - 头部：`← 图谱` 返回按钮、概念名、角色徽标、状态徽标（sensor/logic 通电/熄灭，guard 放行/拦截）、Tag 徽标；
 *   - 主区：`何时该读` 框、`别名：a、b`、正文 `<pre>`（空显示「（无正文）」）、元信息 dl
 *     （生命周期 / 激活类型 / 激活规则 / 点火 / 体积）、组合成员、传感器钩子、工具守卫、抑制关系；
 *   - 侧栏：`读完常接着读`、`读完什么常来读它`、`电路邻居`；都没有时显示 `关系` +
 *     「这个节点还没有电路邻居或阅读路径。」；
 *   - 邻居条目：概念名 + `when_to_read` + 角色 / 状态 / `权重 x.xx`，点击再解剖。
 * 类名从旧 `.view-*` / `.concept-*` / `.dissection-*` 等改成 `.dshhw-*`，DS 组件类照旧。
 */
import { createElement as h, Fragment } from 'react'
import type { ReactElement, ReactNode } from 'react'
import type {
  DissectionDetailProps,
  FocalDetail,
  NeighborItem,
  Translate,
} from '../kit/types.ts'
import { formatBytes, neighborMeta, roleText, roleTone, stateText } from './model.ts'

/** 角色徽标（旧 `roleBadge`）。 */
function roleBadge(t: Translate, role: string | undefined): ReactElement {
  return h(
    'span',
    { className: `ds-badge${roleTone(role)}` },
    roleText(t, role),
  )
}

/** 状态徽标（旧 `stateBadge`）。 */
function stateBadge(t: Translate, role: string | undefined, active: unknown): ReactElement {
  return h(
    'span',
    { className: `ds-badge${Number(active) ? ' ds-badge--ok' : ''}` },
    stateText(t, role, active),
  )
}

/** 侧栏 / 主区的小节（旧 `section(title, ...children)`）。 */
function section(title: string, ...children: ReactNode[]): ReactElement {
  return h('section', { className: 'dshhw-panel-section' }, h('h2', null, title), ...children)
}

/** 一条邻居 / 相关节点（旧 `neighborItem`）。 */
function neighborItem(t: Translate, item: NeighborItem, onOpen: DissectionDetailProps['onOpen'], key: string): ReactElement {
  const id = item.concept_id ?? item.id
  const name = item.concept_name ?? item.name
  const meta = neighborMeta(t, item)
  return h(
    'button',
    {
      key,
      type: 'button',
      className: 'ds-list__item',
      onClick: () => {
        onOpen(id)
      },
    },
    h(
      'span',
      { className: 'dshhw-link-body' },
      h('span', { className: 'ds-list__text' }, name),
      item.when_to_read
        ? h(
            'span',
            { className: 'ds-text ds-text--caption ds-text--muted ds-list__text' },
            item.when_to_read,
          )
        : null,
      meta.length > 0
        ? h('span', { className: 'ds-text ds-text--caption ds-text--muted' }, meta.join(' · '))
        : null,
    ),
  )
}

/** 邻居列表（旧 `neighborList`）。 */
function neighborList(
  t: Translate,
  items: readonly NeighborItem[],
  onOpen: DissectionDetailProps['onOpen'],
  prefix: string,
): ReactElement {
  return h(
    'div',
    { className: 'ds-list' },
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
    related.push(section(t('dissRelations'), h('p', { className: 'dshhw-muted' }, t('dissNoRelations'))))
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
    h('button', { type: 'button', className: 'ds-btn ds-btn--ghost', onClick: onBack }, t('dissBack')),
    h('h1', { className: 'dshhw-concept-title' }, title),
    h(
      'div',
      { className: 'dshhw-concept-badges' },
      roleBadge(t, detail.role),
      stateBadge(t, detail.role, detail.is_active),
      (detail.tags ?? []).map((tag, index) =>
        h('span', { className: 'ds-badge', key: `tag-${String(index)}-${tag}` }, `# ${tag}`),
      ),
    ),
  )

  const main = h(
    'article',
    { className: 'dshhw-dissection-main ds-split__main' },
    detail.when_to_read
      ? h(
          'div',
          { className: 'dshhw-when-box' },
          h('span', { className: 'dshhw-when-label' }, t('dissWhenToRead')),
          h('p', null, detail.when_to_read),
        )
      : null,
    aliases.length > 0
      ? h('p', { className: 'dshhw-aliases' }, t('dissAliases', { names: aliases.join('、') }))
      : null,
    h('pre', { className: 'dshhw-concept-content' }, detail.content || t('dissNoContent')),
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
