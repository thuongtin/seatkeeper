/** Prints the --settings file for this launch, or nothing. Any failure leaves the launch unpinned. */
import fs from 'node:fs'
import path from 'node:path'
import { findPin, isManagementCommand, settingsFor, splitSettings } from './route.mjs'

const root = path.dirname(import.meta.dirname)
const args = process.argv.slice(2)
if (!isManagementCommand(args)) {
  const { pins, bots } = JSON.parse(fs.readFileSync(path.join(root, 'routes.json'), 'utf8'))
  const cwd = process.cwd()
  const pin = findPin(pins, { cwd, args }, bots)
  if (pin) {
    const { settings } = splitSettings(args)
    process.stdout.write(
      settingsFor(pin, settings, { cwd, pinsDir: path.join(root, 'pins'), mergedDir: path.join(root, 'merged') })
    )
  }
}
