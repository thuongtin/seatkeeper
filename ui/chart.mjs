import { h, s } from './dom.mjs'
import { clock, percent, shortDate, timeOfDay } from './format.mjs'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const RANGE = { five_hour: DAY, default: 14 * DAY }
const HEIGHT = 168
const M = { top: 14, right: 14, bottom: 24, left: 38 }

/**
 * History of one limit window. The line is flat between two readings because nothing is known there
 * except that usage did not fall. The shaded area is the 80% forecast range.
 */
export function historyChart({ label, cycles, window: id }, current, { width, now, slot }) {
  const from = now - (RANGE[id] ?? RANGE.default)
  const shown = cycles
    .map((cycle) => ({ ...cycle, samples: cycle.samples.filter((sample) => sample.at >= from) }))
    .filter((cycle) => cycle.samples.length)
  const readings = shown.flatMap((cycle) => cycle.samples)
  if (!readings.length) return h('figure.chart', null, h('figcaption', null, label), h('p.quiet', null, 'No readings in this period.'))

  const start = Math.max(from, readings[0].at - (now - readings[0].at) * 0.04)
  const end = Math.max(now, current?.resetsAt ?? 0)
  const x = (at) => M.left + ((at - start) / (end - start)) * (width - M.left - M.right)
  const y = (used) => M.top + (1 - used) * (HEIGHT - M.top - M.bottom)
  const at = (time, used) => `${x(time).toFixed(1)},${y(used).toFixed(1)}`

  const svg = s('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, width, height: HEIGHT, tabindex: 0, role: 'img', 'data-key': `chart-${id}`,
    'aria-label': `${label} usage: ${readings.length} readings, latest ${percent(readings.at(-1).used)}. Use the arrow keys to step through them.` })
  for (const value of [0, 0.5]) {
    svg.append(s('line.grid', { x1: M.left, x2: width - M.right, y1: y(value), y2: y(value) }), axis(value))
  }
  svg.append(s('line.limit', { x1: M.left, x2: width - M.right, y1: y(1), y2: y(1) }), axis(1))
  function axis(value) {
    return s('text.axis', { x: M.left - 6, y: y(value), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, percent(value))
  }
  for (const tick of timeTicks(start, end, Math.max(2, Math.floor(width / 62)))) {
    svg.append(s('text.axis', { x: x(tick.at), y: HEIGHT - 6, 'text-anchor': 'middle' }, tick.text))
  }

  const colour = `slot-${slot}`
  const fan = current?.forecast.fan
  if (fan) {
    const upper = fan.map((p) => at(p.at, p.high))
    const lower = fan.map((p) => at(p.at, p.low)).reverse()
    svg.append(
      s(`path.fan.${colour}`, { d: `M${[...upper, ...lower].join('L')}Z` }),
      s(`path.expected.${colour}`, { d: `M${fan.map((p) => at(p.at, p.expected)).join('L')}` }))
  }
  shown.forEach((cycle, i) => {
    const last = cycle.samples.at(-1)
    const stop = Math.min(cycle.resetsAt ?? last.at, i === shown.length - 1 ? now : shown[i + 1].samples[0].at)
    let d = `M${at(cycle.samples[0].at, cycle.samples[0].used)}`
    for (let j = 1; j < cycle.samples.length; j++) d += `H${x(cycle.samples[j].at).toFixed(1)}V${y(cycle.samples[j].used).toFixed(1)}`
    svg.append(s(`path.line.${colour}`, { d }))
    if (stop > last.at) svg.append(s(`path.line.held.${colour}`, { d: `M${at(last.at, last.used)}H${x(stop).toFixed(1)}` }))
    if (cycle.resetsAt && cycle.resetsAt > start && cycle.resetsAt <= end) {
      svg.append(s('line.reset', { x1: x(cycle.resetsAt), x2: x(cycle.resetsAt), y1: y(1), y2: y(0) }))
    }
  })
  const newest = readings.at(-1)
  svg.append(
    s('line.now', { x1: x(now), x2: x(now), y1: y(1), y2: y(0) }),
    s(`circle.dot.${colour}`, { cx: x(newest.at), cy: y(newest.used), r: 4.5 }))

  const cross = s('g.cross', { visibility: 'hidden' }, s('line', { y1: y(1), y2: y(0) }), s(`circle.dot.${colour}`, { r: 4.5 }))
  const tip = h('div.tip', { hidden: true })
  svg.append(cross)
  let picked = readings.length - 1
  const pick = (index) => {
    picked = Math.min(readings.length - 1, Math.max(0, index))
    const sample = readings[picked]
    const px = x(sample.at)
    cross.setAttribute('visibility', 'visible')
    cross.firstChild.setAttribute('x1', px)
    cross.firstChild.setAttribute('x2', px)
    cross.lastChild.setAttribute('cx', px)
    cross.lastChild.setAttribute('cy', y(sample.used))
    tip.hidden = false
    tip.replaceChildren(h('strong', null, percent(sample.used)), ` ${clock(sample.at, now)}`)
    tip.style.left = `${Math.min(width - 70, Math.max(70, px))}px`
  }
  const leave = () => {
    cross.setAttribute('visibility', 'hidden')
    tip.hidden = true
  }
  svg.addEventListener('pointermove', (event) => {
    const px = event.clientX - svg.getBoundingClientRect().left
    let best = 0
    readings.forEach((sample, i) => {
      if (Math.abs(x(sample.at) - px) < Math.abs(x(readings[best].at) - px)) best = i
    })
    pick(best)
  })
  svg.addEventListener('pointerleave', leave)
  svg.addEventListener('focus', () => svg.matches(':focus-visible') && pick(picked))
  svg.addEventListener('blur', leave)
  svg.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step) return
    event.preventDefault()
    pick(picked + step)
  })

  return h('figure.chart', null,
    h('figcaption', null, label, h('small', null, fan ? 'shaded: 80% forecast range' : 'readings only')),
    h('div.plot', null, svg, tip),
    h('details', null, h('summary', null, `${readings.length} readings as a table`),
      h('table', null, h('thead', null, h('tr', null, h('th', null, 'Read at'), h('th', null, 'Used'), h('th', null, 'Window resets'))),
        h('tbody', null, shown.flatMap((cycle) => cycle.samples.map((sample) =>
          h('tr', null, h('td', null, clock(sample.at, now)), h('td', null, percent(sample.used)), h('td', null, cycle.resetsAt ? clock(cycle.resetsAt, now) : 'unknown')))).reverse()))))
}

/** Round local times: hours inside two days, otherwise dates. */
function timeTicks(start, end, most) {
  const days = end - start > 2 * DAY
  const options = days ? [1, 2, 3, 7].map((n) => n * DAY) : [1, 2, 3, 6, 12].map((n) => n * HOUR)
  const step = options.find((size) => (end - start) / size <= most) ?? options.at(-1)
  const first = new Date(start)
  first.setHours(0, 0, 0, 0)
  const ticks = []
  for (let i = 0; ; i++) {
    const day = new Date(first)
    if (days) day.setDate(day.getDate() + (i * step) / DAY)
    else day.setHours(day.getHours() + (i * step) / HOUR)
    if (day > end) return ticks
    if (day - start > (end - start) * 0.03 && end - day > (end - start) * 0.03) ticks.push({ at: +day, text: days ? shortDate(day) : timeOfDay(day) })
  }
}
