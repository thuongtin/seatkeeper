import { request } from './bridge.mjs'
import { h } from './dom.mjs'

const toast = () => document.querySelector('#toast')
let hide = 0

function say(text, bad = false) {
  const node = toast()
  node.textContent = text
  node.className = bad ? 'show bad' : 'show'
  clearTimeout(hide)
  hide = setTimeout(() => (node.className = ''), bad ? 8000 : 4000)
}

const messageOf = (error) => error?.message ?? 'Something went wrong.'

/** Runs one change from a button: the button waits, and the outcome is announced. */
export async function act(button, name, input, done) {
  button.disabled = true
  button.setAttribute('aria-busy', 'true')
  try {
    const result = await request(name, input)
    say(typeof done === 'function' ? done(result) : done)
  } catch (error) {
    say(messageOf(error), true)
  } finally {
    button.disabled = false
    button.removeAttribute('aria-busy')
  }
}

/** A dialog with a form. Errors stay in it, next to what the person typed. */
function dialog({ title, body, submit, danger = false, run, done }) {
  const error = h('p.error', { role: 'alert' })
  const confirm = h('button', { class: danger ? 'danger' : 'primary', type: 'submit' }, submit)
  const cancel = h('button', { type: 'button', onclick: () => box.close() }, 'Cancel')
  const form = h('form', {
    onsubmit: async (event) => {
      event.preventDefault()
      error.textContent = ''
      confirm.disabled = true
      confirm.setAttribute('aria-busy', 'true')
      try {
        const result = await run(Object.fromEntries(new FormData(form)))
        box.close()
        say(typeof done === 'function' ? done(result) : done)
      } catch (cause) {
        error.textContent = messageOf(cause)
      } finally {
        confirm.disabled = false
        confirm.removeAttribute('aria-busy')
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
    submit: 'Add account',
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
    submit: 'Save',
    done: 'Account added.',
    body: [nameField(), h('p.note', null, 'Takes the token from the Claude Code settings on this computer. It is not shown.')],
    run: ({ name }) => request('adoptCurrent', { name })
  })
}

export const rename = (account) => dialog({
  title: `Rename ${account.name}`, submit: 'Rename', done: 'Renamed.', body: nameField(account.name),
  run: ({ name }) => request('renameAccount', { id: account.id, name })
})

export const replaceToken = (account) => dialog({
  title: `Replace the token for ${account.name}`, submit: 'Replace', done: 'Token replaced.',
  body: [tokenField(), h('p.note', null, 'Pinned sessions that are running keep the old token until they restart.')],
  run: ({ token }) => request('replaceToken', { id: account.id, token })
})

export const removeAccount = (account) => dialog({
  title: `Remove ${account.name}?`, submit: 'Remove', danger: true, done: `${account.name} removed.`,
  body: h('p', null, `Its saved token, usage history${account.pins ? ` and ${account.pins} ${account.pins === 1 ? 'pin' : 'pins'}` : ''} are deleted from this computer. The token itself stays valid until it is revoked in your Claude account.`),
  run: () => request('removeAccount', { id: account.id })
})

export function switchTo(button, account) {
  return act(button, 'switchTo', { id: account?.id ?? null }, ({ skipped }) =>
    (account ? `Switched to ${account.name}. Running sessions use it from their next request.` : 'Switched to /login. Restart running sessions.') +
    (skipped.length ? ` ${skipped.length} Orca profile without settings was skipped.` : ''))
}

export const measure = (button, account) =>
  act(button, 'measureAccount', { id: account.id }, (result) => result?.message ?? `Usage of ${account.name} read.`)

export const restart = (button, session) =>
  act(button, 'restartSession', { pid: session.pid, startedAt: session.startedAt }, ({ restarted, gone }) =>
    restarted ? 'Ready. Send the chat a message to continue on the right account.'
      : gone ? 'This session is already right, or has ended.' : 'It will restart once it is idle.')

export const keepRunning = (button, session) =>
  act(button, 'restartSession', { pid: session.pid, startedAt: session.startedAt, cancel: true }, 'It will not be restarted.')

export function restartAll(button, sessions) {
  return act(button, 'restartSessions', { sessions: sessions.map(({ pid, startedAt }) => ({ pid, startedAt })) }, ({ restarted, waiting }) =>
    [restarted && `${restarted} ready for ${restarted === 1 ? 'its' : 'their'} next message.`, waiting && `${waiting} will restart once idle.`].filter(Boolean).join(' ') || 'Nothing left to restart.')
}

export function addPin(snapshot) {
  const bots = snapshot.bots.map((bot) => h('option', { value: `bot:${bot.id}` }, bot.name))
  const projects = (snapshot.projects ?? []).map((project) => h('option', { value: `project:${project.path}` }, project.name))
  const folder = field('Folder path', h('input', { name: 'folder', autocomplete: 'off', placeholder: '~/code/app' }))
  folder.hidden = Boolean(projects.length || bots.length)
  dialog({
    title: 'Pin an account',
    submit: 'Pin',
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
  submit: 'Restore and remove',
  danger: true,
  done: ({ kept }) => kept.length ? 'Removed. Settings another tool changed were left as they are.' : 'Removed. You can now uninstall the plugin.',
  body: [
    h('p', null, 'Claude Code settings get back the token they had before the first switch. Saved accounts, pins and usage history are deleted.'),
    snapshot.shim.installed && h('p.warn', null, 'First clear the Claude command in Orca\'s Settings, or the PATH entry, that points to the launcher. Claude would not start without it.')
  ],
  run: () => request('uninstall')
})
