import path from 'node:path'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { fakeToken, makeApp, sandbox } from './sandbox.mjs'

const NOW = Date.now()
const STARTED = Math.floor((NOW - 3600_000) / 1000) * 1000
const PNG = 'data:image/png;base64,iVBORw0KGgo='
let box
let record
let ended
let commandRunning

/** One chat in a pinned folder that was started before its pin, so it follows settings.json. */
beforeEach(async () => {
  box = sandbox()
  ended = []
  commandRunning = false
  record = { pid: 4242, sessionId: 'abc-123', cwd: path.join(box.home, 'code'), startedAt: STARTED, entrypoint: 'orca', status: 'idle', statusUpdatedAt: NOW - 60_000 }
  box.write(path.join(record.cwd, 'x'), '')
  box.write(box.main, { model: 'opus' })
})
afterEach(() => box.remove())

const save = (more = {}) => box.write(path.join(box.paths.claudeDir, 'sessions', '4242.json'), Object.assign(record, more))

async function setup({ args = 'claude --resume abc-123', launcher = true } = {}) {
  save()
  const { app } = makeApp(box, {
    app: {
      processes: async () => new Map(ended.length ? [] : [[4242, { startedAt: STARTED, args }]]),
      commandRunning: async () => commandRunning, end: (pid) => ended.push(pid)
    }
  })
  const main = await app.addAccount({ name: 'Main', token: fakeToken('MAIN'), check: false })
  const other = await app.addAccount({ name: 'Other', token: fakeToken('OTHER'), check: false })
  await app.switchTo({ id: main.id })
  await app.setPin({ kind: 'project', target: record.cwd, accountId: other.id })
  if (launcher) await app.installShim()
  return app
}
const row = async (app) => (await app.snapshot()).sessions[0]
const id = { pid: 4242, startedAt: STARTED }

test('an idle chat on the wrong account is explained and restarted on request only', async () => {
  const app = await setup()
  const before = await row(app)
  assert.equal(before.problem, 'pin-later')
  assert.deepEqual(before.fix, { kind: 'restart' })
  await app.restartWaiting()
  assert.deepEqual(ended, [])
  assert.deepEqual(await app.restartSession(id), { restarted: true })
  assert.deepEqual(ended, [4242])
})

test('a working chat is never ended: it waits until it has been quiet', async () => {
  const app = await setup()
  save({ status: 'busy' })
  assert.deepEqual(await app.restartSessions({ sessions: [id] }), { restarted: 0, waiting: 1 })
  assert.equal((await row(app)).waiting, true)
  await app.restartWaiting()
  save({ status: 'idle', statusUpdatedAt: Date.now() })
  await app.restartWaiting()
  save({ statusUpdatedAt: Date.now() - 60_000 })
  commandRunning = true
  await app.restartWaiting()
  assert.deepEqual(ended, [])
  commandRunning = false
  await app.restartWaiting()
  assert.deepEqual(ended, [4242])
})

test('a waiting restart can be cancelled, and ends when the session is right again', async () => {
  const app = await setup()
  save({ status: 'busy' })
  await app.restartSession(id)
  await app.restartSession({ ...id, cancel: true })
  assert.equal((await row(app)).waiting, false)
  await app.restartSession(id)
  const [pin] = (await app.snapshot()).pins
  await app.removePin({ id: pin.id })
  save({ status: 'idle' })
  await app.restartWaiting()
  assert.deepEqual(ended, [])
})

test('a reused process id and a session that is right are left alone', async () => {
  const app = await setup()
  assert.equal((await app.restartSession({ pid: 4242, startedAt: STARTED - 5000 })).gone, true)
  assert.deepEqual(ended, [])
})

test('a terminal gets a command instead, and a missing launcher is named first', async () => {
  record.entrypoint = 'cli'
  const app = await setup()
  assert.deepEqual((await row(app)).fix, { kind: 'resume', command: 'claude --resume abc-123' })
  await assert.rejects(app.restartSession(id), /cannot restart/)
  await app.removeShim()
  assert.deepEqual((await row(app)).fix, { kind: 'launcher' })
  assert.deepEqual(ended, [])
})

test('a bot is known by its folder and its picture comes from there', async () => {
  const dir = path.join(box.paths.bots, 'helper')
  box.write(path.join(dir, 'bot.json'), { id: 'bot-helper', name: 'Helper' })
  record.cwd = dir
  const app = await setup()
  assert.equal((await row(app)).botId, 'bot-helper')
  assert.deepEqual((await app.snapshot()).bots, [{ id: 'bot-helper', name: 'Helper', avatar: null }])
  assert.equal(await app.avatarOf({ id: 'bot-helper' }), null)
  box.write(path.join(dir, 'avatar.png'), Buffer.from(PNG.split(',')[1], 'base64').toString('latin1'))
  assert.ok((await app.snapshot()).bots[0].avatar)
  assert.match(await app.avatarOf({ id: 'bot-helper' }), /^data:image\/png;base64,/)
  assert.equal(await app.avatarOf({ id: '../helper' }), null)
})
