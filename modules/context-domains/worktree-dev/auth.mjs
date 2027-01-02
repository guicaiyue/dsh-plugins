// 只使用本次容器启动时 DSH 自己发布的回环登录入口。不持久化、不返回给 CLI、
// 不接受调用方提供的登录 URL。浏览器和无界面就绪探针分别完成正常的 DSH 登录。
export const HEALTH_PATH = '/context-domains/api/health'

export class AuthError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

export function checkAccess(login, health, valid) {
  if (login === 403 || health === 403) throw new AuthError('访问被拒绝（HTTP 403），请检查容器的访问权限与来源配置', 403)
  if (login === 401 || health === 401) throw new AuthError('登录失效（HTTP 401），请重新打开开发容器', 401)
  if (login !== 303) throw new AuthError(`登录入口响应异常（HTTP ${login}）`)
  if (health !== 200 || !valid) throw new AuthError(`受保护的环境调控健康检查失败（HTTP ${health}），请检查插件是否启用`)
}

function launchEntry(run, info, inspect, port) {
  const started = inspect?.State?.StartedAt
  const binding = inspect?.NetworkSettings?.Ports?.[`${port}/tcp`]
  if (!inspect?.State?.Running || !Number.isFinite(Date.parse(started)) || !Number.isInteger(port) || port < 1 || port > 65535 ||
    !binding?.some(b => b.HostIp === '127.0.0.1' && b.HostPort === String(port))) {
    throw new AuthError('未确认容器当前启动时间或回环端口绑定')
  }
  // 不按日志尾部行数截取：长时间运行后启动公告可能早已不在最后 200 行。
  const logs = run('docker', ['logs', '--since', started, info.container], { maxBuffer: 8 * 1024 * 1024, timeout: 10_000 })
  if (logs.code !== 0) throw new AuthError('无法获取本轮 DSH 启动公告')
  const origin = `http://localhost:${port}`
  const prefix = [`${origin}/?token=`, `http://127.0.0.1:${port}/?token=`]
  const urls = [...`${logs.stdout}\n${logs.stderr}`.matchAll(/dsh web: (http:\/\/(?:localhost|127\.0\.0\.1):\d+\/\?token=[A-Za-z0-9._~-]+)(?=\s|$)/g)]
  const current = urls.map(match => match[1]).filter(url => prefix.some(p => url.startsWith(p))).at(-1)
  if (!current) return null
  return { origin, login: current.replace('http://127.0.0.1:', 'http://localhost:') }
}

// curl 在同一进程内管理临时登录，不写 cookie 文件、不跟随重定向，登录地址只走 stdin。
function probe(run, { origin, login }) {
  const result = run('curl', ['-q', '--silent', '--noproxy', '*', '--ipv4', '--max-time', '8',
    '--cookie', '', '--write-out', '\\n%{http_code}\\n', '--config', '-'], {
    input: `url = "${login}"\noutput = "/dev/null"\nurl = "${origin}${HEALTH_PATH}"\n`, timeout: 18_000,
  })
  if (result.code !== 0) throw new AuthError('本地登录检查未完成，请检查 curl 与容器状态')
  const lines = result.stdout.trim().split('\n')
  const first = Number(lines.shift())
  const last = Number(lines.pop())
  let body
  try { body = JSON.parse(lines.join('\n')) } catch { /* 不能将登录页当成业务就绪 */ }
  checkAccess(first, last, body?.ok && body.value?.plugin === 'context-domains')
}

export async function confirmAccess({ run, info, inspect, port, signIn, sleep }) {
  let rejected
  for (let i = 0; i < 5; i++) {
    const current = typeof inspect === 'function' ? inspect() : inspect
    const entry = launchEntry(run, info, current, port)
    if (entry && entry.login !== rejected) {
      try {
        if (signIn) await signIn(entry)
        else probe(run, entry)
        return
      } catch (error) {
        // 启动和访问之间若恰好发生重启，只用新的启动入口恢复一次。403 不重试。
        if (!(error instanceof AuthError) || error.status !== 401 || rejected) throw error
        rejected = entry.login
      }
    }
    if (i < 4) await sleep(400)
  }
  if (rejected) throw new AuthError('登录失效（HTTP 401），本轮尚无新入口，请重新打开开发容器', 401)
  throw new AuthError('本轮启动尚无有效登录入口；请执行 pnpm worktree:dev up . 重试')
}
