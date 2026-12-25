/** Folder names for the pin dialog. Names only: no file is opened, and no error is passed on. */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fold } from '../../ui/suggest.mjs'

const MAX_SHOWN = 50
const MAX_READ = 5000
const PATIENCE = 1500

/**
 * The folders inside the part of `typed` up to its last `/` whose names start with what follows it.
 * `failed` means the folder could not be listed, without saying why.
 * @returns {Promise<{ base: string, folders: string[], more: boolean, failed: boolean }>}
 */
export async function listFolders(typed, home, { shown = MAX_SHOWN, read = MAX_READ, patience = PATIENCE } = {}) {
  let text = String(typed ?? '').trimStart()
  if (text === '~') text = '~/'
  const base = text.slice(0, text.lastIndexOf('/') + 1)
  const dir = base.replace(/^~(?=\/)/, () => home)
  const nothing = { base, folders: [], more: false, failed: false }
  if (!path.isAbsolute(dir) || text.length > 4096 || text.includes('\0')) return nothing

  const prefix = fold(text.slice(base.length))
  const found = []
  let more = false
  let expired = false
  const scan = async () => {
    let seen = 0
    // A folder on a slow disk may answer late: what was found by then is shown.
    for await (const entry of await fs.opendir(dir)) {
      if (expired || ++seen > read) {
        more = true
        break
      }
      if (entry.name.startsWith('.') && !prefix.startsWith('.')) continue
      if (!fold(entry.name).startsWith(prefix)) continue
      const folder = entry.isDirectory() ||
        (entry.isSymbolicLink() && (await fs.stat(path.join(dir, entry.name)).catch(() => null))?.isDirectory())
      if (folder) found.push(entry.name)
    }
  }
  let timer
  const late = new Promise((resolve) => (timer = setTimeout(resolve, patience, 'late')))
  try {
    if ((await Promise.race([scan(), late])) === 'late') {
      expired = true
      more = true
    }
  } catch {
    return { ...nothing, failed: true }
  } finally {
    clearTimeout(timer)
  }
  // An exact name first, then by name.
  found.sort((a, b) => (fold(b) === prefix) - (fold(a) === prefix) || a.localeCompare(b))
  return { base, folders: found.slice(0, shown), more: more || found.length > shown, failed: false }
}
