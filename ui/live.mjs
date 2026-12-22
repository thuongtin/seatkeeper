import { onChange, request } from './bridge.mjs'
import { cta, onRest } from './cta.mjs'
import { h, render } from './dom.mjs'
import { ago, brief, duration } from './format.mjs'

const POLL = 15_000
const TICK = 10_000

/** Texts that depend on the clock are updated in place, so the page is only redrawn for news. */
export const until = (at, now) => h('time', { 'data-until': at }, duration(at - now))
export const untilBrief = (at, now) => h('time', { 'data-until': at, 'data-brief': true }, brief(at - now))
export const since = (at, now) => h('time', { 'data-since': at }, ago(at, now))

function tickClocks() {
  const now = Date.now()
  for (const node of document.querySelectorAll('[data-until]')) {
    node.textContent = ('brief' in node.dataset ? brief : duration)(Math.max(0, node.dataset.until - now))
  }
  for (const node of document.querySelectorAll('[data-since]')) node.textContent = ago(Number(node.dataset.since), now)
}

/**
 * Keeps `root` showing the latest snapshot. `view(snapshot)` returns its content and `after(snapshot)`
 * runs once that is on the page.
 */
export function live(root, view, after = () => {}) {
  let drawn = ''
  let latest = null
  let running = false
  let again = false

  function draw() {
    if (!latest) return
    render(root, view(latest))
    after(latest)
  }

  async function refresh() {
    if (running) {
      again = true
      return
    }
    running = true
    try {
      const snapshot = await request('snapshot')
      const text = JSON.stringify({ ...snapshot, now: 0 })
      latest = snapshot
      if (text !== drawn) {
        drawn = text
        draw()
      }
    } catch (error) {
      if (!latest) {
        render(root, h('div.empty', { role: 'alert' }, h('h2', null, 'Seatkeeper is not answering'), h('p', null, error?.message ?? 'Unknown error'),
          cta({ key: 'retry', tone: 'fix', icon: 'restart', label: 'Try again', onclick: refresh })))
      }
    } finally {
      running = false
      if (again) {
        again = false
        refresh()
      }
    }
  }

  onChange(refresh)
  onRest(draw)
  setInterval(() => document.hidden || refresh(), POLL)
  setInterval(tickClocks, TICK)
  document.addEventListener('visibilitychange', () => document.hidden || refresh())
  document.body.classList.add('intro')
  setTimeout(() => document.body.classList.remove('intro'), 1500)
  refresh()
  return { draw, refresh }
}
