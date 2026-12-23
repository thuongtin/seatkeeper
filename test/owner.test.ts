import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, assert, beforeEach, describe, test } from 'orca/testing'
import { splitCommand } from '../src/core/launch-command.mjs'
import { findOrca, listOwners, ownerOf } from '../src/core/owner.mjs'
import { fingerprint } from '../src/core/token.mjs'
import { pinReason } from '../ui/format.mjs'
import { fakeToken, makeApp, notOnWindows, sandbox } from './sandbox.mjs'

const NOW = Date.now()
const STARTED = Math.floor((NOW - 3600_000) / 1000) * 1000
let box: ReturnType<typeof sandbox>
let orca: string
let work: string
beforeEach(() => {
  box = sandbox()
  box.write(box.main, { model: 'opus' })
  orca = path.join(box.home, 'cli', 'orca')
  work = path.join(box.home, 'work', 'tree')
  fs.mkdirSync(path.join(work, 'deep'), { recursive: true })
  box.write(path.join(box.paths.bots, 'helper', 'bot.json'), { id: 'bot-1', name: 'Helper' })
})
afterEach(() => box.remove())

/** A stand-in for Orca's command that knows one workspace, and `others`. */
const answer = (botId: string | null, more = {}, others: object[] = []) => {
  const row = { id: 'tree', instanceId: 'i-tree', path: work, hostId: 'local', botOwner: botId && { botId, how: 'created' }, ...more }
  script(`echo '${JSON.stringify({ ok: true, result: { worktrees: [row, ...others] } })}'`)
}
const script = (body: string) => {
  box.write(orca, `#!/bin/sh\necho "$@" >> ${box.home}/asked\n${body}\n`)
  fs.chmodSync(orca, 0o755)
}
const asked = () => fs.existsSync(path.join(box.home, 'asked'))

async function setup(options = {}) {
  const made = makeApp(box, { workspaces: [{ id: 'w', path: work, hostId: 'local' }], app: { orca, ...options } })
  const { app } = made
  const shared = await app.addAccount({ name: 'Shared', token: fakeToken('SHARED'), check: false })
  const bot = await app.addAccount({ name: 'Bot', token: fakeToken('BOT'), check: false })
  const project = await app.addAccount({ name: 'Project', token: fakeToken('PROJECT'), check: false })
  await app.switchTo({ id: shared.id })
  await app.setPin({ kind: 'bot', target: 'bot-1', accountId: bot.id })
  return { ...made, shared, bot, project }
}
const fileOf = (name: string) => path.join(box.paths.pins, `${fingerprint(fakeToken(name))}.json`)

describe('asking Orca', notOnWindows, () => {
  test('names the bot, and gives no answer for a remote workspace, an error, bad output or a missing command', async () => {
    answer('bot-1')
    assert.equal(await ownerOf(orca, work), 'bot-1')
    assert.deepEqual(await listOwners(orca), [{ dir: fs.realpathSync(work), botId: 'bot-1' }])
    answer('bot-1', { hostId: 'ssh:box' })
    assert.equal(await ownerOf(orca, work), null)
    for (const body of ['exit 1', 'echo nonsense', 'echo null', `echo '{"ok":false}'`, `echo '{"ok":true}'; exit 3`]) {
      script(body)
      assert.equal(await ownerOf(orca, work), null)
      assert.equal(await listOwners(orca), null)
    }
    assert.equal(await ownerOf(path.join(box.home, 'none'), work), null)
    assert.equal(await ownerOf(null, work), null)
  })

  test('follows the workspace of a worker that a worker started, and nothing else, back to the bot', async () => {
    const from = (id: string, more = {}) => ({ botOwner: null, lineage: { origin: 'orchestration', parentWorktreeId: id, parentWorktreeInstanceId: `i-${id}`, ...more } })
    const made = (id: string, more: object) => ({ id, instanceId: `i-${id}`, path: path.join(box.home, id), hostId: 'local', ...more })
    const top = made('top', { botOwner: { botId: 'bot-1', how: 'created' } })
    answer(null, from('middle'), [made('middle', from('top')), top])
    assert.equal(await ownerOf(orca, path.join(work, 'deep')), 'bot-1')
    for (const [more, others] of [
      [from('top', { origin: 'manual' }), [top]],
      [from('top', { parentWorktreeInstanceId: 'an earlier one' }), [top]],
      [from('top'), []],
      [from('top'), [{ ...top, hostId: 'ssh:box' }]],
      [from('middle'), [made('middle', from('tree'))]]
    ] as [object, object[]][]) {
      answer(null, more, others)
      assert.equal(await ownerOf(orca, work), null)
    }
  })

  test('gives up in time even when a program it started holds on', async () => {
    script('sleep 20 & sleep 20')
    const from = Date.now()
    assert.equal(await ownerOf(orca, work, { limit: 200 }), null)
    assert.ok(Date.now() - from < 3000)
  })

  test('uses the command of the Orca that runs it, never one from PATH', () => {
    answer(null)
    const contents = path.join(box.home, 'Orca.app', 'Contents')
    const runtime = path.join(contents, 'Frameworks', 'Helper.app', 'Contents', 'MacOS', 'Helper')
    assert.equal(findOrca({ PATH: path.dirname(orca) }, runtime), null)
    assert.equal(findOrca({ ORCA_CLI_COMMAND: 'orca' }, runtime), null)
    const own = path.join(contents, 'Resources', 'bin', 'orca')
    box.write(own, '#!/bin/sh\n')
    fs.chmodSync(own, 0o755)
    assert.equal(findOrca({}, runtime), own)
    assert.equal(findOrca({ ORCA_CLI_COMMAND: orca }, runtime), orca)
  })
})

describe('the launcher', notOnWindows, () => {
  const launch = (cwd: string, args: string[] = []) => {
    const real = path.join(box.home, 'real')
    box.write(path.join(real, 'claude'), '#!/bin/sh\nfor a in "$@"; do echo "$a"; done\n')
    fs.chmodSync(path.join(real, 'claude'), 0o755)
    const { stdout, status } = spawnSync(box.paths.shim, args, { cwd, encoding: 'utf8', timeout: 15_000, env: { PATH: `${real}:/usr/bin:/bin`, HOME: box.home, ORCA_CLI_COMMAND: orca } })
    assert.equal(status, 0)
    return stdout.trim().split('\n').filter(Boolean)
  }

  test('a worker takes the pin of its bot; a project pin and a bot of its own come first, without asking', async () => {
    answer('bot-1')
    const { app, project } = await setup()
    await app.installShim()
    assert.deepEqual(launch(path.join(work, 'deep'), ['-p', 'x']), ['--settings', fileOf('BOT'), '-p', 'x'])
    fs.rmSync(path.join(box.home, 'asked'))
    box.write(path.join(box.paths.bots, 'other', 'bot.json'), { id: 'bot-2', name: 'Other' })
    await app.setPin({ kind: 'project', target: work, accountId: project.id })
    assert.deepEqual(launch(work), ['--settings', fileOf('PROJECT')])
    assert.deepEqual(launch(path.join(box.paths.bots, 'helper')), ['--settings', fileOf('BOT')])
    assert.deepEqual(launch(path.join(box.paths.bots, 'other')), [])
    assert.equal(asked(), false)
  })

  test('starts as before when nobody pinned made the workspace, or Orca fails or hangs', async () => {
    const { app } = await setup()
    await app.installShim()
    for (const owner of [null, 'bot-9']) {
      answer(owner)
      assert.deepEqual(launch(work, ['-p']), ['-p'])
    }
    script('exit 1')
    assert.deepEqual(launch(work, ['-p']), ['-p'])
    script('sleep 20 & sleep 20')
    const from = Date.now()
    assert.deepEqual(launch(work, ['-p']), ['-p'])
    assert.ok(Date.now() - from < 8000)
  })

  test('an installed copy is brought up to date, a missing one is not created', async () => {
    const { app } = await setup()
    assert.equal(await app.refreshShim(), false)
    assert.equal(fs.existsSync(box.paths.bin), false)
    await app.installShim()
    assert.equal(await app.refreshShim(), false)
    fs.rmSync(path.join(box.paths.bin, 'owner.mjs'))
    box.write(path.join(box.paths.bin, 'resolve.mjs'), 'old')
    assert.equal(await app.refreshShim(), true)
    answer('bot-1')
    assert.deepEqual(launch(work), ['--settings', fileOf('BOT')])
    box.assertMode(box.paths.shim, 0o700)
  })

  test('the launch hook does the same for terminals', async () => {
    answer('bot-1')
    const { app } = await setup()
    assert.equal(splitCommand(await app.pinLaunch({ workspaceId: 'w', command: 'claude' }))![2], fileOf('BOT'))
    script('exit 1')
    assert.equal(await app.pinLaunch({ workspaceId: 'w', command: 'claude' }), 'claude')
  })
})

describe('the session list', notOnWindows, () => {
  const id = { pid: 4242, startedAt: STARTED }
  let args: string
  let at: number
  let ended: number[]
  const options = () => ({
    processes: async () => new Map(ended.length ? [] : [[4242, { startedAt: STARTED, args }]]),
    alive: () => !ended.length, commandRunning: async () => false, end: (pid: number) => ended.push(pid), now: () => at
  })
  const save = (status: string) => box.write(path.join(box.paths.claudeDir, 'sessions', '4242.json'),
    { pid: 4242, sessionId: 'abc-123', cwd: work, startedAt: STARTED, entrypoint: 'orca', status, statusUpdatedAt: NOW - 60_000 })
  const row = async (app: any) => (await app.snapshot()).sessions[0]
  beforeEach(() => {
    args = 'claude'
    at = NOW
    ended = []
    save('busy')
  })

  test('says which bot decides, and keeps a waiting restart while Orca does not answer', async () => {
    answer('bot-1')
    const { app, bot } = await setup(options())
    await app.installShim()
    const { sessions: [seen], pins } = await app.snapshot()
    assert.equal(seen.problem, 'pin-later')
    assert.equal(seen.expectedId, bot.id)
    assert.equal(seen.pinnedBy, 'owner')
    assert.match(pinReason(seen, pins)!, /Helper, the bot that made/)
    await app.restartSession(id)

    // A plugin that has just started remembers no answer.
    script('exit 1')
    save('idle')
    const next = makeApp(box, { app: { orca, ...options() } })
    assert.equal((await row(next.app)).problem, null)
    await next.app.restartWaiting()
    await assert.rejects(() => next.app.restartSession(id), /Try again/)
    assert.deepEqual(ended, [])
    assert.equal((await row(next.app)).waiting, true)

    answer('bot-1')
    at += 11_000
    await next.app.restartWaiting()
    assert.deepEqual(ended, [4242])
  })

  test('a worker on the account of its bot is right, also when Orca stops answering', async () => {
    answer('bot-1')
    const { app, bot } = await setup(options())
    args = `claude --settings ${fileOf('BOT')}`
    assert.equal((await row(app)).problem, null)
    assert.equal((await row(app)).accountId, bot.id)
    script('exit 1')
    at += 11_000
    assert.equal((await row(app)).pinnedBy, 'owner')
    answer(null)
    at += 11_000
    assert.equal((await row(app)).problem, 'pin-removed')
  })

  test('a worker from before it followed its bot is told so', async () => {
    answer('bot-1')
    at = STARTED - 60_000
    const { app } = await setup(options())
    at = NOW
    assert.equal((await row(app)).problem, 'pin-not-inherited')
  })
})
