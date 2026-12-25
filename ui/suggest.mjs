/** What the pin dialog suggests. No page and no Node here, so the worker and tests use it too. */
import { percent } from './format.mjs'

/** Ignores case and marks, so "dieu phoi" finds "Điều phối". `đ` has no marks to strip. */
export const fold = (text) => String(text ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')

/** Typed text that names a folder rather than searching the list. */
export const isPath = (text) => /^\s*(\/|~(\/|$))/.test(text)

/**
 * The items holding every typed word in their name or path, best first: the name starts with the
 * text, then the name holds it, then the rest. Items that are equally good keep their order.
 */
export function match(items, query) {
  const text = fold(query).trim()
  if (!text) return [...items]
  const words = text.split(/\s+/)
  const rank = ({ name }) => {
    const folded = fold(name)
    return folded.startsWith(text) ? 0 : folded.includes(text) ? 1 : 2
  }
  return items
    .filter((item) => {
      const all = fold(`${item.name} ${item.folder ?? ''} ${item.target ?? ''}`)
      return words.every((word) => all.includes(word))
    })
    .sort((a, b) => rank(a) - rank(b))
}

const trimmed = (dir) => String(dir ?? '').trim().replace(/(?<=.)\/+$/, '')

/** The pin of a folder, given in full or from `~`. */
export function folderPin(pins, dir) {
  const wanted = trimmed(dir)
  return wanted ? pins.find((pin) => pin.kind === 'project' && (trimmed(pin.target) === wanted || trimmed(pin.folder) === wanted)) ?? null : null
}

/** What is left of each main limit, to pick an account by. A stale reading only says the most there can be. */
export function quotaText({ check, windows }) {
  if (check?.status === 'invalid') return 'Token refused'
  const parts = [['five_hour', '5h'], ['seven_day', '7d']].flatMap(([id, name]) => {
    const window = windows.find((item) => item.id === id)
    if (!window || window.used === null) return []
    const left = 100 - Number.parseInt(percent(window.used), 10)
    return [`${name} ${window.state === 'stale' ? '≤' : ''}${left}% left`]
  })
  return parts.join(' · ') || 'Usage not known'
}

/** Projects, then bots, each with the pin it already has. Those without one come first: they are what is left to do. */
export function targetsOf({ projects, bots, pins }) {
  const open = (list) => list.sort((a, b) => Boolean(a.pin) - Boolean(b.pin))
  return [
    ...open((projects ?? []).map((project) => ({
      kind: 'project', target: project.path, name: project.name, folder: project.folder,
      pin: folderPin(pins, project.real ?? project.path)
    }))),
    ...open(bots.map((bot) => ({
      kind: 'bot', target: bot.id, name: bot.name, folder: bot.folder, bot,
      pin: pins.find((pin) => pin.kind === 'bot' && pin.target === bot.id) ?? null
    })))
  ]
}
