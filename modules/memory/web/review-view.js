// Review view (审核): pending snapshots (agent edits waiting for approval).
// Approve / roll back per concept; reloads the list afterwards.

import { h } from './dom.js'

const ROLE_TEXT = { plain: '知识', sensor: '传感器', logic: '逻辑门', guard: '守卫' }
const FIELD_TEXT = { content: '正文', when_to_read: '书腰（when_to_read）' }

function textBlock(label, value) {
  const empty = value === null || value === undefined
  return h(
    'div',
    { class: 'diff-block' },
    h('div', { class: 'diff-label' }, label),
    empty ? h('div', { class: 'muted' }, '（空）') : h('pre', { class: 'diff-text' }, String(value)),
  )
}

function reviewCard(item, api, { openNode, onChanged, refresh }) {
  const actions = h('div', { class: 'review-actions' })
  const note = h('span', { class: 'review-note' })

  async function run(action) {
    for (const btn of actions.querySelectorAll('button')) btn.disabled = true
    note.className = 'review-note'
    note.textContent = '处理中…'
    try {
      const result = await action()
      note.className = 'review-note ok'
      note.textContent = result?.message ?? '已完成'
      onChanged?.()
    } catch (error) {
      note.className = 'review-note error'
      note.textContent = error?.message ?? String(error)
      for (const btn of actions.querySelectorAll('button')) btn.disabled = false
      return
    }
    await refresh()
  }

  actions.append(
    h('button', { class: 'ds-btn ds-btn--primary', type: 'button', onClick: () => run(() => api.approve(item.concept_id)) }, '同意'),
    h('button', { class: 'ds-btn', type: 'button', onClick: () => run(() => api.rollback(item.concept_id)) }, '回滚'),
    note,
  )

  return h(
    'article',
    { class: 'ds-card review-item' },
    h(
      'header',
      { class: 'review-head' },
      h('button', { class: 'ds-link ds-link--subtle review-name', type: 'button', onClick: () => openNode(item.concept_id) }, item.concept_name ?? `#${item.concept_id}`),
      item.role ? h('span', { class: 'ds-badge' }, ROLE_TEXT[item.role] ?? item.role) : null,
      item.is_creation ? h('span', { class: 'ds-badge ds-badge--ok' }, '新增节点') : null,
      item.is_deleted ? h('span', { class: 'ds-badge ds-badge--danger' }, '删除节点') : null,
      item.created_at ? h('span', { class: 'review-time' }, item.created_at) : null,
    ),
    (item.changes ?? []).map((change) =>
      h(
        'div',
        { class: 'diff' },
        h('div', { class: 'diff-field' }, FIELD_TEXT[change.field] ?? change.field),
        textBlock('修改前', change.original_value),
        textBlock('修改后', change.current_value),
        change.created_at ? h('div', { class: 'review-time' }, change.created_at) : null,
      ),
    ),
    actions,
  )
}

export function createReviewView(root, { api, openNode, onChanged, onCount }) {
  root.classList.add('view', 'view-review')

  async function refresh() {
    try {
      const items = await api.reviews()
      onCount?.(Array.isArray(items) ? items.length : 0)
      const list = h('div', { class: 'review-list' })
      if (!items?.length) {
        list.append(h('div', { class: 'view-placeholder' }, '没有待审修改。'))
      } else {
        for (const item of items)
          list.append(
            reviewCard(item, api, {
              openNode,
              onChanged,
              refresh,
            }),
          )
      }
      root.replaceChildren(
        h(
          'div',
          { class: 'review-page' },
          h(
            'div',
            { class: 'review-top' },
            h('h2', { class: 'ds-text ds-text--title page-title' }, `待审修改（${items?.length ?? 0}）`),
            h('button', { class: 'ds-btn', type: 'button', onClick: () => refresh() }, '刷新'),
          ),
          list,
        ),
      )
    } catch (error) {
      root.replaceChildren(h('div', { class: 'view-placeholder error' }, `读取失败：${error?.message ?? error}`))
    }
  }

  return { refresh }
}
