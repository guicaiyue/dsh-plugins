#!/usr/bin/env node
// K5 检查侧探测：selfCheck fail-soft + 匿名诊断路由到底给了什么（计数/文件名 vs 更多）。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const K5 = '/home/xirizhi/work/worktrees/dsh-plugins/k5'
const SRC = `${K5}/libs/kernel/src/`
const diagnostics = await import(pathToFileURL(`${SRC}diagnostics.ts`).href)
const selfCheck = await import(pathToFileURL(`${SRC}self-check.ts`).href)
const tracing = await import(pathToFileURL(`${SRC}tracing.ts`).href)

const say = (line = '') => console.log(line)
const quiet = () => {}

say('===== 1. selfCheck fail-soft =====')
{
  const registry = selfCheck.createSelfCheckRegistry([
    { id: 'throws', check: () => { throw new Error('自检抛错（check 侧注入）') } },
    { id: 'hangs', check: () => new Promise(() => {}) },
    { id: 'empty', check: () => ({ ok: true, items: [] }) },
    { id: 'badshape', check: () => ({ ok: true }) },
    { id: 'baditem', check: () => ({ ok: true, items: [null, { ok: true }] }) },
    { id: 'good', check: () => selfCheck.selfCheckOf([selfCheck.okItem('fine', 'ok')]) },
  ])
  const started = Date.now()
  // 保持事件循环活着：withTimeout 的定时器被 unref 了，纯脚本里没有别的 handle 会提前退出
  const keepAlive = setTimeout(() => {}, 2000)
  const report = await registry.run({ timeoutMillis: 150 })
  clearTimeout(keepAlive)
  say(`耗时 ${String(Date.now() - started)}ms；整体 ok=${String(report.ok)}（应为 false）`)
  for (const m of report.modules) {
    say(`  ${m.id}: ok=${String(m.ok)} error=${m.error === undefined ? '-' : m.error} items=${String(m.items.length)}`)
  }
  say(`failures=${JSON.stringify(report.failures)}`)
}

say('\n===== 2. 匿名诊断路由（auth: anonymous）到底返回什么 =====')
const dir = await mkdtemp(join(tmpdir(), 'chk-k5-diag-'))
const SECRET = 'TOPSECRET-USER-INPUT-9f3a'
const service = tracing.getTracerService({ dir, onWarning: quiet })
const tracer = service.tracer('chk')
// 一个带「用户输入类」属性的工具 span + 一个带异常文本的失败 span
const tool = tracing.wrapTool(tracer, { route: 'search', attributes: { 'harness.tool.args': `query=${SECRET}` } }, async () => 'ok')
await tool()
const failing = tracing.wrapTool(tracer, { route: 'rename' }, async () => {
  throw new Error(`rename failed for ${SECRET}`)
})
await failing().catch(() => {})
await service.forceFlush()
const registry = selfCheck.createSelfCheckRegistry([
  { id: 'kernel', name: '内核', check: diagnostics.createTracingSelfCheck(service) },
  {
    id: 'leaky',
    name: '爱写绝对路径的模块',
    check: () => selfCheck.selfCheckOf([selfCheck.failItem('path', `/home/somebody/.dsh/dsh-harness/x.jsonl 不存在`)]),
  },
])
const route = diagnostics.createDiagnosticsRoute({ selfChecks: registry, tracing: service })
const response = await route.fetch(new Request('http://127.0.0.1/api/harness/diagnostics'))
const body = await response.text()
const payload = JSON.parse(body)
say(`route.auth=${route.auth}；状态码=${String(response.status)}；body 字节=${String(Buffer.byteLength(body))}`)
say(`body 里出现绝对路径 ${dir}：${String(body.includes(dir))}（开发者声称不暴露绝对路径）`)
say(`body 里出现 span 属性里的秘密串 ${SECRET}：${String(body.includes(SECRET))}`)
say(`value 的顶层键：${Object.keys(payload.value).join(', ')}`)
say(`value.spans 的键：${Object.keys(payload.value.spans).join(', ')}`)
say(`value.spans.spans 条数=${String(payload.value.spans.spans?.length)}；第一条 name=${String(payload.value.spans.spans?.[0]?.name)}`)
say(`第一条 span 的 attributes=${JSON.stringify(payload.value.spans.spans?.[0]?.attributes)}`)
say(`value.spans.lastError=${JSON.stringify(payload.value.spans.lastError)}`)
say(`自检 detail 是否原样带出（含绝对路径）：${String(body.includes('/home/somebody/.dsh'))}`)

const toolDef = diagnostics.createDiagnosticsTool({ selfChecks: registry, tracing: service })
const toolResult = await toolDef.execute()
const toolBody = JSON.stringify(toolResult.snapshot)
say(`工具路由差别：route 有 absoluteFile？${String('absoluteFile' in (payload.value.tracing ?? {}))}；tool 有 absoluteFile？${String('absoluteFile' in (toolResult.snapshot.tracing ?? {}))}`)
say(`工具 body 里出现 ${SECRET}：${String(toolBody.includes(SECRET))}；工具 body 里出现绝对路径：${String(toolBody.includes(dir))}`)
say(`工具 execute 的输入 schema properties=${JSON.stringify(Object.keys(toolDef.parameters.properties))}；additionalProperties=${String(toolDef.parameters.additionalProperties)}`)
// 错误/边界输入
const bad = await toolDef.execute({ spanTail: -5, extra: 'x' })
say(`execute({spanTail:-5, extra:'x'}) → ok=${String(bad.ok)} summary=${bad.summary}`)
const nan = await toolDef.execute({ spanTail: Number.NaN })
say(`execute({spanTail:NaN}) → spans 条数=${String(nan.snapshot.spans?.spans.length)}（NaN 被忽略 → 默认 20）`)

await tracing.shutdownTracing()
await rm(dir, { recursive: true, force: true })
say('\n===== 探测结束 =====')
