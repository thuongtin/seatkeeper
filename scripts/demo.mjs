/**
 * Writes a copy of the interface that runs on invented data, for screenshots and design work:
 *   node scripts/demo.mjs /tmp/seatkeeper-demo [light|dark]
 * It has no worker, so it cannot read or change anything on this computer. The invented readings
 * go through the real window and forecast code.
 */
import fs from 'node:fs'
import path from 'node:path'
import { cyclesOf, describeWindows, windowLabel } from '../src/core/usage.mjs'

const [out, theme] = process.argv.slice(2)
if (!out) throw new Error('Usage: node scripts/demo.mjs <new folder> [light|dark]')
const root = path.resolve(import.meta.dirname, '..')
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const now = Date.now()

/** A repeatable random sequence, so two screenshots show the same data. */
function random(seed) {
  let x = seed
  return () => ((x = (x * 16807) % 2147483647) / 2147483647)
}

/** Readings every 15 minutes while "working"; `pace` is the share of each limit used per hour. */
function readings({ seed, fiveReset, weekReset, pace, weekPace, weekStart, last = 0, extra }) {
  const next = random(seed)
  const list = []
  let five = 0
  let week = weekStart
  let fiveEnd = 0
  for (let at = now - last - 5 * DAY; at <= now - last; at += 15 * MINUTE) {
    const hour = new Date(at).getHours()
    const recent = now - at < 3 * HOUR
    if (!recent && (hour < 8 || hour > 21 || next() < 0.25)) continue
    const end = now + fiveReset - Math.floor((now + fiveReset - at) / (5 * HOUR)) * 5 * HOUR
    if (end !== fiveEnd) {
      five = 0
      fiveEnd = end
    }
    const burst = 0.3 + next() * 1.4
    five = Math.min(1, five + (pace / 4) * burst)
    week = Math.min(1, week + (weekPace / 4) * burst)
    const round = (value) => Math.round(value * 100) / 100
    list.push({
      at,
      windows: [
        { id: 'five_hour', used: round(five), resetsAt: end, limited: false },
        { id: 'seven_day', used: round(week), resetsAt: now + weekReset, limited: false },
        ...(extra ? [{ id: extra, used: round(week * 0.6), resetsAt: now + weekReset, limited: false }] : [])
      ]
    })
  }
  return list
}

const history = {
  studio: readings({ seed: 11, fiveReset: 1.7 * HOUR, weekReset: 2.1 * DAY, pace: 0.21, weekPace: 0.0085, weekStart: 0.06, last: 4 * MINUTE, extra: 'seven_day_opus' }),
  client: readings({ seed: 5, fiveReset: 3.2 * HOUR, weekReset: 1.4 * DAY, pace: 0.1, weekPace: 0.013, weekStart: 0.12, last: 9 * MINUTE }),
  lab: readings({ seed: 23, fiveReset: 0.8 * HOUR, weekReset: 4.3 * DAY, pace: 0.05, weekPace: 0.003, weekStart: 0.02, last: 2.4 * HOUR })
}
const account = (id, name, slot, active, sessions, pins) => ({
  id, name, slot, active, sessions, pins, windows: describeWindows(history[id], now),
  check: { at: history[id].at(-1).at, status: 'ok', message: null, tokens: 12, failures: 0 }, measuring: false
})
const session = (pid, title, folder, accountId, more) => ({
  pid, title, folder, busy: false, updatedAt: now, startedAt: now - HOUR, accountId, via: 'settings', sure: true,
  stronger: null, otherToken: false, pinId: null, expectedId: accountId, problem: null, ...more
})
const snapshot = {
  now,
  accounts: [account('studio', 'Studio', 0, true, 3, 0), account('client', 'Client work', 1, false, 2, 2), account('lab', 'Lab', 2, false, 0, 1)],
  global: {
    status: 'account', accountId: 'studio', desiredId: 'studio',
    targets: [
      { id: 'main', label: 'Terminal', file: '~/.claude/settings.json', status: 'token', accountId: 'studio', stronger: null, otherToken: false },
      { id: 'orca', label: 'Orca profile 1', file: '~/Library/Application Support/orca/.../settings.json', status: 'token', accountId: 'studio', stronger: null, otherToken: false }
    ]
  },
  sessions: [
    session(101, 'checkout-redesign', '~/code/checkout-redesign', 'studio', { busy: true }),
    session(102, 'acme-api', '~/code/acme-api', 'client', { busy: true, via: 'pin', pinId: 'p1' }),
    session(103, 'docs-site', '~/code/docs-site', 'studio', { sure: false, via: 'file' }),
    session(104, 'Release notes bot', '~/.orca/bots/release-notes', 'client', { via: 'pin', pinId: 'p2' }),
    session(105, 'ranking-experiment', '~/code/ranking-experiment', 'studio', { expectedId: 'lab', pinId: 'p3', problem: 'pin-not-applied' })
  ],
  pins: [
    { id: 'p1', kind: 'project', target: '/demo/acme-api', label: 'acme-api', accountId: 'client', folder: '~/code/acme-api' },
    { id: 'p2', kind: 'bot', target: 'release-notes', label: 'Release notes bot', accountId: 'client', folder: null },
    { id: 'p3', kind: 'project', target: '/demo/ranking', label: 'ranking-experiment', accountId: 'lab', folder: '~/code/ranking-experiment' }
  ],
  bots: [{ id: 'release-notes', name: 'Release notes bot' }],
  projects: [{ name: 'acme-api', path: '/demo/acme-api', git: true }],
  claudeFound: true, vault: 'keyring', shim: { installed: false, path: '~/.config/seatkeeper/bin/claude' }, refreshMinutes: 15
}
const histories = Object.fromEntries(Object.entries(history).flatMap(([id, list]) =>
  ['five_hour', 'seven_day'].map((window) => [`${id} ${window}`, { window, label: windowLabel(window), cycles: cyclesOf(list, window).slice(-12) }])))

fs.mkdirSync(out, { recursive: true })
fs.cpSync(path.join(root, 'ui'), path.join(out, 'ui'), { recursive: true })
fs.writeFileSync(path.join(out, 'ui', 'bridge.mjs'), `const snapshot = ${JSON.stringify(snapshot)}
const histories = ${JSON.stringify(histories)}
export async function request(name, input) {
  if (name === 'snapshot') return snapshot
  if (name === 'historyOf') return histories[input.id + ' ' + input.window]
  throw new Error('This is a demo with invented data.')
}
export const onChange = () => {}
`)
if (theme) {
  // `orca plugin shot --theme` only works while Orca's window is hidden, so the demo can carry
  // Orca's default palette itself.
  const palette = {
    light: { background: '#fff', foreground: '#0a0a0a', card: '#fff', popover: '#fff', primary: '#171717', 'primary-foreground': '#fafafa', accent: '#f5f5f5', border: '#e5e5e5', input: '#e5e5e5', ring: '#a1a1a1' },
    dark: { background: '#0a0a0a', foreground: '#fafafa', card: '#171717', popover: '#171717', primary: '#e5e5e5', 'primary-foreground': '#171717', accent: '#404040', border: '#ffffff12', input: '#ffffff26', ring: '#737373' }
  }[theme]
  palette['card-foreground'] = palette['accent-foreground'] = palette.foreground
  const rules = Object.entries(palette).map(([name, value]) => `--orca-${name}: ${value} !important;`).join(' ')
  fs.appendFileSync(path.join(out, 'ui', 'app.css'), `\n:root { ${rules} }\n.intro .needle { animation: none }\n`)
  fs.appendFileSync(path.join(out, 'ui', 'bridge.mjs'), `
const root = document.documentElement
const force = () => {
  if (!root.classList.contains('${theme}')) root.classList.add('${theme}')
  if (root.classList.contains('${theme === 'light' ? 'dark' : 'light'}')) root.classList.remove('${theme === 'light' ? 'dark' : 'light'}')
}
force()
new MutationObserver(force).observe(root, { attributes: true, attributeFilter: ['class'] })
`)
}
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'orca-plugin.json'), 'utf8'))
const { panels, customEditors, newFiles } = manifest.contributes
fs.writeFileSync(path.join(out, 'orca-plugin.json'), JSON.stringify({
  manifestVersion: 2, pluginApi: 1, execution: 'sandboxed-ui', id: 'seatkeeper-demo', name: 'Seatkeeper Demo', version: '0.0.1',
  description: 'Invented data for screenshots.', engines: manifest.engines, contributes: { panels, customEditors, newFiles }
}, null, 2))
