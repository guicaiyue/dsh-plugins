import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createBearerVerifier,
  createGuardedRoutes,
  createHttpGate,
  denialText,
  normalizePathname,
  readRequestHeader,
} from '../src/http-auth.ts'
import { writeNodeJson, type NodeRequestLike } from '../src/http-types.ts'

interface FakeRes {
  statusCode: number
  headersSent: boolean
  headers: Record<string, string>
  body: string
  ended: boolean
  writeHead(status: number, headers?: Record<string, string>): this
  end(body?: string): this
}

function fakeRes(): FakeRes {
  const res: FakeRes = {
    statusCode: 0,
    headersSent: false,
    headers: {},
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
  return res
}

const req = (url: string, headers?: NodeRequestLike['headers']): NodeRequestLike => ({
  method: 'GET',
  url,
  headers: headers ?? {},
})

void test('鉴权闸真拦：无凭据 401，带 DSH 0.3 准入 peer 得 200', async () => {
  let called = 0
  const gate = createHttpGate()
  const wrapped = gate.wrapNode('/api/private', (_req, res) => {
    called += 1
    writeNodeJson(res, 200, { ok: true })
  })

  const denied = fakeRes()
  await wrapped(req('/api/private'), denied)
  assert.equal(denied.statusCode, 401)
  assert.equal(denied.ended, true)
  assert.equal(denied.body, 'unauthorized')
  assert.equal(denied.headers['cache-control'], 'no-store')
  assert.equal(called, 0, '被拒绝的请求不能进 handler')

  const allowed = fakeRes()
  await wrapped(req('/api/private'), allowed, { id: 'peer-1', principal: 'owner' })
  assert.equal(allowed.statusCode, 200)
  assert.deepEqual(JSON.parse(allowed.body), { ok: true })
  assert.equal(called, 1)
})

void test('匿名白名单：明确标了的路径无凭据也过；其它路径一律 401', async () => {
  const gate = createHttpGate({ anonymous: ['/api/harness/modules'] })
  const wrapped = gate.wrapNode('/api/harness/modules', (_req, res) => {
    writeNodeJson(res, 200, { ok: true })
  })
  const sibling = gate.wrapNode('/api/harness/private', (_req, res) => {
    writeNodeJson(res, 200, { ok: true })
  })
  const ofOther = gate.wrapNode('/api/harness/modules', (_req, res) => {
    writeNodeJson(res, 200, { ok: true })
  })

  for (const url of ['/api/harness/modules', '/api/harness/modules?refresh=1', '/api/harness/modules/']) {
    const res = fakeRes()
    await wrapped(req(url), res)
    assert.equal(res.statusCode, 200, url)
  }
  // 子路径不在精确白名单里
  const child = fakeRes()
  await ofOther(req('/api/harness/modules/extra'), child)
  assert.equal(child.statusCode, 401)
  // 别的路由仍要凭据
  const other = fakeRes()
  await sibling(req('/api/harness/private'), other)
  assert.equal(other.statusCode, 401)
  assert.equal(gate.isAnonymous('/api/harness/modules'), true)
  assert.equal(gate.isAnonymous('/api/harness/modules/extra'), false)
})

void test('匿名前缀：/api/public/* 覆盖整个子树，不误伤 /api/publicity', async () => {
  const gate = createHttpGate({ anonymous: ['/api/public/*'] })
  const wrapped = gate.wrapNode('/api/public', (_req, res) => writeNodeJson(res, 200, { ok: true }))
  for (const url of ['/api/public', '/api/public/a', '/api/public/a/b?x=1']) {
    const res = fakeRes()
    await wrapped(req(url), res)
    assert.equal(res.statusCode, 200, url)
  }
  for (const url of ['/api/publicity', '/api/other']) {
    const res = fakeRes()
    await wrapped(req(url), res)
    assert.equal(res.statusCode, 401, url)
  }
})

void test('匿名白名单大小写敏感：/api/PUBLIC/x 401、/api/public/x 200、/api/publicity 401', async () => {
  const gate = createHttpGate({ anonymous: ['/api/public/*'] })
  const wrapped = gate.wrapNode('/api/public', (_req, res) => writeNodeJson(res, 200, { ok: true }))

  const lower = fakeRes()
  await wrapped(req('/api/public/x'), lower)
  assert.equal(lower.statusCode, 200)

  for (const url of ['/api/PUBLIC/x', '/api/Public/x', '/api/publicity']) {
    const res = fakeRes()
    await wrapped(req(url), res)
    assert.equal(res.statusCode, 401, url)
    assert.equal(res.body, 'unauthorized', url)
  }
  assert.equal(gate.isAnonymous('/api/public/x'), true)
  assert.equal(gate.isAnonymous('/api/PUBLIC/x'), false)
  assert.equal(gate.isAnonymous('/api/publicity'), false)

  // 精确匿名路径同样区分大小写
  const exact = createHttpGate({ anonymous: ['/api/harness/modules'] })
  assert.equal(exact.isAnonymous('/api/harness/modules'), true)
  assert.equal(exact.isAnonymous('/api/HARNESS/modules'), false)
  const exactWrapped = exact.wrapNode('/api/harness/modules', (_req, res) => writeNodeJson(res, 200, { ok: true }))
  const exactUpper = fakeRes()
  await exactWrapped(req('/api/HARNESS/modules'), exactUpper)
  assert.equal(exactUpper.statusCode, 401)
})

void test('peer 约定：undefined 未准入（401），null / false / 0 / 空串按约定视为已准入（200）', async () => {
  const gate = createHttpGate()
  const wrapped = gate.wrapNode('/api/private', (_req, res) => writeNodeJson(res, 200, { ok: true }))

  const missing = fakeRes()
  await wrapped(req('/api/private'), missing, undefined)
  assert.equal(missing.statusCode, 401)
  assert.equal(missing.body, 'unauthorized')

  for (const peer of [null, false, 0, ''] as const) {
    const res = fakeRes()
    await wrapped(req('/api/private'), res, peer)
    assert.equal(res.statusCode, 200, `peer=${JSON.stringify(peer)}`)
    assert.deepEqual(await gate.authorize({ url: '/api/private' }, { peer }), { allowed: true, reason: 'peer' })
  }
  const objectPeer = fakeRes()
  await wrapped(req('/api/private'), objectPeer, { id: 'peer-1' })
  assert.equal(objectPeer.statusCode, 200)
  assert.deepEqual(await gate.authorize({ url: '/api/private' }, {}), {
    allowed: false,
    status: 401,
    reason: 'missing-credential',
  })
})

void test('requestRejection 优先于 verify（0.2 兼容）：恒放行时短路 verify', async () => {
  let verifyCalls = 0
  const gate = createHttpGate({
    requestRejection: () => undefined,
    verify: () => {
      verifyCalls += 1
      return false
    },
  })
  const wrapped = gate.wrapNode('/api/private', (_req, res) => writeNodeJson(res, 200, { ok: true }))
  const res = fakeRes()
  await wrapped(req('/api/private'), res)
  assert.equal(res.statusCode, 200)
  assert.equal(verifyCalls, 0)
})

void test('显式凭据（Bearer）：无 / 错头 401，正确凭据 200', async () => {
  const gate = createHttpGate({ verify: createBearerVerifier('s3cret-token') })
  const wrapped = gate.wrapNode('/api/private', (_req, res) => writeNodeJson(res, 200, { ok: true }))

  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: 'Basic s3cret-token' }]) {
    const res = fakeRes()
    await wrapped(req('/api/private', headers), res)
    assert.equal(res.statusCode, 401, JSON.stringify(headers))
    assert.equal(res.body, 'unauthorized')
  }
  const plain = fakeRes()
  await wrapped(req('/api/private', { authorization: 'Bearer s3cret-token' }), plain)
  assert.equal(plain.statusCode, 200)
  // scheme 大小写不敏感 + 大小写不同的头名
  const lower = fakeRes()
  await wrapped(req('/api/private', { Authorization: 'bearer s3cret-token' }), lower)
  assert.equal(lower.statusCode, 200)
  // Headers 对象也认
  const headers = new Headers({ authorization: 'Bearer s3cret-token' })
  const viaHeaders = fakeRes()
  await wrapped(req('/api/private', headers), viaHeaders)
  assert.equal(viaHeaders.statusCode, 200)
  assert.equal(readRequestHeader({ headers: { Authorization: 'Bearer s3cret-token' } }, 'authorization'), 'Bearer s3cret-token')
  assert.equal(readRequestHeader({ headers: new Headers({ 'X-Test': 'v' }) }, 'x-test'), 'v')
  assert.equal(readRequestHeader({}, 'authorization'), undefined)
  assert.throws(() => createBearerVerifier('   '), /non-empty string/)
})

void test('DSH 0.2 requestRejection：undefined 放行，状态码拒绝，抛错 503；没有 peer 也不 fail-open', async () => {
  let next: number | undefined = undefined
  const gate = createHttpGate({ requestRejection: () => next })
  const wrapped = gate.wrapNode('/api/private', (_req, res) => writeNodeJson(res, 200, { ok: true }))

  const ok = fakeRes()
  await wrapped(req('/api/private'), ok)
  assert.equal(ok.statusCode, 200)

  next = 403
  const forbidden = fakeRes()
  await wrapped(req('/api/private'), forbidden)
  assert.equal(forbidden.statusCode, 403)
  assert.equal(forbidden.body, 'forbidden')

  next = 401
  const unauthorized = fakeRes()
  await wrapped(req('/api/private'), unauthorized)
  assert.equal(unauthorized.statusCode, 401)

  const throwing = createHttpGate({
    requestRejection: () => {
      throw new Error('rejection probe failed')
    },
  })
  const wrappedThrowing = throwing.wrapNode('/api/private', (_req, res) => writeNodeJson(res, 200, { ok: true }))
  const unavailable = fakeRes()
  await wrappedThrowing(req('/api/private'), unavailable)
  assert.equal(unavailable.statusCode, 503)
  assert.equal(unavailable.body, 'authentication unavailable')
})

void test('authorize 直接调用：默认 fail-closed；anonymous 优先；admission.rejection 归一化', async () => {
  const open = createHttpGate()
  assert.deepEqual(await open.authorize({ url: '/api/x' }), {
    allowed: false,
    status: 401,
    reason: 'missing-credential',
  })
  assert.deepEqual(await open.authorize({ url: '/api/x' }, { peer: { id: 'p' } }), { allowed: true, reason: 'peer' })
  assert.deepEqual(await open.authorize({ url: '/api/x' }, { rejection: 403 }), {
    allowed: false,
    status: 403,
    reason: 'rejected',
  })
  assert.deepEqual(await open.authorize({ url: '/api/x' }, { rejection: 999 }), {
    allowed: false,
    status: 401,
    reason: 'rejected',
  })
  assert.deepEqual(await open.authorize({ url: '/api/x' }, { rejection: 503 }), {
    allowed: false,
    status: 503,
    reason: 'rejected',
  })

  const anonymousFirst = createHttpGate({
    anonymous: ['/api/open'],
    requestRejection: () => 401,
  })
  assert.deepEqual(await anonymousFirst.authorize({ url: '/api/open' }), { allowed: true, reason: 'anonymous' })

  const rejectingVerify = createHttpGate({
    verify: () => {
      throw new Error('verifier exploded')
    },
  })
  assert.deepEqual(await rejectingVerify.authorize({ url: '/api/x' }), {
    allowed: false,
    status: 401,
    reason: 'credential-check-failed',
  })
})

void test('wrapFetch：无凭据 401，显式凭据 / peer / 匿名 200', async () => {
  const gate = createHttpGate({
    anonymous: ['/api/open'],
    verify: createBearerVerifier('s3cret-token'),
  })
  const handler = (request: Request): Response =>
    new Response(JSON.stringify({ path: new URL(request.url).pathname }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  const wrapped = gate.wrapFetch('/api/private', handler)

  const denied = await wrapped(new Request('http://dsh.invalid/api/private'))
  assert.equal(denied.status, 401)
  assert.equal(await denied.text(), 'unauthorized')

  const allowed = await wrapped(
    new Request('http://dsh.invalid/api/private', { headers: { authorization: 'Bearer s3cret-token' } }),
  )
  assert.equal(allowed.status, 200)
  assert.deepEqual(await allowed.json(), { path: '/api/private' })

  const anonymous = await wrapped(new Request('http://dsh.invalid/api/open'))
  assert.equal(anonymous.status, 200)

  const peerAdmitted = gate.wrapFetch('/api/private', handler, { peer: { id: 'p' } })
  const viaPeer = await peerAdmitted(new Request('http://dsh.invalid/api/private'))
  assert.equal(viaPeer.status, 200)

  const computed = gate.wrapFetch('/api/private', handler, () => ({ peer: { id: 'lazy' } }))
  assert.equal((await computed(new Request('http://dsh.invalid/api/private'))).status, 200)
})

void test('createGuardedRoutes：required 默认、匿名路由自动进白名单、前缀路由覆盖子树', async () => {
  const seen: string[] = []
  const { gate, routes } = createGuardedRoutes([
    { path: '/api/private', handler: (_req, res) => { seen.push('private'); writeNodeJson(res, 200, { ok: true }) } },
    {
      path: '/api/public',
      auth: 'anonymous',
      handler: (_req, res) => { seen.push('public'); writeNodeJson(res, 200, { ok: true }) },
    },
    {
      kind: 'prefix',
      path: '/api/tree',
      auth: 'anonymous',
      handler: (_req, res) => { seen.push('tree'); writeNodeJson(res, 200, { ok: true }) },
    },
  ])
  assert.deepEqual(routes.map((route) => [route.kind, route.path, route.auth]), [
    ['exact', '/api/private', 'required'],
    ['exact', '/api/public', 'anonymous'],
    ['prefix', '/api/tree', 'anonymous'],
  ])
  assert.equal(gate.isAnonymous('/api/public'), true)
  assert.equal(gate.isAnonymous('/api/tree'), true)
  assert.equal(gate.isAnonymous('/api/tree/a/b'), true)
  assert.equal(gate.isAnonymous('/api/private'), false)

  const [privateRoute, publicRoute, treeRoute] = routes
  assert.ok(privateRoute !== undefined && publicRoute !== undefined && treeRoute !== undefined)

  const denied = fakeRes()
  await privateRoute.handler(req('/api/private'), denied)
  assert.equal(denied.statusCode, 401)

  const allowed = fakeRes()
  await privateRoute.handler(req('/api/private'), allowed, { id: 'peer' })
  assert.equal(allowed.statusCode, 200)

  const anon = fakeRes()
  await publicRoute.handler(req('/api/public'), anon)
  assert.equal(anon.statusCode, 200)

  const subtree = fakeRes()
  await treeRoute.handler(req('/api/tree/a/b'), subtree)
  assert.equal(subtree.statusCode, 200)
  assert.deepEqual(seen, ['private', 'public', 'tree'])
})

void test('normalizePathname / denialText：路径归一与拒绝文本', () => {
  assert.equal(normalizePathname('/api/x/'), '/api/x')
  assert.equal(normalizePathname('api/x'), '/api/x')
  assert.equal(normalizePathname('/'), '/')
  assert.equal(normalizePathname('/api/x?y=1'), '/api/x')
  assert.equal(normalizePathname('/api/x#frag'), '/api/x')
  assert.equal(normalizePathname(''), '/')
  assert.equal(denialText(401), 'unauthorized')
  assert.equal(denialText(403), 'forbidden')
  assert.equal(denialText(503), 'authentication unavailable')
})

void test('空 verify（同步 false）与匿名同时存在时：匿名优先，其余凭据校验', async () => {
  let checks = 0
  const gate = createHttpGate({
    anonymous: ['/api/open'],
    verify: (request) => {
      checks += 1
      return readRequestHeader(request, 'authorization') === 'Bearer ok'
    },
  })
  const wrapped = gate.wrapNode('/api/private', (_req, res) => writeNodeJson(res, 200, { ok: true }))
  const anon = fakeRes()
  await wrapped(req('/api/open'), anon)
  assert.equal(anon.statusCode, 200)
  assert.equal(checks, 0, '匿名路由不应触发凭据校验')
  const withCred = fakeRes()
  await wrapped(req('/api/private', { authorization: 'Bearer ok' }), withCred)
  assert.equal(withCred.statusCode, 200)
  assert.equal(checks, 1)
  const withoutCred = fakeRes()
  await wrapped(req('/api/private', { authorization: 'Bearer no' }), withoutCred)
  assert.equal(withoutCred.statusCode, 401)
  assert.equal(checks, 2)
})
