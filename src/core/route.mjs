/**
 * Which pin a launch falls under, and the --settings value that applies it. Runs inside the plugin
 * worker (launch hook) and, copied beside the shim, as a small process before Claude Code starts,
 * so it imports nothing but Node.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** Subcommands that manage Claude Code itself and must see the user's own sign-in. */
const SUBCOMMANDS = new Set([
  'agents', 'auth', 'config', 'doctor', 'install', 'login', 'logout', 'mcp', 'migrate-installer', 'plugin',
  'plugins', 'project', 'remote-control', 'setup-token', 'update', 'upgrade'
])

const real = (file) => {
  try {
    return fs.realpathSync(file)
  } catch {
    return path.resolve(file)
  }
}

/** The shared Git directory of the repository holding `dir`: the same for all of its worktrees. */
export function repositoryId(dir) {
  for (let current = real(dir); ; current = path.dirname(current)) {
    const dotGit = path.join(current, '.git')
    try {
      const stat = fs.statSync(dotGit)
      if (stat.isDirectory()) return real(dotGit)
      const match = /^gitdir: (.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))
      if (!match) return null
      const gitDir = path.resolve(current, match[1].trim())
      try {
        const common = fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()
        return real(path.resolve(gitDir, common))
      } catch {
        return real(gitDir)
      }
    } catch {
      if (path.dirname(current) === current) return null
    }
  }
}

export function isInside(child, parent) {
  const relative = path.relative(parent, child)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

/** The bot a session belongs to: its own folder, or the skills folder Orca adds for it. */
export function botOf({ cwd, args = [] }, bots) {
  const here = cwd ? real(cwd) : null
  const byFolder = here && bots.find((bot) => isInside(here, real(bot.dir)))
  if (byFolder) return byFolder
  return bots.find((bot) => args.some((arg) => arg.split(/[/\\=]/).includes(bot.id))) ?? null
}

/**
 * The pin that names this session itself. Bot pins win over project pins. Among projects the deepest folder containing the session wins,
 * then a pin on the same repository, which is what covers worktrees stored elsewhere.
 */
export function findPin(pins, { cwd, args = [] }, bots = []) {
  const bot = botOf({ cwd, args }, bots)
  const botPin = bot && pins.find((pin) => pin.kind === 'bot' && pin.target === bot.id)
  if (botPin) return botPin
  if (!cwd) return null
  const here = real(cwd)
  const projects = pins.filter((pin) => pin.kind === 'project')
  const containing = projects
    .map((pin) => ({ pin, dir: real(pin.target) }))
    .filter(({ dir }) => isInside(here, dir))
    .sort((a, b) => b.dir.length - a.dir.length)
  if (containing.length) return containing[0].pin
  const repo = repositoryId(here)
  if (!repo) return null
  return projects.find((pin) => repositoryId(pin.target) === repo && isRepositoryRoot(pin.target)) ?? null
}

/**
 * Whether the bot that made the workspace could decide: only when no pin names this session itself.
 * A chat known to belong to a bot goes by that bot alone, wherever it works.
 */
export const mayInherit = (pins, session, bots = []) =>
  Boolean(session.cwd) && pins.some((pin) => pin.kind === 'bot') && !botOf(session, bots) && !findPin(pins, session, bots)

/** The pin a worker takes from the bot that made its workspace. */
export const inheritedPin = (pins, botId) => (botId && pins.find((pin) => pin.kind === 'bot' && pin.target === botId)) || null

const isRepositoryRoot = (dir) => fs.existsSync(path.join(dir, '.git'))

/** Separates `--settings` from the other arguments. Everything after `--` is left alone. */
export function splitSettings(args) {
  const rest = []
  let settings = null
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--') {
      rest.push(...args.slice(i))
      break
    }
    if (args[i] === '--settings' && i + 1 < args.length) settings = args[++i]
    else if (args[i].startsWith('--settings=')) settings = args[i].slice('--settings='.length)
    else rest.push(args[i])
  }
  return { rest, settings }
}

export const isManagementCommand = (args) => args.length > 0 && SUBCOMMANDS.has(args[0])

/**
 * Claude Code keeps only the last --settings, so a launch that already has one gets a private file
 * holding both. The name starts with the token's fingerprint; sessions are attributed by it.
 */
export function settingsFor(pin, existing, { cwd, pinsDir, mergedDir }) {
  const pinFile = path.join(pinsDir, `${pin.fp}.json`)
  const pinned = JSON.parse(fs.readFileSync(pinFile, 'utf8'))
  if (!existing) return pinFile
  const text = existing.trim().startsWith('{')
    ? existing
    : fs.readFileSync(path.resolve(cwd ?? '.', existing), 'utf8')
  const base = JSON.parse(text)
  const body = JSON.stringify({ ...base, env: { ...base.env, ...pinned.env } })
  const hash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 12)
  const file = path.join(mergedDir, `${pin.fp}-${hash}.json`)
  fs.mkdirSync(mergedDir, { recursive: true, mode: 0o700 })
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, body, { mode: 0o600 })
  fs.renameSync(temp, file)
  return file
}
