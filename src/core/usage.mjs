import fs from 'node:fs/promises'
import path from 'node:path'
import { privateDir, readText, writeAtomic } from './fsx.mjs'
import { forecast } from './forecast.mjs'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const KEEP = 30 * DAY
/** The service rounds reset times, so the same window can differ by a few seconds. */
const SAME_WINDOW = 2 * MINUTE
export const STALE_AFTER = 60 * MINUTE

const LABELS = {
  five_hour: '5-hour',
  seven_day: '7-day',
  seven_day_opus: '7-day Opus',
  seven_day_sonnet: '7-day Sonnet',
  seven_day_overage_included: '7-day with extra usage'
}
const ORDER = Object.keys(LABELS)

export const windowLabel = (id) => LABELS[id] ?? id.replaceAll('_', ' ').replace(/^\w/, (c) => c.toUpperCase())

const fileFor = (paths, accountId) => path.join(paths.history, `${accountId}.jsonl`)

export async function appendReading(paths, accountId, reading) {
  await privateDir(paths.history)
  await fs.appendFile(fileFor(paths, accountId), `${JSON.stringify(reading)}\n`, { mode: 0o600 })
}

/** @returns {Promise<{at: number, windows: import('./measure.mjs').Reading[]}[]>} oldest first */
export async function readHistory(paths, accountId, now) {
  const text = (await readText(fileFor(paths, accountId))) ?? ''
  const rows = []
  let dropped = 0
  for (const line of text.split('\n')) {
    if (!line) continue
    try {
      const row = JSON.parse(line)
      if (typeof row.at === 'number' && Array.isArray(row.windows) && row.at > now - KEEP) rows.push(row)
      else dropped++
    } catch {
      dropped++
    }
  }
  if (dropped > 200) {
    await writeAtomic(fileFor(paths, accountId), rows.map((row) => `${JSON.stringify(row)}\n`).join(''))
  }
  return rows.sort((a, b) => a.at - b.at)
}

export const removeHistory = (paths, accountId) => fs.rm(fileFor(paths, accountId), { force: true })

/** Readings of one limit window, split at every reset. The last item is the newest window. */
export function cyclesOf(history, id) {
  const cycles = []
  for (const row of history) {
    const window = row.windows.find((item) => item.id === id)
    if (!window) continue
    const last = cycles.at(-1)
    const same = last && window.resetsAt !== null && Math.abs((last.resetsAt ?? 0) - window.resetsAt) <= SAME_WINDOW
    const sample = { at: row.at, used: window.used, limited: window.limited }
    if (same) last.samples.push(sample)
    else cycles.push({ resetsAt: window.resetsAt, samples: [sample] })
  }
  return cycles
}

/**
 * What can honestly be said about each window right now.
 * `fresh`: read within the hour. `stale`: read earlier, or a newer try failed (`failed`); since usage
 * only grows inside a window, the number is then a lower bound. `reset`: the window has ended and nobody has read the new one.
 */
export function describeWindows(history, now, failed = false) {
  const latest = history.at(-1)
  if (!latest) return []
  return latest.windows
    .map(({ id, used, resetsAt, limited }) => {
      const state =
        resetsAt !== null && resetsAt <= now ? 'reset' : failed || now - latest.at > STALE_AFTER ? 'stale' : 'fresh'
      const cycle = cyclesOf(history, id).at(-1)
      return {
        id,
        label: windowLabel(id),
        used: state === 'reset' ? null : used,
        lastUsed: used,
        at: latest.at,
        resetsAt,
        state,
        level: state === 'reset' ? null : limited || used >= 1 ? 'limit' : used >= 0.9 ? 'near' : used >= 0.75 ? 'high' : 'ok',
        forecast:
          resetsAt === null
            ? { kind: 'unknown', reason: 'no-reset-time' }
            : forecast(cycle.samples, { window: id, resetsAt, now })
      }
    })
    .sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id))
}

const rank = (id) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length)
