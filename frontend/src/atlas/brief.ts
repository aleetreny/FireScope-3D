// Descriptive highlights of a whole archived record. Never used by a blind clock.
import type { Entry, Step } from './data'
import type { ThermalMinute } from './passes'

export type MapSeries = {
  steps: Pick<Step,'ha'>[]
  times: number[]
  unit: 'map' | 'hour' | 'day'
  dated: boolean
  delivered?: number[]
  entry: Pick<Entry,'chronicle' | 'start'>
}

/** Keep the earliest tie. A missing interval never becomes a zero-area observation. */
export function highlight(series: MapSeries) {
  const { steps, times, unit, entry, dated, delivered } = series
  if (!dated || steps.length < 2 || steps.length !== times.length || !times.every(Number.isFinite)) return
  if (unit === 'day') {
    const cells = entry.chronicle?.d
    if (!cells?.length) return
    const base = Date.parse(entry.start.slice(0,10)+'T00:00:00Z')
    const bins = new Uint32Array(254)
    let dated = 0
    for (const code of cells) if (code < 254) { bins[code]++; dated++ }
    const count = Math.max(...bins)
    const index = times.indexOf(base + bins.indexOf(count)*86400000)
    if (index < 0 || !count) return
    return { kind:'day', index, at:times[index], count, dated, total:cells.length } as const
  }
  // Use the source capture order even if the dashboard is ordered by delivery.
  // Differences among out-of-order deliveries have no physical interpretation.
  if (delivered) {
    let delay = -1
    let index = -1
    for (let i=0; i<steps.length; i++) {
      const lag = delivered[i] - times[i]
      if (Number.isFinite(lag) && lag > delay) { delay = lag; index = i }
    }
    if (index < 0 || delay < 0) return
    return { kind:'delivery', index, at:times[index], delivered:delivered[index], delay } as const
  }
  let change = 0
  let index = -1
  for (let i=1; i<steps.length; i++) {
    const a = steps[i-1].ha, b = steps[i].ha
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b < 0 || times[i] <= times[i-1]) continue
    if (unit === 'hour' && times[i] - times[i-1] !== 3600000) continue
    if (b - a > change) { change = b - a; index = i }
  }
  if (index < 0) return
  return { kind:'change', index, at:times[index], from:times[index-1], change } as const
}

export function busiestMinute(minutes: ThermalMinute[]) {
  if (!minutes.length) return
  let position = 0, low = 0, shared = 0, total = 0
  for (const [i, minute] of minutes.entries()) {
    if (minute.pixels.length > minutes[position].pixels.length) position = i
    low += minute.low
    shared += minute.shared
    total += minute.pixels.length
  }
  const peak = minutes[position]
  return { position, time:peak.utc, count:peak.pixels.length, prior:peak.prior, size:minutes.length, total, low, shared }
}

export type PassFocus = NonNullable<ReturnType<typeof busiestMinute>> & { inspect: () => void; pixels: ThermalMinute['pixels'] }
