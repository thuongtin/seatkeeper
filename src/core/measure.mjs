import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { privateDir } from './fsx.mjs'
import { redact } from './token.mjs'

/**
 * Usage is read by asking the user's own Claude Code to answer one tiny prompt: the reply carries
 * the account's limit windows. The plugin itself never contacts Anthropic.
 */
const ARGS = [
  '-p', 'hi',
  '--model', 'haiku',
  '--tools', '',
  '--system-prompt', 'Reply ok.',
  '--no-session-persistence',
  '--output-format', 'stream-json',
  '--verbose'
]

/** Only what a network client needs. Other Anthropic variables could select another account. */
const PASS_ENV = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'CLAUDE_CODE_GIT_BASH_PATH',
  'NODE_EXTRA_CA_CERTS', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy'
]

const TIMEOUT = 60_000
const MAX_OUTPUT = 4 * 1024 * 1024

/**
 * Finds Claude Code itself. Shell-script wrappers are passed over: one that picks an account of its
 * own would make the reading belong to someone else.
 */
export async function findClaude(env, paths) {
  const dirs = [
    ...(env.PATH ?? '').split(path.delimiter),
    path.join(paths.home, '.local', 'bin'),
    ...(process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin'])
  ]
  for (const dir of new Set(dirs.filter(Boolean))) {
    const file = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude')
    try {
      await fs.access(file, fs.constants.X_OK)
      if (!(await isShellScript(file))) return file
    } catch {
      // Not here; keep looking.
    }
  }
  return null
}

async function isShellScript(file) {
  const handle = await fs.open(file)
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(128), 0, 128, 0)
    const first = buffer.toString('latin1', 0, bytesRead).split('\n')[0]
    return /^#!.*\b(sh|bash|zsh|dash|ksh|fish)\b/.test(first)
  } finally {
    await handle.close()
  }
}

/**
 * @returns {Promise<{status: 'ok'|'limited'|'invalid'|'failed', windows: Reading[], tokens: number|null, message: string|null}>}
 * @typedef {{id: string, used: number, resetsAt: number|null, limited: boolean}} Reading
 */
export async function measure({ claude, token, paths, env = process.env, timeout = TIMEOUT }) {
  const cwd = path.join(paths.meter, 'empty')
  const configDir = path.join(paths.meter, 'config')
  await privateDir(cwd)
  await privateDir(configDir)
  const childEnv = Object.fromEntries(PASS_ENV.filter((key) => env[key]).map((key) => [key, env[key]]))
  Object.assign(childEnv, {
    CLAUDE_CONFIG_DIR: configDir,
    CLAUDE_CODE_OAUTH_TOKEN: token,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_MAX_RETRIES: '0',
    DISABLE_AUTOUPDATER: '1'
  })
  const { output, error } = await run(claude, ARGS, { cwd, env: childEnv, timeout })
  if (error) return { status: 'failed', windows: [], tokens: null, message: error }
  return parseOutput(output)
}

function run(file, args, { cwd, env, timeout }) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    let output = ''
    let error = null
    const stop = (message) => {
      error ??= message
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => stop('Claude Code did not answer within a minute.'), timeout)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      output += chunk
      if (output.length > MAX_OUTPUT) stop('Claude Code printed more than expected.')
    })
    child.on('error', (cause) => {
      clearTimeout(timer)
      resolve({ output, error: `Claude Code could not be started (${cause.code ?? 'unknown error'}).` })
    })
    child.on('close', () => {
      clearTimeout(timer)
      resolve({ output, error })
    })
  })
}

/**
 * Reads the stream Claude Code prints. `unifiedWindows` is not in its published types, so every
 * field is checked and a missing one means "not reported", never zero.
 */
export function parseOutput(output) {
  let info = null
  let result = null
  for (const line of output.split('\n')) {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      continue
    }
    if (message?.type === 'rate_limit_event') info = message.rate_limit_info ?? info
    if (message?.type === 'result') result = message
  }
  const windows = readWindows(info)
  const tokens = countTokens(result?.usage)
  if (!result) {
    return { status: 'failed', windows, tokens, message: 'Claude Code stopped before answering.' }
  }
  if (!result.is_error) {
    // An answer without a limit is no reading: the old numbers must not pass for new ones.
    if (!windows.length) return { status: 'failed', windows, tokens, message: 'Claude Code answered, but reported no usage limits.' }
    return { status: 'ok', windows, tokens, message: null }
  }
  const code = result.api_error_status
  if (code === 401) {
    return { status: 'invalid', windows: [], tokens, message: 'Anthropic did not accept this token. Create a new one with `claude setup-token`.' }
  }
  if (code === 429 && windows.some((window) => window.limited)) {
    return { status: 'limited', windows, tokens, message: null }
  }
  const detail = typeof result.result === 'string' ? redact(result.result).slice(0, 200) : `error ${code ?? 'unknown'}`
  return { status: 'failed', windows, tokens, message: `Claude Code could not get an answer: ${detail}` }
}

function readWindows(info) {
  const windows = []
  const add = (id, value) => {
    const used = value?.utilization
    if (typeof used !== 'number' || !Number.isFinite(used) || used < 0) return
    const resets = value.resetsAt
    windows.push({
      id,
      used: Math.min(1, used),
      resetsAt: typeof resets === 'number' && resets > 0 ? resets * 1000 : null,
      limited: value.status === 'rejected'
    })
  }
  const unified = info?.unifiedWindows
  if (unified && typeof unified === 'object') {
    for (const [id, value] of Object.entries(unified)) if (/^[a-z0-9_]{1,40}$/.test(id)) add(id, value)
  }
  // Documented fields describe one window, the one closest to its limit.
  const single = info?.rateLimitType
  if (typeof single === 'string' && !windows.some((window) => window.id === single)) add(single, info)
  return windows
}

function countTokens(usage) {
  const parts = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens']
  const numbers = parts.map((key) => usage?.[key]).filter((value) => typeof value === 'number')
  return numbers.length ? numbers.reduce((a, b) => a + b, 0) : null
}
