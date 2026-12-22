import fs from 'node:fs/promises'
import path from 'node:path'
import { listDir, readText, writeAtomic } from './fsx.mjs'
import { fingerprint } from './token.mjs'

export const TOKEN_KEY = 'CLAUDE_CODE_OAUTH_TOKEN'

/**
 * Credentials Claude Code prefers over CLAUDE_CODE_OAUTH_TOKEN, in its documented order.
 * https://code.claude.com/docs/en/authentication#authentication-precedence
 */
const STRONGER_ENV = [
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_API_KEY'
]

/** Every settings file a Claude Code session on this computer can start from. */
export async function findTargets(paths) {
  const targets = [
    { id: 'claude', label: 'Claude Code', dir: paths.claudeDir, orca: false }
  ]
  for (const name of (await listDir(paths.orcaProfiles)).sort()) {
    const dir = path.join(paths.orcaProfiles, name, 'home')
    const stat = await fs.stat(dir).catch(() => null)
    if (stat?.isDirectory()) targets.push({ id: `orca:${name}`, label: 'Orca profile', dir, orca: true })
  }
  const profiles = targets.filter((target) => target.orca)
  if (profiles.length > 1) profiles.forEach((target, i) => (target.label = `Orca profile ${i + 1}`))
  return targets.map((target) => ({ ...target, file: path.join(target.dir, 'settings.json') }))
}

function parseSettings(text, file) {
  let value
  try {
    value = text.trim() ? JSON.parse(text) : {}
  } catch {
    throw new Error(`${file} is not valid JSON, so nothing was changed.`)
  }
  if (!isRecord(value) || (value.env !== undefined && !isRecord(value.env))) {
    throw new Error(`${file} does not look like Claude Code settings, so nothing was changed.`)
  }
  return value
}

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What wins over the managed token in one settings object, or null. */
export function strongerCredential(settings) {
  const env = isRecord(settings?.env) ? settings.env : {}
  const name = STRONGER_ENV.find((key) => env[key] && env[key] !== '0' && env[key] !== 'false')
  return name ?? (settings?.apiKeyHelper ? 'apiKeyHelper' : null)
}

/** @returns {Promise<{status: 'missing'|'unreadable'|'none'|'token', fp: string|null, stronger: string|null}>} */
export async function inspectSettings(file) {
  try {
    const text = await readText(file)
    if (text === null) return { status: 'missing', fp: null, stronger: null }
    const settings = parseSettings(text, file)
    const token = settings.env?.[TOKEN_KEY]
    const stronger = strongerCredential(settings)
    if (typeof token !== 'string' || !token) return { status: 'none', fp: null, stronger }
    return { status: 'token', fp: fingerprint(token), stronger }
  } catch {
    return { status: 'unreadable', fp: null, stronger: null }
  }
}

/**
 * Gives every target the token `choose(currentToken, target)` returns (null removes it).
 * All files are read and parsed before the first write, and a failed write puts back the ones
 * already changed, so sessions never end up split between two accounts by an error.
 * @returns {Promise<{changed: string[], skipped: string[], previous: Record<string, string|null>}>}
 */
export async function writeTokens(targets, choose) {
  const jobs = new Map()
  const skipped = []
  for (const target of targets) {
    const file = await fs.realpath(target.file).catch(() => target.file)
    if (jobs.has(file)) continue
    const text = await readText(file)
    if (text === null) {
      // A missing Orca profile file is Orca's to create; the user's own one is safe to start.
      const dir = await fs.stat(target.dir).catch(() => null)
      if (target.orca || !dir) {
        skipped.push(target.id)
        continue
      }
    }
    const settings = parseSettings(text ?? '', file)
    const current = typeof settings.env?.[TOKEN_KEY] === 'string' ? settings.env[TOKEN_KEY] : null
    const next = choose(current, target)
    if (next === current) continue
    const stat = text === null ? null : await fs.stat(file)
    jobs.set(file, { target, file, text, settings, current, next, mode: stat ? stat.mode & 0o777 : 0o600 })
  }
  const done = []
  try {
    for (const job of jobs.values()) {
      if ((await readText(job.file)) !== job.text) {
        throw new Error(`${job.file} changed while it was being updated. Try again.`)
      }
      if (job.next === null && job.text === null) continue
      const env = { ...job.settings.env }
      if (job.next === null) delete env[TOKEN_KEY]
      else env[TOKEN_KEY] = job.next
      const updated = { ...job.settings, env }
      if (Object.keys(env).length === 0) delete updated.env
      const mode = job.next === null ? job.mode : job.mode & 0o700
      await writeAtomic(job.file, `${JSON.stringify(updated, null, indentOf(job.text))}\n`, mode)
      done.push(job)
    }
  } catch (error) {
    for (const job of done) {
      if (job.text === null) await fs.rm(job.file, { force: true })
      else await writeAtomic(job.file, job.text, job.mode)
    }
    throw error
  }
  return {
    changed: done.map((job) => job.target.id),
    skipped,
    previous: Object.fromEntries(done.map((job) => [job.file, job.current]))
  }
}

function indentOf(text) {
  const match = /\n([ \t]+)"/.exec(text ?? '')
  return match ? match[1] : 2
}
