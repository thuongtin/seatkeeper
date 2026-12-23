/** Prints the --settings file for this launch, or nothing. Any failure leaves the launch unpinned. */
import fs from 'node:fs'
import path from 'node:path'
import { findOrca, ownerOf } from './owner.mjs'
import { findPin, inheritedPin, isManagementCommand, mayInherit, settingsFor, splitSettings } from './route.mjs'

const root = path.dirname(import.meta.dirname)
const args = process.argv.slice(2)
if (!isManagementCommand(args)) {
  const { pins, bots } = JSON.parse(fs.readFileSync(path.join(root, 'routes.json'), 'utf8'))
  const cwd = process.cwd()
  let pin = findPin(pins, { cwd, args }, bots)
  if (!pin && mayInherit(pins, { cwd, args }, bots)) pin = inheritedPin(pins, await ownerOf(findOrca(process.env, process.execPath), cwd))
  if (pin) {
    const { settings } = splitSettings(args)
    process.stdout.write(
      settingsFor(pin, settings, { cwd, pinsDir: path.join(root, 'pins'), mergedDir: path.join(root, 'merged') })
    )
  }
}
