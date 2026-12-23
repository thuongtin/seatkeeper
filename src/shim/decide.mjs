/**
 * Prints one line saying which --settings file this launch gets, always starting with `seatkeeper:`.
 * The launcher takes any other output, or none, as a sign that the program running this is no good.
 *
 *   seatkeeper:pin:<file>    seatkeeper:none    seatkeeper:none:<note>    seatkeeper:failed:<note>
 *
 * Notes are fixed words. An error text could quote part of a file that holds a token.
 */
import fs from 'node:fs'
import path from 'node:path'
import { findOrca, findOwner } from './owner.mjs'
import { findPin, inheritedPin, isManagementCommand, mayInherit, settingsFor, splitSettings } from './route.mjs'

const root = path.dirname(import.meta.dirname)
const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(root, ...parts), 'utf8'))

/** Runs a step whose failure has a name. */
function step(note, work) {
  try {
    return work()
  } catch {
    throw Object.assign(new Error(note), { note })
  }
}

/** Another program than Orca's own may be running this, so the plugin leaves the place of Orca's command here. */
function recordedOrca() {
  try {
    return fs.readFileSync(path.join(root, 'bin', 'orca-command'), 'utf8').trim()
  } catch {
    return null
  }
}

async function decide(args) {
  if (isManagementCommand(args)) return 'none'
  const { pins, bots } = step('routes', () => readJson('routes.json'))
  const cwd = process.cwd()
  let pin = step('routes', () => findPin(pins, { cwd, args }, bots))
  if (!pin && mayInherit(pins, { cwd, args }, bots)) {
    const orca = findOrca(process.env, process.execPath, recordedOrca())
    const owner = await findOwner(orca, cwd, { memory: path.join(root, 'owners.json') })
    if (!owner.known) return 'none:owner-unknown'
    pin = inheritedPin(pins, owner.botId)
  }
  if (!pin) return 'none'
  step('pin-file', () => readJson('pins', `${pin.fp}.json`))
  const { settings } = splitSettings(args)
  return `pin:${step('settings', () => settingsFor(pin, settings, { cwd, pinsDir: path.join(root, 'pins'), mergedDir: path.join(root, 'merged') }))}`
}

const answer = await decide(process.argv.slice(2)).catch((error) => `failed:${error.note ?? 'other'}`)
process.stdout.write(`seatkeeper:${answer}\n`)
