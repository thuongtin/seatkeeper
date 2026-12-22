import { assert, test } from 'orca/testing'
import { brief, clock, duration, forecastText, percent } from '../ui/format.mjs'

const MINUTE = 60_000
const now = new Date(2026, 5, 10, 12, 0).getTime()

test('a window that is not full never reads as 100%', () => {
  assert.equal(percent(0.996), '99%')
  assert.equal(percent(1), '100%')
  assert.equal(percent(0.57), '57%')
})

test('countdowns round down', () => {
  assert.equal(duration(119 * MINUTE + 59_000), '1 h 59 min')
  assert.equal(duration(59_000), 'under 1 min')
  assert.equal(duration((3 * 24 + 5) * 60 * MINUTE), '3 d 5 h')
})

test('short countdowns say the same as long ones', () => {
  assert.equal(brief(3 * 60 * MINUTE + 12 * MINUTE), '3h 12m')
  assert.equal(brief((2 * 24 + 4) * 60 * MINUTE), '2d 4h')
  assert.equal(brief(30_000), '<1m')
})

test('a time on another day names the day', () => {
  assert.match(clock(now + 24 * 60 * MINUTE, now), /^Thu /)
  assert.match(clock(now + 10 * 24 * 60 * MINUTE, now), /^Jun 20 /)
})

test('forecast sentences say when data is missing and never invent an end time', () => {
  assert.equal(
    forecastText({ kind: 'unknown', reason: 'collecting', steps: 1, needSteps: 4, span: 10 * MINUTE, needSpan: 30 * MINUTE }, now),
    'No forecast yet: needs 3 more readings over 20 min.')
  assert.equal(
    forecastText({ kind: 'unknown', reason: 'collecting', steps: 6, needSteps: 4, span: 10 * MINUTE, needSpan: 30 * MINUTE }, now),
    'No forecast yet: needs 1 more reading over 20 min.')
  assert.match(forecastText({ kind: 'may-run-out', earliest: now + 60 * MINUTE, latest: null }, now), /or last until the reset/)
  assert.equal(forecastText({ kind: 'lasts', atReset: { low: 0.61, high: 0.742 } }, now), 'Lasts until the reset, reaching 61 to 74%.')
})
