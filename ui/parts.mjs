import { act, addAccount, addPin, changePin, justLanded, keepRunning, refresh, refreshAll, removeAccount, rename, replaceToken, restart, restartAll, switchTo } from './actions.mjs'
import { cta, phaseOf } from './cta.mjs'
import { h } from './dom.mjs'
import { face } from './faces.mjs'
import { clock, fixText, forecastBasis, forecastText, launcherFault, percent, pinReason, SESSION_PROBLEMS, sessionSource } from './format.mjs'
import { icon } from './icons.mjs'
import { since, until, untilBrief } from './live.mjs'
import { describe, jack, ladder, levelTag, needleMeter, reading } from './meters.mjs'

export const MAIN_WINDOWS = ['five_hour', 'seven_day']

export const accountOf = (snapshot, id) => snapshot.accounts.find((account) => account.id === id) ?? null

/** Both main windows, always. Claude may report only one, and then the other is there to say so. */
const mainWindows = (account) => MAIN_WINDOWS.map((id) =>
  account.windows.find((window) => window.id === id) ??
  { id, label: id === 'five_hour' ? '5-hour' : '7-day', used: null, resetsAt: null, state: 'missing', level: null })

export const missesWindow = (account) => account.windows.length > 0 && mainWindows(account).some((window) => window.state === 'missing')

export const missingNote = (accounts) => accounts.some(missesWindow) &&
  h('p.quiet', null, 'Not reported: Claude sends no such limit for that account.')

/** Two lines of the same size for every account: how much is used, and how long until the reset. */
export function limitBars(account, now) {
  if (account.check?.status === 'invalid') return h('span.warn', null, '▲ Token refused')
  if (!account.windows.length) return h('span.quiet', null, 'Usage not read yet')
  return h('span.limits', null, mainWindows(account).map((window) => {
    const known = window.used !== null
    return h('span', { class: `limit-row ${window.state}`, title: describe(window, now) },
      h('span', null, window.id === 'five_hour' ? '5h' : '7d'), ladder(window),
      h('span.reading', null, known ? `${window.state === 'stale' ? '≥' : ''}${percent(window.used)}` : h('span', { 'aria-hidden': 'true' }, '-')),
      h('span.when', null, window.state === 'missing' ? 'not reported'
        : window.state === 'reset' ? 'has reset'
          : window.resetsAt ? [h('span.long', null, 'resets in '), untilBrief(window.resetsAt, now)] : 'no reset time'))
  }))
}

/** One limit window: the meter, its number, its reset and what the forecast can say. */
export function meterCard(window, now) {
  if (window.state === 'missing') {
    return h('figure.meter.missing', null, h('figcaption', null, window.label), needleMeter(window, now),
      h('div.value', null, reading(window)), h('p.forecast', null, 'Claude reports no such limit for this account.'))
  }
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
  const extra = account.windows.filter((window) => !MAIN_WINDOWS.includes(window.id))
  if (!account.windows.length) return h('p.quiet.unread', null, 'Usage has not been read yet.')
  return [
    h('div.meters', null, mainWindows(account).map((window) => meterCard(window, now))),
    extra.length > 0 && h('ul.extra', null, extra.map((window) =>
      h('li', null, h('span', null, window.label), levelTag(window), reading(window),
        window.state !== 'reset' && window.resetsAt && h('small', null, 'resets in ', until(window.resetsAt, now)))))
  ]
}

/** When the numbers shown were read: the time, and how long ago. */
const updated = (at, now) => [clock(at, now), ' · ', since(at, now)]

/** When the numbers were read, and what went wrong if a later try failed. `short` leaves out the cause. */
export function readingLine(account, now, short = false) {
  const { check, readAt } = account
  if (account.measuring) return h('p.quiet', null, 'Refreshing...')
  if (!check) return h('p.quiet', null, 'Never read')
  if (check.status === 'invalid') return h('p.warn', null, '▲ ', short ? 'Refresh failed ' : check.message ?? 'The token was refused.', short ? since(check.at, now) : ' Replace it.')
  if (check.status === 'failed') {
    return h('div', { title: check.message },
      h('p.warn', null, '▲ Refresh failed ', since(check.at, now), !short && `: ${check.message}`),
      readAt && h('p.quiet', null, 'Numbers from ', updated(readAt, now)))
  }
  return h('p.quiet', null, 'Updated ', updated(readAt ?? check.at, now))
}

const COST = 'Asks Claude now with one very small Haiku request, which counts towards the account. It starts the 5-hour window if none is running.'

export const refreshButton = (account, more = '') =>
  cta({
    key: `refresh-${account.id}`, icon: 'refresh', label: 'Refresh', name: `Refresh usage of ${account.name}`, class: more,
    busy: account.measuring && 'Refreshing', restUntil: account.readableAt, title: COST,
    onclick: (event) => refresh(event.currentTarget, account)
  })

export const refreshAllButton = ({ accounts }) =>
  accounts.length > 1 && cta({
    key: 'refresh-all', icon: 'refresh', label: 'Refresh all', name: 'Refresh usage of all accounts',
    restUntil: accounts.every((account) => account.readableAt) ? Math.min(...accounts.map((account) => account.readableAt)) : null,
    title: `${COST} Once for each account.`,
    onclick: (event) => refreshAll(event.currentTarget, accounts)
  })

/** In the color of the account it plugs in. */
export const switchButton = (account) =>
  cta({ key: `switch-${account.id}`, tone: 'switch', class: `slot-${account.slot}`, icon: 'plug', label: 'Switch', name: `Switch to ${account.name}`, onclick: (event) => switchTo(event.currentTarget, account) })

export const loginButton = (label) =>
  cta({ key: 'login', icon: 'plug', label, name: 'Switch to the /login account', onclick: (event) => switchTo(event.currentTarget, null) })

export const onBadge = (account) => h('span', { class: `on${justLanded(account) ? ' landed' : ''}` }, 'ON')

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
  const { global, accounts, claudeFound, vault, shim, pins } = snapshot
  const fault = pins.length > 0 && launcherFault(shim, Date.now())
  const desired = accountOf(snapshot, global.desiredId)
  const stronger = global.targets.filter((target) => target.stronger)
  const unreadable = global.targets.filter((target) => target.status === 'unreadable')
  const banner = (title, text, button, tone = '') => h(`div.banner${tone}`, { role: tone ? 'alert' : 'status' }, h('span.sign', { 'aria-hidden': 'true' }, '▲'), h('div', null, h('strong', null, title), h('p', null, text)), button)
  const again = desired && cta({ key: 'again', tone: 'fix', icon: 'plug', label: `Use ${desired.name}`, onclick: (event) => switchTo(event.currentTarget, desired) })
  return [
    fault && banner('Pins are not applied', fault, cta({ key: 'repair', tone: 'danger', icon: 'restart', label: 'Repair',
      onclick: (event) => act(event.currentTarget, 'installShim', {}, 'The launcher works again. Restart the sessions on the wrong account.', { busy: 'Repairing', done: 'Repaired' }) }), '.danger'),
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
    addButton(snapshot))
}

const botOf = (snapshot, id) => snapshot.bots.find((bot) => bot.id === id) ?? null

export const wrongOf = (snapshot) => snapshot.sessions.filter((session) => session.problem)

export function sessionRow(session, snapshot, extra) {
  const account = accountOf(snapshot, session.accountId)
  const expected = accountOf(snapshot, session.expectedId)
  const reason = pinReason(session, snapshot.pins)
  const who = account?.name ?? (session.otherToken ? 'A token not saved here' : 'Unknown account')
  return h('li', { class: `session${session.problem ? ' wrong' : ''}`, 'data-session': session.pid },
    extra,
    face(session.title, botOf(snapshot, session.botId), extra ? undefined : account),
    h('div.what', null,
      h('strong', { title: session.folder }, session.title),
      h('span.quiet', { title: sessionSource(session) }, session.busy ? h('span.working', null, 'working') : 'idle', ' · ', who, account && !session.sure ? ' (probably)' : '',
        session.problem && expected && expected !== account && [h('span', { 'aria-hidden': 'true' }, ' → '), h('span.hidden', null, ', should be '), h('strong.warn', null, expected.name)]),
      reason && h('span.quiet.why', { title: reason }, icon('pin'), reason),
      session.problem && repair(session, snapshot)))
}

const sameReason = (wrong) => wrong.every((session) => session.problem === wrong[0].problem)

/** What is particular to one wrong session. What they share is said once, by `fixCard`. */
function repair(session, snapshot) {
  const wrong = wrongOf(snapshot)
  const { kind, command } = session.fix ?? {}
  const button = kind === 'restart' && (session.waiting
    ? cta({ key: `restart-${session.pid}`, icon: 'stop', label: 'Cancel restart', name: `Do not restart ${session.title}`, class: 'small', onclick: (event) => keepRunning(event.currentTarget, session) })
    : (wrong.length > 1 || phaseOf(`restart-${session.pid}`)) &&
      cta({ key: `restart-${session.pid}`, tone: 'mend', icon: session.busy ? 'later' : 'restart', label: session.busy ? 'Restart when idle' : 'Restart', name: `${session.busy ? 'Restart when idle' : 'Restart'}: ${session.title}`, class: 'small', onclick: (event) => restart(event.currentTarget, session) }))
  return h('div.repair', null,
    !sameReason(wrong) && h('p.quiet', null, SESSION_PROBLEMS[session.problem]),
    session.waiting && h('p.queued', null, icon('later'), 'Restarts once idle'),
    command && [h('p.quiet', null, fixText(session)), h('code', null, command)],
    button)
}

/** The one place that says what is wrong with sessions and offers to put all of them right. */
export function fixCard(snapshot) {
  const wrong = wrongOf(snapshot)
  if (!wrong.length) return null
  const chats = wrong.filter((session) => session.fix?.kind === 'restart')
  const open = chats.filter((session) => !session.waiting)
  const busy = open.filter((session) => session.busy).length
  const many = open.length > 1
  const label = `${many ? `Restart ${open.length === wrong.length ? 'all ' : ''}${open.length}` : 'Restart'}${busy && busy === open.length ? ' when idle' : ''}`
  const calm = chats.length === wrong.length && !open.length
  return h('section', { class: `fix-card${calm ? ' calm' : ''}`, 'aria-label': 'Sessions on the wrong account' },
    h('div', null,
      h('h2', null, icon(calm ? 'later' : 'alert'), calm ? `${wrong.length} waiting to restart` : `${wrong.length} ${wrong.length === 1 ? 'session' : 'sessions'} on the wrong account`),
      sameReason(wrong) && h('p', null, SESSION_PROBLEMS[wrong[0].problem]),
      chats.length > 0 && h('p', null, busy > 0 && busy < open.length && 'Idle chats restart now, working ones when they finish. ', 'The conversation stays. Your next message continues it on the right account.'),
      wrong.some((session) => session.fix?.kind === 'launcher') && h('p', null, 'Install the launcher first: Manager, Setup tab.'),
      wrong.some((session) => session.fix?.kind === 'repair') && h('p', null, 'Repair the launcher first. Until then a restart would not change the account.')),
    (open.length > 0 || phaseOf('restart-all')) &&
      cta({ key: 'restart-all', tone: 'fix', class: 'large', icon: busy && busy === open.length ? 'later' : 'restart', label, onclick: (event) => restartAll(event.currentTarget, open) }))
}

/** Sessions in three groups, those needing something first. */
export function sessionGroups(snapshot) {
  const { sessions } = snapshot
  if (!sessions.length) return h('p.quiet', null, 'No Claude Code session is running.')
  const wrong = wrongOf(snapshot)
  const right = sessions.filter((session) => !session.problem)
  const rows = (list) => h('ul.rows', null, list.map((session) => sessionRow(session, snapshot)))
  const group = (title, list) => list.length > 0 && h('section', null, h('header', null, h('h2', null, title), h('span.count', null, list.length)), rows(list))
  return [
    wrong.length > 0 && h('div.wrong-group', null, fixCard(snapshot), rows(wrong)),
    group('Working', right.filter((session) => session.busy)),
    group('Idle', right.filter((session) => !session.busy))
  ]
}

export function pinRow(pin, snapshot) {
  const account = accountOf(snapshot, pin.accountId)
  return h('li.pin', null, face(pin.label, pin.kind === 'bot' ? botOf(snapshot, pin.target) : null, account),
    h('div.what', null, h('strong', { title: pin.folder }, pin.label), h('span.quiet', { title: pin.folder }, account?.name)),
    cta({ key: `change-${pin.id}`, icon: 'rename', label: 'Change', name: `Change the account for ${pin.label}`, class: 'small bare', onclick: () => changePin(snapshot, pin) }),
    cta({ key: `unpin-${pin.id}`, tone: 'remove', icon: 'unpin', label: 'Unpin', name: `Remove the pin for ${pin.label}`, class: 'small',
      onclick: (event) => act(event.currentTarget, 'removePin', { id: pin.id }, 'Pin removed. Running sessions keep it until they restart.', { busy: 'Unpinning', done: 'Unpinned' }) }))
}

export function pinGroups(snapshot) {
  if (snapshot.pinning === false) return [h('section', null, h('p.quiet', null, 'Pins do not work on Windows yet. Every session uses the shared account.'))]
  const group = (title, kind) => {
    const list = snapshot.pins.filter((pin) => pin.kind === kind)
    return list.length > 0 && h('section', null, h('header', null, h('h2', null, title), h('span.count', null, list.length)), h('ul.rows', null, list.map((pin) => pinRow(pin, snapshot))))
  }
  return [
    h('section', null,
      h('header', null, h('p.quiet', null, 'A bot’s own chats use its pin first. Then the deepest pinned project decides, then the pin of the bot that made the workspace.'), pinButton(snapshot)),
      !snapshot.pins.length && h('p.quiet', null, 'Nothing is pinned. Pin a bot or project to keep it on one account.')),
    group('Bots', 'bot'), group('Projects', 'project')
  ]
}

export const pinButton = (snapshot) => cta({ key: 'pin', tone: 'primary', icon: 'pin', label: 'Add pin', onclick: () => addPin(snapshot) })
export const addButton = (snapshot) => cta({ key: 'add', tone: 'primary', icon: 'add', label: 'Add account', onclick: () => addAccount(snapshot) })

/** Rename, replace the token, remove. A refused token makes replacing it the thing to do. */
export const accountTools = (account) => {
  const refused = account.check?.status === 'invalid'
  return [
    cta({ key: `rename-${account.id}`, icon: 'rename', label: 'Rename', name: `Rename ${account.name}`, class: 'small bare', onclick: () => rename(account) }),
    cta({ key: `replace-${account.id}`, tone: refused ? 'fix' : 'plain', icon: 'key', label: 'New token', name: `Replace the token for ${account.name}`, class: refused ? 'small' : 'small bare', onclick: () => replaceToken(account) }),
    cta({ key: `remove-${account.id}`, tone: 'remove', icon: 'remove', label: 'Remove', name: `Remove ${account.name}`, class: 'small bare', onclick: () => removeAccount(account) })
  ]
}
