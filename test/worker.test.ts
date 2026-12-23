import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test } from 'orca/testing'
import * as worker from '../src/worker.mjs'
import { fakeToken, notOnWindows, sandbox } from './sandbox.mjs'

let box
let running
const files = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => path.join(item.parentPath, item.name))

const mount = () => mountWorker(worker, {
  host: mockHost({
    capabilities: ['workspace:read', 'secrets:own', 'settings:own'],
    results: { 'workspace.list': { workspaces: [], truncated: false }, 'project.list': { projects: [], truncated: false }, 'secrets.protection': { status: 'os-keyring' } }
  })
})

beforeEach(async () => {
  box = sandbox()
  box.write(box.main, { model: 'opus' })
  process.env.SEATKEEPER_SANDBOX = box.home
  running = await mount()
})
afterEach(async () => {
  await running.deactivate()
  delete process.env.SEATKEEPER_SANDBOX
  box.remove()
})

test('starting and looking changes nothing on disk and makes no refused host call', async () => {
  const before = files(box.home).map((file) => [file, fs.readFileSync(file, 'utf8')])
  const snapshot = await running.request('snapshot')
  assert.deepEqual(snapshot.accounts, [])
  await running.command('seatkeeper.status')
  assert.deepEqual(files(box.home).map((file) => [file, fs.readFileSync(file, 'utf8')]), before)
  assert.deepEqual(running.refusals, [])
})

test('an account added from the panel never sends its token back', async () => {
  const token = fakeToken('PANEL')
  await running.request('addAccount', { name: 'Work', token, check: false })
  const seen = JSON.stringify([await running.request('snapshot'), running.logs, running.posts])
  assert.ok(seen.includes('Work'))
  assert.ok(!seen.includes(token) && !seen.includes('sk-ant-'))
  assert.ok(running.posts.some((post) => post.event === 'changed'))
})

test('a restart asked for before the worker stopped is done by the next worker', notOnWindows, async () => {
  // A real process of this test stands in for the chat, so ps and the signal are real too.
  const chat = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'claude'], { stdio: 'ignore' })
  const closed = once(chat, 'exit')
  try {
    const cwd = path.join(box.home, 'code')
    box.write(path.join(cwd, 'x'), '')
    const save = (more) => box.write(path.join(box.paths.claudeDir, 'sessions', `${chat.pid}.json`), {
      pid: chat.pid, sessionId: 'abc-123', cwd, startedAt: Date.now(), entrypoint: 'orca', statusUpdatedAt: Date.now() - 60_000, ...more
    })
    save({ status: 'busy' })
    await running.request('addAccount', { name: 'Main', token: fakeToken('MAIN'), check: false })
    await running.request('addAccount', { name: 'Other', token: fakeToken('OTHER'), check: false })
    const [main, other] = (await running.request('snapshot')).accounts
    await running.request('switchTo', { id: main.id })
    await running.request('setPin', { kind: 'project', target: cwd, accountId: other.id })
    await running.request('installShim')
    const { pid, startedAt } = (await running.request('snapshot')).sessions[0]
    assert.deepEqual(await running.request('restartSession', { pid, startedAt }), { restarted: false })

    await running.deactivate()
    running = await mount()
    assert.equal((await running.request('snapshot')).sessions[0].waiting, true)
    assert.equal(chat.exitCode ?? chat.signalCode, null)
    save({ status: 'idle' })
    const [, signal] = await Promise.race([closed, new Promise((_, reject) => setTimeout(reject, 15_000, new Error('The chat was not restarted.')).unref())])
    assert.equal(signal, 'SIGTERM')
    assert.equal(fs.existsSync(box.paths.queue), false)
  } finally {
    chat.kill('SIGKILL')
  }
})

test('a launch without pins is passed on unchanged', async () => {
  const decision = await running.hooks.fire('agent.launch.before', {
    agent: 'claude', workspaceId: 'w', workspaceKind: 'worktree', command: 'claude', env: {}
  })
  assert.ok(!JSON.stringify(decision ?? null).includes('--settings'))
})
