/**
 * Which bot is behind a workspace, asked from Orca's own command line: the plugin API does not tell. Runs
 * in the plugin worker and, copied beside the shim, before Claude Code starts, so it imports nothing
 * but Node and the file copied with it. Every question has a time limit, and no answer is never an error.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { isInside } from './route.mjs'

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
function ask(orca, args, { env = process.env, limit = TIME_LIMIT }) {
  if (!orca) return Promise.resolve(null)
  return new Promise((resolve) => {
    const { ELECTRON_RUN_AS_NODE, ...rest } = env
    const child = execFile(orca, [...args, '--environment', 'local', '--json'], { env: rest, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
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

/**
 * The bot behind a workspace: the one that made it or, when a worker made it for its own worker, the
 * one behind the workspace that worker ran in. Nesting done by hand says nothing about who made it.
 */
function botBehind(row, byId) {
  const seen = new Set()
  while (row && !seen.has(row)) {
    if (typeof row.botOwner?.botId === 'string') return row.botOwner.botId
    seen.add(row)
    const { origin, parentWorktreeId, parentWorktreeInstanceId } = row.lineage ?? {}
    const parent = origin === 'orchestration' ? byId.get(parentWorktreeId) : null
    // Another workspace may since have been made at the same path.
    row = parent?.instanceId === parentWorktreeInstanceId ? parent : null
  }
  return null
}

const realDir = (dir) => {
  try {
    return fs.realpathSync.native(dir)
  } catch {
    return dir
  }
}

/** Every workspace on this computer with the bot behind it, or null when Orca did not answer. */
export async function listOwners(orca, options = {}) {
  const all = (await ask(orca, ['worktree', 'list', '--limit', String(MAX_ROWS)], options))?.worktrees
  if (!Array.isArray(all)) return null
  const rows = all.filter((row) => row?.hostId === 'local' && typeof row.path === 'string')
  const byId = new Map(rows.map((row) => [row.id, row]))
  return rows.map((row) => ({ dir: realDir(row.path), botId: botBehind(row, byId) }))
}

/** The bot behind the workspace holding `cwd`, or null. The innermost workspace decides. */
export function ownerAt(owners, cwd) {
  const here = realDir(cwd)
  const [row] = owners.filter(({ dir }) => isInside(here, dir)).sort((a, b) => b.dir.length - a.dir.length)
  return row?.botId ?? null
}

export const ownerOf = async (orca, cwd, options) => ownerAt((await listOwners(orca, options)) ?? [], cwd)
