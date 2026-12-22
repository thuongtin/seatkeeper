import { h, s } from './dom.mjs'
import { duration, LEVELS, percent } from './format.mjs'

const CX = 80
const CY = 92
const R = 66
/** The needle sweeps 100 degrees, like the level meters on a studio desk. */
const SWEEP = 100

const point = (value, radius) => {
  const angle = ((value - 0.5) * SWEEP * Math.PI) / 180
  return [CX + radius * Math.sin(angle), CY - radius * Math.cos(angle)].map((n) => n.toFixed(2))
}

const arc = (from, to, radius) => `M${point(from, radius)}A${radius} ${radius} 0 0 1 ${point(to, radius)}`

const HATCH = () =>
  s('defs', null,
    s('pattern', { id: 'hatch', width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
      s('line.hatch-line', { x1: 0, y1: 0, x2: 0, y2: 5 })))

export function describe(window, now) {
  if (window.state === 'missing') return `${window.label} limit: Claude does not report one for this account`
  if (window.state === 'reset') return `${window.label} limit: reset, not read since`
  const least = window.state === 'stale' ? 'at least ' : ''
  const resets = window.resetsAt ? `, resets in ${duration(window.resetsAt - now)}` : ''
  return `${window.label} limit: ${least}${percent(window.used)} used${resets}`
}

/** An analogue meter: needle = used, inner band = where the forecast expects it at the reset. */
export function needleMeter(window, now) {
  const { used, state } = window
  const ticks = Array.from({ length: 11 }, (_, i) => {
    const major = i % 5 === 0
    const [x1, y1] = point(i / 10, R - (major ? 9 : 5))
    const [x2, y2] = point(i / 10, R)
    return s('line', { class: major ? 'tick major' : 'tick', x1, y1, x2, y2 })
  })
  const labels = [0, 50, 100].map((value) => {
    const [x, y] = point(value / 100, R + 9)
    return s('text.tick-label', { x, y, 'text-anchor': 'middle', 'dominant-baseline': 'middle' }, String(value))
  })
  const range = window.forecast?.atReset
  const degrees = ((used ?? 0) - 0.5) * SWEEP
  return s('svg.needle-meter', { viewBox: '10 10 140 73', role: 'img', 'aria-label': describe(window, now) },
    HATCH(),
    s('path.scale', { d: arc(0, 1, R) }),
    s('path.redline', { d: arc(0.9, 1, R - 2.5) }),
    state === 'stale' && s('path.unknown', { d: arc(used, 1, R - 5) }),
    ticks,
    labels,
    range && s('path.range', { d: arc(range.low, Math.max(range.high, range.low + 0.012), R - 13) }),
    state !== 'reset' && state !== 'missing' &&
      s('g.needle', { style: { '--turn': `${degrees}deg` } },
        s('path', { d: `M${CX - 1.6} ${CY}L${CX - 0.5} ${CY - R + 3}h1L${CX + 1.6} ${CY}Z` })),
    s('circle.pivot', { cx: CX, cy: CY, r: 15 }))
}

/** A row of twenty lamps, 5% each. The words beside it say the same, so it is not read aloud. */
export function ladder(window) {
  const cells = Array.from({ length: 20 }, (_, i) => {
    const start = i / 20
    const lit = window.used === null ? 0 : Math.min(1, Math.max(0, (window.used - start) * 20))
    const zone = start >= 0.9 ? 'critical' : start >= 0.75 ? 'warning' : 'good'
    return h('i', { class: `lamp ${zone}`, style: { '--lit': `${Math.round(lit * 100)}%` } })
  })
  return h('span', { class: `ladder ${window.state}`, 'aria-hidden': 'true' }, cells)
}

export function reading(window) {
  if (window.state === 'missing') return h('span.reading.none', null, 'none')
  if (window.state === 'reset') return h('span.reading.none', { title: 'The window has reset and nobody has read it since.' }, 'reset')
  return h('span.reading', null, window.state === 'stale' && h('span.least', null, 'at least '), percent(window.used))
}

export function levelTag(window) {
  const level = LEVELS[window.level]
  return level ? h(`span.level.${window.level}`, null, h('span', { 'aria-hidden': 'true' }, level.icon), ` ${level.text}`) : null
}

/** An account's socket: colour, letter and, when a cord is in it, a filled ring. */
export function jack(account, { plugged = true, large = false } = {}) {
  if (!account) return h('span', { class: `jack open${large ? ' large' : ''}`, 'aria-hidden': 'true' })
  return h('span', { class: `jack slot-${account.slot}${plugged ? ' plugged' : ''}${large ? ' large' : ''}`, 'aria-hidden': 'true' },
    [...account.name][0]?.toUpperCase())
}
