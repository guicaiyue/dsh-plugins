// Minimal DOM builder used by the console page. No framework, no build step:
// the page source in this directory is what the plugin serves, so future
// panels/actions are a matter of editing these files.

export function h(tag, props, ...children) {
  const el = document.createElement(tag)
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue
      if (key === 'class') el.className = value
      else if (key === 'text') el.textContent = value
      else if (key === 'dataset' && typeof value === 'object') Object.assign(el.dataset, value)
      else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value)
      else if (/^on[A-Z]/.test(key) && typeof value === 'function')
        el.addEventListener(key.slice(2).toLowerCase(), value)
      else if (value === true) el.setAttribute(key, '')
      else el.setAttribute(key, String(value))
    }
  }
  append(el, children)
  return el
}

export function append(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    if (Array.isArray(child)) append(parent, child)
    else if (child instanceof Node) parent.append(child)
    else parent.append(document.createTextNode(String(child)))
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild)
  return el
}
