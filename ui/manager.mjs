import { act, removeAccount, rename, replaceToken, switchTo, uninstall } from './actions.mjs'
import { request } from './bridge.mjs'
import { historyChart } from './chart.mjs'
import { h } from './dom.mjs'
import { live } from './live.mjs'
import { jack } from './meters.mjs'
import { accountOf, addButton, banners, emptyState, MAIN_WINDOWS, meters, pinGroups, readButton, readingLine, stateSentence, switchButton, wrongOf } from './parts.mjs'
import { drawCords, patchBay } from './patchbay.mjs'
import { createTabs } from './tabs.mjs'

const root = document.querySelector('#app')
let selected = null
/** History of the selected account, reloaded when a new reading arrives. */
let history = { key: '', windows: [] }
let latest = null
const tabs = createTabs('Seatkeeper', () => page.draw())

function view(snapshot) {
  latest = snapshot
  const { accounts, sessions, global } = snapshot
  if (!accounts.length) return [banners(snapshot), emptyState(snapshot)]
  const account = accountOf(snapshot, selected) ?? accountOf(snapshot, global.accountId) ?? accounts[0]
  const wrong = wrongOf(snapshot).length
  return [
    h('header.top', null, h('h1', null, stateSentence(snapshot)),
      h('span.quiet', null, `${sessions.length} running, `, wrong ? `${wrong} on the wrong account` : 'all where they should be'),
      global.status !== 'login' && global.status !== 'unmanaged' && h('button', { 'data-key': 'login', onclick: (event) => switchTo(event.currentTarget, null) }, 'Use /login instead'),
      addButton(snapshot)),
    banners(snapshot),
    tabs([
      { id: 'board', label: 'Board', alerts: wrong, content: () => h('div.desk', null,
        h('section.bay-card', null, h('h2', null, 'Patch bay'), patchBay(snapshot, account.id, select),
          h('p.legend.quiet', null, h('span.key.solid'), 'in use', h('span.key.dashed'), 'where it should be', h('span.key.dotted'), 'probably')),
        detail(account, snapshot)) },
      { id: 'pins', label: 'Pins', content: () => h('div.columns', null, pinGroups(snapshot)) },
      { id: 'setup', label: 'Setup', content: () => h('div.columns', null, files(snapshot), launcher(snapshot)) }
    ])
  ]
}

function select(id) {
  selected = id
  page.draw()
}

const detail = (account, { now, global }) =>
  h('section', { class: `deck slot-${account.slot}` },
    h('header', null, jack(account, { large: true }), h('div', null, h('h1', null, account.name), readingLine(account, now)),
      readButton(account), account.id !== global.accountId && switchButton(account, true)),
    meters(account, now),
    h('div.history', { 'data-history': account.id }),
    h('footer', null,
      h('button.small', { 'data-key': 'rename', onclick: () => rename(account) }, 'Rename'),
      h('button.small', { 'data-key': 'replace', onclick: () => replaceToken(account) }, 'Replace token'),
      h('button.small', { 'data-key': 'remove', onclick: () => removeAccount(account) }, 'Remove')))

const files = ({ global, ...snapshot }) =>
  h('section', null, h('header', null, h('h2', null, 'Settings files')),
    h('p.quiet', null, 'Switching writes the token to each of these.'),
    h('ul.rows', null, global.targets.map((target) => {
      const account = accountOf(snapshot, target.accountId)
      const text = { missing: 'No settings file yet', unreadable: '▲ Not valid JSON', none: 'No token: uses /login' }[target.status] ?? account?.name ?? 'A token not saved here'
      return h('li', null, jack(account), h('div.what', null, h('strong', null, target.label), h('span.quiet', { title: target.file }, text)))
    })))

function launcher({ shim, ...snapshot }) {
  return h('section', null,
    h('header', null, h('h2', null, 'Launch coverage'),
      h('button.small', { 'data-key': 'shim', onclick: (event) => shim.installed
        ? act(event.currentTarget, 'removeShim', {}, 'Launcher removed.')
        : act(event.currentTarget, 'installShim', {}, 'Launcher installed.') }, shim.installed ? 'Remove launcher' : 'Install launcher')),
    h('p.quiet', null, 'Pins apply to Claude terminals Orca starts. Bots, chat sessions and resumed sessions need the launcher.'),
    shim.installed && h('p.quiet', null, 'Set it as the Claude command in Orca\'s Settings under Agents. Clear that setting before removing it.', h('code', null, shim.path)),
    h('button.link', { 'data-key': 'uninstall', onclick: () => uninstall({ shim, ...snapshot }) }, 'Restore settings and remove all data'))
}

async function after(snapshot) {
  const bay = root.querySelector('.bay')
  if (!bay) return
  drawCords(bay, snapshot)
  resize.disconnect()
  resize.observe(root)
  const id = root.querySelector('[data-history]').dataset.history
  const account = accountOf(snapshot, id)
  const key = `${id} ${account.check?.at}`
  drawHistory()
  if (history.key === key) return
  const windows = await Promise.all(MAIN_WINDOWS.map((window) => request('historyOf', { id, window }))).catch(() => null)
  if (!windows || root.querySelector('[data-history]')?.dataset.history !== id) return
  history = { key, id, windows }
  drawHistory()
}

function drawHistory() {
  const slot = root.querySelector('[data-history]')
  if (!slot || history.id !== slot.dataset.history) return
  const account = accountOf(latest, history.id)
  const width = Math.floor((slot.clientWidth - 20) / (slot.clientWidth > 560 ? 2 : 1))
  slot.replaceChildren(...history.windows.map((item) =>
    historyChart(item, account.windows.find((window) => window.id === item.window), { width, now: Date.now(), slot: account.slot })))
}

let lastWidth = 0
const resize = new ResizeObserver(() => {
  const bay = root.querySelector('.bay')
  if (!bay || root.clientWidth === lastWidth) return
  lastWidth = root.clientWidth
  drawCords(bay, latest)
  drawHistory()
})

// The file holds nothing to show; asking for it tells Orca that the editor is ready.
orca.document?.get().catch(() => {})

const page = live(root, view, after)
