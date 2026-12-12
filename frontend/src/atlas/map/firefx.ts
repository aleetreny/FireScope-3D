// Illustrated fire: an expressive rendering of a mapped burn on the 3D terrain, inspired by the original
// replays. Everything it draws comes from the burned extent at the current step and never from a later one:
// · on the ground, drawn into the terrain tiles so it follows every slope: a char that darkens the ground while
//   its texture stays visible, a thin luminous contour, and glow, sparks and embers on the newest growth;
// · above the ground, sharing the map's depth so ridges hide what is behind them: flame tongues standing on the
//   relief along the newest edge, embers lifting from it and a soft heat glow.
// It is an illustration. Flame height, flicker, glow and embers are not observations: no intensity, rate or
// direction of spread, smoke or timing is drawn beyond the mapped extent of the step.
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type CustomTerrainRenderInput, type Map as MLMap } from 'maplibre-gl'
import type { Box, Point } from '../data'

/** A north-up raster of one step. R: burned by this step, B: recency of the step that first mapped each place (255
 * this step, fading to 0 over a few hours or a day, never from a later step); A: distance to the active edge in quarter
 * cells, 255 beyond 63 cells or where there is none; G: recency of that nearest active edge. The active edge is the
 * outline of what was mapped within the recency window (the whole outline for a single perimeter).
 * Its rows are spread linearly in Web Mercator over `box`. */
export interface Field {
  data: Uint8Array
  w: number
  h: number
  box: Box
  /** one perimeter without a dated sequence: the whole outline is drawn alike */
  single: boolean
}

const mercX = (lon: number) => (lon + 180) / 360
const mercY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 360)) / Math.PI) / 2
/** metres along the ground per Web Mercator unit at a latitude */
const metersPerUnit = (lat: number) => 40075016.686 * Math.cos((lat * Math.PI) / 180)

/** Pad a lon/lat box by a share of its size, so glow around the edge is not cut. */
export function padBox([w, s, e, n]: Box, share = 0.08): Box {
  const dx = (e - w) * share,
    dy = (n - s) * share
  return [w - dx, s - dy, e + dx, n + dy]
}

/** Rasterises dated outlines (cumulative maps, even-odd rings) into fields, one step at a time. */
export class RingsField {
  private paths: Path2D[] = []
  private canvas: HTMLCanvasElement
  private g: CanvasRenderingContext2D
  readonly w: number
  readonly h: number
  readonly box: Box
  private steps: Point[][][]
  constructor(steps: Point[][][], box: Box, maxPx: number) {
    this.steps = steps
    this.box = box
    const [w0, s0, e0, n0] = box
    const X0 = mercX(w0),
      X1 = mercX(e0),
      Y0 = mercY(n0),
      Y1 = mercY(s0)
    const aspect = (X1 - X0) / Math.max(1e-12, Y1 - Y0)
    this.w = Math.max(16, Math.round(aspect >= 1 ? maxPx : maxPx * aspect))
    this.h = Math.max(16, Math.round(aspect >= 1 ? maxPx / aspect : maxPx))
    this.canvas = document.createElement('canvas')
    this.canvas.width = this.w
    this.canvas.height = this.h
    this.g = this.canvas.getContext('2d', { willReadFrequently: true })!
    const sx = this.w / (X1 - X0),
      sy = this.h / (Y1 - Y0)
    this.paths = steps.map((rings) => {
      const p = new Path2D()
      for (const ring of rings) {
        ring.forEach(([lon, lat], i) => {
          const x = (mercX(lon) - X0) * sx,
            y = (mercY(lat) - Y0) * sy
          if (i) p.lineTo(x, y)
          else p.moveTo(x, y)
        })
        p.closePath()
      }
      return p
    })
  }
  /** The field at step `k`; `rec[i]` is the recency (0–1) of step i. */
  at(k: number, rec: ArrayLike<number>, single: boolean): Field | null {
    if (k < 0 || k >= this.steps.length) return null
    const { g, w, h } = this
    const out = new Uint8Array(w * h * 4)
    const read = (channel: number, from: 0 | 3) => {
      const px = g.getImageData(0, 0, w, h).data
      for (let i = 0, p = 0; i < w * h; i++, p += 4) out[p + channel] = px[p + from]
    }
    g.globalCompositeOperation = 'source-over'
    // R: everything mapped up to this step (the scientific scar shows the same union)
    g.clearRect(0, 0, w, h)
    g.fillStyle = '#fff'
    for (let i = 0; i <= k; i++) g.fill(this.paths[i], 'evenodd')
    read(0, 3)
    // B: recency of the first step that mapped each place (newest painted first, older ones over it)
    g.globalCompositeOperation = 'source-over'
    g.fillStyle = '#000'
    g.fillRect(0, 0, w, h)
    for (let i = k; i >= 0; i--) {
      const v = Math.round(255 * Math.max(0, Math.min(1, rec[i] ?? 0)))
      g.fillStyle = `rgb(${v},${v},${v})`
      g.fill(this.paths[i], 'evenodd')
    }
    read(2, 0)
    activeDistance(out, w, h, single)
    return { data: out, w, h, box: this.box, single }
  }
}

/** A field from a gridded extent (hourly reconstructions, daily chronologies): `stepOf(i)` is the step at which
 * cell i joined the extent shown at step `k`, or -1. The grid is padded so the glow around it is not cut. */
export function gridField(w: number, h: number, box: Box, k: number, rec: ArrayLike<number>, stepOf: (i: number) => number): Field {
  const pad = Math.max(6, Math.round(Math.max(w, h) * 0.06))
  const W = w + 2 * pad,
    H = h + 2 * pad
  const out = new Uint8Array(W * H * 4)
  const lut = new Uint8Array(k + 1)
  for (let i = 0; i <= k; i++) lut[i] = Math.round(255 * Math.max(0, Math.min(1, rec[i] ?? 0)))
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const s = stepOf(y * w + x)
      if (s < 0 || s > k) continue
      const p = ((y + pad) * W + x + pad) * 4
      out[p] = 255
      out[p + 2] = lut[s]
    }
  activeDistance(out, W, H, false)
  const [bw, bs, be, bn] = box
  const dx = ((be - bw) / w) * pad,
    dy = ((bn - bs) / h) * pad
  return { data: out, w: W, h: H, box: [bw - dx, bs - dy, be + dx, bn + dy], single: false }
}

/** Whether cell i (at x, y) is on the outline of the burned extent. */
const onEdge = (d: Uint8Array, w: number, h: number, i: number, x: number, y: number) =>
  d[i * 4] > 127 && (x === 0 || y === 0 || x === w - 1 || y === h - 1 || d[(i - 1) * 4] <= 127 || d[(i + 1) * 4] <= 127 || d[(i - w) * 4] <= 127 || d[(i + w) * 4] <= 127)

/** Fills A with the chamfer distance to the active edge and G with that edge's recency: outline cells mapped within
 * the recency window (every outline cell for a single perimeter). */
function activeDistance(out: Uint8Array, w: number, h: number, single: boolean) {
  const INF = 1e9,
    S2 = Math.SQRT2
  const d = new Float32Array(w * h).fill(INF)
  const r = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const rec = single ? 255 : out[i * 4 + 2]
      if (rec > 0 && onEdge(out, w, h, i, x, y)) {
        d[i] = 0
        r[i] = rec
      }
    }
  // nearest seed by chamfer distance; a slightly farther, more recent edge wins over an older one
  const relax = (i: number, j: number, step: number) => {
    const v = d[j] + step - (r[j] - r[i]) / 2048
    if (v < d[i]) {
      d[i] = d[j] + step
      r[i] = r[j]
    }
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (x > 0) relax(i, i - 1, 1)
      if (y > 0) {
        relax(i, i - w, 1)
        if (x > 0) relax(i, i - w - 1, S2)
        if (x < w - 1) relax(i, i - w + 1, S2)
      }
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      if (x < w - 1) relax(i, i + 1, 1)
      if (y < h - 1) {
        relax(i, i + w, 1)
        if (x < w - 1) relax(i, i + w + 1, S2)
        if (x > 0) relax(i, i + w - 1, S2)
      }
      const far = d[i] >= 63.75
      out[i * 4 + 3] = far ? 255 : Math.round(d[i] * 4)
      out[i * 4 + 1] = far ? 0 : r[i]
    }
}

// ------------------------------------------------------------------------------------------------ shaders
const NOISE = /* glsl */ `
float fxHash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float fxNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(fxHash(i), fxHash(i+vec2(1,0)), f.x), mix(fxHash(i+vec2(0,1)), fxHash(i+vec2(1,1)), f.x), f.y); }
float fxFbm(vec2 p){ float a=.5, s=0.; for(int i=0;i<4;i++){ s+=a*fxNoise(p); p*=2.03; a*=.5; } return s; }
`

// the ground: a quad over the field, in a terrain tile (clip space of the tile) or projected when terrain is off
const DRAPE_TILE_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec2 a_uv;
uniform vec4 u_quad;   // box corners in the tile's clip space: west, north, east, south
uniform vec2 u_size;   // box size in metres
out vec2 v_uv; out vec2 v_m;
void main() {
  v_uv = a_uv; v_m = a_uv * u_size;
  gl_Position = vec4(mix(u_quad.x, u_quad.z, a_uv.x), mix(u_quad.y, u_quad.w, a_uv.y), 0.0, 1.0);
}`
const drapeProjVS = (prelude: string, define: string) => /* glsl */ `#version 300 es
${prelude}
${define}
layout(location = 0) in vec2 a_uv;
uniform vec4 u_quad;   // box corners in units of the reference tile
uniform vec2 u_size;
out vec2 v_uv; out vec2 v_m;
void main() {
  v_uv = a_uv; v_m = a_uv * u_size;
  gl_Position = projectTile(vec2(mix(u_quad.x, u_quad.z, a_uv.x), mix(u_quad.y, u_quad.w, a_uv.y)));
}`
const DRAPE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_field;
uniform vec2 u_texel;
uniform float u_time, u_char, u_glow, u_single, u_scale, u_pass, u_scar, u_front, u_band;
in vec2 v_uv; in vec2 v_m;
out vec4 fragColor;
${NOISE}
// fades a pattern of frequency f (per noise unit) before it falls under a pixel
float keep(float px, float f) { return 1.0 - smoothstep(0.3, 0.75, px * f); }
void main() {
  vec2 q = v_m / u_scale;
  float px = length(fwidth(q));
  // organic edges: the field is read through a warp of under one cell (the extent itself is unchanged)
  vec2 uv = v_uv + (vec2(fxFbm(q * 1.3), fxFbm(q * 1.3 + 17.3)) - 0.5) * u_texel * 1.4;
  vec4 f = texture(u_field, uv);
  float burned = smoothstep(0.35, 0.65, f.r);
  float D = f.a * 63.75;   // cells to the active edge
  float heat = f.g;        // its recency: 1 for this step, fading over the window
  if (u_pass < 0.5) {
    // char: a multiplying tint, so the photo's own texture (tracks, rock, gullies, crowns) stays visible
    if (burned < 0.002 || u_scar < 0.5) discard;
    // slightly cool greys, so a warm photo turns to charcoal rather than brown; patchy ash, fine grain up close
    float n = mix(0.5, fxFbm(q * 1.9), keep(px, 1.2));
    float grain = mix(1.0, 0.85 + 0.25 * fxNoise(q * 11.0), keep(px, 11.0));
    vec3 ash = mix(vec3(0.15, 0.155, 0.17), vec3(0.36, 0.36, 0.39), smoothstep(0.25, 0.85, n)) * grain;
    // freshly burned ground behind the active edge keeps a faint warmth
    ash = mix(ash, vec3(0.42, 0.22, 0.13), exp(-D / (u_band * 2.5)) * heat * (1.0 - u_single) * 0.45);
    fragColor = vec4(mix(vec3(1.0), ash, burned * u_char), 1.0);
    return;
  }
  // light: added to the ground
  float t = u_time;
  float fl = clamp(2.0 * fxNoise(q * 1.1 + vec2(0.0, -t * 0.8)) * fxNoise(q * 3.3 + vec2(t * 0.55, 0.0)), 0.0, 1.2);
  float edgeNoise = smoothstep(0.24, 0.73, fxNoise(q * 0.28));
  float act = exp(-D / (u_band * mix(1.0, 0.66, u_single))) * heat * mix(1.0, 0.24 + 0.76 * edgeNoise, u_single);          // 1 on this step's edge, fading inside, outside and with age
  // thin contour where the extent crosses one half, about a pixel wide at any zoom: dim on older edges
  float aa = max(fwidth(f.r), 1e-3);
  float line = 1.0 - smoothstep(0.6 * aa, 1.7 * aa, abs(f.r - 0.5));
  vec3 c = vec3(1.0, 0.80, 0.52) * line * (0.32 + 1.1 * act) * (0.8 + 0.35 * fl) * u_scar;
  // the burning band: granular and flickering, white-gold at the edge, orange deeper in
  float sparkle = mix(1.0, 0.25 + 1.6 * fxNoise(q * 7.0 + vec2(t * 0.3, -t * 0.9)), keep(px, 7.0));
  float hot = burned * act * act;
  vec3 fire = mix(vec3(1.0, 0.30, 0.04), vec3(1.0, 0.80, 0.42), hot) * hot * sparkle * (0.45 + 0.85 * fl) * 1.3;
  // heat haze over unburned ground beside the active edge
  fire += vec3(1.0, 0.34, 0.06) * (1.0 - burned) * exp(-D / (u_band * 1.6)) * heat * mix(0.38, 0.12, u_single) * (0.6 + 0.6 * fl);
  // scattered embers on recently burned ground, a few more behind the active edge
  float emb = smoothstep(0.86, 0.98, fxNoise(q * 9.0 + vec2(t * 0.15, 0.0))) * smoothstep(0.4, 0.8, fxNoise(q * 1.7 - t * 0.05)) * keep(px, 9.0);
  fire += vec3(1.0, 0.42, 0.09) * emb * burned * f.b * (0.35 + 0.9 * heat * exp(-D / (u_band * 4.0)));
  // soft roll-off: light never clips to a flat patch
  vec3 col = c + fire * u_front;
  col = 1.0 - exp(-col * 1.25);
  fragColor = vec4(col * u_glow, 0.0);
}`

// above the ground: flames (0), embers (1) and heat glow (2), standing at the terrain's elevation
const particleVS = (prelude: string, define: string) => /* glsl */ `#version 300 es
${prelude}
${define}
layout(location = 0) in vec4 a_p;   // x, y in units of the reference tile, elevation (m, as drawn), seed
layout(location = 1) in vec2 a_k;   // kind, heat
uniform float u_time, u_h, u_unit, u_maxSize, u_dpr;
uniform vec2 u_view;
out float v_kind; out float v_seed; out float v_life; out float v_up; out float v_heat;
vec2 screen(vec4 c) { return c.xy / c.w * 0.5 * u_view; }
void main() {
  v_kind = a_k.x; v_seed = a_p.w; v_heat = a_k.y; v_life = 0.0; v_up = 0.0;
  gl_PointSize = 0.0;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (a_p.z < -1.0e5) return;
  float s = a_p.w;
  vec2 pos = a_p.xy;
  float z = a_p.z;
  float H = u_h * (0.55 + 0.9 * fract(s * 7.31)) * (0.6 + 0.4 * a_k.y);
  if (a_k.x < 0.5) {
    H *= 0.78 + 0.16 * sin(u_time * (4.0 + 3.0 * s) + s * 40.0) + 0.08 * sin(u_time * 11.0 + s * 9.0);
    vec4 b = projectTileFor3D(pos, z);
    vec4 t = projectTileFor3D(pos, z + H);
    vec4 e = projectTileFor3D(pos + vec2(H * u_unit, 0.0), z);
    if (b.w <= 0.0 || t.w <= 0.0) return;
    float vert = length(screen(t) - screen(b)), hor = length(screen(e) - screen(b));
    v_up = clamp(vert / max(hor, 1e-3), 0.0, 1.0);
    gl_PointSize = min(max(max(vert, hor * 0.8), 5.0 * u_dpr), u_maxSize);
    gl_Position = mix(b, t, 0.5 * v_up);
  } else if (a_k.x < 1.5) {
    float life = fract(u_time * (0.10 + 0.09 * s) + s * 13.7);
    float ang = s * 18.85;
    vec2 drift = (vec2(cos(ang), sin(ang)) * 0.8 * life + vec2(sin(u_time * 1.3 + s * 20.0), cos(u_time * 1.1 + s * 30.0)) * 0.1) * H * u_unit;
    vec4 c = projectTileFor3D(pos + drift, z + H * (0.15 + 3.0 * life));
    if (c.w <= 0.0) return;
    v_life = life;
    gl_Position = c;
    gl_PointSize = clamp((1.6 + 2.6 * fract(s * 3.7)) * u_dpr * (1.0 - life * 0.45), 1.0, 9.0 * u_dpr);
  } else {
    vec4 b = projectTileFor3D(pos, z + H * 0.35);
    vec4 e = projectTileFor3D(pos + vec2(H * u_unit, 0.0), z + H * 0.35);
    if (b.w <= 0.0) return;
    gl_Position = b;
    gl_PointSize = clamp(length(screen(e) - screen(b)) * 3.4, 10.0 * u_dpr, u_maxSize);
  }
}`
const PARTICLE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform float u_time, u_glow;
in float v_kind; in float v_seed; in float v_life; in float v_up; in float v_heat;
out vec4 fragColor;
void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0; uv.y = -uv.y;
  float r = length(uv);
  vec3 c; float a;
  if (v_kind < 0.5) {
    // a tongue with a wide base and a flickering tip when seen from the side; a round flare from above
    float wob = sin(uv.y * 5.0 + u_time * 9.0 + v_seed * 30.0) * 0.12 * (uv.y + 1.0);
    float w = mix(0.55, 0.07, clamp((uv.y + 1.0) * 0.5, 0.0, 1.0));
    float d = abs(uv.x + wob) / w;
    float tongue = smoothstep(1.0, 0.3, d) * smoothstep(1.0, 0.45, uv.y) * smoothstep(-1.0, -0.78, uv.y);
    float core = smoothstep(0.55, 0.0, d) * smoothstep(0.3, -0.8, uv.y);
    float flare = smoothstep(1.0, 0.0, r);
    a = mix(flare * flare, tongue, v_up);
    float hot = mix(smoothstep(0.55, 0.0, r), core, v_up);
    c = mix(vec3(0.86, 0.15, 0.02), vec3(1.0, 0.55, 0.12), smoothstep(0.9, 0.2, mix(r, d, v_up)));
    c = mix(c, vec3(1.0, 0.88, 0.58), hot * 0.8) * 0.95;
  } else if (v_kind < 1.5) {
    a = smoothstep(1.0, 0.15, r) * (1.0 - v_life) * smoothstep(0.0, 0.08, v_life);
    c = mix(vec3(1.0, 0.86, 0.48), vec3(1.0, 0.32, 0.05), v_life) * 1.45;
  } else {
    a = exp(-r * r * 4.0) * 0.13 * (0.8 + 0.2 * sin(u_time * 2.3 + v_seed * 17.0));
    c = vec3(1.0, 0.38, 0.07);
  }
  a *= 0.3 + 0.7 * v_heat;   // older edges of the window glow less
  if (a < 0.004) discard;
  fragColor = vec4(c * a * u_glow, 0.0);
}`

function compile(gl: WebGL2RenderingContext, vs: string, fs: string, attribs: string[]) {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error('Illustrated fire shader: ' + gl.getShaderInfoLog(s))
    return s
  }
  const p = gl.createProgram()!
  const v = sh(gl.VERTEX_SHADER, vs),
    f = sh(gl.FRAGMENT_SHADER, fs)
  gl.attachShader(p, v)
  gl.attachShader(p, f)
  attribs.forEach((a, i) => gl.bindAttribLocation(p, i, a))
  gl.linkProgram(p)
  gl.deleteShader(v)
  gl.deleteShader(f)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error('Illustrated fire program: ' + gl.getProgramInfoLog(p))
  const loc: Record<string, WebGLUniformLocation | null> = {}
  return { p, u: (name: string) => (name in loc ? loc[name] : (loc[name] = gl.getUniformLocation(p, name))) }
}
type Program = ReturnType<typeof compile>

/** MapLibre's projection uniforms for a shader built on its prelude. */
function projectionUniforms(gl: WebGL2RenderingContext, prog: Program, d: ReturnType<CustomRenderMethodInput['getProjectionData']>) {
  gl.uniformMatrix4fv(prog.u('u_projection_matrix'), false, d.mainMatrix as Float32Array)
  const fb = prog.u('u_projection_fallback_matrix')
  if (fb) gl.uniformMatrix4fv(fb, false, d.fallbackMatrix as Float32Array)
  const set4 = (name: string, v?: number[]) => {
    const l = prog.u(name)
    if (l && v) gl.uniform4f(l, v[0], v[1], v[2], v[3])
  }
  set4('u_projection_tile_mercator_coords', d.tileMercatorCoords)
  set4('u_projection_clipping_plane', d.clippingPlane)
  set4('u_projection_tile_origin', d.tileOrigin)
  const op = prog.u('u_projection_tile_origin_position')
  if (op && d.tileOriginPosition) gl.uniform2f(op, d.tileOriginPosition[0], d.tileOriginPosition[1])
  const tr = prog.u('u_projection_transition')
  if (tr) gl.uniform1f(tr, d.projectionTransition)
}

export interface FxStyle {
  /** strength of the char, 0–1 (the burned-area opacity) */
  char: number
  /** strength of the light, 0–1 */
  glow: number
  /** ground char and contour */
  scar: boolean
  /** glow, flames and embers on the newest growth */
  front: boolean
}

const REF_Z = 14
const EXTENT = 8192
const DRAPE = 'case-fx-ground'
const FLAMES = 'case-fx-flames'
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** The two custom layers of the illustrated fire and the state they share. */
export class FireFx {
  private map: MLMap
  private on = false
  private field: Field | null = null
  private fieldDirty = false
  private style: FxStyle = { char: 0.8, glow: 0.9, scar: true, front: true }
  /** mercator box of the field and the reference tile for 3D positions */
  private mbox = [0, 0, 0, 0]
  private ref = { x: 0, y: 0 }
  private sizeM = [1, 1]
  private scaleM = 10
  private heightM = 12
  private unit = 1
  private band = 4
  // particles: lon/lat for elevation lookups and the vertex data
  private pts: Float64Array = new Float64Array(0)
  private pdata: Float32Array = new Float32Array(0)
  private pcount = 0
  private pDirty = false
  private pTimer = 0
  private elevTimer = 0
  // animation
  private t0 = performance.now()
  private time = 0
  private frame = 0
  private lastBump = 0
  // gl
  private gl?: WebGL2RenderingContext
  private tex?: WebGLTexture
  private quad?: { vao: WebGLVertexArrayObject; buf: WebGLBuffer }
  private parts?: { vao: WebGLVertexArrayObject; buf: WebGLBuffer }
  private tileProg?: Program
  private projProgs = new Map<string, Program>()
  private partProgs = new Map<string, Program>()
  private maxPoint = 256
  private broken = false
  readonly drape: CustomLayerInterface & { terrainTileRevision: number }
  readonly flames: CustomLayerInterface

  constructor(map: MLMap) {
    this.map = map
    this.drape = {
      id: DRAPE,
      type: 'custom',
      renderingMode: '2d',
      terrainTileRevision: 0,
      onAdd: (_m, gl) => this.setup(gl),
      onRemove: () => this.teardown(),
      render: (gl, args) => this.renderGround(gl, args),
      renderToTerrainTile: (gl, args) => this.renderGroundTile(gl, args),
    }
    this.flames = {
      id: FLAMES,
      type: 'custom',
      renderingMode: '3d',
      render: (gl, args) => this.renderFlames(gl, args),
    }
    // particle heights follow the terrain as it loads or changes; the animation keeps the map from going idle,
    // so DEM tiles, terrain changes (exaggeration) and the end of each move ask for a fresh reading instead
    map.on('sourcedata', this.onSourceData)
    map.on('terrain', this.requestElevation)
    map.on('moveend', this.requestElevation)
    map.on('idle', this.requestElevation)
  }

  /** Turn the illustration on or off; its layers sit under `groundBefore` and `flamesBefore`. */
  enable(on: boolean, groundBefore?: string, flamesBefore?: string) {
    if (on === this.on) return
    this.on = on
    const map = this.map
    if (on) {
      if (!map.getLayer(DRAPE)) map.addLayer(this.drape, groundBefore && map.getLayer(groundBefore) ? groundBefore : undefined)
      if (!map.getLayer(FLAMES)) map.addLayer(this.flames, flamesBefore && map.getLayer(flamesBefore) ? flamesBefore : undefined)
      this.loop()
    } else {
      cancelAnimationFrame(this.frame)
      if (map.getLayer(FLAMES)) map.removeLayer(FLAMES)
      if (map.getLayer(DRAPE)) map.removeLayer(DRAPE)
    }
  }
  get enabled() {
    return this.on
  }

  setStyle(p: Partial<FxStyle>) {
    this.style = { ...this.style, ...p }
    this.bump()
  }

  /** The extent of the current step, or null. */
  setField(f: Field | null) {
    this.field = f
    this.fieldDirty = true
    if (f) {
      const [w, s, e, n] = f.box
      this.mbox = [mercX(w), mercY(n), mercX(e), mercY(s)]
      const lat = (s + n) / 2
      const mpu = metersPerUnit(lat)
      this.sizeM = [(this.mbox[2] - this.mbox[0]) * mpu, (this.mbox[3] - this.mbox[1]) * mpu]
      const span = Math.max(this.sizeM[0], this.sizeM[1])
      // noise cells follow the size of the burn; flames are a few tens of metres at most
      this.scaleM = Math.max(3, span / 90)
      const n2 = 2 ** REF_Z
      this.ref = { x: Math.floor(((this.mbox[0] + this.mbox[2]) / 2) * n2), y: Math.floor(((this.mbox[1] + this.mbox[3]) / 2) * n2) }
      this.unit = (n2 * EXTENT) / mpu
      this.heightM = Math.max(9, Math.min(55, span * 0.012))
      // the burning band: a few percent of the burn, at most 150 m, in cells of the field
      const cellM = this.sizeM[0] / f.w
      this.band = Math.max(1.5, Math.min(24, Math.min(150, span * 0.03) / cellM))
    }
    // particles follow, at most a few times a second while a replay plays
    if (!this.pTimer)
      this.pTimer = window.setTimeout(() => {
        this.pTimer = 0
        this.buildParticles()
      }, 90)
    this.bump()
  }

  destroy() {
    cancelAnimationFrame(this.frame)
    clearTimeout(this.pTimer)
    clearTimeout(this.elevTimer)
    this.map.off('sourcedata', this.onSourceData)
    this.map.off('terrain', this.requestElevation)
    this.map.off('moveend', this.requestElevation)
    this.map.off('idle', this.requestElevation)
  }

  // ---------------------------------------------------------------- timing
  private bump() {
    this.drape.terrainTileRevision++
    this.map.triggerRepaint()
  }
  private loop() {
    cancelAnimationFrame(this.frame)
    if (reduced()) {
      this.time = 1.7
      this.bump()
      return
    }
    const tick = (now: number) => {
      this.frame = requestAnimationFrame(tick)
      if (!this.field || document.hidden) return
      this.time = (now - this.t0) / 1000
      // the ground light is redrawn into the terrain tiles about 20 times a second, the flames every frame
      if (now - this.lastBump > 48) {
        this.lastBump = now
        this.drape.terrainTileRevision++
      }
      this.map.triggerRepaint()
    }
    this.frame = requestAnimationFrame(tick)
  }

  // ---------------------------------------------------------------- particles
  private buildParticles() {
    const f = this.field
    if (!f) {
      this.pcount = 0
      this.pDirty = true
      return
    }
    const { w, h, data: d, single } = f
    // the active edge (outline mapped within the recency window) and recently mapped ground
    const front: number[] = [],
      inner: number[] = []
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x
        if (d[i * 4] <= 127) continue
        const rec = single ? 255 : d[i * 4 + 2]
        if (rec > 0 && onEdge(d, w, h, i, x, y)) front.push(i)
        else if (!single && rec > 40) inner.push(i)
      }
    const coarse = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 640
    const cellM = this.sizeM[0] / w
    const H = this.heightM
    const nFlames = Math.min(coarse ? 360 : 900, Math.round((front.length * cellM) / (H * 0.55)))
    const nEmbers = single ? 0 : Math.min(coarse ? 260 : 700, Math.max(nFlames, Math.round(inner.length * 0.008)))
    const nGlow = Math.min(coarse ? 70 : 180, Math.ceil(nFlames / (single ? 14 : 5)))
    let seed = (w * 73856093) ^ (h * 19349663) ^ front.length
    const rnd = () => {
      seed |= 0
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const total = (front.length ? nFlames + nGlow : 0) + (front.length || inner.length ? nEmbers : 0)
    const pts = new Float64Array(total * 2)
    const out = new Float32Array(total * 6)
    const [X0, Y0, X1, Y1] = this.mbox
    const n2 = 2 ** REF_Z
    let n = 0
    const put = (cell: number, kind: number, heat: number) => {
      const x = cell % w,
        y = Math.floor(cell / w)
      const mx = X0 + ((x + rnd()) / w) * (X1 - X0),
        my = Y0 + ((y + rnd()) / h) * (Y1 - Y0)
      pts[n * 2] = mx
      pts[n * 2 + 1] = my
      const o = n * 6
      out[o] = (mx * n2 - this.ref.x) * EXTENT
      out[o + 1] = (my * n2 - this.ref.y) * EXTENT
      out[o + 2] = -1e6
      out[o + 3] = rnd()
      out[o + 4] = kind
      out[o + 5] = heat
      n++
    }
    // more flames where the edge is more recent: older parts of the window keep a few, smaller ones
    const pick = () => {
      let c = front[Math.floor(rnd() * front.length)]
      for (let t = 0; t < 4 && !single && rnd() * 255 > d[c * 4 + 2]; t++) c = front[Math.floor(rnd() * front.length)]
      return c
    }
    const heatOf = (c: number) => (single ? 0.25 : d[c * 4 + 2] / 255)
    if (front.length) {
      for (let j = 0; j < nFlames; j++) {
        const c = pick()
        put(c, 0, heatOf(c))
      }
      for (let j = 0; j < nGlow; j++) {
        const c = pick()
        put(c, 2, heatOf(c))
      }
    }
    if (front.length || inner.length) {
      const pool = inner.length && !single ? inner : front
      for (let j = 0; j < nEmbers; j++) {
        // embers lift from the newest edge and from recently mapped ground, more where it is more recent
        const fromFront = front.length && rnd() < 0.55
        const cell = fromFront ? pick() : pool[Math.floor(rnd() * pool.length)]
        put(cell, 1, single ? 1 : Math.max(0.35, d[cell * 4 + 2] / 255))
      }
    }
    this.pts = pts
    this.pdata = out
    this.pcount = n
    // the buffer always follows a new set, even before any of it stands on loaded terrain
    this.pDirty = true
    this.sampleElevation()
    this.map.triggerRepaint()
  }
  /** Elevations as the map draws them (exaggeration included); a place without terrain yet stays hidden. */
  private sampleElevation() {
    const map = this.map
    const terrain = map.getTerrain() ? map.terrain : null
    let changed = false
    for (let i = 0; i < this.pcount; i++) {
      let z: number | null | undefined = 0
      if (terrain) {
        const ll = new MercatorCoordinate(this.pts[i * 2], this.pts[i * 2 + 1], 0).toLngLat()
        z = map.queryTerrainElevation(ll)
        // 0 is also what the map gives where no DEM has loaded yet: wait for the tile that is drawn there
        if (z === 0) z = terrain.getDrawnElevationForLngLat(ll)
      }
      const v = z == null || !Number.isFinite(z) ? -1e6 : z
      if (this.pdata[i * 6 + 2] !== v) {
        this.pdata[i * 6 + 2] = v
        changed = true
      }
    }
    if (!changed) return
    this.pDirty = true
    map.triggerRepaint()
  }
  /** One reading shortly after the last request, however many arrive. */
  private requestElevation = () => {
    if (!this.on || !this.pcount || this.elevTimer) return
    this.elevTimer = window.setTimeout(() => {
      this.elevTimer = 0
      this.sampleElevation()
    }, 120)
  }
  private onSourceData = (e: { sourceId?: string; tile?: unknown }) => {
    if (e.tile && e.sourceId && e.sourceId === this.map.getTerrain()?.source) this.requestElevation()
  }
  /** Elevations sampled by tests: [placed on the terrain, total]. */
  get grounded(): [number, number] {
    let n = 0
    for (let i = 0; i < this.pcount; i++) if (this.pdata[i * 6 + 2] > -1e5) n++
    return [n, this.pcount]
  }

  // ---------------------------------------------------------------- gl
  private setup(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.broken = false
    try {
      this.tileProg = compile(gl, DRAPE_TILE_VS, DRAPE_FS, ['a_uv'])
    } catch (e) {
      this.broken = true
      console.warn(e)
      return
    }
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array
    this.maxPoint = Math.min(512, range?.[1] ?? 256)
    const quadBuf = gl.createBuffer()!
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0)
    gl.bindVertexArray(null)
    this.quad = { vao, buf: quadBuf }
    const pBuf = gl.createBuffer()!
    const pVao = gl.createVertexArray()!
    gl.bindVertexArray(pVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, pBuf)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16)
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    this.parts = { vao: pVao, buf: pBuf }
    this.tex = gl.createTexture()!
    this.fieldDirty = true
    this.pDirty = true
  }
  private teardown() {
    const gl = this.gl
    if (!gl) return
    if (this.tex) gl.deleteTexture(this.tex)
    for (const o of [this.quad, this.parts]) {
      if (!o) continue
      gl.deleteVertexArray(o.vao)
      gl.deleteBuffer(o.buf)
    }
    for (const p of [this.tileProg, ...this.projProgs.values(), ...this.partProgs.values()]) if (p) gl.deleteProgram(p.p)
    this.projProgs.clear()
    this.partProgs.clear()
    this.tileProg = this.tex = this.quad = this.parts = undefined
    this.gl = undefined
  }
  private upload(gl: WebGL2RenderingContext) {
    if (!this.fieldDirty || !this.tex) return
    this.fieldDirty = false
    const f = this.field
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    if (f) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, f.w, f.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, f.data)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }
  private groundUniforms(gl: WebGL2RenderingContext, prog: Program, quad: number[]) {
    const f = this.field!
    const s = this.style
    gl.uniform4f(prog.u('u_quad'), quad[0], quad[1], quad[2], quad[3])
    gl.uniform2f(prog.u('u_size'), this.sizeM[0], this.sizeM[1])
    gl.uniform1i(prog.u('u_field'), 0)
    gl.uniform2f(prog.u('u_texel'), 1 / f.w, 1 / f.h)
    gl.uniform1f(prog.u('u_time'), this.time)
    gl.uniform1f(prog.u('u_char'), Math.min(1, s.char * 1.05))
    gl.uniform1f(prog.u('u_glow'), s.glow)
    gl.uniform1f(prog.u('u_single'), f.single ? 1 : 0)
    gl.uniform1f(prog.u('u_scale'), this.scaleM)
    gl.uniform1f(prog.u('u_scar'), s.scar ? 1 : 0)
    gl.uniform1f(prog.u('u_front'), s.front ? 1 : 0)
    gl.uniform1f(prog.u('u_band'), this.band)
  }
  /** Two passes over the quad: the char multiplies the ground, the light adds to it. */
  private drawGround(gl: WebGL2RenderingContext, prog: Program, quad: number[]) {
    gl.useProgram(prog.p)
    this.groundUniforms(gl, prog, quad)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.tex!)
    gl.bindVertexArray(this.quad!.vao)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    if (this.style.scar && this.style.char > 0) {
      gl.uniform1f(prog.u('u_pass'), 0)
      gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    if (this.style.glow > 0 && (this.style.front || this.style.scar)) {
      gl.uniform1f(prog.u('u_pass'), 1)
      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    gl.bindVertexArray(null)
  }
  private renderGroundTile(gl: WebGL2RenderingContext, args: CustomTerrainRenderInput) {
    if (!this.on || !this.field || this.broken || !this.tileProg) return
    const { canonical, wrap = 0 } = args.tileID
    const size = 1 / 2 ** canonical.z
    const tx = canonical.x * size + wrap,
      ty = canonical.y * size
    const [X0, Y0, X1, Y1] = this.mbox
    // skip the tiles the field does not touch
    if (X1 < tx || X0 > tx + size || Y1 < ty || Y0 > ty + size) return
    this.upload(gl)
    const cx = (x: number) => ((x - tx) / size) * 2 - 1,
      cy = (y: number) => 1 - ((y - ty) / size) * 2
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.STENCIL_TEST)
    this.drawGround(gl, this.tileProg, [cx(X0), cy(Y0), cx(X1), cy(Y1)])
  }
  private program(cache: Map<string, Program>, args: CustomRenderMethodInput, vs: (p: string, d: string) => string, fs: string, attribs: string[]) {
    const key = args.shaderData.variantName
    let p = cache.get(key)
    if (!p) {
      p = compile(this.gl!, vs(args.shaderData.vertexShaderPrelude, args.shaderData.define), fs, attribs)
      cache.set(key, p)
    }
    return p
  }
  private refData(args: CustomRenderMethodInput) {
    return args.getProjectionData({ tileID: { wrap: 0, canonical: { x: this.ref.x, y: this.ref.y, z: REF_Z } }, applyGlobeMatrix: true })
  }
  /** Without terrain the ground layer is drawn on the map like any other. */
  private renderGround(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    if (!this.on || !this.field || this.broken || this.map.getTerrain()) return
    let prog: Program
    try {
      prog = this.program(this.projProgs, args, drapeProjVS, DRAPE_FS, ['a_uv'])
    } catch (e) {
      this.broken = true
      console.warn(e)
      return
    }
    this.upload(gl)
    gl.useProgram(prog.p)
    projectionUniforms(gl, prog, this.refData(args))
    const n2 = 2 ** REF_Z
    const [X0, Y0, X1, Y1] = this.mbox
    const t = (v: number, o: number) => (v * n2 - o) * EXTENT
    gl.disable(gl.DEPTH_TEST)
    this.drawGround(gl, prog, [t(X0, this.ref.x), t(Y0, this.ref.y), t(X1, this.ref.x), t(Y1, this.ref.y)])
  }
  private renderFlames(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    if (!this.on || !this.field || this.broken || !this.style.front || this.style.glow <= 0 || !this.parts) return
    if (this.pDirty) {
      this.pDirty = false
      gl.bindBuffer(gl.ARRAY_BUFFER, this.parts.buf)
      gl.bufferData(gl.ARRAY_BUFFER, this.pdata.subarray(0, this.pcount * 6), gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, null)
    }
    if (!this.pcount) return
    let prog: Program
    try {
      prog = this.program(this.partProgs, args, particleVS, PARTICLE_FS, ['a_p', 'a_k'])
    } catch (e) {
      this.broken = true
      console.warn(e)
      return
    }
    gl.useProgram(prog.p)
    projectionUniforms(gl, prog, this.refData(args))
    gl.uniform1f(prog.u('u_time'), this.time)
    gl.uniform1f(prog.u('u_h'), this.heightM)
    gl.uniform1f(prog.u('u_unit'), this.unit)
    gl.uniform1f(prog.u('u_maxSize'), this.maxPoint)
    gl.uniform1f(prog.u('u_dpr'), devicePixelRatio || 1)
    gl.uniform1f(prog.u('u_glow'), this.style.glow)
    gl.uniform2f(prog.u('u_view'), gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE)
    // the terrain hides what stands behind a ridge; light never writes depth
    gl.depthMask(false)
    gl.bindVertexArray(this.parts.vao)
    gl.drawArrays(gl.POINTS, 0, this.pcount)
    gl.bindVertexArray(null)
  }
}
