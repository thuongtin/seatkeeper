import { act, addAccount, addPin, measure, switchTo } from './actions.mjs'
import { h } from './dom.mjs'
import { forecastBasis, forecastText, percent, SESSION_PROBLEMS, sessionSource } from './format.mjs'
import { since, until } from './live.mjs'
import { jack, levelTag, needleMeter, reading } from './meters.mjs'

export const MAIN_WINDOWS = ['five_hour', 'seven_day']

export const accountOf = (snapshot, id) => snapshot.accounts.find((account) => account.id === id) ?? null

/** One limit window: the meter, its number, its reset and what the forecast can say. */
export function meterCard(window, now) {
  return h('figure', { class: `meter ${window.level ?? ''}` },
    h('figcaption', null, window.label, levelTag(window)),
    needleMeter(window, now),
    h('div.value', null, reading(window)),
    h('p.resets', null,
      window.state === 'reset' ? `last read at ${percent(window.lastUsed)}`
        : window.resetsAt ? ['resets in ', until(window.resetsAt, now)] : 'no reset time reported'),
    h('p', { class: `forecast ${window.forecast.kind}`, title: forecastBasis(window.forecast) }, forecastText(window.forecast, now)))
}

export function meters(account, now) {
  const main = MAIN_WINDOWS.map((id) => account.windows.find((window) => window.id === id)).filter(Boolean)
  const extra = account.windows.filter((window) => !MAIN_WINDOWS.includes(window.id))
  if (!account.windows.length) return h('p.quiet.unread', null, 'Usage has not been read yet.')
  return [
    h('div.meters', null, main.map((window) => meterCard(window, now))),
    extra.length > 0 && h('ul.extra', null, extra.map((window) =>
      h('li', null, h('span', null, window.label), levelTag(window), reading(window),
        window.state !== 'reset' && window.resetsAt && h('small', null, 'resets in ', until(window.resetsAt, now)))))
  ]
}

/** When the numbers were read, and what went wrong if the last try failed. */
export function readingLine(account, now) {
  const { check } = account
  if (account.measuring) return h('p.quiet', null, 'Reading usage...')
  if (!check) return h('p.quiet', null, 'Never read.')
  if (check.status === 'invalid') return h('p.warn', null, '▲ ', check.message ?? 'The token was refused.', ' Replace it.')
  if (check.status === 'failed') return h('p.warn', null, '▲ Last try failed ', since(check.at, now), ': ', check.message)
  return h('p.quiet', null, 'Read ', since(check.at, now))
}

export const readButton = (account) =>
  h('button', {
    'data-key': `read-${account.id}`,
    disabled: account.measuring,
    title: 'Sends one very small Haiku request. It starts the 5-hour window if none is running.',
    onclick: (event) => measure(event.currentTarget, account)
  }, 'Read now')

export const switchButton = (account, primary = false) =>
  h('button', { class: primary ? 'primary' : '', 'data-key': `switch-${account.id}`, onclick: (event) => switchTo(event.currentTarget, account), 'aria-label': `Switch to ${account.name}` }, 'Switch')

/** Which credential Claude Code will use, in one sentence. */
export function stateSentence({ global, accounts }) {
  const name = accounts.find((account) => account.id === global.accountId)?.name
  switch (global.status) {
    case 'account':
      return `New sessions use ${name}`
    case 'login':
      return 'New sessions use the /login account'
    case 'split':
      return 'Settings files disagree'
    case 'changed':
      return name ? `Another tool switched to ${name}` : 'Another tool changed the token'
    case 'other-token':
      return 'New sessions use a token not saved here'
    default:
      return accounts.length ? 'No account is switched on' : 'No accounts yet'
  }
}

/** Things that need a decision, most serious first. */
export function banners(snapshot) {
  const { global, accounts, claudeFound, vault } = snapshot
  const desired = accountOf(snapshot, global.desiredId)
  const stronger = global.targets.filter((target) => target.stronger)
  const unreadable = global.targets.filter((target) => target.status === 'unreadable')
  const banner = (title, text, button) => h('div.banner', { role: 'status' }, h('span.sign', { 'aria-hidden': 'true' }, '▲'), h('div', null, h('strong', null, title), h('p', null, text)), button)
  const again = desired && h('button', { 'data-key': 'again', onclick: (event) => switchTo(event.currentTarget, desired) }, `Use ${desired.name}`)
  return [
    global.status === 'split' && banner('Settings files disagree', 'Sessions started by Orca and in a terminal would use different accounts.', again),
    global.status === 'changed' && banner('Changed outside Seatkeeper', `Another tool edited the Claude Code settings${desired ? ` after you chose ${desired.name}` : ''}.`, again),
    stronger.length > 0 && banner('A stronger credential is set', `${stronger[0].stronger} in ${stronger[0].file} wins over every saved account.`),
    unreadable.length > 0 && banner('A settings file cannot be read', `${unreadable[0].file} is not valid JSON, so it is left alone.`),
    !claudeFound && banner('Claude Code was not found', 'Usage cannot be read until the claude command is installed.'),
    vault === 'file' && accounts.length > 0 && banner('No system key store', 'Tokens are kept in a file only your user can read.')
  ].filter(Boolean)
}

export function emptyState(snapshot) {
  return h('section.empty', null,
    h('div.empty-jacks', { 'aria-hidden': 'true' }, jack(null, { large: true }), jack(null, { large: true }), jack(null, { large: true })),
    h('h2', null, 'Plug in your first account'),
    h('p', null, 'Add a setup token for each Claude account you own. Nothing changes until you switch.'),
    h('button.primary', { 'data-key': 'add', onclick: () => addAccount(snapshot) }, 'Add account'))
}

export function sessionRow(session, snapshot, extra) {
  const account = accountOf(snapshot, session.accountId)
  const expected = accountOf(snapshot, session.expectedId)
  const who = account?.name ?? (session.otherToken ? 'A token not saved here' : 'Unknown account')
  return h('li', { class: `session${session.problem ? ' wrong' : ''}`, 'data-session': session.pid },
    extra ?? jack(account),
    h('div.what', null,
      h('strong', { title: session.folder }, session.title),
      h('span.quiet', { title: sessionSource(session) }, session.busy ? 'working' : 'idle', ' · ', who, account && !session.sure ? ' (probably)' : ''),
      session.problem && h('span.warn', null, '▲ ', expected ? `Should be ${expected.name}. ` : '', SESSION_PROBLEMS[session.problem])))
}

export function pinRow(pin, snapshot) {
  const account = accountOf(snapshot, pin.accountId)
  return h('li.pin', null, jack(account),
    h('div.what', null, h('strong', { title: pin.folder }, pin.label), h('span.quiet', null, pin.kind === 'bot' ? 'Bot' : 'Project', ` · ${account?.name}`)),
    h('button.small', { 'data-key': `unpin-${pin.id}`, 'aria-label': `Remove the pin for ${pin.label}`, onclick: (event) => act(event.currentTarget, 'removePin', { id: pin.id }, 'Pin removed. Running sessions keep it until they restart.') }, 'Unpin'))
}

export const pinButton = (snapshot) => h('button.small', { 'data-key': 'pin', onclick: () => addPin(snapshot) }, 'Pin')
export const addButton = (snapshot) => h('button.small', { 'data-key': 'add', onclick: () => addAccount(snapshot) }, 'Add account')
