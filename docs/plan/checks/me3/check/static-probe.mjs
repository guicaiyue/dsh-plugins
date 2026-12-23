#!/usr/bin/env node
// ME3 检查轮 · 静态探测：地界 / 搬迁保真 / 路由 / 测试真假 / K13+locale。
//
// 只读工作树（me3）与主会话合入后的 refactor/harness 副本（--k13），只读检查方自己建的
// 构建副本（--repo，dist 产物在那里）。不写任何被检查文件。
//
// 用法：node static-probe.mjs --wt=<me3 worktree> --k13=<lead/refactor copy> --repo=<copy with dist>
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const args = Object.fromEntries(
  process.argv.slice(2).map((item) => {
    const i = item.indexOf('=')
    return i < 0 ? [item.replace(/^--/, ''), '1'] : [item.slice(2, i), item.slice(i + 1)]
  }),
)
const WT = args.wt
const K13 = args.k13
const REPO = args.repo
if (!WT || !K13 || !REPO) {
  console.error('用法：node static-probe.mjs --wt=<me3> --k13=<refactor/harness copy> --repo=<built copy>')
  process.exit(2)
}

let pass = 0
let fail = 0
const notes = []
const failures = []
function check(label, condition, detail = '') {
  if (condition) {
    pass += 1
    console.log(`  PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    fail += 1
    failures.push(label)
    console.log(`  FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}
function note(label, detail = '') {
  notes.push(label)
  console.log(`  NOTE ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function section(title) {
  console.log(`\n== ${title}`)
}
const read = (file) => fs.readFileSync(file, 'utf8')
const readJson = (file) => JSON.parse(read(file))
function run(cmd, cmdArgs, cwd) {
  const result = spawnSync(cmd, cmdArgs, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  return { status: result.status, out: result.stdout ?? '', err: result.stderr ?? '' }
}
const git = (...a) => run('git', ['-C', WT, ...a], WT)

// ────────────────────────────── A. 地界 / 提交 ──────────────────────────────
section('A. 地界：提交范围 / 旧包只读 / 工作树干净')
const status = git('status', '--porcelain').out.trim().split('\n').filter(Boolean)
const statusExtra = status.filter((line) => !line.includes('docs/plan/checks/me3/'))
check('工作树没有检查目录之外的改动', statusExtra.length === 0, JSON.stringify(statusExtra))
for (const hash of ['39112ef', '3ddd7bd']) {
  check(`提交 ${hash} 存在`, git('cat-file', '-t', hash).out.trim() === 'commit')
}
check('开发提交 3ddd7bd 是 HEAD 的祖先（检查提交只跟在它后面）', git('merge-base', '--is-ancestor', '3ddd7bd', 'HEAD').status === 0)
const afterDev = git('diff', '--name-only', '3ddd7bd..HEAD').out.trim().split('\n').filter(Boolean)
check('HEAD 相对 3ddd7bd 只多了检查目录的提交', afterDev.every((f) => f.startsWith('docs/plan/checks/me3/')), JSON.stringify(afterDev))
const oldDiff = git('diff', '--stat', 'e8c1a7b..HEAD', '--', 'packages/dsh-horon').out.trim()
check('packages/dsh-horon/** 自基线 e8c1a7b 起一行未改', oldDiff === '', oldDiff)
const hostDiff = git('diff', '--stat', 'e8c1a7b..HEAD', '--', 'modules/memory/src/host', 'modules/memory/console_api.py', 'modules/memory/web').out.trim()
check('模块宿主 / console_api.py / web/ 自基线未改（ME3 没补路由）', hostDiff === '', hostDiff)
const featFiles = git('show', '--name-only', '--format=', '39112ef').out.trim().split('\n').filter(Boolean)
const allowed = (f) =>
  f.startsWith('modules/memory/') ||
  f === 'packages/dsh-harness/src/generated/modules.ts' ||
  f.startsWith('docs/plan/worklog/me3/')
const badFeat = featFiles.filter((f) => !allowed(f))
check('39112ef 只改 ME3 地界（modules/memory/** + 生成物 + worklog）', badFeat.length === 0, JSON.stringify(badFeat))
const docsFiles = git('show', '--name-only', '--format=', '3ddd7bd').out.trim().split('\n').filter(Boolean)
check('3ddd7bd 只改 docs/plan/worklog/me3/**', docsFiles.every((f) => f.startsWith('docs/plan/worklog/me3/')))
const changedOther = git('diff', '--name-only', 'e8c1a7b..HEAD', '--', 'packages/dsh-harness/test', 'packages/dsh-harness/tests', 'tools', 'libs/kernel', 'libs/dsh-api', 'tools/harness-manifest').out.trim()
check('未改共享测试 / kernel / tools / K13 基线（地界只读）', changedOther === '', changedOther)

// ────────────────────────────── B. 搬迁保真 ──────────────────────────────
section('B. 搬迁保真：旧 review/dissection 视图 ↔ 新两页')
const oldReview = read(path.join(WT, 'packages/dsh-horon/web/review-view.js'))
const oldDiss = read(path.join(WT, 'packages/dsh-horon/web/dissection-view.js'))
const oldApp = read(path.join(WT, 'packages/dsh-horon/web/app.js'))
const oldApi = read(path.join(WT, 'packages/dsh-horon/web/api.js'))
const oldGraph = read(path.join(WT, 'packages/dsh-horon/web/graph-view.js'))
const newReview = read(path.join(WT, 'modules/memory/src/client/ReviewPage.tsx'))
const newDiss = read(path.join(WT, 'modules/memory/src/client/DissectionPage.tsx'))
const newDetail = read(path.join(WT, 'modules/memory/src/client/dissection/detail.tsx'))
const newModel = read(path.join(WT, 'modules/memory/src/client/dissection/model.ts'))
const newConsoleApi = read(path.join(WT, 'modules/memory/src/client/kit/console-api.ts'))
const zh = read(path.join(WT, 'modules/memory/src/client/kit/messages-zh.ts'))
const en = read(path.join(WT, 'modules/memory/src/client/kit/messages-en.ts'))
const styles = read(path.join(WT, 'modules/memory/src/client/styles.ts'))
const newSource = [newReview, newDiss, newDetail, newModel].join('\n')

// B1. 旧视图里写死的中文串（审核 + 解剖；app.js 的外壳串单列）必须在新页面/文案表里出现。
const reviewTexts = [
  '知识', '传感器', '逻辑门', '守卫', '正文', '书腰（when_to_read）', '（空）',
  '新增节点', '删除节点', '修改前', '修改后', '同意', '回滚', '处理中…', '已完成',
  '待审修改（', '刷新', '没有待审修改。', '读取失败：',
]
const dissTexts = [
  '知识', '传感器', '逻辑门', '守卫', '放行', '拦截', '通电', '熄灭',
  '正在读取概念…', '读取失败：', '← 图谱', '何时该读', '别名：', '（无正文）',
  '生命周期', '激活类型', '激活规则', '点火', '体积',
  '组合成员（', '传感器钩子（', '事件：', '工具：', 'Jev 问题：',
  '工具守卫（', '抑制关系', '读完常接着读', '读完什么常来读它', '电路邻居',
  '关系', '这个节点还没有电路邻居或阅读路径。', '权重 ',
]
const missingReview = reviewTexts.filter((text) => !zh.includes(text) && !newSource.includes(text))
const missingDiss = dissTexts.filter((text) => !zh.includes(text) && !newSource.includes(text))
check('旧审核视图中文串逐条在新文案表/页面里', missingReview.length === 0, JSON.stringify(missingReview))
check('旧解剖视图中文串逐条在新文案表/页面里', missingDiss.length === 0, JSON.stringify(missingDiss))
// 旧 review-view.js / dissection-view.js 里的中文串全部（除模板碎片）应能在新代码里找到。
const extractLiterals = (text) =>
  [...new Set([...text.matchAll(/['"`]([^'"`\n]*[\u4e00-\u9fff][^'"`\n]*)['"`]/g)].map((m) => m[1]))]
const oldLiterals = [...extractLiterals(oldReview), ...extractLiterals(oldDiss)]
const missingOld = oldLiterals.filter((lit) => {
  // 模板字面量被粗糙正则截断时只取第一个 ${ 之前的部分；再按正则元字符转义后找。
  const head = lit.split('${')[0].replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  if (head.trim() === '') return false
  return !new RegExp(head).test(newSource + '\n' + zh)
})
check('旧两视图所有中文串（含模板）都迁到新代码', missingOld.length === 0, JSON.stringify(missingOld))

// app.js 外壳（顶栏/会话标签/主题/60 秒刷新）——检查是否被明确记录为取舍。
const shellLiterals = ['刚刚', '未知宿主', '切换亮暗主题']
const shellMissing = shellLiterals.filter((text) => !newSource.includes(text) && !zh.includes(text))
check('app.js 外壳文案未搬（预期：会话标签/主题是控制台外壳）', shellMissing.length === 3, JSON.stringify(shellMissing))
const resultDoc = read(path.join(WT, 'docs/plan/worklog/me3/RESULT.md'))
const blockedDoc = read(path.join(WT, 'docs/plan/worklog/me3/BLOCKED.md'))
check(
  '未搬的取舍在 RESULT/BLOCKED 里写明（openNode 跳转 + 会话标签）',
  resultDoc.includes('openNode') && resultDoc.includes('session_id') && resultDoc.includes('取舍'),
)
const mentionsStateLoss = /(切标签|切页|重挂载|卸载).*(状态|丢失|重置)|(状态|重置).*(切标签|切页)/.test(resultDoc + blockedDoc)
note('旧控制台切模式保留解剖状态 vs 驾驶舱切标签卸载页面', mentionsStateLoss ? '已记录' : '未记录（inherent to cockpit page slot）')

// B2. t() 键在 zh / en 都存在（含动态角色键）。
const keys = new Set()
for (const m of newSource.matchAll(/\bt\(['"]([A-Za-z0-9_]+)['"]/g)) keys.add(m[1])
for (const m of newSource.matchAll(/['"](reviewRole[A-Za-z]+)['"]/g)) keys.add(m[1])
for (const m of newSource.matchAll(/['"](reviewField[A-Za-z]+)['"]/g)) keys.add(m[1])
const zhKeys = new Set([...zh.matchAll(/^\s*([A-Za-z0-9_]+):/gm)].map((m) => m[1]))
const enKeys = new Set([...en.matchAll(/^\s*([A-Za-z0-9_]+):/gm)].map((m) => m[1]))
const missZh = [...keys].filter((k) => !zhKeys.has(k))
const missEn = [...keys].filter((k) => !enKeys.has(k))
check(`两页用到的 ${keys.size} 个文案键在 zh 表里都有`, missZh.length === 0, JSON.stringify(missZh))
check(`两页用到的 ${keys.size} 个文案键在 en 表里都有`, missEn.length === 0, JSON.stringify(missEn))
// en 表必须是英文（不能是中文复制）。
const enEntries = [...en.matchAll(/^\s*((?:review|diss)[A-Za-z0-9_]+):\s*'([^']*)'/gm)]
const enChinese = enEntries.filter((m) => /[\u4e00-\u9fff]/.test(m[2])).map((m) => `${m[1]}=${m[2]}`)
check('en 表的 review*/diss* 条目不夹中文', enChinese.length === 0, JSON.stringify(enChinese))
check('en 表有 64 条 review*/diss* 文案', enEntries.length === 64, `实际 ${enEntries.length}`)

// B3. 页面用到的静态 class 都在 styles.ts 里有定义（DS 类除外）。
const classTokens = new Set()
for (const m of newSource.matchAll(/className:\s*['"`]([^'"`]+)['"`]/g)) {
  for (const token of m[1].split(/\s+/)) if (token && token !== '?') classTokens.add(token)
}
const unstyled = [...classTokens].filter((t) => !t.startsWith('ds-') && t !== 'dsh-ds' && !styles.includes(`.${t}`))
check(`${classTokens.size} 个页面 class 都在 styles.ts 里有样式（DS 类除外）`, unstyled.length === 0, JSON.stringify(unstyled))
// 旧类名 → 新 .dshhw-* 的迁移覆盖（抽查映射）。
const classMap = [
  ['review-page', 'dshhw-review-page'], ['review-top', 'dshhw-review-top'], ['review-list', 'dshhw-review-list'],
  ['review-item', 'dshhw-review-item'], ['review-head', 'dshhw-review-head'], ['review-name', 'dshhw-review-name'],
  ['review-time', 'dshhw-review-time'], ['review-actions', 'dshhw-review-actions'], ['review-note', 'dshhw-review-note'],
  ['diff-field', 'dshhw-diff-field'], ['diff-block', 'dshhw-diff-block'], ['diff-label', 'dshhw-diff-label'],
  ['diff-text', 'dshhw-diff-text'], ['dissection', 'dshhw-dissection'], ['concept-head', 'dshhw-concept-head'],
  ['concept-badges', 'dshhw-concept-badges'], ['concept-content', 'dshhw-concept-content'],
  ['when-box', 'dshhw-when-box'], ['when-label', 'dshhw-when-label'], ['aliases', 'dshhw-aliases'],
  ['meta-grid', 'dshhw-meta-grid'], ['panel-section', 'dshhw-panel-section'], ['link-body', 'dshhw-link-body'],
  ['rule-item', 'dshhw-rule-item'], ['view-placeholder', 'dshhw-placeholder'], ['muted', 'dshhw-muted'],
]
const mapMissing = classMap.filter(([, next]) => !styles.includes(`.${next}`)).map(([, next]) => next)
check('旧 app.css 的 review/dissection 类名逐条有 .dshhw-* 对应样式', mapMissing.length === 0, JSON.stringify(mapMissing))

// B4. 路由：旧 web/api.js ↔ 新 console-api.ts ↔ 宿主 console.ts ↔ console_api.py。
const routes = [
  ['sessions', "request('sessions')", "request('sessions')", "first === 'sessions'", '"sessions"'],
  ['graph', 'graph?${sessionQuery(session)}', 'graph?${sessionQuery(session)}', "first === 'graph'", '"graph"'],
  ['concept', 'concepts/${encodeURIComponent(', 'concepts/${encodeURIComponent(String(id))}', "parts.length === 2 && first === 'concepts'", '"concept"'],
  ['neighborhood', 'neighborhood/${encodeURIComponent(', 'neighborhood/${encodeURIComponent(String(id))}', "first === 'neighborhood'", '"neighborhood"'],
  ['search', 'concepts/search?q=', 'concepts/search?q=', "parts[1] === 'search'", '"search"'],
  ['reviews', "request('reviews')", "request('reviews')", "first === 'reviews'", '"reviews"'],
  ['approve', '/approve`', '/approve`', "parts[2] === 'approve'", '"approve"'],
  ['rollback', '/rollback`', '/rollback`', "parts[2] === 'rollback'", '"rollback"'],
  ['audit', "request('audit', { method: 'POST' })", "request('audit', { method: 'POST' })", "first === 'audit'", '"audit"'],
]
const hostConsole = read(path.join(WT, 'modules/memory/src/host/console.ts'))
const pyApi = read(path.join(WT, 'modules/memory/console_api.py'))
const routeBad = []
for (const [name, oldNeedle, newNeedle, hostNeedle, pyNeedle] of routes) {
  if (!oldApi.includes(oldNeedle)) routeBad.push(`${name}:旧 api.js 缺 ${oldNeedle}`)
  if (!newConsoleApi.includes(newNeedle)) routeBad.push(`${name}:新 console-api.ts 缺 ${newNeedle}`)
  if (!hostConsole.includes(hostNeedle)) routeBad.push(`${name}:宿主 console.ts 缺 ${hostNeedle}`)
  if (!pyApi.includes(pyNeedle)) routeBad.push(`${name}:console_api.py 缺 ${pyNeedle}`)
}
check('九个旧控制台方法在 旧 api.js / 新 console-api.ts / 宿主 / python 四层都在位', routeBad.length === 0, JSON.stringify(routeBad))
check('新 console-api.ts 的绝对前缀是 /dsh-horon/api/', newConsoleApi.includes("CONSOLE_API_BASE = '/dsh-horon/api/'"))
check('新 console-api.ts 与旧 api.js 的非 2xx 口径一致（detail / 截断 300 / status）',
  newConsoleApi.includes('text.slice(0, 300)') && newConsoleApi.includes('error.status = res.status') && oldApi.includes('text.slice(0, 300)'))
check('新 console-api.ts 的 query 编码与旧一致（session_id / q 都 encodeURIComponent）',
  newConsoleApi.includes('session_id=${encodeURIComponent(session ?? \'\')}') && newConsoleApi.includes('q=${encodeURIComponent(q)}'))

// B5. 死代码：graph / concept 在模块里无人调用。
const newPagesUsage = [...read(path.join(WT, 'modules/memory/src/client/kit/index.ts')), ...newReview, ...newDiss].join('\n')
const usedGraph = /consoleApi\.graph\(|\.graph\(/.test(newPagesUsage)
const usedConcept = /consoleApi\.concept\(|\.concept\(/.test(newPagesUsage)
check('两页不调用 graph()', !usedGraph)
check('两页不调用 concept()', !usedConcept)
check('旧 graph-view.js 确实调用 api.graph（RESULT 说「旧 web 视图也没调用」不准确）', oldGraph.includes('api.graph('))
check('旧 web 里没有 api.concept 调用（concept 一直是死方法）', !/api\.concept\(/.test(oldApp + oldReview + oldDiss + oldGraph))
note('console-api.ts 保留 graph()/concept()：模块六个页面都不调用（GraphPage 走 kit/api.ts 的 /dsh-horon/_dsh/graph）', 'dead code，2 个方法无测试覆盖')

// B6. 交互/功能清单（源码存在性 + 由测试行为覆盖）。
const features = [
  ['审核首屏 GET reviews', newReview.includes("consoleApi\n      .reviews()") || newReview.includes('.reviews()')],
  ['审核「同意」→ approve', newReview.includes('consoleApi.approve(')],
  ['审核「回滚」→ rollback', newReview.includes('consoleApi.rollback(')],
  ['审核「刷新」', newReview.includes('reviewRefresh')],
  ['审核「审计」POST audit', newReview.includes('consoleApi.audit()')],
  ['审核备注三态（处理中/成功/失败）', newReview.includes("reviewWorking") && newReview.includes("reviewDone") && newReview.includes('--error')],
  ['审核空列表文案', zh.includes('没有待审修改。')],
  ['审核读取失败文案', zh.includes('读取失败：{message}')],
  ['审核差异字段（正文/书腰）+ 空值（空）', zh.includes('书腰（when_to_read）') && zh.includes('（空）')],
  ['审核新增/删除节点徽标', zh.includes('新增节点') && zh.includes('删除节点')],
  ['解剖会话下拉 GET sessions', newDiss.includes('.sessions()')],
  ['解剖会话失败退回 devonly', newDiss.includes("session_id: 'devonly'")],
  ['解剖搜索 250ms 防抖', newDiss.includes('}, 250)')],
  ['解剖搜索最多 12 条', newDiss.includes('results.slice(0, 12)')],
  ['解剖 Enter 打开第一条', newDiss.includes("event.key === 'Enter'")],
  ['解剖 Escape 清空', newDiss.includes("event.key === 'Escape'")],
  ['解剖按 ID 解剖', newDiss.includes('openById') && newDiss.includes('dissConceptId')],
  ['解剖 neighborhood 带 session_id', newConsoleApi.includes('neighborhood/${encodeURIComponent(String(id))}?${sessionQuery(session)}')],
  ['解剖切会话重载', newDiss.includes('if (focalId !== undefined) void show(focalId, next)')],
  ['解剖加载中', zh.includes('正在读取概念…')],
  ['解剖读取失败', zh.includes('读取失败：{message}')],
  ['解剖返回', newDetail.includes("t('dissBack')")],
  ['详情状态徽标 guard 放行/拦截', newModel.includes("role === 'guard'") && zh.includes('放行') && zh.includes('拦截')],
  ['详情元信息五项', ['dissLifecycle', 'dissActivationType', 'dissActivationRule', 'dissOnFire', 'dissSize'].every((k) => newDetail.includes(k))],
  ['详情组合成员/钩子/守卫/抑制', ['dissMembers', 'dissSensorHooks', 'dissToolGuards', 'dissInhibitions'].every((k) => newDetail.includes(k))],
  ['详情侧栏三类相关 + 关系占位', ['dissSuggestedNext', 'dissIncoming', 'dissNeighbors', 'dissRelations', 'dissNoRelations'].every((k) => newDetail.includes(k))],
  ['邻居条目角色/状态/权重', newModel.includes('neighborMeta') && zh.includes('权重 {weight}')],
  ['体积格式化 0 B / B / KB', newModel.includes("return '0 B'") && newModel.includes('.toFixed(1)} KB')],
  ['邻居点击再解剖', newDetail.includes('onOpen(id)')],
]
const missingFeatures = features.filter(([, ok]) => !ok).map(([name]) => name)
check(`${features.length} 项旧视图交互/文案在新页面里都有对应`, missingFeatures.length === 0, JSON.stringify(missingFeatures))

// ────────────────────────────── C. 测试真假 ──────────────────────────────
section('C. 测试真假：skip/todo/only、断言形态、用例数')
const testDir = path.join(WT, 'modules/memory/test')
const testFiles = fs.readdirSync(testDir).filter((f) => f.endsWith('.mjs'))
const testText = testFiles.map((f) => read(path.join(testDir, f))).join('\n')
check('modules/memory/test 没有 .skip / .todo / .only / xit / xdescribe', !/\.(skip|todo|only)\(|\bxit\(|\bxdescribe\(/.test(testText))
check('没有 `|| true` 吞失败', !/\|\|\s*true/.test(testText))
const reviewTest = read(path.join(testDir, 'pages-review-dissection.test.mjs'))
const contractTest = read(path.join(testDir, 'pages-contract.test.mjs'))
check('新页面测试 9 条（node --test）', (reviewTest.match(/^test\(/gm) ?? []).length === 9)
check('契约测试 5 条', (contractTest.match(/^test\(/gm) ?? []).length === 5)
check('页面测试跑真实产物块（client.ReviewPage.js / client.DissectionPage.js）',
  reviewTest.includes("'client.ReviewPage.js'") && reviewTest.includes("'client.DissectionPage.js'"))
check('页面测试断言真实请求路径/方法（不是只看文本存在）',
  reviewTest.includes("assert.equal(approveCall.path, '/reviews/1/approve')") &&
    reviewTest.includes('assert.equal(auditCall.method, \'POST\')') &&
    reviewTest.includes('assert.match(searchCall.path, /q=alpha/)'))
check('页面测试断言重拉（刷新/同意后 GET reviews 计数）', reviewTest.includes('同意成功后重拉 reviews 列表') && reviewTest.includes('点「刷新」重拉 reviews'))
check('契约测试含 data-harness-page 与 order/标签/生成物断言',
  contractTest.includes('data-harness-page') && contractTest.includes('FROZEN_PAGES') && contractTest.includes('modules.ts'))

// ────────────────────────────── D. K13 / locale ──────────────────────────────
section('D. K13 基线与 locale（主会话合入后的 refactor/harness 副本）')
const baseline = readJson(path.join(K13, 'packages/dsh-harness/tests/pages/baseline.json'))
const pages = baseline.cockpit?.pages ?? []
check('baseline 是 12 页', pages.length === 12, `实际 ${pages.length}`)
const reviewPage = pages.find((p) => p.key === 'horon-review')
const dissPage = pages.find((p) => p.key === 'horon-dissection')
check('horon-review 在 position 7 / order 31 / label 审核 / plugin dsh-harness',
  reviewPage?.position === 7 && reviewPage?.declaredOrder === 31 && reviewPage?.label === '审核' && reviewPage?.plugin === 'dsh-harness',
  JSON.stringify(reviewPage))
check('horon-dissection 在 position 8 / order 32 / label 解剖 / plugin dsh-harness',
  dissPage?.position === 8 && dissPage?.declaredOrder === 32 && dissPage?.label === '解剖' && dissPage?.plugin === 'dsh-harness',
  JSON.stringify(dissPage))
check('审核页选择器是 .dshhw-page:has(h3:text-is("审核"))', reviewPage?.selector === '.dshhw-page:has(h3:text-is("审核"))')
check('解剖页选择器是 .dshhw-page:has(h3:text-is("解剖"))', dissPage?.selector === '.dshhw-page:has(h3:text-is("解剖"))')
for (const page of [reviewPage, dissPage]) {
  const m = /^(.*):(\d+)$/.exec(page?.source ?? '')
  let line = ''
  if (m !== null) {
    const file = path.join(K13, m[1])
    line = fs.existsSync(file) ? read(file).split('\n')[Number(m[2]) - 1] ?? '' : '<缺文件>'
  }
  check(`${page?.key} 的 source ${page?.source} 那一行真的是 key 声明`, line.includes(`"key": "${page?.key}"`), line.trim())
}
// page-catalog 与 baseline 逐条一致（自己再对一遍）。
const catalogModule = await import(`file://${path.join(K13, 'packages/dsh-harness/tests/pages/page-catalog.mjs')}`)
const catReview = catalogModule.catalogByKey('horon-review')
const catDiss = catalogModule.catalogByKey('horon-dissection')
for (const [name, cat, base] of [['horon-review', catReview, reviewPage], ['horon-dissection', catDiss, dissPage]]) {
  check(`page-catalog 的 ${name} 与 baseline 一致（key/label/order/selector/source/plugin）`,
    cat !== undefined && cat.label === base?.label && cat.declaredOrder === base?.declaredOrder &&
      cat.selector === base?.selector && cat.source === base?.source && cat.plugin === base?.plugin,
    JSON.stringify(cat))
}
const locale = read(path.join(K13, 'libs/kernel/src/locale.ts'))
check("locale.ts 有 page.horon-review.title: text('审核', 'Review')", locale.includes("'page.horon-review.title': text('审核', 'Review')"))
check("locale.ts 有 page.horon-dissection.title: text('解剖', 'Dissection')", locale.includes("'page.horon-dissection.title': text('解剖', 'Dissection')"))
const allowedFailures = baseline.allowedFailures ?? []
const afReview = allowedFailures.find((f) => f.method === 'GET' && f.path === '/dsh-horon/api/reviews')
const afSessions = allowedFailures.find((f) => f.method === 'GET' && f.path === '/dsh-horon/api/sessions')
check('allowedFailures 有 GET /dsh-horon/api/reviews 503', afReview?.status === 503, JSON.stringify(afReview))
check('allowedFailures 有 GET /dsh-horon/api/sessions 503', afSessions?.status === 503, JSON.stringify(afSessions))
const catFailures = catalogModule.DEFAULT_ALLOWED_FAILURES ?? []
check('page-catalog 的 DEFAULT_ALLOWED_FAILURES 与 baseline 逐条一致（含 why）',
  JSON.stringify(catFailures) === JSON.stringify(allowedFailures), `${catFailures.length} vs ${allowedFailures.length}`)
// 模块清单与生成物（me3 工作树）。
const moduleJson = readJson(path.join(WT, 'modules/memory/module.json'))
const mReview = moduleJson.pages.find((p) => p.key === 'horon-review')
const mDiss = moduleJson.pages.find((p) => p.key === 'horon-dissection')
check('module.json：horon-review 审核 31 / ReviewPage', mReview?.label === '审核' && mReview?.order === 31 && mReview?.component === 'src/client/ReviewPage.tsx' && mReview?.export === 'ReviewPage')
check('module.json：horon-dissection 解剖 32 / DissectionPage', mDiss?.label === '解剖' && mDiss?.order === 32 && mDiss?.component === 'src/client/DissectionPage.tsx' && mDiss?.export === 'DissectionPage')
const generated = read(path.join(WT, 'packages/dsh-harness/src/generated/modules.ts'))
check('生成的 modules.ts 含两页登记行',
  generated.includes('"key":"horon-review"') && generated.includes('"key":"horon-dissection"') &&
    generated.includes('"order":31') && generated.includes('"order":32'))
// 构建产物（检查方的 repo 副本，由 run-check 先 build）。
const distDir = path.join(REPO, 'packages/dsh-harness/dist')
const chunks = fs.existsSync(distDir) ? fs.readdirSync(distDir).filter((n) => n.endsWith('.js')).sort() : []
check('构建产物含 client.ReviewPage.js', chunks.includes('client.ReviewPage.js'), chunks.join(','))
check('构建产物含 client.DissectionPage.js', chunks.includes('client.DissectionPage.js'))
const entry = fs.existsSync(path.join(distDir, 'client.js')) ? read(path.join(distDir, 'client.js')) : ''
check('client.js 对两块都是 require.async',
  entry.includes('require.async("./client.ReviewPage.js")') && entry.includes('require.async("./client.DissectionPage.js")'))
const pageChunks = chunks.filter((n) => n !== 'client.js')
check('11 个页面块（11 页，含两个新块）', pageChunks.length === 11, `${pageChunks.length}: ${pageChunks.join(',')}`)
check('两个新块只 require("react") 不带别的块依赖',
  ['client.ReviewPage.js', 'client.DissectionPage.js'].every((n) => {
    const text = read(path.join(distDir, n))
    const reqs = [...text.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1])
    return reqs.length === 1 && reqs[0] === 'react'
  }))
// K13 文档漂移（主会话文件，不是 ME3 地界，只记 NOTE）。
const k13Readme = read(path.join(K13, 'packages/dsh-harness/tests/pages/README.md'))
note('K13 README 仍写「13 条测试 / 10 个页面 / 白名单只有两条」（主会话更新 K13 时漏改文档）',
  `${k13Readme.includes('13 条测试') && k13Readme.includes('10 个页面') && k13Readme.includes('只有两条')}`)

// ────────────────────────────── 汇总 ──────────────────────────────
console.log(`\nstatic-probe: ${pass} PASS / ${fail} FAIL / ${notes.length} NOTE`)
if (fail > 0) {
  console.log('FAILED:', JSON.stringify(failures))
  process.exit(1)
}
