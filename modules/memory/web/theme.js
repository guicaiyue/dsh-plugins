// Design + dark/light for the console page.
//
// Design (stone / mist / paper) follows the design system's own contract:
// html[data-ds-design] and localStorage['dsh-design-system:design'].
// Dark mode uses the design system's body[data-ds-dark-theme] attribute; it
// defaults to the OS preference and the top-bar toggle remembers the choice.

const DESIGN_KEY = 'dsh-design-system:design'
const DARK_KEY = 'horon:theme'
const DESIGNS = ['stone', 'mist', 'paper']

export function initTheme() {
  const html = document.documentElement

  let design = 'stone'
  try {
    const saved = localStorage.getItem(DESIGN_KEY)
    if (DESIGNS.includes(saved)) design = saved
  } catch {
    // Sandboxed frames can block localStorage; keep the default design.
  }
  html.dataset.dsDesign = design

  let dark = matchMedia('(prefers-color-scheme: dark)').matches
  try {
    const saved = localStorage.getItem(DARK_KEY)
    if (saved === 'dark') dark = true
    else if (saved === 'light') dark = false
  } catch {
    // ignore
  }

  const apply = () => document.body.toggleAttribute('data-ds-dark-theme', dark)
  apply()

  return {
    get: () => (dark ? 'dark' : 'light'),
    toggle() {
      dark = !dark
      apply()
      try {
        localStorage.setItem(DARK_KEY, dark ? 'dark' : 'light')
      } catch {
        // ignore
      }
      return dark ? 'dark' : 'light'
    },
  }
}
