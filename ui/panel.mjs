import { justLanded } from './actions.mjs'
import { cta } from './cta.mjs'
import { h } from './dom.mjs'
import { icon } from './icons.mjs'
import { live } from './live.mjs'
import { jack } from './meters.mjs'
import { accountOf, accountTools, addButton, banners, emptyState, limitBars, loginButton, meters, missingNote, onBadge, pinGroups, readingLine, refreshAllButton, refreshButton, sessionGroups, stateSentence, switchButton, wrongOf } from './parts.mjs'
import { createTabs } from './tabs.mjs'

const tabs = createTabs('Seatkeeper', () => page.draw())

function view(snapshot) {
  const { accounts } = snapshot
  if (!accounts.length) return [banners(snapshot), emptyState(snapshot)]
  const notices = banners(snapshot)
  return tabs([
    { id: 'usage', label: 'Usage', alerts: notices.length, content: () => usage(snapshot, notices) },
    { id: 'accounts', label: 'Accounts', alerts: accounts.filter((account) => account.check?.status === 'invalid').length, content: () => manage(snapshot) },
    { id: 'sessions', label: 'Sessions', alerts: wrongOf(snapshot).length, content: () => sessionGroups(snapshot) },
    { id: 'pins', label: 'Pins', content: () => pinGroups(snapshot) }
  ])
}

function usage(snapshot, notices) {
  const { accounts, now, global } = snapshot
  const active = accountOf(snapshot, global.accountId)
  const wrong = wrongOf(snapshot)
  const others = accounts.filter((account) => account !== active)
  return [
    notices,
    wrong.length > 0 && fixLink(wrong),
    accounts.length > 1 && h('div.all', null, h('span.quiet', null, 'Usage of all accounts'), refreshAllButton(snapshot)),
    active ? deck(active, now) : h('section.deck.off', null, h('header', null, jack(null, { large: true }), h('h1', null, stateSentence(snapshot))),
      h('p.quiet', null, 'Usage is only known for saved accounts.')),
    others.length > 0 && h('section', null, h('header', null, h('h2', null, 'Other accounts')),
      h('ul.rows', null, others.map((account) => usageRow(account, now))), missingNote(others))
  ]
}

/** Leads to the Sessions tab. Quieter once every restart is already waiting. */
const fixLink = (wrong) => {
  const calm = wrong.every((session) => session.waiting)
  return cta({
    key: 'see-wrong', tone: calm ? 'mend' : 'fix', class: 'large wide', icon: calm ? 'later' : 'alert',
    label: [h('span', null, calm ? `${wrong.length} waiting to restart` : `${wrong.length} on the wrong account`), h('span.next', null, calm ? 'See' : 'Fix', icon('go'))],
    onclick: () => tabs.show('sessions')
  })
}

const deck = (account, now) =>
  h('section', { class: `deck slot-${account.slot}${justLanded(account) ? ' landed' : ''}` },
    h('header', null, jack(account, { large: true }), h('div', null, h('h1', null, account.name), readingLine(account, now)), refreshButton(account)),
    meters(account, now))

const usageRow = (account, now) =>
  h('li.account.brief', null, jack(account, { plugged: account.sessions > 0 }),
    h('div.name', null, h('strong', null, account.name), readingLine(account, now, true)),
    limitBars(account, now),
    h('div.acts', null, refreshButton(account, 'mini'), switchButton(account)))

function manage(snapshot) {
  const { accounts, global, now } = snapshot
  return [
    h('section', null, h('header', null, h('h2', null, stateSentence(snapshot)), addButton(snapshot)),
      h('ul.rows', null, accounts.map((account) => accountRow(account, now)), loginRow(global)), missingNote(accounts)),
    h('p.quiet', null, 'For history and the patch bay, create a Seatkeeper Manager file from Orca\'s New File menu.')
  ]
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

const accountRow = (account, now) =>
  h('li.account.tall', null, jack(account, { plugged: account.sessions > 0, large: true }),
    h('div.name', null, h('strong', null, account.name), h('span.quiet', null, `${count(account.sessions, 'session')} · ${count(account.pins, 'pin')}`)),
    limitBars(account, now),
    account.active ? onBadge(account) : switchButton(account),
    h('div.foot', null, readingLine(account, now), h('div.tools', null, refreshButton(account, 'small bare'), accountTools(account))))

const loginRow = (global) =>
  global.status !== 'login' && global.status !== 'unmanaged' &&
  h('li.account.tall', null, jack(null, { large: true }),
    h('div.name', null, h('strong', null, '/login'), h('span.quiet', null, 'The account Claude Code is signed in to')), loginButton('Switch'))

const page = live(document.querySelector('#app'), view)
