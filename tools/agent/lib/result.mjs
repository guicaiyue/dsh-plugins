// 三条命令共用的输出形状：{ ok, summary, items: [...], errors: [...] }，并支持 --json。
import { ROOT } from './repo.mjs'

export function createResult(command, options = {}) {
  return {
    ok: true,
    command,
    target: options.target ?? null,
    summary: '',
    items: [],
    errors: [],
    meta: {
      root: ROOT,
      generatedAt: new Date().toISOString(),
      node: process.version,
    },
  }
}

/** item 形状统一为 { kind, name, status, detail, data } */
export function addItem(result, item) {
  result.items.push({
    kind: item.kind,
    name: item.name,
    status: item.status ?? 'ok',
    detail: item.detail ?? null,
    data: item.data ?? null,
  })
  return result
}

export function addError(result, code, message, extra = {}) {
  result.errors.push({ code, message, ...extra })
  result.ok = false
  return result
}

export function finalize(result, summary) {
  result.summary = summary
  if (result.errors.length > 0) result.ok = false
  return result
}

export function item(result, kind, name, options = {}) {
  const entry = { kind, name, status: options.status ?? 'ok', detail: options.detail ?? null, data: options.data ?? null }
  result.items.push(entry)
  return entry
}

function pad(value, width) {
  return value.length >= width ? value : value + ' '.repeat(width - value.length)
}

/** 人读摘要（--json 时不打印这个，只打印 JSON） */
export function renderHuman(result) {
  const lines = []
  const head = `agent:${result.command}${result.target ? ` ${result.target}` : ''}`
  lines.push(`${head} → ${result.ok ? 'OK' : 'FAIL'}`)
  lines.push(`摘要: ${result.summary || '(无)'}`)
  if (result.items.length > 0) {
    lines.push('')
    for (const entry of result.items) {
      const status = entry.status === 'ok' ? '' : `[${entry.status}] `
      const detail = entry.detail ? `  — ${entry.detail}` : ''
      lines.push(`  ${pad(entry.kind, 12)} ${status}${entry.name}${detail}`)
    }
  }
  if (result.errors.length > 0) {
    lines.push('')
    lines.push('错误:')
    for (const error of result.errors) {
      const where = error.gate ? ` (${error.gate})` : ''
      lines.push(`  - [${error.code}]${where} ${error.message}`)
    }
  }
  return `${lines.join('\n')}\n`
}

export function printResult(result, options = {}) {
  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } else {
    process.stdout.write(renderHuman(result))
  }
}
