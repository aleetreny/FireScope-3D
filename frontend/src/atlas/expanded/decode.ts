// Compact decoders for FLX1 point binaries and delta-encoded simplified record geometries.
import type { Box, Entry, Point } from '../data'

export type TemporalGranularity = 'timestamp' | 'date' | 'year' | 'unknown'

const GRANULARITIES: TemporalGranularity[] = ['unknown', 'year', 'date', 'timestamp']

export interface ExpandedSourceMeta {
  id: string
  index: number
  label: string
  short: string
  title: string
  url: string
  license: string
  version: string
  count: number
  positioned: number
  withGeometry: number
  yearMin: number | null
  yearMax: number | null
  pointsFile: string
  pointsBytes: number
  idPrefix: string
}

export interface ExpandedManifest {
  schema: string
  generatedAt: string
  total: number
  positioned: number
  withGeometry: number
  excludedExisting: number
  excludedDuplicate: number
  recordShards: number
  searchShards: number
  aliasShards?: number
  searchPrefixLen: number
  coordScale: number
  sources: ExpandedSourceMeta[]
  countries: string[]
  bytes: { points: number; records: number; search: number; aliases?: number; total: number }
}

/** Compact binary point table for one expanded source (zero JS string objects allocated on load). */
export interface ExpandedPointSource {
  srcIdx: number
  idPrefix: string
  count: number
  lon: Float32Array
  lat: Float32Array
  ha: Float32Array
  year: Uint16Array
  cc: Uint8Array
  flags: Uint8Array
  metaOffsets: Uint32Array
  metaBytes: Uint8Array
}

export type RawRecordTuple = [
  number,           // 0: srcIdx
  string,           // 1: displayName
  string,           // 2: cc
  string,           // 3: start
  string,           // 4: end (or "=" if equal to start)
  number | null,    // 5: year
  number | null,    // 6: ha
  number | null,    // 7: lon
  number | null,    // 8: lat
  number,           // 9: granularity (0..3)
  string[] | null,  // 10: aliases
  string[] | null,  // 11: tags
  string | null,    // 12: note
  Box | null,       // 13: bbox
  number[][] | null // 14: delta-encoded quantized rings
]

export type RawSearchDoc = [
  string,        // 0: id
  string,        // 1: displayName
  number,        // 2: srcIdx
  string,        // 3: cc
  string,        // 4: start
  string,        // 5: end (or "=")
  number | null, // 6: ha
  number | null, // 7: lon
  number | null, // 8: lat
  number,        // 9: hasGeom (0 | 1)
  string         // 10: extra search text (aliases/places/tags)
]

export interface RawSearchShard {
  d: RawSearchDoc[]
  t: Record<string, number[]>
}

const decoder = new TextDecoder()

export function decodePointsBin(buf: ArrayBuffer): ExpandedPointSource {
  const bytes = new Uint8Array(buf)
  if (bytes.byteLength < 20) throw new Error('Truncated expanded points binary')
  if (bytes[0] !== 0x46 || bytes[1] !== 0x4c || bytes[2] !== 0x58 || bytes[3] !== 0x31) {
    throw new Error('Unknown expanded points format')
  }
  const dv = new DataView(buf)
  const version = dv.getUint16(4, true)
  if (version !== 1) throw new Error('Unsupported expanded points version ' + version)
  const srcIdx = dv.getUint8(6)
  const prefixLen = dv.getUint8(7)
  const count = dv.getUint32(8, true)
  const metaLen = dv.getUint32(12, true)

  let p = 20
  const idPrefix = decoder.decode(bytes.subarray(p, p + prefixLen))
  p += prefixLen
  p = (p + 3) & ~3

  const lon = new Float32Array(buf, p, count); p += count * 4
  const lat = new Float32Array(buf, p, count); p += count * 4
  const ha = new Float32Array(buf, p, count); p += count * 4
  const year = new Uint16Array(buf, p, count); p += count * 2
  p = (p + 3) & ~3
  const cc = new Uint8Array(buf, p, count); p += count
  p = (p + 3) & ~3
  const flags = new Uint8Array(buf, p, count); p += count
  p = (p + 3) & ~3
  const metaOffsets = new Uint32Array(buf, p, count + 1); p += (count + 1) * 4
  if (p + metaLen > bytes.byteLength) throw new Error('Truncated expanded points metadata')
  const metaBytes = new Uint8Array(buf, p, metaLen)

  return { srcIdx, idPrefix, count, lon, lat, ha, year, cc, flags, metaOffsets, metaBytes }
}

export function decodePointMeta(src: ExpandedPointSource, i: number): { id: string; name: string; start: string; end: string } {
  const raw = decoder.decode(src.metaBytes.subarray(src.metaOffsets[i], src.metaOffsets[i + 1]))
  const parts = raw.split('\t')
  const id = src.idPrefix + (parts[0] ?? '')
  const name = parts[1] || id
  const start = parts[2] ?? ''
  const endRaw = parts[3] ?? ''
  const end = endRaw === '=' ? start : endRaw
  return { id, name, start, end }
}

export function pointRowToEntry(
  src: ExpandedPointSource,
  i: number,
  manifest: ExpandedManifest,
): Entry {
  const meta = decodePointMeta(src, i)
  const sm = manifest.sources[src.srcIdx]
  const fl = src.flags[i]
  const hasGeom = (fl & 1) !== 0
  const hasPos = (fl & 2) !== 0
  const gran = GRANULARITIES[(fl >> 3) & 3] ?? 'unknown'
  const cc = manifest.countries[src.cc[i]] ?? ''
  return {
    id: meta.id,
    name: meta.name,
    country: cc,
    lat: hasPos ? src.lat[i] : Number.NaN,
    lon: hasPos ? src.lon[i] : Number.NaN,
    start: meta.start,
    end: meta.end,
    ha: src.ha[i],
    source: sm?.title ?? 'Expanded archive',
    url: sm?.url ?? '',
    credit: sm ? sm.title + (sm.version ? ' (' + sm.version + ')' : '') : undefined,
    license: sm?.license,
    steps: hasGeom ? 1 : 0,
    file: '',
    collection: 'expanded',
    sourceId: sm?.id,
    temporalGranularity: gran,
  }
}

export function decodeRings(encoded: number[][] | null | undefined, scale = 100000): Point[][] | undefined {
  if (!encoded?.length) return undefined
  const out: Point[][] = []
  for (const flat of encoded) {
    if (!Array.isArray(flat) || flat.length < 6 || flat.length % 2 !== 0) continue
    let x = flat[0]
    let y = flat[1]
    const ring: Point[] = [[x / scale, y / scale]]
    for (let i = 2; i < flat.length; i += 2) {
      x += flat[i]
      y += flat[i + 1]
      ring.push([x / scale, y / scale])
    }
    ring.push(ring[0])
    out.push(ring)
  }
  return out.length ? out : undefined
}

export function recordTupleToEntry(id: string, tuple: RawRecordTuple, manifest: ExpandedManifest): Entry {
  const [srcIdx, name, cc, start, endRaw, year, ha, lon, lat, granCode, aliases, tags, note, bbox, rawRings] = tuple
  const sm = manifest.sources[srcIdx]
  const end = endRaw === '=' ? start : endRaw
  const rings = decodeRings(rawRings, manifest.coordScale || 100000)
  const gran = GRANULARITIES[granCode] ?? 'unknown'
  const hasPos = lon != null && lat != null && Number.isFinite(lon) && Number.isFinite(lat)
  const notesBits: string[] = []
  if (note) notesBits.push(note)
  if (!hasPos) notesBits.push('Position unavailable in source record.')
  else if (!rings) notesBits.push('Point record without perimeter geometry in source.')
  else notesBits.push('Simplified real source perimeter.')

  return {
    id,
    name: name || id,
    country: cc,
    lat: hasPos ? lat : Number.NaN,
    lon: hasPos ? lon : Number.NaN,
    start,
    end,
    ha: ha != null && Number.isFinite(ha) ? ha : 0,
    source: sm?.title ?? 'Expanded archive',
    url: sm?.url ?? '',
    credit: sm ? sm.title + (sm.version ? ' (' + sm.version + ')' : '') : undefined,
    license: sm?.license,
    tags: tags ?? undefined,
    notes: notesBits.join(' '),
    steps: rings ? 1 : 0,
    file: '',
    collection: 'expanded',
    rings,
    bbox: bbox ?? undefined,
    year: year ?? undefined,
    sourceId: sm?.id,
    aliases: aliases ?? undefined,
    temporalGranularity: gran,
  }
}
