import assert from 'node:assert/strict'
import test from 'node:test'
import {
  jsonResponse,
  messageOf,
  writeNodeJson,
  writeNodeText,
  type NodeResponseLike,
} from '../src/http-types.ts'

function fullRes() {
  return {
    statusCode: 0,
    headersSent: false,
    headers: {} as Record<string, string>,
    body: '',
    ended: false,
    writeHead(status: number, headers?: Record<string, string>) {
      this.statusCode = status
      this.headers = headers ?? {}
      this.headersSent = true
      return this
    },
    end(body?: string) {
      this.ended = true
      this.body = body ?? ''
      return this
    },
  }
}

void test('messageOf：Error 取 message，其它转字符串', () => {
  assert.equal(messageOf(new Error('boom')), 'boom')
  assert.equal(messageOf('plain'), 'plain')
  assert.equal(messageOf(42), '42')
  assert.equal(messageOf(null), 'null')
})

void test('writeNodeText：默认 text/plain + no-store；headers 可覆盖 content-type', () => {
  const res = fullRes()
  writeNodeText(res, 401, 'unauthorized')
  assert.equal(res.statusCode, 401)
  assert.equal(res.headers['content-type'], 'text/plain; charset=utf-8')
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(res.body, 'unauthorized')
  assert.equal(res.ended, true)

  const custom = fullRes()
  writeNodeText(custom, 200, '{"a":1}', { 'content-type': 'application/json; charset=utf-8' })
  assert.equal(custom.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(custom.headers['cache-control'], 'no-store')
})

void test('writeNodeText：没有 writeHead 时退回 statusCode + setHeader；已发送响应不再写', () => {
  const seen: Record<string, string> = {}
  let endBody: string | undefined
  const fallback: NodeResponseLike = {
    statusCode: 0,
    setHeader: (name, value) => {
      seen[name] = value
    },
    end: (body) => {
      endBody = body
    },
  }
  writeNodeText(fallback, 403, 'forbidden')
  assert.equal(fallback.statusCode, 403)
  assert.equal(seen['content-type'], 'text/plain; charset=utf-8')
  assert.equal(seen['cache-control'], 'no-store')
  assert.equal(endBody, 'forbidden')

  let called = 0
  const alreadySent: NodeResponseLike = {
    headersSent: true,
    writeHead: () => {
      called += 1
    },
    end: () => {
      called += 1
    },
  }
  writeNodeText(alreadySent, 200, 'ignored')
  assert.equal(called, 0)
})

void test('writeNodeJson：JSON + 正确 content-type；不可序列化值抛 TypeError', () => {
  const res = fullRes()
  writeNodeJson(res, 200, { ok: true })
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  assert.deepEqual(JSON.parse(res.body), { ok: true })

  const bad = fullRes()
  assert.throws(() => writeNodeJson(bad, 200, undefined), /not representable as JSON/)
  assert.equal(bad.ended, false)

  const bigint = fullRes()
  assert.throws(() => writeNodeJson(bigint, 200, { n: 1n }), TypeError)
})

void test('jsonResponse：状态、no-store、JSON 体；不可序列化值抛 TypeError', async () => {
  const response = jsonResponse({ ok: true, value: [1, 2] })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { ok: true, value: [1, 2] })

  const error = jsonResponse({ ok: false }, 500)
  assert.equal(error.status, 500)
  assert.throws(() => jsonResponse(undefined, 200), /not representable as JSON/)
})
