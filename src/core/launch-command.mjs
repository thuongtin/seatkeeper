import { isManagementCommand, splitSettings } from './route.mjs'

/**
 * Splits a simple POSIX command line. Returns null for anything that needs a real shell to
 * understand (variables, pipes, substitutions): such a launch is left untouched.
 */
export function splitCommand(command) {
  const words = []
  let word = ''
  let open = false
  for (let i = 0; i < command.length; i++) {
    const char = command[i]
    if (char === "'") {
      const end = command.indexOf("'", i + 1)
      if (end < 0) return null
      word += command.slice(i + 1, end)
      open = true
      i = end
    } else if (char === '"') {
      open = true
      for (i++; command[i] !== '"'; i++) {
        if (i >= command.length || command[i] === '$' || command[i] === '`') return null
        if (command[i] === '\\' && '"\\$`'.includes(command[i + 1])) i++
        word += command[i]
      }
    } else if (char === '\\') {
      if (i + 1 >= command.length || command[i + 1] === '\n') return null
      word += command[++i]
      open = true
    } else if (char === ' ' || char === '\t') {
      if (open) words.push(word)
      word = ''
      open = false
    } else if ('$`|&;<>()\n*?[#~!{}'.includes(char)) {
      return null
    } else {
      word += char
      open = true
    }
  }
  if (open) words.push(word)
  return words
}

export const quote = (word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)

const ASSIGNMENT = /^[A-Za-z_]\w*=/

/**
 * Adds a settings file to the command Orca is about to run.
 * @param {string} command
 * @param {(settings: string|null, args: string[]) => string|null} resolve
 * @returns {{command: string, applied: boolean, reason?: 'complex'|'not-claude'}}
 */
export function pinCommand(command, resolve) {
  const words = splitCommand(command)
  if (!words) return { command, applied: false, reason: 'complex' }
  const at = words.findIndex((word) => !ASSIGNMENT.test(word))
  if (at < 0 || !/(^|\/)claude$/.test(words[at])) return { command, applied: false, reason: 'not-claude' }
  const args = words.slice(at + 1)
  if (isManagementCommand(args)) return { command, applied: false }
  const { rest, settings } = splitSettings(args)
  const file = resolve(settings, args)
  if (!file) return { command, applied: false }
  const line = [...words.slice(0, at + 1), '--settings', file, ...rest]
  // An assignment keeps its name bare: quoting the whole word would make it a command.
  const text = line.map((word, i) => {
    if (i >= at) return quote(word)
    const split = word.indexOf('=') + 1
    return word.slice(0, split) + (word.slice(split) ? quote(word.slice(split)) : '')
  })
  return { command: text.join(' '), applied: true }
}
