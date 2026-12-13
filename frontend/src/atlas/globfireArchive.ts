// One decoder for authenticated lookup blocks and the immutable annual archive.
import { inside } from './map/geo'
import { dataUrl, unzip, type Entry, type Point } from './data'
import { dayCodes } from './capabilities'
import type { Resource } from '../contracts/atlasV2'

let requestedYear: number | undefined
export function selectArchive(year: number) {
  requestedYear = year
}

// A → B → A may revisit a file while its first request is still in flight.
// Keep one decoded year per product. A late response serves its caller but
// must not evict the active year's bytes, or be reused after an error.
function annualFile<T>(read: (year: number) => Promise<T>) {
  const pending = new Map<number, Promise<T>>()
  let current: { year: number; value: T } | undefined
  return (year: number) => {
    if (current?.year === year) return Promise.resolve(current.value)
    let job = pending.get(year)
    if (!job) {
      job = read(year)
        .then((value) => {
          if (requestedYear === year) current = { year, value }
          return value
        })
        .finally(() => pending.delete(year))
      pending.set(year, job)
    }
    return job
  }
}

type Annual = { bytes: Uint8Array; offsets: Uint32Array }
// ---- full GlobFire perimeters: atlas/shapes/{year}.bin, fetched only when one record is opened ----
export const loadShapes = annualFile(async (year) => {
  const r = await fetch(dataUrl('shapes/' + year + '.bin'), { signal: AbortSignal.timeout(20000) })
  if (!r.ok) throw Error('No perimeter file for ' + year)
  const bytes = new Uint8Array(await unzip(await r.arrayBuffer()))
  if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'FLA1') throw Error('Unknown perimeter format')
  const count = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, true)
  if (count > bytes.length - 8) throw Error('Invalid perimeter count')
  const offsets = new Uint32Array(count)
  let p = 8
  const varint = () => {
    let v = 0,
      scale = 1,
      b = 0
    do {
      if (p >= bytes.length || scale > 2 ** 28) throw Error('Malformed annual varint')
      b = bytes[p++]
      v += (b & 127) * scale
      scale *= 128
    } while (b & 128 && p < bytes.length)
    return v
  }
  for (let i = 0; i < count; i++) {
    offsets[i] = p
    const rings = varint()
    if (!rings) {
      // read the length first: `p += varint()` would lose the bytes the varint itself advanced
      const skip = varint()
      p += skip
      continue
    }
    for (let k = 0; k < rings; k++) {
      varint()
      varint()
      const h = varint()
      p += Math.ceil((h - (h % 2) + 4) / 4)
    }
  }
  if (p !== bytes.length) throw Error('Truncated perimeter file')
  return { bytes, offsets }
})

// ---- cell burn dates (FLC1) and FIRMS days (FLH1), fetched only when one record is opened ----
const loadDays = annualFile((year) => readAnnual('days', year))
const loadSignals = annualFile((year) => readAnnual('signals', year))
export async function readAnnual(kind: 'days' | 'signals', year: number): Promise<Annual> {
  const r = await fetch(dataUrl(kind + '/' + year + '.bin'), { signal: AbortSignal.timeout(20000) })
  if (!r.ok) throw Error('No ' + kind + ' file for ' + year)
  const bytes = new Uint8Array(await unzip(await r.arrayBuffer()))
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])
  if (magic !== (kind === 'days' ? 'FLC1' : 'FLH1')) throw Error('Unknown ' + kind + ' format')
  const count = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, true)
  if (count > bytes.length - 8) throw Error('Invalid event count')
  const offsets = new Uint32Array(count + 1)
  if (kind === 'days') {
    // one varuint size per event, then the day bytes of every event in register order
    let p = 8
    const sizes = new Uint32Array(count)
    for (let i = 0; i < count; i++) {
      let v = 0,
        scale = 1,
        b = 0
      do {
        if (p >= bytes.length || scale > 2 ** 28) throw Error('Malformed annual varint')
        b = bytes[p++]
        v += (b & 127) * scale
        scale *= 128
      } while (b & 128)
      sizes[i] = v
    }
    offsets[0] = p
    for (let i = 0; i < count; i++) offsets[i + 1] = offsets[i] + sizes[i]
  } else {
    // one row count per event, then 10-byte rows in register order
    offsets[0] = 8 + count
    for (let i = 0; i < count; i++) offsets[i + 1] = offsets[i] + bytes[8 + i] * 10
  }
  if (offsets[count] !== bytes.length) throw Error('Truncated ' + kind + ' file')
  return { bytes, offsets }
}
/** Cells of a decoded outline, south to north then west to east, from its vertical edge crossings. */
export function scanCells(rows: Map<number, number[]>) {
  const xy: number[] = []
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const xs = rows.get(y)!.sort((a, b) => a - b)
    for (let j = 0; j + 1 < xs.length; j += 2) for (let x = xs[j]; x < xs[j + 1]; x++) xy.push(x, y)
  }
  return Int32Array.from(xy)
}

// The exceptional WKB records use unwrapped display rings. Match grid.seam_cells:
// test native centres on both sides of 180° and retain native (y, x) date order.
export function seamCells(rings: Point[][], anchor: number) {
  let w = Infinity,
    e = -Infinity,
    s = Infinity,
    n = -Infinity
  for (const ring of rings)
    for (const [x, y] of ring) {
      w = Math.min(w, x)
      e = Math.max(e, x)
      s = Math.min(s, y)
      n = Math.max(n, y)
    }
  const xy: number[] = []
  if (e - w > 1 || n - s > 1) return new Int32Array()
  for (let y = Math.floor(240 * s); y < Math.ceil(240 * n); y++) {
    const lat = (y + 0.5) / 240
    const scale = 240 * Math.cos((lat * Math.PI) / 180)
    for (const shift of [-360, 0, 360]) {
      for (let x = Math.floor((w + shift) * scale); x < Math.ceil((e + shift) * scale); x++) {
        const lon = (x + 0.5) / scale
        if (lon >= -180 && lon < 180 && inside([lon + 360 * Math.round((anchor - lon) / 360), lat], rings)) xy.push(x, y)
      }
    }
  }
  return Int32Array.from(xy)
}

/** Decode one record's MODIS cell boundary: chain codes on the sinusoidal 1/240° grid, corners only.
 * With `rows`, every vertical unit edge is also saved by its lower row, for the cell scan. */
export function shapeAt(bytes: Uint8Array, rows: Map<number, number[]>): Point[][] | undefined {
  let p = 0
  const varint = () => {
    let v = 0,
      scale = 1,
      b = 0
    do {
      if (p >= bytes.length || scale > 2 ** 28) throw Error('Malformed annual varint')
      b = bytes[p++]
      v += (b & 127) * scale
      scale *= 128
    } while (b & 128)
    return v
  }
  const zz = (u: number) => (u % 2 ? -(u + 1) / 2 : u / 2)
  const ll = (x: number, y: number): Point => {
    const lat = y / 240
    return [+(x / (240 * Math.cos((lat * Math.PI) / 180))).toFixed(6), +lat.toFixed(6)]
  }
  const count = varint()
  if (!count) return undefined
  const rings: Point[][] = []
  let sx = 0,
    sy = 0
  for (let k = 0; k < count; k++) {
    sx += zz(varint())
    sy += zz(varint())
    const h = varint()
    const edges = h - (h % 2) + 4
    let x = sx,
      y = sy,
      prev = -1
    const ring: Point[] = [ll(x, y)]
    for (let e = 0; e < edges; e++) {
      const d = (bytes[p + (e >> 2)] >> ((e & 3) * 2)) & 3
      if (e && d !== prev) ring.push(ll(x, y))
      if (d === 1 || d === 3) {
        const row = d === 1 ? y : y - 1
        const xs = rows.get(row)
        if (xs) xs.push(x)
        else rows.set(row, [x])
      }
      if (d === 0) x++
      else if (d === 1) y++
      else if (d === 2) x--
      else y--
      prev = d
    }
    p += Math.ceil(edges / 4)
    ring.push(ring[0])
    rings.push(ring)
  }
  return rings
}

// date uncertainty of every event of a year (FEQ1, see atlas/event-quality/README.txt)
export const loadQuality = annualFile(async (year) => {
  const response = await fetch(dataUrl('event-quality/' + year + '.bin'), { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw Error('Missing date quality')
  const buf = await unzip(await response.arrayBuffer())
  const v = new DataView(buf)
  if (String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)) !== 'FEQ1')
    throw Error('Unknown date-quality format')
  const n = v.getUint32(4, true)
  if (buf.byteLength !== 8 + 7 * n) throw Error('Truncated date-quality file')
  return { n, v: new DataView(buf, 8) }
})
export function qualityAt(v: DataView, n: number, i: number): Entry['dateQA'] {
  const median = v.getUint8(i)
  if (median === 255) return null
  const p95 = v.getUint8(n + i),
    max = v.getUint8(2 * n + i),
    relabeled = v.getUint16(3 * n + 2 * i, true),
    shortened = v.getUint16(5 * n + 2 * i, true)
  return {
    median: median / 2,
    p95,
    max,
    relabeled: relabeled === 65535 ? 0 : relabeled,
    shortened: shortened === 65535 ? 0 : shortened,
  }
}

// Both storage layouts feed exactly the same geometry, date and thermal decoders.
// Copy the day bytes so one open record never retains an entire file or block.
export function completeEvent(row: Entry, shape?: Uint8Array, days?: Uint8Array, signals?: Uint8Array, quality?: Entry['dateQA']) {
  const rows = new Map<number, number[]>()
  const issues: Resource[] = []
  const native = shape && shapeAt(shape, rows)
  const rings = native ?? row.rings
  if (!shape || !rings?.length) issues.push('outline')
  if (rings?.length) {
    row.rings = rings
    row.steps = 1 // a single vector footprint, independent of the number of dated cells
    if (shape)
      row.notes =
        'Satellite-derived event. MODIS 500 m burned cells as mapped, holes and separate parts included. Country estimated from a representative point.'
  }
  if (quality !== undefined) row.dateQA = quality
  else issues.push('quality')
  if (days) {
    row.burnDays = dayCodes(days).length
    if (days.length && shape && rings?.length) {
      const xy = native ? scanCells(rows) : seamCells(rings, row.lon)
      if (xy.length === days.length * 2) row.chronicle = { xy, d: days.slice() }
      else issues.push('days')
    }
  } else issues.push('days')
  if (!signals) issues.push('signals')
  if (issues.length) row.issues = issues
  if (signals) {
    // Kept when empty: no detection inside the perimeter, unlike a missing file.
    row.signals = []
    const dv = new DataView(signals.buffer, signals.byteOffset, signals.byteLength)
    for (let o = 0; o < signals.length; o += 10) {
      const frp = dv.getUint16(o + 8, true)
      row.signals.push([
        signals[o],
        signals[o + 1],
        dv.getUint16(o + 2, true),
        dv.getUint16(o + 4, true),
        dv.getUint16(o + 6, true),
        frp === 65535 ? null : frp,
      ])
    }
  }
  return row
}

export async function annualEvent(row: Entry, y: number, i: number, n: number) {
  selectArchive(y)
  const [s, days, signals, qa] = await Promise.all([
    loadShapes(y).catch(() => undefined),
    loadDays(y).catch(() => undefined),
    loadSignals(y).catch(() => undefined),
    loadQuality(y).catch(() => undefined),
  ])
  const slice = (file?: Annual) =>
    file?.offsets.length === n + 1 ? file.bytes.subarray(file.offsets[i], file.offsets[i + 1]) : undefined
  // A generalised outline is usable for orientation, never for joining cell dates.
  const shape = s?.offsets.length === n ? s.bytes.subarray(s.offsets[i], s.offsets[i + 1]) : undefined
  return completeEvent(row, shape, slice(days), slice(signals), qa?.n === n ? qualityAt(qa.v, n, i) : undefined)
}
