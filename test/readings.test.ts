import { assert, beforeEach, afterEach, describe, test } from 'orca/testing'
import fs from 'node:fs'
import path from 'node:path'
import { findClaude, measure, parseOutput } from '../src/core/measure.mjs'
import { attribute, findSessions, listProcesses } from '../src/core/sessions.mjs'
import { findTargets } from '../src/core/settings-files.mjs'
import { fingerprint } from '../src/core/token.mjs'
import { cyclesOf, describeWindows } from '../src/core/usage.mjs'
import { fakeToken, notOnWindows, sandbox } from './sandbox.mjs'

let box: ReturnType<typeof sandbox>
beforeEach(() => { box = sandbox() })
afterEach(() => box.remove())

const MIN = 60_000
const event = (unifiedWindows: object, extra = {}) => JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', ...extra, unifiedWindows } })
const result = (extra = {}) => JSON.stringify({ type: 'result', is_error: false, usage: { input_tokens: 9, output_tokens: 3 }, ...extra })

describe('reading usage', () => {
  test('takes every reported window and invents none', () => {
    const out = parseOutput([event({
      five_hour: { utilization: 0.42, resetsAt: 1000, status: 'allowed' },
      seven_day_opus: { utilization: 0.1 },
      seven_day: { resetsAt: 5 }
    }), 'noise', result()].join('\n'))
    assert.equal(out.status, 'ok')
    assert.equal(out.tokens, 12)
    assert.deepEqual(out.windows, [
      { id: 'five_hour', used: 0.42, resetsAt: 1_000_000, limited: false },
      { id: 'seven_day_opus', used: 0.1, resetsAt: null, limited: false }
    ])
  })

  test('falls back to the documented single window', () => {
    const line = JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'seven_day', utilization: 0.8, resetsAt: 9 } })
    assert.deepEqual(parseOutput(`${line}\n${result()}`).windows, [{ id: 'seven_day', used: 0.8, resetsAt: 9000, limited: false }])
  })

  test('tells refused, limited, failed and silent apart', () => {
    assert.equal(parseOutput(result({ is_error: true, api_error_status: 401 })).status, 'invalid')
    const limited = event({ five_hour: { utilization: 1, resetsAt: 9, status: 'rejected' } })
    assert.equal(parseOutput(`${limited}\n${result({ is_error: true, api_error_status: 429 })}`).status, 'limited')
    const failed = parseOutput(result({ is_error: true, api_error_status: 500, result: `bad ${fakeToken('Leak')}` }))
    assert.equal(failed.status, 'failed')
    assert.doesNotMatch(failed.message!, /FAKE_Leak/)
    assert.equal(parseOutput('').status, 'failed')
    assert.equal(parseOutput(result()).status, 'failed', 'an answer without limits is no reading')
  })

  test('runs Claude Code alone in a clean folder, with only this token', notOnWindows, async () => {
    const claude = path.join(box.home, 'claude')
    box.write(claude, `#!${process.execPath}
const { CLAUDE_CODE_OAUTH_TOKEN: t, CLAUDE_CONFIG_DIR: c, ANTHROPIC_API_KEY: k } = process.env
console.log(${JSON.stringify(event({ five_hour: { utilization: 0.5, resetsAt: 9 } }))})
console.log(JSON.stringify({ type: 'result', is_error: true, result: JSON.stringify({ t: t.length, c: c.endsWith('/meter/config'), k, cwd: process.cwd().endsWith('/meter/empty'), argv: process.argv.join(' ').includes(t) }) }))`)
    fs.chmodSync(claude, 0o755)
    const token = fakeToken('Work')
    const { message } = await measure({ claude, token, paths: box.paths, env: { ANTHROPIC_API_KEY: 'other', PATH: process.env.PATH } })
    const seen = JSON.parse(message!.slice(message!.indexOf('{')))
    assert.deepEqual(seen, { t: token.length, c: true, cwd: true, argv: false })
  })

  test('skips shell wrappers when looking for Claude Code', notOnWindows, async () => {
    const wrapper = path.join(box.home, 'wrap', 'claude')
    const real = path.join(box.home, 'bin', 'claude')
    box.write(wrapper, '#!/bin/bash\nexec claude "$@"\n')
    box.write(real, 'binary')
    fs.chmodSync(wrapper, 0o755)
    fs.chmodSync(real, 0o755)
    assert.equal(await findClaude({ PATH: `${path.dirname(wrapper)}:${path.dirname(real)}` }, box.paths), real)
  })
})

describe('what a reading still says later', () => {
  const now = 1_800_000_000_000
  const row = (at: number, used: number, resetsAt: number) => ({ at, windows: [{ id: 'five_hour', used, resetsAt, limited: false }] })

  test('fresh, then a lower bound, then unknown after the reset', () => {
    const history = [row(now, 0.57, now + 180 * MIN)]
    const at = (minutes: number) => describeWindows(history, now + minutes * MIN)[0]
    assert.deepEqual([at(5).state, at(5).used], ['fresh', 0.57])
    assert.deepEqual([at(90).state, at(90).used], ['stale', 0.57])
    assert.deepEqual([at(181).state, at(181).used, at(181).level], ['reset', null, null])
  })

  test('after a failed try the old number is no more than a lower bound', () => {
    const [window] = describeWindows([row(now, 0.57, now + 180 * MIN)], now + MIN, true)
    assert.deepEqual([window.state, window.used], ['stale', 0.57])
  })

  test('small differences in the reset time are the same window', () => {
    const cycles = cyclesOf([row(now, 0.1, now + 100), row(now + 1, 0.2, now + 1100), row(now + 2, 0.02, now + 300 * MIN)], 'five_hour')
    assert.deepEqual(cycles.map((cycle) => cycle.samples.length), [2, 1])
  })
})

describe('which account a session uses', () => {
  const session = (args: string, extra = {}) => ({ pid: 1, cwd: box.home, args, startedAt: Date.now(), target: { file: box.main }, ...extra }) as any
  const KEY = 'CLAUDE_CODE_OAUTH_TOKEN'

  test('follows evidence from the strongest to none', notOnWindows, async () => {
    const fp = fingerprint(fakeToken('Work'))
    box.write(box.main, { env: { [KEY]: fakeToken('Global') } })
    const via = async (args: string, extra = {}) => attribute(session(args, extra), box.paths)
    assert.deepEqual(await via(`claude --settings ${box.paths.pins}/${fp}.json -p x`), { fp, via: 'pin', sure: true })
    assert.deepEqual(await via(`claude --settings ${box.paths.merged}/${fp}-0123456789ab.json`), { fp, via: 'pin', sure: true })
    const other = path.join(box.home, 'with space.json')
    box.write(other, { env: { [KEY]: fakeToken('Work') } })
    assert.deepEqual(await via(`claude --settings ${other} -p x`), { fp, via: 'file', sure: true })
    assert.equal((await via(`claude --settings ${other}`, { startedAt: Date.now() - 60 * MIN })).sure, false)
    assert.equal((await via(`claude --settings {"env":{"${KEY}":"${fakeToken('Work')}"}} -p x`)).fp, fp)
    assert.deepEqual(await via('claude'), { fp: fingerprint(fakeToken('Global')), via: 'settings', sure: true })
    box.write(box.main, { env: { [KEY]: fakeToken('Global'), ANTHROPIC_API_KEY: 'x' } })
    assert.equal((await via(`claude --settings ${box.paths.pins}/${fp}.json`)).via, 'override')
    box.write(box.main, {})
    assert.equal((await via('claude')).via, 'unknown')
  })

  test('finds live sessions with the real ps and ignores a reused process id', async () => {
    const { startedAt } = (await listProcesses([process.pid])).get(process.pid)!
    const procStart = new Date(startedAt).toUTCString().replace(' GMT', '')
    const dir = path.join(box.paths.claudeDir, 'sessions')
    box.write(path.join(dir, `${process.pid}.json`), { pid: process.pid, cwd: '/x', procStart })
    box.write(path.join(dir, '999999.json'), { pid: 999999, cwd: '/x', procStart })
    box.write(path.join(dir, `${process.pid}.key`), 'secret')
    const targets = await findTargets(box.paths)
    assert.equal((await findSessions(targets)).length, 1)
    box.write(path.join(dir, `${process.pid}.json`), { pid: process.pid, cwd: '/x', procStart: 'Tue Dec 22 21:47:56 2020' })
    assert.equal((await findSessions(targets)).length, 0)
  })
})
