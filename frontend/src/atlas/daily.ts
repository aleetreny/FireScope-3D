// GlobFire: the daily series of one event, built from what the opened record already carries
// (cell burn days and FIRMS days, see Entry.chronicle and Entry.signals). Columns shared with
// daily.csv of the case exporter (pipeline/chronicle/case.py) use its names and formats.
import type { Entry } from './data'

const REPO = 'https://github.com/aleetreny/fireline-atlas'
/** The frozen scientific edition of the burn chronology. */
export const EDITION = 'atlas-chronicle-v2'
export const EDITION_URL = REPO + '/releases/tag/' + EDITION
export const METHODS_URL = REPO + '/blob/' + EDITION + '/docs/CHRONICLE.md'
/** The worked example of the edition is the only event published as a ready ZIP. */
export const workedCase = (e: Entry) => (e.collection === 'world' && e.year === 2025 && e.id === '21391187' ? REPO + '/releases/download/' + EDITION + '/event-2025-21391187.zip' : undefined)

export const DAILY_HEADER = [
  'year',
  'event',
  'utc_day',
  'day_offset',
  'dated_cells',
  'cumulative_dated_cells',
  'share_of_final_cells',
  'event_undated_cells',
  'event_conflicting_cells',
  'matched_detections',
  'first_utc',
  'last_utc',
  'platforms',
  'peak_pixel_mw_rounded',
]
type Cell = string | number | null
export interface DailySeries {
  name: string
  header: string[]
  rows: Cell[][]
  days: number
  /** the cell burn days of this event were available */
  cells: boolean
  /** the FIRMS days of this event's year were available */
  detections: boolean
}

const DAY = 86400000
const PLATFORMS: [number, string][] = [
  [1, 'Terra'],
  [2, 'Aqua'],
  [4, 'Suomi NPP'],
  [8, 'NOAA-20'],
]
const pad2 = (v: number) => String(v).padStart(2, '0')
const hhmm = (m: number) => pad2(Math.floor(m / 60)) + ':' + pad2(m % 60)
/** Six decimals at most, written as the exporter writes them (1.0, 0.03339). */
const share = (v: number) => {
  const r = Math.round(v * 1e6) / 1e6
  return Number.isInteger(r) ? r.toFixed(1) : String(r)
}

/** One row per UTC day of the recorded window, days without dated cells or detections included.
 * Blank fields mark missing evidence: no burn days for this event, no FIRMS file, or nothing that day.
 * Undated and conflicting counts belong to the whole event (conflicting cells are part of the undated). */
export function dailySeries(e: Entry): DailySeries | undefined {
  if (e.collection !== 'world') return
  const first = Date.parse(e.start.slice(0, 10) + 'T00:00:00Z')
  const last = Date.parse(e.end.slice(0, 10) + 'T00:00:00Z')
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return
  const codes = e.chronicle?.d
  const signals = e.signals
  let days = Math.round((last - first) / DAY) + 1
  // evidence is limited to the window upstream; should a day fall past it, the series grows rather than drops it
  if (codes) for (const v of codes) if (v < 254 && v >= days) days = v + 1
  for (const s of signals ?? []) if (s[0] >= days) days = s[0] + 1
  const perDay = new Uint32Array(days)
  let conflicting = 0,
    unresolved = 0
  if (codes)
    for (const v of codes) {
      if (v < 254) perDay[v]++
      else if (v === 254) conflicting++
      else unresolved++
    }
  const total = codes?.length ?? 0
  const byDay = new Map((signals ?? []).map((s) => [s[0], s]))
  const rows: Cell[][] = []
  let cum = 0
  for (let d = 0; d < days; d++) {
    cum += perDay[d]
    const h = byDay.get(d)
    rows.push([
      e.year ?? null,
      e.id,
      new Date(first + d * DAY).toISOString().slice(0, 10),
      d,
      codes ? perDay[d] : null,
      codes ? cum : null,
      codes && total ? share(cum / total) : null,
      codes ? conflicting + unresolved : null,
      codes ? conflicting : null,
      signals ? (h?.[4] ?? 0) : null,
      h ? hhmm(h[2]) : null,
      h ? hhmm(h[3]) : null,
      h ? PLATFORMS.filter(([b]) => h[1] & b).map(([, name]) => name).join('|') || null : null,
      h?.[5] ?? null,
    ])
  }
  return { name: 'globfire-' + (e.year ?? 'year') + '-' + e.id + '-daily.csv', header: DAILY_HEADER, rows, days, cells: !!codes, detections: !!signals }
}
