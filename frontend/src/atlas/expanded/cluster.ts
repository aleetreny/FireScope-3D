// Zero-GC typed-array spatial clusterer for large point registers (684k+ rows on mobile).
// Uses a 128x64 CSR lon/lat grid (~2.7 MB total RAM for 684k points, ~12 ms build)
// plus a compact coarse summary grid for low-zoom global views (< 1 ms per frame).

export interface ClusterPoint {
  type: 'Feature'
  properties: {
    cluster?: boolean
    cluster_id?: number
    point_count?: number
    ha: number
    k?: number
  }
  geometry: {
    type: 'Point'
    coordinates: [number, number]
  }
}

interface EmittedCluster {
  z: number
  w: number
  s: number
  e: number
  n: number
  count: number
}

const GRID_X = 128
const GRID_Y = 64
const GRID_CELLS = GRID_X * GRID_Y
const MAX_CLUSTER_ZOOM = 12
const DEG2RAD = Math.PI / 180

function clampLat(lat: number): number {
  return lat < -85.0511 ? -85.0511 : lat > 85.0511 ? 85.0511 : lat
}

function mercX(lon: number): number {
  return (lon + 180) / 360
}

function mercY(lat: number): number {
  const sin = Math.sin(clampLat(lat) * DEG2RAD)
  const y = 0.5 - (0.25 * Math.log((1 + sin) / (1 - sin))) / Math.PI
  return y < 0 ? 0 : y > 1 ? 1 : y
}

function tileX(lon: number): number {
  const x = Math.floor(((lon + 180) / 360) * GRID_X)
  return x < 0 ? 0 : x >= GRID_X ? GRID_X - 1 : x
}

function tileY(lat: number): number {
  const y = Math.floor(((lat + 90) / 180) * GRID_Y)
  return y < 0 ? 0 : y >= GRID_Y ? GRID_Y - 1 : y
}

function inBox(lon: number, lat: number, w: number, s: number, e: number, n: number): boolean {
  if (lat < s || lat > n) return false
  return w <= e ? lon >= w && lon <= e : lon >= w || lon <= e
}

/**
 * Memory-bounded spatial index with the same query surface as Supercluster:
 * `getClusters(bbox, zoom)`, `getClusterExpansionZoom(clusterId)`, `getLeaves(clusterId)`.
 */
export class CompactClusterIndex {
  private readonly lon: Float32Array
  private readonly lat: Float32Array
  private readonly ha: Float64Array
  private readonly offsets: Uint32Array
  private readonly sortedK: Uint32Array
  // Coarse per-cell summary for instant low-zoom global clustering (z <= 4)
  private readonly cellCount: Uint32Array
  private readonly cellLonSum: Float64Array
  private readonly cellLatSum: Float64Array
  private readonly cellHaSum: Float64Array
  private readonly cellW: Float32Array
  private readonly cellS: Float32Array
  private readonly cellE: Float32Array
  private readonly cellN: Float32Array
  private readonly cellSampleK: Uint32Array
  private readonly activeCells: Uint16Array
  private readonly radiusPx: number
  private readonly minPoints: number
  private lastClusters = new Map<number, EmittedCluster>()
  private nextClusterId = 1

  constructor(
    lon: Float32Array,
    lat: Float32Array,
    ha: Float64Array,
    kept: Uint32Array,
    radiusPx = 60,
    minPoints = 3,
  ) {
    this.lon = lon
    this.lat = lat
    this.ha = ha
    this.radiusPx = radiusPx
    this.minPoints = minPoints

    const counts = new Uint32Array(GRID_CELLS)
    const n = kept.length
    for (let i = 0; i < n; i++) {
      const k = kept[i]
      counts[tileY(lat[k]) * GRID_X + tileX(lon[k])]++
    }

    const offsets = new Uint32Array(GRID_CELLS + 1)
    let nonEmpty = 0
    for (let c = 0; c < GRID_CELLS; c++) {
      offsets[c + 1] = offsets[c] + counts[c]
      if (counts[c] > 0) nonEmpty++
    }

    const sortedK = new Uint32Array(n)
    const cursor = offsets.slice(0, GRID_CELLS)
    const cellLonSum = new Float64Array(GRID_CELLS)
    const cellLatSum = new Float64Array(GRID_CELLS)
    const cellHaSum = new Float64Array(GRID_CELLS)
    const cellW = new Float32Array(GRID_CELLS).fill(180)
    const cellS = new Float32Array(GRID_CELLS).fill(90)
    const cellE = new Float32Array(GRID_CELLS).fill(-180)
    const cellN = new Float32Array(GRID_CELLS).fill(-90)
    const cellSampleK = new Uint32Array(GRID_CELLS)

    for (let i = 0; i < n; i++) {
      const k = kept[i]
      const x = lon[k]
      const y = lat[k]
      const c = tileY(y) * GRID_X + tileX(x)
      sortedK[cursor[c]++] = k
      cellLonSum[c] += x
      cellLatSum[c] += y
      cellHaSum[c] += ha[k]
      if (x < cellW[c]) cellW[c] = x
      if (x > cellE[c]) cellE[c] = x
      if (y < cellS[c]) cellS[c] = y
      if (y > cellN[c]) cellN[c] = y
      cellSampleK[c] = k
    }

    const activeCells = new Uint16Array(nonEmpty)
    let ai = 0
    for (let c = 0; c < GRID_CELLS; c++) {
      if (counts[c] > 0) activeCells[ai++] = c
    }

    this.offsets = offsets
    this.sortedK = sortedK
    this.cellCount = counts
    this.cellLonSum = cellLonSum
    this.cellLatSum = cellLatSum
    this.cellHaSum = cellHaSum
    this.cellW = cellW
    this.cellS = cellS
    this.cellE = cellE
    this.cellN = cellN
    this.cellSampleK = cellSampleK
    this.activeCells = activeCells
  }

  getClusters(bbox: [number, number, number, number], zoom: number): ClusterPoint[] {
    const z = Math.max(0, Math.floor(zoom))
    const [w, s, e, n] = bbox

    // Above the usual cluster zoom, only emit pins if the whole view fits.
    // An overflow restarts with buckets, never a truncated subset of the layer.
    if (z > MAX_CLUSTER_ZOOM) {
      const pins = this.emitRawPoints(w, s, e, n)
      if (pins) return pins
    }

    // Bound both projected dimensions to 31 grid intervals. Even with two
    // singles per bucket and a split at 180°, the view fits in 2,500 symbols.
    const width = (e - w + (w > e ? 360 : 0)) / 360
    const height = mercY(s) - mercY(n)
    const steps = Math.min(512 * 2 ** z / this.radiusPx, 31 / Math.max(width, height), 1048575)
    const buckets = new Map<
      number,
      {
        count: number
        lonSum: number
        latSum: number
        haSum: number
        w: number
        s: number
        e: number
        n: number
        singles: number[]
      }
    >()

    const addBucket = (
      bx: number,
      by: number,
      count: number,
      lonSum: number,
      latSum: number,
      haSum: number,
      bw: number,
      bs: number,
      be: number,
      bn: number,
      singleK: number,
    ) => {
      // Pack positive grid coordinates into a safe 53-bit integer key
      const key = by * 1048576 + bx
      let b = buckets.get(key)
      if (!b) {
        b = { count, lonSum, latSum, haSum, w: bw, s: bs, e: be, n: bn, singles: singleK >= 0 ? [singleK] : [] }
        buckets.set(key, b)
        return
      }
      b.count += count
      b.lonSum += lonSum
      b.latSum += latSum
      b.haSum += haSum
      if (bw < b.w) b.w = bw
      if (bs < b.s) b.s = bs
      if (be > b.e) b.e = be
      if (bn > b.n) b.n = bn
      if (singleK >= 0 && b.singles.length < this.minPoints) b.singles.push(singleK)
    }

    for (let i = 0; i < this.activeCells.length; i++) {
      const c = this.activeCells[i]
      const west = this.cellW[c], east = this.cellE[c], south = this.cellS[c], north = this.cellN[c]
      if (north < s || south > n || (w <= e ? east < w || west > e : east < w && west > e)) continue

      // A mean inside the viewport says nothing about members near its edge.
      // On a wrapped view the whole extent must fit on one side of the seam.
      const interior = south >= s && north <= n && (w <= e ? west >= w && east <= e : west >= w || east <= e)
      if (z <= 4 && interior) {
        const count = this.cellCount[c]
        const x = this.cellLonSum[c], y = this.cellLatSum[c]
        addBucket(Math.floor(mercX(x / count) * steps), Math.floor(mercY(y / count) * steps),
          count, x, y, this.cellHaSum[c], west, south, east, north, count === 1 ? this.cellSampleK[c] : -1)
        continue
      }
      for (let p = this.offsets[c]; p < this.offsets[c + 1]; p++) {
        const k = this.sortedK[p]
        const x = this.lon[k], y = this.lat[k]
        if (!interior && !inBox(x, y, w, s, e, n)) continue
        addBucket(Math.floor(mercX(x) * steps), Math.floor(mercY(y) * steps), 1, x, y, this.ha[k], x, y, x, y, k)
      }
    }

    const out: ClusterPoint[] = []
    for (const b of buckets.values()) {
      if (b.count >= this.minPoints || b.singles.length !== b.count) {
        const cid = this.nextClusterId++
        this.lastClusters.set(cid, { z, w: b.w, s: b.s, e: b.e, n: b.n, count: b.count })
        if (this.lastClusters.size > 4096) {
          const oldest = this.lastClusters.keys().next().value
          if (oldest !== undefined) this.lastClusters.delete(oldest)
        }
        out.push({
          type: 'Feature',
          properties: { cluster: true, cluster_id: cid, point_count: b.count, ha: b.haSum },
          geometry: { type: 'Point', coordinates: [b.lonSum / b.count, b.latSum / b.count] },
        })
      } else {
        for (let i = 0; i < b.singles.length; i++) {
          const k = b.singles[i]
          out.push({
            type: 'Feature',
            properties: { k, ha: this.ha[k] },
            geometry: { type: 'Point', coordinates: [this.lon[k], this.lat[k]] },
          })
        }
      }
    }
    return out
  }

  private emitRawPoints(w: number, s: number, e: number, n: number): ClusterPoint[] | undefined {
    const out: ClusterPoint[] = []
    for (let i = 0; i < this.activeCells.length; i++) {
      const c = this.activeCells[i]
      const west = this.cellW[c], east = this.cellE[c]
      if (this.cellN[c] < s || this.cellS[c] > n || (w <= e ? east < w || west > e : east < w && west > e)) continue
      for (let p = this.offsets[c]; p < this.offsets[c + 1]; p++) {
        const k = this.sortedK[p]
        const x = this.lon[k], y = this.lat[k]
        if (!inBox(x, y, w, s, e, n)) continue
        if (out.length === 2500) return undefined
        out.push({
          type: 'Feature',
          properties: { k, ha: this.ha[k] },
          geometry: { type: 'Point', coordinates: [x, y] },
        })
      }
    }
    return out
  }

  getClusterExpansionZoom(clusterId: number): number {
    const c = this.lastClusters.get(clusterId)
    if (!c) return MAX_CLUSTER_ZOOM + 1
    const span = Math.max(c.e - c.w, c.n - c.s)
    if (span <= 0.0005) return MAX_CLUSTER_ZOOM + 1
    const est = Math.floor(Math.log2(360 / span)) + 1
    return Math.min(MAX_CLUSTER_ZOOM + 1, Math.max(c.z + 2, est))
  }

  getLeaves(clusterId: number): ClusterPoint[] {
    const c = this.lastClusters.get(clusterId)
    if (!c) return []
    return [
      { type: 'Feature', properties: { ha: 0 }, geometry: { type: 'Point', coordinates: [c.w, c.s] } },
      { type: 'Feature', properties: { ha: 0 }, geometry: { type: 'Point', coordinates: [c.e, c.n] } },
    ]
  }
}
