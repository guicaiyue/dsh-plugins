#!/usr/bin/env node
// 把 design/ 下的规范、三套设计、kit.css 与陈列页样本打包成 client/client.js。
// 客户端脚本必须单文件（window.__ModuleLoader__.load 只加载一个脚本），所以这里做一次拼接。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildVarBlocks, MODES } from './spec.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const readJson = (p) => JSON.parse(read(p))

const spec = readJson('design/ui-spec.json')
const active = readJson('design/active.json').id
const designFiles = fs.readdirSync(path.join(ROOT, 'design/designs')).filter((f) => f.endsWith('.json'))
const designs = designFiles.map((f) => readJson(`design/designs/${f}`))
const samples = readJson('spec/samples.json')
const kitCss = read('spec/kit.css')
const template = read('src/client.js')

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const dshMap = readJson('design/dsh-map.json')

function pickSpec(spec, mode) {
  return spec.pick ? spec.pick[mode] : spec
}

// 作用域里用的写法：角色 -> var(--role)，混合 -> color-mix(var(...))
function scopedValue(spec, mode) {
  const s = pickSpec(spec, mode)
  if (s.role) return `var(--${s.role})`
  if (s.literal) return s.literal[mode] ?? s.literal.light
  if (s.mix) {
    const base = s.mix.base === 'transparent' ? 'transparent' : `var(--${s.mix.base})`
    return `color-mix(in srgb, var(--${s.mix.role}) ${s.mix.pct}%, ${base})`
  }
  throw new Error(`dsh-map: unsupported spec ${JSON.stringify(spec)}`)
}

// 宿主 overrideTokens 用的写法：角色 -> 具体颜色，混合 -> 具体颜色
function hostValue(spec, design, mode) {
  const s = pickSpec(spec, mode)
  if (s.role) return design.palette[mode][s.role]
  if (s.literal) return s.literal[mode] ?? s.literal.light
  if (s.mix) {
    const base = s.mix.base === 'transparent' ? 'transparent' : design.palette[mode][s.mix.base]
    return `color-mix(in srgb, ${design.palette[mode][s.mix.role]} ${s.mix.pct}%, ${base})`
  }
  throw new Error(`dsh-map: unsupported spec ${JSON.stringify(spec)}`)
}

function hostTokens(design) {
  const out = {}
  for (const [name, spec] of Object.entries(dshMap.aliases)) {
    out[`--dsw-alias-${name}`] = {
      light: hostValue(spec, design, 'light'),
      dark: hostValue(spec, design, 'dark'),
    }
  }
  for (const [name, step] of Object.entries(dshMap.radii)) {
    out[`--dsw-radius-${name}`] = {
      light: design.scales.radius[step],
      dark: design.scales.radius[step],
    }
  }
  for (const [name, spec] of Object.entries(dshMap.focus || {})) {
    out[name] = {
      light: hostValue(spec, design, 'light'),
      dark: hostValue(spec, design, 'dark'),
    }
  }
  return out
}

function block(selector, vars, extra = []) {
  return `${selector} {\n${[...vars, ...extra].map((v) => `  ${v}`).join('\n')}\n}`
}

function designVars(design) {
  const { root, modes } = buildVarBlocks(spec, design)
  return { root, light: modes.light, dark: modes.dark }
}

function tokenCss() {
  const out = []
  // 1) 作用域别名：把宿主 --dsw-* 映射到本设计系统的角色变量，只对 .dsh-ds 子树生效
  const lightAliases = []
  const darkAliases = []
  for (const [name, spec] of Object.entries(dshMap.aliases)) {
    const l = scopedValue(spec, 'light')
    const d = scopedValue(spec, 'dark')
    lightAliases.push(`--dsw-alias-${name}: ${l};`)
    if (d !== l) darkAliases.push(`--dsw-alias-${name}: ${d};`)
  }
  for (const [name, step] of Object.entries(dshMap.radii)) {
    lightAliases.push(`--dsw-radius-${name}: var(--r-${step});`)
  }
  for (const [name, spec] of Object.entries(dshMap.focus || {})) {
    lightAliases.push(`${name}: ${scopedValue(spec, 'light')};`)
  }
  out.push(block('.dsh-ds', lightAliases))
  if (darkAliases.length) out.push(block(':where(body[data-ds-dark-theme]) .dsh-ds', darkAliases))
  // 2) 默认（页面没有 data-ds-design 时用 active 设计）；用 :where() 压低优先级，让元素自己的 data-ds-design 能覆盖
  const base = designs.find((d) => d.id === active) || designs[0]
  const b = designVars(base)
  out.push(block('.dsh-ds', [...b.root, ...b.light]))
  out.push(block(':where(body[data-ds-dark-theme]) .dsh-ds', b.dark))
  // 3) html 上的全局设计（优先级 (0,1,0)）
  for (const d of designs) {
    const v = designVars(d)
    out.push(block(`:where(html[data-ds-design="${d.id}"]) .dsh-ds`, [...v.root, ...v.light]))
    out.push(block(`:where(html[data-ds-design="${d.id}"]) :where(body[data-ds-dark-theme]) .dsh-ds`, v.dark))
  }
  // 4) 元素自己的 data-ds-design（优先级 (0,2,0)），用于单块预览
  for (const d of designs) {
    const v = designVars(d)
    out.push(block(`.dsh-ds[data-ds-design="${d.id}"]`, [...v.root, ...v.light]))
    out.push(block(`:where(body[data-ds-dark-theme]) .dsh-ds[data-ds-design="${d.id}"]`, v.dark))
  }
  return out.join('\n\n')
}

const STATE_ATTRS = {
  disabled: 'disabled aria-disabled="true"',
  'item-disabled': '',
  checked: 'aria-checked="true" data-state="checked"',
  selected: 'aria-selected="true"',
  open: 'data-state="open"',
  invalid: 'aria-invalid="true"',
  readonly: 'readonly',
}

function galleryHtml() {
  const roles = spec.roles.color
  const roleItems = Object.entries(roles)
    .map(([r, desc]) => `<div class="dsg-sw"><i style="background:var(--${r})"></i><b>--${r}</b><span>${esc(desc)}</span></div>`)
    .join('')

  const scaleLabels = { fs: '字号', radius: '圆角', space: '间距', ctl: '控件高度' }
  const scaleSections = Object.entries(spec.scales)
    .map(([key, s]) => {
      const steps = s.steps
        .map((step) => {
          const name = `--${s.var}-${step}`
          let demo = ''
          if (key === 'fs') demo = `<span style="font-size:var(${name})">Aa 示例</span>`
          else if (key === 'radius') demo = `<i class="dsg-radius" style="border-radius:var(${name})"></i>`
          else if (key === 'space') demo = `<i class="dsg-space" style="width:var(${name});height:var(${name})"></i>`
          else demo = `<i class="dsg-ctl" style="height:var(${name})"></i>`
          return `<div class="dsg-step"><b>${esc(name)}</b>${demo}</div>`
        })
        .join('')
      return `<section class="dsg-sec"><h3>${esc(scaleLabels[key] || key)}</h3><div class="dsg-steps">${steps}</div></section>`
    })
    .join('')

  const comps = []
  for (const [id, c] of Object.entries(spec.components)) {
    const sample = samples[id]?.html
    if (!sample) continue
    const cells = []
    const variants = c.variants?.length ? c.variants : [null]
    const states = ['default', ...(c.states || [])]
    const cell = (label, mods, attrs) =>
      `<div class="dsg-cell"><div class="dsg-label">${esc(label)}</div><div class="dsg-demo">${sample.replace('$mod', mods.join(' ')).replace('$attrs', attrs)}</div></div>`
    for (const v of variants) {
      for (const st of states) {
        const mods = [v ? `${c.class}--${v}` : '', st !== 'default' ? `is-${st}` : ''].filter(Boolean)
        const label = `${v || ''}${v && st !== 'default' ? ' · ' : ''}${st !== 'default' || !v ? st : ''}`
        cells.push(cell(label, mods, STATE_ATTRS[st] || ''))
      }
    }
    for (const s of c.sizes || []) cells.push(cell(`size ${s}`, [`${c.class}--${s}`], ''))
    comps.push(`<section class="dsg-comp" id="dsg-${esc(id)}"><h3>${esc(id)} <code>.${esc(c.class)}</code><span>${esc(c.desc || '')}</span></h3><div class="dsg-grid">${cells.join('')}</div></section>`)
  }

  const themeCards = designs
    .map((d) => `<div class="dsg-theme dsh-ds" data-ds-design="${esc(d.id)}"><div class="dsg-theme-head"><b>${esc(d.name || d.id)}</b><span>${esc(d.desc || '')}</span></div><div class="dsg-theme-body"><button type="button" class="ds-btn ds-btn--primary">主要动作</button><button type="button" class="ds-btn">次要动作</button><span class="ds-badge ds-badge--ok">正常</span><div class="ds-card"><h4 class="ds-card__title">卡片标题</h4><p class="ds-card__body">正文说明，用来观察底色、边框与层级。</p></div></div></div>`)
    .join('')

  return `<div class="dsg-head"><h2>颜色角色</h2><p>只用这些角色上色；括号里是用途。</p></div><section class="dsg-sec"><div class="dsg-sws">${roleItems}</div></section>${scaleSections}<section class="dsg-sec"><h2>组件</h2><p>每个组件按 变体 × 状态 × 尺寸 平铺；点一下可看按下与焦点手感。</p></section>${comps.join('')}<section class="dsg-sec"><h2>设计</h2><p>同一套规范换取值；点上方「设计」切换，页面立即换装。</p><div class="dsg-themes">${themeCards}</div></section>`
}

const host = Object.fromEntries(designs.map((d) => [d.id, hostTokens(d)]))

const meta = {
  active,
  designs: designs.map((d) => ({
    id: d.id,
    name: d.name || d.id,
    desc: d.desc || '',
    swatch: {
      light: [d.palette.light.bg, d.palette.light['bg-elev'], d.palette.light.accent],
      dark: [d.palette.dark.bg, d.palette.dark['bg-elev'], d.palette.dark.accent],
    },
  })),
  roles: Object.entries(spec.roles.color).map(([id, desc]) => ({ id, desc })),
  scales: Object.entries(spec.scales).map(([id, s]) => ({ id, var: s.var, steps: s.steps })),
  components: Object.entries(spec.components).map(([id, c]) => ({ id, class: c.class, desc: c.desc || '' })),
}

const css = `${tokenCss()}\n\n${kitCss}`
const html = galleryHtml()

const out = template
  .replace('"__DESIGN_CSS__"', () => JSON.stringify(css))
  .replace('"__DESIGN_META__"', () => JSON.stringify(meta))
  .replace('"__GALLERY_HTML__"', () => JSON.stringify(html))
  .replace('"__HOST_TOKENS__"', () => JSON.stringify(host))

const target = path.join(ROOT, 'client/client.js')
if (process.argv.includes('--check')) {
  const existing = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : ''
  if (existing !== out) {
    console.error('client/client.js 已过期：运行 node scripts/build.mjs 重新生成')
    process.exit(1)
  }
  console.log(`client/client.js 是最新的（${(out.length / 1024).toFixed(1)} KB）`)
} else {
  fs.writeFileSync(target, out)
  console.log(`client/client.js: ${(out.length / 1024).toFixed(1)} KB (css ${(css.length / 1024).toFixed(1)} KB, gallery ${(html.length / 1024).toFixed(1)} KB)`)
}
