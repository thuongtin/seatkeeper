import fs from 'node:fs/promises'
import path from 'node:path'
import { privateDir, readText, writeAtomic } from './fsx.mjs'

/**
 * Where tokens rest: Orca's encrypted secrets when the computer has a key store, otherwise files
 * only this user can read. The panel says which one is in use.
 */
export async function openVault(host, root) {
  const dir = path.join(root, 'vault')
  const { status } = await host.call('secrets.protection')
  if (status === 'os-keyring') {
    return {
      kind: 'keyring',
      get: async (key) => (await host.call('secrets.get', { key })).value,
      set: (key, value) => host.call('secrets.set', { key, value }),
      delete: (key) => host.call('secrets.delete', { key })
    }
  }
  return {
    kind: 'file',
    get: (key) => readText(path.join(dir, key)),
    set: async (key, value) => {
      await privateDir(dir)
      await writeAtomic(path.join(dir, key), value)
    },
    delete: (key) => fs.rm(path.join(dir, key), { force: true })
  }
}
