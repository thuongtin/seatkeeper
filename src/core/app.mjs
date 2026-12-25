import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { findAvatar, readAvatar } from './avatars.mjs'
import { isAlive, listDir, privateDir, readJson, readText, withLock, writeAtomic, writePrivateJson } from './fsx.mjs'
import { pinCommand } from './launch-command.mjs'
import { listFolders as foldersUnder } from './folders.mjs'
import { findClaude, measure } from './measure.mjs'
import { forgetLaunches, isBroken, readLaunches, reasonFor } from './launches.mjs'
import { findOrca, findOwner, listOwners, ownerAt, rememberOwners } from './owner.mjs'
import { openQueue, sessionKey } from './queue.mjs'
import { botOf, findPin, inheritedPin, isInside, mayInherit, settingsFor } from './route.mjs'
import { findRuntimes, NODE_FOLDERS } from './runtime.mjs'
import { attribute, findSessions, hasRunningCommand, listProcesses } from './sessions.mjs'
import { findTargets, inspectSettings, TOKEN_KEY, writeTokens } from './settings-files.mjs'
import { fingerprint, parseToken, redact } from './token.mjs'
import { appendReading, cyclesOf, describeWindows, readHistory, removeHistory, windowLabel } from './usage.mjs'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** How soon an account may be read again. Each reading is a request that counts towards its usage. */
export const COOLDOWN = 30_000
/** Colour and letter positions an account can take. The first free one is used and then kept. */
const SLOTS = 8
const MAX_NAME = 40
/** A chat must have been idle this long before its process is ended. */
const QUIET = 20_000
/** How long a process may take to close after it was told to. */
const EXIT_TIME = 30_000
/** How long a list of who made which workspace is used before Orca is asked again. */
const OWNERS_AGE = 10_000
/** Waits after failed readings: 5, 10, 20 ... minutes, at most 2 hours. */
const backoff = (failures) => Math.min(120, 5 * 2 ** (failures - 1)) * MINUTE

const emptyState = () => ({ version: 1, accounts: [], pins: [], global: null, originals: {}, clearedAt: 0 })

const tokenKey = (id) => `token.${id}`
const originalKey = (file) => `original.${crypto.createHash('sha256').update(file).digest('hex').slice(0, 24)}`

/**
 * Everything the panels can do. Dependencies are passed in, so tests run it against a sandbox.
 * @param {{
 *   paths: import('./paths.mjs').Paths, vault: Awaited<ReturnType<typeof import('./vault.mjs').openVault>>,
 *   host: {call: Function}, runtime: string, sources: string, env?: NodeJS.ProcessEnv, now?: () => number,
 *   processes?: typeof listProcesses, alive?: typeof isAlive, commandRunning?: typeof hasRunningCommand,
 *   end?: (pid: number) => void, meter?: typeof measure, log?: (text: string) => void
 * }} options
 */
export function createApp({ paths, vault, host, runtime, sources, env = process.env, now = Date.now, processes = listProcesses, alive = isAlive, platform = process.platform, commandRunning = hasRunningCommand, end = (pid) => process.kill(pid, 'SIGTERM'), meter = measure, orca = paths.sandbox ? null : findOrca(env, runtime), nodeFolders = NODE_FOLDERS, log = () => {} }) {
  /** Windows has no exec and other quoting rules, so neither the launcher nor the launch hook can pin there. */
  const windows = platform === 'win32'
  const pinning = !windows
  const noPins = () => { throw new Error('Pins do not work on Windows yet.') }
  const measuring = new Map()
  const queue = openQueue(paths)
  /** When each process was told to end, so one that is still closing is not told twice. */
  const ended = new Map()
  let owners = { rows: [], at: -Infinity, sure: false }
  /** The last trial of the launcher's programs: `works` is null until there was one. */
  let trial = { at: -Infinity, works: null }

  const load = async () => ({ ...emptyState(), ...(await readJson(paths.state)) })

  /** Reads, changes and saves the state while no other writer can. */
  const change = (work) =>
    withLock(paths.lock, async () => {
      const state = await load()
      const result = await work(state)
      await writePrivateJson(paths.state, state)
      await writePinFiles(state)
      return result
    })

  const accountOf = (state, id) => {
    const account = state.accounts.find((item) => item.id === id)
    if (!account) throw new Error('That account is no longer here.')
    return account
  }

  const tokenOf = async (account) => {
    const token = await vault.get(tokenKey(account.id))
    if (!token) throw new Error(`The saved token for ${account.name} is missing. Replace it to use this account.`)
    return token
  }

  /**
   * Pin files are the only plain copies of a token besides the settings.json Claude Code reads.
   * They exist only for accounts with a pin.
   */
  async function writePinFiles(state) {
    const wanted = new Set(state.pins.map((pin) => pin.accountId))
    const keep = new Set()
    if (wanted.size) await privateDir(paths.pins)
    for (const account of state.accounts) {
      if (!wanted.has(account.id)) continue
      const name = `${account.fp}.json`
      keep.add(name)
      const text = `${JSON.stringify({ env: { [TOKEN_KEY]: await tokenOf(account) } })}\n`
      if ((await readText(path.join(paths.pins, name))) !== text) await writeAtomic(path.join(paths.pins, name), text)
    }
    for (const name of await listDir(paths.pins)) {
      if (!keep.has(name)) await fs.rm(path.join(paths.pins, name), { force: true })
    }
    for (const name of await listDir(paths.merged)) {
      if (!keep.has(`${name.slice(0, 16)}.json`)) await fs.rm(path.join(paths.merged, name), { force: true })
    }
    if (state.pins.length || (await readText(paths.routes)) !== null) {
      await writePrivateJson(paths.routes, { pins: routesOf(state), bots: await listBots() })
    }
  }

  const routesOf = (state) =>
    state.pins.map((pin) => ({ kind: pin.kind, target: pin.target, fp: accountOf(state, pin.accountId).fp }))

  async function listBots() {
    const bots = []
    for (const folder of (await listDir(paths.bots)).sort()) {
      const dir = path.join(paths.bots, folder)
      const bot = await readJson(path.join(dir, 'bot.json')).catch(() => null)
      if (typeof bot?.id === 'string' && bot.id) bots.push({ id: bot.id, name: String(bot.name ?? folder), dir })
    }
    return bots
  }

  async function listProjects() {
    try {
      const { projects } = await host.call('project.list')
      const rows = projects
        .filter((project) => project.hostId === 'local' || project.hostId === null)
        // Orca lists installed plugin folders as projects too; nobody runs Claude in those.
        .filter((project) => !project.path.startsWith(paths.orcaPlugins + path.sep))
        .map(({ name, path: dir, kind }) => ({ name, path: dir, git: kind === 'git' }))
      // A pin holds the real path of its folder; the list may hold a link to it.
      return Promise.all(rows.map(async (row) => ({ ...row, folder: shorten(row.path), real: await fs.realpath(row.path).catch(() => row.path) })))
    } catch {
      return null
    }
  }

  async function localFolder(workspaceId) {
    if (!workspaceId) return null
    const { workspaces } = await host.call('workspace.list')
    // The launch hook names a worktree `<repository>::<path>`; the list may use another id for it.
    const rows = workspaces.filter((item) => item.id === workspaceId || workspaceId.endsWith(`::${item.path}`))
    const local = rows.length > 0 && rows.every((row) => row.hostId === null || row.hostId === 'local')
    return local ? rows[0].path : null
  }

  async function readOwners() {
    if (now() - owners.at < OWNERS_AGE) return
    const rows = await listOwners(orca)
    owners = { rows: rows ?? owners.rows, at: now(), sure: rows !== null }
  }

  /**
   * The bot that made the workspace holding `cwd`. `sure` is false when Orca could not be asked and
   * nothing is remembered: then nobody may conclude that the session has no pin.
   */
  async function readOwner(cwd) {
    await readOwners()
    const botId = ownerAt(owners.rows, cwd)
    return { botId, sure: owners.sure || Boolean(botId) }
  }

  async function readSessions(state, targets) {
    const launcher = await readLauncher()
    const notes = await readLaunches(paths)
    const bots = await listBots()
    const routes = routesOf(state)
    const byFp = new Map(state.accounts.map((account) => [account.fp, account.id]))
    const queued = new Map((await queue.list().catch(() => [])).map((entry) => [sessionKey(entry), entry]))
    const rows = []
    for (const session of await findSessions(targets, processes)) {
      const args = session.args.split(' ')
      const direct = findPin(routes, { cwd: session.cwd, args }, bots)
      const owner = pinning && mayInherit(routes, { cwd: session.cwd, args }, bots) ? await readOwner(session.cwd) : null
      const pin = direct ?? inheritedPin(routes, owner?.botId)
      const ownerUnknown = owner?.sure === false
      const uses = await attribute(session, paths, { clearedAt: state.clearedAt })
      const pinned = pin && state.pins.find((item) => item.kind === pin.kind && item.target === pin.target)
      const settings = await inspectSettings(session.target.file)
      const expectedFp = pin?.fp ?? settings.fp
      const accountId = byFp.get(uses.fp) ?? null
      // Without an answer from Orca a worker on its bot's account would look like one on a removed pin.
      const problem = ownerUnknown ? null : problemOf(uses, pin, expectedFp, pinned?.setAt > session.startedAt ? 'later' : reasonFor(session, notes))
      rows.push({
        pid: session.pid,
        title: session.name ?? (session.cwd ? path.basename(session.cwd) : `Process ${session.pid}`),
        folder: session.cwd && shorten(session.cwd),
        busy: session.status === 'busy',
        botId: botOf({ cwd: session.cwd, args }, bots)?.id ?? null,
        updatedAt: session.updatedAt,
        startedAt: session.startedAt,
        accountId,
        via: uses.via,
        sure: uses.sure,
        stronger: uses.stronger ?? null,
        otherToken: Boolean(uses.fp) && !accountId,
        pinId: pinned?.id ?? null,
        pinnedBy: pinned ? (direct ? pin.kind : 'owner') : null,
        ownerUnknown,
        expectedId: byFp.get(expectedFp) ?? null,
        problem,
        // Windows can only cut a process off, not ask it to close, so chats are not restarted there.
        fix: windows && session.host === 'orca' ? null : fixOf(session, problem, launcher),
        sessionId: session.sessionId,
        waiting: queued.get(sessionKey(session))?.sessionId === session.sessionId
      })
    }
    return rows.sort((a, b) => (b.updatedAt ?? b.startedAt) - (a.updatedAt ?? a.startedAt))
  }

  /**
   * Ends the idle process of an Orca chat that is on the wrong account. Orca keeps the conversation and
   * starts a new process for it with the next message, and that one gets the right account. A chat that
   * is working is never interrupted: it waits its turn in the queue instead.
   */
  async function restartSession({ pid, startedAt, cancel = false }) {
    const key = sessionKey({ pid, startedAt })
    if (cancel) {
      await queue.take(key)
      return { restarted: false }
    }
    const targets = await findTargets(paths)
    const row = (await readSessions(await load(), targets)).find((item) => sessionKey(item) === key)
    if (row?.ownerUnknown) throw new Error('Orca did not say which bot this session works for. Try again in a minute.')
    if (!row?.problem || justEnded(key)) {
      await queue.take(key)
      return { restarted: false, gone: true }
    }
    if (row.fix?.kind === 'repair') throw new Error('The launcher does not work, so a restart would not help yet. Repair it first.')
    if (row.fix?.kind !== 'restart') throw new Error('Seatkeeper cannot restart this session.')
    if (!(await isQuiet(row, targets)) || !(await endOnce(row, targets))) {
      await queue.add({ pid, startedAt, sessionId: row.sessionId })
      return { restarted: false }
    }
    await queue.take(key)
    return { restarted: true }
  }

  /** The same process and conversation, idle for a while, with no command of its own running. */
  async function isQuiet({ pid, startedAt, sessionId }, targets) {
    if (await commandRunning(pid)) return false
    return isIdle({ pid, startedAt, sessionId }, targets)
  }

  async function isIdle(entry, targets) {
    const session = (await findSessions(targets, processes)).find((item) => sessionKey(item) === sessionKey(entry))
    return session?.sessionId === entry.sessionId && session.status === 'idle' && session.quietSince !== null && now() - session.quietSince >= QUIET
  }

  const justEnded = (key) => now() - (ended.get(key) ?? -Infinity) < EXIT_TIME

  /** Looks once more, so nothing slow sits between the last check and the signal. */
  async function endOnce(entry, targets) {
    if (!(await isIdle(entry, targets)) || justEnded(sessionKey(entry))) return false
    ended.set(sessionKey(entry), now())
    try {
      end(entry.pid)
    } catch (error) {
      ended.delete(sessionKey(entry))
      throw error
    }
    return true
  }

  /**
   * Goes through the queue, which may be from before the plugin was updated or Orca was restarted, so
   * nothing in it is trusted: each entry is compared with what is running now.
   */
  async function restartWaiting() {
    try {
      if (await queue.repair()) log('The list of waiting restarts was damaged. What could not be read was dropped.')
      for (const entry of await queue.list()) {
        await restartQueued(entry).catch((error) => log(`A waiting restart was put off: ${error.message}`))
      }
    } catch (error) {
      log(`The list of waiting restarts could not be used: ${error.message}`)
    }
  }

  async function restartQueued(entry) {
    const key = sessionKey(entry)
    const targets = await findTargets(paths)
    const row = (await readSessions(await load(), targets)).find((item) => sessionKey(item) === key)
    if (!row && (await mayStillRun(entry))) return
    // Nothing can be said now, or a restart would end on the same account again: it stays in the queue.
    if (row?.ownerUnknown || row?.fix?.kind === 'repair') return
    if (!row || row.sessionId !== entry.sessionId || row.fix?.kind !== 'restart') {
      if (await queue.take(key)) log('A waiting restart was dropped: its session has ended, changed, or no longer needs it.')
      return
    }
    // Taken out before the signal: a crash in between then loses one restart instead of repeating it.
    if (!(await isQuiet(entry, targets)) || !(await queue.take(key))) return
    let done = false
    try {
      done = await endOnce(entry, targets)
    } finally {
      if (!done && !justEnded(key)) await queue.add(entry)
    }
  }

  /** A session's record can be unreadable for a moment while Claude Code writes it. */
  async function mayStillRun({ pid, startedAt }) {
    const process = (await processes([pid])).get(pid)
    return process ? process.startedAt === startedAt : alive(pid)
  }

  async function avatarOf({ id }) {
    const bot = (await listBots()).find((item) => item.id === id)
    return bot ? readAvatar(bot.dir) : null
  }

  const shorten = (dir) => (dir === paths.home || dir.startsWith(`${paths.home}${path.sep}`) ? `~${dir.slice(paths.home.length)}` : dir)

  async function readGlobal(state, targets) {
    const byFp = new Map(state.accounts.map((account) => [account.fp, account.id]))
    const rows = []
    for (const target of targets) {
      const found = await inspectSettings(target.file)
      rows.push({
        id: target.id,
        label: target.label,
        file: shorten(target.file),
        status: found.status,
        fp: found.fp,
        accountId: byFp.get(found.fp) ?? null,
        stronger: found.stronger
      })
    }
    const present = rows.filter((row) => row.status === 'token' || row.status === 'none')
    const values = new Set(present.map((row) => row.fp))
    const only = values.size === 1 ? present[0] : null
    const desired = state.accounts.find((account) => account.id === state.global?.accountId)
    let status = 'unmanaged'
    if (values.size > 1) status = 'split'
    else if (only?.accountId) status = state.global && desired?.id !== only.accountId ? 'changed' : 'account'
    else if (only?.fp) status = state.global ? 'changed' : 'other-token'
    else if (only) status = desired ? 'changed' : 'login'
    return {
      status,
      accountId: only?.accountId ?? null,
      desiredId: desired?.id ?? null,
      targets: rows.map(({ fp, ...row }) => ({ ...row, otherToken: Boolean(fp) && !row.accountId }))
    }
  }

  async function snapshot() {
    const at = now()
    const state = await load()
    const targets = await findTargets(paths)
    const [global, sessions, bots, projects, claude, { settings }] = await Promise.all([
      readGlobal(state, targets),
      readSessions(state, targets),
      listBots(),
      listProjects(),
      findClaude(env, paths),
      host.call('settings.get')
    ])
    const accounts = []
    for (const account of state.accounts) {
      const history = await readHistory(paths, account.id, at)
      accounts.push({
        id: account.id,
        name: account.name,
        slot: account.slot,
        active: global.accountId === account.id,
        sessions: sessions.filter((session) => session.accountId === account.id).length,
        pins: state.pins.filter((pin) => pin.accountId === account.id).length,
        windows: describeWindows(history, at, account.check?.status === 'failed'),
        check: account.check ?? null,
        // The numbers are from this time, also when a later try failed.
        readAt: history.at(-1)?.at ?? null,
        readableAt: readableAt(account),
        measuring: measuring.has(account.id)
      })
    }
    return {
      now: at,
      accounts,
      global,
      sessions,
      pins: state.pins.map((pin) => ({ ...pin, folder: pin.kind === 'project' ? shorten(pin.target) : null })),
      bots: await Promise.all(bots.map(async ({ id, name, dir }) => ({ id, name, folder: shorten(dir), avatar: (await findAvatar(dir))?.revision ?? null }))),
      projects,
      claudeFound: claude !== null,
      vault: vault.kind,
      pinning,
      shim: { ...(await readLauncher()), path: paths.shim },
      refreshMinutes: settings.refreshMinutes ?? 15
    }
  }

  function cleanName(state, name, id) {
    const clean = String(name ?? '').trim().replace(/\s+/g, ' ')
    if (!clean) throw new Error('Give the account a name.')
    if (clean.length > MAX_NAME) throw new Error(`Use at most ${MAX_NAME} characters for the name.`)
    if (state.accounts.some((item) => item.id !== id && item.name.toLowerCase() === clean.toLowerCase())) {
      throw new Error('Another account already has that name.')
    }
    return clean
  }

  /** Reads usage with a token; an answer of any kind other than "invalid" proves it works or may. */
  async function read(token) {
    const claude = await findClaude(env, paths)
    if (!claude) return { status: 'failed', windows: [], tokens: null, message: 'Claude Code was not found on this computer.' }
    return meter({ claude, token, paths, env })
  }

  async function saveReading(account, reading) {
    account.check = {
      at: now(),
      status: reading.status,
      message: reading.message,
      tokens: reading.tokens,
      failures: reading.status === 'failed' ? (account.check?.failures ?? 0) + 1 : 0
    }
    if (reading.windows.length) await appendReading(paths, account.id, { at: account.check.at, windows: reading.windows })
  }

  async function addAccount({ name, token: input, check = true }) {
    const token = parseToken(input)
    return addToken(name, token, check)
  }

  async function addToken(name, token, check) {
    const fp = fingerprint(token)
    const verify = (state) => {
      cleanName(state, name)
      const same = state.accounts.find((account) => account.fp === fp)
      if (same) throw new Error(`This token is already saved as ${same.name}.`)
    }
    verify(await load())
    const reading = check ? await read(token) : null
    if (reading?.status === 'invalid') throw new Error(reading.message)
    return change(async (state) => {
      verify(state)
      const taken = new Set(state.accounts.map((account) => account.slot))
      const free = Array.from({ length: SLOTS }, (_, i) => i).find((slot) => !taken.has(slot))
      if (free === undefined) throw new Error(`Seatkeeper holds up to ${SLOTS} accounts.`)
      const account = { id: crypto.randomUUID(), name: cleanName(state, name), slot: free, fp, createdAt: now() }
      await vault.set(tokenKey(account.id), token)
      if (reading) await saveReading(account, reading)
      state.accounts.push(account)
      return { id: account.id }
    })
  }

  /**
   * Takes over accounts and pins from another tool or computer through a private file, so tokens need
   * no pasting. The file is deleted before anything else happens; the result never holds a token.
   * A failed account stops the import before any pin or switch.
   */
  async function importFile() {
    const stat = await fs.lstat(paths.importFile).catch(() => null)
    if (!stat) return null
    const result = { at: now(), ok: false, accounts: [], pins: 0, switchedTo: null, launcher: false, error: null }
    try {
      // Windows has no such modes: there the file has the permissions of the user's own profile folder.
      const safe = stat.isFile() && (windows || (stat.uid === process.getuid() && (stat.mode & 0o077) === 0))
      const text = safe ? await fs.readFile(paths.importFile, 'utf8') : null
      await fs.rm(paths.importFile, { force: true })
      if (!safe) throw new Error('The import file was readable by others, so it was deleted unused. Create it with mode 600.')
      await applyImport(parseImport(text), result)
      result.ok = true
    } catch (error) {
      result.error = redact(error.message)
    }
    await writePrivateJson(paths.importResult, result)
    return result
  }

  async function applyImport({ accounts = [], pins = [], switchTo: active, launcher }, result) {
    for (const { name, token } of accounts) {
      const fp = fingerprint(parseToken(token))
      const saved = (await load()).accounts.find((account) => account.fp === fp)
      if (!saved) await addAccount({ name, token })
      result.accounts.push({ name: saved?.name ?? name, added: !saved })
    }
    const state = await load()
    const idOf = (name) => {
      const account = state.accounts.find((item) => item.name === name)
      if (!account) throw new Error(`There is no account named ${name}.`)
      return account.id
    }
    const wanted = pins.map(({ kind, target, account }) => ({ kind, target, accountId: idOf(account) }))
    const activeId = active === undefined ? undefined : idOf(active)
    for (const pin of wanted) {
      await setPin(pin)
      result.pins++
    }
    if (activeId !== undefined) {
      await switchTo({ id: activeId })
      result.switchedTo = active
    }
    if (launcher) {
      await installShim()
      result.launcher = true
    }
  }

  /** Saves the token already in settings.json, so nobody has to find and paste it again. */
  async function adoptCurrent({ name }) {
    const known = new Set((await load()).accounts.map((account) => account.fp))
    for (const target of await findTargets(paths)) {
      const settings = await readJson(target.file).catch(() => null)
      const token = settings?.env?.[TOKEN_KEY]
      if (typeof token === 'string' && token && !known.has(fingerprint(token))) return addToken(name, parseToken(token), true)
    }
    throw new Error('There is no unsaved token in the Claude Code settings.')
  }

  async function replaceToken({ id, token: input }) {
    const token = parseToken(input)
    const fp = fingerprint(token)
    const reading = await read(token)
    if (reading.status === 'invalid') throw new Error(reading.message)
    return change(async (state) => {
      const account = accountOf(state, id)
      const same = state.accounts.find((item) => item.fp === fp && item.id !== id)
      if (same) throw new Error(`This token is already saved as ${same.name}.`)
      const old = account.fp
      await vault.set(tokenKey(id), token)
      account.fp = fp
      account.check = null
      await saveReading(account, reading)
      // Only files that held the old token of this account move to the new one.
      await applyToken(state, (current) => (current && fingerprint(current) === old ? token : current))
    })
  }

  /** Writes tokens and keeps what each file held before Seatkeeper first touched it. */
  async function applyToken(state, choose) {
    const targets = await findTargets(paths)
    const { previous, skipped } = await writeTokens(targets, choose)
    for (const [file, token] of Object.entries(previous)) {
      if (file in state.originals) continue
      state.originals[file] = { hadToken: token !== null }
      if (token !== null) await vault.set(originalKey(file), token)
    }
    return { skipped }
  }

  async function switchTo({ id }) {
    return change(async (state) => {
      const token = id === null ? null : await tokenOf(accountOf(state, id))
      const result = await applyToken(state, () => token)
      state.global = { accountId: id }
      if (id === null) state.clearedAt = now()
      return result
    })
  }

  async function removeAccount({ id }) {
    return change(async (state) => {
      const account = accountOf(state, id)
      const global = await readGlobal(state, await findTargets(paths))
      if (global.targets.some((target) => target.accountId === id)) {
        throw new Error(`${account.name} is in use. Switch to another account or to /login first.`)
      }
      state.accounts = state.accounts.filter((item) => item.id !== id)
      state.pins = state.pins.filter((pin) => pin.accountId !== id)
      if (state.global?.accountId === id) state.global = null
      await vault.delete(tokenKey(id))
      await removeHistory(paths, id)
    })
  }

  const renameAccount = ({ id, name }) =>
    change(async (state) => {
      accountOf(state, id).name = cleanName(state, name, id)
    })

  async function setPin({ kind, target, accountId }) {
    if (!pinning) noPins()
    if (kind !== 'bot' && kind !== 'project') throw new Error('Choose a bot or a project folder.')
    let label
    if (kind === 'bot') {
      const bot = (await listBots()).find((item) => item.id === target)
      if (!bot) throw new Error('That bot is not on this computer.')
      label = bot.name
    } else {
      const expanded = String(target ?? '').trim().replace(/^~(?=\/|$)/, paths.home)
      if (!path.isAbsolute(expanded)) throw new Error('Enter the full path of a folder.')
      const stat = await fs.stat(expanded).catch(() => null)
      if (!stat?.isDirectory()) throw new Error('That folder does not exist.')
      target = await fs.realpath(expanded)
      label = path.basename(target) || target
    }
    return change(async (state) => {
      accountOf(state, accountId)
      const existing = state.pins.find((pin) => pin.kind === kind && pin.target === target)
      if (existing) Object.assign(existing, { accountId, setAt: now() })
      else state.pins.push({ id: crypto.randomUUID(), kind, target, label, accountId, setAt: now() })
    })
  }

  const removePin = ({ id }) =>
    change(async (state) => {
      state.pins = state.pins.filter((pin) => pin.id !== id)
    })

  /** When a pause after the last try ends, or null when there is none. */
  function readableAt({ check }) {
    const since = check ? now() - check.at : COOLDOWN
    return since >= 0 && since < COOLDOWN ? check.at + COOLDOWN : null
  }

  /**
   * One reading at a time per account; a second request joins the first. Within `COOLDOWN` of the
   * last try no request is sent, and the answer says so with `tooSoon`.
   */
  function measureAccount({ id }) {
    const running = measuring.get(id)
    if (running) return running
    const job = (async () => {
      const account = accountOf(await load(), id)
      if (readableAt(account)) return { status: account.check.status, message: account.check.message, tooSoon: true }
      const reading = await read(await tokenOf(account))
      return change(async (state) => {
        const current = state.accounts.find((item) => item.id === id)
        // Removed or given another token while the reading ran: it no longer describes this account.
        if (current?.fp !== account.fp) return null
        await saveReading(current, reading)
        return { status: reading.status, message: reading.message }
      })
    })().finally(() => measuring.delete(id))
    measuring.set(id, job)
    return job
  }

  const listFolders = ({ path: typed }) => foldersUnder(typed, paths.home)

  async function historyOf({ id, window }) {
    const cycles = cyclesOf(await readHistory(paths, id, now()), window)
    return { window, label: windowLabel(window), cycles: cycles.slice(-12) }
  }

  /**
   * Reads accounts whose usage can have changed: a session was active since the last reading.
   * An idle account is left alone, because even a tiny request would start its 5-hour window.
   */
  async function autoMeasure() {
    const snap = await snapshot()
    if (!snap.refreshMinutes || !snap.claudeFound) return
    for (const account of snap.accounts) {
      if (shouldMeasure(account, snap)) {
        await measureAccount({ id: account.id }).catch((error) => log(`Usage reading failed: ${error.message}`))
      }
    }
  }

  function shouldMeasure(account, { now: at, sessions, refreshMinutes }) {
    const { check } = account
    if (check?.status === 'invalid') return false
    if (check?.status === 'failed' && at - check.at < backoff(check.failures)) return false
    if (check?.status === 'limited' && account.windows.some((window) => window.level === 'limit' && window.resetsAt > at)) return false
    if (check && at - check.at < refreshMinutes * MINUTE) return false
    return sessions.some(
      (session) => session.accountId === account.id && (session.busy || session.updatedAt === null || session.updatedAt > (check?.at ?? at - DAY))
    )
  }

  /** Adds the pinned account to a command Orca is about to run in a terminal on this computer. */
  async function pinLaunch({ workspaceId, command }) {
    const state = await load()
    if (!state.pins.length) return command
    const cwd = await localFolder(workspaceId)
    if (!cwd) return command
    const routes = routesOf(state)
    const bots = await listBots()
    const owner = mayInherit(routes, { cwd }, bots) ? (await findOwner(orca, cwd, { memory: paths.owners })).botId : null
    const pinFor = (args) => findPin(routes, { cwd, args }, bots) ?? (mayInherit(routes, { cwd, args }, bots) ? inheritedPin(routes, owner) : null)
    const result = pinCommand(command, (settings, args) => {
      const pin = pinFor(args)
      return pin && settingsFor(pin, settings, { cwd, pinsDir: paths.pins, mergedDir: paths.merged })
    })
    if (result.reason === 'complex' && pinFor([])) {
      log('A pinned folder was launched with a command too complex to edit safely, so its pin was not applied.')
    }
    return result.command
  }

  async function installShim() {
    if (!pinning) noPins()
    await privateDir(paths.root)
    await privateDir(paths.bin)
    await change(async (state) => {
      await writePrivateJson(paths.routes, { pins: routesOf(state), bots: await listBots() })
    })
    await writeShim({ again: true })
    return { path: paths.shim }
  }

  /**
   * Writes the launcher files that differ. Each comes after those it needs, so a launch in between works.
   * Programs are only recorded after they ran the script. When none can, a launcher already there keeps
   * its earlier list, and a new one is not installed.
   */
  async function writeShim({ again = false } = {}) {
    let changed = false
    const put = async (name, text, mode, always = false) => {
      const file = path.join(paths.bin, name)
      if (!always && (await readText(file)) === text) return
      await writeAtomic(file, text, mode)
      changed = true
    }
    const source = (...parts) => fs.readFile(path.join(sources, ...parts), 'utf8')
    await put('route.mjs', await source('core', 'route.mjs'))
    await put('owner.mjs', await source('core', 'owner.mjs'))
    await put('decide.mjs', await source('shim', 'decide.mjs'))
    await put('orca-command', `${orca ?? ''}\n`)
    const runtimes = await findRuntimes(path.join(paths.bin, 'decide.mjs'), { env, current: runtime, folders: nodeFolders })
    trial = { at: now(), works: runtimes.length > 0 }
    if (!trial.works) {
      if ((await readText(paths.shim)) === null) await removeShim()
      throw new Error('No program on this computer can run the launcher. Install Node.js 22 or later, then try again.')
    }
    // The time of this file is when the launcher was last put right, which older notes do not count against.
    await put('runtimes', `${runtimes.join('\n')}\n`, undefined, again)
    await put('claude', await source('shim', 'claude.sh'), 0o700)
    // Up to 0.5.0. Left in place while a launch could still be using them, so gone at the next start.
    if (!changed) for (const name of ['resolve.mjs', 'runtime']) await fs.rm(path.join(paths.bin, name), { force: true })
    return changed
  }

  /** The launcher is a copy, so after an update of the plugin an installed one is brought up to date. */
  const refreshShim = async () => (await readText(paths.shim)) !== null && writeShim()

  /**
   * Looks after an installed launcher: tries its programs once after every start of the plugin, and again
   * while none works or when a launch has failed since.
   * @returns {Promise<string | null>} what there is to log
   */
  async function tendLauncher() {
    if (!pinning || (await readText(paths.shim)) === null) return null
    await forgetLaunches(paths, now())
    if ((await load()).pins.some((pin) => pin.kind === 'bot')) {
      await readOwners()
      if (owners.sure) rememberOwners(paths.owners, owners.rows)
    }
    const failed = (await readLaunches(paths)).some((note) => isBroken(note) && note.at > trial.at)
    if (trial.works && !failed) return null
    const before = trial.works
    try {
      const changed = await writeShim()
      return changed || before === false ? 'The launcher was brought up to date.' : null
    } catch (error) {
      return before === false ? null : `The launcher could not be put right: ${error.message}`
    }
  }

  /**
   * Whether the launcher is there and applies pins. `failed` counts launches of the last day that it could
   * not pin since it was last put right.
   */
  async function readLauncher() {
    if (!pinning || (await readText(paths.shim)) === null) return { installed: false, broken: false, failed: 0, reason: null, failedAt: null }
    const since = Math.max(now() - DAY, (await fs.stat(paths.runtimes).catch(() => null))?.mtimeMs ?? 0)
    const notes = (await readLaunches(paths)).filter((note) => isBroken(note) && note.at > since).sort((a, b) => b.at - a.at)
    return { installed: true, broken: trial.works === false, failed: notes.length, reason: notes[0]?.reason ?? null, failedAt: notes[0]?.at ?? null }
  }

  async function removeShim() {
    for (const target of [paths.bin, paths.launches, paths.owners]) await fs.rm(target, { recursive: true, force: true })
  }

  /**
   * Puts back what each settings file held before the first switch, then deletes everything saved.
   * A file someone else changed since is left as it is.
   */
  async function uninstall() {
    const state = await load()
    const ours = new Set(state.accounts.map((account) => account.fp))
    const originals = new Map()
    for (const [file, { hadToken }] of Object.entries(state.originals)) {
      originals.set(file, hadToken ? await vault.get(originalKey(file)) : null)
    }
    const kept = []
    const targets = []
    for (const target of await findTargets(paths)) {
      const file = await fs.realpath(target.file).catch(() => target.file)
      if (originals.has(file)) targets.push({ ...target, file })
    }
    await withLock(paths.lock, () =>
      writeTokens(targets, (current, target) => {
        const original = originals.get(target.file)
        const mine = current === null ? state.global?.accountId === null : ours.has(fingerprint(current))
        if (mine || current === original) return original
        kept.push(target.label)
        return current
      })
    )
    for (const account of state.accounts) await vault.delete(tokenKey(account.id))
    for (const file of originals.keys()) await vault.delete(originalKey(file))
    await fs.rm(paths.root, { recursive: true, force: true })
    return { kept }
  }

  return {
    snapshot, addAccount, importFile, adoptCurrent, replaceToken, renameAccount, removeAccount, switchTo, setPin, removePin,
    measureAccount, historyOf, avatarOf, listFolders, restartSession, restartWaiting, autoMeasure, pinLaunch, installShim, refreshShim, tendLauncher, removeShim, uninstall
  }
}

/** JSON.parse quotes the text it fails on, which here could be part of a token. */
function parseImport(text) {
  try {
    const value = JSON.parse(text)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {
    // Reported below without the text.
  }
  throw new Error('The import file is not a valid JSON object.')
}

/** What a note of the launcher means for the session it started. */
const UNPINNED = { later: 'pin-later', 'owner-unknown': 'pin-owner-unknown', settings: 'pin-settings' }

/**
 * Why a session is not on the account it should be on, or null.
 * @param {string | null} why the note its launch left, or `later` when the pin is newer than the session
 */
function problemOf(uses, pin, expectedFp, why) {
  const unpinned = why ? UNPINNED[why] ?? 'pin-launcher-failed' : 'pin-not-applied'
  if (uses.via === 'override') return 'override'
  if (uses.via === 'unknown') return uses.keepsOldToken ? 'old-token' : pin ? unpinned : null
  if (uses.fp === expectedFp) return null
  if (pin) return uses.via === 'pin' ? 'pin-changed' : unpinned
  return uses.via === 'pin' ? 'pin-removed' : 'own-settings'
}

/** The one step that puts a session right, or null when restarting it would not help. */
function fixOf(session, problem, launcher) {
  if (!problem || problem === 'override' || problem === 'own-settings') return null
  if (problem.startsWith('pin-') && problem !== 'pin-removed') {
    if (!launcher.installed) return { kind: 'launcher' }
    if (launcher.broken) return { kind: 'repair' }
  }
  if (session.host === 'orca') return { kind: 'restart' }
  if (session.host === 'terminal' && session.sessionId) return { kind: 'resume', command: `claude --resume ${session.sessionId}` }
  return null
}
