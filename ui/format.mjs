const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** 99.6% must not read as 100%: only a window that is truly full says so. */
export const percent = (used) => `${used >= 1 ? 100 : Math.min(99, Math.round(used * 100))}%`

/** Two units at most, rounded down, so a countdown never promises more time than there is. */
export function duration(ms) {
  if (ms < MINUTE) return 'under 1 min'
  const days = Math.floor(ms / DAY)
  const hours = Math.floor((ms % DAY) / HOUR)
  const minutes = Math.floor((ms % HOUR) / MINUTE)
  if (days) return hours ? `${days} d ${hours} h` : `${days} d`
  if (hours) return minutes ? `${hours} h ${minutes} min` : `${hours} h`
  return `${minutes} min`
}

/** The same countdown where there is little room: `2d 4h`, `3h 12m`, `<1m`. */
export const brief = (ms) =>
  ms < MINUTE ? '<1m' : duration(ms).replace(' min', 'm').replace(' h', 'h').replace(' d', 'd')

export const ago = (at, now) => (now - at < MINUTE ? 'just now' : `${duration(now - at)} ago`)

const hour12 = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12
const time = new Intl.DateTimeFormat('en', { hour: hour12 ? 'numeric' : '2-digit', minute: '2-digit', hour12 })
const weekday = new Intl.DateTimeFormat('en', { weekday: 'short' })
const date = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' })

export const timeOfDay = (at) => time.format(at)
export const shortDate = (at) => date.format(at)

/** Today: the time. Within a week: weekday and time. Later: the date. */
export function clock(at, now) {
  const that = new Date(at)
  if (that.toDateString() === new Date(now).toDateString()) return time.format(that)
  if (Math.abs(at - now) < 6 * DAY) return `${weekday.format(that)} ${time.format(that)}`
  return `${date.format(that)} ${time.format(that)}`
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/** One sentence that says no more than the forecast knows. */
export function forecastText(forecast, now) {
  switch (forecast.kind) {
    case 'exhausted':
      return 'Limit reached.'
    case 'lasts':
      return `Lasts until the reset, reaching ${span(forecast.atReset)}.`
    case 'runs-out':
      return `Runs out between ${clock(forecast.earliest, now)} and ${clock(forecast.latest, now)}.`
    case 'may-run-out':
      return `May run out from ${clock(forecast.earliest, now)}, or last until the reset.`
  }
  switch (forecast.reason) {
    case 'collecting': {
      const steps = Math.max(1, forecast.needSteps - forecast.steps)
      const rest = forecast.needSpan - forecast.span
      return `No forecast yet: needs ${plural(steps, 'more reading')}${rest > MINUTE ? ` over ${duration(rest)}` : ''}.`
    }
    case 'stale':
      return 'No forecast: the last reading is too old.'
    case 'reset-passed':
      return 'No forecast: this window has not been read since its reset.'
    default:
      return 'No forecast: no reset time was reported.'
  }
}

export function forecastBasis(forecast) {
  if (!forecast.basis) return null
  return `80% range from ${forecast.basis.readings} readings over ${duration(forecast.basis.span)}, assuming the same pace continues. The coloured band on the meter shows it.`
}

function span({ low, high }) {
  const [a, b] = [percent(low), percent(high)]
  return a === b ? `about ${a}` : `${a.slice(0, -1)} to ${b}`
}

export const LEVELS = {
  high: { icon: '▲', text: 'High' },
  near: { icon: '▲', text: 'Near limit' },
  limit: { icon: '■', text: 'Limit reached' }
}

export const SESSION_PROBLEMS = {
  'pin-later': 'Started before the pin was set.',
  'pin-not-applied': 'Started without its pin, and the launcher noted no reason: probably started another way, or by a version before 0.5.1.',
  'pin-launcher-failed': 'The launcher did not work when this started, so the pin was not applied.',
  'pin-owner-unknown': 'Orca did not say in time which bot made this workspace, and nothing was remembered about it.',
  'pin-settings': 'Its own settings file could not be read, so the pin was not added to it.',
  'pin-changed': 'The pin changed after the start.',
  'pin-removed': 'Still uses a pin that was removed.',
  'own-settings': 'Started with its own settings file. Pin the folder to choose the account.',
  'old-token': 'Keeps the token from before the switch to /login.',
  override: 'A stronger credential is used instead. Remove it from the settings file.'
}

/** What a note of the launcher says about launches in general. */
const LAUNCHER_FAULTS = {
  'no-runtime': 'No program on this computer could run it.',
  routes: 'It could not read the list of pins.',
  'pin-file': 'It could not read the file of a pinned account.'
}

/** Why pins are not applied, in full, or null when the launcher is fine. */
export function launcherFault({ installed, broken, failed, reason, failedAt }, now) {
  if (!installed || (!broken && !failed)) return null
  const count = failed ? `${failed} ${failed === 1 ? 'start' : 'starts'} went without a pin, the last at ${clock(failedAt, now)}.` : ''
  const state = broken ? 'The launcher does not work, so pinned bots and projects start on the shared account.' : 'The launcher failed at a start, though it runs now.'
  return [state, LAUNCHER_FAULTS[broken ? 'no-runtime' : reason], count].filter(Boolean).join(' ')
}

/** Which pin decides the account of a session, or null when it follows the switch. */
export function pinReason(session, pins) {
  const pin = pins.find((item) => item.id === session.pinId)
  if (!pin) return null
  if (session.pinnedBy === 'owner') return `Pin of ${pin.label}, the bot that made this workspace`
  return `Pin of ${session.pinnedBy === 'bot' ? 'this bot' : `the project ${pin.label}`}`
}

/** How to restart a session that only its own terminal can restart. */
export const fixText = (session) => (session.busy ? 'When it finishes, type /exit, then run:' : 'In its terminal, type /exit, then run:')

export function sessionSource(session) {
  switch (session.via) {
    case 'pin':
      return 'Pinned at launch'
    case 'file':
      return session.sure ? 'From its settings file' : 'Probably: its settings file changed after it started'
    case 'settings':
      return 'Follows the switch'
    case 'override':
      return `Uses ${session.stronger}`
    default:
      return 'Cannot tell: /login or a shell variable'
  }
}
