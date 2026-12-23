import { assert, beforeEach, afterEach, describe, test } from 'orca/testing'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pinCommand, splitCommand } from '../src/core/launch-command.mjs'
import { findPin } from '../src/core/route.mjs'
import { fakeToken, makeApp, notOnWindows, sandbox } from './sandbox.mjs'

let box: ReturnType<typeof sandbox>
beforeEach(() => { box = sandbox() })
afterEach(() => box.remove())

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe' })

const resolve = (settings: string | null) => `/pins/a.json${settings ? '+' : ''}`

describe('which pin applies', () => {
  test('worktrees follow their repository, a deeper folder wins, a neighbour is left alone', () => {
    const repo = path.join(box.home, 'repo')
    fs.mkdirSync(path.join(repo, 'packages', 'api'), { recursive: true })
    git(repo, 'init', '-q')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'x')
    const tree = path.join(box.home, 'elsewhere', 'tree')
    git(repo, 'worktree', 'add', '-q', tree)
    fs.mkdirSync(path.join(box.home, 'repo-2'))
    const pins = [
      { kind: 'project', target: repo, fp: 'repo' },
      { kind: 'project', target: path.join(repo, 'packages', 'api'), fp: 'api' }
    ]
    const at = (cwd: string) => findPin(pins, { cwd })?.fp ?? null
    assert.equal(at(repo), 'repo')
    assert.equal(at(tree), 'repo')
    assert.equal(at(path.join(repo, 'packages', 'api')), 'api')
    assert.equal(at(path.join(box.home, 'repo-2')), null)
  })

  test('a bot pin wins, found by folder or by the skills folder argument', () => {
    const dir = path.join(box.paths.bots, 'helper')
    fs.mkdirSync(dir, { recursive: true })
    const bots = [{ id: 'bot-1', name: 'Helper', dir }]
    const pins = [{ kind: 'project', target: box.home, fp: 'home' }, { kind: 'bot', target: 'bot-1', fp: 'bot' }]
    assert.equal(findPin(pins, { cwd: dir }, bots)?.fp, 'bot')
    assert.equal(findPin(pins, { cwd: box.home, args: ['--add-dir=/x/bot-linked-skills/bot-1'] }, bots)?.fp, 'bot')
    assert.equal(findPin(pins, { cwd: box.home }, bots)?.fp, 'home')
  })
})

describe('launch command', () => {
  test('inserts the file and preserves every argument', notOnWindows, () => {
    const command = `FOO='a b' claude --model opus 'it'\\''s $5; rm' "x \\"y\\""`
    const { command: out, applied } = pinCommand(command, resolve)
    assert.ok(applied)
    const words = splitCommand(out)
    assert.deepEqual(words, ['FOO=a b', 'claude', '--settings', '/pins/a.json', '--model', 'opus', "it's $5; rm", 'x "y"'])
    const shell = spawnSync('sh', ['-c', `claude() { printf '%s\\n' "$@"; }; ${out}`], { encoding: 'utf8' })
    assert.deepEqual(shell.stdout.trim().split('\n'), words!.slice(2))
  })

  test('replaces an existing settings argument but not one after --', () => {
    assert.equal(pinCommand('claude --settings /a.json -- --settings b', resolve).command,
      'claude --settings /pins/a.json+ -- --settings b')
  })

  test('leaves other programs, management commands and complex shell alone', () => {
    for (const command of ['codex', 'claude mcp list', 'claude $(cat x)', 'cd /x && claude', 'claude "$HOME"', "claude 'open"]) {
      assert.deepEqual(pinCommand(command, resolve).command, command)
      assert.equal(pinCommand(command, resolve).applied, false)
    }
  })

  test('the launch hook pins local workspaces and skips remote ones', notOnWindows, async () => {
    const dir = path.join(box.home, 'app')
    const far = path.join(box.home, 'far')
    fs.mkdirSync(dir)
    fs.mkdirSync(far)
    const { app } = makeApp(box, { workspaces: [
      { id: 'identity:1', path: dir, hostId: 'local' }, { id: 'w2', path: far, hostId: 'ssh:box' }] })
    const { id } = await app.addAccount({ name: 'Work', token: fakeToken('Work') })
    await app.setPin({ kind: 'project', target: box.home, accountId: id })
    const command = await app.pinLaunch({ workspaceId: `repo::${dir}`, command: 'claude' })
    const file = splitCommand(command)![2]
    assert.equal(box.read(file).env.CLAUDE_CODE_OAUTH_TOKEN, fakeToken('Work'))
    box.assertMode(file, 0o600)
    assert.equal(await app.pinLaunch({ workspaceId: 'w2', command: 'claude' }), 'claude')
    assert.equal(await app.pinLaunch({ workspaceId: null, command: 'claude' }), 'claude')
  })
})

describe('launch shim', notOnWindows, () => {
  async function install(options = {}) {
    const real = path.join(box.home, 'real')
    fs.mkdirSync(real)
    box.write(path.join(real, 'claude'), '#!/bin/sh\necho "pid $$"\nfor a in "$@"; do printf "[%s]\\n" "$a"; done\ncat\nexit 7\n')
    fs.chmodSync(path.join(real, 'claude'), 0o755)
    const { app } = makeApp(box, options)
    const { id } = await app.addAccount({ name: 'Work', token: fakeToken('Work') })
    const project = path.join(box.home, 'app')
    fs.mkdirSync(project)
    await app.setPin({ kind: 'project', target: project, accountId: id })
    await app.installShim()
    const run = (cwd: string, args: string[]) =>
      spawnSync(box.paths.shim, args, { cwd, input: 'typed', encoding: 'utf8', env: { PATH: `${box.paths.bin}:${real}:/usr/bin:/bin`, HOME: box.home } })
    return { run, project }
  }

  test('adds the pin, merges settings, and passes input and exit code through', async () => {
    const { run, project } = await install()
    box.write(path.join(project, 'mine.json'), { model: 'opus', env: { FOO: '1' } })
    const { stdout, status } = run(project, ['--settings', 'mine.json', '-p', 'two words', ''])
    const args = [...stdout.matchAll(/^\[(.*)\]$/gm)].map((m) => m[1])
    assert.equal(status, 7)
    assert.deepEqual(args.slice(2), ['-p', 'two words', ''])
    assert.deepEqual(box.read(args[1]), { model: 'opus', env: { FOO: '1', CLAUDE_CODE_OAUTH_TOKEN: fakeToken('Work') } })
    assert.match(stdout, /typed/)
  })

  test('works when linked from another folder on PATH, without finding itself', async () => {
    const { project } = await install()
    const linked = path.join(box.home, 'linked')
    fs.mkdirSync(linked)
    fs.symlinkSync('../.config/seatkeeper/bin/claude', path.join(linked, 'claude'))
    const env = { PATH: `${linked}:${path.join(box.home, 'real')}:/usr/bin:/bin`, HOME: box.home }
    const { stdout, status } = spawnSync(path.join(linked, 'claude'), ['-p', 'x'], { cwd: project, input: '', encoding: 'utf8', env, timeout: 10_000 })
    assert.equal(status, 7)
    assert.match(stdout, /\[--settings\]\n\[.*\/pins\/[0-9a-f]{16}\.json\]\n\[-p\]/)
  })

  test('changes nothing outside a pin, for management commands, or when it breaks', async () => {
    const { run, project } = await install()
    assert.doesNotMatch(run(box.home, ['-p', 'x']).stdout, /settings/)
    assert.doesNotMatch(run(project, ['mcp', 'list']).stdout, /settings/)
    fs.writeFileSync(box.paths.routes, 'broken')
    const { stdout, status } = run(project, ['--settings', 'a.json'])
    assert.match(stdout, /\[--settings\]\n\[a.json\]/)
    assert.equal(status, 7)
  })
})
