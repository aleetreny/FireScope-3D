import { unzip, type Point } from './data'
import pin from './globfireLookup.json'

export interface GlobePoint {
  id: number
  year: number
  country: string
  url: string
  ha: number
  start: number
  end: number
  lon: number
  lat: number
  rings?: Point[][]
}

export function canLookup(base: string, year: number) {
  return base.endsWith('/' + pin.parent + '/atlas/') && Object.prototype.hasOwnProperty.call(pin.roots, year)
}

// An exact ID identifies one event globally. Adjacent years can overlap in
// numeric range, so check their authenticated blocks rather than guessing.
export function candidateYears(base: string, id: number) {
  if (!base.endsWith('/' + pin.parent + '/atlas/')) return []
  return Object.entries(pin.ranges)
    .filter(([, [lo, hi]]) => lo <= id && id <= hi)
    .map(([year]) => Number(year))
}

// Each FGL1 block carries a Merkle path (one sibling per level). Authenticate the
// payload and its slot before using offsets, or accepting a missing ID as absent.
async function verifiedBlock(buffer: ArrayBuffer, year: number, slot: number) {
  const size = buffer.byteLength - Math.log2(pin.groups) * 32
  if (size < 12) throw Error('Truncated GlobFire block')
  const bytes = new Uint8Array(buffer, 0, size)
  let hash = await crypto.subtle.digest('SHA-256', bytes)
  const pair = new Uint8Array(64)
  for (let pos = size; pos < buffer.byteLength; pos += 32) {
    pair.set(new Uint8Array(hash), (slot & 1) * 32)
    pair.set(new Uint8Array(buffer, pos, 32), ((slot & 1) ^ 1) * 32)
    hash = await crypto.subtle.digest('SHA-256', pair)
    slot >>>= 1
  }
  const expected = (pin.roots as Record<number, string>)[year]
  if (Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('') !== expected)
    throw Error('GlobFire block checksum mismatch')
  return bytes
}

// Reuse search → pick → open without retaining a second spatial index. An
// unsuccessful fetch is forgotten immediately so a retry always reaches storage.
let recent: { key: string; job: ReturnType<typeof readEvent> } | undefined
export function lookupEvent(base: string, year: number, id: number) {
  const key = base + year + '/' + id
  if (recent?.key === key) return recent.job
  const job = readEvent(base, year, id)
  recent = { key, job }
  job.catch(() => { if (recent?.job === job) recent = undefined })
  return job
}

async function readEvent(base: string, year: number, id: number) {
  const slot = id % pin.groups
  const url = new URL('../../' + pin.edition + '/atlas/globfire-lookup/' + year + '/' + slot + '.bin', base)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 3500)
  let buffer: ArrayBuffer
  try {
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) throw Error('Missing GlobFire block')
    buffer = await response.arrayBuffer()
  } finally {
    clearTimeout(timeout)
  }
  const bytes = await verifiedBlock(await unzip(buffer), year, slot)
  const view = new DataView(bytes.buffer, 0, bytes.length)
  const u32 = (p: number) => view.getUint32(p, true)
  if (view.getUint32(0) !== 0x46474c31) throw Error('Unknown GlobFire block format')
  const count = u32(4)
  const tail = u32(8 + 40 * count)
  for (let i = 0; i < count; i++) {
    const p = 8 + 40 * i
    if (u32(p) !== id) continue
    // 28 bytes of point and QA fields, then three offsets. The next shape
    // (or the seam table for the final record) terminates the FIRMS stream.
    const shape = u32(p + 28), days = u32(p + 32), signals = u32(p + 36)
    const end = i + 1 < count ? u32(p + 40 + 28) : tail
    if (!(12 + 40 * count <= shape && shape < days && days <= signals && signals <= end &&
        (end - signals) % 10 === 0 && end <= tail && tail <= bytes.length)) throw Error('Invalid GlobFire offsets')
    const point: GlobePoint = {
      id, year, url: pin.url, country: pin.codes[bytes[p + 20]] ?? 'ZZ',
      ha: u32(p + 4), start: view.getUint16(p + 8, true), end: view.getUint16(p + 10, true),
      lon: view.getFloat32(p + 12, true), lat: view.getFloat32(p + 16, true),
    }
    if (bytes[shape] === 0) point.rings = JSON.parse(new TextDecoder().decode(bytes.subarray(tail)))[id]
    return {
      point, quality: new DataView(bytes.buffer, p + 21, 7),
      shape: bytes.subarray(shape, days), days: bytes.subarray(days, signals), signals: bytes.subarray(signals, end),
    }
  }
}
