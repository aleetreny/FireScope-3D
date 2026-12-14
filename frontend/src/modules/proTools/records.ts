import { checkPolygon } from './topology.ts'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import type { Point } from '../../atlas/data'
import { isoInstant,parseInstant } from '../twoClocks/clock.ts'
import { spectralPair } from '../../atlas/spectralPair.ts'
import { completeSequence, known } from '../survey/support.ts'
import { polygons } from '../../atlas/map/geo.ts'

export type Note = { id: string; body: string; point: Point; at: string | null; created: string }
export type Saved = { id: string; title: string; href: string }
export type Book = { name: string; items: Saved[] }
export type Library = { books: Book[]; notes: Record<string, Note[]> }
export const key = 'fireline.field.v1'
export function readLibrary(): Library {
  const raw = localStorage.getItem(key)
  if (!raw) return { books: [], notes: {} }
  const data: Library = JSON.parse(raw)
  if (
    !Array.isArray(data.books) ||
    !data.notes ||
    typeof data.notes !== 'object' ||
    data.books.some(
      (b) =>
        !b.name || !Array.isArray(b.items) || b.items.some((i) => typeof i.href !== 'string' || !i.href.startsWith('?')),
    ) ||
    Object.values(data.notes).some(
      (notes) => !Array.isArray(notes) || notes.some((n) => typeof n.body !== 'string' || !point(n.point)),
    )
  )
    throw Error('Invalid local data')
  return data
}

const point = (p: unknown): p is Point =>
  Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90
type Area = GeoJSON.Polygon | GeoJSON.MultiPolygon
type Shape = Area | GeoJSON.Point
export type RecordFeature = GeoJSON.Feature<
  Shape,
  {
    case_id: string
    kind: string
    source: string
    time_utc: string | null
    as_of_utc: string | null
    area_ha: number | null
    detail: string | null
    credit: string | null
  }
>
export type Imported = { name: string; areas: Area[]; box: [number, number, number, number] }

export function importAreas(name: string, text: string): Imported {
  const data = JSON.parse(text)
  const areas: Area[] = []
  let west = 180,
    south = 90,
    east = -180,
    north = -90,
    count = 0
  function checkRing(points: Point[]) {
    if (!Array.isArray(points) || points.length < 4 || points.some((p) => !point(p))) throw Error('Ring')
    const last = points[points.length - 1]
    if (last[0] !== points[0][0] || last[1] !== points[0][1]) throw Error('Closure')
    let area = 0
    for (const [i, [x, y]] of points.entries()) {
      if (++count > 100000) throw Error('Size')
      west = Math.min(west, x)
      south = Math.min(south, y)
      east = Math.max(east, x)
      north = Math.max(north, y)
      if (i) area += x * points[i - 1][1] - y * points[i - 1][0]
    }
    if (!area) throw Error('Area')
  }
  if (data.crs != null) throw Error('CRS')
  const features = data.type === 'FeatureCollection' ? data.features : [data]
  if (!Array.isArray(features) || !features.length) throw Error('Features')
  for (const f of features) {
    const g = f.type === 'Feature' ? f.geometry : f
    if (f.crs != null || g.crs != null || !['Polygon', 'MultiPolygon'].includes(g.type)) throw Error('Geometry')
    const parts = g.type === 'Polygon' ? [g.coordinates] : g.coordinates
    if (!Array.isArray(parts) || !parts.length) throw Error('Empty')
    for (const part of parts) {
      if (!Array.isArray(part) || !part.length) throw Error('Empty')
      part.forEach(checkRing)
      checkPolygon(part)
    }
    areas.push({ type: g.type, coordinates: g.coordinates })
  }
  if (east - west > 180) throw Error('Antimeridian')
  return { name, areas, box: [west, south, east, north] }
}

// Static records use Date.parse(start) for the map cursor. Its midnight
// (or January 1) is an implementation detail, not a measured time. Keep
// real replay cursors precise, including genuine observations at midnight.
export function fieldTime(p: Pick<CaseToolsProps, 'clockMs' | 'entry' | 'steps'>, time: number | string | null = p.clockMs) {
  if (time == null || time === '') return null
  const iso = typeof time === 'number' ? (Number.isFinite(time) ? isoInstant(time) : null) : time
  if (!iso || p.steps.length > 1) return iso
  const { start, temporalGranularity } = p.entry
  if (!start || temporalGranularity === 'unknown') return null
  if (temporalGranularity === 'year' || start.length === 4) return iso.slice(0, 4)
  if (temporalGranularity === 'date' || start.length === 10) return iso.slice(0, 10)
  return iso
}

export function snapshot(p: CaseToolsProps, notes: Note[], file?: Imported) {
  const { entry, steps, step, clockMs } = p
  const credit = [entry.credit, entry.license, entry.url].filter(Boolean).join(' · ') || null
  const asOf = fieldTime(p)
  const pair = completeSequence(p) ? spectralPair(p.spectral) : undefined
  const clock = p.clockBasis ?? 'capture'
  const rows = known(p).flatMap((i) => {
    const s = steps[i]
    if (steps.length > 1 && !(parseInstant(s.time) <= clockMs)) return []
    const a = p.analysis?.steps[i]
    const analysis = a?.time === s.time ? a : undefined
    return [
      {
        case_id: entry.id,
        step: i + 1,
        time_utc: entry.collection === 'world' && entry.chronicle && !s.rings.length ? s.time.slice(0, 10) : s.time || null,
        delivered_utc: s.delivered ?? null,
        clock_basis: clock,
        as_of_utc: asOf,
        coverage_fraction: s.seen ?? null,
        area_ha: s.ha,
        source: s.source ?? entry.source,
        quality: s.quality ?? null,
        perimeter_km: analysis?.perimeterKm ?? null,
        mean_slope_deg: analysis?.meanSlopeDeg ?? null,
        wind_kmh: analysis?.windKmh ?? null,
        credit,
        // The optical pair is a final-outline statistic, never a time series.
        ...(pair ? Object.fromEntries(Object.entries(pair).map(([key,v]) =>
          ['pair_'+key,i===step?v:null])) : {}),
      },
    ]
  })
  const features: RecordFeature[] = []
  function add(
    geometry: Shape,
    kind: string,
    time_utc: string | null,
    area_ha: number | null,
    source: string,
    detail: string | null = null,
  ) {
    features.push({
      type: 'Feature',
      properties: {
        case_id: entry.id,
        kind,
        time_utc,
        as_of_utc: asOf,
        area_ha,
        source,
        detail,
        credit: kind === 'note' || kind === 'import' ? null : credit,
      },
      geometry,
    })
  }
  add({ type: 'Point', coordinates: [entry.lon, entry.lat] }, 'reference', null, null, entry.source, entry.name)
  const current = steps[step]
  if (current && rows[rows.length - 1]?.step === step + 1) {
    const native = current.rings.length > 0
    const outline = native ? current.rings : p.readOutline?.(step)
    for (const [kind, rings] of [
      ['outline', outline],
      ['unobserved', current.missing],
    ] as const) {
      if (!rings?.length) continue
      const coordinates = polygons(rings).filter((part) => part[0].length >= 4)
      if (coordinates.length)
        add(
          { type: 'MultiPolygon', coordinates },
          kind,
          current.time || null,
          kind === 'outline' ? current.ha : null,
          current.source ?? entry.source,
          native ? current.quality ?? null : 'Approximate contour derived from dated cells',
        )
    }
  }
  for (const n of notes) add({ type: 'Point', coordinates: n.point }, 'note', fieldTime(p, n.at), null, 'local', n.body)
  for (const g of file?.areas ?? []) add(g, 'import', null, null, 'local', file!.name)
  return { features, rows, asOf, clock, pair, locale: p.locale, title: entry.name, id: entry.id, credit, source: entry.source }
}
export type Snapshot = ReturnType<typeof snapshot>
