import { h } from './dom.mjs'
import { icon } from './icons.mjs'

const DONE_FOR = 1800
const FAILED_FOR = 8000

/**
 * What each button is doing, by its key. It is kept apart from the page, because the page may be
 * drawn again while a button is still busy.
 * @type {Map<string, { phase: 'busy' | 'done' | 'failed', label: string, part?: number, width?: number }>}
 */
const states = new Map()
const looks = new WeakMap()
const atRest = new Set()

/** Calls `listener` when a button stops showing its result: only then may a finished one leave the page. */
export const onRest = (listener) => atRest.add(listener)

export const phaseOf = (key) => states.get(key)?.phase ?? null

/**
 * A button that shows what happens after it is pressed.
 * `tone` says what it is for: fix, primary, switch, danger (asks first or is final), remove, or plain.
 * `name` is read aloud instead of the label when the label alone is not clear.
 * Until the time `restUntil` it looks resting; `onclick` still runs, to say why.
 */
export function cta({ key, tone = 'plain', icon: symbol, label, name, busy = false, restUntil = null, onclick, class: more = '', ...props }) {
  const node = h('button', {
    type: 'button', ...props, class: `cta ${tone} ${more}`.trim(), 'data-key': key,
    onclick: (event) => {
      const phase = phaseOf(key)
      if (busy || phase === 'busy' || phase === 'done') event.preventDefault()
      else onclick?.(event)
    }
  })
  looks.set(node, { symbol, label, name, busy, restUntil })
  paint(node)
  const rest = restUntil - Date.now()
  if (rest > 0) setTimeout(() => paint(node), rest + 50)
  return node
}

function paint(node) {
  const { symbol, label, name, busy, restUntil } = looks.get(node)
  const state = states.get(node.dataset.key) ?? (busy ? { phase: 'busy', label: busy } : null)
  const phase = state?.phase
  if (phase) node.dataset.phase = phase
  else delete node.dataset.phase
  // Not `disabled`: that would drop keyboard focus.
  node.toggleAttribute('aria-busy', false)
  if (phase === 'busy') node.setAttribute('aria-busy', 'true')
  const resting = !phase && restUntil > Date.now()
  node.classList.toggle('resting', resting)
  if (resting || phase === 'busy' || phase === 'done') node.setAttribute('aria-disabled', 'true')
  else node.removeAttribute('aria-disabled')
  if (name && !phase) node.setAttribute('aria-label', name)
  else if (name) node.setAttribute('aria-label', `${state.label}: ${name}`)
  node.style.minWidth = state?.width ? `${state.width}px` : ''
  const shown = { busy: 'busy', done: 'done', failed: 'alert' }[phase] ?? symbol
  node.replaceChildren(...[
    shown && icon(shown), h('span', null, state?.label ?? label),
    state?.part !== undefined && h('i.progress', { style: { '--part': state.part } })
  ].filter(Boolean))
}

const nodesOf = (key) => [...document.querySelectorAll(`[data-key="${CSS.escape(key)}"]`)].filter((node) => looks.has(node))

function set(key, state) {
  if (state) states.set(key, state)
  else states.delete(key)
  for (const node of nodesOf(key)) paint(node)
}

/**
 * Runs `job` and shows it on the button: busy, then `done` or `failed`. `job` gets a function to
 * report progress with a label and a part from 0 to 1. Errors are passed on.
 */
export async function track(key, { busy, done, failed = 'Try again' }, job) {
  // The button does not get narrower, so what is beside it stays put.
  const width = Math.ceil(nodesOf(key)[0]?.getBoundingClientRect().width ?? 0)
  set(key, { phase: 'busy', label: busy, width })
  const settle = (phase, label, time) => {
    const state = { phase, label, width }
    set(key, state)
    setTimeout(() => {
      if (states.get(key) !== state) return
      set(key, null)
      for (const listener of atRest) listener()
    }, time)
  }
  try {
    const result = await job((label, part) => set(key, { phase: 'busy', label, part, width }))
    settle('done', done, DONE_FOR)
    return result
  } catch (error) {
    settle('failed', failed, FAILED_FOR)
    throw error
  }
}

export const reset = (key) => set(key, null)
