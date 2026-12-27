// Fixture: imperative DOM style writes and innerHTML style attributes.
export function paint(el: HTMLElement, dynamic: string) {
  el.style.color = '#123456'
  el.style.fontSize = '15px'
  el.style.backgroundColor = dynamic
  el.style['borderRadius'] = '8px'
  el.style.setProperty('color', 'rgb(10, 20, 30)')
  el.style.setProperty('--text', '#fff')
  el.setAttribute('fill', '#00ff00')
  el.setAttribute('font-size', '15px')
  el.setAttribute('style', 'color: #abcdef; background: #111')
  el.setAttribute('data-x', '#fff')
  const box = el
  box.innerHTML = `<i style="color: #ffffff; font-size: 13px">x</i>`
  const html = `<b style="color: ${dynamic}; font-size: 13px">${dynamic}</b>`
  box.innerHTML = html
}
