#!/usr/bin/env node
/**
 * ME1 检查轮 · skill provider 与本地运行时 status 的旧/新对拍（检查方自写）。
 *
 * 为什么做：搬入的 360 条测试全部用 `skills: false`，skill provider（list/get、horon-cli 正文改写、
 * horon-project 渲染）在新模块里没有任何测试覆盖；这里直接拿旧包与新模块各 apply 一次（同一个
 * Python 桩运行时、同一个临时 dataDir 形状），对拍：
 *   1. provider 名字：旧 dsh-horon → 新 harness-memory（identifiers 里标 mutable；这里记录差异）；
 *   2. 候选集合：horon-cli / horon-project 两个名字、描述、invocation、source、rank 完全相同；
 *   3. get() 出来的正文：horon-cli（改写后的手册）与 horon-project（渲染后的模板）逐字节相同；
 *   4. localSettings：除 dataDir 派生路径、lockPath（包/模块位置不同）、version（见下）外无差异；
 *   5. localStatus：除 dataDir/dbFile/envFile 与 startedAt 外逐字段相同。
 *
 * 发现（写进 CHECK）：`localSettings().version` 旧包读 package.json（1.8.0），新模块恒为 ''。
 */
import path from 'node:path'
import { writeFile } from 'node:fs/promises'

const WT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../../..')
const results = []
function check(label, ok, detail = '') {
  results.push({ label, ok: Boolean(ok), detail })
  console.log(`[skill-parity] ${ok ? 'PASS' : 'FAIL'} ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function note(label, detail = '') {
  console.log(`[skill-parity] .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const support = await import(path.join(WT, 'modules/memory/test/support.mjs'))
await support.isolateHome('dsh-horon-skill-parity-')
const source = await support.makeRuntimeSource()
const python = support.findPython()
if (!python) throw new Error('找不到 python3')

// 给 horon-cli 一个覆盖所有改写锚点的合成手册（真实上游手册不在仓库里；桩手册只有 39 字节）。
// 改写逻辑的旧/新输出必须逐字节相同，并且这些锚点确实被改写。
const SYNTH_MANUAL = `---
name: horon-cli
description: synthetic manual for parity probe
---
# 0. 开头

- **每次新会话（包括上下文压缩之后）**，先运行 \`login\`，在线离线都要运行。
- **在线与离线**：在线用服务，离线用本地。
修改启动清单用 \`add/delete <节点> tag boot\`。
- **检查现名时可以用 \`suggest_name <节点>\`**：候选只供参考，自己挑或改，改完跑 \`audit --concept <节点>\`。
例如，一个项目节点可以汇集项目目的、相关知识、执行路线和成果入口；一个状态节点可以表达某项工作是否达到判定标准。

## 四种角色
old roles
# 2. 保存、组织和读取知识
text
## 自省
old introspection
## 检索与阅读
old read
#### 2. 电路节点与 Tag
old circuit-naming
#### 3. 自检与改名
old self-check
# 3. 电路：把靠自觉记不住的事做成膝跳反射
old circuit
## 被守卫拦截时
old guard
光写 \`plain\` 下次动手前不会自己想起来读——打开 [horon-circuit](../horon-circuit/SKILL.md) 搭成膝跳反射（见第 3 节）
缺前置就先把那一步做完；规则过时或误伤时，读 [horon-circuit](../horon-circuit/SKILL.md) 修正它；需要人类授权时，告诉用户卡在哪里。
| Tag（或全库清单） | \`list_concepts [--tag "Tag 表达式"]\` | 全库或包含指定 Tag 成员的节点清单（支持 \`TagA & TagB\`、\`TagA \\| TagB\`） |
| Tag | \`list_tags\` | 已有 Tag 名 |
推荐一般不用手动管，手动管也行。
### 怎样拉取记忆
old pull
长文本和多行文本用对应的文件参数。
# 4. 图谱维护与插件
old maintenance
## 节点超长
old long
## 模型与现实的校正
old correction
## 调用入口
old entry
`
await writeFile(path.join(source, '.agents', 'skills', 'horon-cli', 'SKILL.md'), SYNTH_MANUAL, 'utf8')

const oldLocal = await import(path.join(WT, 'packages/dsh-horon/local.js'))
const newLocal = await import(path.join(WT, 'modules/memory/src/host/local.ts'))
const oldApply = (await import(path.join(WT, 'packages/dsh-horon/index.js'))).apply
const newApply = (await import(path.join(WT, 'modules/memory/src/host/index.ts'))).apply

const dataDirOld = await support.tempDir('dsh-horon-skill-old-')
const dataDirNew = await support.tempDir('dsh-horon-skill-new-')
const base = { root: source, python, hooks: false, skills: true, project: true, projectDir: 'docs/horon' }
const cfgOld = { ...base, dataDir: dataDirOld }
const cfgNew = { ...base, dataDir: dataDirNew }

const madeOld = support.makeCtx({})
oldApply(madeOld.ctx, cfgOld)
const madeNew = support.makeCtx({})
newApply(madeNew.ctx, cfgNew)

async function waitReady(local, cfg, label) {
  const deadline = Date.now() + 20_000
  const s = local.localSettings(cfg)
  while (Date.now() < deadline) {
    const st = local.localStatus(s)
    if (st.ready) return st
    if (st.state === 'failed') throw new Error(`${label} 运行时准备失败：${st.error}`)
    await sleep(50)
  }
  throw new Error(`${label} 运行时 20s 内没就绪：${JSON.stringify(local.localStatus(s))}`)
}
const stOld = await waitReady(oldLocal, cfgOld, 'old')
const stNew = await waitReady(newLocal, cfgNew, 'new')
check('旧/新本地运行时都在 Python 桩上 ready', stOld.ready === true && stNew.ready === true, `${stOld.state}/${stNew.state}`)

const providersOld = madeOld.providers
const providersNew = madeNew.providers
check('两边各注册一个 skill provider', providersOld.length === 1 && providersNew.length === 1, `${providersOld.length}/${providersNew.length}`)
const [pOld] = providersOld
const [pNew] = providersNew
check('provider 名旧 dsh-horon → 新 harness-memory（identifiers 标 mutable）', pOld.name === 'dsh-horon' && pNew.name === 'harness-memory', `${pOld.name} → ${pNew.name}`)

const cOld = await pOld.list({})
const cNew = await pNew.list({})
check('候选数量 2（horon-cli / horon-project）', cOld.length === 2 && cNew.length === 2, `${cOld.length}/${cNew.length}`)
for (const name of ['horon-cli', 'horon-project']) {
  const a = cOld.find((c) => c.name === name)
  const b = cNew.find((c) => c.name === name)
  const pick = (c) => (c === undefined ? null : { name: c.name, description: c.description, invocation: c.invocation, source: c.source, rank: c.rank })
  check(`${name} 候选元数据一致（name/description/invocation/source/rank）`, JSON.stringify(pick(a)) === JSON.stringify(pick(b)), JSON.stringify(pick(b)))
  if (!a || !b) continue
  const gaOld = await pOld.get(a, { cwd: WT, projectDir: 'docs/horon' })
  const gaNew = await pNew.get(b, { cwd: WT, projectDir: 'docs/horon' })
  check(`${name} get() 正文逐字节相同`, gaOld.content === gaNew.content, `oldLen=${gaOld.content.length} newLen=${gaNew.content.length}`)
  const summary = (o) => { const { rank, locator, provider, resourceBase, ...rest } = o; return rest }
  check(`${name} get() 摘要（除 provider/rank/locator/resourceBase）一致`, JSON.stringify(summary(gaOld)) === JSON.stringify(summary(gaNew)), '')
  note(`${name} resourceBase 旧/新`, `${gaOld.resourceBase.path} | ${gaNew.resourceBase.path}`)
}
const cliContent = (await pNew.get(cNew.find((c) => c.name === 'horon-cli'), { cwd: WT })).content
check('horon-cli 合成手册确实被改写：登录句/启动清单/在线离线/电路链接/维护段去掉，delete 用法写入',
  cliContent.includes('需要跨会话背景（boot 节点、最近改动）时自己运行')
  && !cliContent.includes('每次新会话（包括上下文压缩之后）')
  && !cliContent.includes('修改启动清单用')
  && !cliContent.includes('- **在线与离线**')
  && !cliContent.includes('horon-circuit')
  && !cliContent.includes('## 模型与现实的校正')
  && cliContent.includes('删除：`delete <节点>`')
  && cliContent.includes('把「下次遇到这个情境先做什么」写进节点正文')
  && cliContent.includes('| Tag | `list_tags` | 已有 Tag 名 |')
  && !cliContent.includes('list_concepts [--tag'),
  `len=${cliContent.length}`)
const projectContent = (await pNew.get(cNew.find((c) => c.name === 'horon-project'), { cwd: WT, projectDir: 'docs/horon' })).content
check('horon-project 正文已渲染（无 {{HORON_*}} 占位，含 docs/horon）',
  !/\{\{HORON_/.test(projectContent) && projectContent.includes('docs/horon'), '')

// 本地运行时 settings/status 对拍
const sOld = oldLocal.localSettings(cfgOld)
const sNew = newLocal.localSettings(cfgNew)
const differences = []
for (const key of new Set([...Object.keys(sOld), ...Object.keys(sNew)])) {
  if (['dataDir', 'runtimeDir', 'venvDir', 'venvPython', 'dbFile', 'envFile', 'localDir', 'tagPluginsDir', 'lockPath', 'version'].includes(key)) continue
  if (JSON.stringify(sOld[key]) !== JSON.stringify(sNew[key])) differences.push(key)
}
check('localSettings 除路径与 version 外无差异', differences.length === 0, JSON.stringify(differences))
note('localSettings 预期差异', `dataDir 等派生路径；lockPath 旧=${sOld.lockPath} 新=${sNew.lockPath}；version 旧=${JSON.stringify(sOld.version)} 新=${JSON.stringify(sNew.version)}`)
check('lockPath 指向的文件内容相同（旧包与模块各一份 requirements.lock.txt）',
  (await import('node:fs')).readFileSync(sOld.lockPath).compare((await import('node:fs')).readFileSync(sNew.lockPath)) === 0, '')

const statusSkip = new Set(['dataDir', 'dbFile', 'envFile', 'root', 'startedAt'])
const statusDiff = []
for (const key of new Set([...Object.keys(stOld), ...Object.keys(stNew)])) {
  if (statusSkip.has(key)) continue
  if (JSON.stringify(stOld[key]) !== JSON.stringify(stNew[key])) statusDiff.push(key)
}
check('localStatus 除 dataDir/dbFile/envFile 与 startedAt 外无差异', statusDiff.length === 0, JSON.stringify(statusDiff))
check('localStatus 的 root 同为运行时源码路径', stOld.root === source && stNew.root === source, `${stOld.root} | ${stNew.root}`)
check('localStatus 的 commit 同为锁文件 commit', stOld.commit === stNew.commit && /^[0-9a-f]{40}$/.test(stNew.commit), stNew.commit)

await sleep(200)
await support.cleanupTempDirs()

const failed = results.filter((r) => !r.ok)
console.log(`\n[skill-parity] ${failed.length === 0 ? 'ALL PASS' : `${failed.length} FAIL`}（${results.length - failed.length}/${results.length}）`)
for (const item of failed) console.log(`  FAIL ${item.label} —— ${item.detail}`)
if (failed.length > 0) process.exitCode = 1
