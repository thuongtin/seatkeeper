import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { isAlive, listDir, readJson } from './fsx.mjs'
import { inspectSettings, strongerCredential, TOKEN_KEY } from './settings-files.mjs'
import { fingerprint } from './token.mjs'

const run = promisify(execFile)
/** ps rounds start times down to the second; Claude Code records its own. */
const START_SLACK = 2000

/** @returns {Promise<Map<number, {startedAt: number, args: string}>>} */
export async function listProcesses(pids) {
  // One id that ps considers invalid would make it list nothing at all.
  pids = pids.filter(isAlive)
  if (!pids.length) return new Map()
  if (process.platform === 'win32') return listWindowsProcesses(pids)
  let stdout = ''
  try {
    ;({ stdout } = await run('ps', ['-ww', '-o', 'pid=,lstart=,args=', '-p', pids.join(',')], {
      env: { PATH: '/bin:/usr/bin', TZ: 'UTC', LC_ALL: 'C' },
      maxBuffer: 16 * 1024 * 1024
    }))
  } catch (error) {
    // ps exits with 1 when some of the ids are gone but still lists the others.
    stdout = error.stdout ?? ''
  }
  const found = new Map()
  for (const line of stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s+(.*)$/.exec(line)
    if (match) found.set(Number(match[1]), { startedAt: Date.parse(`${match[2]} UTC`), args: match[3] })
  }
  return found
}

/** Process ids are numbers from our own check, so nothing from outside reaches this command. */
async function listWindowsProcesses(pids) {
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Get-CimInstance Win32_Process -Filter '${pids.map((pid) => `ProcessId=${Number(pid)}`).join(' OR ')}' | ForEach-Object {
  [pscustomobject]@{ pid = $_.ProcessId; at = $_.CreationDate.ToUniversalTime().ToString('o'); args = $_.CommandLine } | ConvertTo-Json -Compress
}`
  const shell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const { stdout } = await run(shell, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 })
  const rows = stdout.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line))
  return new Map(rows.map(({ pid, at, args }) => [pid, { startedAt: Date.parse(at), args: args ?? '' }]))
}

/** Whether a session has a shell command of its own still running, such as a build left in the background. */
export async function hasRunningCommand(pid) {
  const { stdout } = await run('ps', ['-axww', '-o', 'ppid=,args='], { env: { PATH: '/bin:/usr/bin', LC_ALL: 'C' }, maxBuffer: 64 * 1024 * 1024 })
  // Claude Code starts every shell command from a snapshot of the person's shell; its tool servers do not have one.
  return stdout.split('\n').some((line) => Number.parseInt(line, 10) === pid && line.includes('shell-snapshots'))
}

/** Claude Code sessions running now, from the records it keeps in each configuration folder. */
export async function findSessions(targets, processes = listProcesses) {
  const records = []
  const seen = new Set()
  for (const target of targets) {
    const dir = path.join(target.dir, 'sessions')
    const actual = await fs.realpath(dir).catch(() => dir)
    if (seen.has(actual)) continue
    seen.add(actual)
    for (const name of await listDir(dir)) {
      // Files next to these hold per-session keys, which are none of our business.
      if (!/^\d+\.json$/.test(name)) continue
      const record = await readJson(path.join(dir, name)).catch(() => null)
      if (Number.isInteger(record?.pid)) records.push({ record, target })
    }
  }
  const running = await processes(records.map(({ record }) => record.pid))
  return records.flatMap(({ record, target }) => {
    const process = running.get(record.pid)
    if (!process || !sameProcess(record, process)) return []
    return [{
      pid: record.pid,
      cwd: typeof record.cwd === 'string' ? record.cwd : null,
      name: typeof record.name === 'string' ? record.name : null,
      sessionId: typeof record.sessionId === 'string' && /^[\w-]+$/.test(record.sessionId) ? record.sessionId : null,
      host: record.entrypoint === 'orca' ? 'orca' : record.entrypoint === 'cli' ? 'terminal' : null,
      quietSince: typeof record.statusUpdatedAt === 'number' ? record.statusUpdatedAt : typeof record.updatedAt === 'number' ? record.updatedAt : null,
      status: typeof record.status === 'string' ? record.status : null,
      updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : null,
      startedAt: process.startedAt,
      args: process.args,
      target
    }]
  })
}

/** A process id can be reused after a crash; the start time tells the two apart. */
function sameProcess(record, process) {
  const recorded = Date.parse(`${record.procStart} UTC`)
  if (Number.isFinite(recorded)) return Math.abs(recorded - process.startedAt) <= START_SLACK
  return typeof record.startedAt !== 'number' || record.startedAt >= process.startedAt - START_SLACK
}

/**
 * The token a session will use for its next request, as a fingerprint, and how that is known.
 *
 * `pin`: started with one of our files. `file`: started with another settings file.
 * `settings`: follows settings.json, which Claude Code re-reads while running.
 * `override`: a stronger credential in settings.json wins. `unknown`: signed in with /login, or a
 * variable in the shell that started it; the environment of other processes is not read.
 */
export async function attribute(session, paths, { clearedAt = 0 } = {}) {
  const own = await inspectSettings(session.target.file)
  const given = await readGivenSettings(session)
  // Settings files are combined, so an API key in either one beats a setup token in the other.
  const stronger = strongerCredential(given?.settings) ?? own.stronger
  if (stronger) return { fp: null, via: 'override', sure: true, stronger }

  const ours = pinnedFingerprint(session.args, paths)
  if (ours) return { fp: ours, via: 'pin', sure: true }
  const token = given?.settings?.env?.[TOKEN_KEY]
  if (typeof token === 'string' && token) return { fp: fingerprint(token), via: 'file', sure: given.sure }
  if (own.status === 'token') return { fp: own.fp, via: 'settings', sure: true }
  return { fp: null, via: 'unknown', sure: false, keepsOldToken: session.startedAt < clearedAt }
}

function pinnedFingerprint(args, paths) {
  for (const dir of [paths.pins, paths.merged]) {
    const at = args.lastIndexOf(`${dir}${path.sep}`)
    if (at < 0) continue
    const match = /^([0-9a-f]{16})(-[0-9a-f]{12})?\.json/.exec(args.slice(at + dir.length + 1))
    if (match) return match[1]
  }
  return null
}

/** The last --settings value, file or inline JSON. `ps` drops quoting, so paths are tried by length. */
async function readGivenSettings(session) {
  const at = Math.max(session.args.lastIndexOf(' --settings '), session.args.lastIndexOf(' --settings='))
  if (at < 0) return null
  const text = session.args.slice(at + ' --settings '.length)
  if (text.startsWith('{')) {
    for (let end = text.indexOf('}'); end >= 0; end = text.indexOf('}', end + 1)) {
      try {
        return { settings: JSON.parse(text.slice(0, end + 1)), sure: true }
      } catch {
        // The object goes on past this brace.
      }
    }
    return null
  }
  for (const match of text.matchAll(/ |$/g)) {
    const file = path.resolve(session.cwd ?? '/', text.slice(0, match.index))
    const stat = await fs.stat(file).catch(() => null)
    if (!stat?.isFile()) continue
    const settings = await readJson(file).catch(() => null)
    // The file is read once at launch, so a later edit makes this an assumption.
    return settings && { settings, sure: stat.mtimeMs <= session.startedAt + START_SLACK }
  }
  return null
}
