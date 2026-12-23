/** A throwaway home folder with fake tokens. No test may touch the real one. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../src/core/app.mjs'
import { resolvePaths } from '../src/core/paths.mjs'

export const windows = process.platform === 'win32'
/** For what does not exist on Windows: pins, the launcher, file modes, shell scripts. */
export const notOnWindows = { skip: windows && 'Not on Windows' }

export const fakeToken = (name) => `sk-ant-oat01-${`FAKE_${name}_`.padEnd(48, 'x')}`

export function sandbox() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seatkeeper-test-')))
  const paths = resolvePaths({ SEATKEEPER_SANDBOX: home }, 'darwin')
  fs.mkdirSync(paths.claudeDir, { recursive: true })
  const profile = path.join(paths.orcaProfiles, 'profile-1', 'home')
  fs.mkdirSync(profile, { recursive: true })
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2))
  }
  const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
  /** Windows has no such modes: there the user's profile folder protects the files. */
  const assertMode = (file, mode) => windows || assert.equal(fs.statSync(file).mode & 0o777, mode)
  return {
    home, paths, write, read, assertMode,
    main: path.join(paths.claudeDir, 'settings.json'),
    orca: path.join(profile, 'settings.json'),
    remove: () => fs.rmSync(home, { recursive: true, force: true })
  }
}

export function memoryVault() {
  const values = new Map()
  return {
    kind: 'keyring', values,
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    delete: async (key) => void values.delete(key)
  }
}

export const okReading = (used = 0.4, resetsAt = Date.now() + 3600_000) => ({
  status: 'ok', tokens: 12, message: null,
  windows: [
    { id: 'five_hour', used, resetsAt, limited: false },
    { id: 'seven_day', used: used / 2, resetsAt: resetsAt + 86400_000, limited: false }
  ]
})

export function makeApp(box, options = {}) {
  const vault = options.vault ?? memoryVault()
  const claude = path.join(box.home, '.local', 'bin', windows ? 'claude.exe' : 'claude')
  if (!fs.existsSync(claude)) {
    box.write(claude, '#!/usr/bin/env node\n')
    fs.chmodSync(claude, 0o755)
  }
  const host = {
    call: async (method) => {
      if (method === 'settings.get') return { settings: options.settings ?? { refreshMinutes: 15 } }
      if (method === 'workspace.list') return { workspaces: options.workspaces ?? [], truncated: false }
      return { projects: [], truncated: false }
    }
  }
  const logs = []
  const app = createApp({
    paths: box.paths, vault, host, runtime: process.execPath, sources: path.resolve('src'),
    env: { PATH: '' }, nodeFolders: [], meter: async () => okReading(), processes: async () => new Map(),
    log: (text) => logs.push(text), ...options.app
  })
  return { app, vault, logs }
}
