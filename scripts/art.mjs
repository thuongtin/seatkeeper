/** Draws the icon and the cover: node scripts/art.mjs (needs rsvg-convert and ImageMagick). */
import { execFileSync } from 'node:child_process'
import path from 'node:path'

const assets = path.resolve(import.meta.dirname, '..', 'assets')
const INK = '#f4f1ea'
const PLATE = '#16181d'
const BLUE = '#338ced'
const ORANGE = '#f47230'
const TEAL = '#00a888'
const RED = '#dc3c3d'

function save(name, svg, width) {
  const png = execFileSync('rsvg-convert', ['-w', String(width)], { input: svg })
  execFileSync('magick', ['png:-', '-strip', '-define', 'png:compression-level=9', path.join(assets, name)], { input: png })
}

const at = (cx, cy, r, value, sweep) => {
  const a = ((value - 0.5) * sweep * Math.PI) / 180
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)].map((n) => n.toFixed(1))
}
const arc = (cx, cy, r, from, to, sweep) => `M${at(cx, cy, r, from, sweep)}A${r} ${r} 0 0 1 ${at(cx, cy, r, to, sweep)}`

function meter({ x, y, r, value, range, colour, label, sweep = 100 }) {
  const ticks = Array.from({ length: 21 }, (_, i) => {
    const long = i % 10 === 0
    return `<path d="M${at(x, y, r, i / 20, sweep)}L${at(x, y, r - (long ? 34 : i % 2 ? 12 : 20), i / 20, sweep)}" stroke-width="${long ? 6 : 3}"/>`
  }).join('')
  return `<g fill="none" stroke="${INK}">
    <path d="${arc(x, y, r - 10, 0.9, 1, sweep)}" stroke="${RED}" stroke-width="20"/>
    <path d="${arc(x, y, r, 0, 1, sweep)}" stroke-width="3"/>${ticks}
    <path d="${arc(x, y, r - 54, range[0], range[1], sweep)}" stroke="${colour}" stroke-width="16"/>
    <path d="M${x} ${y}L${at(x, y, r - 8, value, sweep)}" stroke-width="7" stroke-linecap="round"/>
    <circle cx="${x}" cy="${y}" r="44" fill="${INK}" stroke="none"/>
    <text x="${x}" y="${y + 108}" fill="${INK}" stroke="none" text-anchor="middle" font-family="Menlo" font-weight="700" font-size="58">${label}</text></g>`
}

const jack = (x, y, colour, r = 46) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${PLATE}" stroke="${colour}" stroke-width="${r * 0.36}"/><circle cx="${x}" cy="${y}" r="${r * 0.36}" fill="${colour}"/>`

const cord = (x1, y1, x2, y2, colour) => {
  const d = `M${x1} ${y1}C${x1} ${y1 + 150} ${x2} ${y2 - 150} ${x2} ${y2}`
  return `<path d="${d}" fill="none" stroke="${PLATE}" stroke-width="34"/><path d="${d}" fill="none" stroke="${colour}" stroke-width="20"/>`
}

save('icon.png', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="${PLATE}"/>
  <g fill="none" stroke-linecap="round">
    <path d="M136 344C190 470 320 60 376 168" stroke="${ORANGE}" stroke-width="40"/>
    <path d="M136 168C190 40 320 470 376 344" stroke="${PLATE}" stroke-width="72"/>
    <path d="M136 168C190 40 320 470 376 344" stroke="${BLUE}" stroke-width="40"/>
  </g>
  ${[[136, 168, BLUE], [376, 344, BLUE], [136, 344, ORANGE], [376, 168, ORANGE]].map(([x, y, c]) =>
    `<circle cx="${x}" cy="${y}" r="54" fill="${PLATE}" stroke="${INK}" stroke-width="18"/><circle cx="${x}" cy="${y}" r="26" fill="${c}"/>`).join('')}
</svg>`, 256)

save('cover.png', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
  <rect width="1600" height="1000" fill="${PLATE}"/>
  ${meter({ x: 420, y: 425, r: 330, value: 0.56, range: [0.8, 0.95], colour: BLUE, label: '5-hour' })}
  ${meter({ x: 1180, y: 425, r: 330, value: 0.34, range: [0.5, 0.66], colour: ORANGE, label: '7-day' })}
  ${cord(140, 660, 660, 890, TEAL)}
  ${cord(400, 660, 1200, 890, ORANGE)}
  ${cord(930, 660, 400, 890, BLUE)}
  ${cord(930, 660, 1460, 890, BLUE)}
  ${cord(1200, 660, 930, 890, '#9887ef')}
  ${[[140, TEAL], [400, ORANGE], [660, '#5a5f6b'], [930, BLUE], [1200, '#9887ef'], [1460, '#5a5f6b']].map(([x, c]) => jack(x, 660, c)).join('')}
  ${[[140, '#5a5f6b'], [400, BLUE], [660, TEAL], [930, '#9887ef'], [1200, ORANGE], [1460, BLUE]].map(([x, c]) => jack(x, 890, c)).join('')}
</svg>`, 1600)
