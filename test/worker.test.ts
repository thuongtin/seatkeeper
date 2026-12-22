import fs from 'node:fs'
import path from 'node:path'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test } from 'orca/testing'
import * as worker from '../src/worker.mjs'
import { fakeToken, sandbox } from './sandbox.mjs'

let box
let running
const files = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => path.join(item.parentPath, item.name))

beforeEach(async () => {
  box = sandbox()
  box.write(box.main, { model: 'opus' })
  process.env.SEATKEEPER_SANDBOX = box.home
  running = await mountWorker(worker, {
    host: mockHost({
      capabilities: ['workspace:read', 'secrets:own', 'settings:own'],
      results: { 'workspace.list': { workspaces: [], truncated: false }, 'project.list': { projects: [], truncated: false }, 'secrets.protection': { status: 'os-keyring' } }
    })
  })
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

test('a launch without pins is passed on unchanged', async () => {
  const decision = await running.hooks.fire('agent.launch.before', {
    agent: 'claude', workspaceId: 'w', workspaceKind: 'worktree', command: 'claude', env: {}
  })
  assert.ok(!JSON.stringify(decision ?? null).includes('--settings'))
})
