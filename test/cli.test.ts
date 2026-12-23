import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { fakeToken, sandbox } from './sandbox.mjs'

let box: ReturnType<typeof sandbox>
beforeEach(() => {
  box = sandbox()
  box.write(box.main, { model: 'opus' })
})
afterEach(() => box.remove())

// PATH is empty and the sandbox home has no Claude Code, so no reading can leave this computer.
const cli = (...args: string[]) => {
  const done = spawnSync(process.execPath, [path.resolve('src/cli.mjs'), ...args], {
    encoding: 'utf8', env: { SEATKEEPER_SANDBOX: box.home, PATH: box.home, SystemRoot: process.env.SystemRoot ?? '', ELECTRON_RUN_AS_NODE: '1' }
  })
  assert.doesNotMatch(done.stdout + done.stderr, /sk-ant-/)
  return done
}
const leave = (value: unknown) => {
  box.write(box.paths.importFile, value as string)
  fs.chmodSync(box.paths.importFile, 0o600)
}
const token = () => box.read(box.main).env?.CLAUDE_CODE_OAUTH_TOKEN

test('imports, switches by name, goes back to the sign-in and removes everything', { skip: fs.existsSync('/opt/homebrew/bin/claude') || fs.existsSync('/usr/local/bin/claude') }, () => {
  leave({ accounts: ['One', 'Two'].map((name) => ({ name, token: fakeToken(name) })), switchTo: 'One' })
  const imported = cli('import')
  assert.equal(imported.status, 0, imported.stderr)
  assert.match(imported.stdout, /\* One/)
  assert.equal(token(), fakeToken('One'))
  assert.equal(fs.existsSync(box.paths.importFile), false)
  assert.equal(cli('switch', 'two').status, 0)
  assert.equal(token(), fakeToken('Two'))
  assert.equal(cli('switch', 'nobody').status, 1)
  assert.equal(token(), fakeToken('Two'))
  assert.equal(cli('switch', '--login').status, 0)
  assert.equal(token(), undefined)
  assert.equal(cli('remove-all').status, 0)
  assert.deepEqual(box.read(box.main), { model: 'opus' })
  assert.equal(fs.existsSync(box.paths.root), false)
})

test('stays away from accounts the plugin keeps, and explains itself', () => {
  box.write(box.paths.state, { version: 1, accounts: [{ id: 'a', name: 'One', slot: 0, fp: '0'.repeat(16) }], pins: [], global: null, originals: {} })
  const refused = cli('switch', 'One')
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /Use its panel/)
  assert.equal(cli('remove-all').status, 1)
  assert.deepEqual(box.read(box.main), { model: 'opus' })
  assert.match(cli('--help').stdout, /Usage: seatkeeper/)
  assert.equal(cli('swich').status, 1)
})
