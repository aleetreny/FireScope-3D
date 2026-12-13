import { capabilities, dayCodes, recordLabel } from './capabilities'
import { LoadNotice } from './LoadNotice'
// An opened record. The globe's camera flies down onto real terrain and the cream dashboard of the
// original replays wraps it: timeline, charts, key events, layers, analysis and evidence.
// Times are those of the source maps; nothing is interpolated between two maps.
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { Icon } from '../components/Icon'
import { MiniChart, type Pt } from '../components/MiniChart'
import { currentLayout, useLayout } from '../lib/layout'
import { downloadCsv, useDismiss } from '../lib/ui'
import { Credits, type Go } from './Atlas'
import { nearDateLineGap } from './map/mosaic'
import { isoInstant, parseInstant } from '../modules/twoClocks/clock'
import ourenseDeliveries from './ourense-delivery.json'
import { corpus } from './corpus'
import { dailySeries, EDITION_URL, METHODS_URL, workedCase } from './daily'
import {
  caseExtras,
  area,
  benchmark,
  bounds,
  country,
  dataUrl,
  EFFIS_COVER,
  effisSceneUrl,
  firmsSats,
  getStudy,
  gofer,
  goferStudy,
  goferThermal,
  goferUrl,
  haShort,
  km,
  labUrl,
  n,
  neighbours,
  range,
  when,
  type Analysis,
  type Benchmark,
  type Box,
  type Context,
  type DateQA,
  type EffisProfile,
  type EffisScene,
  type Entry,
  type LabFlags,
  type Point,
  type Spectral,
  type Step,
} from './data'
import { RAMP, type CaseHover, type CaseLayer, type Engine, type Hotspot, type ImageId } from './map/engine'
import { anchor, centroid, compass, growthBearing, head, perimeterKm } from './map/geo'
import { padBox, RingsField } from './map/firefx'
import { buildMask, DayPainter, MaskPainter, type Painter } from './map/mask'
import { inSpain } from './map/spain'
import { colorize, coverColor, DNBR, feather, summits, type Summit } from './map/raster'
import type { Base } from './map/style'
import { RegionalOrtho, RegionalOrthoControl, useRegionalOrtho, orthoRegionFor } from './RegionalOrtho'
import { ToolBar, ToolBody, toolFrom, localeFrom } from './Tools'
import type { Locale, ToolId, Resource } from '../contracts/atlasV2'
import { SceneFinder } from './SceneFinder'
import { translate } from '../i18n/field'
import { crop, fetchPhoto, type Photo, type Side } from './sceneLayer'
import { twilight } from './map/lighting'
import { CaseBrief } from './CaseBrief'
import type { PassFocus } from './brief'
import { EvidenceComparison, ReferenceOverlay } from './EvidenceComparison'
import { regionalSource } from './evidence'
import { GroundStrip } from './GroundStrip'

const Flight = lazy(() => import('../modules/flight'))
const closeFlight = () => set({ flight: false })

// ---------------------------------------------------------------- state shared by the four slots
type Tab = 'layers' | 'analysis' | 'evidence' | 'about'
type LayerKey = 'terrain' | 'sat' | 'pnoa' | 'hills' | 'surface' | 'after' | 'scar' | 'front' | 'fx' | 'iso' | 'fire' | 'land' | 'dnbr' | 'undated' | 'missing' | 'labels' | 'compare'
interface Layer {
  on: boolean
  opacity: number
}
interface Data {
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
interface Compare {
  entry: Entry
  rings: Point[][]
  pts: Pt[]
  ha: number
}
interface State {
  issues?: Resource[]
  retryExtras?: ()=>void
  data?: Data
  error?: string
  clock: number
  k: number
  playing: boolean
  speed: number
  delivery: boolean
  tab: Tab
  layers: Record<LayerKey, Layer>
  exaggeration: number
  orbit: boolean
  flight: boolean
  observation?: Side
  photo?: Photo
  photoTint?: number
  photoIssue?: 'absent' | 'failed'
  fxPreference?: boolean
  passFocus?: PassFocus
  finalSurface?: boolean
  hover: CaseHover | null
  images: Partial<Record<ImageId, string>>
  peaks: Summit[]
  compare?: Compare
  sheet: string | null
  base: Base
  setBase?: (b: Base) => void
  go?: Go
  back?: () => void
}
const LAYERS0: Record<LayerKey, Layer> = {
  terrain: { on: true, opacity: 1 },
  sat: { on: true, opacity: 1 },
  pnoa: { on: true, opacity: 1 },
  hills: { on: true, opacity: 1 },
  // historical scenes (10–128 m) stay off until chosen: the terrain and the high-definition photo come first
  surface: { on: false, opacity: 1 },
  after: { on: false, opacity: 1 },
  // the burn is a translucent tint under the hillshade: the photo's texture stays readable through it
  scar: { on: true, opacity: 0.45 },
  front: { on: true, opacity: 1 },
  // Enable the illustrated presentation on real terrain, with a persistent label.
  fx: { on: false, opacity: 0.9 },
  iso: { on: true, opacity: 1 },
  fire: { on: true, opacity: 1 },
  land: { on: false, opacity: 0.72 },
  dnbr: { on: false, opacity: 0.85 },
  undated: { on: false, opacity: 1 },
  missing: { on: true, opacity: 1 },
  labels: { on: true, opacity: 1 },
  compare: { on: true, opacity: 1 },
}
const fresh = (): State => ({
  clock: 0,
  k: -1,
  playing: false,
  speed: 1,
  delivery: false,
  tab: 'layers',
  layers: structuredClone(LAYERS0),
  exaggeration: 1.6,
  orbit: false,
  flight: false,
  hover: null,
  images: {},
  peaks: [],
  sheet: null,
  base: 'satellite',
})
const useCase = create<State>(() => fresh())
const set = (p: Partial<State>) => useCase.setState(p)
const onPassFocus = (passFocus?: PassFocus) => set({passFocus})
const onSurface = (active: boolean) => set({finalSurface:active})
const H = 3600000

/** Index of the last map at or before `t`, or -1 before the first one. */
function stepAt(times: number[], t: number) {
  let lo = 0,
    hi = times.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (times[m] <= t) lo = m + 1
    else hi = m
  }
  return lo - 1
}
const activeTimes = (d: Data, delivery: boolean) => (delivery && d.delivered ? d.delivered : d.times)
function onAxis(data: Data, delivery: boolean): Data {
  const captured = data.captured ?? data
  const dates = captured.delivered
  if (!delivery || !dates) return captured
  const order = dates.map((_, i) => i).sort((a, b) => dates[a] - dates[b] || a - b)
  const times = order.map(i => dates[i])
  return {
    ...captured, captured, order, times, delivered: times,
    steps: order.map(i => captured.steps[i]),
    analysis: captured.analysis && { ...captured.analysis, steps: order.map(i => captured.analysis!.steps[i]) },
  }
}
function switchAxis(delivery: boolean) {
  const s = useCase.getState()
  if (!s.data || delivery === s.delivery) return
  const data = onAxis(s.data, delivery)
  set({ data, delivery, k: stepAt(data.times, s.clock), playing: false })
}
function seek(t: number, pause = true) {
  const s = useCase.getState()
  if (!s.data) return
  const c = Math.min(s.data.end, Math.max(s.data.start, t))
  set({ clock: c, k: stepAt(activeTimes(s.data, s.delivery), c), ...(pause ? { playing: false } : {}) })
}
function stepBy(d: number) {
  const s = useCase.getState()
  if (!s.data) return
  const times = activeTimes(s.data, s.delivery)
  const target = Math.max(0, Math.min(times.length - 1, s.k + d))
  seek(times[target])
}
function togglePlay() {
  const s = useCase.getState()
  if (!s.data?.dated) return
  if (!s.playing && s.clock >= s.data.end - 1) seek(s.data.start, false)
  set({ playing: !s.playing })
}
const setLayer = (key: LayerKey, p: Partial<Layer>) => {
  const {layers,photo} = useCase.getState()
  if (key === 'scar' && photo && p.opacity != null) {
    set({photoTint: p.opacity})
    return
  }
  const resetPhoto = p.on && ['surface','after','dnbr','land','fx'].includes(key)
  set({
    ...(key === 'fx' && p.on != null ? {fxPreference:p.on} : {}),
    ...(resetPhoto ? {observation:undefined, photo:undefined, photoIssue:undefined} : {}),
    layers: { ...layers, [key]: { ...layers[key], ...p } },
  })
}

// ---------------------------------------------------------------- formatting
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad2 = (v: number) => String(v).padStart(2, '0')
const calendarLabels = {
  es: new Intl.DateTimeFormat('es', { day:'numeric', month:'short', timeZone:'UTC' }),
  pt: new Intl.DateTimeFormat('pt', { day:'numeric', month:'short', timeZone:'UTC' }),
}
const day = (ms: number, locale:Locale='en') => {
  if (locale!=='en') return calendarLabels[locale].format(ms)
  const d = new Date(ms)
  return MON[d.getUTCMonth()] + ' ' + d.getUTCDate()
}
const hm = (ms: number) => {
  const d = new Date(ms)
  return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
}
const stamp = (ms: number) => day(ms) + ' ' + hm(ms)
/** A step time as the source states it: burn days have no time of day. */
const shortSeries = (d: Data) => d.dated && d.end - d.start < H
const droneFrames = (d: Data) => d.entry.collection === 'incident' && shortSeries(d)
const seconds = (ms: number) => ':' + pad2(new Date(ms).getUTCSeconds())
const when2 = (d: Data, ms: number, locale:Locale='en') => day(ms,locale) + (d.unit === 'day' ? '' : ' '+hm(ms) + (shortSeries(d) ? seconds(ms) : ''))
const utc = (d: Data) => (d.unit === 'day' ? '' : ' UTC')
const unitName = (d: Data, locale:Locale) => {
  const t=translate(locale)
  return { map:t('Mapa','Map','Mapa'),hour:t('Hora','Hour','Hora'),day:t('Día','Day','Dia') }[d.unit]
}
// Capture numbers remain stable when a late product changes its delivery rank.
const mapNumber = (data:Data,k:number) => (data.order?.[k] ?? k) + 1
const extentWord = (d: Data) => (d.unit === 'map' ? 'map' : d.unit === 'hour' ? 'extent' : 'burn day')
/** Approximate areas (cell shares of the recorded area) say so. */
const areaOf = (d: Data, ha: number) => (d.approx ? '≈ ' : '') + area(ha)
/** '2022-08-02' → '2 Aug 2022' */
const dmy = (d: string) => Number(d.slice(8, 10)) + ' ' + MON[Number(d.slice(5, 7)) - 1] + ' ' + d.slice(0, 4)
const num = (v: number | null | undefined, digits = 0) => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits }))
const speedLabel = (s: number) => (s === 0 ? 'Map by map' : s < 1 / 60 ? Math.round(s * 3600) + '×' : s < 1 ? Math.round(s * 60) + ' min/s' : s + ' h/s')
const SPEEDS = [0.25, 0.5, 1, 2, 3, 6, 12, 24, 48, 96]
const shortSpeeds = [1, 4, 8, 16, 32, 48, 60, 120].map(s => s / 3600)
function duration(h: number) {
  if (h < 1 / 60) return Math.round(h * 3600) + ' s'
  if (h < 1) return Math.round(h * 60) + ' min'
  if (h < 48) return num(h, h < 10 ? 1 : 0) + ' h'
  return num(h / 24, 1) + ' days'
}
/** Spacing of the time labels for a span in hours. */
const tickHours = (h: number) => (h <= 8 ? 1 : h <= 30 ? 6 : h <= 24 * 6 ? 24 : h <= 24 * 24 ? 48 : h <= 24 * 60 ? 24 * 7 : 24 * 30)
/** Wall-clock length of a replay, from seconds. */
const playTime = (sec: number) => (sec < 90 ? Math.round(sec) + ' s' : Math.round(sec / 60) + ' min')
const rampCss = 'linear-gradient(90deg,' + RAMP.map(([p, c]) => c + ' ' + p * 100 + '%').join(',') + ')'

// weather rows: indices of the ERA5 fields
function weatherAt(ctx: Context | undefined, t: number) {
  const w = ctx?.weather
  if (!w?.rows?.length) return null
  const f = w.fields ?? ['temperature_2m', 'relative_humidity_2m', 'wind_speed_10m', 'wind_direction_10m', 'precipitation']
  const i = Math.floor((t - Date.parse(w.start)) / H)
  if (i < 0 || i >= w.rows.length) return null
  const r = w.rows[i]
  const at = (name: string) => {
    const j = f.indexOf(name)
    return j >= 0 ? (r[j] ?? null) : null
  }
  return { time: Date.parse(w.start) + i * H, temp: at('temperature_2m'), rh: at('relative_humidity_2m'), wind: at('wind_speed_10m'), dir: at('wind_direction_10m'), rain: at('precipitation') }
}
function weatherSeries(ctx: Context | undefined, field: string) {
  const w = ctx?.weather
  if (!w?.rows?.length) return []
  const f = w.fields ?? ['temperature_2m', 'relative_humidity_2m', 'wind_speed_10m', 'wind_direction_10m', 'precipitation']
  const j = f.indexOf(field)
  if (j < 0) return []
  const t0 = Date.parse(w.start)
  return w.rows.map((r, i) => ({ t: t0 + i * H, v: r[j] ?? null }))
}

// ---------------------------------------------------------------- the slots
interface Props {
  retry?:()=>void
  animate?: boolean
  terrainReady?: boolean
  noMosaic?: boolean
  slot: 'controller' | 'stage' | 'bottom' | 'panel'
  engine: Engine
  row?: { id: string; entry?: Entry; error?: string }
  q?: URLSearchParams
  go?: Go
  base?: Base
  setBase?: (b: Base) => void
  back?: () => void
}
export default function CaseView(p: Props) {
  if (p.slot === 'controller') return <Controller {...p} />
  if (p.slot === 'stage') return <Stage retry={p.retry} engine={p.engine} locale={localeFrom(p.q)} reference={p.q?.get('reference')} contrast={p.q?.get('contrast')} />
  if (p.slot === 'bottom') return <Bottom engine={p.engine} locale={localeFrom(p.q)} />
  return <Panel engine={p.engine} q={p.q} />
}

// ================================================================ controller: data, engine, clock
function Controller({ engine, terrainReady, row, q, go, base, setBase, back, noMosaic, animate }: Props) {
  const entry = row?.entry
  const data = useCase((s) => s.data)
  const k = useCase((s) => s.k)
  const clock = useCase((s) => s.clock)
  const playing = useCase((s) => s.playing)
  const layers = useCase((s) => s.layers)
  const exaggeration = useCase((s) => s.exaggeration)
  const images = useCase((s) => s.images)
  const orbit = useCase((s) => s.orbit)
  const delivery = useCase((s) => s.delivery)
  const against = q?.get('against') ?? ''

  useEffect(() => set({ base: base ?? 'satellite', setBase, go, back }), [base, setBase, go, back])
  useEffect(() => {
    if (!entry) set({ error: row?.error })
  }, [row?.error,entry])

  // load the record and everything published about it
  useEffect(() => {
    if (!entry) return
    const c = new AbortController()
    const urls: string[] = []
    const initial = new URLSearchParams(location.search)
    useCase.setState({ ...fresh(), base: base ?? 'satellite', setBase, go, back, tab: (['layers', 'analysis', 'evidence', 'about'].includes(initial.get('tab') ?? '') ? initial.get('tab') : 'layers') as Tab }, true)
    if (initial.get('fx') === '1') setLayer('fx', { on: true })
    else if (initial.get('render') === 'measured' || initial.get('fx') === '0') set({ fxPreference:false })
    ;(async () => {
      let steps: Step[] = []
      let study: Awaited<ReturnType<typeof getStudy>> | undefined
      let painter: Painter | undefined
      let undatedCells: Data['undatedCells']
      let hourly: Awaited<ReturnType<typeof goferStudy>> | undefined
      const supplemental = ()=>caseExtras(entry,c.signal).catch(()=>undefined)
      const extras = entry.collection === 'gofer' ? undefined : supplemental()
      const rec = entry.collection === 'gofer' ? entry.gofer ?? (await gofer()).find((r) => r.id === entry.id) : undefined
      if (entry.collection === 'gofer') {
        if (!rec) throw Error('This hourly reconstruction is not published in this release.')
        hourly = await goferStudy(rec, c.signal)
        painter = new MaskPainter(buildMask(hourly.steps, hourly.changes, rec.bbox, rec.width))
        steps = hourly.steps.map((s) => ({ time: s.time, ha: s.ha, rings: [] }))
      } else if (entry.steps || entry.file || entry.rings) {
        study = await getStudy(entry, c.signal)
        steps = study.steps
        // The original, immutable case bundle stored delivery to whole seconds.
        // Restore the source precision by product/version, never by array position.
        if (entry.id === 'ourense') steps = steps.map(s => ({
          ...s, delivered: ourenseDeliveries[s.source as keyof typeof ourenseDeliveries] ?? s.delivered,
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
      if (c.signal.aborted) return
      const b: Box = painter ? painter.extent : (bounds(steps) ?? entry.bbox ?? [entry.lon - 0.01, entry.lat - 0.01, entry.lon + 0.01, entry.lat + 0.01])
      // Frame a direct link immediately. Start tile requests before lab metadata arrives.
      engine.setInsets({ top: 40, right: 0, bottom: currentLayout() === 'phone' ? 84 : 48, left: 0 })
      // A ten-metre mosaic enlarged 20× looks like a missing photograph.
      // Keep geographic context outside aerial coverage, while preserving
      // at least 56 pixels along a tiny footprint and free manual zoom.
      const cosLat = Math.cos(entry.lat * Math.PI / 180)
      const spanM = Math.max((b[2] - b[0]) * cosLat, b[3] - b[1]) * 111320
      const small = spanM < 1113
      const aerial = inSpain(entry.lon, entry.lat) || orthoRegionFor(entry)
      const nativeZoom = Math.log2(78271.52 * cosLat / Math.max(0.01, Math.min(2.5, spanM / 56)))
      const maxZoom = Math.min(small ? 17 : 15.2, aerial ? 17 : Math.max(12, nativeZoom))
      const frame = () => engine.flyToBox(b, { focus: true, pitch: small ? 52 : 60, bearing: -12, maxZoom, duration: animate ? 450 : 0, extra: small ? 90 : 36 })
      const detail = entry.collection === 'europe'
      if (detail) frame()
      const extra = detail ? await extras : undefined
      const flags = rec ? { imagery: !!hourly?.before } : extra?.flags ?? {}
      const [an, sp] = rec
        ? [
            {
              // composites give one date per tile: label them by the latest one
              image: hourly?.before && !hourly.before.date && hourly.before.dates?.length ? { ...hourly.before, date: [...hourly.before.dates].sort().at(-1) } : hourly?.before,
              steps: hourly!.steps.map((s) => ({ time: s.time, ha: s.ha, perimeterKm: s.perimeterKm ?? null, deltaHa: null, intervalH: null, meanSlopeDeg: null, meanElevationM: null, windKmh: null, windFromDeg: null, tempC: null, rhPct: null, rainMm: null })),
              source: rec.source,
            } as Analysis,
            undefined,
          ]
        : [extra?.analysis, extra?.spectral]
      if (c.signal.aborted) return
      const context: Context | undefined = rec
        ? { bbox: rec.bbox, weather: hourly?.weather ? { ...hourly.weather, url: hourly.weather.url ?? '' } : undefined, terrain: hourly?.terrain }
        : study?.context
      const times = steps.map((s) => Date.parse(s.time))
      const delivered = steps.length > 1 && steps.every(s => s.delivered && Number.isFinite(parseInstant(s.delivered)))
        ? steps.map(s => parseInstant(s.delivered!)) : undefined
      const dated = steps.length > 1 && times.every(Number.isFinite)
      const origin = dated ? times[0] : Date.parse(entry.start)
      // satellite detections: hours from the first map; never shown before their acquisition time
      const hotspots: Hotspot[] = (an?.thermal ?? study?.thermal ?? [])
        .map(([time, lon, lat, frp, sensor]) => ({ time, lon, lat, frp: frp ?? 0, sensor, h: (Date.parse(time) - origin) / H }))
        .filter((p) => Number.isFinite(p.h))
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
      // where to start: a step or time from the link, else the full record
      const stepParam = Number(initial.get('step'))
      const timeParam = parseInstant(initial.get('time') ?? '')
      let clock = end
      const isDelivery = !!delivered && initial.get('clock') === 'delivery'
      if (dated && Number.isInteger(stepParam) && stepParam >= 1 && stepParam <= steps.length) clock = (isDelivery ? delivered : times)[stepParam - 1]
      else if (dated && Number.isFinite(timeParam)) clock = Math.min(end, Math.max(start, timeParam))
      const span = Math.max(1 / 3600, (end - start) / H)
      const speed = (shortSeries(d) ? shortSpeeds : SPEEDS).reduce((best, s) => (Math.abs(Math.log(span / 24 / s)) < Math.abs(Math.log(span / 24 / best)) ? s : best), 1)
      const view = onAxis(d, isDelivery)
      const k = !steps.length ? -1 : dated ? stepAt(view.times, clock) : steps.length - 1
      // A single extent has no measured front. Keep the actual ground visible.
      if (!dated) setLayer('scar', { opacity:0.3 })
      // Dense UAV annotations are separate snapshots. A stack of several
      // hundred nearly identical outlines would obscure the current frame.
      if (droneFrames(d)) setLayer('iso', { on:false })
      const issues=[...entry.issues??[],...study?.issues??[],...hourly?.issues??[],...extra?.issues??[]]
      const report = (...failed:Resource[])=>{
        if(!c.signal.aborted && failed.length) set({issues:[...new Set([...useCase.getState().issues??[],...failed])]})
      }
      set({ data: view, issues, clock, k, delivery: isDelivery, speed, error: undefined })
      // Profiles and dated imagery must never keep a real perimeter off the terrain.
      if (entry.collection === 'effis' && entry.effisId != null) {
        const id = entry.effisId
        const apply = (result:Awaited<ReturnType<typeof supplemental>>)=>{
          loading=false
          const current = useCase.getState().data
          if (!result || !current || current.entry !== entry || c.signal.aborted) return
          const profile = result.profile ?? current.profile
          const scene = result.scene ?? current.scene
          const context = scene ? { ...current.context, bbox: scene.bbox, weather: scene.weather ?? current.context?.weather } : current.context
          set({
            data: { ...current, context, box: context?.bbox, profile, scene },
            issues: [...issues, ...result.issues.filter(key=>key!=='profile'||!profile)],
            retryExtras: issues.length ? undefined : retry,
            images: {
              ...(scene?.before && { surface: effisSceneUrl(id, scene.before.image) }),
              ...(scene?.after && { after: effisSceneUrl(id, scene.after.image) }),
            },
          })
        }
        let loading=true
        const retry=()=>{
          if(loading || c.signal.aborted)return
          loading=true
          supplemental().then(apply)
        }
        extras?.then(apply)
      }

      engine.setCase(steps, study?.undated?.rings, delivered)
      if (painter) {
        if (undatedCells) setLayer('undated', { on: true })
        painter.draw(k, { edge: true, flare: false, undated: !!undatedCells })
        engine.setMask(painter.canvas, painter.box, Math.min(1, useCase.getState().layers.scar.opacity * 1.12))
      }
      engine.setThermal(hotspots)
      engine.setExaggeration(useCase.getState().exaggeration)
      if (!steps.length) engine.select(null, [entry.lon, entry.lat])
      if (!detail) frame()

      // detections around an hourly reconstruction arrive after it opens
      if (rec)
        goferThermal(rec.id, c.signal)
          .then((th) => {
            const cur = useCase.getState().data
            if (c.signal.aborted || !cur || cur.entry.id !== rec.id) return
            if(!th)return report('thermal')
            const spots: Hotspot[] = th.thermal
              .map(([time, lon, lat, frp, sensor]) => ({ time, lon, lat, frp: frp ?? 0, sensor, h: (Date.parse(time) - origin) / H }))
              .filter((p) => Number.isFinite(p.h) && p.h >= (cur.start - origin) / H - 24 && p.h <= (cur.end - origin) / H)
            engine.setThermal(spots, 0.55)
            engine.setThermalClock((useCase.getState().clock - origin) / H, 18)
            set({ data: { ...cur, hotspots: spots, analysis: cur.analysis && { ...cur.analysis, thermalSources: th.sources } } })
          })
          .catch(() => report('thermal'))

      // lab rasters, prepared in the browser
      const box = context?.bbox
      if (box) {
        const add = async (id: ImageId, job: () => Promise<string>) => {
          try {
            const url = await job()
            if (c.signal.aborted) return URL.revokeObjectURL(url)
            urls.push(url)
            set({ images: { ...useCase.getState().images, [id]: url } })
          } catch {
            report(id==='dnbr'?'spectral':id==='land'?'land':'imagery')
          }
        }
        if (flags.imagery) add('surface', () => feather(rec ? goferUrl(rec.id, 'surface.jpg') : labUrl(entry.id, 'surface.jpg'), c.signal))
        if (flags.after) add('after', () => feather(labUrl(entry.id, 'after.jpg'), c.signal))
        if (flags.land) add('land', () => colorize(labUrl(entry.id, 'landcover.png'), 'land', c.signal))
        if (sp) add('dnbr', () => colorize(labUrl(entry.id, 'dnbr.png'), 'dnbr', c.signal))
        if ((entry.features?.terrain || rec) && context?.terrain)
          summits(rec ? goferUrl(rec.id, 'height.png') : dataUrl('context/' + entry.id + '.png'), box, c.signal)
            .then((peaks) => !c.signal.aborted && set({ peaks }))
            .catch(() => report('terrain'))
      }
    })().catch((e) => {
      if (!c.signal.aborted) set({ error: e.message || 'This record could not be opened.' })
    })
    return () => {
      c.abort()
      for (const u of urls) URL.revokeObjectURL(u)
      engine.setCase(null)
      engine.select(null)
      engine.setExaggeration(1.25)
      engine.orbit(false)
      useCase.setState(fresh(), true)
    }
  }, [entry, engine]) // eslint-disable-line react-hooks/exhaustive-deps

  // If the satellite mosaic fails, use a dated study image while no sharper orthophoto
  // is available. A manual change of the scene always takes precedence.
  const regional = useRegionalOrtho()
  const autoScene = useRef<{entry:Entry; selected?: Layer; touched?:boolean} | undefined>(undefined)
  useEffect(()=>{
    if(!data || !images.surface || data.scene || !noMosaic) return
    if(autoScene.current?.entry!==data.entry) autoScene.current={entry:data.entry}
    const state=autoScene.current
    const update=()=>{
      const {layers}=useCase.getState()
      if(state.selected && state.selected!==layers.surface) state.touched=true
      if(state.touched || layers.after.on) return
      const sharp=engine.map.getZoom()>=10.5 && (regional.status==='ok' || (engine.orthoTiles.ok>0 && inSpain(data.entry.lon,data.entry.lat)))
      const want=!sharp && base==='satellite'
      if(!state.selected && layers.surface.on) { state.touched=true; return }
      if(want!==layers.surface.on){
        setLayer('surface',{on:want})
        state.selected=useCase.getState().layers.surface
      }
    }
    update()
    engine.map.on('moveend',update)
    return ()=>{engine.map.off('moveend',update)}
  },[data,images.surface,engine,noMosaic,base,regional.status])

  // the map follows the clock
  const lastK = useRef(-2)
  useEffect(() => {
    if (!data?.steps.length) return
    const forward = k === lastK.current + 1
    lastK.current = k
    if (data.painter) {
      data.painter.draw(k, { edge: layers.front.on, flare: playing && forward, undated: layers.undated.on })
      engine.refreshMask()
      return
    }
    engine.setStep(k, layers.missing.on ? data.steps[k]?.missing : undefined, forward && playing, data.order, droneFrames(data))
  }, [k, data?.painter, data?.steps, data?.order, layers.missing.on, layers.front.on, layers.undated.on]) // eslint-disable-line react-hooks/exhaustive-deps
  // the illustrated fire is drawn from the extent of the current step, never from a later one
  const rings = useRef<{ data: Data; field: RingsField } | undefined>(undefined)
  const photo = useCase(s => s.photo)
  const photoTint = useCase(s => s.photoTint ?? 0.05)
  const fxPreference = useCase(s => s.fxPreference)
  const fxOn = layers.fx.on && !photo
  const daylight = layers.surface.on || layers.after.on || layers.land.on || layers.dnbr.on || !!photo
  const singleOutline = data?.steps.length === 1
  useEffect(() => {
    if (!(fxOn || singleOutline) || !data?.steps.length || daylight || base !== 'satellite' || toolFrom(q) === 'twoClocks') return
    return twilight(engine.map, singleOutline ? 0.46 : 0.58)
  }, [engine, data?.steps, fxOn, singleOutline, daylight, base, q?.get('tool')]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (terrainReady && data?.dated && !droneFrames(data) && fxPreference == null && !layers.fx.on && !photo &&
        !layers.surface.on && !layers.after.on && !layers.dnbr.on && !layers.land.on && base === 'satellite' &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches && toolFrom(q) !== 'twoClocks')
      set({ layers: { ...layers, fx: { ...layers.fx, on:true } } })
  }, [terrainReady, data, fxPreference, layers, photo, base, q])
  useEffect(() => {
    if (!data || !fxOn || !data.steps.length) return engine.setFxField(null)
    const at = data.dated ? k : data.steps.length - 1
    if (at < 0) return engine.setFxField(null)
    // recency: what was mapped within a few hours (a day or so for maps and burn days) of this step still glows
    const win = (data.unit === 'hour' ? 6 : data.unit === 'day' ? 36 : 24) * H
    const rec = data.times.map((t, i) => (i > at ? 0 : !data.dated ? 1 : Math.max(0, 1 - (data.times[at] - t) / win)))
    if (data.painter) return engine.setFxField(data.painter.field(at, rec))
    if (rings.current?.data !== data) rings.current = { data, field: new RingsField(data.steps.map((s) => s.rings), padBox(data.frame), matchMedia('(pointer: coarse)').matches ? 1024 : 1600) }
    engine.setFxField(rings.current.field.at(at, rec, !data.dated))
  }, [k, data, fxOn, engine])
  useEffect(() => {
    if (data && go) go({ fx: layers.fx.on ? '1' : undefined, render: fxPreference === false ? 'measured' : undefined }, true)
  }, [layers.fx.on, fxPreference, data, go])
  useEffect(() => {
    // long reconstructions keep only the detections of the last 18 hours on the map
    if (data && data.entry.collection !== 'effis') engine.setThermalClock((clock - data.origin) / H, data.unit === 'hour' ? 18 : Infinity)
  }, [clock, data, engine])

  // playback: a continuous clock at a chosen pace, or one map after another
  useEffect(() => {
    if (!playing || !data) return
    let last = performance.now(),
      wait = 0,
      raf = 0
    const tick = (now: number) => {
      const dt = Math.min(80, now - last)
      last = now
      const s = useCase.getState()
      if (!s.data) return
      if (s.speed > 0) {
        const c = s.clock + (dt / 1000) * s.speed * H
        if (c >= s.data.end) {
          seek(s.data.end)
          return
        }
        seek(c, false)
      } else {
        wait += dt
        if (wait > 1150) {
          wait = 0
          const times = activeTimes(s.data, s.delivery)
          if (s.k >= times.length - 1) {
            seek(s.data.end)
            return
          }
          seek(times[s.k + 1], false)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, data])

  // the paused state lives in the URL
  useEffect(() => {
    if (!data?.dated || playing || !go) return
    const times = activeTimes(data, delivery)
    const atEnd = clock === data.end && k === times.length - 1
    const atMap = k >= 0 && times[k] === clock
    go({ step: atEnd ? undefined : atMap ? String((data.order?.[k] ?? k) + 1) : undefined, time: atEnd || atMap ? undefined : isoInstant(clock), clock: delivery ? 'delivery' : undefined }, true)
  }, [playing, k, clock, delivery, data, go])

  // layers
  useEffect(() => {
    if (!data) return
    const vis: [CaseLayer, boolean][] = [
      ['fx', fxOn && data.steps.length > 0],
      ['scar', layers.scar.on],
      ['front', data.dated ? layers.front.on : layers.scar.on],
      ['iso', layers.iso.on],
      ['fire', layers.fire.on],
      ['undated', layers.undated.on],
      ['missing', layers.missing.on],
      ['hills', layers.hills.on],
      ['sat', layers.sat.on],
      ['pnoa', layers.pnoa.on],
      ['labels', layers.labels.on],
      ['compare', layers.compare.on && !!useCase.getState().compare],
    ]
    for (const [id, on] of vis) engine.setCaseVisible(id, on)
    engine.setCaseOpacity('scar', photo ? photoTint : layers.scar.opacity)
    engine.setCaseOpacity('fx', layers.fx.opacity)
    engine.setCaseOpacity('sat', layers.sat.opacity)
    engine.setCaseOpacity('pnoa', layers.pnoa.opacity)
    engine.setCaseOpacity('hills', layers.hills.opacity)
    for (const id of ['surface', 'after', 'land', 'dnbr'] as ImageId[]) {
      const url = images[id]
      engine.setImage(id, url && layers[id].on && data.box ? url : null, data.box, layers[id].opacity)
    }
  }, [layers, images, data, engine, base, fxOn, photo, photoTint])
  useEffect(() => {
    if (data) engine.setExaggeration(layers.terrain.on ? exaggeration : 0)
  }, [exaggeration, layers.terrain.on, data, engine])
  useEffect(() => {
    engine.orbit(orbit)
  }, [orbit, engine])
  useEffect(() => {
    engine.onCaseHover = (h) => {
      const painter = useCase.getState().data?.painter
      set({ hover: h && painter ? { ...h, step: painter.stepAt(h.lngLat[0], h.lngLat[1]) } : h })
    }
    return () => {
      engine.onCaseHover = undefined
    }
  }, [engine])

  // another record at the same scale
  useEffect(() => {
    if (!data || !against || against === data.entry.id) {
      set({ compare: undefined })
      engine.setCompare(null)
      return
    }
    const c = new AbortController()
    ;(async () => {
      const other = await corpus.record(against)
      if (!other || c.signal.aborted) return
      const st = await getStudy(other, c.signal)
      const last = st.steps.at(-1)
      const here = centroid(data.steps.at(-1)?.rings ?? []) ?? [data.entry.lon, data.entry.lat]
      const there = last && centroid(last.rings)
      if (!last || !there || c.signal.aborted) return
      const kx = Math.cos((there[1] * Math.PI) / 180) / Math.cos((here[1] * Math.PI) / 180)
      const rings = last.rings.map((r) => r.map(([x, y]) => [here[0] + (x - there[0]) * kx, here[1] + (y - there[1])] as Point))
      const t0 = Date.parse(st.steps[0].time)
      const pts = st.steps.map((s) => ({ x: (Date.parse(s.time) - t0) / H, y: s.ha }))
      set({ compare: { entry: other, rings, pts, ha: last.ha } })
      engine.setCompare(rings)
      engine.setCaseVisible('compare', useCase.getState().layers.compare.on)
    })().catch(() => {})
    return () => c.abort()
  }, [against, data, engine])

  const separateClock = toolFrom(q) === 'twoClocks'
  useEffect(() => {
    if (separateClock) set({ playing:false, orbit:false, flight:false, hover:null, observation:undefined, photo:undefined, photoIssue:undefined })
  }, [separateClock])
  // keyboard: space plays, arrows walk the maps (unless the map or a field has focus)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // A focused slider handles its own arrows before they bubble to window.
      if (e.defaultPrevented) return
      const t = e.target as HTMLElement
      if (separateClock || t.closest('input,select,textarea,button,a,summary,.fa-tool-body,.maplibregl-canvas,[contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === ' ') {
        e.preventDefault()
        togglePlay()
      } else if (e.key === 'ArrowRight' || e.key === '.') stepBy(1)
      else if (e.key === 'ArrowLeft' || e.key === ',') stepBy(-1)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [separateClock])
  // regional orthophotos (Portugal, France, United States) live as long as the record is open
  return data && !separateClock ? <>
    <RegionalOrtho locale={localeFrom(q)} engine={engine} entry={data.entry} base={base ?? 'satellite'} />
    <SatelliteOverlay engine={engine} entry={data.entry} frame={data.frame} key={data.entry.id} />
  </> : null
}

// ================================================================ stage: everything drawn over the map
// Manual inspection of a dated optical image. It never advances the clock.
function SatelliteOverlay({ engine, entry, frame }: {engine: Engine; entry: Entry; frame: Box}) {
  const side = useCase(s => s.observation)
  const cache = useRef<Partial<Record<Side,Photo>>>({})
  useEffect(() => {
    if (!side) return
    const c = new AbortController()
    const timeout = setTimeout(() => c.abort('timeout'), 25000)
    const load = async () => {
      const photo = cache.current[side] ?? await fetchPhoto(entry, frame, side, c.signal)
      c.signal.throwIfAborted()
      if (!photo) { set({ photoIssue:'absent' }); return }
      cache.current[side] = photo
      const [w,s,e,n] = photo.box
      const map = engine.map
      // Mark the edge of the acquisition and distinguish the undated base.
      map.addLayer({ id:'inspection-exterior', type:'background', paint:{'background-color':'#101722','background-opacity':0.54} },'case-missing')
      map.addSource('inspection-scene', { type:'canvas', canvas: photo.canvas, animate:false, coordinates:[[w,n],[e,n],[e,s],[w,s]] })
      map.addLayer({ id:'inspection-scene', type:'raster', source:'inspection-scene', paint:{'raster-fade-duration':0} }, 'case-missing')
      set({photo, photoIssue:undefined, sheet:null, playing:false})
    }
    load().catch(() => {
      if (!c.signal.aborted || c.signal.reason === 'timeout') set({ photoIssue:'failed' })
    }).finally(() => clearTimeout(timeout))
    return () => {
      clearTimeout(timeout)
      c.abort()
      const map = engine.map
      if (map.getLayer('inspection-scene')) map.removeLayer('inspection-scene')
      if (map.getLayer('inspection-exterior')) map.removeLayer('inspection-exterior')
      if (map.getSource('inspection-scene')) map.removeSource('inspection-scene')
    }
  }, [engine, side, entry, frame])
  return null
}

function choosePhoto(observation?: Side) {
  set({ observation, photo:undefined, photoIssue:undefined })
}
function PhotoButtons({ data, locale }: {data: Data; locale: Locale}) {
  const t = translate(locale)
  const current = useCase(s => s.observation)
  const photo = useCase(s => s.photo)
  const issue = useCase(s => s.photoIssue)
  const start = data.entry.start
  if (!start || !crop(data.frame)) return null
  if (+start.slice(0,4) < 2016) return <p className="fa-muted">Sentinel-2 · {t('Fecha anterior a 2016. Consulta Landsat en Escenas.', 'Before 2016. See Landsat in Satellite scenes.', 'Antes de 2016. Consulte Landsat em Cenas.')}</p>
  return <div className="fa-history">
    <div className="fa-line"><b>Sentinel-2</b>
      <div className="seg">{(['before','after'] as const).map(side =>
        <button key={side} data-photo={side} className={current === side ? 'on' : ''} aria-pressed={current === side}
          onClick={() => choosePhoto(current === side ? undefined : side)}>
          {side === 'before' ? t('Antes','Before','Antes') : t('Después','After','Depois')}
        </button>)}</div>
    </div>
    {current && <div className="fa-history-info" role="status">
      {photo ? <><a target="_blank" rel="noreferrer" href={photo.scene.url}>{photo.scene.platform} · {photo.scene.time.slice(0,10)} ↗</a> · {Math.floor(100 * photo.usable)}% {t('útil. Gris excluido.', 'usable. Grey excluded.', 'útil. Cinzento excluído.')}</>
      : issue === 'absent' ? t('Sin una escena con 80 % de píxeles utilizables.', 'No scene with 80% usable pixels.', 'Sem cena com 80% de píxeis úteis.')
      : issue === 'failed' ? t('Servicio sin respuesta. Prueba de nuevo.', 'Imagery unavailable. Please retry.', 'Serviço indisponível. Tente de novo.')
      : t('Comprobando nubes y cobertura…', 'Checking clouds and coverage…', 'A verificar nuvens e cobertura…')}
      <button onClick={() => choosePhoto()} aria-label={t('Cerrar escena','Close scene','Fechar cena')}>×</button>
    </div>}
  </div>
}

function mapCaption(data: Data, k: number, delivery: boolean, locale: Locale) {
  const t = translate(locale)
  if (k < 0) return t('Antes del primer mapa','Before the first ' + extentWord(data),'Antes do primeiro mapa')
  const index = mapNumber(data,k)
  const position = index + t(' de ',' of ',' de ') + data.steps.length
  const ms = activeTimes(data, delivery)[k]
  const date = new Date(ms)
  if (data.unit === 'day') {
    const ymd = locale === 'en' ? when(date.toISOString().slice(0,10)) : date.toLocaleDateString(locale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
    return t('Día ','Burn day ','Dia ') + position + ' · ' + ymd + ' · ' + t('MODIS sin hora','MODIS date, no time of day','MODIS sem hora')
  }
  const time = (locale === 'en' ? stamp(ms) : date.toLocaleDateString(locale,{day:'numeric',month:'short',timeZone:'UTC'}) + ' ' + hm(ms)) + (shortSeries(data) ? seconds(ms) : '') + ' UTC'
  if (data.unit === 'hour') return t('Hora ','Hourly extent ','Hora ') + position + ' · ' + time
  const action = delivery ? t('entrega','delivered','entrega') : t('captura','acquired','captura')
  return t('Mapa ','Map ','Mapa ') + position + ' · ' + action + ' ' + time
}

function Stage({ engine, locale, reference, contrast, retry }: { retry?:()=>void; engine: Engine; locale: Locale; reference?: string | null; contrast?: string | null }) {
  const t = translate(locale)
  const issues = useCase(s=>s.issues)
  const retryExtras = useCase(s=>s.retryExtras)
  const flight = useCase(s => s.flight)
  const clock = useCase(s => s.clock)
  const playing = useCase(s => s.playing)
  useEffect(closeFlight, [clock])
  useEffect(() => { if (playing) closeFlight() }, [playing])
  useEffect(() => () => closeFlight(), [])
  const layout = useLayout()
  const phone = layout === 'phone'
  const data = useCase((s) => s.data)
  const error = useCase((s) => s.error)
  const k = useCase((s) => s.k)
  const hover = useCase((s) => s.hover)
  const peaks = useCase((s) => s.peaks)
  const labelsOn = useCase((s) => s.layers.labels.on)
  const compare = useCase((s) => s.compare)
  const images = useCase((s) => s.images)
  const surfaceOn = useCase((s) => s.layers.surface.on)
  const afterOn = useCase((s) => s.layers.after.on)
  const photo = useCase(s => s.photo)
  const fxOn = useCase((s) => s.layers.fx.on) && !photo
  const back = useCase((s) => s.back)
  const go = useCase((s) => s.go)
  const delivery = useCase((s) => s.delivery)

  // step labels on the terrain: first map, the biggest jumps, the last map and the current one
  const chosen = useMemo(() => {
    if (!data?.dated) return [] as number[]
    const st = data.steps
    const jumps = st.map((s, i) => [i, i ? s.ha - st[i - 1].ha : 0]).sort((a, b) => b[1] - a[1])
    const want = new Set<number>([0, st.length - 1])
    for (const [i] of jumps.slice(0, st.length > 12 ? 3 : 2)) want.add(i)
    return [...want].sort((a, b) => a - b)
  }, [data])
  const steps = data?.steps
  const painter = data?.painter
  const flightRings = useMemo(() => {
    if (!flight || k < 0) return undefined
    return painter ? painter.inspectionRings(k) : steps?.[k]?.rings
  }, [flight, k, painter, steps])
  const given = data?.anchors
  const anchors = useMemo(() => given ?? (steps ? steps.map((s, i) => (i ? head(s, steps[i - 1]) : anchor(s.rings))) : []), [steps, given])
  const marks = useRef<Map<number, { el: HTMLElement; off: () => void }>>(new Map())
  // every label on the terrain, for decluttering: the current map wins, then the last, then the first
  const live = useRef<Map<string, { el: HTMLElement; at: Point; prio: number }>>(new Map())
  useEffect(() => {
    const m = marks.current
    const L = live.current
    if (!data || !labelsOn) return
    const times = activeTimes(data, delivery)
    const make = (i: number) => {
      const at = anchors[i]
      if (!at) return
      const el = document.createElement('div')
      el.className = 'scene-label fa-mark'
      el.innerHTML = `<div class="lbl-event"><span class="ring"></span><span class="txt"><b>${when2(data, times[i], locale)}</b><span class="full">${unitName(data,locale)} ${mapNumber(data,i)} · ${haShort(data.steps[i].ha)}</span></span></div>`
      el.onclick = () => seek(times[i])
      m.set(i, { el, off: engine.marker(el, at, 'top-left') })
      L.set('m' + i, { el, at, prio: i === data.steps.length - 1 ? 3 : i === 0 ? 2 : 1 })
    }
    for (const i of chosen) make(i)
    return () => {
      for (const v of m.values()) v.off()
      m.clear()
      for (const key of [...L.keys()]) if (key.startsWith('m')) L.delete(key)
    }
  }, [data, chosen, anchors, labelsOn, engine, delivery, locale])
  // the current map's label moves with the clock
  useEffect(() => {
    const m = marks.current
    const L = live.current
    if (!data || !labelsOn) return
    const times = activeTimes(data, delivery)
    let extra: (() => void) | undefined
    if (data.dated && k >= 0 && !m.has(k) && anchors[k]) {
      const el = document.createElement('div')
      el.className = 'scene-label fa-mark sel'
      el.innerHTML = `<div class="lbl-event alert"><span class="ring"></span><span class="txt"><b>${when2(data, times[k], locale)}</b><span class="full">${unitName(data,locale)} ${mapNumber(data,k)} · ${haShort(data.steps[k].ha)}</span></span></div>`
      extra = engine.marker(el, anchors[k], 'top-left')
      L.set('cur', { el, at: anchors[k]!, prio: 10 })
    }
    for (const [i, v] of m) {
      v.el.classList.toggle('future', i > k)
      v.el.classList.toggle('sel', i === k)
      v.el.firstElementChild?.classList.toggle('alert', i === k)
      const item = L.get('m' + i)
      if (item) item.prio = i === k ? 10 : i === data.steps.length - 1 ? 3 : i === 0 ? 2 : 1
    }
    return () => {
      extra?.()
      L.delete('cur')
    }
  }, [k, data, anchors, labelsOn, engine, delivery, locale])
  useEffect(() => {
    const run = () => {
      const placed: { x: number; y: number }[] = []
      const width = engine.map.getContainer().clientWidth
      for (const it of [...live.current.values()].sort((a, b) => b.prio - a.prio)) {
        const p = engine.map.project(it.at)
        const flip = p.x > width - 144 && p.x > width / 2
        it.el.classList.toggle('label-left', flip)
        const center = p.x + (flip ? -60 : 60)
        const hit = placed.some((q) => Math.abs(q.x - center) < 128 && Math.abs(q.y - p.y) < 32)
        it.el.classList.toggle('collide', hit)
        if (!hit) placed.push({ x:center, y:p.y })
      }
    }
    let t = 0
    const later = () => {
      if (!t) t = window.setTimeout(() => ((t = 0), run()), 120)
    }
    engine.map.on('move', later)
    engine.map.on('idle', later)
    const first = window.setTimeout(run, 30)
    return () => {
      engine.map.off('move', later)
      engine.map.off('idle', later)
      clearTimeout(t)
      clearTimeout(first)
    }
  }, [engine, data, k, labelsOn, chosen, peaks, locale])
  // summits from the DEM
  useEffect(() => {
    const label=translate(locale)
    const L = live.current
    if (!labelsOn || !peaks.length) return
    const offs = peaks.map((p, i) => {
      const el = document.createElement('div')
      el.className = 'lbl-peak fa-peak'
      el.innerHTML = `<span>▲</span><div>${i === 0 ? label('Cumbre','Summit','Cume') : label('Pico','Peak','Pico')}<b>${n(p.m)} m</b></div>`
      L.set('p' + i, { el, at: [p.lon, p.lat], prio: 0.5 - i * 0.1 })
      return engine.marker(el, [p.lon, p.lat], 'top-left')
    })
    return () => {
      offs.forEach((f) => f())
      for (const key of [...L.keys()]) if (key.startsWith('p')) L.delete(key)
    }
  }, [peaks, labelsOn, engine, locale])

  if (error)
    return (
      <div className="fa-case-error" role="alert">
        <b>This record could not be opened</b>
        <p>{error}</p>
        {retry && <button className="btn-dark" onClick={retry}>{t('Reintentar','Retry','Tentar novamente')}</button>}
        <button className="btn-dark" onClick={() => (back ? back() : go?.({ case: undefined }))}>
          ← Back to the atlas
        </button>
      </div>
    )
  const scene: Analysis['image'] = data?.analysis?.image ?? (data?.scene?.before && { date: data.scene.before.time, products: [data.scene.before.item], source: 'Sentinel-2' })
  const after: Analysis['after'] = data?.analysis?.after ?? (data?.scene?.after && { date: data.scene.after.time, products: [data.scene.after.item], source: 'Sentinel-2' })
  const visibleScene = afterOn && images.after ? after : scene
  const satellite = (s: typeof scene) => /landsat/i.test(s?.source ?? '') ? 'Landsat' : 'Sentinel-2'
  const extra = data
    ? [
        data.entry.credit ? data.entry.source + ' · ' + data.entry.credit + (data.entry.license ? ' (' + data.entry.license + ')' : '') : data.entry.source,
        ...(images.surface || images.after ? [...new Set([scene, after].filter(s => s?.date).map(s => (satellite(s) === 'Landsat' ? 'USGS Landsat ' : 'Contains modified Copernicus Sentinel data ') + s!.date!.slice(0, 4)))] : []),
        ...(photo ? ['Contains modified Copernicus Sentinel data ' + photo.scene.time.slice(0,4) + ' · Microsoft Planetary Computer'] : []),
        ...(data.hotspots.length || data.profile?.firms?.length ? ['NASA FIRMS (MODIS/VIIRS)'] : []),
        ...(data.context?.weather ? ['ERA5 via Open-Meteo'] : []),
        ...(images.land ? ['ESA WorldCover 2021 (CC BY 4.0)'] : []),
      ]
    : []
  // the scene pill adds a second row to the banner; the illustration note then sits below it
  const sceneShown = !!((surfaceOn && images.surface && scene?.date) || (afterOn && images.after && after?.date))
  return (
    <>
      {!data && (
        <div className="fa-opening" role="status">
          <span className="fa-spin" /> {t('Abriendo la ficha…','Opening the record…','A abrir o registo…')}
        </div>
      )}
      <Compass engine={engine} />
      {data && (
        <div className="banner fa-banner" data-record={data.entry.id} data-mode={capabilities(data.entry).mode}>
          {retry && <LoadNotice issues={issues} locale={locale} retry={retryExtras ?? retry} />}
          {data.dated ? (
            <span className="pill">
              <Icon name="calendar" size={12} />
              {mapCaption(data,k,delivery,locale)}
            </span>
          ) : (
            <span className="pill">{capabilities(data.entry).incomplete ? recordLabel(data.entry,locale) : data.steps.length ? t('Perímetro único', 'One mapped perimeter', 'Perímetro único') + ' · ' + range(data.entry, locale) : t('Solo ubicación, sin perímetro','Location only · no outline published','Só localização, sem perímetro')}</span>
          )}
          {reference && data.entry.collection === 'world' && !compare && (
            <ReferenceOverlay key={data.entry.year + '/' + data.entry.id + '/' + reference}
              entry={data.entry} reference={reference}
              clock={clock} atEnd={clock===data.end} playing={playing} blocked={!!flight || !!photo}
              illustrated={fxOn} view={contrast} onSurface={onSurface}
              restore={(time,fx) => {
                seek(time)
                if (fx) setLayer('fx', {on:true})
              }} showFinal={() => {
                seek(data.end)
                setLayer('fx', { on:false })
              }}
              days={data.unit === 'day' ? data.steps.length : 0} engine={engine} locale={locale} go={go} />
          )}
          {photo ? <button className="pill fa-scene-date" onClick={() => choosePhoto()}>{photo.scene.platform} · {photo.scene.time.slice(0,10)} ×</button> : sceneShown ? (
            <span className="pill fa-scene-date" title={visibleScene?.products?.join(', ')}>
              {satellite(visibleScene)}{!(afterOn && after?.date) && (scene?.dates?.length ?? 0) > 1 ? t(' compuesto · hasta ', ' composite · to ', ' composto · até ') : ' · '}
              {when(visibleScene!.date!, locale)} · {afterOn && after?.date ? t('después','after','depois') : scene?.relation === 'reference' ? t('referencia','reference scene','referência') : t('antes','before the fire','antes')}
            </span>
          ) : null}
        </div>
      )}
      {data && phone && fxOn && data.steps.length > 0 && (
        <div className={'fa-fx-note' + (phone ? ' compact' : '') + (sceneShown ? ' below-scene' : '')} role="note" title={FX_NOTE(data)}>
          <Icon name="flame" size={11} />
          <span><b>{t('Fuego ilustrado','Fire illustration','Fogo ilustrado')}</b></span>
          <button aria-label="Turn off the illustrated fire" onClick={() => setLayer('fx', { on: false })}>
            <Icon name="x" size={11} />
          </button>
        </div>
      )}
      {compare && (
        <div className="fa-cmp-pill">
          <i />
          <span>
            Equal scale: <b>{compare.entry.name}</b> · {haShort(compare.ha)}
          </span>
          <button aria-label="Remove comparison" onClick={() => go?.({ against: undefined }, true)}>
            <Icon name="x" size={11} />
          </button>
        </div>
      )}
      {data && !phone && <Legend data={data} locale={locale} />}
      {hover && data && !phone && <CaseTip locale={locale} h={hover} data={data} />}
      {data && flight ? (
        <Suspense fallback={<button className="fa-opening" onClick={closeFlight}>Cancel virtual flight</button>}>
          <Flight engine={engine} entry={data.entry} frame={data.frame} locale={locale} phone={phone}
            rings={flightRings} onClose={closeFlight} />
        </Suspense>
      ) : <CaseControls engine={engine} phone={phone} locale={locale} />}
      <Credits phone={phone} extra={extra} />
    </>
  )
}

function Compass({ engine }: { engine: Engine }) {
  const [bearing, setBearing] = useState(engine.map.getBearing())
  useEffect(() => {
    const f = () => setBearing(engine.map.getBearing())
    engine.map.on('rotate', f)
    return () => {
      engine.map.off('rotate', f)
    }
  }, [engine])
  return (
    <button className="compass fa-compass" onClick={() => engine.resetNorth()} aria-label="Reset north" title="Reset north">
      <svg width="20" height="20" viewBox="0 0 20 20" style={{ transform: `rotate(${-bearing}deg)` }}>
        <path d="M10 2l3.4 9.5L10 9.8l-3.4 1.7z" fill="#fff" />
        <path d="M10 18l-3.4-9.5L10 10.2l3.4-1.7z" fill="rgba(255,255,255,.4)" />
      </svg>
      <span className="n" style={{ transform: `translateX(-50%) rotate(${-bearing}deg)`, transformOrigin: '50% 23px' }}>
        N
      </span>
    </button>
  )
}

function outlineLabel(data: Data, locale: Locale) {
  const t = translate(locale)
  return data.unit === 'hour' ? t('Borde a esta hora','Edge at this hour','Limite nesta hora') : data.unit === 'day' ? t('Borde de este día','Edge on this day','Limite neste dia') : t('Último contorno','Newest map outline','Último contorno')
}

function Legend({ data, locale }: { data: Data; locale: Locale }) {
  const t = translate(locale)
  const dateLabel = (ms:number) => locale === 'en' ? day(ms) : new Date(ms).toLocaleDateString(locale,{month:'short',day:'numeric',timeZone:'UTC'})
  const scar = useCase(s => s.layers.scar.on)
  const front = useCase(s => s.layers.front.on)
  const fire = useCase((s) => s.layers.fire.on) && (data.hotspots.length > 0 || !!data.profile?.firms?.length)
  const undatedOn = useCase((s) => s.layers.undated.on)
  const land = useCase((s) => s.layers.land.on && !!s.images.land)
  const dnbr = useCase((s) => s.layers.dnbr.on && !!s.images.dnbr)
  const fx = useCase(s => s.layers.fx.on && !s.photo)
  if (!data.steps.length) return null
  return (
    <div className="fa-legend" aria-label={t('Leyenda','Legend','Legenda')}>
      {fx ? (
        <>
          <div className="fa-fx-note fa-legend-h" role="note" title={FX_NOTE(data)}>
            <Icon name="flame" size={12} />
            <b>{t('Fuego ilustrado','Fire illustration','Fogo ilustrado')}</b>
            <button aria-label="Turn off the illustrated fire" onClick={() => setLayer('fx', { on: false })}>
              <Icon name="x" size={11} />
            </button>
          </div>
          {scar && <div className="fa-legend-row">
            <i className="char" /> {data.dated ? t('Área en este paso','Burned by this step','Área neste passo') : t('Perímetro','Mapped perimeter','Perímetro')}
          </div>}
          {(data.dated ? front : scar) && <div className="fa-legend-row">
            <i className="glow" /> {data.dated ? t('Borde más reciente','Newest mapped edge','Limite mais recente') : t('Contorno ilustrado','Glow along the outline','Contorno ilustrado')}
          </div>}
          <div className="fa-legend-note">{t('Sin medida de intensidad o velocidad','No observed intensity or spread rate','Sem medição de intensidade ou velocidade')}</div>
        </>
      ) : data.dated ? (
        <>
          <div className="fa-legend-h">{data.unit === 'day' ? t('Día de quema','Burn day','Dia de queima') : data.order ? t('Primera entrega','First delivered','Primeira entrega') : t('Primer mapa','First mapped','Primeiro mapa')}</div>
          <div className="fa-ramp" style={{ background: rampCss }} />
          <div className="fa-legend-x">
            <span>{dateLabel(data.times[0])}</span>
            <span>{dateLabel(data.times[data.times.length - 1])}</span>
          </div>
        </>
      ) : scar && (
        <div className="fa-legend-row">
          <i className="char" /> {t('Perímetro cartografiado','Mapped perimeter','Perímetro cartografado')}
        </div>
      )}
      {data.dated && !fx && front && (
        <div className="fa-legend-row">
          <i className="front" /> {outlineLabel(data,locale)}
        </div>
      )}
      {undatedOn && data.undatedCells && (
        <div className="fa-legend-row">
          <i style={{ background: 'rgba(98,204,228,.6)' }} /> {t('Sin fecha de quema','No burn date','Sem data de queima')}
        </div>
      )}
      {fire && (
        <div className="fa-legend-row">
          <i className="fire" /> {t('Detección por satélite','Satellite detection','Deteção por satélite')}
        </div>
      )}
      {land && (
        <div className="fa-legend-row">
          <i style={{ background: 'conic-gradient(#006400 0 30%, #ffbb22 0 55%, #ffff4c 0 75%, #f096ff 0)' }} /> {t('Cobertura del suelo 2021','Land cover 2021','Ocupação do solo 2021')}
        </div>
      )}
      {dnbr && (
        <div className="fa-legend-row">
          <i style={{ background: 'linear-gradient(90deg,' + DNBR.map((d) => d[1]).join(',') + ')' }} /> dNBR 0.1 → 1
        </div>
      )}
    </div>
  )
}

function CaseTip({ h, data, locale }: { h: CaseHover; data: Data; locale:Locale }) {
  const t=translate(locale)
  const delivery = useCase((s) => s.delivery)
  const times = activeTimes(data, delivery)
  return (
    <div className="hovertip fa-tip" style={{ left: h.x, top: h.y }}>
      {h.hotspot ? (
        <>
          <div>
            <span className="dot burn" />
            <b>{h.hotspot.sensor} · {t('detección','detection','deteção')}</b>
          </div>
          <div>
            {when(h.hotspot.time.length === 17 ? h.hotspot.time.replace('Z', ':00Z') : h.hotspot.time, locale)} · {num(h.hotspot.frp, 1)} MW
          </div>
        </>
      ) : h.step != null ? (
        <div>
          <span className="dot burn" />
          {data.dated ? (
            <>
              {data.unit === 'hour' ? t('En la huella desde','In the extent since','No perímetro desde') :
                data.unit === 'day' ? t('Fecha MODIS','MODIS date','Data MODIS') :
                delivery ? t('Primera entrega','First delivered','Primeira entrega') : t('Primer mapa','First mapped','Primeiro mapa')}{' '}
              <b>{when2(data, times[h.step], locale) + utc(data)}</b> · {unitName(data,locale)} {mapNumber(data,h.step)}
            </>
          ) : (
            <b>{t('Dentro del perímetro cartografiado','Inside the mapped perimeter','Dentro do perímetro cartografado')}</b>
          )}
        </div>
      ) : null}
      <div className="c">
        {h.elevation != null ? n(h.elevation) + ' m · ' : ''}
        {h.lngLat[1].toFixed(4)}°, {h.lngLat[0].toFixed(4)}°
      </div>
    </div>
  )
}

function Scale({ engine }: { engine: Engine }) {
  const [s, setS] = useState<{ w: number; label: string }>()
  useEffect(() => {
    const f = () => {
      const m = engine.map
      const lat = m.getCenter().lat
      const mpp = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** m.getZoom())
      const target = mpp * 90
      const p = 10 ** Math.floor(Math.log10(target))
      const nice = [1, 2, 2.5, 5, 10].map((k) => k * p).filter((v) => v <= target).pop() ?? p
      setS({ w: nice / mpp, label: nice >= 1000 ? nice / 1000 + ' km' : nice + ' m' })
    }
    f()
    engine.map.on('move', f)
    return () => {
      engine.map.off('move', f)
    }
  }, [engine])
  if (!s) return null
  return (
    <div className="scalebar" aria-hidden="true">
      <div className="nums">
        <span>0</span>
        <span>{s.label}</span>
      </div>
      <div className="bar" style={{ width: s.w }} />
    </div>
  )
}

function CaseControls({ engine, phone, locale }: { engine: Engine; phone: boolean; locale: Locale }) {
  const t = translate(locale)
  const flight = t('Vuelo virtual 3D', 'Virtual 3D flight', 'Voo virtual 3D')
  const [pitch, setPitch] = useState(engine.map.getPitch())
  const orbit = useCase((s) => s.orbit)
  const [reduceMotion, setReduceMotion] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const changed = () => {
      if (media.matches) set({ orbit: false })
      setReduceMotion(media.matches)
    }
    media.addEventListener('change', changed)
    return () => media.removeEventListener('change', changed)
  }, [])
  const data = useCase((s) => s.data)
  const ex = useCase((s) => s.exaggeration)
  const terrainOn = useCase((s) => s.layers.terrain.on)
  const fx = useCase(s => s.layers.fx.on && !s.photo)
  useEffect(() => {
    const f = () => setPitch(engine.map.getPitch())
    engine.map.on('pitch', f)
    return () => {
      engine.map.off('pitch', f)
    }
  }, [engine])
  const frame = () => engine.comparisonFrame ? engine.comparisonFrame() : data && engine.flyToBox(data.frame, { focus: true, pitch: Math.max(45, pitch), bearing: engine.map.getBearing(), maxZoom: 16, duration: 1400, extra: 36 })
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch?.(() => {})
  const exs = [1, 1.6, 2.5, 3.5]
  return (
    <div className="mapctl fa-ctl case">
      {!phone && <Scale engine={engine} />}
      {data && <div className="ctlgrp">
        <button className="fa-fly" title={flight} aria-label={flight} onClick={() => {
          engine.orbit(false)
          if (!terrainOn) setLayer('terrain', { on: true })
          set({ playing: false, orbit: false, sheet: null, hover: null, flight: true })
        }}>
          <Icon name="drone" size={15} /> {phone ? t('Vuelo', 'Fly', 'Voo') : flight}
        </button>
      </div>}
      <div className="ctlgrp" role="group" aria-label="View">
        <button className={pitch < 5 ? 'on' : ''} aria-pressed={pitch < 5} onClick={() => engine.map.easeTo({ pitch: 0, duration: 900 })}>
          2D
        </button>
        <button className={pitch >= 5 ? 'on' : ''} aria-pressed={pitch >= 5} onClick={() => engine.map.easeTo({ pitch: 62, duration: 900 })}>
          3D
        </button>
      </div>
      <div className="ctlgrp zoom" role="group" aria-label="Zoom and relief">
        <button onClick={() => engine.zoomBy(-1)} aria-label="Zoom out">
          −
        </button>
        <button
          className="fa-ex"
          title="Vertical exaggeration of the terrain"
          aria-label={'Relief ' + ex + '×'}
          onClick={() => {
            if (!terrainOn) setLayer('terrain', { on: true })
            set({ exaggeration: exs[(exs.indexOf(ex) + 1) % exs.length] ?? 1.6 })
          }}
        >
          {terrainOn ? ex.toFixed(1) + '×' : 'flat'}
        </button>
        <button onClick={() => engine.zoomBy(1)} aria-label="Zoom in">
          +
        </button>
      </div>
      {!!data?.steps.length && (
        <div className="ctlgrp" role="group" aria-label="Rendering">
          <button className={'fa-fx-btn' + (fx ? ' on' : '')} aria-pressed={fx} onClick={() => setLayer('fx', { on: !fx })} title={'Illustrated fire: ' + FX_NOTE(data)} aria-label="Illustrated fire">
            <Icon name="flame" size={14} />
          </button>
        </div>
      )}
      <div className="ctlgrp">
        <button disabled={reduceMotion} className={orbit ? 'on' : ''} aria-pressed={orbit} onClick={() => set({ orbit: !orbit })} title={reduceMotion ? 'Orbit unavailable with reduced motion' : 'Orbit slowly around the fire'} aria-label="Orbit">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
            <ellipse cx="8" cy="8" rx="6.5" ry="3.2" />
            <path d="M12.6 5.2l1.4 0.4-.5 1.4" />
          </svg>
        </button>
        <button onClick={frame} title="Frame the whole fire" aria-label="Frame the fire">
          <Icon name="target" size={14} />
        </button>
        {!phone && (
          <button className="fs" onClick={full} title="Full screen" aria-label="Full screen">
            <Icon name="full" size={14} />
          </button>
        )}
      </div>
    </div>
  )
}

// ================================================================ bottom: timeline, charts, key events
function Bottom({ engine, locale }: { engine: Engine; locale: Locale }) {
  const layout = useLayout()
  const data = useCase((s) => s.data)
  const error = useCase((s) => s.error)
  if (error) return <div className="bottom fa-bottom empty" />
  if (!data)
    return (
      <div className="bottom fa-bottom loading-b">
        <div className="fa-skel" />
      </div>
    )
  if (!data.dated) return <Single key={data.entry.id} engine={engine} locale={locale} data={data} phone={layout === 'phone'} />
  if (layout === 'phone') return <PhoneBar data={data} locale={locale} />
  return (
    <div className="bottom fa-bottom">
      <div className="tl">
        <Timeline locale={locale} data={data} />
        <Charts data={data} />
      </div>
      <Events data={data} />
    </div>
  )
}

function tabLabels(locale: Locale): Record<string,string> {
  const t = translate(locale)
  return {
    charts: t('Gráficos','Charts','Gráficos'), events: t('Hitos','Key events','Eventos'),
    layers: t('Capas','Layers','Camadas'), analysis: t('Análisis','Analysis','Análise'),
    evidence: t('Evidencia','Evidence','Evidência'), about: t('Acerca de','About','Sobre'),
  }
}

function PhoneBar({ data, locale }: { data: Data; locale: Locale }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current!
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--pbar-h', el.offsetHeight + 'px'))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div className="fa-pbar" ref={ref}>
      <Timeline locale={locale} data={data} compact />
      <PhoneTabs locale={locale} />
    </div>
  )
}
function PhoneTabs({locale}: {locale:Locale}) {
  const labels = tabLabels(locale)
  const sheet = useCase((s) => s.sheet)
  const go = useCase((s) => s.go)
  const collection = useCase((s) => s.data?.entry.collection)
  const research = collection === 'europe' || collection === 'incident'
  const tabs: [string, string][] = [
    ['charts', labels.charts],
    ['events', labels.events],
    ['layers', labels.layers],
    ...(research
      ? ([
          ['analysis', labels.analysis],
          ['evidence', labels.evidence],
        ] as [string, string][])
      : []),
    ['about', labels.about],
  ]
  return (
    <div className="sheet-tabs fa-ptabs" role="tablist">
      {tabs.map(([id, label]) => (
        <button key={id} role="tab" aria-selected={sheet === id} className={sheet === id ? 'on' : ''} onClick={() => { go?.({ tool:undefined }, true); set({ sheet: sheet === id ? null : id }) }}>
          {label}
        </button>
      ))}
    </div>
  )
}

function Timeline({ data, compact, locale }: { data: Data; compact?: boolean; locale:Locale }) {
  const tr=translate(locale)
  const previous=tr('Mapa anterior','Previous map','Mapa anterior')
  const next=tr('Mapa siguiente','Next map','Mapa seguinte')
  const clock = useCase((s) => s.clock)
  const k = useCase((s) => s.k)
  const playing = useCase((s) => s.playing)
  const speed = useCase((s) => s.speed)
  const delivery = useCase((s) => s.delivery)
  const track = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  useDismiss(menu, () => setMenu(false), menuRef)
  const times = activeTimes(data, delivery)
  const span = Math.max(1, data.end - data.start)
  const x = (t: number) => ((t - data.start) / span) * 100
  const ticks = useMemo(() => {
    const out: { t: number; label: string; sub?: string }[] = []
    const hours = span / H
    const stepH = tickHours(hours)
    const first = Math.ceil(data.start / (stepH * H)) * stepH * H
    for (let t = first; t <= data.end; t += stepH * H) out.push({ t, label: stepH < 24 ? hm(t) : day(t,locale), sub: stepH < 24 && new Date(t).getUTCHours() === 0 ? day(t,locale) : undefined })
    return out
  }, [data, span, locale])
  // detections along the track, binned
  const bins = useMemo(() => {
    if (!data.hotspots.length && !data.signals?.length) return []
    const nb = 120,
      out = new Array(nb).fill(0)
    for (const p of data.hotspots) {
      const i = Math.floor(((data.origin + p.h * H - data.start) / span) * nb)
      if (i >= 0 && i < nb) out[i] += 1
    }
    // FIRMS days inside a GlobFire perimeter: counts at the first detection of each day
    const t0 = Date.parse(data.entry.start.slice(0, 10) + 'T00:00:00Z')
    for (const [d, , first, , count] of data.signals ?? []) {
      const i = Math.floor(((t0 + d * 24 * H + first * 60000 - data.start) / span) * nb)
      if (i >= 0 && i < nb) out[i] += count
    }
    const peak = Math.max(1, ...out)
    return out.map((v) => v / peak)
  }, [data, span])
  const drag = (e: React.PointerEvent) => {
    const el = track.current!
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent | React.PointerEvent) => {
      const r = el.getBoundingClientRect()
      const f = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width))
      let t = data.start + f * span
      // snap to a map when close to it
      for (const m of times) if (Math.abs(x(m) - f * 100) < 0.8) t = m
      seek(t)
    }
    move(e)
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  const span0 = (data.times[data.times.length - 1] - data.times[0]) / H
  return (
    <div className={'tl-top fa-tl' + (compact ? ' compact' : '')}>
      {!compact && (
        <div className="tl-head">
          <span className="fa-tl-title">
            {tr('Cronología','Timeline','Cronologia')}
            {data.delivered && (
              <span className="fa-clock" role="group" aria-label={tr('Reloj','Clock','Relógio')}>
                <button className={!delivery ? 'on' : ''} aria-pressed={!delivery} onClick={() => switchAxis(false)}>
                  {tr('Captura','Acquired','Captura')}
                </button>
                <button className={delivery ? 'on' : ''} aria-pressed={delivery} onClick={() => switchAxis(true)}>
                  {tr('Entrega','Delivered','Entrega')}
                </button>
              </span>
            )}
            <small className="fa-tl-sub" title={data.unit==='day' ? tr('MODIS sin hora','MODIS dates, no time of day','MODIS sem hora') : tr('Sin interpolación','No interpolation','Sem interpolação')}>
              {day(data.start,locale)} – {day(data.end,locale)}, {new Date(data.end).getUTCFullYear()} ·{' '}
              {data.unit === 'hour'
                ? n(data.steps.length) + tr(' mapas horarios en ',' hourly extents over ',' mapas horários em ') + duration(span0) + tr(' · reconstrucción horaria',' · each hour as reconstructed',' · reconstrução horária')
                : data.unit === 'day'
                  ? data.steps.length + tr(' días de quema en ',' burn days over ',' dias de queima em ') + duration(span0) + tr(' · MODIS sin hora',' · MODIS dates, no time of day',' · MODIS sem hora')
                  : data.steps.length + tr(' mapas fechados en ',' dated maps over ',' mapas datados em ') + duration(span0) + tr(' · sin interpolación',' · nothing is drawn between maps',' · sem interpolação')}
            </small>
          </span>
        </div>
      )}
      <div className="tl-row">
        <div className="tl-ctrl">
          <button onClick={() => stepBy(-1)} aria-label={previous} title={previous+' (←)'}>
            <Icon name="prev" size={11} />
          </button>
          <button className="on fa-play" onClick={togglePlay} aria-label={playing ? tr('Pausa','Pause','Pausa') : tr('Reproducir','Play','Reproduzir')} title={tr('Reproducir o pausar (espacio)','Play / pause (space)','Reproduzir ou pausar (espaço)')}>
            <Icon name={playing ? 'pause' : 'play'} size={12} />
          </button>
          <button onClick={() => stepBy(1)} aria-label={next} title={next+' (→)'}>
            <Icon name="step" size={11} />
          </button>
          <div className="fa-speed" ref={menuRef}>
            <button className="speed" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              {speed===0?tr('Mapa a mapa','Map by map','Mapa a mapa'):speedLabel(speed)} <Icon name="chev" size={10} />
            </button>
            {menu && (
              <div className="menu-pop fa-speed-menu" role="menu">
                {[0, ...(shortSeries(data) ? shortSpeeds : SPEEDS)].map((s) => (
                  <button
                    key={s}
                    role="menuitemradio"
                    aria-checked={s === speed}
                    onClick={() => {
                      set({ speed: s })
                      setMenu(false)
                    }}
                  >
                    {s===0?tr('Mapa a mapa','Map by map','Mapa a mapa'):speedLabel(s)}
                    <small>{s === 0 ? tr('un mapa por segundo','one map a second','um mapa por segundo') : tr('duración total ','whole record in ','duração total ') + playTime(span / H / s)}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="track" ref={track} onPointerDown={drag} role="slider" aria-label={tr('Tiempo de reproducción','Replay time','Tempo de reprodução')} aria-valuemin={data.start} aria-valuemax={data.end} aria-valuenow={clock} aria-valuetext={when2(data,clock,locale) + utc(data)} tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') { e.preventDefault(); stepBy(1) }
            if (e.key === 'ArrowLeft') { e.preventDefault(); stepBy(-1) }
            if (e.key === 'Home') { e.preventDefault(); seek(data.start) }
            if (e.key === 'End') { e.preventDefault(); seek(data.end) }
          }}>
          {bins.length > 0 && (
            <div className="fa-fires" aria-hidden="true">
              {bins.map((v, i) => (v ? <i key={i} style={{ left: (i / bins.length) * 100 + '%', height: 2 + v * 9, width: 100 / bins.length + '%' }} /> : null))}
            </div>
          )}
          <div className="rail">
            <div className="fill" style={{ width: x(clock) + '%' }} />
          </div>
          {data.unit !== 'hour' && times.length <= 120 && times.map((t, i) => (
            <span key={i} className={'fa-map-mk' + (i <= k ? ' past' : '') + (i === k ? ' cur' : '')} style={{ left: x(t) + '%' }} title={unitName(data,locale)+' ' + mapNumber(data,i) + ' · ' + when2(data,t,locale) + utc(data) + ' · ' + area(data.steps[i].ha)} />
          ))}
          <div className="handle" style={{ left: x(clock) + '%' }} />
          <div className="bubble" style={{ left: `clamp(62px, ${x(clock)}%, calc(100% - 62px))` }}>
            {data.unit === 'day' ? day(clock,locale) + tr(' · día ',' · day ',' · dia ') + (k + 1) : when2(data,clock,locale) + ' UTC'}
          </div>
          {!compact && (
            <div className="ticks">
              {ticks.map((t) => (
                <span key={t.t} className="tick" style={{ left: x(t.t) + '%' }}>
                  {t.label}
                  {t.sub && <b>{t.sub}</b>}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

type Third = 'frp' | 'wind' | 'rh' | 'temp' | 'det' | 'peak'
function Charts({ data }: { data: Data }) {
  const clock = useCase((s) => s.clock)
  const delivery = useCase((s) => s.delivery)
  const compare = useCase((s) => s.compare)
  const times = activeTimes(data, delivery)
  const x0 = data.start
  const hx = (t: number) => (t - x0) / H
  const domain: [number, number] = [0, (data.end - data.start) / H]
  const xTicks = useMemo(() => {
    const hours = domain[1]
    const stepH = tickHours(hours) * (hours > 24 * 5 ? 2 : 1)
    const out: { x: number; label: string }[] = []
    for (let t = Math.ceil(x0 / (stepH * H)) * stepH * H; t <= data.end; t += stepH * H) out.push({ x: hx(t), label: stepH < 24 ? hm(t) : day(t) })
    return out
  }, [data]) // eslint-disable-line react-hooks/exhaustive-deps
  const areaPts = useMemo(() => {
    const p: Pt[] = []
    data.steps.forEach((s, i) => {
      if (i) p.push({ x: hx(times[i]) - 1e-6, y: data.steps[i - 1].ha })
      p.push({ x: hx(times[i]), y: s.ha })
    })
    if (times[times.length - 1] < data.end) p.push({ x: domain[1], y: data.steps[data.steps.length - 1].ha })
    return p
  }, [data, delivery]) // eslint-disable-line react-hooks/exhaustive-deps
  // burn days have no time of day: growth per day, not per hour
  const per = data.unit === 'day' ? 24 : 1
  const growth = useMemo(() => {
    const p: Pt[] = []
    for (let i = 1; i < data.steps.length; i++) {
      const gap = (data.times[i] - data.times[i - 1]) / H / per
      const change = data.steps[i].ha - data.steps[i - 1].ha
      const v = delivery ? change : gap > 0 ? Math.max(0, change) / gap : null
      p.push({ x: hx(times[i - 1]), y: v }, { x: hx(times[i]) - 1e-6, y: v })
    }
    return p
  }, [data, delivery]) // eslint-disable-line react-hooks/exhaustive-deps
  const cmpPts = useMemo(() => (compare ? compare.pts.map((p) => ({ x: p.x + hx(data.times[0]), y: p.y })).filter((p) => p.x <= domain[1] * 1.02) : null), [compare, data]) // eslint-disable-line react-hooks/exhaustive-deps
  const hasFire = data.hotspots.length > 0
  const hasWx = !!data.context?.weather?.rows?.length
  const hasDays = !!data.signals?.length
  const [requested, setThird] = useState<Third>()
  const third = requested && (requested === 'det' || requested === 'peak' ? hasDays : requested === 'frp' ? hasFire : hasWx)
    ? requested : hasDays ? 'det' : hasFire ? 'frp' : 'wind'
  const thirdPts = useMemo((): Pt[] => {
    if (third === 'det' || third === 'peak') {
      // one bar per UTC day with FIRMS detections inside the perimeter
      const t0 = Date.parse(data.entry.start.slice(0, 10) + 'T00:00:00Z')
      const out: Pt[] = []
      for (const [d, , , , count, peak] of data.signals ?? []) {
        const x = hx(t0 + d * 24 * H)
        out.push({ x: x - 1e-6, y: 0 }, { x, y: third === 'det' ? count : peak }, { x: x + 24 - 1e-6, y: third === 'det' ? count : peak }, { x: x + 24, y: 0 })
      }
      return out
    }
    if (third === 'frp') {
      // summed fire radiative power per 3 h window
      const w = domain[1] > 72 ? 6 : domain[1] > 24 ? 3 : 1
      const nb = Math.ceil(domain[1] / w) + 1
      const sum = new Array(nb).fill(0)
      for (const p of data.hotspots) {
        const i = Math.floor(hx(data.origin + p.h * H) / w)
        if (i >= 0 && i < nb) sum[i] += p.frp
      }
      return sum.map((v, i) => ({ x: i * w + w / 2, y: v }))
    }
    const field = third === 'wind' ? 'wind_speed_10m' : third === 'rh' ? 'relative_humidity_2m' : 'temperature_2m'
    return weatherSeries(data.context, field)
      .filter((r) => r.t >= data.start - H && r.t <= data.end + H)
      .map((r) => ({ x: hx(r.t), y: r.v }))
  }, [third, data]) // eslint-disable-line react-hooks/exhaustive-deps
  const cursor = hx(clock)
  const thirdMeta: Record<Third, [string, string, string, string]> = {
    frp: ['Fire power', 'MW · FIRMS', 'EXTERNAL', '#d9822b'],
    wind: ['Wind', 'km/h · ERA5', 'EXTERNAL', '#3b82c4'],
    rh: ['Humidity', '% · ERA5', 'EXTERNAL', '#4f7a3a'],
    temp: ['Temperature', '°C · ERA5', 'EXTERNAL', '#c2410c'],
    det: ['Detections', 'per day · FIRMS', 'EXTERNAL', '#d9822b'],
    peak: ['Peak detection', 'MW · FIRMS', 'EXTERNAL', '#c2410c'],
  }
  const tm = thirdMeta[third]
  const dateOf = (s: Step) => delivery && s.delivered ? s.delivered : s.time
  const save = (name: string, header: string[], rows: (string | number | null)[][]) => downloadCsv(data.entry.id + '-' + name + '.csv', header, rows)
  return (
    <div className="charts">
      <div className="chart">
        <div className="chart-h">
          <span>
            Mapped area <small>{data.approx ? '(ha, ≈ cell share)' : '(ha)'}</small> <span className={'prov ' + (data.approx ? 'derived' : 'real')}>{data.approx ? 'DERIVED' : 'MAPPED'}</span>
          </span>
          <button className="fa-dl" aria-label="Download mapped areas" onClick={() => save('areas', [delivery ? 'delivery_utc' : 'time_utc', 'mapped_ha'], data.steps.map((s) => [dateOf(s), s.ha]))}>
            <Icon name="download" size={12} />
          </button>
        </div>
        <MiniChart pts={areaPts} pts2={cmpPts} color2="#2b8fb3" cursor={cursor} color="#d2402a" kind="area" xTicks={xTicks} domain={domain} label="Mapped area at each map" />
      </div>
      <div className="chart">
        <div className="chart-h">
          <span>
            {delivery ? 'Delivered change' : 'Net growth'} <small>{delivery ? '(ha)' : data.unit === 'day' ? '(ha/day)' : data.unit === 'hour' ? '(ha/h)' : '(ha/h between maps)'}</small> <span className="prov derived">DERIVED</span>
          </span>
          <button
            className="fa-dl"
            aria-label="Download growth"
            onClick={() => save('growth', delivery
              ? ['from_delivery_utc', 'to_delivery_utc', 'net_ha', 'hours_between_deliveries']
              : ['from_utc', 'to_utc', 'net_ha', 'hours', 'ha_per_hour'], data.steps.slice(1).map((s, i) => {
                const gap = (times[i + 1] - times[i]) / H
                const change = s.ha - data.steps[i].ha
                const row = [dateOf(data.steps[i]), dateOf(s), +change.toFixed(3), +gap.toFixed(3)]
                return delivery ? row : [...row, gap > 0 ? +(change / gap).toFixed(3) : null]
              }))}
          >
            <Icon name="download" size={12} />
          </button>
        </div>
        <MiniChart pts={growth} cursor={cursor} color="#ea7a2c" kind="area" xTicks={xTicks} domain={domain} label={delivery ? 'Change in mapped area between deliveries, hectares' : 'Net mapped growth per hour'} />
      </div>
      <div className="chart">
        <div className="chart-h">
          <span className="fa-third">
            {hasFire || hasWx || hasDays ? (
              <select aria-label="Third chart" value={third} onChange={(e) => setThird(e.target.value as Third)}>
                {hasDays && <option value="det">Detections</option>}
                {hasDays && <option value="peak">Peak detection</option>}
                {hasFire && <option value="frp">Fire power</option>}
                {hasWx && <option value="wind">Wind</option>}
                {hasWx && <option value="rh">Humidity</option>}
                {hasWx && <option value="temp">Temperature</option>}
              </select>
            ) : (
              tm[0]
            )}{' '}
            <small>({tm[1]})</small> <span className="prov">{tm[2]}</span>
          </span>
          <button className="fa-dl" disabled={!thirdPts.some(p => p.y != null)} aria-label="Download series" onClick={() => save(third, ['hours_from_start', third], thirdPts.map((p) => [+p.x.toFixed(3), p.y]))}>
            <Icon name="download" size={12} />
          </button>
        </div>
        {hasFire || hasWx || hasDays ? (
          <MiniChart pts={thirdPts} cursor={cursor} color={tm[3]} kind={third === 'frp' || third === 'det' || third === 'peak' ? 'area' : 'line'} zero={third !== 'temp'} xTicks={xTicks} domain={domain} label={tm[0]} />
        ) : (
          <p className="fa-nochart">No satellite detections or weather published for this record.</p>
        )}
      </div>
    </div>
  )
}

interface Ev {
  t: number
  icon: string
  title: string
  color?: string
}
function useEvents(data: Data) {
  const delivery = useCase((s) => s.delivery)
  return useMemo(() => {
    const times = activeTimes(data, delivery)
    const out: Ev[] = []
    const st = data.steps
    const pre = data.approx ? '≈' : ''
    out.push({ t: times[0], icon: 'map', title: 'First ' + extentWord(data) + ' · ' + pre + haShort(st[0].ha) })
    for (const th of [100, 1000, 10000, 50000]) {
      const i = st.findIndex((s) => s.ha >= th)
      if (i > 0 && st[0].ha < th) out.push({ t: times[i], icon: 'area', title: 'Passes ' + n(th) + ' ha' })
    }
    let best = -1,
      gain = 0
    for (let i = 1; i < st.length; i++)
      if (st[i].ha - st[i - 1].ha > gain) {
        gain = st[i].ha - st[i - 1].ha
        best = i
      }
    if (best > 0 && st.length > 2) out.push({ t: times[best], icon: 'delta', title: 'Largest jump +' + pre + haShort(gain), color: '#d2402a' })
    if (data.signals?.length) {
      const t0 = Date.parse(data.entry.start.slice(0, 10) + 'T00:00:00Z')
      const first = data.signals[0]
      out.push({ t: t0 + first[0] * 24 * H + first[2] * 60000, icon: 'flame', title: 'First FIRMS detection', color: '#ea7a2c' })
      // the peak carries no acquisition minute: it belongs to its day, not to an hour
      const peak = data.signals.reduce((a, b) => ((b[5] ?? -1) > (a[5] ?? -1) ? b : a))
      if (peak[5] != null && peak[5] > 0) out.push({ t: t0 + peak[0] * 24 * H, icon: 'flame', title: 'Peak detection ' + num(peak[5]) + ' MW (that day)', color: '#ea7a2c' })
    }
    if (data.hotspots.length) {
      const first = data.hotspots.reduce((a, b) => (b.h < a.h ? b : a))
      out.push({ t: data.origin + first.h * H, icon: 'flame', title: 'First detection · ' + first.sensor, color: '#ea7a2c' })
      const peak = data.hotspots.reduce((a, b) => (b.frp > a.frp ? b : a))
      if (peak.frp > 0) out.push({ t: data.origin + peak.h * H, icon: 'flame', title: 'Peak FRP ' + num(peak.frp) + ' MW', color: '#ea7a2c' })
    }
    const wx = data.context?.weather
    if (wx?.rows?.length) {
      const rh = weatherSeries(data.context, 'relative_humidity_2m').filter((r) => r.t >= data.times[0] && r.t <= data.times[times.length - 1] && r.v != null)
      const wind = weatherSeries(data.context, 'wind_speed_10m').filter((r) => r.t >= data.times[0] && r.t <= data.times[times.length - 1] && r.v != null)
      if (rh.length) {
        const m = rh.reduce((a, b) => (b.v! < a.v! ? b : a))
        out.push({ t: m.t, icon: 'tri', title: 'Driest hour · ' + m.v + '% RH', color: '#b8641c' })
      }
      if (wind.length) {
        const m = wind.reduce((a, b) => (b.v! > a.v! ? b : a))
        const w = weatherAt(data.context, m.t)
        out.push({ t: m.t, icon: 'tri', title: 'Wind peak ' + num(m.v) + ' km/h' + (w?.dir != null ? ' ' + compass(w.dir) : ''), color: '#3b82c4' })
      }
    }
    if (st.length > 1) out.push({ t: times[times.length - 1], icon: 'map', title: 'Last ' + extentWord(data) + ' · ' + pre + haShort(st[st.length - 1].ha) })
    return out.sort((a, b) => a.t - b.t)
  }, [data, delivery])
}
function Events({ data, flat }: { data: Data; flat?: boolean }) {
  const clock = useCase((s) => s.clock)
  const events = useEvents(data)
  const cur = events.reduce((c, e, i) => (e.t <= clock ? i : c), -1)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector('.ev.sel')?.scrollIntoView({ block: 'nearest' })
  }, [cur])
  return (
    <div className={'events' + (flat ? ' flat' : '')}>
      {!flat && (
        <div className="events-h">
          Key events <small className="muted">from the data</small>
        </div>
      )}
      <div className="scroll" ref={list}>
        {events.map((e, i) => (
          <div key={i} className={'ev' + (i === cur ? ' sel' : '') + (e.t > clock ? ' future' : '')} role="button" tabIndex={0} onClick={() => seek(e.t)} onKeyDown={(ev) => ev.key === 'Enter' && seek(e.t)}>
            <Icon name={e.icon} size={13} color={e.t > clock ? '#b9b1a5' : e.color ?? '#4a453e'} fill={e.icon === 'flame' || e.icon === 'tri'} />
            <span className="ev-title">{e.title}</span>
            <span className="t">{when2(data, e.t)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function Single({ data, phone, engine, locale }: { data: Data; phone: boolean; engine: Engine; locale: Locale }) {
  const fireOn = useCase(s => s.layers.fire.on)
  const t = translate(locale)
  const e = data.entry
  const last = data.steps[data.steps.length - 1]
  const prof = data.profile
  const perim = prof?.perimeterM != null ? prof.perimeterM / 1000 : last ? perimeterKm(last.rings) : null
  const sheet = useCase((s) => s.sheet)
  const go = useCase((s) => s.go)
  return (
    <div className={'bottom fa-bottom single' + (phone ? ' phone' : '')}>
      <div className="fa-single">
        <div className="kpis fa-kpis">
          <div>
            <div className="v">{prof?.areaHa != null ? num(prof.areaHa, prof.areaHa < 10 ? 2 : prof.areaHa < 100 ? 1 : 0) + ' ha' : e.ha ? haShort(e.ha) : '—'}</div>
            <div className="l">{prof?.areaHa != null ? phone ? t('Área medida','Geometry area','Área medida') : t('Área medida · EFFIS ≈ ', 'Geometry area · EFFIS ', 'Área medida · EFFIS ≈ ') + n(e.ha) + (locale === 'en' ? ' ha rounded' : ' ha') : last ? t('Área cartografiada', 'Mapped area', 'Área cartografada') : t('Área publicada', 'Reported area', 'Área publicada')}</div>
          </div>
          <div>
            <div className="v">{perim ? (perim < 1 ? num(perim * 1000) + ' m' : num(perim, perim < 10 ? 1 : 0) + ' km') : '—'}</div>
            <div className="l">{prof?.perimeterM != null ? t('Perímetro geodésico','Geodesic perimeter','Perímetro geodésico') : t('Longitud del contorno','Perimeter of the outline','Comprimento do contorno')}</div>
          </div>
          <div>
            <div className="v fa-v-date">{prof?.first ? published(prof.first, true, locale) : range(e, locale)}</div>
            <div className="l">{e.collection === 'world' ? 'MODIS burn dates' : e.collection === 'effis' ? (prof?.first ? isMidnight(prof.first) ? t('Primer mapa EFFIS','First EFFIS map','Primeiro mapa EFFIS') : t('Primer mapa EFFIS · zona horaria sin indicar','First EFFIS map · time zone unknown','Primeiro mapa EFFIS · fuso desconhecido') : t('Cartografía satelital','Satellite mapping dates','Cartografia de satélite')) : t('Fechas publicadas','Dates in the source','Datas publicadas')}</div>
          </div>
          <div>
            {prof?.firms ? <>
              <div className="v">{n(prof.firms.reduce((sum,row) => sum + row[1],0))}</div>
              <div className="l">{t('Detecciones FIRMS · total','FIRMS detections · total','Deteções FIRMS · total')}</div>
            </> : <>
              <div className="v fa-v-src">{e.source.split(' · ')[0]}</div>
              <div className="l">{t('Fuente','Source','Fonte')}</div>
            </>}
          </div>
        </div>
        <GroundStrip onFocus={onPassFocus} {...{engine, locale, phone, fireOn}} entry={e} frame={data.frame} profile={prof} />
        <p className="fa-single-note">
          {last ? t('Un perímetro, sin avance fechado. ', 'One outline, no dated spread. ', 'Um perímetro, sem progressão datada. ') :
            t('Solo hay una ubicación. ', 'Only a location is published. ', 'Só existe uma localização. ')}
          {prof?.firms?.length ? t('Los puntos son detecciones dentro de la huella final. Su relación con el incendio es incierta.', 'Points show detections within the final outline. Their link to this fire is uncertain.', 'Os pontos são deteções dentro do perímetro final. A ligação ao incêndio é incerta.') :
            prof?.first ? t('La fecha de EFFIS indica cartografía, no ignición.', 'EFFIS dates refer to mapping, not ignition.', 'A data EFFIS indica cartografia, não ignição.') : null}
          {data.scene && t(' Imágenes Sentinel-2 en Capas.', ' Sentinel-2 pair in Layers.', ' Imagens Sentinel-2 em Camadas.')}
          {e.notes && (!last || !prof?.cover || (prof.naturaPct != null && (prof.naturaPct > 100 || prof.naturaPct < 0))) && <span className="fa-single-src"> {e.notes}</span>}
        </p>
        <div className="btnrow">
          {e.sequence && (
            <a className="btn-red" href={'?case=' + e.sequence} onClick={event => {
              if (!go || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              go({ case: e.sequence, fx: '1', step: undefined, time: undefined, gy: undefined, against: undefined, clock: undefined })
            }}>
              <Icon name="play" size={11} /> Replay the dated sequence
            </a>
          )}
          {e.report && (
            <a className="btn-ghost" href={e.report} target="_blank" rel="noreferrer">
              Official report ↗
            </a>
          )}
          {e.url && <a className="btn-ghost" href={e.url} target="_blank" rel="noreferrer">
            {t('Fuente','Source','Fonte')} ↗
          </a>}
          {phone && (
            <button className="btn-ghost" onClick={() => set({ sheet: sheet ? null : 'layers' })}>
              {t('Capas y detalles','Layers & details','Camadas e detalhes')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ================================================================ right panel
function seekFromTool(step: number) {
  const {data, delivery} = useCase.getState()
  if (!data || !Number.isInteger(step) || step < 0 || step >= data.steps.length) return
  seek(activeTimes(data,delivery)[data.order?.indexOf(step) ?? step])
}
function layerFromTool(key: string, on: boolean, opacity?: number) {
  if (!Object.prototype.hasOwnProperty.call(LAYERS0, key)) return
  setLayer(key as LayerKey, opacity != null && Number.isFinite(opacity)
    ? {on, opacity:Math.min(1,Math.max(0,opacity))} : {on})
}
function ActiveTool({data, engine, go, locale, tool, close}: {
  data:Data; engine:Engine; go:Go; locale:Locale; tool:ToolId; close:()=>void
}) {
  const rank = useCase(s=>s.k)
  const step = data.order?.[rank] ?? rank
  const study = data.captured ?? data
  const clockMs = useCase(s=>s.clock)
  const layers = useCase(s=>s.layers)
  const images = useCase(s=>s.images)
  return <ToolBody {...{tool,engine,locale,go,close,step,clockMs,layers,images}}
    entry={data.entry} frame={data.frame} steps={study.steps} hotspots={data.hotspots}
    context={data.context} analysis={study.analysis} profile={data.profile} spectral={data.spectral}
    setLayer={layerFromTool} seek={seekFromTool} />
}
function Panel({ engine, q }: Pick<Props,'engine'|'q'>) {
  const layout = useLayout()
  const data = useCase((s) => s.data)
  const tab = useCase((s) => s.tab)
  const sheet = useCase((s) => s.sheet)
  const go = useCase((s) => s.go)
  const [expanded, expand] = useState(false)
  const tool = toolFrom(q)
  const locale = localeFrom(q)
  const labels = tabLabels(locale)
  const t = translate(locale)
  const choose = useCallback((next?:ToolId) => {
    expand(false)
    if (layout === 'phone') set({sheet:next ? null : 'layers'})
    go?.({tool:next}, true)
  },[go,layout])
  const close = useCallback(()=>choose(),[choose])
  const setTab = (t: Tab) => {
    set({ tab: t })
    go?.({ tool:undefined, tab: t === 'layers' ? undefined : t }, true)
  }
  const bar = data && go && <ToolBar {...{go,tool,choose,locale}} />
  const active = data && go && tool && <ActiveTool {...{data,engine,go,tool,locale,close}} />
  if (layout === 'phone') {
    if ((!sheet && !tool) || !data) return null
    const heading = labels[sheet ?? '']
    const body =
      sheet === 'charts' ? (
        <div className="sheet-body fa-sheet-charts">
          <Charts data={data} />
        </div>
      ) : sheet === 'events' ? (
        <Events data={data} flat />
      ) : (
        <TabBody tab={sheet as Tab} data={data} engine={engine} locale={locale} />
      )
    return (
      <div className={'fa-psheet' + (tool ? ' tool-map' + (expanded?' expanded':'') : '')} role="dialog" aria-label={t('Detalles','Details','Detalhes')}>
        <div className="fa-psheet-h">
          <b>{tool ? data.entry.name : heading}</b>
          {tool ? <button className="fa-sheet-text" aria-expanded={expanded} onClick={()=>expand(!expanded)}>{expanded ? '↙' : '↗'} {expanded?t('Mapa','Map','Mapa'):t('Ampliar','Expand','Expandir')}</button> :
            !data.dated && <button className="fa-sheet-text" onClick={()=>set({sheet:sheet==='about'?'layers':'about'})}>{sheet==='about'?labels.layers:labels.about}</button>}
          <button aria-label={t('Cerrar','Close','Fechar')} onClick={() => { if (tool) go?.({tool:undefined},true); set({ sheet: null }) }}>
            <Icon name="x" size={13} />
          </button>
        </div>
        {bar}
        <div className="scroll" key={tool ?? sheet}>{active ?? body}</div>
      </div>
    )
  }
  const research = !!data && (data.entry.collection === 'europe' || data.entry.collection === 'incident')
  const tabs: [Tab, string][] = [
    ['layers', labels.layers],
    ['analysis', labels.analysis],
    ['evidence', labels.evidence],
    ['about', labels.about],
  ]
  return (
    <aside className="right fa-right" aria-label="Record details">
      <div className="tabs" role="tablist">
        {tabs
          .filter(([t]) => research || t === 'layers' || t === 'about')
          .map(([t, label]) => (
            <button key={t} role="tab" aria-selected={!tool && tab === t} className={!tool && tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {label}
            </button>
          ))}
      </div>
      {bar}
      <div className="scroll" key={tool ?? tab}>{active ?? (data ? <TabBody tab={research || tab === 'about' ? tab : 'layers'} data={data} engine={engine} locale={locale} /> : <div className="fa-skel tall" />)}</div>
    </aside>
  )
}

function TabBody({ tab, data, engine, locale }: { tab: Tab; data: Data; engine: Engine; locale: Locale }) {
  if (tab === 'analysis') return <AnalysisTab data={data} />
  if (tab === 'evidence') return <EvidenceTab data={data} engine={engine} />
  if (tab === 'about') return <AboutTab data={data} />
  return <LayersTab data={data} locale={locale} />
}

function Section({ title, sub, badge, children, act, className }: { title: ReactNode; sub?: ReactNode; badge?: string; children: ReactNode; act?: ReactNode; className?: string }) {
  return (
    <section className={'section ' + (className ?? '')}>
      <div className="section-h">
        <span>
          {title}
          {sub && <small>{sub}</small>}
        </span>
        {badge ? <span className={'prov ' + badge.toLowerCase()}>{badge}</span> : act}
      </div>
      {children}
    </section>
  )
}

/** What the illustrated fire is drawn from, and what it does not show. */
const FX_NOTE = (d: Data) =>
  'An artistic rendering on the terrain: char, a glowing outline, flames and embers drawn from ' +
  (d.dated ? 'the extent mapped at this ' + (d.unit === 'map' ? 'map' : d.unit === 'hour' ? 'hour' : 'burn day') + ', with the glow on its newest edge and fading over the previous ' + (d.unit === 'hour' ? 'few hours' : 'day or so') + '. Later steps are never used.' : 'the mapped perimeter only.') +
  ' Flame size, flicker, glow and embers are not observations: no intensity, rate or direction of spread, smoke or timing is shown.'

function LayerRow({ id, label, swatch, available = true, slider = true, note }: { id: LayerKey; label: ReactNode; swatch: string; available?: boolean; slider?: boolean; note?: string }) {
  const layer = useCase(s => s.layers[id])
  const finalSurface = useCase(s => s.finalSurface)
  const tint = useCase(s => s.photo ? (s.photoTint ?? 0.05) : null)
  if (finalSurface && (id==='scar' || id==='front' || id==='undated')) return null
  const l = tint != null && id === 'scar' ? { ...layer, opacity:tint } : layer
  const on = l.on && available && !(tint != null && id === 'fx')
  return (
    <label className={'layer' + (on ? '' : ' off') + (slider ? '' : ' toggle') + (available ? '' : ' na')} title={note}>
      <input type="checkbox" className="cb" checked={on} disabled={!available} onChange={(e) => setLayer(id, { on: e.target.checked })} />
      <span className="sw" style={{ background: swatch }} />
      <span>{label}</span>
      {slider ? (
        <>
          <input type="range" className="rng" min={0} max={1} step={0.05} value={l.opacity} disabled={!on} aria-label={'Opacity'} onChange={(e) => setLayer(id, { opacity: Number(e.target.value) })} />
          <span className="pct">{Math.round(l.opacity * 100)}%</span>
        </>
      ) : (
        <span className="pct">{available ? '' : 'n/a'}</span>
      )}
    </label>
  )
}

function LayersTab({ data, locale }: { data: Data; locale: Locale }) {
  const t = translate(locale)
  const passes = useCase(s => s.passFocus)
  const showOnGround = () => set({ sheet:null, flight:false, orbit:false, playing:false })
  const finalSurface = useCase(s => s.finalSurface)
  const go = useCase(s => s.go)
  const images = useCase((s) => s.images)
  const base = useCase((s) => s.base)
  const setBase = useCase((s) => s.setBase)
  const ex = useCase((s) => s.exaggeration)
  const terrainOn = useCase((s) => s.layers.terrain.on)
  const scene = data.analysis?.image
  const after = data.analysis?.after
  const imageDate = (time?:string, date?:string) => {
    const iso = time ?? date
    if (!iso) return locale === 'en' ? ' scene' : ''
    return ' · ' + (locale === 'en' ? (time ? dmy(iso).slice(0,-5) : dmy(iso)) :
      new Date(iso).toLocaleDateString(locale,{day:'numeric',month:'short',year:time?undefined:'numeric',timeZone:'UTC'}))
  }
  const research = data.entry.collection === 'europe' || data.entry.collection === 'incident'
  // the orthophoto covers Spanish ground only (transparent over Portugal and the other neighbours in its rectangle)
  const spanish = data.entry.country === 'ES' || inSpain(data.entry.lon, data.entry.lat)
  return (
    <>
      <CaseBrief series={data.captured ?? data} locale={locale} firms={data.profile?.firms} passes={passes}
        thermal={data.hotspots.length} paired={!!(images.surface && images.after)}
        onMap={(step,delivery)=>{
          showOnGround()
          if (new URLSearchParams(location.search).has('contrast')) go?.({contrast:undefined},true)
          switchAxis(delivery)
          seekFromTool(step)
        }}
        onMinute={()=>{
          showOnGround()
          setLayer('fire',{on:true})
          passes?.inspect()
        }}
        onScene={data.scene?.before && data.scene.after && images.surface && images.after ? side=>{
          showOnGround()
          setLayer(side==='surface'?'after':'surface',{on:false})
          setLayer(side,{on:true,opacity:1})
        } : undefined}
        onFile={()=>{ set({sheet:null}); go?.({tool:'dossier'},true) }} />
      <div className="fa-case-access">
        {data.entry.incident && <>
          <a className="btn-sm" href={'?incident=' + encodeURIComponent(data.entry.id)}>
            {shortSeries(data) ? t('Ver vuelo original','Watch recorded flight','Ver voo original') : t('Reconstrucción detallada','Detailed reconstruction','Reconstrução detalhada')}
          </a>
          <small>{shortSeries(data)
            ? t('Superficie anotada a mano. Georreferenciación aproximada.','Hand-annotated area. Approximate georeferencing.','Área anotada à mão. Georreferenciação aproximada.')
            : t('Perímetros de Copernicus y detecciones FIRMS.','Copernicus perimeters and FIRMS detections.','Perímetros Copernicus e deteções FIRMS.')}</small>
        </>}
        <button type="button" className="btn-sm" onClick={() => { showOnGround(); go?.({tool:'dossier',section:'response'},true) }}>
          {t('Recursos y respuesta','Resources and response','Meios e resposta')}
        </button>
        <button type="button" className="btn-sm fa-mobile-video" onClick={() => { showOnGround(); go?.({tool:'vision'},true) }}>
          {t('Analizar vídeo local','Analyze local video','Analisar vídeo local')}
        </button>
      </div>
      {regionalSource(data.entry.id) && <EvidenceComparison key={data.entry.id} entry={data.entry} locale={locale} go={go} />}
      <Section title={t('Capas','Layers','Camadas')} act={
        <span className="seg fa-base" role="group" aria-label={t('Mapa base','Basemap','Mapa base')}>
          <button className={base === 'satellite' ? 'on' : ''} onClick={() => setBase?.('satellite')}>{t('Satélite','Satellite','Satélite')}</button>
          <button className={base === 'map' ? 'on' : ''} onClick={() => setBase?.('map')}>{t('Mapa','Map','Mapa')}</button>
        </span>
      }>
        <label className={'layer' + (terrainOn ? '' : ' off')}>
          <input type="checkbox" className="cb" checked={terrainOn} onChange={(e) => setLayer('terrain', { on: e.target.checked })} />
          <span className="sw" style={{ background: 'linear-gradient(135deg,#8a7a62,#d9cdb5 60%,#6d604c)' }} />
          <span>{t('Relieve','Terrain relief','Relevo')}</span>
          <input type="range" className="rng" min={1} max={3.5} step={0.1} value={ex} disabled={!terrainOn} aria-label="Vertical exaggeration" onChange={(e) => set({ exaggeration: Number(e.target.value) })} />
          <span className="pct">{ex.toFixed(1)}×</span>
        </label>
        <LayerRow id="sat" label={t('Mosaico','Mosaic','Mosaico') + ' · 10 m' + (nearDateLineGap(data.entry.lon, data.entry.lat) ? ' · 2016 / 2020' : ' · 2016')} swatch="linear-gradient(135deg,#5d6b4a,#a49a78 55%,#3f4a37)" available={base === 'satellite'} note="Sentinel-2 reference imagery from EOX 2016. ESA WorldCover 2020 fills white gaps near the Chukotka date line. Dates are independent of the fire." />
        {base === 'satellite' && !spanish && !orthoRegionFor(data.entry) && data.frame[2]-data.frame[0] < .02 &&
          <p className="fa-foot">{t('El fondo disponible tiene píxeles de 10 m. Acercar amplía la imagen sin añadir detalle.',
            'The available imagery has 10 m pixels. Zooming in enlarges the image without adding detail.',
            'A imagem disponível tem píxeis de 10 m. Aproximar amplia a imagem sem acrescentar detalhe.')}</p>}
        {spanish && (
          <LayerRow
            id="pnoa"
            label={t('Ortofoto PNOA','Orthophoto PNOA','Ortofoto PNOA')}
            swatch="linear-gradient(135deg,#7d7a55,#c9bf98 50%,#5b6440)"
            available={base === 'satellite'}
            note="Spanish national orthophoto (IGN, latest coverage, up to 15 cm) from zoom 11. Its date is not the date of the fire. If IGN does not answer, the 2016 mosaic stays."
          />
        )}
        <RegionalOrthoControl entry={data.entry} />
        {!data.scene && !images.surface && !images.after && <PhotoButtons data={data} locale={locale} />}
        {(research || data.unit === 'hour' || !!data.scene?.before) && (
          <LayerRow
            id="surface"
            label={(scene?.relation === 'reference' && !data.scene?.before ? t('Referencia','Reference','Referência') : t('Antes','Before','Antes')) + imageDate(data.scene?.before?.time,scene?.date)}
            swatch="linear-gradient(135deg,#55613f,#9a906c 60%,#46503a)"
            available={!!images.surface}
            note={images.surface ? 'Real Sentinel-2 scene of this area, draped on the terrain' : 'No dated scene published for this record yet'}
          />
        )}
        {(research || !!data.scene?.after) && (
          <LayerRow
            id="after"
            label={t('Después','After','Depois') + imageDate(data.scene?.after?.time,after?.date)}
            swatch="linear-gradient(135deg,#3b3029,#7c6a55 60%,#2a231e)"
            available={!!images.after}
          />
        )}
        {finalSurface && <p className="fa-foot">{translate(locale)('Huellas finales activas. Mueve el reloj para recuperar las capas diarias.', 'Final comparison active. Move the timeline to restore daily layers.', 'Comparação final ativa. Mova o relógio para voltar às camadas diárias.')}</p>}
        {data.steps.length > 0 && <LayerRow id="scar" label={data.unit === 'day' ? t('Celdas por día','Burned cells by day','Células por dia') : data.dated ? t('Área quemada','Burned area','Área ardida') : t('Perímetro cartografiado','Mapped perimeter','Perímetro cartografado')} swatch={data.dated ? rampCss : 'linear-gradient(125deg,#453332,#a68968)'} />}
        {data.dated && <LayerRow id="front" label={outlineLabel(data,locale)} swatch="linear-gradient(90deg,#ff6a1a,#ffe7b5,#ff6a1a)" slider={false} />}
        {data.dated && data.unit === 'map' && <LayerRow id="iso" label={t('Contornos anteriores','Earlier map outlines','Contornos anteriores')} swatch="repeating-linear-gradient(0deg,#3b2a20 0 5px,#ffd9a0 5px 6px)" slider={false} />}
        {data.steps.length > 0 && (
          <LayerRow
            id="fx"
            label={t('Fuego ilustrado','Fire illustration','Fogo ilustrado')}
            swatch="radial-gradient(circle at 50% 70%,#fff1c2 0 12%,#ffab3a 30%,#e2481a 55%,#2a1812 75%)"
            note={FX_NOTE(data)}
          />
        )}
        {(data.hotspots.length > 0 || data.profile?.firms?.length || research) ? <LayerRow id="fire" label={t('Detecciones satelitales','Satellite detections','Deteções por satélite')}  swatch="radial-gradient(circle,#fff3b0 0 20%,#ffb02e 35%,#e0461c 60%,#2a1a12 62%)" slider={false} available={!!(data.hotspots.length || data.profile?.firms?.length)} note={data.dated ? "NASA FIRMS active fire detections, shown only once their acquisition time is reached" : "NASA FIRMS observations inside the final outline. Attribution is uncertain."} /> : null}
        {research && <LayerRow id="land" label={t('Cobertura del suelo 2021','Land cover 2021','Ocupação do solo 2021')}  swatch="conic-gradient(#006400 0 30%,#ffbb22 0 55%,#ffff4c 0 75%,#f096ff 0)" available={!!images.land} />}
        {research && <LayerRow id="dnbr" label={t('Cambio dNBR','dNBR change','Variação dNBR')}  swatch={'linear-gradient(90deg,' + DNBR.map((d) => d[1]).join(',') + ')'} available={!!images.dnbr} note="Post-event spectral change between the two Sentinel-2 scenes. Not a burn-severity map." />}
        {data.undated && <LayerRow id="undated" label={t('Sin fecha','Unknown timing','Sem data') + ' · ' + haShort(data.undated.ha)} swatch="#62cce4" slider={false} />}
        {data.undatedCells && (
          <LayerRow
            id="undated"
            label={t('Sin fecha de quema','No burn date','Sem data de queima') + ' · ≈' + haShort(data.undatedCells.ha)}
            swatch="#62cce4"
            slider={false}
            note={n(data.undatedCells.unobserved) + ' cells without a compatible MODIS date and ' + n(data.undatedCells.conflicting) + ' with conflicting dates: kept outside the chronology'}
          />
        )}
        {data.steps.some((s) => s.missing?.length) && <LayerRow id="missing" label={t('Fuera de la imagen','Not seen by the image','Fora da imagem')} swatch="repeating-linear-gradient(45deg,#f2eede 0 2px,transparent 2px 6px),#8b8475" slider={false} />}
        <LayerRow id="hills" label={t('Sombreado','Hillshade','Sombreado')} swatch="linear-gradient(135deg,#fff,#8d8578)" />
        <LayerRow id="labels" label={t('Lugares y etiquetas','Labels and places','Lugares e etiquetas')} swatch="linear-gradient(#f4efe6,#f4efe6) padding-box,#3d3832" slider={false} />
      </Section>
      <Overview data={data} />
      {data.entry.collection === 'effis' && <EffisCard data={data} />}
      {data.scene && <SceneCard data={data} scene={data.scene} />}
      {data.entry.collection === 'world' && data.entry.dateQA !== undefined && <DateQuality data={data} qa={data.entry.dateQA} />}
      {!!data.signals?.length && <Detections data={data} />}
      {data.entry.collection === 'world' && <DailySeries data={data} />}
      {data.dated && data.context?.weather && <Weather data={data} />}
      {data.dated && !data.order && <Spread data={data} />}
      {data.entry.start
        ? <SceneFinder key={data.entry.id} entry={data.entry} />
        : <p className="fa-muted">A dated image search needs at least a reliable year. This archive record is undated.</p>}
    </>
  )
}

const PLATFORMS: [number, string][] = [
  [1, 'Terra'],
  [2, 'Aqua'],
  [4, 'Suomi NPP'],
  [8, 'NOAA-20'],
]
const mins = (m: number) => pad2(Math.floor(m / 60)) + ':' + pad2(m % 60)
/** FIRMS days inside a GlobFire perimeter: an independent record, shown only up to the cursor day. */
function Detections({ data }: { data: Data }) {
  const clock = useCase((s) => s.clock)
  const rows = data.signals ?? []
  const t0 = Date.parse(data.entry.start.slice(0, 10) + 'T00:00:00Z')
  const shown = rows.filter(([d, , first]) => t0 + d * 24 * H + first * 60000 <= clock)
  const later = rows.length - shown.length
  return (
    <Section title="FIRMS inside the perimeter" sub="(by UTC day)" badge="EXTERNAL">
      {shown.length ? (
        <div className="fa-table">
          <table>
            <thead>
              <tr>
                <th>Day</th>
                <th>Detections</th>
                <th>First–last</th>
                <th>Peak MW</th>
                <th>Sats</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(([d, mask, first, last, count, peak]) => (
                <tr key={d}>
                  <td>{day(t0 + d * 24 * H)}</td>
                  <td>{n(count)}</td>
                  <td>{mins(first) + (last !== first ? '–' + mins(last) : '')}</td>
                  <td>{peak == null ? '—' : peak === 0 ? '<0.5' : n(peak)}</td>
                  <td title={PLATFORMS.filter(([b]) => mask & b).map(([, name]) => name).join(', ')}>{PLATFORMS.filter(([b]) => mask & b).length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="fa-muted">No detection inside the perimeter before the cursor.</p>
      )}
      <p className="fa-muted fa-foot">
        {later ? later + ' later day' + (later > 1 ? 's' : '') + ' appear as the cursor reaches them. ' : ''}First and last detections are timed to the minute; they do not time
        the mapped burn. Peak is the strongest single detection of the day (no time), not total power; 0 MW after rounding can be below 0.5 MW. Sensors differ in resolution and
        sensitivity, and detections of every confidence level, low included, are counted.
      </p>
    </Section>
  )
}

// ---------------------------------------------------------------- EFFIS profile, Sentinel-2 pair, GlobFire date quality
const EFFIS_EXPORT = 'https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-effis-export-v1'
const EFFIS_EXPORT_DL = 'https://github.com/aleetreny/fireline-atlas/releases/download/atlas-effis-export-v1/'
/** records with a ready worked-case ZIP in the export release */
const EFFIS_ZIPS = new Set(['281119'])
const hhmm = (v: number) => pad2(Math.floor(v / 100)) + ':' + pad2(v % 100)
/** '2025-09-10 12:27:00' → '10 Sep 2025 · 12:27' (as published, no time zone) */
// Preserve EFFIS midnight source stamps in the detailed record. They may be date-only.
const isMidnight = (t: string) => t.length === 10 || /^[T ]00:00(?::00(?:\.0+)?)?Z?$/.test(t.slice(10))
const published = (t: string | null, brief = false, locale = 'en') => (t ? (locale === 'en' ? dmy(t) : when(t.slice(0,10),locale)) + (t.length > 10 && !(brief && isMidnight(t)) ? ' · ' + t.slice(11, 16) : '') : '—')
const metres = (m: number | null) => (m == null ? '—' : m < 1000 ? num(m) + ' m' : num(m / 1000, m < 10000 ? 2 : 1) + ' km')
function saveJson(name: string, value: unknown) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

function FirmsTable({ rows, label }: { rows: EffisProfile['firms'] & object; label: string }) {
  return (
    <div className="fa-table" aria-label={label}>
      <table>
        <thead>
          <tr>
            <th>UTC day</th>
            <th>Detections</th>
            <th>First–last UTC</th>
            <th>Peak MW</th>
            <th>Satellites</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([d, count, first, last, sats, peak]) => (
            <tr key={d}>
              <td>{dmy(d)}</td>
              <td>{n(count)}</td>
              <td>{hhmm(first) + (last !== first ? '–' + hhmm(last) : '')}</td>
              <td>{peak == null ? '—' : num(peak, peak < 10 ? 1 : 0)}</td>
              <td title={sats}>{firmsSats(sats).join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Everything EFFIS publishes about one burn scar, beside what the atlas measures on its geometry. */
function EffisCard({ data }: { data: Data }) {
  const e = data.entry
  const p = data.profile
  if (!p)
    return (
      <Section title="EFFIS profile" badge="SOURCE">
        <p className="fa-muted">EFFIS profile unavailable in this view.</p>
      </Section>
    )
  const firstDay = p.first?.slice(0, 10) ?? ''
  const prior = p.firms?.filter(([d]) => firstDay && d < firstDay) ?? []
  const during = p.firms?.filter(([d]) => !firstDay || d >= firstDay) ?? []
  const sum = (r: typeof prior) => r.reduce((t, x) => t + x[1], 0)
  const name = 'effis-' + p.id
  const csv = () =>
    downloadCsv(
      name + '-firms.csv',
      ['effis_id', 'utc_day', 'window', 'detections', 'first_utc', 'last_utc', 'satellite_codes', 'satellites', 'peak_frp_mw'],
      (p.firms ?? []).map(([d, c, f, l, sats, peak]) => [p.id, d, firstDay && d < firstDay ? 'before_first_mapping' : 'from_first_mapping', c, hhmm(f), hhmm(l), sats, firmsSats(sats).join('|'), peak]),
    )
  const order = (p.cover ?? []).map((v, i) => [v, i] as const).filter(([v]) => v > 0).sort((a, b) => b[0] - a[0])
  return (
    <Section
      title="EFFIS profile"
      sub={p.category ? '(' + p.category + ')' : undefined}
      className="fa-effis"
      act={
        <span className="fa-effis-dl">
          <button className="btn-sm" aria-label="Download the EFFIS profile as JSON" onClick={() => saveJson(name + '-profile.json', { ...p, effisRoundedHa: e.ha, source: e.source, credit: e.credit, license: e.license })}>
            <Icon name="download" size={11} /> JSON
          </button>
          <button className="btn-sm" aria-label="Download the FIRMS days as CSV" disabled={!p.firms?.length} onClick={csv}>
            <Icon name="download" size={11} /> CSV
          </button>
        </span>
      }
    >
      <dl className="kv">
        <dt>Area of the geometry</dt>
        <dd>
          <b>{p.areaHa != null ? num(p.areaHa, p.areaHa < 10 ? 2 : p.areaHa < 100 ? 1 : 0) + ' ha' : '—'}</b> · EPSG:3035
        </dd>
        <dt>EFFIS area</dt>
        <dd>{e.ha ? n(e.ha) + ' ha, rounded by EFFIS' : 'rounded to 0 ha by EFFIS'}</dd>
        <dt>Perimeter</dt>
        <dd>{metres(p.perimeterM)} · geodesic</dd>
        <dt>Parts</dt>
        <dd>{p.components == null ? '—' : p.components === 1 ? '1 polygon' : n(p.components) + ' separate polygons'}</dd>
        <dt>First mapping</dt>
        <dd>{published(p.first)}</dd>
        <dt>Last mapping</dt>
        <dd>{p.last && p.last !== p.first ? published(p.last) : published(p.last) + ' · single mapping'}</dd>
        <dt>Record updated</dt>
        <dd>{published(p.updated)}</dd>
        {p.naturaPct != null && (
          <>
            <dt>Natura 2000</dt>
            <dd>{num(p.naturaPct, 1)}% of the area</dd>
          </>
        )}
      </dl>
      <p className="fa-foot">
        Mapping and update times are published without a time zone. They say when the scar was mapped from satellite imagery, not when the fire started or was put out. Only the
        published outlines are shown. No spread is interpolated.
      </p>
      <h4 className="fa-h4">Land cover inside the perimeter</h4>
      {p.cover ? (
        <div className="fa-cover" role="list" aria-label="Land cover shares">
          {order.map(([v, i]) => (
            <div key={i} className="fa-cover-row" role="listitem">
              <span className="fa-cover-l">{EFFIS_COVER[i]}</span>
              <span className="fa-cover-bar">
                <i style={{ width: Math.max(1, v) + '%' }} />
              </span>
              <span className="fa-cover-v">{num(v, v < 10 ? 1 : 0)}%</span>
            </div>
          ))}
          {!order.length && <p className="fa-muted">All nine classes are 0% in the source.</p>}
        </div>
      ) : (
        <p className="fa-muted">No land-cover shares published for this record.</p>
      )}
      <h4 className="fa-h4">FIRMS inside the final perimeter</h4>
      {p.firms == null ? (
        <p className="fa-muted fa-firms-none">No FIRMS coverage for this record: detections were not checked.</p>
      ) : !p.firms.length ? (
        <p className="fa-muted fa-firms-zero">No FIRMS detection inside the final perimeter, from 7 days before the first mapping to the last one.</p>
      ) : (
        <>
          <p className="fa-sub">7 days before the first mapping · {n(sum(prior))} detection{sum(prior) === 1 ? '' : 's'}</p>
          {prior.length ? <FirmsTable rows={prior} label="FIRMS before the first mapping" /> : <p className="fa-muted">None.</p>}
          <p className="fa-sub">From the first mapping day · {n(sum(during))} detection{sum(during) === 1 ? '' : 's'}</p>
          {during.length ? <FirmsTable rows={during} label="FIRMS from the first mapping" /> : <p className="fa-muted">None.</p>}
        </>
      )}
      <p className="fa-foot">
        NASA FIRMS pixel centres that fall inside the final EFFIS perimeter, by UTC day. They are not attributed to this fire and do not time its spread.
      </p>
      <p className="fa-foot fa-effis-export">
        <a href={EFFIS_EXPORT} target="_blank" rel="noreferrer">
          Complete EFFIS scientific export ↗
        </a>
        {EFFIS_ZIPS.has(p.id) && (
          <>
            {' '}
            ·{' '}
            <a href={EFFIS_EXPORT_DL + 'effis-' + p.id + '.zip'} rel="noreferrer">
              effis-{p.id}.zip ↗
            </a>
          </>
        )}
      </p>
    </Section>
  )
}

/** A dated Sentinel-2 pair prepared for this record, with ERA5 on the mapping day. */
function SceneCard({ data, scene }: { data: Data; scene: EffisScene }) {
  const layers = useCase((s) => s.layers)
  // one scene at a time; pressing the shown one again returns to the terrain and the background photo
  const show = (k: 'surface' | 'after') => {
    const was = layers[k].on
    set({ layers: { ...layers, surface: { ...layers.surface, on: !was && k === 'surface' }, after: { ...layers.after, on: !was && k === 'after' } } })
  }
  const w = scene.weather
  const f = w?.fields ?? []
  const at = (r: (number | null)[], name: string) => {
    const j = f.indexOf(name)
    return j >= 0 ? r[j] : null
  }
  const t0 = w ? Date.parse(w.start) || Date.parse(w.start.replace(/Z$/, ':00Z')) : NaN
  const mapped = data.profile?.first
  const img = (k: 'before' | 'after', label: string) => {
    const s = scene[k]
    if (!s) return null
    const on = k === 'before' ? layers.surface.on : layers.after.on
    return (
      <button className={'fa-scene-b' + (on ? ' on' : '')} aria-pressed={on} onClick={() => show(k === 'before' ? 'surface' : 'after')}>
        <b>{label}</b>
        <span>
          {dmy(s.time)} · {s.time.slice(11, 16)} UTC
        </span>
        <small>
          {s.item} · {Math.round(s.usableShare * 100)}% usable
        </small>
      </button>
    )
  }
  return (
    <Section title="Sentinel-2 before and after" sub="(dated scenes)" badge="EXTERNAL" className="fa-scene">
      <div className="fa-scene-pair">
        {img('before', 'Before')}
        {img('after', 'After')}
      </div>
      <p className="fa-foot">
        Press a scene to drape it on the terrain (10 m), again to hide it. Only these two scenes are dated to this fire. The background mosaic (2016) and the PNOA orthophoto (latest coverage) are not. {scene.credit}
      </p>
      {w && Number.isFinite(t0) && (
        <>
          <h4 className="fa-h4">
            ERA5 on {dmy(w.start)} <small>(UTC, grid {w.lat.toFixed(2)}°, {w.lon.toFixed(2)}°)</small>
          </h4>
          <div className="fa-table fa-scene-wx">
            <table>
              <thead>
                <tr>
                  <th>UTC</th>
                  <th title="Air temperature at 2 m">°C</th>
                  <th title="Relative humidity">RH %</th>
                  <th title="Wind speed at 10 m">km/h</th>
                  <th title="Wind direction (from)">From</th>
                  <th title="Precipitation">mm</th>
                </tr>
              </thead>
              <tbody>
                {w.rows.map((r, i) => {
                  const dir = at(r, 'wind_direction_10m')
                  return (
                    <tr key={i}>
                      <td>{hm(t0 + i * H)}</td>
                      <td>{num(at(r, 'temperature_2m'), 1)}</td>
                      <td>{num(at(r, 'relative_humidity_2m'))}</td>
                      <td>{num(at(r, 'wind_speed_10m'), 1)}</td>
                      <td title={dir == null ? undefined : Math.round(dir) + '°'}>{dir == null ? '—' : compass(dir)}</td>
                      <td>{num(at(r, 'precipitation'), 1)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="fa-foot">
            {mapped ? 'EFFIS mapped the scar at ' + mapped.slice(11, 16) + ' (time zone not published). ' : ''}
            <a href={w.url} target="_blank" rel="noreferrer">
              Open-Meteo ERA5 request ↗
            </a>{' '}
            ·{' '}
            <button className="btn-link" onClick={() => downloadCsv('effis-' + scene.id + '-era5.csv', ['utc', ...f], w.rows.map((r, i) => [new Date(t0 + i * H).toISOString().slice(0, 16) + 'Z', ...r]))}>
              CSV
            </button>
          </p>
        </>
      )}
    </Section>
  )
}

/** GlobFire: how uncertain the MODIS burn dates of this event are. */
function DateQuality({ data, qa }: { data: Data; qa: DateQA | null }) {
  const dated = data.entry.chronicle ? data.entry.chronicle.d.reduce((t, v) => t + (v < 254 ? 1 : 0), 0) : 0
  const share = (v: number) => (dated ? ' (' + num((100 * v) / dated, v && (100 * v) / dated < 1 ? 1 : 0) + '% of ' + n(dated) + ' dated cells)' : '')
  const d = (v: number) => num(v, v % 1 ? 1 : 0) + ' day' + (v === 1 ? '' : 's')
  return (
    <Section title="Date uncertainty" sub="(MCD64A1 per cell)" badge="DERIVED" className="fa-dateqa">
      {qa ? (
        <>
          <dl className="kv">
            <dt>Median</dt>
            <dd>
              <b>± {d(qa.median)}</b>
            </dd>
            <dt>95th percentile</dt>
            <dd>{d(qa.p95)}</dd>
            <dt>Maximum</dt>
            <dd>{d(qa.max)}</dd>
            <dt>Relabelled</dt>
            <dd>
              {n(qa.relabeled)} cell{qa.relabeled === 1 ? '' : 's'}
              {share(qa.relabeled)}
            </dd>
            <dt>Short period</dt>
            <dd>
              {n(qa.shortened)} cell{qa.shortened === 1 ? '' : 's'}
              {share(qa.shortened)}
            </dd>
          </dl>
          <p className="fa-foot">
            Uncertainty of each uniquely dated cell from the MODIS observation gaps around its burn date. Relabelled cells took their date from their context; short-period
            cells had their mapping period shortened. Both can apply to one cell. These describe gaps in a satellite product, not calibrated intervals for the event.
          </p>
        </>
      ) : (
        <p className="fa-muted">No cell of this event has a unique MODIS burn date, so no uncertainty can be given.</p>
      )}
    </Section>
  )
}

/** GlobFire: every UTC day of the window as one CSV row, from the burn days and FIRMS days already loaded. */
function DailySeries({ data }: { data: Data }) {
  const series = useMemo(() => dailySeries(data.entry), [data.entry])
  if (!series) return null
  const zip = workedCase(data.entry)
  const missing = [!series.cells && 'cell burn days', !series.detections && 'FIRMS days'].filter(Boolean)
  return (
    <Section
      title="Daily series"
      sub={'(' + n(series.days) + ' UTC day' + (series.days > 1 ? 's' : '') + ')'}
      act={
        <button className="btn-sm" aria-label="Download the daily series as CSV" onClick={() => downloadCsv(series.name, series.header, series.rows)}>
          <Icon name="download" size={11} /> CSV
        </button>
      }
    >
      <p className="fa-muted">Dated cells, running share and FIRMS detections for every day of the window, empty days included. Blank fields mark missing evidence.</p>
      {missing.length > 0 && <p className="fa-foot">No {missing.join(' or ')} published for this event: those columns are blank.</p>}
      <p className="fa-foot">
        <a href={EDITION_URL} target="_blank" rel="noreferrer">
          Scientific edition ↗
        </a>{' '}
        ·{' '}
        <a href={METHODS_URL} target="_blank" rel="noreferrer">
          Methods ↗
        </a>
        {zip && (
          <>
            {' '}
            ·{' '}
            <a href={zip} rel="noreferrer">
              Worked case ZIP ↗
            </a>
          </>
        )}
      </p>
    </Section>
  )
}

function Overview({ data }: { data: Data }) {
  const e = data.entry
  const k = useCase((s) => s.k)
  const step = k >= 0 ? data.steps[k] : undefined
  const a = k >= 0 ? data.analysis?.steps[k] : undefined
  const unknown = data.undated?.ha
  return (
    <Section title="Overview" >
      <dl className="kv">
        <dt>Record</dt>
        <dd>{e.name}</dd>
        <dt>Location</dt>
        <dd>
          {e.collection === 'spain' ? 'Spain · ' : e.country ? country(e.country) + ' · ' : ''}{e.lat.toFixed(3)}°, {e.lon.toFixed(3)}°
        </dd>
        <dt>Source</dt>
        <dd>{e.source}</dd>
        {data.dated ? (
          <>
            <dt>{data.unit === 'hour' ? 'Hours' : data.unit === 'day' ? 'Burn days' : 'Maps'}</dt>
            <dd>
              {n(data.steps.length)} {data.unit === 'hour' ? 'hourly extents' : data.unit === 'day' ? 'observed' : 'dated'} · {duration((data.times[data.times.length - 1] - data.times[0]) / H)}
            </dd>
            <dt>At cursor</dt>
            <dd>{step ? <b>{areaOf(data, step.ha)}</b> : 'before the first ' + extentWord(data)}{step && a?.perimeterKm != null ? ' · ' + num(a.perimeterKm, 1) + ' km edge' : ''}</dd>
            <dt>{data.unit === 'day' ? 'Recorded' : 'Final ' + (data.unit === 'hour' ? 'extent' : 'map')}</dt>
            <dd>{data.unit === 'day' ? area(e.ha) + ' · final event' : area(data.steps[data.steps.length - 1].ha)}</dd>
            {data.undatedCells && (
              <>
                <dt>No burn date</dt>
                <dd>≈ {area(data.undatedCells.ha)} outside the chronology</dd>
              </>
            )}
          </>
        ) : (
          <>
            <dt>Area</dt>
            <dd>{area(e.ha)}</dd>
            <dt>Dates</dt>
            <dd>{range(e)}</dd>
          </>
        )}
        {e.reportedHa ? (
          <>
            <dt>Reported</dt>
            <dd>{area(e.reportedHa)}</dd>
          </>
        ) : null}
        {unknown ? (
          <>
            <dt>Unknown timing</dt>
            <dd>{area(unknown)} excluded from the timeline</dd>
          </>
        ) : null}
        {e.quality && (
          <>
            <dt>Quality</dt>
            <dd>{e.quality}</dd>
          </>
        )}
        {step?.source && (
          <>
            <dt>This map</dt>
            <dd>{step.source}{step.seen != null ? ' · ' + Math.round(step.seen * 100) + '% of the area seen' : ''}</dd>
          </>
        )}
        <dt>ID</dt>
        <dd className="mono">{e.id}</dd>
      </dl>
    </Section>
  )
}

function Weather({ data }: { data: Data }) {
  const clock = useCase((s) => s.clock)
  const w = weatherAt(data.context, clock)
  if (!data.context?.weather) return null
  const m = (ic: string, lab: string, val: ReactNode, unit: string) => (
    <div className="metric">
      <span className="ic">
        <Icon name={ic} size={13} />
      </span>
      <span className="lab">{lab}</span>
      <span className="val">
        {val} <small>{unit}</small>
      </span>
    </div>
  )
  return (
    <Section title="Weather" sub={w ? '(ERA5 · ' + hm(w.time) + ' UTC)' : '(ERA5)'} badge="EXTERNAL">
      {w ? (
        <div className="metrics">
          {m('smoke', 'Wind', num(w.wind, 1), 'km/h')}
          {m('target', 'From', w.dir != null ? compass(w.dir) + ' ' + Math.round(w.dir) + '°' : '—', '')}
          {m('flame', 'Temp', num(w.temp, 1), '°C')}
          {m('tri', 'Humidity', num(w.rh), '%')}
          {m('chart', 'Rain', num(w.rain, 1), 'mm')}
          {m('pin', 'Grid cell', data.context.weather.lat.toFixed(1) + ', ' + data.context.weather.lon.toFixed(1), '')}
        </div>
      ) : (
        <p className="fa-muted">No hourly reanalysis at this time.</p>
      )}
    </Section>
  )
}

function Spread({ data }: { data: Data }) {
  const k = useCase((s) => s.k)
  const delivery = useCase((s) => s.delivery)
  if (k < 1) return (
    <Section title="Growth vs wind" sub="(at cursor)" badge="DERIVED">
      <p className="fa-muted">Shown from the second {data.unit}: the direction of new mapped area against the ERA5 wind.</p>
    </Section>
  )
  const g = data.bearings ? data.bearings[k] : growthBearing(data.steps[k], data.steps[k - 1])
  const times = activeTimes(data, delivery)
  const w = weatherAt(data.context, (data.times[k - 1] + data.times[k]) / 2)
  const to = w?.dir != null ? (w.dir + 180) % 360 : null
  const off = g != null && to != null ? Math.round(Math.abs(((g - to + 540) % 360) - 180)) : null
  const arrow = (deg: number, color: string, dash?: boolean) => (
    <g transform={`rotate(${deg} 40 40)`}>
      <line x1="40" y1="40" x2="40" y2="9" stroke={color} strokeWidth="2.4" strokeDasharray={dash ? '3 2.5' : undefined} strokeLinecap="round" />
      <path d="M40 5l-5 8h10z" fill={color} />
    </g>
  )
  return (
    <Section title="Growth vs wind" sub="(at cursor)" badge="DERIVED" className="spread-card">
      <div className="sw-body">
        <svg width="80" height="80" viewBox="0 0 80 80" aria-hidden="true">
          <circle cx="40" cy="40" r="34" fill="#fff" stroke="#ddd6cb" />
          {['N', 'E', 'S', 'W'].map((c, i) => (
            <text key={c} x={40 + Math.sin((i * Math.PI) / 2) * 28} y={40 - Math.cos((i * Math.PI) / 2) * 28 + 3.5} textAnchor="middle" fontSize="8.5" fill="#8f877c">
              {c}
            </text>
          ))}
          {to != null && arrow(to, '#3b82c4', true)}
          {g != null && arrow(g, '#d2402a')}
          <circle cx="40" cy="40" r="2.5" fill="#3d3832" />
        </svg>
        <div className="sw-text">
          <div className="sw-line">
            <span className="sw-key fire" /> New area toward <b>{g != null ? compass(g) + ' ' + Math.round(g) + '°' : '—'}</b>
          </div>
          <div className="sw-line">
            <span className="sw-key wind" /> Wind toward <b>{to != null ? compass(to) + ' ' + Math.round(to) + '°' : '—'}</b>
          </div>
          <div className="sw-verdict">
            {off != null ? (off < 45 ? 'Growth roughly downwind' : off > 135 ? 'Growth against the wind' : 'Growth across the wind') + ' (' + off + '° apart). ' : ''}
            Between {when2(data, times[k - 1])} and {when2(data, times[k])}.
          </div>
        </div>
      </div>
    </Section>
  )
}

function AnalysisTab({ data }: { data: Data }) {
  const k = useCase((s) => s.k)
  const delivery = useCase((s) => s.delivery)
  const an = data.analysis
  const times = activeTimes(data, delivery)
  const [bench, setBench] = useState<Benchmark>()
  useEffect(() => {
    benchmark().then(setBench)
  }, [])
  const rows = an?.steps ?? []
  const cover = k >= 0 ? rows[k]?.coverPct : rows.at(-1)?.coverPct
  const sp = data.spectral
  const table = useRef<HTMLDivElement>(null)
  useEffect(() => {
    table.current?.querySelector('tr.sel')?.scrollIntoView({ block: 'nearest' })
  }, [k])
  return (
    <>
      {data.dated && (
        <Section
          title="Map by map"
          sub={an ? '(measured on the maps and the DEM)' : '(from the source maps)'}
          act={
            <button
              className="btn-sm"
              onClick={() =>
                downloadCsv(
                  data.entry.id + '-analysis.csv',
                  [...(delivery ? ['delivery_utc', 'capture_utc'] : ['time_utc']), 'mapped_ha', 'net_change_ha', 'interval_h', 'perimeter_km', 'mean_slope_deg', 'mean_elevation_m', 'wind_kmh', 'wind_from_deg', 'temp_c', 'rh_pct', 'rain_mm'],
                  data.steps.map((s, i) => {
                    const a = rows[i]
                    const delta = i ? +(s.ha - data.steps[i - 1].ha).toFixed(3) : null
                    const gap = i ? +((times[i] - times[i - 1]) / H).toFixed(5) : null
                    return [...(delivery ? [s.delivered!] : []), s.time, s.ha, delivery ? delta : a?.deltaHa ?? delta, delivery ? gap : a?.intervalH ?? gap, a?.perimeterKm ?? +perimeterKm(s.rings).toFixed(3), a?.meanSlopeDeg ?? null, a?.meanElevationM ?? null, a?.windKmh ?? null, a?.windFromDeg ?? null, a?.tempC ?? null, a?.rhPct ?? null, a?.rainMm ?? null]
                  }),
                )
              }
            >
              <Icon name="download" size={11} /> CSV
            </button>
          }
        >
          <div className="fa-table" ref={table}>
            <table>
              <thead>
                <tr>
                  <th>{delivery ? 'Delivered' : 'Map'}</th>
                  <th>Area</th>
                  <th>Net</th>
                  {delivery ? <th>Gap (h)</th> : <th title="Net mapped change per hour since the previous map">ha/h</th>}
                  <th title="ERA5 wind at the map time">Wind</th>
                </tr>
              </thead>
              <tbody>
                {data.steps.map((s, i) => {
                  const a = rows[i]
                  const gap = i ? (data.times[i] - data.times[i - 1]) / H : 0
                  const d = i ? s.ha - data.steps[i - 1].ha : null
                  return (
                    <tr key={i} className={(i === k ? 'sel' : '') + (i > k ? ' future' : '')} onClick={() => seek(times[i])}>
                      <td>{stamp(times[i])}</td>
                      <td>{haShort(s.ha).replace(' ha', '')}</td>
                      <td className={d != null && d < 0 ? 'neg' : ''}>{d == null ? '—' : (d >= 0 ? '+' : '') + num(d, Math.abs(d) < 10 ? 1 : 0)}</td>
                      <td>{delivery ? (i ? num(gap, 2) : '—') : d != null && gap > 0 ? num(d / gap, Math.abs(d / gap) < 10 ? 1 : 0) : '—'}</td>
                      <td>{a?.windKmh != null ? num(a.windKmh, 0) + (a.windFromDeg != null ? ' ' + compass(a.windFromDeg) : '') : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="fa-foot">{delivery ? 'Revisions can arrive out of capture order. Changes reflect published maps. Weather refers to capture time.' : 'Net change can be negative when a later map is smaller. It is never a flame speed.'}</p>
        </Section>
      )}
      {an?.terrain && (
        <Section title="Terrain" sub="(Terrain Tiles DEM)" badge="DERIVED">
          <div className="metrics">
            <Metric ic="tri" lab="Highest" val={num(an.terrain.maxM)} unit="m" />
            <Metric ic="area" lab="Lowest" val={num(an.terrain.minM)} unit="m" />
            <Metric ic="chart" lab="Mean slope" val={num(an.terrain.meanSlopeDeg, 1)} unit="°" />
          </div>
          {k >= 0 && rows[k]?.meanElevationM != null && (
            <p className="fa-foot">
              Inside map {(data.order?.[k] ?? k) + 1}: mean elevation {num(rows[k].meanElevationM)} m, mean slope {num(rows[k].meanSlopeDeg, 1)}°.
            </p>
          )}
        </Section>
      )}
      {cover && Object.keys(cover).length > 0 && (
        <Section title="Land cover inside the map" sub={k >= 0 ? '(map ' + ((data.order?.[k] ?? k) + 1) + ')' : ''} badge="EXTERNAL">
          <div className="fa-cover" role="img" aria-label="Land cover composition">
            {Object.entries(cover)
              .sort((a, b) => b[1] - a[1])
              .map(([name, pct]) => (
                <i key={name} style={{ width: pct + '%', background: coverColor(name) }} title={name + ' ' + pct.toFixed(1) + '%'} />
              ))}
          </div>
          <div className="fa-cover-l">
            {Object.entries(cover)
              .sort((a, b) => b[1] - a[1])
              .filter(([, p]) => p >= 0.5)
              .map(([name, pct]) => (
                <span key={name}>
                  <i style={{ background: coverColor(name) }} />
                  {name} <b>{pct.toFixed(pct < 10 ? 1 : 0)}%</b>
                </span>
              ))}
          </div>
          <p className="fa-foot">ESA WorldCover 2021, a fixed reference year unrelated to the burning.</p>
        </Section>
      )}
      {sp && sp.medianDNBR != null && (
        <Section title="Spectral change" sub={sp.dates?.length === 2 ? '(' + sp.dates[0] + ' → ' + sp.dates[1] + ')' : ''} badge="DERIVED">
          <div className="metrics">
            <Metric ic="delta" lab="Median dNBR" val={num(sp.medianDNBR, 2)} unit="" />
            <Metric ic="chart" lab="10–90%" val={num(sp.q10, 2) + ' – ' + num(sp.q90, 2)} unit="" />
            <Metric ic="eye" lab="Valid pixels" val={num((sp.validFraction ?? 0) * 100)} unit="%" />
          </div>
          <p className="fa-foot">Inside the last dated map, between two Sentinel-2 scenes. Post-event change with gaps, not burn severity.</p>
        </Section>
      )}
      {!an && data.dated && (
        <Section title="Measurements">
          <p className="fa-muted">Terrain, land cover and weather per map are not published for this record yet. Areas come from the source maps.</p>
        </Section>
      )}
      {bench?.summary?.length ? <Bench bench={bench} /> : null}
    </>
  )
}
function Metric({ ic, lab, val, unit }: { ic: string; lab: string; val: ReactNode; unit: string }) {
  return (
    <div className="metric">
      <span className="ic">
        <Icon name={ic} size={13} />
      </span>
      <span className="lab">{lab}</span>
      <span className="val">
        {val} <small>{unit}</small>
      </span>
    </div>
  )
}

function Bench({ bench }: { bench: Benchmark }) {
  const models = ['persistence', 'radial', 'trees']
  return (
    <Section title="Forecast check" sub="(separate experiment)" badge="DERIVED" className="fa-bench">
      <p className="fa-foot first">
        {bench.status}. {bench.scope}. These are Copernicus EMS deliveries, not this record. Lower Brier is better.
      </p>
      <table className="fa-btable">
        <thead>
          <tr>
            <th>Horizon</th>
            {models.map((m) => (
              <th key={m}>{m}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {bench.summary!.map((h) => (
            <Fragment key={h.horizon}>
              <tr>
                <td>
                  <b>{h.horizon} h</b>
                  <small>{h.testPairs ?? '—'} test pairs</small>
                </td>
                {models.map((m) => (
                  <td key={m}>{num(h.scores?.[m]?.brier, 3)}</td>
                ))}
              </tr>
              <tr className="ci">
                <td>vs persistence</td>
                <td>—</td>
                {models.slice(1).map((m) => {
                  const v = h.versusPersistence?.[m]
                  return <td key={m}>{v ? (v.observed >= 0 ? '+' : '') + v.observed.toFixed(4) : '—'}</td>
                })}
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
      <p className="fa-foot">
        All scores and differences use the same observed cells, including previously mapped burns. Differences come from few independent episodes. Protocol and limits in <a href="./methods.html#lab">Methods</a>.
      </p>
    </Section>
  )
}

function EvidenceTab({ data, engine }: { data: Data; engine: Engine }) {
  const clock = useCase((s) => s.clock)
  const go = useCase((s) => s.go)
  const compare = useCase((s) => s.compare)
  const images = useCase((s) => s.images)
  const visible = useCase((s) => s.layers)
  const an = data.analysis
  const shown = data.hotspots.filter((p) => data.origin + p.h * H <= clock)
  const sensors = useMemo(() => {
    const m = new Map<string, number>()
    for (const p of shown) m.set(p.sensor, (m.get(p.sensor) ?? 0) + 1)
    return [...m]
  }, [shown.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const [similar, setSimilar] = useState<ReturnType<typeof neighbours>>()
  useEffect(() => {
    let alive = true
    corpus.research()
      .then((all) => alive && setSimilar(neighbours(data.entry, all)))
      .catch(() => alive && setSimilar([]))
    return () => {
      alive = false
    }
  }, [data.entry])
  const scene = (label: string, s: Analysis['image'], file: string, id: ImageId) =>
    s && (
      <div className="fa-scene-card">
        <button className="thumb" style={{ backgroundImage: `url(${labUrl(data.entry.id, file)})` }} onClick={() => setLayer(id, { on: !visible[id].on })} aria-label={'Toggle ' + label}>
          <span>{s.date}</span>
        </button>
        <div>
          <b>{label}</b>
          <div className="rm">
            {s.source} · {Math.round((s.coverage ?? 0) * 100)}% coverage{s.unclearFraction ? ' · ' + Math.round(s.unclearFraction * 100) + '% unclear' : ''}
          </div>
          <div className="rm mono">{s.products?.join(', ')}</div>
          {images[id] && (
            <button className="btn-sm" onClick={() => setLayer(id, { on: !visible[id].on })}>
              {visible[id].on ? 'Hide on terrain' : 'Show on terrain'}
            </button>
          )}
        </div>
      </div>
    )
  return (
    <>
      {(an?.image || an?.after) && (
        <Section title="Satellite scenes" sub="(Sentinel-2 L2A)" badge="EXTERNAL">
          {scene(an?.image?.relation === 'reference' ? 'Reference scene' : 'Before the fire', an?.image, 'surface.jpg', 'surface')}
          {scene('After the fire', an?.after, 'after.jpg', 'after')}
        </Section>
      )}
      {an?.thermal && (
        <Section title="Satellite detections" sub="(to the cursor)" badge="EXTERNAL">
          <div className="metrics">
            <Metric ic="flame" lab="Shown" val={n(shown.length)} unit={'of ' + n(data.hotspots.length)} />
            <Metric ic="target" lab="Peak so far" val={shown.length ? num(Math.max(...shown.map((p) => p.frp))) : '—'} unit="MW" />
          </div>
          {sensors.length > 0 && <p className="fa-foot">{sensors.map(([s, c]) => s + ' ' + n(c)).join(' · ')}</p>}
          <p className="fa-foot">
            NASA FIRMS detections inside this view over the record period, not assigned to one fire. Each appears when its overpass time is reached.{' '}
            {an.thermalSources?.map((s, i) => (
              <a key={s.url} href={s.url} target="_blank" rel="noreferrer">
                [{i + 1}]
              </a>
            ))}
          </p>
        </Section>
      )}
      <Section title="Similar records" sub="(retrospective)" act={compare ? <button className="btn-sm" onClick={() => go?.({ against: undefined }, true)}>Clear</button> : undefined}>
        {!similar ? (
          <p className="fa-muted">Searching the research records…</p>
        ) : !similar.length ? (
          <p className="fa-muted">No comparable record.</p>
        ) : (
          similar.map(({ row, why }) => (
            <div key={row.id} className={'fa-sim' + (compare?.entry.id === row.id ? ' on' : '')}>
              <div>
                <b>{row.name}</b>
                <div className="rm">
                  {country(row.country)} · {row.start.slice(0, 10)} · {haShort(row.ha)} · {Math.round(km(row, data.entry))} km away
                </div>
                {why.length > 0 && <div className="rm">Shares: {why.join(', ')}</div>}
              </div>
              <div className="fa-sim-b">
                <button className="btn-sm" onClick={() => go?.({ against: compare?.entry.id === row.id ? undefined : row.id }, true)} title="Draw its last map on this terrain at the same scale">
                  <Icon name="compare" size={11} /> {compare?.entry.id === row.id ? 'Shown' : 'Compare'}
                </button>
                <button className="btn-sm" onClick={() => { engine.setCompare(null); go?.({ case: row.id, against: undefined, step: undefined, time: undefined }) }}>
                  Open
                </button>
              </div>
            </div>
          ))
        )}
        <p className="fa-foot">Its last map is drawn dashed over this terrain at the same scale, and its area over time in the first chart.</p>
      </Section>
      <Section title="Source">
        <dl className="kv">
          <dt>Dataset</dt>
          <dd>
            {data.entry.url ? <a href={data.entry.url} target="_blank" rel="noreferrer">
              {data.entry.source} ↗
            </a> : data.entry.source}
          </dd>
          {data.entry.credit && (
            <>
              <dt>Credit</dt>
              <dd>{data.entry.credit}</dd>
            </>
          )}
          {data.entry.license && (
            <>
              <dt>Licence</dt>
              <dd>{data.entry.license}</dd>
            </>
          )}
          {data.entry.report && (
            <>
              <dt>Report</dt>
              <dd>
                <a href={data.entry.report} target="_blank" rel="noreferrer">
                  Official report ↗
                </a>
              </dd>
            </>
          )}
          {an?.source && (
            <>
              <dt>Measures</dt>
              <dd>{an.source}</dd>
            </>
          )}
        </dl>
      </Section>
    </>
  )
}

function AboutTab({ data }: { data: Data }) {
  const exaggeration = useCase(s => s.exaggeration)
  const e = data.entry
  return (
    <>
      <Section title="What you are seeing">
        <p className="fa-p">
          {data.unit === 'day'
            ? `${data.steps.length} burn days of this event. Where available, cells have a retrospective burn-day estimate from MODIS MCD64A1 (Collection 6.1). Undated cells are shown separately, in blue. The colour of a dated cell tells its day, from dark (first) to bright (last); there is no time of day and no observed flame line. Areas per day are shares of the recorded area by cell count, hence approximate.`
            : data.unit === 'hour'
            ? `${n(data.steps.length)} hourly extents of this fire, reconstructed by GOFER-Combined from geostationary GOES-16/17 fire detections. The colour of a cell tells the hour it joined the extent, from dark (first hour) to bright (last hour); the pale edge is the extent at the cursor and the brightest cells are those that joined in that hour. Each hour is an estimate of the mapped extent, not a ground survey.`
            : data.dated
            ? `${data.steps.length} maps of this fire, each drawn at the time it was made. The colour of a patch tells when it first appeared on a map, from dark (first map) to bright (last map). Playing the timeline reveals each map at its recorded time; nothing is drawn between two maps.`
            : data.steps.length
              ? 'One published outline of the burnt area, without times inside the fire. It sits on the real terrain at true scale.'
              : 'Only the location of this record is published.'}
        </p>
        {data.hotspots.length > 0 && (
          <p className="fa-p">
            Satellite detections from NASA FIRMS appear when their overpass time is reached and fade {data.unit === 'hour' ? 'out after 18 hours' : 'over the next two days'}. They are not assigned to this
            fire.
          </p>
        )}
        <p className="fa-p">The terrain is a public elevation model with the relief exaggerated {exaggeration.toFixed(1)}×; drag with the right button or two fingers to tilt and turn.</p>
      </Section>
      {(e.notes || data.notes) && (
        <Section title="Notes on this record">
          {e.notes && <p className="fa-p">{e.notes}</p>}
          {data.notes && data.notes !== e.notes && <p className="fa-p">{data.notes}</p>}
        </Section>
      )}
      {e.url && (
        <Section title="Source">
          <p className="fa-p">
            {e.source}
            {e.credit ? ' · ' + e.credit : ''}
            {e.license ? ' · ' + e.license : ''}
          </p>
          <p className="fa-p">
            <a className="btn-ghost" href={e.url} target="_blank" rel="noreferrer">
              {e.collection === 'world' ? 'Source ↗ GWIS' : 'Source ↗'}
            </a>
          </p>
        </Section>
      )}
      <Section title="Methods">
        <p className="fa-p">
          Sources, processing and limits are documented in <a href="./methods.html#atlas">Methods</a>. Every chart can be downloaded as CSV.
        </p>
        <p className="fa-p">
          Keyboard: <kbd>Space</kbd> play · <kbd>←</kbd> <kbd>→</kbd> previous and next map.
        </p>
      </Section>
    </>
  )
}

