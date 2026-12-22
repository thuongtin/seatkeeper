/**
 * When will a limit window run out?
 *
 * Usage between two readings is treated as a random walk with drift: an average burn rate plus
 * bursts whose size is measured from the same readings. The range shown is where the walk is
 * expected to reach 100% with 80% coverage; it includes the uncertainty of the rate itself. The
 * derivation and the simulated coverage are in docs/DESIGN.md.
 */

/** Claude Code reports utilization in steps of about one percent. */
const RESOLUTION = 0.01
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const FAN_POINTS = 16

/** How much history each window needs before a forecast is honest. */
const RULES = {
  five_hour: { lookback: 2.5 * HOUR, minSpan: 30 * MINUTE, minSteps: 4, fresh: 30 * MINUTE },
  default: { lookback: 72 * HOUR, minSpan: 24 * HOUR, minSteps: 8, fresh: 6 * HOUR }
}

/** Two-sided 80% Student t quantiles for 1 to 30 degrees of freedom, then the normal value. */
const T80 = [
  3.078, 1.886, 1.638, 1.533, 1.476, 1.44, 1.415, 1.397, 1.383, 1.372, 1.363, 1.356, 1.35, 1.345, 1.341,
  1.337, 1.333, 1.33, 1.328, 1.325, 1.323, 1.321, 1.319, 1.318, 1.316, 1.315, 1.314, 1.313, 1.311, 1.31
]
const t80 = (df) => T80[df - 1] ?? 1.282

export const rulesFor = (window) => RULES[window] ?? RULES.default

/**
 * @param {{at: number, used: number}[]} samples readings of one window since its last reset, oldest first
 * @param {{window: string, resetsAt: number, now: number}} context times in ms
 */
export function forecast(samples, { window, resetsAt, now }) {
  const rules = rulesFor(window)
  const last = samples.at(-1)
  if (!last) return { kind: 'unknown', reason: 'no-readings' }
  if (resetsAt <= now) return { kind: 'unknown', reason: 'reset-passed' }
  if (last.used >= 1) return { kind: 'exhausted', resetsAt }
  if (now - last.at > rules.fresh) return { kind: 'unknown', reason: 'stale' }

  const recent = sinceCorrection(samples).filter((sample) => sample.at >= last.at - rules.lookback)
  const steps = recent.length - 1
  const span = last.at - recent[0].at
  if (steps < rules.minSteps || span < rules.minSpan) {
    return { kind: 'unknown', reason: 'collecting', steps: Math.max(0, steps), needSteps: rules.minSteps, span, needSpan: rules.minSpan }
  }

  const rate = (last.used - recent[0].used) / span
  let squares = 0
  for (let i = 1; i < recent.length; i++) {
    const dt = recent[i].at - recent[i - 1].at
    squares += (recent[i].used - recent[i - 1].used - rate * dt) ** 2 / dt
  }
  const variance = squares / (steps - 1)
  const k = t80(steps - 1)
  const horizon = resetsAt - last.at
  const spread = (t) => k * Math.sqrt(variance * (t + (t * t) / span)) + (RESOLUTION * t) / span
  const remaining = 1 - last.used
  const high = (t) => rate * t + spread(t)
  const low = (t) => Math.max(0, rate * t - spread(t))

  const at = (curve) => crossing(curve, remaining, horizon)
  const earliest = at(high)
  const expected = at((t) => rate * t)
  const latest = at(low)
  const clock = (t) => (t === null ? null : Math.max(now, last.at + t))
  const base = {
    ratePerHour: rate * HOUR,
    basis: { readings: recent.length, span, from: recent[0].at, to: last.at },
    atReset: {
      low: clamp(last.used + low(horizon)),
      expected: clamp(last.used + rate * horizon),
      high: clamp(last.used + high(horizon))
    },
    /** The same range over time, for drawing. */
    fan: Array.from({ length: FAN_POINTS + 1 }, (_, i) => {
      const t = (horizon * i) / FAN_POINTS
      return { at: last.at + t, low: clamp(last.used + low(t)), expected: clamp(last.used + rate * t), high: clamp(last.used + high(t)) }
    }),
    resetsAt
  }
  if (earliest === null) return { kind: 'lasts', ...base }
  return {
    kind: latest === null ? 'may-run-out' : 'runs-out',
    ...base,
    earliest: clock(earliest),
    expected: clock(expected),
    latest: clock(latest)
  }
}

/** Usage never falls inside a window. A drop means the service corrected itself: start over there. */
function sinceCorrection(samples) {
  let start = 0
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].used < samples[i - 1].used - RESOLUTION * 1.5) start = i
  }
  return samples.slice(start)
}

/** First time a non-decreasing curve reaches `level`, or null if it does not before `limit`. */
function crossing(curve, level, limit) {
  if (curve(limit) < level) return null
  let low = 0
  let high = limit
  for (let i = 0; i < 50; i++) {
    const middle = (low + high) / 2
    if (curve(middle) >= level) high = middle
    else low = middle
  }
  return high
}

const clamp = (value) => Math.min(1, Math.max(0, value))
