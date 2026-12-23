import { createApp } from './core/app.mjs'
import { resolvePaths } from './core/paths.mjs'
import { redact } from './core/token.mjs'
import { openVault } from './core/vault.mjs'
import { statusItem, summary } from './status.mjs'

const TICK = 60_000
const FIRST_TICK = 5_000

/** Requests the panels may make, by name. Each one maps to an app method of the same name. */
const READS = ['snapshot', 'historyOf', 'avatarOf']
const CHANGES = [
  'addAccount', 'adoptCurrent', 'replaceToken', 'renameAccount', 'removeAccount', 'switchTo',
  'setPin', 'removePin', 'measureAccount', 'restartSession', 'installShim', 'removeShim', 'uninstall'
]

let stop = () => {}

/**
 * Starting only reads. Nothing on disk changes until the person acts in the panel or leaves an import
 * file, except that a launcher they installed is kept at the version of the plugin.
 */
export default function activate(orca) {
  const log = (text) => orca.log(redact(text))
  let opening = null
  const app = () => (opening ??= open(orca, log).catch((error) => {
    opening = null
    throw error
  }))

  const refreshStatus = async () => {
    const item = statusItem(await (await app()).snapshot())
    await orca.host.call('statusBar.update', { id: 'usage', ...item })
  }
  const changed = () => {
    orca.panels.post('changed')
    refreshStatus().catch((error) => log(`Status bar: ${error.message}`))
  }

  for (const name of READS) orca.panels.handle(name, async (input) => (await app())[name](input ?? {}))
  for (const name of CHANGES) {
    orca.panels.handle(name, async (input) => {
      try {
        return (await (await app())[name](input ?? {})) ?? null
      } catch (error) {
        throw new Error(redact(error.message))
      } finally {
        changed()
      }
    })
  }

  orca.commands.register('seatkeeper.status', async () => summary(await (await app()).snapshot()))
  orca.commands.register('seatkeeper.measure', async () => {
    const current = await app()
    const { accounts } = await current.snapshot()
    const active = accounts.find((account) => account.active)
    if (!active) return 'No saved account is active.'
    const reading = await current.measureAccount({ id: active.id })
    changed()
    return reading?.message ?? summary(await current.snapshot())
  })

  orca.hooks.on('agent.launch.before', async (event, next) => {
    if (event.agent !== 'claude') return
    const command = await (await app()).pinLaunch(event)
    if (command !== event.command) return next({ ...event, command })
  })

  let busy = false
  let shimChecked = false
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      const current = await app()
      if (!shimChecked) {
        shimChecked = true
        if (await current.refreshShim()) log('The launcher was brought up to date.')
      }
      const imported = await current.importFile()
      if (imported) log(imported.ok ? 'Import finished.' : `Import failed: ${imported.error}`)
      await current.restartWaiting()
      await current.autoMeasure()
      changed()
    } catch (error) {
      log(`Background check failed: ${error.message}`)
    } finally {
      busy = false
    }
  }
  const first = setTimeout(tick, FIRST_TICK)
  const every = setInterval(tick, TICK)
  first.unref()
  every.unref()
  stop = () => {
    clearTimeout(first)
    clearInterval(every)
  }
}

export function deactivate() {
  stop()
}

async function open(orca, log) {
  const paths = resolvePaths()
  return createApp({
    paths,
    vault: await openVault(orca.host, paths.root),
    host: orca.host,
    runtime: process.execPath,
    sources: import.meta.dirname,
    log
  })
}
