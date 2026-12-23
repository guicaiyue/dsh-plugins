// K4 检查·探测 1/6：HTTP 鉴权闸（libs/kernel/src/http-auth.ts）
// 只读：import 被测源码并调用，不改任何文件。
// 用法：K4_ROOT=<工作树> node probe-auth.ts
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.env.K4_ROOT ?? ''
if (ROOT === '') {
  console.error('K4_ROOT 未设置：请由 run-check.sh 传入工作树绝对路径')
  process.exit(2)
}
const mod = await import(pathToFileURL(join(ROOT, 'libs/kernel/src/http-auth.ts')).href)
const { createBearerVerifier, createGuardedRoutes, createHttpGate, normalizePathname } = mod

let fails = 0
function check(name: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) fails += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}  actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`)
}

function fakeRes() {
  return {
    statusCode: 0,
    headersSent: false as boolean,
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
const req = (url: string, headers: Record<string, string> = {}) => ({ method: 'GET', url, headers })

async function nodeStatus(
  gate: ReturnType<typeof createHttpGate>,
  path: string,
  url: string,
  headers: Record<string, string> = {},
  peer?: unknown,
): Promise<{ status: number; called: number; body: string; headers: Record<string, string> }> {
  let called = 0
  const wrapped = gate.wrapNode(path, (_q, r) => {
    called += 1
    r.writeHead?.(200, { 'content-type': 'application/json' })
    r.end('{"ok":true}')
  })
  const res = fakeRes()
  await wrapped(req(url, headers), res, peer)
  return { status: res.statusCode, called, body: res.body, headers: res.headers }
}

async function fetchStatus(
  gate: ReturnType<typeof createHttpGate>,
  path: string,
  url: string,
  headers: Record<string, string> = {},
  admission?: { peer?: unknown },
): Promise<{ status: number; called: number }> {
  let called = 0
  const wrapped = gate.wrapFetch(
    path,
    () => {
      called += 1
      return new Response('{"ok":true}', { status: 200 })
    },
    admission,
  )
  const response = await wrapped(new Request(url, { headers }))
  return { status: response.status, called }
}

console.log('===== A. 匿名白名单精确性（独立各造一条）=====')
{
  const gate = createHttpGate({ anonymous: ['/api/public/*'] })
  check('A1 /api/public', (await nodeStatus(gate, '/api/public', '/api/public')).status, 200)
  check('A2 /api/public/a/b', (await nodeStatus(gate, '/api/public', '/api/public/a/b')).status, 200)
  check('A3 /api/public/（尾斜杠）', (await nodeStatus(gate, '/api/public', '/api/public/')).status, 200)
  check('A4 /api/publicity（不得误放）', (await nodeStatus(gate, '/api/public', '/api/publicity')).status, 401)
  check('A5 /api/publicity/x（不得误放）', (await nodeStatus(gate, '/api/public', '/api/publicity/x')).status, 401)
  check('A6 /api/PUBLIC/x（大小写不同不得误放）', (await nodeStatus(gate, '/api/public', '/api/PUBLIC/x')).status, 401)
  check(
    'A7 /api/public%2F..%2Fsecret（编码斜杠不得当子树）',
    (await nodeStatus(gate, '/api/public', '/api/public%2F..%2Fsecret')).status,
    401,
  )
  check('A8 /api/public/../private（URL 归一后越出前缀）', (await nodeStatus(gate, '/api/public', '/api/public/../private')).status, 401)
  check('A9 /api/publicx（紧邻字符）', (await nodeStatus(gate, '/api/public', '/api/publicx')).status, 401)
  check(
    'A10 规则本身大小写：/api/Public/* 不该放 /api/public/a',
    (await nodeStatus(createHttpGate({ anonymous: ['/api/Public/*'] }), '/api/public', '/api/public/a')).status,
    401,
  )
  check('A11 * 通配（全放）isAnonymous', createHttpGate({ anonymous: ['*'] }).isAnonymous('/anything'), true)
  check('A12 精确规则不覆盖子树', createHttpGate({ anonymous: ['/api/x'] }).isAnonymous('/api/x/y'), false)
  check('A13 未规范化写法 api/x 作为规则', createHttpGate({ anonymous: ['api/x'] }).isAnonymous('/api/x'), true)
}

console.log('===== B. 三条鉴权路径的伪造尝试 =====')
{
  const bearer = createHttpGate({ verify: createBearerVerifier('s3cret-token') })
  for (const [label, header] of [
    ['垃圾值', 'Bearer garbage'],
    ['空值', 'Bearer '],
    ['只有空格', 'Bearer    '],
    ['前缀相同但更长', 'Bearer s3cret-tokenX'],
    ['前缀相同但更短', 'Bearer s3cret-toke'],
    ['无 scheme', 's3cret-token'],
    ['错 scheme', 'Basic s3cret-token'],
    ['Bearer 后跟换行注入', 'Bearer garbage\nAuthorization: Bearer s3cret-token'],
  ] as const) {
    check(`B1 Bearer ${label} → 401`, (await nodeStatus(bearer, '/api/p', '/api/p', { authorization: header })).status, 401)
  }
  check('B2 正确 Bearer → 200', (await nodeStatus(bearer, '/api/p', '/api/p', { authorization: 'Bearer s3cret-token' })).status, 200)
  check(
    'B3 空 token 的校验器直接抛错',
    (() => {
      try {
        createBearerVerifier('')
        return 'no-throw'
      } catch {
        return 'throw'
      }
    })(),
    'throw',
  )

  // peer 伪造：任何非 undefined 第三参都算已准入（记录事实，见 CHECK.md 的限定条件）
  const bare = createHttpGate()
  for (const [label, peer] of [
    ['{} 空对象', {}],
    ['null', null],
    ['false', false],
    ['0', 0],
    ['空字符串', ''],
    ['任意真值', 'i-am-not-a-peer'],
  ] as const) {
    check(`B4 peer=${label} 被当成已准入（记录事实）`, (await nodeStatus(bare, '/api/p', '/api/p', {}, peer)).status, 200)
  }
  check('B5 peer=undefined → 401（无凭据）', (await nodeStatus(bare, '/api/p', '/api/p', {}, undefined)).status, 401)

  const both = createHttpGate({
    requestRejection: () => undefined,
    verify: createBearerVerifier('s3cret-token'),
  })
  check('B6 requestRejection 恒放行时 Bearer 要求被短路（无凭据也 200）', (await nodeStatus(both, '/api/p', '/api/p')).status, 200)

  check(
    'B7 verify 抛错 → 401',
    (await nodeStatus(createHttpGate({ verify: () => {
      throw new Error('x')
    } }), '/api/p', '/api/p')).status,
    401,
  )
  check('B8 三样都没有 → 401', (await nodeStatus(createHttpGate(), '/api/p', '/api/p')).status, 401)
  check('B9 rejection=418 → 401（归一）', (await nodeStatus(createHttpGate({ requestRejection: () => 418 }), '/api/p', '/api/p')).status, 401)
}

console.log('===== C. 被拒请求是否真的不进 handler =====')
{
  const gate = createHttpGate({ anonymous: ['/api/open'] })
  const denied = await nodeStatus(gate, '/api/private', '/api/private')
  check('C1 node 拒绝时 handler 调用次数', denied.called, 0)
  check('C2 node 拒绝响应体', denied.body, 'unauthorized')
  check('C3 node 拒绝响应头 cache-control', denied.headers['cache-control'], 'no-store')
  const f = await fetchStatus(gate, '/api/private', 'http://dsh.invalid/api/private')
  check('C4 fetch 拒绝时 handler 调用次数', f.called, 0)
  const okFetch = await fetchStatus(gate, '/api/open', 'http://dsh.invalid/api/open')
  check('C5 fetch 匿名放行时 handler 调用次数', okFetch.called, 1)
}

console.log('===== D. wrapNode 与 wrapFetch 行为一致性 =====')
{
  const mk = () => createHttpGate({ anonymous: ['/api/open'], verify: createBearerVerifier('t0k') })
  const cases: readonly [string, string, Record<string, string>][] = [
    ['无凭据私有路径', '/api/private', {}],
    ['垃圾 Bearer', '/api/private', { authorization: 'Bearer nope' }],
    ['正确 Bearer', '/api/private', { authorization: 'Bearer t0k' }],
    ['匿名路径无凭据', '/api/open', {}],
  ]
  for (const [label, path, headers] of cases) {
    const n = await nodeStatus(mk(), path, path, headers)
    const f = await fetchStatus(mk(), path, `http://dsh.invalid${path}`, headers)
    check(`D ${label}：node/fetch 状态一致`, [n.status, f.status], [n.status, n.status])
  }
  const g1 = mk()
  const nWithPeer = await nodeStatus(g1, '/api/private', '/api/private', {}, { id: 'p' })
  const fNoAdmission = await fetchStatus(g1, '/api/private', 'http://dsh.invalid/api/private')
  const fWithPeer = await fetchStatus(g1, '/api/private', 'http://dsh.invalid/api/private', {}, { peer: { id: 'p' } })
  check('D peer：node 有第三参放行 / fetch 不给 admission 拒绝 / fetch 给 admission 放行', [nWithPeer.status, fNoAdmission.status, fWithPeer.status], [200, 401, 200])
  const nDenied = await nodeStatus(mk(), '/api/private', '/api/private')
  const fDenied = await mk().wrapFetch('/api/private', () => new Response('x', { status: 200 }))(new Request('http://dsh.invalid/api/private'))
  check('D 拒绝体 node/fetch 相同', [nDenied.body, await fDenied.text()], ['unauthorized', 'unauthorized'])
  check('D 拒绝头 node/fetch 都有 no-store', [nDenied.headers['cache-control'], fDenied.headers.get('cache-control')], ['no-store', 'no-store'])
}

console.log('===== E. createGuardedRoutes 的匿名登记 =====')
{
  const { gate, routes } = createGuardedRoutes([
    { path: '/api/priv', handler: () => {} },
    { path: '/api/anon', auth: 'anonymous', handler: () => {} },
    { kind: 'prefix', path: '/api/tree', auth: 'anonymous', handler: () => {} },
  ])
  check('E1 缺省 required', routes[0]?.auth, 'required')
  check('E2 匿名 exact 只覆盖自己', [gate.isAnonymous('/api/anon'), gate.isAnonymous('/api/anon/x')], [true, false])
  check('E3 匿名 prefix 覆盖子树', [gate.isAnonymous('/api/tree'), gate.isAnonymous('/api/tree/a/b')], [true, true])
  check('E4 前缀不误伤同名前缀字符', gate.isAnonymous('/api/treehouse'), false)
  check('E5 未声明的路由仍要凭据', gate.isAnonymous('/api/priv'), false)
}

console.log('===== F. normalizePathname 边界 =====')
{
  check('F1 空串', normalizePathname(''), '/')
  check('F2 只有 query', normalizePathname('?a=1'), '/')
  check('F3 多尾斜杠', normalizePathname('/a//'), '/a')
  check('F4 双前导斜杠保留', normalizePathname('//a'), '//a')
  check('F5 相对路径补斜杠', normalizePathname('a/b'), '/a/b')
  check('F6 非字符串入参', normalizePathname(undefined), '/')
}

console.log(`\n===== 汇总：fails=${fails} =====`)
process.exitCode = fails === 0 ? 0 : 1
