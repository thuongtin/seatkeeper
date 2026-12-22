import crypto from 'node:crypto'

const TOKEN_SHAPE = /^sk-ant-oat\d{2}-[A-Za-z0-9_-]{20,}$/
const ANY_SECRET = /sk-ant-[A-Za-z0-9_-]+/g

/** Accepts what `claude setup-token` prints, including line breaks added by a narrow terminal. */
export function parseToken(input) {
  const token = String(input ?? '').replace(/\s+/g, '')
  if (!token) throw new Error('Paste the token that `claude setup-token` printed.')
  if (!TOKEN_SHAPE.test(token)) {
    throw new Error('That is not a setup token. It should start with sk-ant-oat01-.')
  }
  return token
}

/** Names a token without revealing it. Setup tokens are long and random, so a hash is safe to keep. */
export function fingerprint(token) {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16)
}

export function redact(text) {
  return String(text).replace(ANY_SECRET, '[token]')
}
