import { h, s } from './dom.mjs'
import { percent } from './format.mjs'
import { jack } from './meters.mjs'
import { accountOf, sessionRow } from './parts.mjs'

/** Accounts on the left, sessions on the right, and a cord for what each session really uses. */
export function patchBay(snapshot, selectedId, onSelect) {
  const { accounts, sessions } = snapshot
  const bay = h('div.bay', null,
    s('svg.cords', { 'aria-hidden': 'true' }),
    h('ul.sockets', { 'aria-label': 'Accounts' }, accounts.map((account) =>
      h('li', null, h('button', { class: `socket${account.id === selectedId ? ' selected' : ''}`, 'data-key': `select-${account.id}`, 'aria-pressed': String(account.id === selectedId), onclick: () => onSelect(account.id) },
        h('span.what', null, h('strong', null, account.name), h('span.quiet', null, headline(account))),
        account.active && h('span.on', null, 'ON'),
        h('span', { 'data-socket': account.id }, jack(account, { plugged: account.sessions > 0, large: true })))))),
    sessions.length
      ? h('ul.rows.lines', { 'aria-label': 'Running sessions' }, sessions.map((session) =>
        sessionRow(session, snapshot, h('span', { 'data-plug': session.pid }, jack(accountOf(snapshot, session.accountId))))))
      : h('p.quiet.none', null, 'No Claude Code session is running.'))
  return bay
}

function headline(account) {
  if (account.check?.status === 'invalid') return '▲ Token refused'
  const parts = account.windows.filter((window) => window.used !== null && ['five_hour', 'seven_day'].includes(window.id))
    .map((window) => `${window.id === 'five_hour' ? '5h' : '7d'} ${window.state === 'stale' ? '≥' : ''}${percent(window.used)}`)
  return parts.join(' · ') || 'No current reading'
}

/** Cords follow the layout, so they are drawn after it and again whenever it changes size. */
export function drawCords(bay, snapshot) {
  const svg = bay.querySelector('.cords')
  const box = bay.getBoundingClientRect()
  svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`)
  const place = (node) => {
    const r = node.getBoundingClientRect()
    return { left: r.left - box.left, right: r.right - box.left, y: r.top + r.height / 2 - box.top }
  }
  const cords = []
  for (const session of snapshot.sessions) {
    const plug = bay.querySelector(`[data-plug="${session.pid}"]`)
    const add = (id, kind) => {
      const socket = id && bay.querySelector(`[data-socket="${id}"]`)
      if (!socket || !plug) return
      const { right: x1, y: y1 } = place(socket)
      const { left: x2, y: y2 } = place(plug)
      const sag = 16 + Math.abs(y2 - y1) * 0.08
      const d = `M${x1} ${y1}C${x1 + (x2 - x1) * 0.45} ${y1 + sag} ${x1 + (x2 - x1) * 0.55} ${y2 + sag} ${x2} ${y2}`
      const slot = accountOf(snapshot, id).slot
      if (kind === 'cord') cords.push(s('path.cord-edge', { d }))
      cords.push(s(`path.${kind}.slot-${slot}`, { d }))
    }
    if (session.problem && session.expectedId !== session.accountId) add(session.expectedId, 'ghost')
    add(session.accountId, session.sure ? 'cord' : 'cord-unsure')
  }
  svg.replaceChildren(...cords)
}
