/**
 * Programs that can run the launcher's script. Orca's own process cannot be assumed to: since 1.4.321
 * it can be a compiled program that refuses scripts. So each candidate is tried with the real script.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { listDir } from './fsx.mjs'

const PROBE_LIMIT = 10_000
/** A command that manages Claude Code: answered without reading pins or asking Orca. */
const PROBE = ['config']

/** Where Node.js usually is. An app started from the desktop often has a PATH without these. */
export const NODE_FOLDERS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']

/**
 * Possible programs, best first. Orca's main program is left out: if it ever stopped acting as Node,
 * trying it would open Orca's window.
 */
async function candidates({ env, current, folders }) {
  const contents = /^(.*?\.app\/Contents)\//.exec(current)?.[1]
  const inside = async (...parts) => {
    const dir = path.join(contents, ...parts)
    const apps = (await listDir(dir).catch(() => [])).filter((name) => /^[^()]+\.app$/.test(name))
    return apps.map((name) => path.join(dir, name, 'Contents', 'MacOS', name.slice(0, -4)))
  }
  return [...new Set([
    ...(contents ? [...await inside('Helpers'), ...await inside('Frameworks')] : []),
    current,
    ...[...(env.PATH ?? '').split(path.delimiter), ...folders].filter(path.isAbsolute).map((dir) => path.join(dir, 'node'))
  ])]
}

/** Whether `file` runs the script and gets its answer. */
export function canRun(file, script, { limit = PROBE_LIMIT } = {}) {
  return new Promise((resolve) => {
    execFile(file, [script, ...PROBE], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: limit, killSignal: 'SIGKILL' }, (error, stdout) => {
      resolve(!error && stdout.trim() === 'seatkeeper:none')
    }).stdin?.end()
  })
}

/** Every candidate that works, best first. */
export async function findRuntimes(script, options) {
  const files = []
  for (const file of await candidates(options)) {
    if (await fs.access(file, fs.constants.X_OK).then(() => true, () => false)) files.push(file)
  }
  const works = await Promise.all(files.map((file) => canRun(file, script)))
  return files.filter((_, i) => works[i])
}
