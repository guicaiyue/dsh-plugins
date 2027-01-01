// 「会话观测 · 用户消息」纯折叠单测（node --test，不起 DSH、不读写真实 ~/.dsh）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { foldUserMessages } from '../src/host/observe/fold-user-messages.ts'
import { foldInjections } from '../src/host/observe/fold-prompts.ts'
import { foldSessionEvents } from '../src/host/observe/fold.ts'
import { OBSERVE_TEXT_MAX_BYTES } from '../src/shared/observe/types.ts'

import { baseInput } from './_observe-fixtures.mjs'

/** `user/message` 事件构造：source 缺省模拟持久化 v4 日志里常见形状（archify 的任务 prompt）。 */
const userEvent = (content, { time, source, role = 'user', turn, nested = false } = {}) => {
  const message = { role, content, ...(source !== undefined ? { source } : {}) }
  const data = nested
    ? { message, ...(turn !== undefined ? { turn } : {}) }
    : { role, content, ...(source !== undefined ? { source } : {}), ...(turn !== undefined ? { turn } : {}) }
  return { type: 'user/message', ...(time !== undefined ? { time } : {}), data }
}

const texts = (items) => items.map((item) => item.text)

test('无 source 的任务 prompt 与 source.kind=user 都进用户消息；注入不进；两边没有交集', () => {
  const events = [
    userEvent([{ type: 'text', text: 'TASK-PROMPT-A' }], { time: 10 }),
    userEvent([{ type: 'text', text: 'HUMAN-B' }], { time: 11, source: { kind: 'user' } }),
    userEvent([{ type: 'text', text: 'CATALOG-C' }], { time: 12, source: { kind: 'skill-catalog' } }),
    userEvent([{ type: 'text', text: 'REMINDER-D' }], { time: 13, source: { kind: 'system-reminder' } }),
  ]
  const users = foldUserMessages(events)
  assert.equal(users.complete, true)
  assert.deepEqual(texts(users.items), ['TASK-PROMPT-A', 'HUMAN-B'], 'archify 风格无 source 与显式 user 都收，注入两类都不收')
  assert.deepEqual(users.items.map((item) => [item.index, item.sourceKind, item.label, item.time]), [
    [1, 'unlabeled', '任务输入', 10],
    [2, 'user', '用户输入', 11],
  ])

  const injections = foldInjections(events)
  assert.deepEqual(texts(injections.messages), ['CATALOG-C', 'REMINDER-D'], '注入分区只收非 user 注入')
  const shared = texts(users.items).filter((text) => texts(injections.messages).includes(text))
  assert.deepEqual(shared, [], '同一批事件里 injections 与 userMessages 没有交集，不会重复计入')
})

test('嵌套 data.message、缺 role 都按 user 处理；按事件顺序排列；轮次取 data.turn 或此前 turn/start 条数', () => {
  const events = [
    { type: 'turn/start', time: 1, data: {} },
    userEvent([{ type: 'text', text: 'FIRST' }], { time: 2 }),
    userEvent([{ type: 'text', text: 'NESTED' }], { time: 3, nested: true }),
    { type: 'turn/start', time: 4, data: {} },
    userEvent('PLAIN-STRING', { time: 5, turn: 9 }),
  ]
  const value = foldUserMessages(events)
  assert.equal(value.complete, true)
  assert.deepEqual(texts(value.items), ['FIRST', 'NESTED', 'PLAIN-STRING'], '按事件先后顺序，不重排')
  assert.deepEqual(value.items.map((item) => item.turn), [1, 1, 9], 'data.turn 优先，否则按此前 turn/start 条数')
  assert.deepEqual(value.items.map((item) => item.bytes), [5, 6, 12])
})

test('嵌套消息缺 role 时按 user 处理（老日志常不写 role）', () => {
  const value = foldUserMessages([
    { type: 'user/message', time: 1, data: { message: { content: [{ type: 'text', text: 'NO-ROLE' }] } } },
  ])
  assert.deepEqual(texts(value.items), ['NO-ROLE'])
  assert.equal(value.unrecognizedCount, 0)
})

test('只有非文本内容块的消息保留为空正文条目，不算无法识别', () => {
  const value = foldUserMessages([userEvent([{ type: 'image', data: 'x' }], { time: 1 })])
  assert.equal(value.complete, true)
  assert.deepEqual(value.items.map((item) => [item.text, item.bytes]), [['', 0]])
})

test('空会话：items 为空且 complete', () => {
  const value = foldUserMessages([])
  assert.deepEqual(value.items, [])
  assert.equal(value.complete, true)
  assert.deepEqual(value.reasons, [])
  assert.equal(value.unrecognizedCount, 0)
})

test('坏 content 与非 user role 计入 unrecognizedCount 并标未读全，不静默吞掉', () => {
  const badContent = userEvent([{ type: 'text', text: 'x' }], { time: 1 })
  badContent.data.content = 42
  const value = foldUserMessages([
    badContent,
    userEvent([{ type: 'text', text: 'assistant' }], { time: 2, role: 'assistant' }),
    userEvent([{ type: 'text', text: 'GOOD' }], { time: 3 }),
  ])
  assert.equal(value.complete, false)
  assert.equal(value.unrecognizedCount, 2)
  assert.match(value.reasons[0], /content 既不是数组也不是字符串/)
  assert.match(value.reasons[1], /role 不是 user/)
  assert.deepEqual(texts(value.items), ['GOOD'])
})

test('单条正文 256 KiB 截断：bytes 保留原大小并标 truncated', () => {
  const big = 'x'.repeat(OBSERVE_TEXT_MAX_BYTES + 512)
  const value = foldUserMessages([userEvent([{ type: 'text', text: big }], { time: 1 })])
  assert.equal(value.items[0].truncated, true)
  assert.equal(value.items[0].bytes, OBSERVE_TEXT_MAX_BYTES + 512)
  assert.equal(Buffer.byteLength(value.items[0].text), OBSERVE_TEXT_MAX_BYTES)
})

test('foldSessionEvents 带上 userMessages 分区，且与 injections 口径互斥', () => {
  const events = [
    userEvent([{ type: 'text', text: 'TASK' }], { time: 1 }),
    userEvent([{ type: 'text', text: 'INJ' }], { time: 2, source: { kind: 'time-context' } }),
  ]
  const detail = foldSessionEvents(events, baseInput())
  assert.deepEqual(texts(detail.userMessages.items), ['TASK'])
  assert.equal(detail.userMessages.complete, true)
  assert.deepEqual(detail.injections.messages.map((message) => message.text), ['INJ'])
  assert.equal(detail.userMessages.items.length + detail.injections.messages.length, 2, '两条消息各归一个分区')
  assert.equal(detail.session.sessionId, 'session-1')
})
