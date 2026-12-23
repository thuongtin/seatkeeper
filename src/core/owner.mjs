/**
 * Which bot made a workspace, asked from Orca's own command line: the plugin API does not tell. Runs
 * in the plugin worker and, copied beside the shim, before Claude Code starts, so it imports nothing
 * but Node. Every question has a time limit, and no answer is never an error.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

/** Orca normally answers in a tenth of a second. A launch must not wait much longer than that. */
export const TIME_LIMIT = 1500
const MAX_ROWS = 5000

/**
 * The command line of the Orca that runs this. PATH is not searched: on Linux `orca` can be the
 * screen reader.
 */
export function findOrca(env, runtime) {
  const app = /^(.*?\.app\/Contents)\//.exec(runtime)?.[1]
  const files = [
    env.ORCA_CLI_COMMAND,
    env.ORCA_CLI_BIN_DIR && path.join(env.ORCA_CLI_BIN_DIR, 'orca'),
    app ? path.join(app, 'Resources', 'bin', 'orca') : path.join(path.dirname(runtime), 'resources', 'bin', 'orca')
  ]
  return files.find((file) => file && path.isAbsolute(file) && isProgram(file)) ?? null
}

function isProgram(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

/** @returns {Promise<any>} the `result` of a command, or null when there is none in time. */
function ask(orca, args, { cwd, env = process.env, limit = TIME_LIMIT }) {
  if (!orca) return Promise.resolve(null)
  return new Promise((resolve) => {
    const { ELECTRON_RUN_AS_NODE, ...rest } = env
    const child = execFile(orca, [...args, '--environment', 'local', '--json'], { cwd, env: rest, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      clearTimeout(timer)
      try {
        const answer = JSON.parse(stdout)
        resolve(!error && answer.ok === true ? answer.result ?? null : null)
      } catch {
        resolve(null)
      }
    })
    // A program it started could keep the pipes open after it is killed, so they are let go as well.
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      child.stdout.destroy()
      child.stderr.destroy()
      child.unref()
      resolve(null)
    }, limit)
  })
}

const botIn = (row) => (typeof row.botOwner?.botId === 'string' ? row.botOwner.botId : null)

/** The bot that made the workspace holding `cwd`, or null. */
export async function ownerOf(orca, cwd, options = {}) {
  const row = (await ask(orca, ['worktree', 'current'], { ...options, cwd }))?.worktree
  return row?.hostId === 'local' ? botIn(row) : null
}

/** Every workspace on this computer with the bot that made it, or null when Orca did not answer. */
export async function listOwners(orca, options = {}) {
  const rows = (await ask(orca, ['worktree', 'ps', '--limit', String(MAX_ROWS)], options))?.worktrees
  if (!Array.isArray(rows)) return null
  return rows
    .filter((row) => row?.hostId === 'local' && typeof row.path === 'string')
    .map((row) => ({ dir: row.path, botId: botIn(row) }))
}
