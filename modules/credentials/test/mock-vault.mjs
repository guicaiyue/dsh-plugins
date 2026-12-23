/**
 * Local mock Vaultwarden for tests. Implements just enough of the Vaultwarden
 * 1.37.5 identity/API surface used by this plugin. It runs on a random
 * loopback port and uses only fake credentials supplied by tests.
 */

import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { deriveMasterKeySync, deriveMasterPasswordHash } from '../src/host/lib/crypto/kdf.mjs'
import { encryptUserKey, generateUserKey } from '../src/host/lib/crypto/keys.mjs'

function sendJson(res, status, body, headers = {}) {
  const text = body === undefined ? '' : JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers })
  res.end(text)
}

function conflictBody() {
  return {
    error: 'invalid_request',
    error_description: 'The client copy of this cipher is out of date. Resync the client and try again.',
  }
}

export async function createMockVault({
  account = 'tester@example.com',
  password = 'test-master-password',
  kdfIterations = 1000,
  kdfType = 0,
  strictRevision = true,
} = {}) {
  const userId = 'mock-user-1'
  const userKey = generateUserKey()
  const masterKey = deriveMasterKeySync(password, account, kdfIterations)
  const encryptedUserKey = encryptUserKey(masterKey, userKey)
  const serverHash = deriveMasterPasswordHash(masterKey, password)

  const ciphers = new Map()
  const folders = new Map()
  const accessTokens = new Set()
  const refreshTokens = new Set()
  const requests = []
  const deleteEndpointHits = []
  const rateLimits = []
  const requestDelays = []
  let cipherSeq = 0
  let folderSeq = 0
  let revisionSeq = 0
  let conflictWrites = 0
  let rejectNext401 = 0
  let twoFactor = false
  let strict = strictRevision
  let tokenKdfIterationsOverride = null
  let preloginPrimaryMissing = false
  let syncGate = null
  const revisionBase = Date.now()

  function nextRevision() {
    revisionSeq += 1
    return new Date(revisionBase + revisionSeq).toISOString()
  }

  function buildSync() {
    return {
      profile: { id: userId, email: account },
      folders: [...folders.values()].map(folder => ({ id: folder.id, name: folder.name })),
      ciphers: [...ciphers.values()].filter(cipher => !cipher.deletedDate).map(cipher => ({ ...cipher })),
    }
  }

  function createFolderDirect(name) {
    folderSeq += 1
    const folder = { id: `folder-${folderSeq}`, name }
    folders.set(folder.id, folder)
    return folder
  }

  function createCipherDirect(body) {
    cipherSeq += 1
    const stored = {
      ...body,
      id: `cipher-${cipherSeq}`,
      folderId: body.folderId ?? null,
      revisionDate: nextRevision(),
    }
    delete stored.lastKnownRevisionDate
    ciphers.set(stored.id, stored)
    return stored
  }

  function updateCipherDirect(id, patch) {
    const current = ciphers.get(id)
    if (current === undefined) return undefined
    const stored = { ...current, ...patch, id, revisionDate: nextRevision() }
    delete stored.lastKnownRevisionDate
    ciphers.set(id, stored)
    return stored
  }

  function holdNextSync() {
    let resolveStarted
    let resolveRelease
    const started = new Promise(resolve => { resolveStarted = resolve })
    const releasePromise = new Promise(resolve => { resolveRelease = resolve })
    const gate = {
      started,
      captured: null,
      _resolveStarted: resolveStarted,
      _releasePromise: releasePromise,
      release: () => resolveRelease(),
    }
    syncGate = gate
    return gate
  }

  function rateLimitNext(pathIncludes, retryAfter = '0', count = 1) {
    rateLimits.push({ pathIncludes, retryAfter, count })
  }

  function delayNextRequest(method, pathIncludes, ms) {
    let resolveStarted
    const started = new Promise(resolve => { resolveStarted = resolve })
    const entry = { method, pathIncludes, ms, started, _resolveStarted: resolveStarted }
    requestDelays.push(entry)
    return entry
  }

  async function readBody(req) {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    return Buffer.concat(chunks).toString('utf8')
  }

  function parseForm(text) {
    const params = new URLSearchParams(text)
    return Object.fromEntries(params.entries())
  }

  function issueTokens() {
    const accessToken = `access-${randomBytes(12).toString('hex')}`
    const refreshToken = `refresh-${randomBytes(12).toString('hex')}`
    accessTokens.add(accessToken)
    refreshTokens.add(refreshToken)
    return { accessToken, refreshToken }
  }

  function tokenResponse(tokens) {
    return {
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      expires_in: 3600,
      token_type: 'Bearer',
      Key: encryptedUserKey,
      Kdf: kdfType,
      KdfIterations: tokenKdfIterationsOverride ?? kdfIterations,
      KdfMemory: null,
      KdfParallelism: null,
      scope: 'api offline_access',
      ForcePasswordReset: false,
      PrivateKey: null,
    }
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const method = req.method ?? 'GET'
    const entry = {
      method,
      path: url.pathname,
      query: url.search,
      headers: { ...req.headers },
      form: null,
      json: null,
    }
    requests.push(entry)

    for (const rate of rateLimits) {
      if (rate.count > 0 && url.pathname.includes(rate.pathIncludes)) {
        rate.count -= 1
        sendJson(res, 429, { error: 'rate_limit' }, { 'retry-after': rate.retryAfter })
        return
      }
    }

    const delayIndex = requestDelays.findIndex(delay => delay.method === method && url.pathname.includes(delay.pathIncludes))
    if (delayIndex !== -1) {
      const [delay] = requestDelays.splice(delayIndex, 1)
      delay._resolveStarted()
      await new Promise(resolve => setTimeout(resolve, delay.ms))
    }

    if (url.pathname === '/identity/accounts/prelogin') {
      entry.json = JSON.parse(await readBody(req))
      if (preloginPrimaryMissing) return sendJson(res, 404, { error: 'not_found' })
      return sendJson(res, 200, {
        kdf: kdfType,
        kdfIterations,
        kdfMemory: null,
        kdfParallelism: null,
        kdfSettings: { kdfType, iterations: kdfIterations, memory: null, parallelism: null },
        salt: null,
      })
    }
    if (url.pathname === '/identity/accounts/prelogin/password') {
      entry.json = JSON.parse(await readBody(req))
      return sendJson(res, 200, {
        kdf: kdfType,
        kdfIterations,
        kdfMemory: null,
        kdfParallelism: null,
        kdfSettings: { kdfType, iterations: kdfIterations, memory: null, parallelism: null },
        salt: null,
      })
    }
    if (url.pathname === '/identity/connect/token' && method === 'POST') {
      const text = await readBody(req)
      const form = parseForm(text)
      entry.form = form
      if (form.grant_type === 'password') {
        const usernameOk = typeof form.username === 'string'
          && form.username.trim().toLowerCase() === account.trim().toLowerCase()
        if (!usernameOk || form.password !== serverHash) {
          return sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid username or password.' })
        }
        if (twoFactor) {
          return sendJson(res, 400, {
            error: 'invalid_grant',
            error_description: 'Two factor required.',
            TwoFactorProviders: [0],
          })
        }
        return sendJson(res, 200, tokenResponse(issueTokens()))
      }
      if (form.grant_type === 'refresh_token') {
        if (!refreshTokens.has(form.refresh_token)) {
          return sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid refresh token.' })
        }
        refreshTokens.delete(form.refresh_token)
        return sendJson(res, 200, tokenResponse(issueTokens()))
      }
      return sendJson(res, 400, { error: 'unsupported_grant_type' })
    }

    if (url.pathname.startsWith('/api/')) {
      const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : ''
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
      if (rejectNext401 > 0) {
        rejectNext401 -= 1
        return sendJson(res, 401, { error: 'unauthorized' })
      }
      if (!accessTokens.has(token)) return sendJson(res, 401, { error: 'unauthorized' })
    }

    if (url.pathname === '/api/accounts/profile') {
      return sendJson(res, 200, { id: userId, email: account })
    }
    if (url.pathname === '/api/sync' && method === 'GET') {
      const payload = buildSync()
      if (syncGate !== null) {
        const gate = syncGate
        syncGate = null
        gate.captured = payload
        gate._resolveStarted()
        await gate._releasePromise
        return sendJson(res, 200, payload)
      }
      return sendJson(res, 200, payload)
    }
    if (url.pathname === '/api/folders' && method === 'POST') {
      const body = JSON.parse(await readBody(req))
      entry.json = body
      const folder = createFolderDirect(body.name)
      return sendJson(res, 200, { id: folder.id, name: folder.name })
    }
    if (url.pathname === '/api/ciphers' && method === 'POST') {
      const body = JSON.parse(await readBody(req))
      entry.json = body
      if (body.encryptedFor !== userId) {
        return sendJson(res, 400, { error: 'invalid_request', error_description: 'encryptedFor is required' })
      }
      const stored = createCipherDirect(body)
      return sendJson(res, 200, { ...stored })
    }
    const cipherDelete = url.pathname.match(/^\/api\/ciphers\/([^/]+)\/delete$/)
    if (cipherDelete) {
      const id = decodeURIComponent(cipherDelete[1])
      if (method === 'PUT') {
        const current = ciphers.get(id)
        if (current === undefined) return sendJson(res, 404, { error: 'not_found' })
        ciphers.set(id, {
          ...current,
          deletedDate: new Date(revisionBase + (revisionSeq += 1)).toISOString(),
          revisionDate: nextRevision(),
        })
        return sendJson(res, 200, {})
      }
      deleteEndpointHits.push({ method, path: url.pathname })
      return sendJson(res, 405, { error: 'method_not_allowed' })
    }
    const cipherMatch = url.pathname.match(/^\/api\/ciphers\/([^/]+)$/)
    if (cipherMatch) {
      const id = decodeURIComponent(cipherMatch[1])
      if (method === 'GET') {
        const current = ciphers.get(id)
        if (current === undefined) return sendJson(res, 404, { error: 'not_found' })
        return sendJson(res, 200, { ...current })
      }
      if (method === 'PUT') {
        const body = JSON.parse(await readBody(req))
        entry.json = body
        const current = ciphers.get(id)
        if (current === undefined) return sendJson(res, 404, { error: 'not_found' })
        if (conflictWrites > 0) {
          conflictWrites -= 1
          return sendJson(res, 400, conflictBody())
        }
        if (strict && body.lastKnownRevisionDate !== current.revisionDate) {
          return sendJson(res, 400, conflictBody())
        }
        const stored = {
          ...body,
          id,
          folderId: body.folderId ?? current.folderId,
          revisionDate: nextRevision(),
        }
        delete stored.lastKnownRevisionDate
        ciphers.set(id, stored)
        return sendJson(res, 200, { ...stored })
      }
      if (method === 'DELETE') {
        deleteEndpointHits.push({ method, path: url.pathname })
        return sendJson(res, 405, { error: 'method_not_allowed' })
      }
    }
    if (url.pathname === '/api/ciphers' && method === 'DELETE') {
      deleteEndpointHits.push({ method, path: url.pathname })
      return sendJson(res, 405, { error: 'method_not_allowed' })
    }
    return sendJson(res, 404, { error: 'not_found' })
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'mock_error' })
      else res.end()
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const url = `http://127.0.0.1:${address.port}`

  return {
    url,
    account,
    password,
    userId,
    kdfIterations,
    kdfType,
    serverHash,
    userKey,
    masterKey,
    encryptedUserKey,
    ciphers,
    folders,
    requests,
    deleteEndpointHits,
    getCipher: id => ciphers.get(id),
    createFolderDirect,
    createCipherDirect,
    updateCipherDirect,
    holdNextSync,
    rateLimitNext,
    delayNextRequest,
    setTwoFactor(value) { twoFactor = value === true },
    setStrictRevision(value) { strict = value === true },
    setTokenKdfIterations(value) { tokenKdfIterationsOverride = value },
    setPreloginPrimaryMissing(value) { preloginPrimaryMissing = value === true },
    setConflictWrites(count) { conflictWrites = count },
    rejectNext401(count = 1) { rejectNext401 = count },
    clearAccessTokens() { accessTokens.clear() },
    clearRefreshTokens() { refreshTokens.clear() },
    tokenRequestCount() { return requests.filter(entry => entry.path === '/identity/connect/token').length },
    async close() {
      await new Promise(resolve => server.close(resolve))
    },
  }
}
