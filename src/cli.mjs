#!/usr/bin/env node
/**
 * Seatkeeper without its panel, for an Orca server that runs no plugins. Same accounts, same files.
 * Tokens are never arguments, which `ps` would show, and never printed.
 */
import { createApp } from './core/app.mjs'
import { listDir } from './core/fsx.mjs'
import { resolvePaths } from './core/paths.mjs'
import { redact } from './core/token.mjs'
import { openVault } from './core/vault.mjs'
import { summary } from './status.mjs'
import path from 'node:path'

const HELP = `Usage: seatkeeper <command>

  status             Accounts, their last readings and the running sessions
  usage [name]       Read the limits of one account, or of all, now
  switch <name>      Use this account for every session without a pin
  switch --login     Go back to the normal sign-in
  import             Take over ~/.config/seatkeeper/import.json, then delete it
  remove-all         Put the settings files back and delete everything saved`

/** What the panel's host would answer on a computer with no key store and no plugin settings. */
const host = {
  call: async (method) => {
    if (method === 'secrets.protection') return { status: 'none' }
    if (method === 'settings.get') return { settings: {} }
    throw new Error(`${method} needs Orca.`)
  }
}

async function open() {
  const paths = resolvePaths()
  const app = createApp({ paths, vault: await openVault(host, paths.root), host, runtime: process.execPath, sources: import.meta.dirname, log: console.error })
  const { accounts } = await app.snapshot()
  // The plugin keeps tokens in Orca's encrypted secrets, which only the plugin can read.
  if (accounts.length && !(await listDir(path.join(paths.root, 'vault'))).length) {
    throw new Error('The Seatkeeper plugin manages the accounts on this computer. Use its panel.')
  }
  return app
}

function timeLeft(ms) {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  const [days, hours] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24]
  return days ? `${days} d ${hours} h` : hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`
}

function describe({ now, accounts, sessions, ...rest }) {
  const nameOf = (id) => accounts.find((account) => account.id === id)?.name
  const lines = [summary({ accounts, sessions, ...rest }), '']
  for (const { name, active, windows, check, readAt } of accounts) {
    lines.push(`${active ? '*' : ' '} ${name}${readAt ? `, read ${timeLeft(now - readAt)} ago` : ''}`)
    for (const { label, used, state, resetsAt } of windows) {
      const amount = used === null ? 'has reset since the last reading' : `${state === 'stale' ? 'at least ' : ''}${Math.round(used * 100)}%`
      lines.push(`    ${label}: ${amount}${resetsAt > now ? `, resets in ${timeLeft(resetsAt - now)}` : ''}`)
    }
    if (check?.message) lines.push(`    ${check.message}`)
  }
  lines.push('', `${sessions.length} running ${sessions.length === 1 ? 'session' : 'sessions'}`)
  for (const { pid, title, accountId, otherToken, sure, problem } of sessions) {
    const account = nameOf(accountId) ?? (otherToken ? 'a token not saved here' : 'its own sign-in')
    lines.push(`  ${pid} ${title}: ${sure ? '' : 'probably '}${account}${problem ? ' (wrong account)' : ''}`)
  }
  return lines.join('\n')
}

async function run([command, ...args]) {
  const name = args.join(' ')
  if (!['status', 'usage', 'switch', 'import', 'remove-all'].includes(command)) {
    console.log(HELP)
    return command === undefined || command === 'help' || command === '--help'
  }
  const app = await open()
  const find = async () => {
    const account = (await app.snapshot()).accounts.find((item) => item.name.toLowerCase() === name.toLowerCase())
    if (!account) throw new Error(name ? `There is no account named ${name}.` : 'Name an account.')
    return account
  }
  let good = true
  if (command === 'usage') {
    const wanted = name ? [await find()] : (await app.snapshot()).accounts
    for (const { id } of wanted) good = (await app.measureAccount({ id }))?.status !== 'failed' && good
  }
  if (command === 'switch') await app.switchTo({ id: name === '--login' ? null : (await find()).id })
  if (command === 'import') {
    const result = await app.importFile()
    if (!result) throw new Error('There is no import.json in the Seatkeeper folder.')
    if (!result.ok) throw new Error(result.error)
  }
  if (command === 'remove-all') {
    const { kept } = await app.uninstall()
    console.log(kept.length ? `Removed. Changed by another tool and left alone: ${kept.join(', ')}.` : 'Removed.')
    return true
  }
  console.log(describe(await app.snapshot()))
  return good
}

try {
  if (!(await run(process.argv.slice(2)))) process.exitCode = 1
} catch (error) {
  console.error(redact(error.message))
  process.exitCode = 1
}
