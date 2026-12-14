// Two moments of the same place. Pure decisions only: which moments exist, what each side may
// show at its instant, the historical cut, the URL and the caveats. No DOM, no map, no network.
// A side never shows a map, a detection or a scene that is later than its own instant.
import type { Box, Entry, Step, Analysis, LabScene } from '../../atlas/data'
import { parseInstant, isoInstant } from '../twoClocks/clock.ts'

export type Clock = 'capture' | 'delivery'
export type Mode = 'swipe' | 'side' | 'single'
export type View = '2d' | '3d'
export type SceneOrigin = 'lab' | 'effis' | 'sentinel'
export type Unit = 'map' | 'hour' | 'day'
const DAY = 86_400_000

export interface Moment {
  id: string
  kind: 'map' | 'scene'
  /** Instant the side represents. Maps, detections and weather are cut here. */
  at: number
  /** On the delivery axis this is the documented receipt time, not public dissemination. */
  known: number
  /** Map index in source order (maps only). */
  step?: number
  origin?: SceneOrigin
  side?: 'before' | 'after'
  /** Sentinel-2 searched on the same dates of another year. */
  year?: number
  /** The acquisition date is only known after the search. `at` is then a bound. */
  provisional?: boolean
}

/** A prepared image with a known acquisition date (lab, GOFER or EFFIS). */
export interface Prepared {
  origin: 'lab' | 'effis'
  side: 'before' | 'after'
  date: string
  source?: string
  /** Share of usable pixels in the prepared crop (0–1). */
  usable?: number
  /** Several tiles of a composite each keep their own date. */
  dates?: string[]
  url: string
  box: Box
  item?: string
}

export interface MomentInput {
  entry: Pick<Entry, 'id' | 'start' | 'end' | 'collection'>
  steps: Pick<Step, 'time' | 'delivered'>[]
  prepared: Prepared[]
  /** Sentinel-2 L2A can be cropped here (crop() of the frame succeeded). */
  sentinel: boolean
  now: number
}

export const stepTimes = (steps: Pick<Step, 'time'>[]) => steps.map(s => parseInstant(s.time))
export function deliveries(steps: Pick<Step, 'delivered'>[]) {
  if (steps.length < 2 || !steps.every(s => s.delivered)) return undefined
  const out = steps.map(s => parseInstant(s.delivered!))
  return out.every(Number.isFinite) ? out : undefined
}

/** Sentinel-2 L2A at Planetary Computer starts in 2016 for the crops the atlas uses. */
export const SENTINEL_FIRST_YEAR = 2016
export function sentinelYears(start: string, now: number) {
  const year = Number(start.slice(0, 4)), last = new Date(now).getUTCFullYear()
  if (!Number.isFinite(year)) return []
  const out: number[] = []
  for (let y = Math.max(SENTINEL_FIRST_YEAR, year - 3); y <= Math.min(last, year + 4); y++) if (y !== year) out.push(y)
  return out
}
export function shiftYear(iso: string, years: number) {
  const d = new Date(Date.parse(iso.slice(0, 10) + 'T00:00:00Z'))
  d.setUTCFullYear(d.getUTCFullYear() + years)
  return d.toISOString().slice(0, 10)
}

/** Every moment a side can show, in time order within each family. */
export function moments({ entry, steps, prepared, sentinel, now }: MomentInput, clock: Clock): Moment[] {
  const out: Moment[] = []
  const times = stepTimes(steps)
  const delivered = deliveries(steps)
  const byDelivery = clock === 'delivery' && !!delivered
  times.forEach((t, i) => {
    if (!Number.isFinite(t)) return
    const at = byDelivery ? delivered![i] : t
    out.push({ id: (byDelivery ? 'p' : 's') + (i + 1), kind: 'map', at, known: delivered?.[i] ?? t, step: i })
  })
  for (const p of prepared) {
    const at = Date.parse(p.date.length === 10 ? p.date + 'T23:59:59.999Z' : p.date)
    if (!Number.isFinite(at)) continue
    out.push({ id: (p.origin === 'lab' ? 'lab-' : 'efs-') + p.side[0], kind: 'scene', at, known: at, origin: p.origin, side: p.side })
  }
  const start = Date.parse(entry.start), end = Date.parse(entry.end || entry.start)
  if (sentinel && /^\d{4}-\d\d-\d\d/.test(entry.start) && Number.isFinite(start) && Number.isFinite(end)) {
    // Bounds of the search window in sceneLayer: 45 days before the start, 45 days after the end.
    if (new Date(start).getUTCFullYear() >= SENTINEL_FIRST_YEAR) {
      out.push({ id: 's2-b', kind: 'scene', at: start - 1, known: start - 1, origin: 'sentinel', side: 'before', provisional: true })
      if (end < now) out.push({ id: 's2-a', kind: 'scene', at: end + 45 * DAY, known: end + 45 * DAY, origin: 'sentinel', side: 'after', provisional: true })
    }
    for (const year of sentinelYears(entry.start, now)) {
      const shift = year - new Date(start).getUTCFullYear()
      const bound = Date.parse(shiftYear(entry.end || entry.start, shift)) + 46 * DAY
      if (Date.parse(shiftYear(entry.end || entry.start, shift)) >= now) continue
      out.push({ id: 's2-' + year, kind: 'scene', at: bound, known: bound, origin: 'sentinel', side: 'after', year, provisional: true })
    }
  }
  return out
}

/** Maps a side may show at its instant: index set and the latest one, on the chosen clock.
 * Ties keep source order, as the host does on the delivery axis. */
export function knownSteps(times: number[], delivered: number[] | undefined, clock: Clock, at: number) {
  const axis = clock === 'delivery' && delivered ? delivered : times
  const shown: number[] = []
  let front = -1
  axis.forEach((t, i) => {
    if (!(t <= at)) return
    shown.push(i)
    if (front < 0 || t > axis[front] || (t === axis[front] && i > front)) front = i
  })
  return { shown, front }
}

/** Index on a time axis of the last item at or before `at` (-1 before the first). */
export function lastAt(axis: number[], at: number) {
  let lo = 0, hi = axis.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (axis[m] <= at) lo = m + 1
    else hi = m
  }
  return lo - 1
}

/** Detections a side may show: observed at or before its instant. */
export function detectionsAt<T extends { time: string }>(points: T[], at: number) {
  return points.filter(p => Date.parse(p.time) <= at)
}

// ---------- the historical cut of the replay ----------
export interface Cut {
  at: number
  axis: Clock
}
/** The replay carries a cut only when the link pins an instant (`time` or `step`). */
export function cutFrom(q: URLSearchParams, clockMs: number): Cut | null {
  if (!q.has('time') && !q.has('step')) return null
  if (!Number.isFinite(clockMs)) return null
  return { at: clockMs, axis: q.get('clock') === 'delivery' ? 'delivery' : 'capture' }
}
/** A moment is past the cut when its content (on the cut's own axis) is later. */
export function afterCut(m: Moment, cut: Cut | null) {
  if (!cut) return false
  // An acquisition timestamp alone is not evidence of delivery.
  if (cut.axis === 'delivery' && m.kind === 'scene') return true
  return (cut.axis === 'delivery' ? Math.max(m.at, m.known) : m.at) > cut.at
}
/** Instant at which a side is drawn: never later than an active cut. */
export function drawnAt(m: Moment, cut: Cut | null, open: boolean) {
  return cut && !open ? Math.min(m.at, cut.at) : m.at
}

// ---------- default pair ----------
export function defaults(list: Moment[], step: number, cut: Cut | null, open: boolean): [string | undefined, string | undefined] {
  const ok = list.filter(m => open || !afterCut(m, cut))
  const maps = ok.filter(m => m.kind === 'map').sort((a, b) => a.at - b.at || a.step! - b.step!)
  const scenes = ok.filter(m => m.kind === 'scene')
  if (maps.length >= 2) {
    const current = maps.findIndex(m => m.step === step)
    const b = current > 0 ? current : current === 0 ? 1 : maps.length - 1
    return [maps[b - 1].id, maps[b].id]
  }
  const pick = (side: 'before' | 'after') => ['lab', 'effis', 'sentinel'].map(o =>
    scenes.find(m => m.origin === o && m.side === side && m.year == null)).find(Boolean)?.id
  const first = pick('before') ?? maps[0]?.id, after = pick('after') ?? maps.at(-1)?.id
  return [first, after !== first ? after : undefined]
}

// ---------- URL ----------
export interface State {
  mode: Mode
  a?: string
  b?: string
  /** curtain position, percent of the map width */
  x: number
  view: View
  clock: Clock
  /** archive after the cut explicitly allowed */
  open: boolean
}
export const KEYS = ['cv', 'cva', 'cvb', 'cvx', 'cvd', 'cvk', 'cvf'] as const
export const CLEAR = Object.fromEntries(KEYS.map(k => [k, undefined])) as Record<typeof KEYS[number], undefined>
const ID = /^(s|p)\d{1,5}$|^(lab|efs|s2)-(b|a)$|^s2-\d{4}$/
export function readState(q: URLSearchParams): Partial<State> {
  const out: Partial<State> = {}
  const mode = q.get('cv')
  if (mode === 'swipe' || mode === 'side' || mode === 'single') out.mode = mode
  for (const [key, field] of [['cva', 'a'], ['cvb', 'b']] as const) {
    const v = q.get(key)
    if (v && ID.test(v)) out[field] = v
  }
  const x = Number(q.get('cvx'))
  if (q.has('cvx') && Number.isFinite(x)) out.x = Math.min(100, Math.max(0, Math.round(x)))
  const view = q.get('cvd')
  if (view === '2d' || view === '3d') out.view = view
  if (q.get('cvk') === 'delivery') out.clock = 'delivery'
  if (q.get('cvf') === '1') out.open = true
  return out
}
export function toQuery(s: State): Record<typeof KEYS[number], string | undefined> {
  return {
    cv: s.mode,
    cva: s.a,
    cvb: s.b,
    cvx: s.mode === 'swipe' && s.x !== 50 ? String(Math.round(s.x)) : undefined,
    cvd: s.view === '2d' ? '2d' : undefined,
    cvk: s.clock === 'delivery' ? 'delivery' : undefined,
    cvf: s.open ? '1' : undefined,
  }
}
/** A moment id of the other clock maps to the same source map. */
export function onClock(id: string | undefined, clock: Clock) {
  if (!id || !/^(s|p)\d+$/.test(id)) return id
  return (clock === 'delivery' ? 'p' : 's') + id.slice(1)
}

// ---------- what cannot be read as a difference ----------
export type Caveat = 'season' | 'sensor' | 'masked' | 'resolution' | 'single' | 'gap' | 'reference' | 'composite' | 'mixed' | 'bitmap' | 'retrospective'
export interface SideFacts {
  kind: 'map' | 'scene'
  observed?: number
  sensor?: string
  resolutionM?: number
  usable?: number
  composite?: boolean
}
export function caveats(a: SideFacts | undefined, b: SideFacts | undefined, ctx: { maps: number; unit: Unit; gapHours?: number }): Caveat[] {
  const out = new Set<Caveat>()
  if (ctx.maps === 1) out.add('single')
  if (ctx.unit !== 'map') out.add(ctx.unit === 'hour' ? 'retrospective' : 'bitmap')
  if (ctx.gapHours != null && ctx.gapHours > (ctx.unit === 'hour' ? 1.01 : ctx.unit === 'day' ? 24.01 : 0)) out.add('gap')
  if (!a || !b) return [...out]
  // The base photo is undated for both sides, whatever they show.
  out.add('reference')
  if (a.kind !== b.kind) out.add('mixed')
  if (a.kind === 'scene' && b.kind === 'scene') {
    if (a.observed != null && b.observed != null) {
      const month = (t: number) => new Date(t).getUTCMonth() + new Date(t).getUTCDate() / 31
      const d = Math.abs(month(a.observed) - month(b.observed))
      if (Math.min(d, 12 - d) > 1.5) out.add('season')
    }
    if (a.sensor && b.sensor && a.sensor.split(/[ -]/)[0] !== b.sensor.split(/[ -]/)[0]) out.add('sensor')
    if (a.resolutionM && b.resolutionM && Math.max(a.resolutionM, b.resolutionM) / Math.min(a.resolutionM, b.resolutionM) > 1.5) out.add('resolution')
    if ((a.usable ?? 1) < 0.995 || (b.usable ?? 1) < 0.995) out.add('masked')
    if (a.composite || b.composite) out.add('composite')
  }
  return [...out]
}
/** Hours between two consecutive published maps on either side of an interval. */
export function widestGap(times: number[], from: number, to: number) {
  const lo = Math.min(from, to), hi = Math.max(from, to)
  let gap = 0
  for (let i = 1; i < times.length; i++) if (times[i] > lo && times[i - 1] < hi) gap = Math.max(gap, times[i] - times[i - 1])
  return gap / 3_600_000
}

export function labScene(scene: LabScene | undefined, side: 'before' | 'after', url: string | undefined, box: Box | undefined): Prepared | undefined {
  if (!scene || !url || !box) return undefined
  const dates = scene.dates?.filter(d => Number.isFinite(Date.parse(d))).sort()
  const date = dates?.at(-1) ?? scene.date
  if (!date || !Number.isFinite(Date.parse(date))) return undefined
  return { origin: 'lab', side, date, source: scene.source, item:scene.products?.join(' · ') || undefined, usable: scene.unclearFraction != null ? 1 - scene.unclearFraction : undefined, dates: dates && dates.length > 1 ? dates : undefined, url, box }
}
export function labPair(analysis: Analysis | undefined, images: { surface?: string; after?: string } | undefined, box: Box | undefined) {
  return [labScene(analysis?.image, 'before', images?.surface, box), labScene(analysis?.after, 'after', images?.after, box)]
    .filter((p): p is Prepared => !!p)
}
export { isoInstant }
