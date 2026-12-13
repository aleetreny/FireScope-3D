// Source decoding and time interpretation, shared by the host, the timeline and tools.
// No React state, camera movement, or service status management here.
import {
  bounds,
  getStudy,
  gofer,
  goferStudy,
  type caseExtras,
  type Context,
  type Entry,
  type Point,
  type Analysis,
  type Step,
  type Thermal,
  type Box,
  type LabFlags,
  type Spectral,
  type EffisProfile,
  type EffisScene,
} from './data'
import { capabilities, dayCodes } from './capabilities'
import { buildMask, DayPainter, MaskPainter, type Painter } from './map/mask'
import type { Hotspot } from './map/engine'
import { parseInstant } from '../modules/twoClocks/clock'
import ourenseDeliveries from './ourense-delivery.json'
const H = 3600000
export interface Data {
  entry: Entry
  steps: Step[]
  undated?: { ha: number; rings: Point[][] }
  notes?: string
  context?: Context
  flags: LabFlags
  analysis?: Analysis
  spectral?: Spectral
  /** box of every lab raster and of the context DEM */
  box?: Box
  frame: Box
  times: number[]
  delivered?: number[]
  /** On the delivery axis, keep the original study intact for analysis tools and stable links. */
  captured?: Data
  order?: number[]
  start: number
  end: number
  origin: number
  hotspots: Hotspot[]
  /** when the replay has more than one dated map */
  dated: boolean
  /** what one step is: a source map, one hour of a reconstruction or one MODIS burn day */
  unit: 'map' | 'hour' | 'day'
  /** hourly reconstructions and daily chronologies: the extent is a bitmap painted in the browser */
  painter?: Painter
  /** areas per step are shares of the recorded area (cell fractions), not measured outlines */
  approx?: boolean
  /** daily chronologies: cells outside the chronology */
  undatedCells?: { conflicting: number; unobserved: number; ha: number }
  /** GlobFire: FIRMS days inside the perimeter (see Entry.signals) */
  signals?: NonNullable<Entry['signals']>
  /** label positions per step when the steps have no outlines */
  anchors?: (Point | undefined)[]
  bearings?: (number | null)[]
  /** EFFIS: the published profile of the burn scar, and a prepared Sentinel-2 pair */
  profile?: EffisProfile
  scene?: EffisScene
}
export function stepAt(times: number[], t: number) {
  let lo = 0,
    hi = times.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (times[m] <= t) lo = m + 1
    else hi = m
  }
  return lo - 1
}
/** Unknown radiative power still describes a detection. Preserve it through
 * hover, aggregation and export, without admitting it to the measured peak. */
export function thermalPoints(rows: Thermal[], origin: number): Hotspot[] {
  return rows
    .map(([time, lon, lat, frp, sensor]) => ({
      time,
      lon,
      lat,
      frp: frp != null && Number.isFinite(frp) ? frp : null,
      sensor,
      h: (Date.parse(time) - origin) / H,
    }))
    .filter((p) => Number.isFinite(p.h))
}
export function peakPower(points: Hotspot[]) {
  let best: (Hotspot & { frp: number }) | undefined
  for (const p of points) {
    if (p.frp != null && (!best || p.frp > best.frp)) best = { ...p, frp: p.frp }
  }
  return best
}
export const activeTimes = (d: Data, delivery: boolean) => (delivery && d.delivered ? d.delivered : d.times)
export function onAxis(data: Data, delivery: boolean): Data {
  const captured = data.captured ?? data
  const dates = captured.delivered
  if (!delivery || !dates) return captured
  const order = dates.map((_, i) => i).sort((a, b) => dates[a] - dates[b] || a - b)
  const times = order.map((i) => dates[i])
  return {
    ...captured,
    captured,
    order,
    times,
    delivered: times,
    steps: order.map((i) => captured.steps[i]),
    analysis: captured.analysis && { ...captured.analysis, steps: order.map((i) => captured.analysis!.steps[i]) },
  }
}

export async function loadGeometry(entry: Entry, signal: AbortSignal) {
  let steps: Step[] = []
  let study: Awaited<ReturnType<typeof getStudy>> | undefined
  let painter: Painter | undefined
  let undatedCells: Data['undatedCells']
  let hourly: Awaited<ReturnType<typeof goferStudy>> | undefined
  const rec = entry.collection === 'gofer' ? (entry.gofer ?? (await gofer()).find((r) => r.id === entry.id)) : undefined
  if (entry.collection === 'gofer') {
    if (!rec) throw Error('This hourly reconstruction is not published in this release.')
    hourly = await goferStudy(rec, signal)
    painter = new MaskPainter(buildMask(hourly.steps, hourly.changes, rec.bbox, rec.width))
    steps = hourly.steps.map((s) => ({ time: s.time, ha: s.ha, rings: [] }))
  } else if (entry.steps || entry.file || entry.rings) {
    study = await getStudy(entry, signal)
    steps = study.steps
    // The original, immutable case bundle stored delivery to whole seconds.
    // Restore the source precision by product/version, never by array position.
    if (entry.id === 'ourense')
      steps = steps.map((s) => ({
        ...s,
        delivered: ourenseDeliveries[s.source as keyof typeof ourenseDeliveries] ?? s.delivered,
      }))
  }
  // GlobFire: a daily chronology when the MODIS cells carry at least two observed burn days
  const ch = entry.collection === 'world' ? entry.chronicle : undefined
  const codes = ch ? dayCodes(ch.d) : []
  if (ch && codes.length >= 2) {
    const days = new DayPainter(ch.xy, ch.d, codes, entry.lon)
    const t0 = Date.parse(entry.start.slice(0, 10) + 'T00:00:00Z')
    const total = ch.d.length
    let cum = 0
    steps = codes.map((v, i) => {
      cum += days.counts[i]
      return { time: new Date(t0 + v * 24 * H).toISOString(), ha: (entry.ha * cum) / total, rings: [] }
    })
    painter = days
    const out = days.conflicting + days.unobserved
    if (out) undatedCells = { conflicting: days.conflicting, unobserved: days.unobserved, ha: (entry.ha * out) / total }
  }
  signal.throwIfAborted()
  const b: Box = painter
    ? painter.extent
    : (bounds(steps) ?? entry.bbox ?? [entry.lon - 0.01, entry.lat - 0.01, entry.lon + 0.01, entry.lat + 0.01])

  return { steps, study, hourly, rec, painter, b, undatedCells }
}

export function assemble(
  entry: Entry,
  primary: Awaited<ReturnType<typeof loadGeometry>>,
  extra?: Awaited<ReturnType<typeof caseExtras>>,
) {
  const { steps, study, hourly, rec, painter, b, undatedCells } = primary
  const flags = rec ? { imagery: !!hourly?.before } : (extra?.flags ?? {})
  const [an, sp] = rec
    ? [
        {
          // composites give one date per tile: label them by the latest one
          image:
            hourly?.before && !hourly.before.date && hourly.before.dates?.length
              ? { ...hourly.before, date: [...hourly.before.dates].sort().at(-1) }
              : hourly?.before,
          steps: hourly!.steps.map((s) => ({
            time: s.time,
            ha: s.ha,
            perimeterKm: s.perimeterKm ?? null,
            deltaHa: null,
            intervalH: null,
            meanSlopeDeg: null,
            meanElevationM: null,
            windKmh: null,
            windFromDeg: null,
            tempC: null,
            rhPct: null,
            rainMm: null,
          })),
          source: rec.source,
        } as Analysis,
        undefined,
      ]
    : [extra?.analysis, extra?.spectral]

  const context: Context | undefined = rec
    ? {
        bbox: rec.bbox,
        weather: hourly?.weather ? { ...hourly.weather, url: hourly.weather.url ?? '' } : undefined,
        terrain: hourly?.terrain,
      }
    : study?.context
  const times = steps.map((s) => Date.parse(s.time))
  const delivered =
    steps.length > 1 && steps.every((s) => s.delivered && Number.isFinite(parseInstant(s.delivered)))
      ? steps.map((s) => parseInstant(s.delivered!))
      : undefined
  const dated = capabilities(entry).mode === 'sequence' && steps.length > 1 && times.every(Number.isFinite)
  const origin = dated ? times[0] : Date.parse(entry.start)
  // satellite detections: hours from the first map; never shown before their acquisition time
  const hotspots = thermalPoints(an?.thermal ?? study?.thermal ?? [], origin)
  let start = dated ? times[0] : origin,
    end = dated ? times[times.length - 1] : origin
  if (dated && hotspots.length) {
    const first = origin + Math.min(...hotspots.map((p) => p.h)) * H,
      last = origin + Math.max(...hotspots.map((p) => p.h)) * H
    start = Math.max(start - 72 * H, Math.min(start, first - H))
    end = Math.min(end + 72 * H, Math.max(end, last + H))
  }
  if (delivered) {
    start = Math.min(start, ...delivered)
    end = Math.max(end, ...delivered)
  }
  const d: Data = {
    entry,
    steps,
    undated: study?.undated,
    notes: study?.notes,
    context,
    flags,
    analysis: an,
    spectral: sp,
    box: context?.bbox,
    frame: b,
    times,
    delivered,
    start,
    end,
    origin,
    hotspots,
    dated,
    unit: rec ? 'hour' : painter ? 'day' : 'map',
    painter,
    approx: !rec && !!painter,
    undatedCells,
    signals: entry.collection === 'world' ? entry.signals : undefined,
    anchors: painter?.anchors,
    bearings: painter?.bearings,
  }

  return d
}
