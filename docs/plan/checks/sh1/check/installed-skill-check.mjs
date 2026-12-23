// SH1 检查：模拟 M3 发布包（只装 package.json 的 files：lib/dist/cordis.patch.yml/README.md），
// 看 modules/shell 的宿主行还能不能把 dsh-design skill 注册出来。
// 用法：node installed-skill-check.mjs <installed dsh-harness dir>
const root = process.argv[2]
if (!root) {
  console.error('usage: node installed-skill-check.mjs <installed dir>')
  process.exit(2)
}
const mod = await import(`${root}/lib/modules/shell/shell.js`)

const providers = []
const injected = []
const routes = []
const ctx = {
  webServer: { register(route) { routes.push(route); return () => {} } },
  effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
  inject(services, callback) {
    injected.push([...services])
    callback({ skills: { registerProvider(factory) { providers.push(factory()); return () => {} } } })
    return () => {}
  },
}

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
  if (!ok) failures += 1
}

mod.apply(ctx)
check('宿主行仍注册信息路由', routes.length === 1, `routes=${routes.length}`)
check('发布包布局里 inject 未被调用（resolveSkillFile() 返回 null）', injected.length === 0, JSON.stringify(injected))
check('发布包布局里 dsh-design skill 没有注册（providers=0）', providers.length === 0, `providers=${providers.length}`)
console.log('NOTE 源码/链接布局下 BUILT_CANDIDATE 指到仓库根 modules/shell/skills/dsh-design/SKILL.md，所以开发态与 mod-shell:verify 都绿；发布包没有这个兄弟目录，skill 会静默不注册。')
console.log(`SUMMARY fail=${failures}`)
process.exit(failures === 0 ? 0 : 1)
