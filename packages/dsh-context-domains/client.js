/* 上下文领域 · Client 半边（v0.6）
 *
 * 驾驶舱「技能」页：
 *   - 用户级：每个 skill 一个开关，关掉时把目录搬进 disabled 目录（agent 扫不到），打开搬回；
 *   - 插件级：同一 provider 的 skill 归成一组，只能整组开关（走宿主插件管理器的启停）；
 *   - 预设级：软隐藏开关（agent scope 同名 stub，文件不动）。
 * 外加：驾驶舱「技能预设」管理页、新会话 hero 行的「技能预设」下拉、压缩阈值计数器。
 * 没有会话条、没有领域。
 */
window.__ModuleLoader__.load({
  id: 'dsh-context-domains',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const NS = 'context-domains'
    const API = '/context-domains/api'

    /* ------------------------------------------------------------- styles */
    const CSS = `
.cdx-page{display:flex;flex-direction:column;gap:var(--sp-3, 12px);min-height:0;height:100%;padding:var(--sp-1, 4px);box-sizing:border-box;
  color:var(--dsw-alias-label-primary);container-type:inline-size}
.cdx-page *{box-sizing:border-box}
.cdx-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--sp-3, 12px);flex-wrap:wrap}
.cdx-head-main{display:flex;flex-direction:column;gap:2px;min-width:0}
.cdx-title{margin:0;font-size:var(--fs-lg, 16px);font-weight:600;line-height:1.3}
.cdx-sub{margin:0;font-size:var(--fs-2xs, 11px);line-height:1.5;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
/* 压缩阈值计数器 */
.cdx-counter{display:flex;align-items:center;gap:2px;padding:2px;border-radius:var(--r-md, 10px);
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}
.cdx-counter button{width:var(--ctl-xs, 20px);height:var(--ctl-xs, 20px);padding:0;border:0;border-radius:var(--r-sm, 6px);cursor:pointer;
  background:transparent;color:var(--dsw-alias-label-secondary);font-size:var(--fs-sm, 13px);line-height:1}
.cdx-counter button:hover{background:var(--dsw-alias-interactive-bg-hover, var(--bg-hover));
  color:var(--dsw-alias-label-primary)}
.cdx-counter button:disabled{opacity:.4;cursor:default}
.cdx-counter-val{min-width:44px;padding:0 4px;text-align:center;white-space:nowrap;
  font-size:var(--fs-2xs, 11px);font-variant-numeric:tabular-nums;
  font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  color:var(--dsw-alias-label-secondary)}
.cdx-counter-unit{font-size:var(--fs-3xs, 10.5px);margin-left:1px;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-toolbar{display:flex;align-items:center;gap:var(--sp-2, 8px);flex-wrap:wrap}
.cdx-search{display:flex;flex:1 1 200px;align-items:center;gap:var(--sp-2, 8px);min-width:160px;height:var(--ctl-md, 28px);padding:0 var(--sp-2, 8px);
  border-radius:var(--r-md, 10px);background:var(--dsw-alias-bg-layer-2);
  border:1px solid var(--dsw-alias-border-l1)}
.cdx-search input{flex:1 1 auto;min-width:0;border:0;outline:0;background:transparent;
  color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--fs-2xs, 11px)}
.cdx-search input::placeholder{color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-search input::-webkit-search-cancel-button{display:none}
.cdx-search-meta{flex:0 0 auto;padding-left:var(--sp-2, 8px);font-size:var(--fs-2xs, 11px);white-space:nowrap;font-variant-numeric:tabular-nums;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  border-left:1px solid var(--dsw-alias-border-l1)}
.cdx-chips{display:flex;align-items:center;gap:var(--sp-1, 4px);flex-wrap:wrap}
.cdx-chip-n{font-variant-numeric:tabular-nums;opacity:.75;font-size:var(--fs-3xs, 10.5px)}
.cdx-list{flex:1 1 auto;min-height:180px;max-height:min(64vh,600px);overflow-y:auto;overscroll-behavior:contain;
  border-top:1px solid var(--dsw-alias-border-l1);padding:var(--sp-2, 8px) 2px;scrollbar-width:thin;
  scrollbar-color:var(--dsw-alias-scrollbar-bg-l2, color-mix(in srgb, var(--text-3) 35%, transparent)) transparent}
.cdx-list::-webkit-scrollbar{width:6px}
.cdx-list::-webkit-scrollbar-thumb{background:var(--dsw-alias-scrollbar-bg-l2, color-mix(in srgb, var(--text-3) 35%, transparent));border-radius:var(--r-xs, 4px)}
.cdx-section{display:flex;flex-direction:column;gap:2px;padding:var(--sp-2, 8px) 0 var(--sp-3, 12px)}
.cdx-section-hd{display:flex;align-items:center;gap:var(--sp-2, 8px);padding:2px var(--sp-2, 8px) var(--sp-1, 4px);font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-section-hd strong{font-weight:500;color:var(--dsw-alias-label-secondary)}
.cdx-section-n{font-variant-numeric:tabular-nums;opacity:.8}
.cdx-row{display:flex;align-items:center;gap:var(--sp-2, 8px);min-height:var(--ctl-md, 28px);padding:var(--sp-1, 4px) var(--sp-2, 8px);border-radius:var(--r-sm, 6px)}
.cdx-row:hover{background:var(--dsw-alias-interactive-bg-hover, var(--bg-hover))}
.cdx-row[data-off="true"]{opacity:.55}
.cdx-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-secondary)}
.cdx-provider{flex:0 0 auto;max-width:34%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-size:var(--fs-3xs, 10.5px);padding:0 5px;border-radius:var(--r-xs, 4px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}
.cdx-flags{display:flex;align-items:center;gap:3px;margin-left:auto;flex:0 0 auto}
.cdx-flag{font-size:var(--fs-3xs, 10.5px);line-height:1.4;padding:0 4px;border-radius:var(--r-xs, 4px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  border:1px solid var(--dsw-alias-border-l1)}
.cdx-flag[data-on="false"]{opacity:.45;text-decoration:line-through}
.cdx-scope{flex:0 0 auto;font-size:var(--fs-3xs, 10.5px);white-space:nowrap;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-note{margin:0;padding:var(--sp-1, 4px) 6px;font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--sp-2, 8px);
  min-height:180px;padding:var(--sp-4, 16px);text-align:center}
.cdx-empty-text{margin:0;font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-error{display:flex;align-items:center;gap:var(--sp-2, 8px);padding:var(--sp-2, 8px) 10px;border-radius:var(--r-md, 10px);
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-state-error-primary, var(--dsw-alias-label-primary))}
.cdx-skel{height:var(--ctl-md, 28px);border-radius:var(--r-sm, 6px);background:var(--dsw-alias-bg-layer-2);animation:cdx-pulse 1.2s ease-in-out infinite}
@keyframes cdx-pulse{0%,100%{opacity:.55}50%{opacity:.9}}
.cdx-scrim{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;
  padding:var(--sp-5, 24px);background:color-mix(in srgb, var(--dsw-alias-bg-base) 62%, transparent);
  backdrop-filter:blur(2px)}
.cdx-modal{display:flex;flex-direction:column;gap:var(--sp-2, 8px);width:min(760px,92vw);max-height:82vh;
  padding:var(--sp-3, 12px) var(--sp-4, 16px);border-radius:var(--r-lg, 14px);background:var(--dsw-alias-bg-layer-1);
  border:1px solid var(--dsw-alias-border-l2);
  box-shadow:0 18px 48px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent)}
.cdx-modal-hd{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-3, 12px)}
.cdx-modal-title{margin:0;font-size:var(--fs-sm, 13px);font-weight:600;
  font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace)}
.cdx-modal-body{flex:1 1 auto;min-height:0;margin:0;padding:var(--sp-2, 8px) var(--sp-3, 12px);overflow:auto;border-radius:var(--r-sm, 6px);
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);
  font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size:var(--fs-xs, 12px);line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;
  color:var(--dsw-alias-label-secondary)}
/* 阅读弹层：左边目录、右边正文；正文按 markdown 结构渲染，不再是纯 <pre> */
.cdx-modal-read{width:min(880px,94vw);height:min(78vh,720px)}
.cdx-read-grid{display:flex;flex:1 1 auto;min-height:0;gap:var(--sp-2, 8px)}
.cdx-toc{flex:0 0 172px;display:flex;flex-direction:column;gap:1px;min-height:0;overflow-y:auto;
  padding:var(--sp-1, 4px) var(--sp-1, 4px) var(--sp-1, 4px) 0;border-right:1px solid var(--dsw-alias-border-l1);scrollbar-width:thin}
.cdx-toc-item{display:block;width:100%;padding:var(--sp-1, 4px) 6px;border:0;border-radius:var(--r-xs, 4px);cursor:pointer;
  background:transparent;color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  font:inherit;font-size:var(--fs-2xs, 11px);line-height:1.35;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cdx-toc-item:hover{background:var(--dsw-alias-interactive-bg-hover, var(--bg-hover));
  color:var(--dsw-alias-label-primary)}
.cdx-toc-item[data-level="2"]{padding-left:14px}
.cdx-toc-item[data-level="3"]{padding-left:var(--sp-5, 24px);font-size:var(--fs-3xs, 10.5px)}
.cdx-md{flex:1 1 auto;min-height:0;overflow-y:auto;padding:2px var(--sp-3, 12px) var(--sp-5, 24px) var(--sp-1, 4px);scroll-behavior:smooth;
  color:var(--dsw-alias-label-secondary);font-size:var(--fs-xs, 12px);line-height:1.7;overflow-wrap:anywhere}
.cdx-md h3,.cdx-md h4,.cdx-md h5,.cdx-md h6{margin:var(--sp-4, 16px) 0 6px;line-height:1.35;scroll-margin-top:6px;
  color:var(--dsw-alias-label-primary);font-weight:600}
.cdx-md h3{font-size:var(--fs-md, 14px);padding-bottom:var(--sp-1, 4px);border-bottom:1px solid var(--dsw-alias-border-l1)}
.cdx-md h4{font-size:var(--fs-sm, 13px)}
.cdx-md h5,.cdx-md h6{font-size:var(--fs-xs, 12px)}
.cdx-md p{margin:6px 0}
.cdx-md ul,.cdx-md ol{margin:6px 0;padding-left:18px}
.cdx-md li{margin:2px 0}
.cdx-md code{padding:1px var(--sp-1, 4px);border-radius:var(--r-xs, 4px);font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size:var(--fs-2xs, 11px);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}
.cdx-md pre{margin:var(--sp-2, 8px) 0;padding:var(--sp-2, 8px) var(--sp-3, 12px);overflow-x:auto;border-radius:var(--r-sm, 6px);
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);line-height:1.55}
.cdx-md pre code{padding:0;border:0;background:transparent;font-size:var(--fs-2xs, 11px);white-space:pre}
.cdx-md blockquote{margin:var(--sp-2, 8px) 0;padding:var(--sp-1, 4px) 10px;border-left:2px solid var(--dsw-alias-brand-primary, var(--accent));
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-md a{color:var(--dsw-alias-brand-primary, var(--accent));text-decoration:none}
.cdx-md a:hover{text-decoration:underline}
.cdx-meta{display:flex;flex-wrap:wrap;gap:var(--sp-1, 4px) 10px;padding:var(--sp-2, 8px) 10px;border-radius:var(--r-sm, 6px);
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);
  font-size:var(--fs-3xs, 10.5px);color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-meta-k{opacity:.7}
.cdx-meta-v{color:var(--dsw-alias-label-secondary);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cdx-read-hd{display:flex;align-items:center;gap:var(--sp-2, 8px);min-width:0}
.cdx-read-sub{font-size:var(--fs-3xs, 10.5px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
/* 会话头右侧的「技能」图标与弹窗 */
.cdx-dock{display:inline-flex}
.cdx-dock-trigger[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-active, var(--bg-active));
  color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}
.cdx-dock-pop{position:fixed;z-index:1100;width:100%;max-width:340px;max-height:min(62vh,520px);display:flex;flex-direction:column;
  gap:6px;padding:var(--sp-3, 12px) var(--sp-3, 12px) var(--sp-2, 8px);border-radius:var(--r-md, 10px);background:var(--dsw-alias-bg-layer-1);
  border:1px solid var(--dsw-alias-border-l2);
  box-shadow:0 14px 36px color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent)}
.cdx-dock-hd{display:flex;align-items:baseline;justify-content:space-between;gap:var(--sp-2, 8px);padding:0 2px}
.cdx-dock-hd strong{font-size:var(--fs-2xs, 11px);font-weight:600;color:var(--dsw-alias-label-primary)}
.cdx-dock-sub{font-size:var(--fs-3xs, 10.5px);white-space:nowrap;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-dock-list{flex:1 1 auto;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:1px;
  scrollbar-width:thin;padding-right:2px}
.cdx-dock-row{display:flex;align-items:center;gap:6px;min-height:var(--ctl-sm, 24px);padding:2px var(--sp-1, 4px);border-radius:var(--r-xs, 4px)}
.cdx-dock-row:hover{background:var(--dsw-alias-interactive-bg-hover, var(--bg-hover))}
.cdx-dock-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-family:var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-secondary)}
.cdx-dock-tok{flex:0 0 auto;margin-left:auto;font-size:var(--fs-3xs, 10.5px);font-variant-numeric:tabular-nums;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-dock-hd2{display:flex;align-items:center;gap:6px;padding:5px var(--sp-1, 4px) 1px;font-size:var(--fs-3xs, 10.5px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-dock-hd2 .cdx-dock-n{font-variant-numeric:tabular-nums;opacity:.75}
/* 技能预设：管理页 + 新会话下拉 */
.cdx-hero-preset{display:inline-flex;align-items:center;gap:var(--sp-1, 4px);font-size:var(--fs-2xs, 11px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.ds-select.cdx-fit-select{width:auto;min-width:120px;max-width:220px}
.cdx-panel{display:flex;flex-direction:column;gap:var(--sp-2, 8px)}
.ds-field.cdx-field{display:flex;flex-direction:column;gap:var(--sp-1, 4px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-pick-list{max-height:240px;overflow-y:auto;display:flex;flex-direction:column;gap:1px;padding:var(--sp-1, 4px);
  border-radius:var(--r-sm, 6px);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.cdx-pick-group{display:flex;flex-direction:column;gap:1px}
.cdx-pick-hd{padding:var(--sp-1, 4px) 6px 2px;font-size:var(--fs-3xs, 10.5px);
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-pick-note{margin:0;padding:0 6px var(--sp-1, 4px);font-size:var(--fs-3xs, 10.5px);line-height:1.5;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.ds-checkbox.cdx-check-row{display:flex;align-items:center;gap:var(--sp-2, 8px);width:100%;padding:var(--sp-1, 4px);border-radius:var(--r-xs, 4px);
  cursor:pointer;font-size:var(--fs-2xs, 11px);color:var(--dsw-alias-label-secondary)}
.ds-checkbox.cdx-check-row:hover{background:var(--dsw-alias-interactive-bg-hover, var(--bg-hover))}
.ds-checkbox.cdx-check-row .cdx-name{flex:1 1 auto}
.ds-checkbox.cdx-check-row .ds-badge{margin-left:auto;flex:0 0 auto}
.cdx-panel-foot{display:flex;align-items:center;gap:var(--sp-2, 8px);justify-content:flex-end}
.cdx-preset-desc{margin:0;font-size:var(--fs-2xs, 11px);line-height:1.5;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))}
.cdx-preset-list{max-height:min(64vh,600px);overflow-y:auto}
.ds-list .cdx-preset-item{cursor:default;align-items:flex-start;flex-wrap:wrap;gap:var(--sp-2, 8px);min-height:0;padding:var(--sp-2, 8px) var(--sp-3, 12px)}
.cdx-preset-info{flex:1 1 220px;display:flex;flex-direction:column;gap:2px;min-width:0}
.cdx-preset-title{display:flex;align-items:center;gap:var(--sp-2, 8px);flex-wrap:wrap}
.cdx-preset-name{font-size:var(--fs-sm, 13px);font-weight:600;color:var(--dsw-alias-label-primary);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.cdx-preset-actions{display:flex;align-items:center;gap:var(--sp-2, 8px);flex:0 0 auto;flex-wrap:wrap}
.cdx-preset-hidden{margin:0;font-size:var(--fs-2xs, 11px);line-height:1.5;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));overflow-wrap:anywhere}
`

    function ensureStyles() {
      const tag = 'context-domains/plugin.css'
      if (document.querySelector(`style[data-plugin-css="${tag}"]`)) return
      const style = document.createElement('style')
      style.dataset.plugin = NS
      style.dataset.pluginCss = tag
      style.textContent = CSS
      document.head.appendChild(style)
    }

    /* ---------------------------------------------------------------- api */
    async function call(path, body) {
      const init =
        body === undefined
          ? { headers: { accept: 'application/json' } }
          : {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            }
      const response = await fetch(`${API}${path}`, init)
      const payload = await response.json().catch(() => null)
      if (!response.ok || payload?.ok !== true)
        throw new Error(payload?.error?.message ?? `HTTP ${response.status}`)
      return payload.value
    }

    /* -------------------------------------------------------------- 常量 */
    const LEVEL_LABELS = { user: '用户级', plugin: '插件级', preset: '预设级', project: '项目级' }
    /** 该 skill 是否在标准模式会话里可见（scopes 为空按可见处理）。 */
    const isStandardVisible = (skill) => {
      const scopes = Array.isArray(skill?.scopes) ? skill.scopes : []
      return scopes.length === 0 || scopes.includes('*') || scopes.includes('standard')
    }
    const LEVEL_FILTERS = [
      ['all', '全部'],
      ['user', '用户'],
      ['plugin', '插件'],
      ['preset', '预设'],
      ['project', '项目'],
    ]
    const EMPTY_CATALOG = {
      skills: [],
      skillsByLevel: { user: 0, plugin: 0, preset: 0, project: 0 },
      disabledSkills: [],
      disabledPlugins: [],
      hiddenPresetSkills: [],
      skillPresets: [],
      presetMask: null,
      pluginGroups: [],
      projects: [],
      hiddenProject: 0,
      compaction: null,
    }

    /* ------------------------------------------------- SKILL.md 小解析器 */
    // 只做「结构性强的文件」需要的那些：frontmatter、标题、列表、代码块、引用、行内 code/粗体/链接。
    function parseFrontmatter(text) {
      const source = String(text ?? '')
      const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source)
      if (match === null) return { meta: [], body: source }
      const meta = []
      for (const line of match[1].split(/\r?\n/)) {
        const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
        if (kv === null) continue
        const value = kv[2].replace(/^["']|["']$/g, '').trim()
        if (value !== '') meta.push({ key: kv[1], value })
      }
      return { meta, body: source.slice(match[0].length) }
    }

    const INLINE_RE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/

    function inlineNodes(text, prefix) {
      const parts = String(text).split(INLINE_RE)
      return parts.map((part, index) => {
        const key = `${prefix}-${index}`
        if (part.startsWith('`') && part.endsWith('`') && part.length > 1)
          return h('code', { key }, part.slice(1, -1))
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4)
          return h('strong', { key }, part.slice(2, -2))
        const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part)
        if (link !== null)
          return h('a', { key, href: link[2], target: '_blank', rel: 'noreferrer' }, link[1])
        return part === '' ? null : h(React.Fragment, { key }, part)
      })
    }

    function parseMarkdown(body) {
      const lines = String(body).split(/\r?\n/)
      const blocks = []
      const outline = []
      let i = 0
      const isBlockStart = (line) =>
        /^(#{1,4})\s/.test(line) || /^```/.test(line) || /^\s*[-*]\s+/.test(line) ||
        /^\s*\d+\.\s+/.test(line) || /^>\s?/.test(line)
      while (i < lines.length) {
        const line = lines[i]
        if (/^```/.test(line)) {
          const lang = line.slice(3).trim()
          const code = []
          i += 1
          while (i < lines.length && !/^```/.test(lines[i])) {
            code.push(lines[i])
            i += 1
          }
          i += 1
          blocks.push({ type: 'code', lang, text: code.join('\n'), key: `c${blocks.length}` })
          continue
        }
        const heading = /^(#{1,4})\s+(.*)$/.exec(line)
        if (heading !== null) {
          const level = heading[1].length
          const id = `sec-${outline.length}`
          outline.push({ id, level, text: heading[2] })
          blocks.push({ type: 'heading', level, id, text: heading[2], key: id })
          i += 1
          continue
        }
        if (/^\s*[-*]\s+/.test(line)) {
          const items = []
          while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
            items.push(lines[i].replace(/^\s*[-*]\s+/, ''))
            i += 1
          }
          blocks.push({ type: 'ul', items, key: `u${blocks.length}` })
          continue
        }
        if (/^\s*\d+\.\s+/.test(line)) {
          const items = []
          while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
            items.push(lines[i].replace(/^\s*\d+\.\s+/, ''))
            i += 1
          }
          blocks.push({ type: 'ol', items, key: `o${blocks.length}` })
          continue
        }
        if (/^>\s?/.test(line)) {
          const quote = []
          while (i < lines.length && /^>\s?/.test(lines[i])) {
            quote.push(lines[i].replace(/^>\s?/, ''))
            i += 1
          }
          blocks.push({ type: 'quote', text: quote.join(' '), key: `q${blocks.length}` })
          continue
        }
        if (line.trim() === '') {
          i += 1
          continue
        }
        const para = []
        while (i < lines.length && lines[i].trim() !== '' && !isBlockStart(lines[i])) {
          para.push(lines[i])
          i += 1
        }
        blocks.push({ type: 'p', text: para.join('\n'), key: `p${blocks.length}` })
      }
      return { blocks, outline }
    }

    function renderBlocks(blocks) {
      return blocks.map((block) => {
        if (block.type === 'heading') {
          const tag = `h${Math.min(block.level + 2, 6)}`
          return h(tag, { key: block.key, className: 'cdx-md-h', 'data-sec': block.id }, block.text)
        }
        if (block.type === 'code')
          return h(
            'pre',
            { key: block.key, 'data-lang': block.lang },
            h('code', null, block.text),
          )
        if (block.type === 'ul')
          return h(
            'ul',
            { key: block.key },
            block.items.map((item, index) => h('li', { key: `${block.key}-${index}` }, inlineNodes(item, `${block.key}-${index}`))),
          )
        if (block.type === 'ol')
          return h(
            'ol',
            { key: block.key },
            block.items.map((item, index) => h('li', { key: `${block.key}-${index}` }, inlineNodes(item, `${block.key}-${index}`))),
          )
        if (block.type === 'quote')
          return h('blockquote', { key: block.key }, inlineNodes(block.text, block.key))
        return h('p', { key: block.key }, inlineNodes(block.text, block.key))
      })
    }

    /** 阅读弹层：页面和会话头弹窗共用。 */
    function SkillReaderModal({ reader, setReader }) {
      const bodyRef = React.useRef(null)
      const doc = React.useMemo(() => {
        if (reader === null || reader.content === '') return null
        const { meta, body } = parseFrontmatter(reader.content)
        return { meta, ...parseMarkdown(body) }
      }, [reader])
      if (reader === null) return null
      return ReactDOM.createPortal(
        h(
          'div',
          {
            className: 'cdx-scrim dsh-ds',
            role: 'presentation',
            onMouseDown: (event) => {
              if (event.target === event.currentTarget) setReader(null)
            },
          },
          h(
            'div',
            {
              className: 'cdx-modal cdx-modal-read',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': `阅读 ${reader.name}`,
            },
            h(
              'div',
              { className: 'cdx-modal-hd' },
              h(
                'div',
                { className: 'cdx-read-hd' },
                h('h3', { className: 'cdx-modal-title' }, reader.name),
                reader.path !== '' ? h('span', { className: 'cdx-read-sub', title: reader.path }, reader.path) : null,
              ),
              h(
                'div',
                { className: 'cdx-flags' },
                reader.content !== ''
                  ? h(
                      'button',
                      {
                        className: 'ds-btn ds-btn--sm ds-btn--ghost',
                        type: 'button',
                        onClick: () => setReader({ ...reader, raw: reader.raw !== true }),
                      },
                      reader.raw === true ? '渲染' : '原文',
                    )
                  : null,
                h(
                  'button',
                  { className: 'ds-btn ds-btn--sm', type: 'button', onClick: () => setReader(null) },
                  '关闭',
                ),
              ),
            ),
            doc !== null && doc.meta.length > 0
              ? h(
                  'div',
                  { className: 'cdx-meta' },
                  doc.meta.map((entry) =>
                    h(
                      'span',
                      { key: entry.key },
                      h('span', { className: 'cdx-meta-k' }, `${entry.key}: `),
                      h('span', { className: 'cdx-meta-v', title: entry.value }, entry.value),
                    ),
                  ),
                )
              : null,
            reader.loading === true
              ? h('p', { className: 'cdx-note' }, '读取中…')
              : reader.error !== null
                ? h('p', { className: 'cdx-error' }, reader.error)
                : reader.raw === true
                  ? h('pre', { className: 'cdx-modal-body' }, reader.content)
                  : h(
                      'div',
                      { className: 'cdx-read-grid' },
                      doc !== null && doc.outline.length > 0
                        ? h(
                            'nav',
                            { className: 'cdx-toc', 'aria-label': '目录' },
                            doc.outline
                              .filter((item) => item.level <= 3)
                              .map((item) =>
                                h(
                                  'button',
                                  {
                                    key: item.id,
                                    type: 'button',
                                    className: 'cdx-toc-item',
                                    'data-level': item.level,
                                    title: item.text,
                                    onClick: () => {
                                      const body = bodyRef.current
                                      const target = body?.querySelector(`[data-sec="${item.id}"]`)
                                      if (body && target) body.scrollTop = target.offsetTop - 8
                                    },
                                  },
                                  item.text,
                                ),
                              ),
                          )
                        : null,
                      h('div', { className: 'cdx-md', ref: bodyRef }, renderBlocks(doc?.blocks ?? [])),
                    ),
          ),
        ),
        document.body,
      )
    }

    function Switch({ checked, disabled, busy, label, onChange }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          className: 'ds-switch ds-switch--sm',
          'aria-checked': checked ? 'true' : 'false',
          'aria-label': label,
          title: label,
          disabled: disabled === true || busy === true,
          onClick: (event) => {
            event.preventDefault()
            event.stopPropagation()
            onChange(!checked)
          },
        },
        h('span', { className: 'ds-switch__thumb' }),
      )
    }

    /* ------------------------------------------------- 会话头「技能」弹窗 */
    const tokensOf = (chars) => (Number.isFinite(chars) ? Math.round(chars / 4) : 0)

    function SkillDock() {
      const [open, setOpen] = React.useState(false)
      const [data, setData] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [reader, setReader] = React.useState(null)
      const [anchor, setAnchor] = React.useState(null)
      const buttonRef = React.useRef(null)
      const cardRef = React.useRef(null)

      const toggle = async () => {
        if (open) {
          setOpen(false)
          return
        }
        const rect = buttonRef.current?.getBoundingClientRect()
        if (rect !== undefined)
          setAnchor({ top: rect.bottom + 8, right: Math.max(12, window.innerWidth - rect.right) })
        setOpen(true)
        try {
          setData(await call('/catalog'))
          setError(null)
        } catch (cause) {
          setError(cause.message ?? String(cause))
        }
      }

      React.useEffect(() => {
        if (!open) return
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        const onDown = (event) => {
          const target = event.target
          if (cardRef.current?.contains(target) === true || buttonRef.current?.contains(target) === true) return
          setOpen(false)
        }
        window.addEventListener('keydown', onKey)
        window.addEventListener('mousedown', onDown)
        return () => {
          window.removeEventListener('keydown', onKey)
          window.removeEventListener('mousedown', onDown)
        }
      }, [open])

      const openSkill = async (name, cwd) => {
        setReader({ name, loading: true, error: null, content: '', path: '', raw: false })
        try {
          const value = await call('/skill/read', cwd === undefined ? { name } : { name, cwd })
          setReader({ name, loading: false, error: null, content: value.content ?? '', path: value.path ?? '', raw: false })
        } catch (cause) {
          setReader({ name, loading: false, error: cause.message ?? String(cause), content: '', path: '', raw: false })
        }
      }

      const projects = data?.projects ?? []
      const projectCount = projects.reduce((n, project) => n + project.skills.length, 0)
      const totalTokens = projects.reduce(
        (sum, project) => sum + project.skills.reduce((inner, skill) => inner + tokensOf(skill.chars), 0),
        0,
      )

      const skillRow = (skill, cwd) =>
        h(
          'div',
          { key: `${cwd ?? ''}:${skill.name}`, className: 'cdx-dock-row', title: skill.path ?? skill.name },
          h('span', { className: 'cdx-dock-name' }, skill.name),
          h('span', { className: 'ds-badge' }, LEVEL_LABELS[skill.level] ?? skill.level),
          h('span', { className: 'cdx-dock-tok' }, `≈${tokensOf(skill.chars)} tok`),
          h(
            'button',
            {
              className: 'ds-btn ds-btn--sm ds-btn--ghost',
              type: 'button',
              title: `阅读 ${skill.name}`,
              onClick: () => void openSkill(skill.name, cwd),
            },
            '阅读',
          ),
        )

      const rows = projects.map((project) =>
        h(
          'div',
          { key: `pr:${project.root}` },
          h(
            'div',
            { className: 'cdx-dock-hd2', title: project.cwd ?? project.root },
            h('span', null, `项目 · ${project.root.split('/').pop() || project.root}`),
            h('span', { className: 'cdx-dock-n' }, `${project.skills.length}`),
          ),
          project.skills.length === 0
            ? h('p', { className: 'cdx-note' }, '这个项目没有项目 skill')
            : project.skills.map((skill) => skillRow(skill, project.cwd)),
        ),
      )

      return h(
        'div',
        { className: 'cdx-dock dsh-ds' },
        h(
          'button',
          {
            ref: buttonRef,
            className: 'ds-icon-btn ds-icon-btn--sm cdx-dock-trigger',
            type: 'button',
            title: '项目技能',
            'aria-label': '项目技能',
            'aria-expanded': open ? 'true' : 'false',
            onClick: () => void toggle(),
          },
          h(
            'svg',
            { width: 15, height: 15, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
            h('path', { d: 'M3 4.5h10M3 8h10M3 11.5h7', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', fill: 'none' }),
          ),
        ),
        open
          ? h(
              'div',
              {
                ref: cardRef,
                className: 'cdx-dock-pop dsh-ds',
                role: 'dialog',
                'aria-label': '项目技能',
                style: anchor === null ? undefined : { top: `${anchor.top}px`, right: `${anchor.right}px` },
              },
              h(
                'div',
                { className: 'cdx-dock-hd' },
                h('strong', null, '项目技能'),
                h(
                  'span',
                  { className: 'cdx-dock-sub' },
                  projects.length === 0 ? '没有打开的会话' : `${projectCount} 条 · 约 ${totalTokens} tok`,
                ),
              ),
              error !== null ? h('p', { className: 'cdx-note' }, `读取失败：${error}`) : null,
              h(
                'div',
                { className: 'cdx-dock-list' },
                projects.length === 0
                  ? h('p', { className: 'cdx-note' }, '项目 skill 跟着会话走：打开一个会话后这里列出它所在项目的 .dsh/skills 与 .agents/skills。')
                  : rows,
              ),
            )
          : null,
        h(SkillReaderModal, { reader, setReader }),
      )
    }

    /* -------------------------------------------------------------- 页面 */
    function SkillsPage() {
      const [catalog, setCatalog] = React.useState(null)
      const [loading, setLoading] = React.useState(true)
      const [error, setError] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      const [query, setQuery] = React.useState('')
      const [level, setLevel] = React.useState('all')
      const [busy, setBusy] = React.useState({})
      const [reader, setReader] = React.useState(null)
      const gate = React.useRef(0)

      const load = React.useCallback(async () => {
        const token = ++gate.current
        setLoading(true)
        try {
          const value = await call('/catalog')
          if (gate.current !== token) return
          setCatalog(value)
          setError(null)
        } catch (cause) {
          if (gate.current !== token) return
          setError(cause.message ?? String(cause))
        } finally {
          if (gate.current === token) setLoading(false)
        }
      }, [])

      React.useEffect(() => {
        void load()
        const onFocus = () => void load()
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [load])

      const mark = (key, value) => setBusy((prev) => ({ ...prev, [key]: value }))

      const openSkill = async (name, cwd) => {
        setReader({ name, loading: true, error: null, content: '', path: '', raw: false })
        try {
          const value = await call('/skill/read', cwd === undefined ? { name } : { name, cwd })
          setReader({ name, loading: false, error: null, content: value.content ?? '', path: value.path ?? '', raw: false })
        } catch (cause) {
          setReader({ name, loading: false, error: cause.message ?? String(cause), content: '', path: '', raw: false })
        }
      }

      const readButton = (name, cwd) =>
        h(
          'button',
          {
            className: 'ds-btn ds-btn--sm ds-btn--ghost',
            type: 'button',
            title: `阅读 ${name} 的 SKILL.md`,
            onClick: (event) => {
              event.preventDefault()
              event.stopPropagation()
              void openSkill(name, cwd)
            },
          },
          '阅读',
        )

      const toggleSkill = async (row, root, name, enabled) => {
        const key = `skill:${root}:${name}`
        if (busy[key] === true) return
        mark(key, true)
        try {
          await call('/skills/toggle', { root, name, enabled })
          await load()
        } catch (cause) {
          setError(cause.message ?? String(cause))
        } finally {
          mark(key, false)
        }
      }

      const togglePresetHide = async (name, visible) => {
        const key = `preset:${name}`
        if (busy[key] === true) return
        mark(key, true)
        try {
          await call('/preset-skills/toggle', { name, enabled: visible })
          setError(null)
          setNotice(
            visible ? '' : '已对 agent 隐藏（文件没动，扫描仍能扫到）；运行中的对话下一步生效',
          )
          await load()
        } catch (cause) {
          setError(cause.message ?? String(cause))
        } finally {
          mark(key, false)
        }
      }

      const togglePlugin = async (group, enabled) => {
        const key = `plugin:${group.provider}`
        if (busy[key] === true || group.entryId === undefined) return
        mark(key, true)
        try {
          const value = await call('/plugins/toggle', {
            provider: group.provider,
            entryId: group.entryId,
            moduleName: group.moduleName,
            enabled,
          })
          setError(null)
          setNotice(
            value?.pending === true
              ? '已写入 profile，重启 dsh 后生效（当前运行中的进程不会立即卸载它）'
              : '',
          )
          await load()
        } catch (cause) {
          setError(cause.message ?? String(cause))
        } finally {
          mark(key, false)
        }
      }

      const linkPlugin = async (provider, entryId) => {
        if (entryId === '') return
        try {
          await call('/plugins/link', { provider, entryId })
          await load()
        } catch (cause) {
          setError(cause.message ?? String(cause))
        }
      }

      /** 指定插件用：按与 provider 的相似度排序，只给前 40 个，避免 200+ 行的下拉。 */
      const pluginOptions = (provider) => {
        const tokens = new Set(
          String(provider ?? '')
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((token) => token.length >= 3),
        )
        const score = (plugin) => {
          const name = String(plugin.moduleName ?? '').toLowerCase()
          let hits = 0
          for (const token of tokens) if (name.includes(token)) hits += 1
          return hits
        }
        return [...(data.plugins ?? [])]
          .filter((plugin) => plugin.entryId !== undefined)
          .sort(
            (a, b) =>
              score(b) - score(a) ||
              String(a.moduleName ?? a.entryId).localeCompare(String(b.moduleName ?? b.entryId)),
          )
          .slice(0, 40)
      }

      const data = catalog ?? EMPTY_CATALOG
      const counts = data.skillsByLevel ?? EMPTY_CATALOG.skillsByLevel
      const keywords = query.trim().toLowerCase()
      const matchName = (name) => keywords === '' || String(name ?? '').toLowerCase().includes(keywords)
      const skills = data.skills ?? []

      const userEnabled = skills.filter((skill) => skill.level === 'user')
      const userDisabled = data.disabledSkills ?? []
      const presetSkills = skills.filter((skill) => skill.level === 'preset')
      const presetOrphans = (data.hiddenPresetSkills ?? [])
        .filter((row) => row.orphan === true)
        .filter((row) => matchName(row.name))
      const pluginGroups = data.pluginGroups ?? []
      const projects = data.projects ?? []
      // 待重启的记录：组还在时由组上的「待重启」标记表达；组已经消失（插件确实停了）
      // 时仍要留一行，否则没有入口再打开它。
      const groupProviders = new Set((data.pluginGroups ?? []).map((group) => group.provider))
      const disabledPlugins = (data.disabledPlugins ?? []).filter(
        (row) => row.pending !== true || !groupProviders.has(row.provider),
      )

      const userRows = [
        ...userEnabled
          .filter((skill) => matchName(skill.name))
          .map((skill) => ({ key: `u:${skill.root}:${skill.name}`, name: skill.name, root: skill.root ?? 'dsh', enabled: true, provider: skill.provider })),
        ...userDisabled
          .filter((row) => matchName(row.name))
          .map((row) => ({ key: `u:${row.root}:${row.name}`, name: row.name, root: row.root, enabled: false, provider: 'filesystem', orphan: row.orphan })),
      ]
      const shownPlugins = pluginGroups.filter(
        (group) => matchName(group.provider) || group.skills.some((skill) => matchName(skill.name)),
      )
      const shownDisabledPlugins = disabledPlugins.filter((row) => matchName(row.provider))
      const shownPresets = presetSkills.filter((skill) => matchName(skill.name))
      const presetRowCount = shownPresets.length + presetOrphans.length
      const hiddenPresetCount = presetSkills.filter((skill) => skill.hidden === true).length
      const shownProjects = projects.filter(
        (project) => matchName(project.root) || project.skills.some((skill) => matchName(skill.name)),
      )
      const projectSkillCount = shownProjects.reduce((total, project) => total + project.skills.length, 0)

      const total =
        userRows.length + shownPlugins.length + shownDisabledPlugins.length + presetRowCount + projectSkillCount
      const visible =
        level === 'all'
          ? total
          : level === 'user'
            ? userRows.length
            : level === 'plugin'
            ? shownPlugins.length + shownDisabledPlugins.length
              : level === 'preset'
                ? presetRowCount
                : projectSkillCount

      const setBudget = async (next) => {
        if (busy.budget === true) return
        mark('budget', true)
        try {
          const value = await call('/compaction', { tokens: next })
          setCatalog((prev) => ({ ...(prev ?? EMPTY_CATALOG), compaction: value.status }))
        } catch (cause) {
          setError(cause.message ?? String(cause))
        } finally {
          mark('budget', false)
        }
      }

      const compaction = data.compaction
      const counter =
        compaction === null || compaction === undefined
          ? null
          : h(
              'div',
              { className: 'cdx-counter', role: 'group', 'aria-label': '压缩阈值' },
              h(
                'button',
                {
                  type: 'button',
                  'aria-label': '下调压缩阈值',
                  disabled: busy.budget === true || compaction.tokens <= Math.ceil(compaction.minTokens / compaction.stepTokens),
                  onClick: () => void setBudget(compaction.tokens - 1),
                },
                '−',
              ),
              h(
                'span',
                { className: 'cdx-counter-val', title: `阈值 ${compaction.budgetTokens.toLocaleString()} token` },
                String(compaction.tokens),
                h('span', { className: 'cdx-counter-unit' }, '×10万'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  'aria-label': '上调压缩阈值',
                  disabled: busy.budget === true || compaction.tokens >= Math.floor(compaction.maxTokens / compaction.stepTokens),
                  onClick: () => void setBudget(compaction.tokens + 1),
                },
                '+',
              ),
            )

      const chips = h(
        'div',
        { className: 'cdx-chips', role: 'group', 'aria-label': '技能级别' },
        LEVEL_FILTERS.map(([id, text]) => {
          const n =
            id === 'all'
              ? counts.user + counts.plugin + counts.preset + projectSkillCount
              : id === 'plugin'
                ? counts.plugin
                : id === 'project'
                  ? projectSkillCount
                  : (counts[id] ?? 0)
          return h(
            'button',
            {
              key: id,
              type: 'button',
              className: 'ds-chip ds-chip--sm',
              'aria-selected': level === id ? 'true' : 'false',
              onClick: () => setLevel(id),
            },
            text,
            h('span', { className: 'cdx-chip-n' }, String(n)),
          )
        }),
      )

      const section = (key, label, count, children) =>
        children === null
          ? null
          : h(
              'div',
              { key, className: 'cdx-section', role: 'group', 'aria-label': label },
              h(
                'div',
                { className: 'cdx-section-hd' },
                h('strong', null, label),
                h('span', { className: 'cdx-section-n' }, `${count} 条`),
              ),
              children,
            )

      const userSection = section(
        'user',
        LEVEL_LABELS.user,
        userRows.length,
        userRows.length === 0
          ? null
          : userRows.map((row) =>
              h(
                'div',
                { key: row.key, className: 'cdx-row', 'data-off': row.enabled ? undefined : 'true', title: row.name },
                h('span', { className: 'cdx-name' }, row.name),
                h('span', { className: 'cdx-provider' }, row.root === 'agents' ? '~/.agents/skills' : '~/.dsh/skills'),
                row.orphan === true ? h('span', { className: 'cdx-scope' }, '目录里遗留') : null,
                h(
                  'span',
                  { className: 'cdx-flags' },
                  readButton(row.name),
                  h(
                    'span',
                    { className: 'cdx-flag', 'data-on': row.enabled ? 'true' : 'false' },
                    row.enabled ? '已启用' : '已关闭',
                  ),
                  h(Switch, {
                    checked: row.enabled,
                    busy: busy[`skill:${row.root}:${row.name}`] === true,
                    label: row.enabled ? `关闭 ${row.name}` : `启用 ${row.name}`,
                    onChange: (next) => void toggleSkill(row, row.root, row.name, next),
                  }),
                ),
              ),
            ),
      )

      const pluginSection = section(
        'plugin',
        LEVEL_LABELS.plugin,
        shownPlugins.length + shownDisabledPlugins.length,
        shownPlugins.length === 0 && shownDisabledPlugins.length === 0
          ? null
          : [
              ...shownPlugins.map((group) => {
                const readOnly = group.entryId === undefined || group.readOnlyReason !== undefined
                const why =
                  group.entryId === undefined
                    ? '找不到对应的插件行，无法启停'
                    : group.readOnlyReason !== undefined
                      ? `插件管理器不允许启停：${group.readOnlyReason}`
                      : group.provider
                return h(
                  'div',
                  { key: `p:${group.provider}` },
                  h(
                    'div',
                    { className: 'cdx-row', title: why },
                    h('span', { className: 'cdx-name' }, group.provider),
                    h('span', { className: 'cdx-provider' }, group.moduleName ?? 'plugin'),
                    h(
                      'span',
                      { className: 'cdx-flags' },
                      h('span', { className: 'cdx-flag', 'data-on': group.enabled === false ? 'false' : 'true' }, '插件'),
                      group.pendingDisable === true
                        ? h('span', { className: 'cdx-flag', 'data-on': 'false' }, '待重启')
                        : null,
                      group.entryId === undefined
                        ? h(
                            'select',
                            {
                              className: 'ds-select ds-select--sm cdx-fit-select',
                              'aria-label': `为 ${group.provider} 指定插件`,
                              title: why,
                              value: '',
                              onChange: (event) => void linkPlugin(group.provider, event.target.value),
                            },
                            h('option', { value: '' }, '指定插件…'),
                            pluginOptions(group.provider).map((plugin) =>
                              h(
                                'option',
                                { key: plugin.entryId, value: plugin.entryId },
                                `${plugin.moduleName ?? plugin.entryId}${plugin.enabled === false ? '（已关）' : ''}`,
                              ),
                            ),
                          )
                        : h(Switch, {
                            checked: group.enabled !== false,
                            disabled: readOnly,
                            busy: busy[`plugin:${group.provider}`] === true,
                            label: readOnly ? why : `关闭插件 ${group.provider}`,
                            onChange: (next) => void togglePlugin(group, next),
                          }),
                    ),
                  ),
                  group.skills.filter((skill) => matchName(skill.name)).map((skill) =>
                    h(
                      'div',
                      { key: `p:${group.provider}:${skill.name}`, className: 'cdx-row', title: skill.path ?? skill.name },
                      h('span', { className: 'cdx-name' }, `└ ${skill.name}`),
                      h(
                        'span',
                        { className: 'cdx-flags' },
                        readButton(skill.name),
                        h('span', { className: 'cdx-flag', 'data-on': skill.modelInvocable ? 'true' : 'false' }, '模型'),
                        h('span', { className: 'cdx-flag', 'data-on': skill.userInvocable ? 'true' : 'false' }, '用户'),
                      ),
                    ),
                  ),
                )
              }),
              ...shownDisabledPlugins.map((row) =>
                h(
                  'div',
                  { key: `pd:${row.provider}`, className: 'cdx-row', 'data-off': 'true', title: `已关闭：${row.moduleName ?? row.provider}` },
                  h('span', { className: 'cdx-name' }, row.provider),
                  h('span', { className: 'cdx-provider' }, row.moduleName ?? 'plugin'),
                  h(
                    'span',
                    { className: 'cdx-flags' },
                    h('span', { className: 'cdx-flag', 'data-on': 'false' }, '已关闭'),
                    h(Switch, {
                      checked: false,
                      busy: busy[`plugin:${row.provider}`] === true,
                      label: `启用插件 ${row.provider}`,
                      onChange: (next) =>
                        void togglePlugin(
                          { provider: row.provider, entryId: row.entryId, moduleName: row.moduleName },
                          next,
                        ),
                    }),
                  ),
                ),
              ),
            ],
      )

      const presetSection = section(
        'preset',
        LEVEL_LABELS.preset,
        presetRowCount,
        presetRowCount === 0
          ? null
          : [
              ...shownPresets.map((skill) => {
                const hidden = skill.hidden === true
                return h(
                  'div',
                  {
                    key: `x:${skill.name}`,
                    className: 'cdx-row',
                    'data-off': hidden ? 'true' : undefined,
                    title: skill.path ?? skill.name,
                  },
                  h('span', { className: 'cdx-name' }, skill.name),
                  h('span', { className: 'cdx-provider' }, skill.provider ?? '未知来源'),
                  h(
                    'span',
                    { className: 'cdx-flags' },
                    readButton(skill.name),
                    hidden ? h('span', { className: 'cdx-flag', 'data-on': 'false' }, '已隐藏') : null,
                    h(
                      'span',
                      { className: 'cdx-flag', 'data-on': hidden || !skill.modelInvocable ? 'false' : 'true' },
                      '模型',
                    ),
                    h('span', { className: 'cdx-flag', 'data-on': skill.userInvocable ? 'true' : 'false' }, '用户'),
                    h(Switch, {
                      checked: !hidden,
                      busy: busy[`preset:${skill.name}`] === true,
                      label: hidden ? `让 agent 重新看到 ${skill.name}` : `对 agent 隐藏 ${skill.name}`,
                      onChange: (next) => void togglePresetHide(skill.name, next),
                    }),
                  ),
                )
              }),
              ...presetOrphans.map((row) =>
                h(
                  'div',
                  { key: `ph:${row.name}`, className: 'cdx-row', 'data-off': 'true', title: `已隐藏：${row.name}` },
                  h('span', { className: 'cdx-name' }, row.name),
                  h('span', { className: 'cdx-provider' }, '预设级 · 已不在目录'),
                  h(
                    'span',
                    { className: 'cdx-flags' },
                    h('span', { className: 'cdx-flag', 'data-on': 'false' }, '已隐藏'),
                    h(Switch, {
                      checked: false,
                      busy: busy[`preset:${row.name}`] === true,
                      label: `让 agent 重新看到 ${row.name}`,
                      onChange: (next) => void togglePresetHide(row.name, next),
                    }),
                  ),
                ),
              ),
            ],
      )

      const projectSection = section(
        'project',
        LEVEL_LABELS.project ?? '项目级',
        projectSkillCount,
        shownProjects.length === 0
          ? null
          : shownProjects.map((project) =>
              h(
                'div',
                { key: `pr:${project.root}` },
                h(
                  'div',
                  { className: 'cdx-row', title: project.cwd ?? project.root },
                  h('span', { className: 'cdx-name' }, project.root),
                  h('span', { className: 'cdx-provider' }, `${project.skills.length} 条`),
                ),
                project.skills.length === 0
                  ? h('p', { className: 'cdx-note' }, '这个项目没有项目 skill（.dsh/skills / .agents/skills）')
                  : project.skills
                      .filter((skill) => matchName(skill.name))
                      .map((skill) =>
                        h(
                          'div',
                          { key: `pr:${project.root}:${skill.name}`, className: 'cdx-row', title: skill.path ?? skill.name },
                          h('span', { className: 'cdx-name' }, `└ ${skill.name}`),
                          h('span', { className: 'cdx-provider' }, skill.provider ?? 'filesystem'),
                          h('span', { className: 'cdx-flags' }, readButton(skill.name, project.cwd)),
                        ),
                      ),
              ),
            ),
      )

      const body = (() => {
        if (loading && catalog === null) {
          return h(
            'div',
            { className: 'cdx-list' },
            [0, 1, 2, 3, 4].map((index) => h('div', { key: index, className: 'cdx-skel' })),
          )
        }
        if (error !== null && catalog === null) {
          return h(
            'div',
            { className: 'cdx-empty' },
            h('p', { className: 'cdx-empty-text' }, `目录读取失败：${error}`),
            h('button', { className: 'ds-btn ds-btn--sm', type: 'button', onClick: () => void load() }, '重试'),
          )
        }
        if (visible === 0) {
          return h(
            'div',
            { className: 'cdx-empty' },
            h(
              'p',
              { className: 'cdx-empty-text' },
              keywords !== '' ? `没有匹配「${query.trim()}」的 skill` : '这一类级别下还没有 skill',
            ),
            h(
              'button',
              { className: 'ds-btn ds-btn--sm', type: 'button', onClick: () => { setLevel('all'); setQuery('') } },
              '清除筛选',
            ),
          )
        }
        return h(
          'div',
          { className: 'cdx-list', role: 'list' },
          level === 'all' || level === 'user' ? userSection : null,
          level === 'all' || level === 'plugin' ? pluginSection : null,
          level === 'all' || level === 'preset' ? presetSection : null,
          level === 'all' || level === 'project' ? projectSection : null,
        )
      })()

      return h(
        'div',
        { className: 'cdx-page dsh-ds' },
        h(
          'div',
          { className: 'cdx-head' },
          h(
            'div',
            { className: 'cdx-head-main' },
            h('h2', { className: 'cdx-title' }, '技能'),
            h(
              'p',
              { className: 'cdx-sub' },
              `用户 ${counts.user} · 插件 ${counts.plugin} · 预设 ${counts.preset}`,
              userDisabled.length > 0 ? ` · 已关 ${userDisabled.length}` : '',
              hiddenPresetCount > 0 ? ` · 隐藏 ${hiddenPresetCount}` : '',
              data.hiddenProject > 0 ? ` · 另有 ${data.hiddenProject} 条项目级未列出` : '',
              data.discoverComplete === false ? ' · 目录未读完，稍后自动重试' : '',
            ),
          ),
          counter,
        ),
        h(
          'div',
          { className: 'cdx-toolbar' },
          h(
            'div',
            { className: 'cdx-search' },
            h('input', {
              type: 'search',
              placeholder: '搜索 skill / 插件',
              'aria-label': '搜索 skill',
              value: query,
              onChange: (event) => setQuery(event.target.value),
            }),
            h('span', { className: 'cdx-search-meta' }, `${visible} 条`),
          ),
          chips,
        ),
        error !== null && catalog !== null
          ? h(
              'div',
              { className: 'cdx-error', role: 'alert' },
              h('span', null, error),
              h('button', { className: 'ds-btn ds-btn--sm', type: 'button', onClick: () => void load() }, '重试'),
            )
          : null,
        notice !== ''
          ? h(
              'p',
              { className: 'cdx-note', role: 'status' },
              notice,
              h(
                'button',
                { className: 'ds-btn ds-btn--sm ds-btn--ghost', type: 'button', style: { marginLeft: '8px' }, onClick: () => setNotice('') },
                '知道了',
              ),
            )
          : null,
        body,
        data.pluginsAvailable === false
          ? h('p', { className: 'cdx-note' }, `插件管理器不可见，插件开关只能看不能动${data.pluginsError ? `（${data.pluginsError}）` : ''}。`)
          : null,
        data.skillsAvailable === false
          ? h('p', { className: 'cdx-note' }, 'skill 服务不可见：当前 profile 没有挂 skill provider。')
          : null,
        data.presetMask?.degraded?.length > 0
          ? h('p', { className: 'cdx-note' }, `预设级遮罩降级：${data.presetMask.degraded.join('；')}`)
          : null,
        h(SkillReaderModal, { reader, setReader }),
      )
    }

    /* ------------------------------------------ 技能预设：新会话顶部下拉 */
    function SkillPresetHeroOption({ sessionId }) {
      const [data, setData] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [busy, setBusy] = React.useState(false)

      const load = React.useCallback(async () => {
        if (typeof sessionId !== 'string' || sessionId === '') return
        try {
          const value = await call(`/presets?sessionId=${encodeURIComponent(sessionId)}`)
          setData(value)
          setError(null)
        } catch (cause) {
          setError(cause.message ?? String(cause))
        }
      }, [sessionId])

      React.useEffect(() => {
        void load()
        const onFocus = () => void load()
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [load])

      if (typeof sessionId !== 'string' || sessionId === '') return null
      const presets = data?.presets ?? []
      const selected = data?.selected ?? ''
      const optionLabel = (preset) => {
        const total = (preset.keep ?? []).length
        const standard = Number.isFinite(preset.standardKeep) ? preset.standardKeep : total
        if (total === 0) return `${preset.name}（保留 0 · 全部隐藏）`
        return `${preset.name}（保留 ${total}${standard === 0 ? ' · 标准会话全隐藏' : standard === total ? '' : ` · 标准可见 ${standard}`}）`
      }

      const change = async (event) => {
        const next = typeof event.target.value === 'string' ? event.target.value : ''
        if (busy) return
        setBusy(true)
        try {
          await call('/session-preset', { sessionId, presetId: next })
          setData((prev) => (prev === null ? { presets, selected: next } : { ...prev, selected: next }))
          setError(null)
        } catch (cause) {
          setError(cause.message ?? String(cause))
        } finally {
          setBusy(false)
        }
      }

      return h(
        'span',
        {
          className: 'cdx-hero-preset dsh-ds',
          title: '技能预设只保留勾选的 skill；该会话其余 skill 都不在模型目录与 skill 工具里（文件仍在盘上，扫描能扫到）',
        },
        h('span', null, '技能预设'),
        h(
          'select',
          {
            className: 'ds-select ds-select--sm cdx-fit-select',
            'aria-label': '技能预设',
            value: selected,
            disabled: busy,
            onChange: (event) => void change(event),
          },
          h('option', { value: '' }, '不限制'),
          ...presets.map((preset) =>
            h('option', { key: preset.id, value: preset.id }, optionLabel(preset)),
          ),
        ),
        error !== null ? h('span', { className: 'cdx-preset-desc', title: error }, '读取失败') : null,
      )
    }

    /* -------------------------------------------------- 技能预设管理页 */
    function SkillPresetManagerPage() {
      const [skills, setSkills] = React.useState([])
      const [presets, setPresets] = React.useState([])
      const [loading, setLoading] = React.useState(true)
      const [error, setError] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      const [draft, setDraft] = React.useState(null)
      const [query, setQuery] = React.useState('')
      const [busy, setBusy] = React.useState(false)

      const load = React.useCallback(async () => {
        setLoading(true)
        try {
          const [catalog, list] = await Promise.all([call('/catalog'), call('/presets')])
          setSkills((catalog?.skills ?? []).filter((skill) => skill.level !== 'project'))
          setPresets(list?.presets ?? [])
          setError(null)
        } catch (cause) {
          setError(cause.message ?? String(cause))
        } finally {
          setLoading(false)
        }
      }, [])

      React.useEffect(() => {
        void load()
        const onFocus = () => void load()
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [load])

      const openNew = () => {
        setDraft({ id: '', name: '', description: '', keep: [] })
        setQuery('')
        setError(null)
        setNotice('')
      }
      const openEdit = (preset) => {
        setDraft({
          id: preset.id,
          name: preset.name,
          description: preset.description ?? '',
          keep: [...(preset.keep ?? preset.hidden ?? [])],
        })
        setQuery('')
        setError(null)
        setNotice('')
      }
      const toggleKeep = (name) => {
        setDraft((prev) => {
          if (prev === null) return prev
          const keep = prev.keep.includes(name)
            ? prev.keep.filter((item) => item !== name)
            : [...prev.keep, name]
          return { ...prev, keep }
        })
      }
      const save = async () => {
        if (draft === null || busy) return
        if (draft.name.trim() === '') {
          setError('预设名称不能为空')
          return
        }
        setBusy(true)
        try {
          await call('/presets/save', {
            id: draft.id,
            name: draft.name,
            description: draft.description,
            keep: draft.keep,
          })
          setDraft(null)
          setError(null)
          setNotice(`已保存技能预设「${draft.name.trim()}」`)
          await load()
        } catch (cause) {
          setError(cause.message ?? String(cause))
        } finally {
          setBusy(false)
        }
      }
      const remove = async (preset) => {
        if (busy) return
        if (
          typeof window !== 'undefined' &&
          typeof window.confirm === 'function' &&
          !window.confirm(`删除技能预设「${preset.name}」？`)
        )
          return
        setBusy(true)
        try {
          await call('/presets/delete', { id: preset.id })
          setError(null)
          setNotice(`已删除技能预设「${preset.name}」`)
          if (draft?.id === preset.id) setDraft(null)
          await load()
        } catch (cause) {
          setError(cause.message ?? String(cause))
        } finally {
          setBusy(false)
        }
      }

      const keywords = query.trim().toLowerCase()
      const pickable = skills.filter(
        (skill) => keywords === '' || skill.name.toLowerCase().includes(keywords),
      )
      const skillByName = new Map(skills.map((skill) => [skill.name, skill]))
      const standardCountOf = (hidden) =>
        (hidden ?? []).filter((name) => {
          const skill = skillByName.get(name)
          return skill !== undefined && isStandardVisible(skill)
        }).length
      const pickableStandard = pickable.filter(isStandardVisible)
      const pickableScoped = pickable.filter((skill) => !isStandardVisible(skill))
      const pickRow = (skill) =>
        h(
          'label',
          {
            key: skill.name,
            className: 'ds-checkbox cdx-check-row',
            title:
              (skill.path ?? skill.name) +
              (Array.isArray(skill.scopes) && skill.scopes.length > 0
                ? ` · scopes: ${skill.scopes.join(', ')}`
                : ''),
          },
          h('input', {
            type: 'checkbox',
            className: 'ds-checkbox__input',
            checked: draft !== null && draft.keep.includes(skill.name),
            onChange: () => toggleKeep(skill.name),
          }),
          h('span', { className: 'ds-checkbox__box', 'aria-hidden': 'true' }),
          h('span', { className: 'cdx-name' }, skill.name),
          h('span', { className: 'ds-badge' }, LEVEL_LABELS[skill.level] ?? '其他'),
          isStandardVisible(skill)
            ? null
            : h('span', { className: 'ds-badge ds-badge--warn' }, '非标准'),
        )
      const editor =
        draft === null
          ? null
          : h(
              'div',
              { className: 'ds-card cdx-panel' },
              h(
                'label',
                { className: 'ds-field cdx-field' },
                h('span', { className: 'ds-field__label' }, '名称'),
                h('input', {
                  className: 'ds-input',
                  type: 'text',
                  value: draft.name,
                  maxLength: 120,
                  placeholder: '例如：精简模式 / 研究模式',
                  onChange: (event) =>
                    setDraft((prev) => (prev === null ? prev : { ...prev, name: event.target.value })),
                }),
              ),
              h(
                'label',
                { className: 'ds-field cdx-field' },
                h('span', { className: 'ds-field__label' }, '说明（可选）'),
                h('input', {
                  className: 'ds-input',
                  type: 'text',
                  value: draft.description,
                  maxLength: 500,
                  placeholder: '这个预设给什么场景用',
                  onChange: (event) =>
                    setDraft((prev) =>
                      prev === null ? prev : { ...prev, description: event.target.value },
                    ),
                }),
              ),
              h(
                'div',
                { className: 'ds-field cdx-field' },
                h(
                  'span',
                  { className: 'ds-field__label' },
                  `要保留的 skill（已选 ${draft.keep.length} 条 · 标准会话可见 ${standardCountOf(draft.keep)} 条）`,
                ),
                h(
                  'span',
                  { className: 'ds-field__hint' },
                  '勾选的名字会被保留；没有勾选的（用户级 / 插件级 / 预设级 / 项目级）都会从该会话 agent 的目录和 skill 工具里隐藏（软隐藏，文件不动）。标了「非标准」的 skill 在标准模式会话里本来就看不到。',
                ),
                h('input', {
                  className: 'ds-input ds-input--sm',
                  type: 'search',
                  value: query,
                  placeholder: '筛选 skill…',
                  'aria-label': '筛选 skill',
                  onChange: (event) => setQuery(event.target.value),
                }),
                h(
                  'div',
                  { className: 'cdx-pick-list' },
                  pickable.length === 0
                    ? h('p', { className: 'cdx-note' }, '没有匹配的 skill')
                    : [
                        pickableStandard.length === 0
                          ? null
                          : h(
                              'div',
                              { key: 'standard', className: 'cdx-pick-group' },
                              h(
                                'span',
                                { className: 'cdx-pick-hd' },
                                `标准会话可见 · ${pickableStandard.length}`,
                              ),
                              pickableStandard.map((skill) => pickRow(skill)),
                            ),
                        pickableScoped.length === 0
                          ? null
                          : h(
                              'div',
                              { key: 'scoped', className: 'cdx-pick-group' },
                              h(
                                'span',
                                { className: 'cdx-pick-hd' },
                                `只在特定会话 preset 可见 · ${pickableScoped.length}`,
                              ),
                              h(
                                'p',
                                { className: 'cdx-pick-note' },
                                '这些 skill 在标准模式会话里本来就看不到；勾选它们只会在能看到这些 skill 的会话（例如 archify-projects）里保留它们。',
                              ),
                              pickableScoped.map((skill) => pickRow(skill)),
                            ),
                      ],
                ),
              ),
              h(
                'div',
                { className: 'cdx-panel-foot' },
                h(
                  'button',
                  {
                    className: 'ds-btn ds-btn--sm ds-btn--ghost',
                    type: 'button',
                    disabled: busy,
                    onClick: () => setDraft(null),
                  },
                  '取消',
                ),
                h(
                  'button',
                  {
                    className: 'ds-btn ds-btn--sm ds-btn--primary',
                    type: 'button',
                    disabled: busy,
                    onClick: () => void save(),
                  },
                  busy ? '保存中…' : '保存',
                ),
              ),
            )

      return h(
        'div',
        { className: 'cdx-page dsh-ds' },
        h(
          'div',
          { className: 'cdx-head' },
          h(
            'div',
            { className: 'cdx-head-main' },
            h('h2', { className: 'cdx-title' }, '技能预设'),
            h(
              'p',
              { className: 'cdx-sub' },
              '预设只限制 skill：新建会话时在顶部选一个，会话里只保留预设勾选的 skill；其余 skill 不会出现在该会话 agent 的 skill 目录和 skill 工具里（软隐藏，文件仍在盘上可扫描）。',
            ),
          ),
          draft === null
            ? h(
                'button',
                { className: 'ds-btn ds-btn--sm ds-btn--primary', type: 'button', onClick: openNew },
                '新建预设',
              )
            : null,
        ),
        error !== null
          ? h(
              'div',
              { className: 'cdx-error', role: 'alert' },
              h('span', null, error),
              h(
                'button',
                { className: 'ds-btn ds-btn--sm ds-btn--ghost', type: 'button', onClick: () => setError(null) },
                '知道了',
              ),
            )
          : null,
        notice !== ''
          ? h(
              'p',
              { className: 'cdx-note', role: 'status' },
              notice,
              h(
                'button',
                {
                  className: 'ds-btn ds-btn--sm ds-btn--ghost',
                  type: 'button',
                  style: { marginLeft: '8px' },
                  onClick: () => setNotice(''),
                },
                '知道了',
              ),
            )
          : null,
        editor,
        loading && presets.length === 0
          ? h('div', { className: 'cdx-empty' }, h('p', { className: 'cdx-empty-text' }, '读取中…'))
          : presets.length === 0
            ? h(
                'div',
                { className: 'cdx-empty' },
                h('p', { className: 'cdx-empty-text' }, '还没有技能预设。点「新建预设」创建第一个。'),
              )
            : h(
                'div',
                { className: 'ds-list cdx-preset-list', role: 'list' },
                presets.map((preset) => {
                  const keep = preset.keep ?? preset.hidden ?? []
                  const total = keep.length
                  const standard = standardCountOf(keep)
                  return h(
                    'div',
                    { key: preset.id, className: 'ds-list__item cdx-preset-item', role: 'listitem', title: preset.id },
                    h(
                      'div',
                      { className: 'cdx-preset-info' },
                      h(
                        'div',
                        { className: 'cdx-preset-title' },
                        h('span', { className: 'cdx-preset-name' }, preset.name),
                        h('span', { className: 'ds-badge' }, `保留 ${total}`),
                        standard === 0
                          ? h(
                              'span',
                              {
                                className: 'ds-badge ds-badge--warn',
                                title: '标准模式会话里，这个预设会把所有 skill 都隐藏（保留名单里没有标准可见的 skill）',
                              },
                              '标准会话全隐藏',
                            )
                          : null,
                        standard > 0 && standard < total
                          ? h('span', { className: 'ds-badge' }, `标准可见 ${standard}`)
                          : null,
                      ),
                      preset.description !== undefined && preset.description !== ''
                        ? h('span', { className: 'cdx-preset-desc' }, preset.description)
                        : null,
                      total > 0
                        ? h(
                            'p',
                            { className: 'cdx-preset-hidden' },
                            `保留：${keep.join('、')}`,
                          )
                        : h('p', { className: 'cdx-preset-hidden' }, '不保留任何 skill：会话里的 skill 会全部被隐藏'),
                    ),
                    h(
                      'div',
                      { className: 'cdx-preset-actions' },
                      h(
                        'button',
                        { className: 'ds-btn ds-btn--sm', type: 'button', onClick: () => openEdit(preset) },
                        '编辑',
                      ),
                      h(
                        'button',
                        { className: 'ds-btn ds-btn--sm ds-btn--danger', type: 'button', onClick: () => void remove(preset) },
                        '删除',
                      ),
                    ),
                  )
                }),
              ),
      )
    }

    /* ------------------------------------------------------------ 注册 */
    return {
      inject: ['slots'],
      apply(ctx) {
        ensureStyles()
        // 新会话 hero 行：技能预设下拉（只限制 skill；选了之后写 session → preset）
        ctx.slots.inject('conversation.hero.options', () =>
          ctx.slots.register(
            {
              name: 'conversation.hero.options',
              id: 'context-domains.skill-preset',
              order: 20,
            },
            SkillPresetHeroOption,
          ),
        )
        // 会话头右侧：技能弹窗（列表 + token 估算 + 阅读）
        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register(
            {
              name: 'conversation.session.header.utilities',
              id: 'context-domains.skill-dock',
              // 会话面板的折叠按钮 order 是 -10，这里再往前一格，排在它左边
              order: -20,
            },
            SkillDock,
          ),
        )
        // 驾驶舱页面：与 Horon 配置页、凭证库页一致，未装 dsh-cockpit 时注册休眠。
        ctx.slots.inject('cockpit.page', () =>
          ctx.slots.register(
            {
              name: 'cockpit.page',
              key: 'context-domains',
              order: 35,
              label: () => '技能',
            },
            SkillsPage,
          ),
        )
        // 驾驶舱页面：技能预设管理（新建 / 编辑 / 删除，只限制 skill）
        ctx.slots.inject('cockpit.page', () =>
          ctx.slots.register(
            {
              name: 'cockpit.page',
              key: 'context-domains-presets',
              order: 36,
              label: () => '技能预设',
            },
            SkillPresetManagerPage,
          ),
        )
      },
    }
  },
})
