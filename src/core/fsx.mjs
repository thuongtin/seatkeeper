import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

const PRIVATE_DIR = 0o700
const PRIVATE_FILE = 0o600

export async function readText(file) {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  }
}

export async function readJson(file) {
  const text = await readText(file)
  return text === null ? null : JSON.parse(text)
}

export async function listDir(dir) {
  try {
    return await fs.readdir(dir)
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return []
    throw error
  }
}

export async function privateDir(dir) {
  await fs.mkdir(dir, { recursive: true, mode: PRIVATE_DIR })
  await fs.chmod(dir, PRIVATE_DIR)
}

/** Write beside the target, flush, then rename, so a reader never sees half a file. */
export async function writeAtomic(file, text, mode = PRIVATE_FILE) {
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomUUID()}.tmp`)
  const handle = await fs.open(temp, 'wx', PRIVATE_FILE)
  try {
    await handle.writeFile(text)
    await handle.sync()
    await handle.close()
    await fs.chmod(temp, mode)
    await replace(temp, file)
  } catch (error) {
    await handle.close().catch(() => {})
    await fs.rm(temp, { force: true })
    throw error
  }
}

/** Windows refuses to replace a file while another program has it open, which is usually over in a moment. */
async function replace(temp, file) {
  for (let left = process.platform === 'win32' ? 20 : 0; ; left--) {
    try {
      return await fs.rename(temp, file)
    } catch (error) {
      if (left <= 0 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
}

export async function writePrivateJson(file, value) {
  await privateDir(path.dirname(file))
  await writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`)
}

/** Serialises writers across processes. A lock whose owner has died is taken over. */
export async function withLock(lockFile, work, { waitMs = 5000 } = {}) {
  await privateDir(path.dirname(lockFile))
  const deadline = Date.now() + waitMs
  for (;;) {
    try {
      const handle = await fs.open(lockFile, 'wx', PRIVATE_FILE)
      await handle.writeFile(String(process.pid))
      await handle.close()
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const owner = Number(await readText(lockFile))
      if (owner > 0 && !isAlive(owner)) {
        await fs.rm(lockFile, { force: true })
        continue
      }
      if (Date.now() > deadline) throw new Error('Another change is still being saved. Try again.')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
  try {
    return await work()
  } finally {
    await fs.rm(lockFile, { force: true })
  }
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}
