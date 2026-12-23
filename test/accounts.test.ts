import { assert, beforeEach, afterEach, describe, test } from 'orca/testing'
import fs from 'node:fs'
import path from 'node:path'
import { fakeToken, makeApp, memoryVault, okReading, notOnWindows, sandbox, windows } from './sandbox.mjs'

let box: ReturnType<typeof sandbox>
beforeEach(() => { box = sandbox() })
afterEach(() => box.remove())

const KEY = 'CLAUDE_CODE_OAUTH_TOKEN'
const add = (app: any, name: string) => app.addAccount({ name, token: fakeToken(name) }).then((r: any) => r.id)

describe('accounts and switching', () => {
  test('a switch reaches Claude Code and every Orca profile, and keeps other settings', async () => {
    box.write(box.main, { model: 'opus', env: { FOO: '1' } })
    box.write(box.orca, { hooks: {} })
    const { app } = makeApp(box)
    await app.switchTo({ id: await add(app, 'Work') })
    assert.deepEqual(box.read(box.main), { model: 'opus', env: { FOO: '1', [KEY]: fakeToken('Work') } })
    assert.equal(box.read(box.orca).env[KEY], fakeToken('Work'))
    box.assertMode(box.main, 0o600)
    const { global } = await app.snapshot()
    assert.equal(global.status, 'account')
  })

  test('adding, checking and pinning do not change any settings file', async () => {
    box.write(box.main, { a: 1 })
    const before = fs.readFileSync(box.main, 'utf8')
    const { app } = makeApp(box)
    const id = await add(app, 'Work')
    await app.measureAccount({ id })
    if (!windows) await app.setPin({ kind: 'project', target: box.home, accountId: id })
    assert.equal(fs.readFileSync(box.main, 'utf8'), before)
  })

  test('a refresh takes a new reading, but not again and again', async () => {
    let clock = Date.now()
    let next: any = okReading(0.4, clock + 3600_000)
    let requests = 0
    const { app } = makeApp(box, { app: { now: () => clock, meter: async () => { requests++; return next } } })
    const id = await add(app, 'Work')
    const seen = async () => (await app.snapshot()).accounts[0]
    const first = clock
    assert.equal((await app.measureAccount({ id })).tooSoon, true)
    assert.equal(requests, 1)
    assert.equal((await seen()).readableAt, first + 30_000)

    clock += 30_000
    assert.equal((await seen()).readableAt, null)
    next = okReading(0.55, first + 3600_000)
    await Promise.all([app.measureAccount({ id }), app.measureAccount({ id })])
    assert.equal(requests, 2, 'presses at the same time share one request')
    assert.deepEqual([(await seen()).windows[0].used, (await seen()).readAt], [0.55, first + 30_000])

    clock += 60_000
    next = { status: 'failed', windows: [], tokens: null, message: 'offline' }
    assert.equal((await app.measureAccount({ id })).message, 'offline')
    const after = await seen()
    assert.deepEqual([after.readAt, after.check.at, after.windows[0].state], [first + 30_000, first + 90_000, 'stale'])
  })

  test('one unreadable file stops the switch before anything is written', async () => {
    box.write(box.main, { a: 1 })
    box.write(box.orca, '{ broken')
    const { app } = makeApp(box)
    const id = await add(app, 'Work')
    await assert.rejects(() => app.switchTo({ id }), /not valid JSON/)
    assert.deepEqual(box.read(box.main), { a: 1 })
  })

  test('a failed write puts back the files already changed', notOnWindows, async () => {
    box.write(box.main, { a: 1 })
    box.write(box.orca, { b: 1 })
    const { app } = makeApp(box)
    const id = await add(app, 'Work')
    fs.chmodSync(path.dirname(box.orca), 0o500)
    try {
      await assert.rejects(() => app.switchTo({ id }))
    } finally {
      fs.chmodSync(path.dirname(box.orca), 0o700)
    }
    assert.deepEqual(box.read(box.main), { a: 1 })
  })

  test('reports files that disagree and changes made by another tool', async () => {
    box.write(box.main, {})
    box.write(box.orca, {})
    const { app } = makeApp(box)
    const work = await add(app, 'Work')
    await add(app, 'Home')
    await app.switchTo({ id: work })
    box.write(box.orca, { env: { [KEY]: fakeToken('Home') } })
    assert.equal((await app.snapshot()).global.status, 'split')
    box.write(box.main, { env: { [KEY]: fakeToken('Home') } })
    const { global } = await app.snapshot()
    assert.equal(global.status, 'changed')
    assert.equal(global.desiredId, work)
  })

  test('rejects bad, duplicate and refused tokens', async () => {
    const { app } = makeApp(box)
    await add(app, 'Work')
    await assert.rejects(() => app.addAccount({ name: 'X', token: 'sk-ant-api03-abc' }), /not a setup token/)
    await assert.rejects(() => app.addAccount({ name: 'X', token: fakeToken('Work') }), /already saved as Work/)
    await assert.rejects(() => app.addAccount({ name: 'work', token: fakeToken('Y') }), /already has that name/)
    const refused = makeApp(box, { app: { meter: async () => ({ status: 'invalid', windows: [], tokens: null, message: 'no' }) } })
    await assert.rejects(() => refused.app.addAccount({ name: 'Z', token: fakeToken('Z') }))
    assert.equal((await app.snapshot()).accounts.length, 1)
  })

  test('replacing a token moves files that held the old one, and only those', async () => {
    box.write(box.main, {})
    box.write(box.orca, {})
    const { app } = makeApp(box)
    const id = await add(app, 'Work')
    await app.switchTo({ id })
    box.write(box.orca, { env: { [KEY]: fakeToken('Other') } })
    await app.replaceToken({ id, token: fakeToken('Work2') })
    assert.equal(box.read(box.main).env[KEY], fakeToken('Work2'))
    assert.equal(box.read(box.orca).env[KEY], fakeToken('Other'))
  })

  test('an account in use cannot be removed; an idle one takes its files with it', async () => {
    box.write(box.main, {})
    const vault = memoryVault()
    const { app } = makeApp(box, { vault })
    const work = await add(app, 'Work')
    const home = await add(app, 'Home')
    if (!windows) await app.setPin({ kind: 'project', target: box.home, accountId: home })
    await app.switchTo({ id: work })
    await assert.rejects(() => app.removeAccount({ id: work }), /in use/)
    if (!windows) assert.equal(fs.readdirSync(box.paths.pins).length, 1)
    await app.removeAccount({ id: home })
    if (!windows) assert.equal(fs.readdirSync(box.paths.pins).length, 0)
    assert.ok(![...vault.values.values()].includes(fakeToken('Home')))
  })

  test('uninstall restores the original tokens and leaves nothing behind', async () => {
    box.write(box.main, { env: { [KEY]: fakeToken('Original') } })
    box.write(box.orca, { theme: 'dark' })
    const vault = memoryVault()
    const { app } = makeApp(box, { vault })
    await app.switchTo({ id: await add(app, 'Work') })
    await app.switchTo({ id: await add(app, 'Home') })
    if (!windows) await app.installShim()
    await app.uninstall()
    assert.equal(box.read(box.main).env[KEY], fakeToken('Original'))
    assert.deepEqual(box.read(box.orca), { theme: 'dark' })
    assert.equal(fs.existsSync(box.paths.root), false)
    assert.equal(vault.values.size, 0)
  })

  test('uninstall leaves a token someone else set since', async () => {
    box.write(box.main, {})
    const { app } = makeApp(box)
    await app.switchTo({ id: await add(app, 'Work') })
    box.write(box.main, { env: { [KEY]: fakeToken('Stranger') } })
    assert.deepEqual((await app.uninstall()).kept, ['Claude Code'])
    assert.equal(box.read(box.main).env[KEY], fakeToken('Stranger'))
  })

  test('tokens stay out of the snapshot, the state, the history and the log', async () => {
    box.write(box.main, {})
    const { app, logs } = makeApp(box)
    const id = await add(app, 'Work')
    await app.switchTo({ id })
    const text = [JSON.stringify(await app.snapshot()), fs.readFileSync(box.paths.state, 'utf8'), ...logs,
      fs.readFileSync(path.join(box.paths.history, `${id}.jsonl`), 'utf8')].join()
    assert.doesNotMatch(text, /sk-ant/)
    box.assertMode(box.paths.state, 0o600)
    box.assertMode(box.paths.root, 0o700)
  })

  test('simultaneous changes are all kept', async () => {
    const { app } = makeApp(box)
    await Promise.all(['A', 'B', 'C', 'D'].map((name) => add(app, name)))
    const { accounts } = await app.snapshot()
    assert.equal(accounts.length, 4)
    assert.equal(new Set(accounts.map((account: any) => account.slot)).size, 4)
  })

  test('reads only accounts with recent activity', async () => {
    box.write(box.main, {})
    let now = Date.now()
    let calls = 0
    const start = new Date(now - 60_000)
    const session = { pid: 4242, cwd: box.home, procStart: start.toUTCString().replace(' GMT', ''), status: 'idle', updatedAt: now - 1000 }
    const { app } = makeApp(box, { app: {
      now: () => now,
      meter: async () => (calls++, okReading(0.4, now + 3600_000)),
      processes: async () => new Map([[4242, { startedAt: Math.floor(start.getTime() / 1000) * 1000, args: 'claude' }]])
    } })
    const id = await add(app, 'Work')
    await add(app, 'Idle')
    await app.switchTo({ id })
    calls = 0
    box.write(path.join(box.paths.claudeDir, 'sessions', '4242.json'), session)
    now += 20 * 60_000
    await app.autoMeasure()
    assert.equal(calls, 0, 'no activity since the last reading')
    box.write(path.join(box.paths.claudeDir, 'sessions', '4242.json'), { ...session, updatedAt: now })
    await app.autoMeasure()
    assert.equal(calls, 1, 'only the active account')
    await app.autoMeasure()
    assert.equal(calls, 1, 'not again within the interval')
  })
})

describe('import file', () => {
  const leave = (value: unknown, mode = 0o600) => {
    box.write(box.paths.importFile, value as string)
    fs.chmodSync(box.paths.importFile, mode)
  }

  test('takes over accounts, pins, the shared account and the launcher, then leaves no token behind', notOnWindows, async () => {
    const { app } = makeApp(box)
    assert.equal(await app.importFile(), null)
    const project = path.join(box.home, 'app')
    fs.mkdirSync(project)
    const accounts = ['One', 'Two'].map((name) => ({ name, token: fakeToken(name) }))
    leave({ accounts })
    assert.equal((await app.importFile())?.ok, true)
    assert.equal(fs.existsSync(box.paths.shim), false)
    leave({ accounts, pins: [{ kind: 'project', target: project, account: 'Two' }], switchTo: 'One', launcher: true })
    const result = await app.importFile()
    assert.deepEqual(result?.accounts, [{ name: 'One', added: false }, { name: 'Two', added: false }])
    assert.deepEqual([result?.ok, result?.pins, result?.switchedTo, result?.launcher], [true, 1, 'One', true])
    assert.equal(box.read(box.main).env.CLAUDE_CODE_OAUTH_TOKEN, fakeToken('One'))
    assert.equal(fs.existsSync(box.paths.importFile), false)
    assert.ok(!fs.readFileSync(box.paths.importResult, 'utf8').includes('sk-ant-'))
    const { accounts: saved } = await app.snapshot()
    assert.deepEqual(saved.map((item) => item.pins), [0, 1])
  })

  test('a file others can read, a broken one or an unknown name changes nothing and is deleted', notOnWindows, async () => {
    const { app } = makeApp(box)
    const bad = [
      [{ accounts: [{ name: 'One', token: fakeToken('One') }] }, 0o644],
      [`{"accounts": ${fakeToken('One')}`, 0o600],
      [{ switchTo: 'Nobody', launcher: true }, 0o600]
    ] as const
    for (const [value, mode] of bad) {
      leave(value, mode)
      const result = await app.importFile()
      assert.equal(result?.ok, false)
      assert.ok(result?.error && !result.error.includes('sk-ant-'))
      assert.equal(fs.existsSync(box.paths.importFile), false)
    }
    assert.deepEqual((await app.snapshot()).accounts, [])
    assert.equal(fs.existsSync(box.paths.shim), false)
  })
})
