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
export function findOrca(env, runtime, recorded = null) {
  const app = /^(.*?\.app\/Contents)\//.exec(runtime)?.[1]
  const resources = /^(.*?\/resources)\//.exec(runtime)?.[1]
  const files = [
    env.ORCA_CLI_COMMAND,
    env.ORCA_CLI_BIN_DIR && path.join(env.ORCA_CLI_BIN_DIR, 'orca'),
    app ? path.join(app, 'Resources', 'bin', 'orca') : path.join(resources ?? path.join(path.dirname(runtime), 'resources'), 'bin', 'orca'),
    recorded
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

/** The innermost of `rows` holding a folder that is already resolved. */
const innermost = (rows, here) => rows.filter(({ dir }) => isInside(here, dir)).sort((a, b) => b.dir.length - a.dir.length)[0] ?? null

/** The bot behind the workspace holding `cwd`, or null. The innermost workspace decides. */
export const ownerAt = (owners, cwd) => innermost(owners, realDir(cwd))?.botId ?? null

/** The same, asked from Orca now. Launchers installed by 0.5.0 and earlier use it until they are replaced. */
export const ownerOf = async (orca, cwd, options) => ownerAt((await listOwners(orca, options)) ?? [], cwd)

/** Tells a folder from a later one at the same path. The device is left out: it changes when a disk is plugged in again. */
function identityOf(dir) {
  try {
    const { ino, birthtimeMs } = fs.statSync(dir, { bigint: true })
    return `${ino}:${birthtimeMs}`
  } catch {
    return null
  }
}

/** Keeps the owners for launches Orca does not answer in time. Losing this file costs nothing. */
export function rememberOwners(file, owners) {
  const temp = `${file}.${process.pid}.tmp`
  try {
    const rows = owners.map(({ dir, botId }) => ({ dir, botId, identity: identityOf(dir) })).filter((row) => row.identity)
    const text = `${JSON.stringify({ version: 1, rows })}\n`
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return
    fs.writeFileSync(temp, text, { mode: 0o600 })
    fs.renameSync(temp, file)
  } catch {
    fs.rmSync(temp, { force: true })
  }
}

/** @returns {{ botId: string | null, known: boolean }} what was remembered, if it is still about this folder. */
export function recallOwner(file, cwd) {
  const unknown = { botId: null, known: false }
  try {
    const { version, rows } = JSON.parse(fs.readFileSync(file, 'utf8'))
    const here = realDir(cwd)
    const row = version === 1 ? innermost(rows, here) : null
    if (!row || row.identity !== identityOf(row.dir)) return unknown
    // A repository further in is a newer workspace, about which nothing is remembered.
    for (let dir = here; dir !== row.dir; dir = path.dirname(dir)) if (fs.existsSync(path.join(dir, '.git'))) return unknown
    return { botId: row.botId, known: true }
  } catch {
    return unknown
  }
}

/** Asks Orca, and falls back on what it said before. `known` is false when neither can tell. */
export async function findOwner(orca, cwd, { memory, ...options }) {
  const owners = await listOwners(orca, options)
  if (!owners) return recallOwner(memory, cwd)
  rememberOwners(memory, owners)
  return { botId: ownerAt(owners, cwd), known: true }
}
