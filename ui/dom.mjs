const SVG = 'http://www.w3.org/2000/svg'

/** h('button.primary', { onclick }, 'Save'): text is always set as text, never as markup. */
export function h(selector, props, ...children) {
  const [tag, ...classes] = selector.split('.')
  return fill(document.createElement(tag || 'div'), classes, props, children)
}

export function s(selector, props, ...children) {
  const [tag, ...classes] = selector.split('.')
  return fill(document.createElementNS(SVG, tag), classes, props, children)
}

function fill(node, classes, props, children) {
  if (classes.length) node.setAttribute('class', classes.join(' '))
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else if (key === 'style') for (const [name, v] of Object.entries(value)) node.style.setProperty(name, v)
    else if (key === 'value') node.value = value
    else node.setAttribute(key, value === true ? '' : value)
  }
  node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false))
  return node
}

/** Swaps the content while keeping keyboard focus on the same control. */
export function render(root, ...children) {
  const key = document.activeElement?.closest?.('[data-key]')?.dataset.key
  const scroll = document.scrollingElement?.scrollTop
  root.replaceChildren(...children.flat(Infinity).filter(Boolean))
  if (key && root.contains(document.activeElement) === false) {
    // A button that is gone, such as one that did its job, hands focus to the tab it was in.
    const next = root.querySelector(`[data-key="${CSS.escape(key)}"]`) ?? root.querySelector('[role=tab][aria-selected=true]')
    next?.focus({ preventScroll: true })
  }
  if (scroll !== undefined) document.scrollingElement.scrollTop = scroll
}
