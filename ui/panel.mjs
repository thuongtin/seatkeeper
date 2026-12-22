import { switchTo } from './actions.mjs'
import { h } from './dom.mjs'
import { live } from './live.mjs'
import { jack, ladder, reading } from './meters.mjs'
import { accountOf, addButton, banners, emptyState, MAIN_WINDOWS, meters, pinButton, pinRow, readButton, readingLine, sessionRow, stateSentence, switchButton } from './parts.mjs'

function view(snapshot) {
  const { accounts, sessions, pins, now, global } = snapshot
  if (!accounts.length) return [banners(snapshot), emptyState(snapshot)]
  const active = accountOf(snapshot, global.accountId)
  const wrong = sessions.filter((session) => session.problem).length
  return [
    banners(snapshot),
    active ? deck(active, now) : h('section.deck.off', null, h('header', null, jack(null, { large: true }), h('h1', null, stateSentence(snapshot))),
      h('p.quiet', null, 'Usage is only known for saved accounts.')),
    h('section', null, h('header', null, h('h2', null, 'Accounts'), addButton(snapshot)),
      h('ul.rows', null, accounts.filter((account) => account !== active).map((account) => accountRow(account, now)), loginRow(global))),
    h('section', null, h('header', null, h('h2', null, 'Running sessions'), h('span.count', null, wrong ? `▲ ${wrong} on the wrong account` : sessions.length)),
      sessions.length ? h('ul.rows', null, sessions.map((session) => sessionRow(session, snapshot))) : h('p.quiet', null, 'No Claude Code session is running.')),
    h('section', null, h('header', null, h('h2', null, 'Pins'), pinButton(snapshot)),
      pins.length ? h('ul.rows', null, pins.map((pin) => pinRow(pin, snapshot))) : h('p.quiet', null, 'Pin a bot or project to keep it on one account.')),
    h('p.quiet.foot', null, 'For history and the patch bay, create a Seatkeeper Manager file from Orca\'s New File menu.')
  ]
}

const deck = (account, now) =>
  h('section', { class: `deck slot-${account.slot}` },
    h('header', null, jack(account, { large: true }), h('div', null, h('h1', null, account.name), readingLine(account, now)), readButton(account)),
    meters(account, now))

const accountRow = (account, now) =>
  h('li.account', null, jack(account, { plugged: account.sessions > 0 }),
    h('div.what', null, h('strong', null, account.name),
      account.check?.status === 'invalid' ? h('span.warn', null, '▲ Token refused') :
        account.windows.length === 0 ? h('span.quiet', null, 'Usage not read yet') :
          h('div.ladders', null, account.windows.filter((window) => MAIN_WINDOWS.includes(window.id)).map((window) => [
            h('span.quiet', null, window.id === 'five_hour' ? '5h' : '7d'), ladder(window, now), reading(window)]))),
    switchButton(account))

const loginRow = (global) =>
  global.status !== 'login' && global.status !== 'unmanaged' &&
  h('li.account', null, jack(null), h('div.what', null, h('strong', null, '/login'), h('span.quiet', null, 'The account Claude Code is signed in to')),
    h('button', { 'data-key': 'login', 'aria-label': 'Switch to the /login account', onclick: (event) => switchTo(event.currentTarget, null) }, 'Switch'))

live(document.querySelector('#app'), view)
