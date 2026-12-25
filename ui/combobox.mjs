/**
 * A text field with a list of suggestions below it. The list is part of the dialog's flow, so a
 * narrow panel cannot cut it off. A suggestion counts only once it is picked: typing clears the pick.
 */
import { h } from './dom.mjs'

/**
 * `suggest(text, typed)` returns, or resolves to, `{ options, message, active }`. `typed` is false
 * while the text is only the name of what was picked. An option is
 * `{ value, text, label, detail, note, group, art, open }`: `open` puts its text in the field and
 * suggests again, the way a folder leads to the folders inside it.
 */
export function combobox({ id, label, placeholder, chosen = null, suggest, onChange = () => {}, hint }) {
  const input = h('input', {
    id, type: 'text', role: 'combobox', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder,
    'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': `${id}-list`, 'aria-describedby': `${id}-status ${id}-hint`,
    value: chosen?.text ?? ''
  })
  const list = h('ul.options', { id: `${id}-list`, role: 'listbox', 'aria-label': label })
  const status = h('p.suggest-status', { id: `${id}-status`, role: 'status' })
  const note = h('small', { id: `${id}-hint` })
  const node = h('div.field.combo', null, h('label', { for: id }, label), input, list, status, note)

  let open = false
  let typed = false
  let options = []
  let active = -1
  let turn = 0

  const describe = () => note.replaceChildren(...[hint?.(chosen, input.value)].flat().filter(Boolean))

  function paint(message) {
    list.hidden = !open || !options.length
    status.textContent = open ? message ?? '' : ''
    input.setAttribute('aria-expanded', String(!list.hidden))
    const rows = []
    let group
    let box = list
    options.forEach((option, index) => {
      if (option.group && option.group !== group) {
        group = option.group
        box = h('ul', { role: 'group', 'aria-label': group }, h('li.group', { role: 'presentation' }, group))
        rows.push(h('li', { role: 'presentation' }, box))
      }
      const row = h('li.option', {
        id: `${id}-${index}`, role: 'option',
        // Keeps the focus in the field.
        onmousedown: (event) => event.preventDefault(),
        onclick: () => pick(option),
        onpointermove: () => active !== index && highlight(index)
      }, option.art, h('span.what', null, h('strong', null, option.label), option.detail && h('span.quiet', null, option.detail)),
        option.note && h('small', null, option.note))
      if (box === list) rows.push(row)
      else box.append(row)
    })
    list.replaceChildren(...rows)
    highlight(active)
  }

  function highlight(index) {
    active = index
    for (const [at, row] of [...list.querySelectorAll('[role=option]')].entries()) row.setAttribute('aria-selected', String(at === index))
    const row = list.querySelector(`#${CSS.escape(`${id}-${index}`)}`)
    if (open && row) {
      input.setAttribute('aria-activedescendant', row.id)
      row.scrollIntoView({ block: 'nearest' })
    } else input.removeAttribute('aria-activedescendant')
  }

  async function show() {
    open = true
    const mine = ++turn
    const answer = suggest(input.value, typed)
    if (answer instanceof Promise) {
      // Nothing can be picked from the answer to older text.
      options = []
      active = -1
      paint('Looking for folders...')
    }
    const found = await answer
    if (mine !== turn) return
    options = found.options
    active = found.active ?? -1
    paint(found.message)
  }

  function close() {
    turn++
    open = false
    options = []
    active = -1
    paint()
    input.removeAttribute('aria-activedescendant')
  }

  function set(option) {
    chosen = option
    input.value = option?.text ?? ''
    typed = false
    describe()
  }

  function pick(option) {
    // Tells the form that the field changed, as typing does.
    input.dispatchEvent(new Event('change', { bubbles: true }))
    if (option.open) {
      chosen = null
      input.value = option.text
      typed = true
      describe()
      onChange(null, input.value)
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
      return show()
    }
    set(option)
    close()
    onChange(option, input.value)
  }

  input.addEventListener('input', () => {
    chosen = null
    typed = true
    describe()
    onChange(null, input.value)
    show()
  })
  input.addEventListener('click', () => open || show())
  input.addEventListener('focus', () => chosen && input.select())
  input.addEventListener('keydown', (event) => {
    // An input method is still writing the word: its keys are not for the list, and must not send the form.
    if (event.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter') event.preventDefault()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) return show()
      if (!options.length) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      highlight(active < 0 ? (step > 0 ? 0 : options.length - 1) : (active + step + options.length) % options.length)
    } else if (!open) {
      return
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (options[active]) pick(options[active])
      else close()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (event.key === 'Tab') {
      const option = !event.shiftKey && options[active]
      if (!option) return close()
      // A folder keeps the focus, to type the next part.
      if (option.open) event.preventDefault()
      pick(option)
    }
  })
  describe()
  paint()

  return {
    node, input, set, close,
    get chosen() { return chosen },
    get text() { return input.value },
    /** Closes the list when a click lands elsewhere. On click, so that nothing moves under the pointer before. */
    outside: (event) => { if (open && !event.composedPath().includes(node)) close() }
  }
}
