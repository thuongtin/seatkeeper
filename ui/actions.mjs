import { request } from './bridge.mjs'
import { cta, reset, track } from './cta.mjs'
import { h } from './dom.mjs'
import { icon } from './icons.mjs'

const toast = () => document.querySelector('#toast')
let hide = 0

function say(text, bad = false) {
  const node = toast()
  node.replaceChildren(icon(bad ? 'alert' : 'done'), h('span', null, text))
  node.className = bad ? 'show bad' : 'show'
  clearTimeout(hide)
  hide = setTimeout(() => (node.className = ''), bad ? 8000 : 4000)
}

const messageOf = (error) => error?.message ?? 'Something went wrong.'

/** Runs one change from a button: the button shows how it goes, and the outcome is announced. */
export async function act(button, name, input, done, labels = {}) {
  return perform(button, labels, () => request(name, input), done)
}

async function perform(button, { busy = 'Working', done: short = 'Done', failed }, job, done) {
  try {
    const result = await track(button.dataset.key, { busy, done: short, failed }, job)
    say(typeof done === 'function' ? done(result) : done)
    return true
  } catch (error) {
    say(messageOf(error), true)
    return false
  }
}

/** A dialog with a form. Errors stay in it, next to what the person typed. */
function dialog({ title, body, submit, symbol, busy = 'Saving', danger = false, run, done }) {
  const error = h('p.error', { role: 'alert' })
  reset('submit')
  const confirm = cta({ key: 'submit', tone: danger ? 'danger' : 'primary', icon: symbol, label: submit, type: 'submit' })
  const cancel = cta({ key: 'cancel', label: 'Cancel', onclick: () => box.close() })
  const form = h('form', {
    onsubmit: async (event) => {
      event.preventDefault()
      error.textContent = ''
      if (confirm.dataset.phase === 'busy') return
      try {
        const result = await track('submit', { busy, done: 'Done' }, () => run(Object.fromEntries(new FormData(form))))
        box.close()
        say(typeof done === 'function' ? done(result) : done)
      } catch (cause) {
        error.textContent = messageOf(cause)
      }
    }
  }, h('h2', null, title), body, error, h('div.buttons', null, cancel, confirm))
  const box = h('dialog', { onclose: () => box.remove(), 'aria-label': title }, form)
  document.body.append(box)
  box.showModal()
}

const field = (label, control, hint) => h('label.field', null, h('span', null, label), control, hint && h('small', null, hint))

const tokenField = () =>
  field('Setup token',
    h('input', { name: 'token', type: 'password', required: true, autocomplete: 'off', spellcheck: 'false', placeholder: 'sk-ant-oat01-...' }),
    'Run claude setup-token in a terminal, sign in to the account, and paste what it prints.')

const nameField = (value = '') => field('Name', h('input', { name: 'name', required: true, maxlength: 40, autocomplete: 'off', value, placeholder: 'Work' }))

export function addAccount(snapshot) {
  const adoptable = snapshot.global.targets.some((target) => target.otherToken)
  dialog({
    title: 'Add account',
    submit: 'Add account', symbol: 'add', busy: 'Checking the token',
    done: 'Account added. Nothing was switched.',
    body: [
      nameField(),
      tokenField(),
      h('p.note', null, 'The token is checked with one very small Haiku request, which also starts the account\'s 5-hour window. ',
        snapshot.vault === 'keyring' ? 'It is kept in Orca\'s encrypted storage.' : 'This computer has no key store, so it is kept in a file only you can read.'),
      adoptable && h('p.note', null, 'Claude Code already has a token that is not saved here. ',
        h('button.link', { type: 'button', onclick: (event) => { event.target.closest('dialog').close(); adopt() } }, 'Save that one instead'))
    ],
    run: ({ name, token }) => request('addAccount', { name, token })
  })
}

function adopt() {
  dialog({
    title: 'Save the current token',
    submit: 'Save', symbol: 'key',
    done: 'Account added.',
    body: [nameField(), h('p.note', null, 'Takes the token from the Claude Code settings on this computer. It is not shown.')],
    run: ({ name }) => request('adoptCurrent', { name })
  })
}

export const rename = (account) => dialog({
  title: `Rename ${account.name}`, submit: 'Rename', symbol: 'rename', done: 'Renamed.', body: nameField(account.name),
  run: ({ name }) => request('renameAccount', { id: account.id, name })
})

export const replaceToken = (account) => dialog({
  title: `Replace the token for ${account.name}`, submit: 'Replace', symbol: 'key', busy: 'Checking the token', done: 'Token replaced.',
  body: [tokenField(), h('p.note', null, 'Pinned sessions that are running keep the old token until they restart.')],
  run: ({ token }) => request('replaceToken', { id: account.id, token })
})

export const removeAccount = (account) => dialog({
  title: `Remove ${account.name}?`, submit: 'Remove', symbol: 'remove', busy: 'Removing', danger: true, done: `${account.name} removed.`,
  body: h('p', null, `Its saved token, usage history${account.pins ? ` and ${account.pins} ${account.pins === 1 ? 'pin' : 'pins'}` : ''} are deleted from this computer. The token itself stays valid until it is revoked in your Claude account.`),
  run: () => request('removeAccount', { id: account.id })
})

/** The account just switched to, for a moment, so the page can show where it went. */
let landed = null
export const justLanded = (account) => account.id === landed

export async function switchTo(button, account) {
  landed = account?.id ?? null
  await act(button, 'switchTo', { id: landed }, ({ skipped }) =>
    (account ? `Switched to ${account.name}. Running sessions use it from their next request.` : 'Switched to /login. Restart running sessions.') +
    (skipped.length ? ` ${skipped.length} Orca profile without settings was skipped.` : ''), { busy: 'Switching', done: 'Switched' })
  setTimeout(() => (landed = null), 1200)
}

const seconds = (at) => `${Math.max(1, Math.ceil((at - Date.now()) / 1000))} s`

/** A refused token is an answer from the service, but not one to show a tick for. */
async function readOne({ id }) {
  const result = await request('measureAccount', { id })
  if (result?.message) throw new Error(result.message)
}

const REFRESH = { busy: 'Refreshing', done: 'Updated', failed: 'Failed' }

/** Takes a new reading. Right after the last try it only says how long to wait. */
export function refresh(button, account) {
  if (account.readableAt > Date.now()) {
    return say(`${account.name}: ${account.check.status === 'failed' ? 'last tried' : 'updated'} just now. Refresh again in ${seconds(account.readableAt)}.`)
  }
  return perform(button, REFRESH, () => readOne(account), `Usage of ${account.name} updated.`)
}

/** A few at a time: each reading starts Claude Code once. */
const LANES = 3

/** Reads every account not read just now. One failure does not stop the rest, and is named. */
export function refreshAll(button, accounts) {
  const open = accounts.filter((account) => !(account.readableAt > Date.now()))
  if (!open.length) return say(`Every account was tried just now. Refresh again in ${seconds(Math.min(...accounts.map((account) => account.readableAt)))}.`)
  const failed = []
  return perform(button, REFRESH, async (progress) => {
    const queue = [...open]
    let finished = 0
    const show = () => progress(`Refreshing ${finished} of ${open.length}`, finished / open.length)
    show()
    await Promise.all(Array.from({ length: LANES }, async () => {
      for (let account = queue.shift(); account; account = queue.shift()) {
        const one = account
        await track(`refresh-${one.id}`, REFRESH, () => readOne(one)).catch((error) => failed.push(`${one.name}: ${messageOf(error)}`))
        finished++
        show()
      }
    }))
    if (failed.length) throw new Error(`${open.length - failed.length} of ${open.length} updated. ${failed.join(' ')}`)
  }, `${open.length} ${open.length === 1 ? 'account' : 'accounts'} updated.`)
}

export const restart = (button, session) =>
  act(button, 'restartSession', { pid: session.pid, startedAt: session.startedAt }, ({ restarted, gone }) =>
    restarted ? 'Ready. Send the chat a message to continue on the right account.'
      : gone ? 'This session is already right, or has ended.' : 'It will restart once it is idle.', { busy: session.busy ? 'Queuing' : 'Restarting', done: session.busy ? 'Queued' : 'Ready' })

export const keepRunning = (button, session) =>
  act(button, 'restartSession', { pid: session.pid, startedAt: session.startedAt, cancel: true }, 'It will not be restarted.', { busy: 'Canceling', done: 'Canceled' })

/** One at a time, so the button can show how far it is. One failure does not stop the rest. */
export function restartAll(button, sessions) {
  const total = sessions.length
  const count = { restarted: 0, waiting: 0 }
  return perform(button, { busy: 'Restarting', done: 'All set' }, async (progress) => {
    let failed = null
    for (const [index, { pid, startedAt }] of sessions.entries()) {
      progress(total > 1 ? `Restarting ${index + 1} of ${total}` : 'Restarting', index / total)
      try {
        const { restarted, gone } = await request('restartSession', { pid, startedAt })
        if (restarted) count.restarted++
        else if (!gone) count.waiting++
      } catch (error) {
        failed = error
      }
    }
    if (failed) throw new Error(`Not every session could be restarted. ${messageOf(failed)}`)
  }, () => [count.restarted && `${count.restarted} ready for ${count.restarted === 1 ? 'its' : 'their'} next message.`,
    count.waiting && `${count.waiting} will restart once idle.`].filter(Boolean).join(' ') || 'Nothing left to restart.')
}

export function addPin(snapshot) {
  const bots = snapshot.bots.map((bot) => h('option', { value: `bot:${bot.id}` }, bot.name))
  const projects = (snapshot.projects ?? []).map((project) => h('option', { value: `project:${project.path}` }, project.name))
  const folder = field('Folder path', h('input', { name: 'folder', autocomplete: 'off', placeholder: '~/code/app' }))
  folder.hidden = Boolean(projects.length || bots.length)
  dialog({
    title: 'Pin an account',
    submit: 'Pin', symbol: 'pin', busy: 'Pinning',
    done: 'Pinned. Sessions started from now on use it.',
    body: [
      field('For', h('select', { name: 'target', onchange: (event) => { folder.hidden = event.target.value !== 'folder' } },
        projects.length > 0 && h('optgroup', { label: 'Projects' }, projects),
        bots.length > 0 && h('optgroup', { label: 'Bots' }, bots),
        h('option', { value: 'folder' }, 'Another folder')), 'A Git project includes all of its worktrees.'),
      folder,
      field('Account', h('select', { name: 'accountId' }, snapshot.accounts.map((account) => h('option', { value: account.id }, account.name))))
    ],
    run: ({ target, folder: typed, accountId }) => {
      const at = target.indexOf(':')
      return request('setPin', at < 0
        ? { kind: 'project', target: typed, accountId }
        : { kind: target.slice(0, at), target: target.slice(at + 1), accountId })
    }
  })
}

export const uninstall = (snapshot) => dialog({
  title: 'Remove everything Seatkeeper saved?',
  submit: 'Restore and remove', symbol: 'remove', busy: 'Restoring',
  danger: true,
  done: ({ kept }) => kept.length ? 'Removed. Settings another tool changed were left as they are.' : 'Removed. You can now uninstall the plugin.',
  body: [
    h('p', null, 'Claude Code settings get back the token they had before the first switch. Saved accounts, pins and usage history are deleted.'),
    snapshot.shim.installed && h('p.warn', null, 'First clear the Claude command in Orca\'s Settings, or the PATH entry, that points to the launcher. Claude would not start without it.')
  ],
  run: () => request('uninstall')
})
