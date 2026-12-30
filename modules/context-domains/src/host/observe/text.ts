import { OBSERVE_TEXT_MAX_BYTES } from '../../shared/observe/types.ts'

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
}

/** 只取 content 里的 text 块拼成纯文本（与 prompt-injections.ts 同口径）。 */
export function messageText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap((block) => {
    const record = asRecord(block)
    return record?.type === 'text' && typeof record.text === 'string' ? [record.text] : []
  }).join('\n')
}

export function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}

export interface ClippedText {
  readonly text: string
  readonly bytes: number
  readonly truncated: boolean
}

/** 单条正文上限 256 KiB：超出按字节截断并去掉末尾半个 UTF-8 字符，bytes 记原文字节数。 */
export function clipText(value: string, maxBytes = OBSERVE_TEXT_MAX_BYTES): ClippedText {
  const bytes = byteLength(value)
  if (bytes <= maxBytes) return { text: value, bytes, truncated: false }
  return {
    text: Buffer.from(value, 'utf8').subarray(0, maxBytes).toString('utf8').replace(/\uFFFD+$/, ''),
    bytes,
    truncated: true,
  }
}

export function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
