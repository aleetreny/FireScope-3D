import type { Entry } from './data'

// A GlobFire signal is a whole day, not a sequence of individual FIRMS pixels.
// A count and peak cannot be attributed to the time of the first pass.
const DAY = 86_400_000
type Event = Pick<Entry, 'start' | 'signals'>
export function heatDays(entry: Event, cutoff: number) {
  const origin = Date.parse(entry.start.slice(0,10))
  return entry.signals?.filter(([offset,,,last])=>origin + offset*DAY + last*60000 <= cutoff)
}

export function heatOnDay(entry: Event, at: number) {
  const origin = Date.parse(entry.start.slice(0,10))
  const index = Math.floor((at-origin)/DAY)
  return heatDays(entry,at)?.find(([d])=>d===index)?.[4]
}
