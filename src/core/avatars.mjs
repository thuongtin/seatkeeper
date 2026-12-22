import fs from 'node:fs/promises'
import path from 'node:path'

const TYPES = { 'avatar.png': 'image/png', 'avatar.jpg': 'image/jpeg', 'avatar.webp': 'image/webp' }
const MAX_BYTES = 4 * 1024 * 1024

/** The picture Orca keeps in a bot's folder. `revision` changes with the file, so a panel can keep its copy. */
export async function findAvatar(dir) {
  for (const [name, type] of Object.entries(TYPES)) {
    const file = path.join(dir, name)
    const stat = await fs.lstat(file).catch(() => null)
    if (stat?.isFile() && stat.size > 0 && stat.size <= MAX_BYTES) return { file, type, revision: `${stat.mtimeMs}-${stat.size}` }
  }
  return null
}

export async function readAvatar(dir) {
  const found = await findAvatar(dir)
  return found && `data:${found.type};base64,${(await fs.readFile(found.file)).toString('base64')}`
}
