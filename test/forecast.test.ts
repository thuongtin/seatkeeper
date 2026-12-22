import { assert, describe, test } from 'orca/testing'
import { forecast } from '../src/core/forecast.mjs'

const MIN = 60_000
const T0 = 1_800_000_000_000
const line = (from: number, perStep: number, steps: number, gap = 15 * MIN) =>
  Array.from({ length: steps + 1 }, (_, i) => ({ at: T0 + i * gap, used: from + i * perStep }))
const run = (samples: any[], resetIn: number, window = 'five_hour', later = 0): any => {
  const now = samples.at(-1).at + later
  return forecast(samples, { window, now, resetsAt: now + resetIn })
}

describe('forecast', () => {
  test('a steady pace gives the arithmetic answer inside a narrow range', () => {
    const f = run(line(0.2, 0.05, 6), 240 * MIN)
    assert.equal(f.kind, 'runs-out')
    const now = T0 + 90 * MIN
    assert.ok(Math.abs(f.expected - (now + 150 * MIN)) < MIN)
    assert.ok(f.earliest < f.expected && f.expected < f.latest)
    assert.ok(f.latest - f.earliest < 40 * MIN)
  })

  test('says it lasts when the reset comes first', () => {
    const f = run(line(0.1, 0.01, 6), 60 * MIN)
    assert.equal(f.kind, 'lasts')
    assert.ok(f.atReset.low >= 0.16 && f.atReset.high < 1)
  })

  test('says it may run out when bursts make both outcomes possible', () => {
    const used = [0.3, 0.3, 0.45, 0.45, 0.46, 0.62, 0.62]
    const f = run(used.map((u, i) => ({ at: T0 + i * 15 * MIN, used: u })), 110 * MIN)
    assert.equal(f.kind, 'may-run-out')
    assert.equal(f.latest, null)
  })

  test('declines without enough readings, time or freshness', () => {
    assert.equal(run(line(0.2, 0.05, 2), 60 * MIN).reason, 'collecting')
    assert.equal(run(line(0.2, 0.05, 6, MIN), 60 * MIN).reason, 'collecting')
    assert.equal(run(line(0.2, 0.05, 6), 60 * MIN, 'seven_day').reason, 'collecting')
    assert.equal(run(line(0.2, 0.05, 6), 60 * MIN, 'five_hour', 45 * MIN).reason, 'stale')
    assert.equal(run(line(0.2, 0.05, 6), 0).reason, 'reset-passed')
    assert.equal(forecast([], { window: 'five_hour', now: T0, resetsAt: T0 + 1 }).kind, 'unknown')
  })

  test('starts over after a correction and reports an exhausted window', () => {
    const samples = [...line(0.6, 0.05, 3), ...line(0.2, 0.02, 3).map((s) => ({ ...s, at: s.at + 60 * MIN }))]
    assert.equal(run(samples, 60 * MIN).reason, 'collecting')
    assert.equal(run([{ at: T0, used: 1 }], 60 * MIN).kind, 'exhausted')
  })

  test('the 80% range holds in simulated bursty use', () => {
    const random = mulberry32(7)
    const outcomes: Record<string, { hit: number; n: number }> = {}
    for (const [name, rate, size] of [['steady', 20, 0.008], ['bursty', 5, 0.03]] as const) {
      const tally = (outcomes[name] = { hit: 0, n: 0 })
      for (let i = 0; i < 3000; i++) {
        // Requests arrive at random; each costs a random share of the limit; readings are rounded.
        let used = 0.15
        const samples = [{ at: T0, used }]
        for (let step = 1; step <= 8; step++) {
          used += burst(random, rate / 4, size)
          samples.push({ at: T0 + step * 15 * MIN, used: Math.round(used * 100) / 100 })
        }
        const f = run(samples, 60 * MIN)
        if (!f.atReset || f.atReset.high >= 1) continue
        const end = used + burst(random, rate, size)
        tally.n++
        if (end >= f.atReset.low - 0.005 && end <= f.atReset.high + 0.005) tally.hit++
      }
    }
    for (const [name, { hit, n }] of Object.entries(outcomes)) {
      const coverage = hit / n
      console.log(`${name}: ${(coverage * 100).toFixed(1)}% of ${n} outcomes inside the range`)
      assert.ok(n > 1000 && coverage > 0.75 && coverage < 0.93, `${name} coverage ${coverage}`)
    }
  })

  test('the run-out time falls inside the range about 80% of the time', () => {
    const random = mulberry32(11)
    let hit = 0
    let n = 0
    for (let i = 0; i < 2000; i++) {
      let used = 0.3
      const samples = [{ at: T0, used }]
      for (let step = 1; step <= 8; step++) {
        used += burst(random, 3, 0.012)
        samples.push({ at: T0 + step * 15 * MIN, used: Math.round(used * 100) / 100 })
      }
      if (used >= 0.95) continue
      const f = run(samples, 48 * 60 * MIN)
      let t = samples.at(-1)!.at
      while (used < 1) {
        used += burst(random, 0.2, 0.012)
        t += MIN
      }
      n++
      if (f.latest !== null && t >= f.earliest - MIN && t <= f.latest + MIN) hit++
    }
    console.log(`run-out time: ${((hit / n) * 100).toFixed(1)}% of ${n} inside the range`)
    assert.ok(hit / n > 0.75 && hit / n < 0.93, `coverage ${hit / n}`)
  })
})

function burst(random: () => number, expected: number, size: number) {
  let total = 0
  for (let t = -Math.log(random()) / expected; t < 1; t += -Math.log(random()) / expected) total += -Math.log(random()) * size
  return total
}

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
