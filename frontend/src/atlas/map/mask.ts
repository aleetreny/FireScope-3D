// Extents painted in the browser as bitmaps draped on the terrain.
// · Hourly GOFER-Combined reconstructions: a 512 × 512 north-up bitmap over the record's box starts
//   empty; each hour toggles the listed row-major cells (XOR).
// · Daily GlobFire chronologies: every MODIS cell carries its MCD64A1 burn day; cells without a
//   compatible or with conflicting dates stay outside the chronology.
// Nothing is interpolated: each step is exactly the published hour or burn day.
import type { Box, GoferStep, Point } from '../data'
import { RAMP } from './engine'
import { gridField, type Field } from './firefx'
import { cellRings } from './cellRings'

export interface Mask {
  size: number
  box: Box
  steps: GoferStep[]
  changes: Uint32Array
  /** first change of each hour in `changes` */
  offsets: Uint32Array
  /** centre of the cells that joined at each hour (or the previous centre) */
  anchors: (Point | undefined)[]
  /** direction (° from north) from the extent of the previous hour to the cells that joined, or null */
  bearings: (number | null)[]
  /** box of every cell ever mapped */
  extent: Box
  /** hour colour along the time ramp, rgb triplets */
  lut: Uint8Array
}

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))
function rampAt(f: number) {
  for (let i = 1; i < RAMP.length; i++) {
    const [p1, c1] = RAMP[i]
    const [p0, c0] = RAMP[i - 1]
    if (f <= p1) {
      const t = (f - p0) / (p1 - p0 || 1)
      const a = hex(c0),
        b = hex(c1)
      return a.map((v, j) => Math.round(v + (b[j] - v) * t))
    }
  }
  return hex(RAMP[RAMP.length - 1][1])
}

/** Check the change lists against the published cell counts and index them by hour. */
export function buildMask(steps: GoferStep[], changes: Uint32Array, box: Box, size: number): Mask {
  const total = steps.reduce((a, s) => a + (s.count | 0), 0)
  if (total !== changes.length) throw Error('Hourly changes do not match the published counts')
  const offsets = new Uint32Array(steps.length + 1)
  const on = new Uint8Array(size * size)
  const anchors: (Point | undefined)[] = []
  const [w, s, e, n] = box
  const lonOf = (x: number) => w + ((x + 0.5) / size) * (e - w),
    latOf = (y: number) => n - ((y + 0.5) / size) * (n - s)
  const bearings: (number | null)[] = []
  const kx = Math.cos((((s + n) / 2) * Math.PI) / 180) * ((e - w) / (n - s))
  let cells = 0,
    o = 0,
    tx = 0,
    ty = 0,
    x0 = size,
    y0 = size,
    x1 = -1,
    y1 = -1,
    prev: Point | undefined
  for (let k = 0; k < steps.length; k++) {
    offsets[k] = o
    const cx = cells ? tx / cells : NaN,
      cy = cells ? ty / cells : NaN
    let sx = 0,
      sy = 0,
      added = 0
    for (let j = 0; j < steps[k].count; j++, o++) {
      const i = changes[o]
      if (i >= size * size) throw Error('A change falls outside the reconstruction grid')
      const x = i % size,
        y = Math.floor(i / size)
      on[i] ^= 1
      if (on[i]) {
        cells++
        tx += x
        ty += y
        sx += x
        sy += y
        added++
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
      } else {
        cells--
        tx -= x
        ty -= y
      }
    }
    if (cells !== steps[k].cells) throw Error('Decoded extent differs from the published cell count at hour ' + (k + 1))
    if (added) prev = [lonOf(sx / added), latOf(sy / added)]
    anchors.push(prev)
    // grid y grows southwards; bearings are clockwise from north
    const dx = (sx / added - cx) * kx,
      dy = cy - sy / added
    bearings.push(added && Number.isFinite(cx) && Math.hypot(dx, dy) > 0.5 ? ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 : null)
  }
  const extent: Box = x1 >= 0 ? [lonOf(x0 - 0.5), latOf(y1 + 0.5), lonOf(x1 + 0.5), latOf(y0 - 0.5)] : box
  offsets[steps.length] = o
  const t0 = Date.parse(steps[0].time),
    t1 = Date.parse(steps[steps.length - 1].time)
  const lut = new Uint8Array(steps.length * 3)
  steps.forEach((st, k) => {
    const f = t1 > t0 ? (Date.parse(st.time) - t0) / (t1 - t0) : k / Math.max(1, steps.length - 1)
    lut.set(rampAt(f), k * 3)
  })
  return { size, box, steps, changes, offsets, anchors, bearings, extent, lut }
}

export interface DrawOptions {
  edge: boolean
  flare: boolean
  undated?: boolean
}
/** A bitmap extent, step by step, georeferenced by `box`. */
export interface Painter {
  readonly canvas: HTMLCanvasElement
  readonly box: Box
  readonly extent: Box
  readonly anchors: (Point | undefined)[]
  readonly bearings: (number | null)[]
  draw(k: number, opts: DrawOptions): void
  /** Locator and camera only, computed from the visible step on demand. */
  inspectionRings(k: number): Point[][]
  /** step at which the cell under a point joined the extent shown at the current step, or null */
  stepAt(lon: number, lat: number): number | null
  /** the extent at step `k` for the illustrated fire; `rec[i]` is the recency (0–1) of step i */
  field(k: number, rec: ArrayLike<number>): Field
}

/** Draws the extent of one hour into a canvas: colour by the hour each cell joined, a pale
 * edge on the current outline and a flare on the cells that joined in the current hour. */
export class MaskPainter implements Painter {
  readonly canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private img: ImageData
  private on: Uint8Array
  private since: Int32Array
  private k = -1
  readonly mask: Mask
  readonly box: Box
  readonly extent: Box
  readonly anchors: (Point | undefined)[]
  readonly bearings: (number | null)[]
  constructor(mask: Mask) {
    this.mask = mask
    this.box = mask.box
    this.extent = mask.extent
    this.anchors = mask.anchors
    this.bearings = mask.bearings
    const size = mask.size
    this.canvas = document.createElement('canvas')
    this.canvas.width = this.canvas.height = size
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: false })!
    this.img = this.ctx.createImageData(size, size)
    this.on = new Uint8Array(size * size)
    this.since = new Int32Array(size * size).fill(-1)
  }
  private advance(k: number) {
    const { changes, offsets } = this.mask
    if (k < this.k) {
      this.on.fill(0)
      this.since.fill(-1)
      this.k = -1
    }
    for (let h = this.k + 1; h <= k; h++)
      for (let o = offsets[h]; o < offsets[h + 1]; o++) {
        const i = changes[o]
        this.on[i] ^= 1
        this.since[i] = this.on[i] ? h : -1
      }
    this.k = k
  }
  /** Cell state at a point: the hour it joined the extent, or null. */
  stepAt(lon: number, lat: number): number | null {
    const [w, s, e, n] = this.mask.box
    const size = this.mask.size
    const x = Math.floor(((lon - w) / (e - w)) * size),
      y = Math.floor(((n - lat) / (n - s)) * size)
    if (x < 0 || y < 0 || x >= size || y >= size) return null
    const i = y * size + x
    return this.on[i] ? this.since[i] : null
  }
  field(k: number, rec: ArrayLike<number>): Field {
    this.advance(k)
    const { on, since } = this
    return gridField(this.mask.size, this.mask.size, this.mask.box, k, rec, (i) => (on[i] ? since[i] : -1))
  }
  inspectionRings(k: number) {
    const { size, offsets, changes, box } = this.mask
    // Independent snapshot. Do not move the replay cursor during React render.
    const on = new Uint8Array(size * size)
    for (let i = 0; i < offsets[k + 1]; i++) on[changes[i]] ^= 1
    return cellRings(size, size, box, i => !!on[i])
  }
  draw(k: number, opts: DrawOptions) {
    this.advance(k)
    const size = this.mask.size
    const { lut } = this.mask
    const d = this.img.data
    const on = this.on,
      since = this.since
    d.fill(0)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const i = y * size + x
        if (!on[i]) continue
        const p = i * 4,
          h = since[i]
        let r = lut[h * 3],
          g = lut[h * 3 + 1],
          b = lut[h * 3 + 2]
        if (opts.flare && h === k) {
          r = 255
          g = 236
          b = 168
        } else if (opts.edge && (x === 0 || y === 0 || x === size - 1 || y === size - 1 || !on[i - 1] || !on[i + 1] || !on[i - size] || !on[i + size])) {
          r = 255
          g = 214
          b = 150
        }
        d[p] = r
        d[p + 1] = g
        d[p + 2] = b
        d[p + 3] = 255
      }
    this.ctx.putImageData(this.img, 0, 0)
  }
}

/** Daily burn chronology of one GlobFire event: MODIS sinusoidal cells (1/240°) rasterised once
 * into a north-up canvas, each pixel holding the earliest burn day of the cells covering it. */
export class DayPainter implements Painter {
  readonly canvas: HTMLCanvasElement
  readonly box: Box
  readonly extent: Box
  readonly anchors: (Point | undefined)[] = []
  readonly bearings: (number | null)[] = []
  /** cells per observed day, and cells outside the chronology */
  readonly counts: number[]
  readonly conflicting: number
  readonly unobserved: number
  private ctx: CanvasRenderingContext2D
  private img: ImageData
  private pix: Int16Array
  private lut: Uint8Array
  private w: number
  private h: number
  private k = 0
  constructor(xy: Int32Array, d: Uint8Array, codes: number[], anchor: number) {
    // Keep a single local image even for a footprint that crosses the date line.
    const wrap = (x: number, c: number) => 360 * Math.round((anchor - (x + 0.5) / (240 * c)) / 360)
    const n = d.length
    const cos = (y: number) => Math.cos((((y + 0.5) / 240) * Math.PI) / 180)
    let W = Infinity,
      E = -Infinity,
      S = Infinity,
      N = -Infinity
    for (let j = 0; j < n; j++) {
      const x = xy[2 * j],
        y = xy[2 * j + 1],
        c = cos(y)
      const shift = wrap(x, c)
      W = Math.min(W, x / (240 * c) + shift)
      E = Math.max(E, (x + 1) / (240 * c) + shift)
      S = Math.min(S, y / 240)
      N = Math.max(N, (y + 1) / 240)
    }
    this.box = this.extent = [W, S, E, N]
    const midCos = Math.cos((((S + N) / 2) * Math.PI) / 180)
    const across = (E - W) * 240 * midCos,
      down = (N - S) * 240
    // up to 8 pixels per cell for small events, at most 2048 pixels a side for the largest
    const per = Math.max(0.25, Math.min(8, 2048 / Math.max(across, down)))
    const w = (this.w = Math.max(1, Math.round(across * per))),
      h = (this.h = Math.max(1, Math.round(down * per)))
    this.canvas = document.createElement('canvas')
    this.canvas.width = w
    this.canvas.height = h
    this.ctx = this.canvas.getContext('2d')!
    this.img = this.ctx.createImageData(w, h)
    const index = new Map(codes.map((c, i) => [c, i]))
    const pix = (this.pix = new Int16Array(w * h).fill(-1))
    const counts = (this.counts = codes.map(() => 0))
    const sx = codes.map(() => 0),
      sy = codes.map(() => 0)
    let conflicting = 0,
      unobserved = 0
    for (let j = 0; j < n; j++) {
      const x = xy[2 * j],
        y = xy[2 * j + 1],
        c = cos(y)
      const shift = wrap(x, c)
      const code = d[j]
      const s = code < 254 ? (index.get(code) ?? -2) : -2
      if (code === 254) conflicting++
      else if (code === 255) unobserved++
      if (s >= 0) {
        counts[s]++
        sx[s] += (x + 0.5) / (240 * c) + shift
        sy[s] += (y + 0.5) / 240
      }
      const x0 = Math.round(((x / (240 * c) + shift - W) / (E - W)) * w),
        x1 = Math.max(x0 + 1, Math.round((((x + 1) / (240 * c) + shift - W) / (E - W)) * w)),
        y0 = Math.round(((N - (y + 1) / 240) / (N - S)) * h),
        y1 = Math.max(y0 + 1, Math.round(((N - y / 240) / (N - S)) * h))
      for (let py = Math.max(0, y0); py < Math.min(h, y1); py++)
        for (let px = Math.max(0, x0); px < Math.min(w, x1); px++) {
          const i = py * w + px,
            cur = pix[i]
          if (s >= 0) pix[i] = cur < 0 ? s : Math.min(cur, s)
          else if (cur === -1) pix[i] = -2
        }
    }
    this.conflicting = conflicting
    this.unobserved = unobserved
    // label anchors and growth directions from cell centres
    let tx = 0,
      ty = 0,
      tn = 0
    codes.forEach((_, s) => {
      const ax = counts[s] ? sx[s] / counts[s] : NaN,
        ay = counts[s] ? sy[s] / counts[s] : NaN
      this.anchors.push(counts[s] ? [ax, ay] : this.anchors[s - 1])
      if (tn && counts[s]) {
        const dx = (ax - tx / tn) * Math.cos((ay * Math.PI) / 180),
          dy = ay - ty / tn
        this.bearings.push(Math.hypot(dx, dy) > 1e-4 ? ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 : null)
      } else this.bearings.push(null)
      tx += sx[s]
      ty += sy[s]
      tn += counts[s]
    })
    this.lut = new Uint8Array(codes.length * 3)
    const span = codes[codes.length - 1] - codes[0] || 1
    codes.forEach((c, s) => this.lut.set(rampAt((c - codes[0]) / span), s * 3))
  }
  stepAt(lon: number, lat: number): number | null {
    const [W, S, E, N] = this.box
    const x = Math.floor(((lon - W) / (E - W)) * this.w),
      y = Math.floor(((N - lat) / (N - S)) * this.h)
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null
    const v = this.pix[y * this.w + x]
    return v >= 0 && v <= this.k ? v : null
  }
  field(k: number, rec: ArrayLike<number>): Field {
    const pix = this.pix
    return gridField(this.w, this.h, this.box, k, rec, (i) => pix[i])
  }
  inspectionRings(k: number) {
    return cellRings(this.w, this.h, this.box, i => this.pix[i] >= 0 && this.pix[i] <= k)
  }
  draw(k: number, opts: DrawOptions) {
    this.k = k
    const { w, h, pix, lut } = this
    const d = this.img.data
    d.fill(0)
    const inside = (i: number) => {
      const v = pix[i]
      return v >= 0 && v <= k
    }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x,
          v = pix[i],
          p = i * 4
        if (v >= 0 && v <= k) {
          let r = lut[v * 3],
            g = lut[v * 3 + 1],
            b = lut[v * 3 + 2]
          if (opts.flare && v === k) {
            r = 255
            g = 236
            b = 168
          } else if (opts.edge && (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !inside(i - 1) || !inside(i + 1) || !inside(i - w) || !inside(i + w))) {
            r = 255
            g = 214
            b = 150
          }
          d[p] = r
          d[p + 1] = g
          d[p + 2] = b
          d[p + 3] = 255
        } else if (v === -2 && opts.undated) {
          d[p] = 98
          d[p + 1] = 204
          d[p + 2] = 228
          d[p + 3] = 150
        }
      }
    this.ctx.putImageData(this.img, 0, 0)
  }
}
