// Dissection view (解剖): one concept in full, plus its circuit neighbours and
// reading-path associations. Calls /api/neighborhood/{id}, which returns the
// focal detail together with neighbours / internal links / incoming paths.

import { h } from './dom.js'

const ROLE_TEXT = { plain: '知识', sensor: '传感器', logic: '逻辑门', guard: '守卫' }

function stateText(role, active) {
  if (role === 'guard') return Number(active) ? '放行' : '拦截'
  return Number(active) ? '通电' : '熄灭'
}

const ROLE_TONE = { plain: '', sensor: ' ds-badge--accent', logic: ' ds-badge--warn', guard: ' ds-badge--danger' }

function roleBadge(role) {
  return h('span', { class: `ds-badge${ROLE_TONE[role] ?? ''}` }, ROLE_TEXT[role] ?? role ?? '知识')
}

function stateBadge(role, active) {
  return h('span', { class: `ds-badge${Number(active) ? ' ds-badge--ok' : ''}` }, stateText(role, active))
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n <= 0) return '0 B'
  if (n < 1024) return `${n} B`
  return `${(n / 1024).toFixed(1)} KB`
}

function section(title, ...children) {
  return h('section', { class: 'panel-section' }, h('h2', null, title), ...children)
}

function neighborItem(item, openNode) {
  const id = item.concept_id ?? item.id
  const name = item.concept_name ?? item.name
  const meta = []
  if (item.role) meta.push(ROLE_TEXT[item.role] ?? item.role)
  if (item.is_active !== undefined && item.role) meta.push(stateText(item.role, item.is_active))
  if (typeof item.weight === 'number') meta.push(`权重 ${Number(item.weight).toFixed(2)}`)
  return h(
    'button',
    { class: 'ds-list__item', type: 'button', onClick: () => openNode(id) },
    h(
      'span',
      { class: 'link-body' },
      h('span', { class: 'ds-list__text' }, name),
      item.when_to_read
        ? h('span', { class: 'ds-text ds-text--caption ds-text--muted ds-list__text' }, item.when_to_read)
        : null,
      meta.length
        ? h('span', { class: 'ds-text ds-text--caption ds-text--muted' }, meta.join(' · '))
        : null,
    ),
  )
}

function neighborList(items, openNode) {
  return h('div', { class: 'ds-list' }, items.map((item) => neighborItem(item, openNode)))
}

export function createDissectionView(root, { api, getSession, openNode, back }) {
  root.classList.add('view', 'view-dissection')
  let token = 0
  let currentId = null

  async function show(id, session) {
    currentId = id
    const ticket = ++token
    root.replaceChildren(h('div', { class: 'view-placeholder' }, '正在读取概念…'))
    try {
      const nb = await api.neighborhood(id, session ?? getSession())
      if (ticket !== token) return
      render(nb)
    } catch (error) {
      if (ticket !== token) return
      root.replaceChildren(
        h('div', { class: 'view-placeholder error' }, `读取失败：${error?.message ?? error}`),
      )
    }
  }

  function render(nb) {
    const detail = nb.focal
    const meta = []
    if (detail.lifespan) meta.push(['生命周期', detail.lifespan])
    if (detail.activation_type) meta.push(['激活类型', detail.activation_type])
    if (detail.activation_rule) meta.push(['激活规则', detail.activation_rule])
    if (detail.on_fire) meta.push(['点火', detail.on_fire])
    meta.push(['体积', formatBytes(detail.byte_size)])

    const header = h(
      'header',
      { class: 'concept-head' },
      h('button', { class: 'ds-btn ds-btn--ghost', type: 'button', onClick: back }, '← 图谱'),
      h('h1', { class: 'ds-text ds-text--title concept-title' }, detail.name),
      h(
        'div',
        { class: 'concept-badges' },
        roleBadge(detail.role),
        stateBadge(detail.role, detail.is_active),
        detail.tags?.map((tag) => h('span', { class: 'ds-badge' }, `# ${tag}`)),
      ),
    )

    const main = h(
      'article',
      { class: 'dissection-main' },
      detail.when_to_read
        ? h(
            'div',
            { class: 'when-box' },
            h('span', { class: 'when-label' }, '何时该读'),
            h('p', null, detail.when_to_read),
          )
        : null,
      detail.aliases?.length
        ? h('p', { class: 'aliases' }, `别名：${detail.aliases.join('、')}`)
        : null,
      h('pre', { class: 'concept-content' }, detail.content || '（无正文）'),
      meta.length
        ? h(
            'dl',
            { class: 'meta-grid' },
            meta.map(([label, value]) => [
              h('dt', null, label),
              h('dd', null, String(value)),
            ]),
          )
        : null,
      detail.members?.length
        ? section(
            `组合成员（${detail.members.length}）`,
            neighborList(
              detail.members.map((m) => ({
                concept_id: m.concept_id,
                name: m.name,
                when_to_read: m.when_to_read,
                role: m.role,
                is_active: m.is_active,
              })),
              openNode,
            ),
          )
        : null,
      detail.sensor_hooks?.length
        ? section(
            `传感器钩子（${detail.sensor_hooks.length}）`,
            detail.sensor_hooks.map((hook) =>
              h(
                'div',
                { class: 'rule-item' },
                h('div', null, `事件：${hook.event_type}${hook.tool ? ` · 工具：${hook.tool}` : ''}`),
                hook.match_pattern ? h('code', null, hook.match_pattern) : null,
                hook.jev_questions?.length
                  ? h('div', null, `Jev 问题：${hook.jev_questions.join('；')}`)
                  : null,
              ),
            ),
          )
        : null,
      detail.tool_guards?.length
        ? section(
            `工具守卫（${detail.tool_guards.length}）`,
            detail.tool_guards.map((guard) =>
              h(
                'div',
                { class: 'rule-item' },
                h('div', null, `工具：${guard.tool}`),
                guard.args_pattern ? h('code', null, guard.args_pattern) : null,
              ),
            ),
          )
        : null,
      detail.inhibitions?.length || detail.inhibiting?.length
        ? section(
            '抑制关系',
            [
              ...(detail.inhibitions ?? []).map((inh) =>
                h('div', { class: 'rule-item' }, `${inh.inhibitor_name ?? inh.inhibitor_concept_id} ─⊣ ${detail.name}`),
              ),
              ...(detail.inhibiting ?? []).map((inh) =>
                h('div', { class: 'rule-item' }, `${detail.name} ─⊣ ${inh.target_name ?? inh.target_concept_id}`),
              ),
            ],
          )
        : null,
    )

    const related = []
    if (detail.suggested_next?.length) {
      related.push(section('读完常接着读', neighborList(detail.suggested_next, openNode)))
    }
    if (nb.incoming?.length) {
      related.push(section('读完什么常来读它', neighborList(nb.incoming, openNode)))
    }
    if (nb.neighbors?.length) {
      related.push(section('电路邻居', neighborList(nb.neighbors, openNode)))
    }
    if (!related.length) {
      related.push(section('关系', h('p', { class: 'muted' }, '这个节点还没有电路邻居或阅读路径。')))
    }

    const aside = h('aside', { class: 'dissection-side ds-split__side' }, related)

    root.replaceChildren(
      h(
        'div',
        { class: 'dissection' },
        header,
        h('div', { class: 'dissection-body ds-split' }, h('div', { class: 'dissection-main ds-split__main' }, main), aside),
      ),
    )
  }

  return {
    show,
    reload: () => (currentId === null ? undefined : show(currentId, getSession())),
    hide: () => root.replaceChildren(),
  }
}
