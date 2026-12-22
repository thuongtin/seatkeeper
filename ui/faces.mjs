import { request } from './bridge.mjs'
import { h } from './dom.mjs'
import { jack } from './meters.mjs'

/** Twice the largest size shown, for sharp screens. */
const SIZE = 72
/** Small copies of bot pictures by bot and revision. `null` while loading or when there is none. */
const pictures = new Map()

const load = (source) => new Promise((resolve, reject) => {
  const image = new Image()
  image.onload = () => resolve(image)
  image.onerror = reject
  image.src = source
})

/** The files are large and the page is redrawn often, so each one is fetched once and kept small. */
async function shrink(source) {
  const image = await load(source)
  const canvas = h('canvas', { width: SIZE, height: SIZE })
  const side = Math.min(image.naturalWidth, image.naturalHeight)
  const context = canvas.getContext('2d')
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, SIZE, SIZE)
  return canvas.toDataURL('image/png')
}

async function fetchPicture(bot, key) {
  try {
    const source = await request('avatarOf', { id: bot.id })
    if (!source) return
    const small = await shrink(source)
    pictures.set(key, small)
    for (const node of document.querySelectorAll(`[data-face="${CSS.escape(key)}"]`)) node.replaceChildren(picture(small))
  } catch {
    // The letter stays.
  }
}

const picture = (src) => h('img', { src, alt: '', draggable: 'false' })

/** Who a row is about: the bot's own picture, or the first letter of its name. The seat it uses sits in the corner. */
export function face(name, bot, account) {
  const key = bot?.avatar ? `${bot.id} ${bot.avatar}` : null
  if (key && !pictures.has(key)) {
    pictures.set(key, null)
    fetchPicture(bot, key)
  }
  const small = key && pictures.get(key)
  const letter = [...name.replace(/^[^\p{L}\p{N}]+/u, '')][0]?.toUpperCase() ?? '?'
  return h('span.face', { 'aria-hidden': 'true' },
    h('span.portrait', { 'data-face': key }, small ? picture(small) : h('b', null, letter)),
    account !== undefined && jack(account))
}
