import { h } from './dom.mjs'

/**
 * Tabs that keep their place across redraws. `redraw` draws the page again. The returned function
 * takes `{ id, label, alerts, content }` per tab, where `content` is a function so that only the
 * chosen tab is built.
 */
export function createTabs(label, redraw) {
  let chosen = null

  function show(id) {
    if (id !== chosen) {
      chosen = id
      redraw()
      document.scrollingElement.scrollTop = 0
    }
    document.getElementById(`tab-${id}`)?.focus({ preventScroll: true })
  }

  function tabs(items) {
    const current = items.find((item) => item.id === chosen) ?? items[0]
    chosen = current.id
    const at = items.indexOf(current)
    const move = (event) => {
      const next = { ArrowRight: (at + 1) % items.length, ArrowLeft: (at + items.length - 1) % items.length, Home: 0, End: items.length - 1 }[event.key]
      if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      show(items[next].id)
    }
    return [
      h('div.tabs', { role: 'tablist', 'aria-label': label, onkeydown: move }, items.map((item) =>
        h('button.tab', {
          id: `tab-${item.id}`, role: 'tab', type: 'button', 'data-key': `tab-${item.id}`,
          'aria-selected': String(item === current), 'aria-controls': 'tabpanel', tabindex: item === current ? 0 : -1,
          onclick: () => show(item.id)
        }, item.label, item.alerts > 0 && h('span.badge', { 'aria-label': `, ${item.alerts} to fix` }, item.alerts)))),
      h('div.tabpanel', { id: 'tabpanel', role: 'tabpanel', 'aria-labelledby': `tab-${current.id}` }, current.content())
    ]
  }

  return Object.assign(tabs, { show })
}
