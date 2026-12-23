/** Text for the status bar item and the status command. */
const percent = (used) => `${used < 1 ? Math.min(99, Math.round(used * 100)) : 100}%`

function windowText({ label, state, used }) {
  if (state === 'reset') return `${label} reset`
  return `${label} ${state === 'stale' ? 'at least ' : ''}${percent(used)}`
}

/** The launcher cannot apply pins, now or at a launch since it was last put right. */
export const pinsFail = ({ shim, pins }) => pins.length > 0 && shim.installed && (shim.broken || shim.failed > 0)

export function statusItem(snapshot) {
  const { accounts, global, sessions } = snapshot
  const problems = sessions.filter((session) => session.problem).length
  const active = accounts.find((account) => account.active)
  const tooltip = summary(snapshot)
  if (!accounts.length) return { text: 'Seatkeeper', tone: 'neutral', tooltip }
  if (pinsFail(snapshot)) return { text: 'Pins not applied', tone: 'danger', tooltip }
  if (global.status === 'split' || global.status === 'changed') return { text: 'Accounts differ', tone: 'warning', tooltip }
  if (!active) return { text: global.status === 'login' ? '/login' : 'Other token', tone: 'neutral', tooltip }
  const main = active.windows.filter((window) => window.used !== null).sort((a, b) => b.used - a.used)[0]
  const levels = active.windows.map((window) => window.level)
  const tone = levels.includes('limit') ? 'danger' : levels.includes('near') || problems ? 'warning' : 'neutral'
  return { text: main ? `${active.name}: ${windowText(main)}` : active.name, tone, tooltip }
}

export function summary(snapshot) {
  const { accounts, global, sessions } = snapshot
  if (!accounts.length) return 'No Claude accounts saved yet. Open the Seatkeeper panel to add one.'
  const active = accounts.find((account) => account.active)
  const parts = []
  if (pinsFail(snapshot)) parts.push('The launcher does not apply pins. Open the Seatkeeper panel to repair it.')
  if (global.status === 'split') parts.push('Settings files use different accounts.')
  else if (global.status === 'changed') parts.push('Another tool changed the account.')
  if (active) parts.push([active.name, ...active.windows.map(windowText)].join(', ') + '.')
  const problems = sessions.filter((session) => session.problem).length
  if (problems) parts.push(`${problems} running ${problems === 1 ? 'session is' : 'sessions are'} on the wrong account.`)
  return parts.join(' ') || 'Claude Code uses its own sign-in.'
}
