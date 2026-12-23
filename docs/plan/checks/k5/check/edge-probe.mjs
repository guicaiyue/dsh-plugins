#!/usr/bin/env node
// K5 检查侧探测：写盘失败会不会静默？fileName 单段校验的边界？注入导出器时的副作用？
import { chmod, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const K5 = '/home/xirizhi/work/worktrees/dsh-plugins/k5'
const SRC = `${K5}/libs/kernel/src/`
const tracing = await import(pathToFileURL(`${SRC}tracing.ts`).href)
const spanFile = await import(pathToFileURL(`${SRC}span-file.ts`).href)
const say = (line = '') => console.log(line)
const quiet = () => {}

say('===== 1. 写盘失败（EACCES）是不是静默的？ =====')
{
  const dir = await mkdtemp(join(tmpdir(), 'chk-k5-writefail-'))
  const file = join(dir, 'spans.jsonl')
  const writer = new spanFile.RotatingFileWriter({ file, maxFileBytes: 4096, maxRotatedFiles: 1 })
  writer.appendLine('{"warmup":true}\n')
  await chmod(file, 0o444)
  const exporter = new spanFile.FileSpanExporter({ file, source: 'chk', maxFileBytes: 4096, maxRotatedFiles: 1 })
  const warnings = []
  const results = []
  exporter.export([{ name: 'w', kind: 0, spanContext: () => ({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1 }), startTime: [1, 0], endTime: [1, 1000], duration: [0, 1000], status: { code: 1, message: '' }, attributes: {}, events: [], links: [], ended: true, resource: {}, instrumentationScope: { name: 'chk', version: '1' }, droppedAttributesCount: 0, droppedEventsCount: 0, droppedLinksCount: 0 }], (r) => results.push(r))
  say(`export 回调 code=${JSON.stringify(results)}（0=成功）`)
  say(`导出器 stats：exportedSpans=${String(exporter.stats().exportedSpans)} failedExports=${String(exporter.stats().failedExports)}`)
  say(`导出器自己的 writer.failed=${String(exporter.writer.failed)}（第一个 writer 的 failed=${String(writer.failed)}）；文件内容=${JSON.stringify((await readFile(file, 'utf8')).trim())}`)
  const svc = tracing.getTracerService({ dir, onWarning: (w) => warnings.push(w) })
  const t = svc.tracer('chk')
  t.startSpan('lost-on-disk').end()
  await svc.forceFlush()
  const st = svc.stats()
  say(`service.stats()：exportedSpans=${String(st.exportedSpans)} exportErrors=${String(st.exportErrors)} warnings=${String(st.warnings.length)}`)
  say(`→ 写盘失败时 exported 仍然 +1、告警 0 条（TracingStats 里看不到 writer.failed）`)
  await tracing.shutdownTracing()
  await chmod(file, 0o644).catch(() => {})
  await rm(dir, { recursive: true, force: true })
}

say('\n===== 2. fileName 单段校验的边界 =====')
for (const name of ['..', '.', 'a/b', 'a\\b', '', 'spans.jsonl']) {
  try {
    const svc = tracing.getTracerService({ dir: '/home/xirizhi/work/tmp/2026-12-23/chk-k5/iso/home/probe-file-name', fileName: name, onWarning: quiet })
    say(`fileName=${JSON.stringify(name)} → file=${svc.file}（未抛错）`)
    await tracing.shutdownTracing()
  } catch (error) {
    say(`fileName=${JSON.stringify(name)} → 抛错：${error.message}`)
  }
}

say('\n===== 3. 注入 exporter 时还会不会建真实数据目录 =====')
{
  const probeRoot = '/home/xirizhi/work/tmp/2026-12-23/chk-k5/iso/home/inject-probe'
  await rm(probeRoot, { recursive: true, force: true })
  process.env.DSH_HOME = probeRoot
  const custom = { kind: 'custom', export: async () => {}, shutdown: async () => {} }
  const svc = tracing.getTracerService({ exporter: custom, onWarning: quiet })
  say(`注入自定义导出器后 file=${svc.file}；目录是否被创建：${String(existsSync(join(probeRoot, 'dsh-harness')))}`)
  await tracing.shutdownTracing()
  await rm(probeRoot, { recursive: true, force: true })
}

say('\n===== 4. 磁盘上真有 4 MiB 上限时的总量（真实 provider 路径）=====')
{
  const dir = await mkdtemp(join(tmpdir(), 'chk-k5-bound-'))
  const svc = tracing.getTracerService({ dir, maxFileBytes: 2048, maxRotatedFiles: 2, maxQueueSize: 100_000, maxExportBatchSize: 1000, scheduledDelayMillis: 60_000, onWarning: quiet })
  const t = svc.tracer('chk')
  for (let i = 0; i < 3000; i += 1) t.startSpan(`bound-${i}`, { attributes: { pad: 'y'.repeat(100) } }).end()
  await svc.forceFlush()
  let total = 0
  for (const p of [svc.file, `${svc.file}.1`, `${svc.file}.2`, `${svc.file}.3`]) total += await stat(p).then((s) => s.size, () => 0)
  const st = svc.stats()
  say(`3000 条真实 span：exported=${String(st.exportedSpans)} dropped=${String(st.droppedSpans)} rotations=${String(st.rotations)}`)
  say(`磁盘总量=${String(total)} 字节；上界=${String(2048 * 3 + 2048)}；有界=${String(total <= 2048 * 3 + 2048)}`)
  await tracing.shutdownTracing()
  await rm(dir, { recursive: true, force: true })
}

say('\n===== 探测结束 =====')
