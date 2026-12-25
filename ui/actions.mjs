import { request } from './bridge.mjs'
import { combobox } from './combobox.mjs'
import { cta, reset, track } from './cta.mjs'
import { h } from './dom.mjs'
import { face } from './faces.mjs'
import { icon } from './icons.mjs'
import { jack } from './meters.mjs'
import { folderPin, isPath, match, quotaText, targetsOf } from './suggest.mjs'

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
function dialog({ title, body, submit, symbol, busy = 'Saving', danger = false, run, done, ...props }) {
  const error = h('p.error', { role: 'alert' })
  reset('submit')
  const confirm = cta({ key: 'submit', tone: danger ? 'danger' : 'primary', icon: symbol, label: submit, type: 'submit' })
  const cancel = cta({ key: 'cancel', label: 'Cancel', onclick: () => box.close() })
  const form = h('form', {
    // What was wrong with the last attempt does not describe the fields once they change.
    oninput: () => { error.textContent = '' },
    onchange: () => { error.textContent = '' },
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
  const box = h('dialog', { ...props, onclose: () => box.remove(), 'aria-label': title }, form)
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

/** Folder names from the worker, or the folders Orca already knows when it cannot list them. */
async function folderOptions(text, snapshot) {
  const found = await request('listFolders', { path: text }).catch(() => ({ failed: true }))
  const base = found.base ?? text.trimStart().slice(0, text.trimStart().lastIndexOf('/') + 1)
  const typed = text.trimStart().slice(base.length)
  const option = (dir, name) => {
    const pin = folderPin(snapshot.pins, dir)
    return { open: true, text: `${dir}/`, label: name, detail: dir, note: pin && pinnedTo(snapshot, pin) }
  }
  if (found.failed) {
    const known = (snapshot.projects ?? []).flatMap((project) => {
      const dir = [project.folder, project.path].find((item) => item?.startsWith(text.trim()))
      return dir ? [option(dir, project.name)] : []
    })
    return { options: known, message: `This folder cannot be listed.${known.length ? ' Showing folders Orca already knows.' : ''}` }
  }
  const options = found.folders.map((name) => option(`${base}${name}`, name))
  return {
    options,
    active: typed && options.length ? 0 : -1,
    message: found.more ? 'Not every folder is shown. Type more of the name.'
      : options.length ? '' : typed ? `No folder here starts with "${typed}".` : 'No folders inside.'
  }
}

const pinnedTo = (snapshot, pin) => `Pinned to ${snapshot.accounts.find((account) => account.id === pin.accountId)?.name}`

/** The account field. It starts on `accountId`, or on the first account. */
function accountBox(snapshot, accountId, onChange) {
  const accounts = snapshot.accounts.map((account) =>
    ({ value: account.id, name: account.name, text: account.name, label: account.name, detail: quotaText(account) }))
  const box = combobox({
    id: 'pin-account', label: 'Account', placeholder: 'Type to filter',
    chosen: accounts.find((option) => option.value === accountId) ?? accounts[0],
    suggest: (text, typed) => {
      const options = match(accounts, typed ? text : '').map((option) =>
        ({ ...option, art: jack(snapshot.accounts.find((item) => item.id === option.value)) }))
      return {
        options,
        active: typed ? (options.length ? 0 : -1) : options.findIndex((option) => option.value === box.chosen?.value),
        message: options.length ? '' : `No account matches "${text}".`
      }
    },
    hint: (chosen) => chosen?.detail,
    onChange
  })
  return Object.assign(box, { options: accounts })
}

const pickedAccount = (box) => {
  if (!box.chosen) throw new Error('Pick an account from the list.')
  return box.chosen
}

/** Another account for a pin that is there, without finding its project or bot again. */
export function changePin(snapshot, pin) {
  const account = accountBox(snapshot, pin.accountId)
  account.input.setAttribute('autofocus', '')
  let to = ''
  dialog({
    title: `Change the account for ${pin.label}`,
    submit: 'Change', symbol: 'pin', busy: 'Pinning',
    class: 'pin-dialog',
    onclick: account.outside,
    done: () => `${pin.label} is pinned to ${to}. Sessions started from now on use it.`,
    body: [account.node],
    run: () => {
      const chosen = pickedAccount(account)
      to = chosen.name
      return request('setPin', { kind: pin.kind, target: pin.target, accountId: chosen.value })
    }
  })
}

export function addPin(snapshot) {
  const targets = targetsOf(snapshot).map((item) => ({
    ...item,
    value: item.target, text: item.name, label: item.name, detail: item.folder,
    group: item.kind === 'bot' ? 'Bots' : 'Projects',
    note: item.pin && pinnedTo(snapshot, item.pin)
  }))
  const artOf = (option) => option.kind === 'bot' ? face(option.name, option.bot) : null

  /** Whether the account shown was filled in from a pin, and so may be taken back. */
  let fromPin = false
  const account = accountBox(snapshot, null, () => { fromPin = false })
  const target = combobox({
    id: 'pin-target', label: 'For', placeholder: targets.length ? 'Name, or a path such as ~/code' : 'A path such as ~/code/app',
    suggest: (text, typed) => {
      if (typed && isPath(text)) return folderOptions(text, snapshot)
      const found = match(targets, typed ? text : '')
      // Projects and bots stay together, the group with the best match first.
      const groups = [...new Set(found.map((item) => item.group))]
      const options = groups.flatMap((group) => found.filter((item) => item.group === group)).map((item) => ({ ...item, art: artOf(item) }))
      return {
        options,
        active: typed && text.trim() && options.length ? 0 : options.findIndex((item) => item.value === target.chosen?.value),
        message: options.length ? ''
          : text.trim() ? `No project or bot matches "${text.trim()}". For another folder, type a path starting with ~/ or /.`
            : 'Type a path starting with ~/ or /.'
      }
    },
    hint: (chosen, text) => chosen
      ? [chosen.detail, chosen.note].filter(Boolean).join(' · ')
      : isPath(text) ? 'Another folder. A Git project includes all of its worktrees.'
        : text.trim() ? 'Nothing is picked yet. Pick from the list, or type a path.' : 'A Git project includes all of its worktrees.',
    onChange: (chosen, text) => {
      const pin = chosen ? chosen.pin : isPath(text) ? folderPin(snapshot.pins, text) : null
      const pinned = pin && account.options.find((option) => option.value === pin.accountId)
      if (pinned) account.set(pinned)
      else if (fromPin) account.set(account.options[0])
      fromPin = Boolean(pinned)
    }
  })

  let said = ''
  dialog({
    title: 'Pin an account',
    submit: 'Pin', symbol: 'pin', busy: 'Pinning',
    class: 'pin-dialog',
    onclick: (event) => { target.outside(event); account.outside(event) },
    done: () => `${said} Sessions started from now on use it.`,
    body: [target.node, account.node],
    run: () => {
      const { chosen, text } = target
      if (!chosen && !isPath(text)) {
        throw new Error(text.trim() ? `"${text.trim()}" is not picked. Pick a project or bot from the list, or type a path.` : 'Choose a project, a bot or a folder.')
      }
      const to = pickedAccount(account)
      said = `${chosen?.name ?? text.trim()} is pinned to ${to.name}.`
      return request('setPin', { kind: chosen?.kind ?? 'project', target: chosen?.target ?? text.trim(), accountId: to.value })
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
