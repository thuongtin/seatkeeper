import fs from 'node:fs/promises'
import { readText, withLock, writePrivateJson } from './fsx.mjs'

/**
 * Chats to restart once they are idle. The file is the only copy, so the list survives an update or
 * a restart of the plugin. An entry names one process of one conversation, and nothing about its content.
 * @typedef {{ pid: number, startedAt: number, sessionId: string | null }} Entry
 */

export const sessionKey = ({ pid, startedAt }) => `${pid} ${startedAt}`

const isEntry = (item) =>
  Number.isInteger(item?.pid) && item.pid > 1 && Number.isFinite(item.startedAt) && (item.sessionId === null || typeof item.sessionId === 'string')

/** @returns {{ entries: Entry[], damaged: boolean }} */
function parse(text) {
  if (text === null) return { entries: [], damaged: false }
  try {
    const { version, entries } = JSON.parse(text)
    if (version === 1 && Array.isArray(entries)) {
      const good = new Map(entries.filter(isEntry).map(({ pid, startedAt, sessionId }) => [sessionKey({ pid, startedAt }), { pid, startedAt, sessionId }]))
      return { entries: [...good.values()], damaged: good.size !== entries.length }
    }
  } catch {
    // Damaged: handled like any other content that is not ours.
  }
  return { entries: [], damaged: true }
}

/** @param {import('./paths.mjs').Paths} paths */
export function openQueue(paths) {
  const read = async () => parse(await readText(paths.queue))
  const save = (entries) => (entries.length ? writePrivateJson(paths.queue, { version: 1, entries }) : fs.rm(paths.queue, { force: true }))

  return {
    list: async () => (await read()).entries,

    add: (entry) => withLock(paths.lock, async () => {
      const { entries } = await read()
      await save([...entries.filter((item) => sessionKey(item) !== sessionKey(entry)), entry])
    }),

    /** Takes one entry out. Only one caller gets `true` for it, and that one may act on it. */
    take: async (key) => {
      if (!(await read()).entries.some((item) => sessionKey(item) === key)) return false
      return withLock(paths.lock, async () => {
        const { entries } = await read()
        const left = entries.filter((item) => sessionKey(item) !== key)
        if (left.length === entries.length) return false
        await save(left)
        return true
      })
    },

    /** Drops what cannot be read from a damaged file. Returns whether there was anything to drop. */
    repair: async () => {
      if (!(await read()).damaged) return false
      return withLock(paths.lock, async () => {
        const { entries, damaged } = await read()
        if (damaged) await save(entries)
        return damaged
      })
    }
  }
}
