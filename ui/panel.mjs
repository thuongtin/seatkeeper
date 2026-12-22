import { removeAccount, rename, replaceToken, switchTo } from './actions.mjs'
import { h } from './dom.mjs'
import { live } from './live.mjs'
import { jack, ladder, reading } from './meters.mjs'
import { accountOf, addButton, banners, emptyState, MAIN_WINDOWS, meters, pinGroups, readButton, readingLine, sessionGroups, stateSentence, switchButton, wrongOf } from './parts.mjs'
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
  const wrong = wrongOf(snapshot).length
  const others = accounts.filter((account) => account !== active)
  return [
    notices,
    active ? deck(active, now) : h('section.deck.off', null, h('header', null, jack(null, { large: true }), h('h1', null, stateSentence(snapshot))),
      h('p.quiet', null, 'Usage is only known for saved accounts.')),
    wrong > 0 && h('button.link.warn', { 'data-key': 'see-wrong', onclick: () => tabs.show('sessions') }, `▲ ${wrong} ${wrong === 1 ? 'session is' : 'sessions are'} on the wrong account`),
    others.length > 0 && h('section', null, h('header', null, h('h2', null, 'Other accounts')),
      h('ul.rows', null, others.map((account) => usageRow(account, now))))
  ]
}

const deck = (account, now) =>
  h('section', { class: `deck slot-${account.slot}` },
    h('header', null, jack(account, { large: true }), h('div', null, h('h1', null, account.name), readingLine(account, now)), readButton(account)),
    meters(account, now))

const usageRow = (account, now) =>
  h('li.account', null, jack(account, { plugged: account.sessions > 0 }),
    h('div.what', null, h('strong', null, account.name),
      account.check?.status === 'invalid' ? h('span.warn', null, '▲ Token refused') :
        account.windows.length === 0 ? h('span.quiet', null, 'Usage not read yet') :
          h('div.ladders', null, account.windows.filter((window) => MAIN_WINDOWS.includes(window.id)).map((window) => [
            h('span.quiet', null, window.id === 'five_hour' ? '5h' : '7d'), ladder(window, now), reading(window)]))),
    switchButton(account))

function manage(snapshot) {
  const { accounts, global, now } = snapshot
  return [
    h('section', null, h('header', null, h('h2', null, stateSentence(snapshot)), addButton(snapshot)),
      h('ul.rows', null, accounts.map((account) => accountRow(account, now)), loginRow(global))),
    h('p.quiet', null, 'For history and the patch bay, create a Seatkeeper Manager file from Orca\'s New File menu.')
  ]
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

const accountRow = (account, now) =>
  h('li.account.tall', null, jack(account, { plugged: account.sessions > 0, large: true }),
    h('div.what', null, h('strong', null, account.name),
      h('span.quiet', null, `${count(account.sessions, 'session')} · ${count(account.pins, 'pin')}`), readingLine(account, now)),
    account.active ? h('span.on', null, 'ON') : switchButton(account),
    h('div.tools', null,
      readButton(account),
      h('button', { 'data-key': `rename-${account.id}`, 'aria-label': `Rename ${account.name}`, onclick: () => rename(account) }, 'Rename'),
      h('button', { 'data-key': `replace-${account.id}`, 'aria-label': `Replace the token for ${account.name}`, onclick: () => replaceToken(account) }, 'Replace token'),
      h('button', { 'data-key': `remove-${account.id}`, 'aria-label': `Remove ${account.name}`, onclick: () => removeAccount(account) }, 'Remove')))

const loginRow = (global) =>
  global.status !== 'login' && global.status !== 'unmanaged' &&
  h('li.account', null, jack(null, { large: true }), h('div.what', null, h('strong', null, '/login'), h('span.quiet', null, 'The account Claude Code is signed in to')),
    h('button', { 'data-key': 'login', 'aria-label': 'Switch to the /login account', onclick: (event) => switchTo(event.currentTarget, null) }, 'Switch'))

const page = live(document.querySelector('#app'), view)
