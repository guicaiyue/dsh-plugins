// The Horon console page (served at /dsh-horon/). First-party source, no build:
//   top bar  — brand, mode switch (图谱 / 解剖 / 审核), search, session, theme
//   views    — graph-view.js (galaxy), dissection-view.js (concept detail),
//              review-view.js (pending snapshots)
// Adding a panel/action later (e.g. agent maintenance results, keep/delete/add node
// actions) is a matter of adding one view module and one entry to MODES.

import { h } from './dom.js'
import { api } from './api.js'
import { initTheme } from './theme.js'
import { createGraphView } from './graph-view.js'
import { createDissectionView } from './dissection-view.js'
import { createReviewView } from './review-view.js'

const ADAPTERS = {
  dsh: 'DeepSeek Harness',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
}

const app = document.getElementById('app')
app.className = 'app dsh-ds'

const theme = initTheme()

const state = {
  sessions: [],
  session: '',
  mode: 'galaxy',
  focalId: null,
  reviewCount: 0,
}

function agoText(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  if (minutes < 1440) return `${Math.round(minutes / 60)} 小时前`
  const days = Math.round(minutes / 1440)
  return `${days} 天前`
}

function sessionLabel(item, all) {
  if (item.session_id === 'devonly') return '离线（devonly）'
  const host = ADAPTERS[item.adapter ?? ''] ?? item.adapter ?? '未知宿主'
  const twins = all.filter((o) => o.adapter === item.adapter && o.session_id !== 'devonly').length
  const suffix = twins > 1 ? ` (${item.session_id.slice(0, 4)})` : ''
  return `${host} — ${agoText(item.last_active_at)}${suffix}`
}

// ── error banner ────────────────────────────────────────────────────────────
const banner = h('div', { class: 'banner', role: 'alert', hidden: true })
let bannerTimer = null
function showError(message) {
  banner.textContent = message
  banner.hidden = false
  clearTimeout(bannerTimer)
  bannerTimer = setTimeout(() => { banner.hidden = true }, 8000)
}

// ── top bar ─────────────────────────────────────────────────────────────────
const modeButtons = {}
const modeLabel = {}
const MODES = [
  ['galaxy', '图谱'],
  ['dissection', '解剖'],
  ['review', '审核'],
]

for (const [id, label] of MODES) {
  modeLabel[id] = h('span', null, label)
  modeButtons[id] = h(
    'button',
    {
      class: 'ds-seg__item',
      type: 'button',
      role: 'tab',
      'aria-selected': 'false',
      'data-mode': id,
      onClick: () => setMode(id),
    },
    modeLabel[id],
  )
}

const searchInput = h('input', {
  id: 'horon-search',
  class: 'ds-input',
  type: 'search',
  placeholder: '搜索概念：名字 / 别名 / 书腰 / 正文…',
  'aria-label': '搜索概念',
  autocomplete: 'off',
})
const searchResults = h('div', { class: 'ds-menu search-results', hidden: true })
const searchWrap = h('div', { class: 'search-wrap' }, searchInput, searchResults)

const sessionSelect = h('select', { class: 'ds-select session-select', 'aria-label': '会话' })
sessionSelect.addEventListener('change', () => {
  state.session = sessionSelect.value
  applySession()
})

const themeButton = h(
  'button',
  { class: 'ds-icon-btn ds-icon-btn--neutral', type: 'button', 'aria-label': '切换亮暗主题', title: '切换亮暗主题', onClick: () => {
    theme.toggle()
    themeButton.textContent = theme.get() === 'dark' ? '☾' : '☀'
  } },
  theme.get() === 'dark' ? '☾' : '☀',
)

const topbar = h(
  'header',
  { class: 'topbar' },
  h(
    'div',
    { class: 'topbar-left' },
    h('span', { class: 'logo ds-text ds-text--title' }, 'Horon'),
    h('div', { class: 'ds-seg', role: 'tablist' }, MODES.map(([id]) => modeButtons[id])),
  ),
  h('div', { class: 'topbar-center' }, searchWrap),
  h('div', { class: 'topbar-right' }, sessionSelect, themeButton),
)

// ── views ───────────────────────────────────────────────────────────────────
const galaxyRoot = h('section', { class: 'view-host', 'data-view': 'galaxy' })
const dissectionRoot = h('section', { class: 'view-host', 'data-view': 'dissection', hidden: true })
const reviewRoot = h('section', { class: 'view-host', 'data-view': 'review', hidden: true })
const content = h('main', { class: 'content' }, galaxyRoot, dissectionRoot, reviewRoot)

const graphView = createGraphView(galaxyRoot, {
  api,
  getSession: () => state.session,
  openNode: (id) => setMode('dissection', id),
})

const dissectionView = createDissectionView(dissectionRoot, {
  api,
  getSession: () => state.session,
  openNode: (id) => setMode('dissection', id),
  back: () => setMode('galaxy'),
})

const reviewView = createReviewView(reviewRoot, {
  api,
  openNode: (id) => setMode('dissection', id),
  onChanged: () => graphView.reload(),
  onCount: (count) => {
    state.reviewCount = count
    updateModeLabels()
  },
})

app.append(banner, topbar, content)

function updateModeLabels() {
  for (const [id, label] of MODES) {
    modeLabel[id].textContent = label
    if (id === 'review' && state.reviewCount > 0) {
      modeLabel[id].append(
        h('span', { class: 'ds-badge ds-badge--accent' }, String(state.reviewCount)),
      )
    }
  }
}

function updateModeButtons() {
  for (const [id] of MODES) {
    modeButtons[id].setAttribute('aria-selected', state.mode === id ? 'true' : 'false')
  }
}

function showView() {
  galaxyRoot.hidden = state.mode !== 'galaxy'
  dissectionRoot.hidden = state.mode !== 'dissection'
  reviewRoot.hidden = state.mode !== 'review'
  if (state.mode === 'galaxy') graphView.redraw()
  if (state.mode === 'review') reviewView.refresh()
}

function setMode(mode, focalId) {
  if (mode === 'dissection') {
    const id = focalId ?? state.focalId
    if (id === null || id === undefined) return
    state.focalId = id
    state.mode = 'dissection'
    updateModeButtons()
    showView()
    dissectionView.show(id, state.session)
    return
  }
  state.mode = mode
  updateModeButtons()
  showView()
}

// ── sessions ────────────────────────────────────────────────────────────────
function fillSessions(sessions) {
  const previous = state.session
  state.sessions = sessions
  const selected = sessions.some((s) => s.session_id === previous) ? previous : (sessions[0]?.session_id ?? 'devonly')
  state.session = selected
  sessionSelect.replaceChildren(
    ...sessions.map((s) => h('option', { value: s.session_id }, sessionLabel(s, sessions))),
  )
  sessionSelect.value = selected
}

function applySession() {
  graphView.load(state.session)
  if (state.mode === 'dissection' && state.focalId !== null) dissectionView.show(state.focalId, state.session)
}

async function refreshSessions() {
  try {
    const fresh = await api.sessions()
    const current = state.session
    const withCurrent = fresh.some((s) => s.session_id === current)
      ? fresh
      : [...(state.sessions.filter((s) => s.session_id === current)), ...fresh]
    state.sessions = withCurrent
    sessionSelect.replaceChildren(...withCurrent.map((s) => h('option', { value: s.session_id }, sessionLabel(s, withCurrent))))
    sessionSelect.value = current
  } catch (error) {
    console.error('refresh sessions failed', error)
  }
}

// ── search ──────────────────────────────────────────────────────────────────
let searchTimer = null
let searchToken = 0

function closeSearch() {
  searchResults.hidden = true
  searchResults.replaceChildren()
}

function openConcept(id) {
  searchInput.value = ''
  closeSearch()
  setMode('dissection', id)
}

function renderSearchResults(results) {
  searchResults.replaceChildren()
  if (!results?.length) {
    searchResults.append(h('div', { class: 'search-empty ds-text ds-text--caption ds-text--muted' }, '没有匹配的概念'))
    searchResults.hidden = false
    return
  }
  for (const item of results.slice(0, 12)) {
    const first = item.matches?.[0]
    searchResults.append(
      h(
        'button',
        { class: 'ds-menu__item search-item', type: 'button', onClick: () => openConcept(item.concept_id ?? item.id) },
        h(
          'span',
          { class: 'search-body' },
          h('span', { class: 'ds-list__text' }, item.concept_name ?? item.name),
          first?.snippet
            ? h('span', { class: 'ds-text ds-text--caption ds-text--muted ds-text--truncate' }, first.snippet)
            : null,
        ),
      ),
    )
  }
  searchResults.hidden = false
}

searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer)
  const q = searchInput.value.trim()
  if (!q) {
    closeSearch()
    return
  }
  searchTimer = setTimeout(async () => {
    const ticket = ++searchToken
    try {
      const results = await api.search(q)
      if (ticket !== searchToken) return
      renderSearchResults(results)
    } catch (error) {
      if (ticket !== searchToken) return
      searchResults.replaceChildren(h('div', { class: 'search-empty error' }, `搜索失败：${error?.message ?? error}`))
      searchResults.hidden = false
    }
  }, 250)
})

searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    searchInput.value = ''
    closeSearch()
    return
  }
  if (event.key === 'Enter') {
    const first = searchResults.querySelector('.search-item')
    if (first) first.click()
  }
})

document.addEventListener('pointerdown', (event) => {
  if (!searchWrap.contains(event.target)) closeSearch()
})

// ── boot ────────────────────────────────────────────────────────────────────
async function boot() {
  updateModeButtons()
  showView()
  try {
    const sessions = await api.sessions()
    fillSessions(sessions ?? [])
  } catch (error) {
    showError(`读取会话列表失败：${error?.message ?? error}`)
    fillSessions([{ session_id: 'devonly', adapter: null, last_active_at: new Date().toISOString() }])
  }
  await graphView.load(state.session)
  reviewView.refresh()
  setInterval(refreshSessions, 60000)
}

boot()
