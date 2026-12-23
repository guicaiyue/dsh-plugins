"""默认装配下凭证页面 API 的实测（带会话 cookie）。被 run-13222.sh 调用。"""
import http.client
import json
import sys
import urllib.parse

port = int(sys.argv[1])
url = sys.argv[2]
parsed = urllib.parse.urlparse(url)

conn = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
conn.request('GET', parsed.path + '?' + parsed.query)
resp = conn.getresponse()
resp.read()
cookie = (resp.getheader('set-cookie') or '').split(';')[0]
conn.close()
assert cookie, '令牌没有换到会话 cookie'
print('令牌换 cookie：status', resp.status, 'cookie 长度', len(cookie))


def request(path, with_cookie=True):
    c = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
    headers = {'cookie': cookie} if with_cookie else {}
    c.request('GET', path, headers=headers)
    r = c.getresponse()
    text = r.read().decode()
    c.close()
    return r.status, r.getheader('cache-control'), text


status, cache, text = request('/api/credentials-vaultwarden/state')
print('GET /api/credentials-vaultwarden/state:', status, 'cache-control=', cache)
print('  body:', text[:400])
assert status == 200, f'带 cookie 的 state 应 200，实际 {status}'
assert cache == 'no-store'
payload = json.loads(text)
assert payload.get('ok') is True
value = payload.get('value') or {}
assert value.get('backend') == 'local', value
assert value.get('state') == 'unconfigured', value
assert value.get('writable') is False, value

status, cache, text = request('/api/credentials-vaultwarden/credentials')
print('GET /api/credentials-vaultwarden/credentials:', status, 'cache-control=', cache, text[:160])
assert status == 200 and json.loads(text).get('value') == []
assert cache == 'no-store'

status, _, text = request('/api/credentials-vaultwarden/private-records')
print('GET /api/credentials-vaultwarden/private-records:', status, text[:160])
assert status == 200 and json.loads(text).get('value') == []

status, _, text = request('/api/credentials-vaultwarden/credentials', with_cookie=False)
print('匿名 GET /api/credentials-vaultwarden/credentials:', status, text[:120])
assert status == 401, f'owner 栅栏应挡住匿名访问，实际 {status}'

print('OK: 默认装配（local 后端）→ state unconfigured / backend local / writable false；列表 []；匿名 401；页面 API 已接线')
