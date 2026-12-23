/**
 * K12a 检查探针 1：leftpanel 运行时把「集合模式」从开切到关，集合行/卡片/固定标记是否卸掉。
 *
 * 只用被测包自带的 test/helpers/browser.mjs（只读 import），不写业务文件。
 * 期望（BLOCKED.md #1）：collection 变为 false 后，collectionRow / card / PIN_ATTR 仍在 → 复现 bug。
 */
import { findAll, reportRows, runLeftpanel } from '../packages/dsh-leftpanel/test/helpers/browser.mjs'

const PIN_ATTR = 'data-dsh-leftpanel-pinned'
const COLLECTION_ATTR = 'data-dsh-leftpanel-collection'
const CARD_ATTR = 'data-dsh-leftpanel-card'

const panels = (...ids) => ids.map((id, order) => ({ id, label: id[0].toUpperCase() + id.slice(1), order }))
const rowsOf = (...ids) => ids.map((id) => id[0].toUpperCase() + id.slice(1))

const run = runLeftpanel({
  entries: panels('plugins', 'schedules'),
  rows: rowsOf('plugins', 'schedules'),
  collection: { enabled: true, selectedId: null },
})

const state = () => ({
  collection: { ...run.snapshot().collection },
  collectionRow: run.collectionRow() !== null,
  card: run.card() !== null,
  pinned: run.nav.hasAttribute(PIN_ATTR),
  navChildren: run.nav.children.length,
  navChildAttrs: run.nav.children.map((node) => node.getAttribute(COLLECTION_ATTR) !== null),
  bodyCards: run.body.children.filter((node) => node.getAttribute(CARD_ATTR) !== null).length,
  rows: reportRows(run.nav),
})

console.log('before:', JSON.stringify(state()))

const switches = findAll(run.renderSection(), (node) => typeof node.props?.onToggle === 'function')
const collectionSwitch = switches.find((node) => String(node.props.label).startsWith('collectionName'))
if (collectionSwitch === undefined) {
  console.error('collection switch not found in settings section')
  process.exit(2)
}
collectionSwitch.props.onToggle()
await run.flush()

const after = state()
console.log('after :', JSON.stringify(after))

const bugPresent =
  after.collection.enabled === false && (after.collectionRow || after.card || after.pinned)
if (bugPresent) {
  console.log('BUG REPRODUCED: collection.enabled=false but the injected row/card/pin mark are still mounted')
  console.log('  (panel rows are visible again:', JSON.stringify(after.rows) + ')')
  process.exit(0)
}
console.log('NOT REPRODUCED: switching collection mode off cleaned up the injected row/card/pin mark')
process.exit(1)
