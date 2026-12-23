/**
 * Why launches went without their pin. The launcher leaves one small file per process, holding a fixed
 * word; the process then becomes Claude Code, so the file belongs to the session with that process id.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { isAlive, listDir, readText } from './fsx.mjs'

const DAY = 24 * 60 * 60_000
/** Starts are known to the second, and the note is written before Claude Code takes over. */
const SLACK = 2000
const LONGEST_START = 60_000

/** Notes that mean every pinned launch goes wrong, not only this one. */
const BROKEN = new Set(['no-runtime', 'routes', 'pin-file', 'other'])

export const isBroken = (note) => BROKEN.has(note.reason)

/** @returns {Promise<{ pid: number, at: number, reason: string }[]>} */
export async function readLaunches(paths) {
  const notes = []
  for (const name of await listDir(paths.launches)) {
    if (!/^\d+$/.test(name)) continue
    const file = path.join(paths.launches, name)
    const [text, stat] = await Promise.all([readText(file), fs.stat(file).catch(() => null)])
    if (text && stat) notes.push({ pid: Number(name), at: stat.mtimeMs, reason: text.trim() })
  }
  return notes
}

export const reasonFor = ({ pid, startedAt }, notes) =>
  notes.find((note) => note.pid === pid && note.at >= startedAt - SLACK && note.at <= startedAt + LONGEST_START)?.reason ?? null

/** Notes of sessions that ended are kept for a day, so the panel can still say that launches failed. */
export async function forgetLaunches(paths, now) {
  for (const { pid, at } of await readLaunches(paths)) {
    if (now - at > DAY && !isAlive(pid)) await fs.rm(path.join(paths.launches, String(pid)), { force: true })
  }
}
