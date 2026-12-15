import {useEvidence} from '../citation/context'
import { heatOnDay } from './dailyHeat'
import { opticalSummary, spectralPair } from './spectralPair'
import { qualityLabel, recordNote } from './coverLabels'
import { Charts,Events } from './caseSeries'
import { isMidnight, published, day, hm, stamp, shortSeries, droneFrames, seconds, when2, utc, unitName, mapNumber, extentWord, dmy, num, duration, dayWindow, seriesRange, tickHours, weatherAt, interval } from './caseFormat'
import { useFootprintLocator } from './map/useFootprintLocator'
import { capabilities, recordLabel } from './capabilities'
import { LoadNotice } from './LoadNotice'
// An opened record. The globe's camera flies down onto real terrain and the cream dashboard of the
// original replays wraps it: timeline, charts, key events, layers, analysis and evidence.
// Times are those of the source maps; nothing is interpolated between two maps.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { Icon } from '../components/Icon'
import { type Pt } from '../components/MiniChart'
import { currentLayout, useLayout } from '../lib/layout'
import { SpeedMenu } from '../components/SpeedMenu'
import { downloadCsv } from '../lib/ui'
import { Credits, parseAt, type Go } from './Atlas'
import { nearDateLineGap } from './map/mosaic'
import { isoInstant, parseInstant } from '../modules/twoClocks/clock'
import { loadGeometry, assemble, thermalPoints, peakPower, activeTimes, onAxis, stepAt, type Data } from './caseData'
import { corpus } from './corpus'
import { PanelLanguage, usePanelText } from './panelText'
import { Section, Detections, EffisCard, DailySeries, DateQuality, AboutTab } from './RecordFacts'
import {
  caseExtras,
  area,
  country,
  dataUrl,
  effisSceneUrl,
  getStudy,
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
  type Box,
  type EffisScene,
  type Entry,
  type Point,
} from './data'
import { RAMP, type CaseHover, type CaseLayer, type Engine, type ImageId } from './map/engine'
import { anchor, centroid, compass, growthBearing, head, perimeterKm } from './map/geo'
import { padBox, RingsField } from './map/firefx'
import { inSpain } from './map/spain'
import { colorize, coverColor, DNBR, feather, summits, type Summit } from './map/raster'
import type { Base } from './map/style'
import { GroundReference,RegionalCredit,restoreReferencePhoto,RegionalOrtho, RegionalOrthoControl, useRegionalOrtho, orthoRegionFor } from './RegionalOrtho'
import { ToolBar, ToolBody, toolFrom, localeFrom } from './Tools'
import type { Locale, ToolId, Resource } from '../contracts/atlasV2'
import { SceneFinder } from './SceneFinder'
import { translate } from '../i18n/field'
import { crop, fetchPhoto, type Photo, type Side } from './sceneLayer'
import { twilight } from './map/lighting'
import { TimelineKey, LandKey, landName } from './ReadingKey'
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
interface Compare {
  entry: Entry
  rings: Point[][]
  pts: Pt[]
  ha: number
}
interface State {
  reliefLayers?:Record<string,Layer>
  issues?: Resource[]
  retryExtras?: ()=>void
  data?: Data
  error?: string
  clock: number
  k: number
  playing: boolean
  speed: number
  delivery: boolean
  layers: Record<LayerKey, Layer>
  exaggeration: number
  orbit: boolean
  flight: boolean
  observation?: Side
  photo?: Photo
  photoTint?: number
  photoIssue?: 'absent' | 'failed'
  fxPreference?: boolean
  savedDates?:Record<string,string>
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

// Show the automatic choice while the terrain loads, without promising "off".
function autoIllustration({data,fxPreference,layers,photo,base}:State) {
  return !!data?.dated && !droneFrames(data) && fxPreference == null && !layers.fx.on && !photo &&
    !layers.surface.on && !layers.after.on && !layers.dnbr.on && !layers.land.on && base === 'satellite'
}

// ---------------------------------------------------------------- formatting
const speedLabel = (s: number) => (s === 0 ? 'Map by map' : s < 1 / 60 ? Math.round(s * 3600) + '×' : s < 1 ? Math.round(s * 60) + ' min/s' : s + ' h/s')
const SPEEDS = [0.25, 0.5, 1, 2, 3, 6, 12, 24, 48, 96]
const shortSpeeds = [1, 4, 8, 16, 32, 48, 60, 120].map(s => s / 3600)

const rampCss = 'linear-gradient(90deg,' + RAMP.map(([p, c]) => c + ' ' + p * 100 + '%').join(',') + ')'

// weather rows: indices of the ERA5 fields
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
  return <PanelLanguage.Provider value={localeFrom(p.q)}><Panel engine={p.engine} q={p.q} /></PanelLanguage.Provider>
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
    useCase.setState({ ...fresh(), base: base ?? 'satellite', setBase, go, back, sheet: currentLayout() === 'phone' && initial.has('tab') && !toolFrom(initial) ? recordTab(initial, entry) : null }, true)
    if (initial.get('fx') === '1') setLayer('fx', { on: true })
    else if (initial.get('render') === 'measured' || initial.get('fx') === '0') set({ fxPreference:false })
    ;(async () => {
      const supplemental = ()=>caseExtras(entry,c.signal).catch(error=>{
        if(c.signal.aborted) return undefined
        throw error
      })
      const extras = entry.collection === 'gofer' ? undefined : supplemental()
      const primary=await loadGeometry(entry,c.signal)
      if(c.signal.aborted)return
      const {b, steps, study, rec, painter, hourly, undatedCells}=primary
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
      const frame = () => {
        if(engine.restoredCase===entry.id){
          engine.restoredCase=undefined
          engine.startView()
          return
        }
        const shared=parseAt(initial,'caseAt')
        if(shared && Math.abs(shared.center[0])<=180 && Math.abs(shared.center[1])<=85.05113 &&
          shared.zoom<=engine.map.getMaxZoom() && shared.pitch<=engine.map.getMaxPitch()){
          engine.startView()
          engine.map.stop().jumpTo(shared)
          return
        }
        engine.flyToBox(b, { focus: true, pitch: small ? 52 : 60, bearing: -12, maxZoom, duration: animate ? 450 : 0, extra: small ? 90 : 36 })
      }
      const detail = entry.collection === 'europe'
      if (detail) frame()
      const extra = detail ? await extras : undefined
      if(c.signal.aborted)return
      const d=assemble(entry,primary,extra)
      const {flags,context,spectral:sp,delivered,dated,times,hotspots,origin,end,start}=d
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
            const spots = thermalPoints(th.thermal, origin)
              .filter((p) => p.h >= (cur.start - origin) / H - 24 && p.h <= (cur.end - origin) / H)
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
      if(!engine.retiring) {
        engine.setCase(null)
        engine.setExaggeration(1.25)
        engine.orbit(false)
      }
      useCase.setState(fresh(), true)
    }
  }, [entry, engine]) // eslint-disable-line react-hooks/exhaustive-deps

  // If the satellite mosaic fails, use a dated study image while no sharper orthophoto
  // is available. A manual change of the scene always takes precedence.
  const regional = useRegionalOrtho()
  const canShowReference=!data?.dated || Date.parse(data.analysis?.image?.date ?? "")<=clock
  const autoScene = useRef<{entry:Entry; selected?: Layer; touched?:boolean} | undefined>(undefined)
  useEffect(()=>{
    if(!data || !images.surface || data.scene) return
    // Recovery also needs to run this effect, otherwise a temporary scene
    // becomes a permanent user selection after EOX comes back.
    if(!noMosaic && !autoScene.current?.selected) return
    if(autoScene.current?.entry!==data.entry) autoScene.current={entry:data.entry}
    const state=autoScene.current
    const update=()=>{
      const {layers,observation,photo}=useCase.getState()
      if(state.selected && state.selected!==layers.surface) state.touched=true
      if(state.touched || layers.after.on || observation || photo) return
      const sharp=engine.map.getZoom()>=10.5 && (regional.status==='ok' || (engine.orthoTiles.ok>0 && inSpain(data.entry.lon,data.entry.lat)))
      const want=!!noMosaic && canShowReference && !sharp && base==='satellite' && layers.sat.on
      if(!state.selected && layers.surface.on) { state.touched=true; return }
      if(want!==layers.surface.on){
        setLayer('surface',{on:want})
        state.selected=useCase.getState().layers.surface
      }
    }
    update()
    engine.map.on('moveend',update)
    return ()=>{engine.map.off('moveend',update)}
  },[data,images.surface,engine,noMosaic,canShowReference,base,regional.status])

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
    if (terrainReady && autoIllustration(useCase.getState()) &&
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
        if (wait >= 1000) {
          wait -= 1000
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
    <RegionalOrtho locale={localeFrom(q)} engine={engine} entry={data.entry} base={base ?? 'satellite'} underScene={!!photo} />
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

function mapCaption(data: Data, k: number, delivery: boolean, locale: Locale, clock:number) {
  const t = translate(locale)
  if (k < 0) return t('Antes del primer mapa','Before the first ' + extentWord(data),'Antes do primeiro mapa')
  const index = mapNumber(data,k)
  const position = index + t(' de ',' of ',' de ') + data.steps.length
  const ms = activeTimes(data, delivery)[k]
  const date = new Date(ms)
  if (data.unit === 'day') {
    if(Math.floor(clock/(24*H))>Math.floor(ms/(24*H))){
      const detections=heatOnDay(data.entry,clock)
      return day(clock,locale)+t(' sin mapa nuevo · se ve el ',' no new map · showing ',' sem mapa novo · vê-se ')+day(ms,locale)
        +(detections?' · FIRMS '+detections:'')
    }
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
  const locatorEnabled=useCase(s=>s.layers.scar.on || s.layers.front.on)
  const locator=useFootprintLocator(engine,data,locatorEnabled)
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
      el.innerHTML = `<div class="lbl-event"><span class="ring"></span><span class="txt"><b>${when2(data, times[i], locale)}</b><span class="full">${unitName(data,locale)} ${mapNumber(data,i)} · ${haShort(data.steps[i].ha,locale)}</span></span></div>`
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
      el.innerHTML = `<div class="lbl-event alert"><span class="ring"></span><span class="txt"><b>${when2(data, times[k], locale)}</b><span class="full">${unitName(data,locale)} ${mapNumber(data,k)} · ${haShort(data.steps[k].ha,locale)}</span></span></div>`
      extra = engine.marker(el, anchors[k], 'top-left')
      L.set('cur', { el, at: anchors[k]!, prio: 10 })
    }
    for (const [i, v] of m) {
      // The event list navigates the whole series, the map only shows evidence already reached.
      v.el.hidden = i > k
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
        if (it.el.hidden) continue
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
      el.innerHTML = `<span>▲</span><div>${i === 0 ? label('Cumbre','Summit','Cume') : label('Pico','Peak','Pico')}<b>${num(p.m,0,locale)} m</b></div>`
      L.set('p' + i, { el, at: [p.lon, p.lat], prio: 0.5 - i * 0.1 })
      return engine.marker(el, [p.lon, p.lat], 'top-left')
    })
    return () => {
      offs.forEach((f) => f())
      for (const key of [...L.keys()]) if (key.startsWith('p')) L.delete(key)
    }
  }, [peaks, labelsOn, engine, locale])

  useEvidence(()=>{
    if (!data || error || new URLSearchParams(location.search).get('tool')==='twoClocks') return
    const step=data.steps[k]
    const lines:string[]=[]
    if (step) lines.push(['#'+((data.order?.[k]??k)+1),step.time,step.delivered && 'Delivery '+step.delivered,
      step.source,Number.isFinite(step.ha) ? step.ha+' ha' : ''].filter(Boolean).join(' · '))
    if (photo) lines.push([photo.scene.platform,photo.scene.time,photo.scene.url].join(' · '))
    else for(const [on,s,fallback] of [[surfaceOn && images.surface,data.analysis?.image,data.scene?.before],
      [afterOn && images.after,data.analysis?.after,data.scene?.after]] as const){
      if(on && s?.date) lines.push([s.source,s.date,...(s.products??[])].filter(Boolean).join(' · '))
      else if(on && fallback) lines.push(['Sentinel-2',fallback.time,fallback.item].join(' · '))
    }
    if (data.hotspots.length || data.profile?.firms?.length) lines.push('NASA FIRMS (MODIS/VIIRS)')
    if (data.context?.weather) lines.push('ERA5 · Open-Meteo')
    return {lines}
  })
  if (error)
    return (
      <div className="fa-case-error" role="alert">
        <b>{t('No se ha podido abrir la ficha', 'This record could not be opened', 'Não foi possível abrir a ficha')}</b>
        <p>{error}</p>
        {retry && <button className="btn-dark" onClick={retry}>{t('Reintentar','Retry','Tentar novamente')}</button>}
        <button className="btn-dark" onClick={() => (back ? back() : go?.({ case: undefined }))}>
          ← {t('Volver al atlas', 'Back to the atlas', 'Voltar ao atlas')}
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
      <Compass engine={engine} locale={locale} />
      {data && (
        <div className="banner fa-banner" data-record={data.entry.id} data-mode={capabilities(data.entry).mode}>
          {locator && <span data-locator="scale" className="pill">{t('Ubicación · perímetro menor de 8 píxeles','Location · footprint under 8 pixels','Localização · perímetro inferior a 8 píxeis')}</span>}
          {retry && <LoadNotice issues={issues} locale={locale} retry={retryExtras ?? retry} />}
          {data.dated ? (
            <span className="pill">
              <Icon name="calendar" size={12} />
              {mapCaption(data,k,delivery,locale,clock)}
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
        <div className={'fa-fx-note' + (phone ? ' compact' : '') + (sceneShown ? ' below-scene' : '')} role="note" title={fireExplanation(data,locale)}>
          <Icon name="flame" size={11} />
          <span><b>{t('Fuego ilustrado','Fire illustration','Fogo ilustrado')}</b></span>
          <button aria-label={t('Desactivar el fuego ilustrado','Turn off the illustrated fire','Desativar o fogo ilustrado')} onClick={() => setLayer('fx', { on: false })}>
            <Icon name="x" size={11} />
          </button>
        </div>
      )}
      {compare && (
        <div className="fa-cmp-pill">
          <i />
          <span>
            Equal scale: <b>{compare.entry.name}</b> · {haShort(compare.ha,locale)}
          </span>
          <button aria-label={t('Quitar comparación','Remove comparison','Remover comparação')} onClick={() => go?.({ against: undefined }, true)}>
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
      <Credits phone={phone} extra={extra} locale={locale}><RegionalCredit locale={locale}/></Credits>
    </>
  )
}

function Compass({ engine, locale }: { engine: Engine; locale:Locale }) {
  const t=translate(locale)
  const [bearing, setBearing] = useState(engine.map.getBearing())
  useEffect(() => {
    const f = () => setBearing(engine.map.getBearing())
    engine.map.on('rotate', f)
    return () => {
      engine.map.off('rotate', f)
    }
  }, [engine])
  return (
    <button className="compass fa-compass" onClick={() => engine.resetNorth()} aria-label={t('Orientar al norte','Reset north','Orientar para norte')} title={t('Orientar al norte','Reset north','Orientar para norte')}>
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
    <div className="fa-legend" role="group" aria-label={t('Leyenda','Legend','Legenda')}>
      {fx ? (
        <>
          <div className="fa-fx-note fa-legend-h" role="note" title={fireExplanation(data,locale)}>
            <Icon name="flame" size={12} />
            <b>{t('Fuego ilustrado','Fire illustration','Fogo ilustrado')}</b>
            <button aria-label={t('Desactivar el fuego ilustrado','Turn off the illustrated fire','Desativar o fogo ilustrado')} onClick={() => setLayer('fx', { on: false })}>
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
            {when(h.hotspot.time.length === 17 ? h.hotspot.time.replace('Z', ':00Z') : h.hotspot.time, locale)} · {num(h.hotspot.frp, 1,locale)} MW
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
        {num(h.lngLat[1],4,locale)}°, {num(h.lngLat[0],4,locale)}°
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
  const automatic = useCase(autoIllustration) && !reduceMotion && engine.status.terrain !== 'off'
  useEffect(() => {
    const f = () => setPitch(engine.map.getPitch())
    engine.map.on('pitch', f)
    return () => {
      engine.map.off('pitch', f)
    }
  }, [engine])
  const frame = () => engine.comparisonFrame ? engine.comparisonFrame() : data && engine.flyToBox(data.frame, { focus: true, pitch: pitch < 5 ? 0 : Math.max(45, pitch), bearing: engine.map.getBearing(), maxZoom: 16, duration: 1400, extra: 36 })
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
          <Icon name="drone" size={15} /> <span className="flight-full">{flight}</span><span className="flight-short">{t('Vuelo', 'Fly', 'Voo')}</span>
        </button>
      </div>}
      <div className="ctlgrp" role="group" aria-label={t('Vista','View','Vista')}>
        <button className={pitch < 5 ? 'on' : ''} aria-pressed={pitch < 5} onClick={() => engine.map.easeTo({ pitch: 0, duration: 900 })}>
          2D
        </button>
        <button className={pitch >= 5 ? 'on' : ''} aria-pressed={pitch >= 5} onClick={() => engine.map.easeTo({ pitch: 62, duration: 900 })}>
          3D
        </button>
      </div>
      <div className="ctlgrp zoom" role="group" aria-label={t('Zoom y relieve','Zoom and relief','Zoom e relevo')}>
        <button onClick={() => engine.zoomBy(-1)} aria-label={t('Alejar','Zoom out','Afastar')}>
          −
        </button>
        <button
          className="fa-ex"
          title={t('Escala vertical del relieve','Vertical exaggeration of the terrain','Escala vertical do relevo')}
          aria-label={t('Relieve ','Relief ','Relevo ') + (terrainOn ? num(ex,1,locale) + '×' : t('plano','flat','plano'))}
          onClick={() => {
            if (!terrainOn) setLayer('terrain', { on: true })
            set({ exaggeration: exs[(exs.indexOf(ex) + 1) % exs.length] ?? 1.6 })
          }}
        >
          {terrainOn ? num(ex,1,locale) + '×' : t('plano','flat','plano')}
        </button>
        <button onClick={() => engine.zoomBy(1)} aria-label={t('Acercar','Zoom in','Aproximar')}>
          +
        </button>
      </div>
      {!!data?.steps.length && (
        <div className="ctlgrp" role="group" aria-label={t('Representación','Rendering','Representação')}>
          <button className={'fa-fx-btn' + (fx ? ' on' : '')} aria-pressed={fx} onClick={() => setLayer('fx', { on: !fx })} title={fireExplanation(data,locale)} aria-label={t('Llamas ilustradas','Illustrative flames','Chamas ilustradas')}>
            {t('Llamas','Flames','Chamas')} <span className="fa-fx-state" aria-hidden="true" data-state={fx?t('sí','on','sim'):automatic?'auto':t('no','off','não')} />
          </button>
        </div>
      )}
      <div className="ctlgrp">
        <button disabled={reduceMotion} className={orbit ? 'on' : ''} aria-pressed={orbit} onClick={() => set({ orbit: !orbit })} title={reduceMotion ? t('Giro desactivado por movimiento reducido','Orbit unavailable with reduced motion','Rotação desativada por movimento reduzido') : t('Girar despacio alrededor del incendio','Orbit slowly around the fire','Rodar devagar em torno do incêndio')} aria-label={t('Girar alrededor del incendio','Orbit','Rodar em torno do incêndio')}>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
            <ellipse cx="8" cy="8" rx="6.5" ry="3.2" />
            <path d="M12.6 5.2l1.4 0.4-.5 1.4" />
          </svg>
        </button>
        <button onClick={frame} title={t('Encuadrar todo el incendio','Frame the whole fire','Enquadrar todo o incêndio')} aria-label={t('Centrar incendio','Frame the fire','Centrar incêndio')}>
          <Icon name="target" size={14} />
        </button>
        {!phone && (
          <button className="fs" onClick={full} title={t('Pantalla completa','Full screen','Ecrã inteiro')} aria-label={t('Pantalla completa','Full screen','Ecrã inteiro')}>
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
        <CaseCharts data={data} locale={locale} />
      </div>
      <CaseEvents data={data} locale={locale} />
    </div>
  )
}

function tabLabels(locale: Locale): Record<string,string> {
  const t = translate(locale)
  return {
    charts: t('Gráficos','Charts','Gráficos'), events: t('Hitos','Key events','Eventos'),
    layers: t('Capas','Layers','Camadas'), analysis: t('Análisis','Analysis','Análise'),
    evidence: t('Evidencia','Evidence','Evidência'), about: t('Guía','About','Guia'),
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
  const research = useCase((s) => hasStudy(s.data?.entry))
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
        <button key={id} role="tab" aria-selected={sheet === id} className={sheet === id ? 'on' : ''} onClick={() => { go?.({ tool:undefined, tab:sheet === id || id === 'layers' || id === 'charts' || id === 'events' ? undefined : id }, true); set({ sheet: sheet === id ? null : id }) }}>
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
  const times = activeTimes(data, delivery)
  const span = Math.max(1, data.end - data.start)
  const x = (t: number) => ((t - data.start) / span) * 100
  const [width,setWidth]=useState(0)
  useEffect(()=>{
    if(!track.current)return
    const observer=new ResizeObserver(([item])=>setWidth(Math.floor(item.contentRect.width)))
    observer.observe(track.current)
    return ()=>observer.disconnect()
  },[compact])
  const ticks = useMemo(() => {
    const out: { t: number; label: string; sub?: string }[] = []
    const hours = span / H
    const step = tickHours(hours)
    const stepH=step*Math.max(1,Math.ceil(hours/step/Math.max(1,Math.floor(width/62))))
    const first = Math.ceil(data.start / (stepH * H)) * stepH * H
    for (let t = first; t <= data.end; t += stepH * H) out.push({ t, label: stepH < 24 ? hm(t) : day(t,locale), sub: stepH < 24 && new Date(t).getUTCHours() === 0 ? day(t,locale) : undefined })
    return out
  }, [data, span, locale, width])
  // detections along the track, binned
  const bins = useMemo(() => {
    if (!data.hotspots.length && !data.signals?.length) return []
    const nb = 120,
      out = new Array(nb).fill(0)
    for (const p of data.hotspots) {
      const i = Math.floor(((data.origin + p.h * H - data.start) / span) * nb)
      if (i >= 0 && i < nb) out[i] += 1
    }
    // FIRMS days inside a GlobFire perimeter: a count is complete at the last detection of the day
    const t0 = Date.parse(data.entry.start.slice(0, 10) + 'T00:00:00Z')
    for (const [d, , , last, count] of data.signals ?? []) {
      const i = Math.floor(((t0 + d * 24 * H + last * 60000 - data.start) / span) * nb)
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
      let closest = 0.8
      for (const m of times) {
        const gap = Math.abs(x(m) - f * 100)
        if (gap < closest) { closest = gap; t = m }
      }
      seek(t)
    }
    move(e)
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
  const jump = useRef<HTMLDialogElement>(null)
  const cutInput = useRef<HTMLInputElement>(null)
  const dayOnly = data.unit === 'day'
  const fieldTime = (ms: number) => new Date(ms).toISOString().slice(0, dayOnly ? 10 : 23)
  const jumpLabel = dayOnly ? tr('Elegir día', 'Choose date', 'Escolher dia') :
    tr('Elegir fecha y hora', 'Choose date and time', 'Escolher data e hora')
  const byTime = <select className="fa-by-time" aria-label={tr('Ir al mapa por fecha','Go to map by date','Ir ao mapa por data')}
    value={k} onChange={event => {
      const target = event.target.value
      if (target !== 'cut') return seek(times[Number(target)])
      set({playing:false})
      if (cutInput.current) cutInput.current.value = fieldTime(clock)
      jump.current?.showModal()
    }}>
      <option value="cut">{jumpLabel}…</option>
      {k<0 && <option disabled value={-1}>—</option>}
      {times.map((time,i)=><option key={i} value={i}>{unitName(data,locale)} {mapNumber(data,i)} · {when2(data,time,locale)}{utc(data)}</option>)}
    </select>
  const span0 = (data.times[data.times.length - 1] - data.times[0]) / H
  return (
    <div className={'tl-top fa-tl' + (compact ? ' compact' : '')}>
      <dialog className="fa-time-dialog" ref={jump} aria-label={jumpLabel}>
        <form method="dialog" onSubmit={event => {
          event.preventDefault()
          const value = cutInput.current?.value
          if (!value) return
          const at = Date.parse(value + (dayOnly ? 'T00:00:00Z' : 'Z'))
          if (!Number.isFinite(at)) return
          // A native field only shows milliseconds. Keep the original delivery
          // instant, including sub-ms precision, when confirming unchanged.
          if (value !== fieldTime(clock) && (dayOnly || at !== Math.floor(clock))) seek(at)
          jump.current?.close()
        }}>
          <label>{jumpLabel}{utc(data)}
            <input ref={cutInput} type={dayOnly?'date':'datetime-local'} required step={dayOnly?1:'any'}
              min={fieldTime(data.start)} max={fieldTime(data.end)} />
          </label>
          <p>{delivery ? tr('Verás el último mapa entregado hasta entonces. La publicación pudo ser posterior.',
            'You will see the latest map delivered by then. Publication may have come later.',
            'Verá o último mapa entregue até então. A publicação pode ter ocorrido mais tarde.') :
            tr('Verás el último mapa hasta esa fecha. La superficie real puede quedar fuera de ambas estimaciones. Los mapas y los focos pueden publicarse más tarde.',
            'You will see the latest map by that date. The actual area can fall outside both estimates. The maps and heat readings may have been published later.',
            'Verá o último mapa até essa data. A área real pode ficar fora das duas estimativas. Os mapas e os focos podem ter sido publicados mais tarde.')}</p>
          <button type="submit">{tr('Ir a la fecha','Go to date','Ir para a data')}</button>
          <button type="button" onClick={()=>jump.current?.close()}>{tr('Cancelar','Cancel','Cancelar')}</button>
        </form>
      </dialog>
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
            {byTime}
            <small className="fa-tl-sub" title={data.unit==='day' ? tr('MODIS sin hora','MODIS dates, no time of day','MODIS sem hora') : tr('Sin interpolación','No interpolation','Sem interpolação')}>
              {seriesRange(data.start,data.end,locale)} ·{' '}
              {data.unit === 'hour'
                ? num(data.steps.length,0,locale) + tr(' mapas horarios en ',' hourly extents over ',' mapas horários em ') + duration(span0,locale) + tr(' · reconstrucción horaria',' · each hour as reconstructed',' · reconstrução horária')
                : data.unit === 'day'
                  ? dayWindow(data.times,locale) + tr(' · MODIS sin hora',' · MODIS dates, no time of day',' · MODIS sem hora')
                  : data.steps.length + tr(' mapas fechados en ',' dated maps over ',' mapas datados em ') + duration(span0,locale) + tr(' · sin interpolación',' · nothing is drawn between maps',' · sem interpolação')}
            </small>
          </span>
        </div>
      )}
      <div className="tl-row">
        {compact&&<span className="fa-step-choice">
          <span aria-hidden="true">{unitName(data,locale)} {k<0?'—':mapNumber(data,k)} / {times.length}</span>
          <span aria-hidden="true">▾</span>{byTime}
        </span>}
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
          <SpeedMenu locale={locale} value={speed} label={speedLabel} options={[0, ...(shortSeries(data) ? shortSpeeds : SPEEDS)]}
            seconds={s => span / H / s} onChange={speed => set({ speed })} />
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
            <span key={i} className={'fa-map-mk' + (i <= k ? ' past' : '') + (i === k ? ' cur' : '')} style={{ left: x(t) + '%' }} title={unitName(data,locale)+' ' + mapNumber(data,i) + ' · ' + when2(data,t,locale) + utc(data) + ' · ' + area(data.steps[i].ha,locale)} />
          ))}
          <div className="handle" style={{ left: x(clock) + '%' }} />
          <div className="bubble" style={{ left: width<146 ? '50%':`clamp(73px, ${x(clock)}%, calc(100% - 73px))` }}>
            {data.unit === 'day' ? day(clock,locale) + ' · MODIS ' + (k + 1) : when2(data,clock,locale) + ' UTC'}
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

function CaseCharts({data,locale}: {data:Data;locale:Locale}) {
 const clock=useCase(s=>s.clock)
 const delivery=useCase(s=>s.delivery)
 const compare=useCase(s=>s.compare)
 return <Charts data={data} locale={locale} clock={clock} delivery={delivery} compare={compare}/>
}
function CaseEvents({data,locale,flat}: {data:Data;locale:Locale;flat?:boolean}) {
 const clock=useCase(s=>s.clock)
 const delivery=useCase(s=>s.delivery)
 return <Events data={data} locale={locale} clock={clock} delivery={delivery} seek={seek} flat={flat}/>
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
            <div className="v">{prof?.areaHa != null ? num(prof.areaHa, prof.areaHa < 10 ? 2 : prof.areaHa < 100 ? 1 : 0,locale) + ' ha' : e.ha ? haShort(e.ha,locale) : '—'}</div>
            <div className="l">{prof?.areaHa != null ? phone ? t('Área medida','Geometry area','Área medida') : t('Área medida · EFFIS ≈ ', 'Geometry area · EFFIS ', 'Área medida · EFFIS ≈ ') + num(e.ha,0,locale) + (locale === 'en' ? ' ha rounded' : ' ha') : last ? t('Área cartografiada', 'Mapped area', 'Área cartografada') : t('Área publicada', 'Reported area', 'Área publicada')}</div>
          </div>
          <div>
            <div className="v">{perim ? (perim < 1 ? num(perim * 1000,0,locale) + ' m' : num(perim, perim < 10 ? 1 : 0,locale) + ' km') : '—'}</div>
            <div className="l">{prof?.perimeterM != null ? t('Perímetro geodésico','Geodesic perimeter','Perímetro geodésico') : t('Longitud del contorno','Perimeter of the outline','Comprimento do contorno')}</div>
          </div>
          <div>
            <div className="v fa-v-date">{prof?.first ? published(prof.first, true, locale) : range(e, locale)}</div>
            <div className="l">{e.collection === 'world' ? t('Fechas de quema MODIS','MODIS burn dates','Datas de queima MODIS') : e.collection === 'effis' ? (prof?.first ? isMidnight(prof.first) ? t('Primer mapa EFFIS','First EFFIS map','Primeiro mapa EFFIS') : t('Primer mapa EFFIS · zona horaria sin indicar','First EFFIS map · time zone unknown','Primeiro mapa EFFIS · fuso desconhecido') : t('Cartografía satelital','Satellite mapping dates','Cartografia de satélite')) : t('Fechas publicadas','Dates in the source','Datas publicadas')}</div>
          </div>
          <div>
            {prof?.firms ? <>
              <div className="v">{num(prof.firms.reduce((sum,row) => sum + row[1],0),0,locale)}</div>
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
          {e.notes && (!last || !prof?.cover || (prof.naturaPct != null && (prof.naturaPct > 100 || prof.naturaPct < 0))) && <span className="fa-single-src"> {recordNote(e,locale)}</span>}
        </p>
        <div className="btnrow">
          {phone && <button className="btn-ghost fa-measure" onClick={()=>{set({sheet:null});go?.({tool:'twin3d'},true)}}>{t('Medir','Measure','Medir')}</button>}
          {e.sequence && (
            <a className="btn-red" href={'?case=' + encodeURIComponent(e.sequence) + '&fx=1&lang=' + locale} onClick={event => {
              if (!go || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              go({ case: e.sequence, fx: '1', step: undefined, time: undefined, gy: undefined, against: undefined, clock: undefined })
            }}>
              <Icon name="play" size={11} /> {t("Ver los mapas por fecha","Replay the dated sequence","Ver os mapas por data")}
            </a>
          )}
          {e.report && (
            <a className="btn-ghost" href={e.report} target="_blank" rel="noreferrer">
              {t('Informe oficial','Official report','Relatório oficial')} ↗
            </a>
          )}
          {e.url && <a className="btn-ghost" href={e.url} target="_blank" rel="noreferrer">
            {t('Fuente','Source','Fonte')} ↗
          </a>}
          {phone && (
            <button className="btn-ghost fa-details" aria-expanded={!!sheet} onClick={() => { go?.({tool:undefined, tab:undefined},true); set({sheet:sheet ? null : 'layers'}) }}>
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
function restoreProject(engine:Engine,view:import('../modules/proTools/project').View){
  const s=useCase.getState()
  if (!s.data)return true
  const delivery=view.basis==='delivery'&&!!s.data.delivered
  const data=onAxis(s.data,delivery)
  const time=view.time==null?s.clock:Math.min(data.end,Math.max(view.time,data.start))
  const k=view.time==null?s.k:stepAt(data.times,time)
  const layers=structuredClone(s.layers)
  let partial=(view.basis==='delivery'&&!delivery)||(view.time!=null&&view.time!==time)
  for(const name of Object.keys(layers) as LayerKey[]){
    const next=view.layers[name]
    if(!next){partial=true;continue}
    const drape=['surface','after','land','dnbr'].includes(name)
    const allowed=!drape || (s.images[name as ImageId] && (name==='land'||k===data.steps.length-1||
      (name==='surface'&&Date.parse(data.analysis?.image?.date??'')<=time)))
    if(next.on&&!allowed)partial=true
    layers[name]={on:!!allowed&&next.on,opacity:next.opacity}
  }
  if(view.reference)restoreReferencePhoto(view.reference.on,view.reference.opacity)
  set({data,delivery,k,clock:time,layers,reliefLayers:view.reliefLayers,playing:false,flight:false,orbit:false,photo:undefined,observation:undefined,hover:null,
    fxPreference:layers.fx.on,exaggeration:view.exaggeration,savedDates:view.dateView})
  const {lon,lat,bearing,pitch,zoom}=view.camera
  engine.map.stop().jumpTo({center:[lon,lat],bearing,pitch,zoom})
  s.go?.({base:view.base==='map'?'map':undefined,against:view.comparison},true)
  return partial
}
function ActiveTool({data, engine, go, locale, tool, close, q}: {
  q?:URLSearchParams
  data:Data; engine:Engine; go:Go; locale:Locale; tool:ToolId; close:()=>void
}) {
  const comparingDates=tool==='twin3d'&&!!q?.has('cv')
  useEffect(()=>{
    if(!comparingDates||!q)return
    const savedDates=Object.fromEntries([...q].filter(([k])=>/^cv[abxdkf]?$/.test(k)))
    set({playing:false,orbit:false,savedDates})
  },[comparingDates,q])
  const rank = useCase(s=>s.k)
  const exaggeration = useCase(s=>s.exaggeration)
  const step = data.order?.[rank] ?? rank
  const study = data.captured ?? data
  const regional=useRegionalOrtho()
  const reliefLayers=useCase(s=>s.reliefLayers)
  const thermalPixels = useCase(s=>s.passFocus?.pixels)
  const knownSteps = useMemo(()=>data.order?.slice(0,rank+1) ?? Array.from({length:rank+1},(_,i)=>i),[data.order, rank])
  const readOutline = useMemo(()=> {
    const painter = study.painter
    return painter ? (index:number)=>knownSteps.includes(index)?painter.inspectionRings(index):[] : undefined
  },[study.painter, knownSteps])
  const clockMs = useCase(s=>s.clock)
  const layers = useCase(s=>s.layers)
  const images = useCase(s=>s.images)
  return <ToolBody {...{tool,engine,locale,go,close,step,clockMs,layers,images}}
    entry={data.entry} frame={data.frame} steps={study.steps} hotspots={data.hotspots}
    comparingDates={comparingDates} exaggeration={exaggeration} dateView={()=>useCase.getState().savedDates} restoreView={view=>restoreProject(engine,view)}
    reference={regional.region?{on:regional.on,opacity:regional.opacity}:undefined}
    reliefLayers={reliefLayers} setReliefLayers={next=>set({reliefLayers:next})}
    pause={()=>set({playing:false,orbit:false,hover:null})} knownSteps={knownSteps} clockBasis={data.order?'delivery':'capture'} readOutline={readOutline} thermalPixels={thermalPixels}
    context={data.context} analysis={study.analysis} profile={data.profile} spectral={data.spectral}
    setLayer={layerFromTool} seek={seekFromTool} />
}
function hasStudy(entry?:Entry) {
  return entry?.collection === 'europe' || entry?.collection === 'incident'
}
function recordTab(query?: URLSearchParams, entry?: Entry): Tab {
  const tab = query?.get('tab')
  if (tab === 'about' || (hasStudy(entry) && (tab === 'analysis' || tab === 'evidence'))) return tab
  return 'layers'
}
function Panel({ engine, q }: Pick<Props,'engine'|'q'>) {
  const layout = useLayout()
  const data = useCase((s) => s.data)
  const tab = recordTab(q, data?.entry)
  const sheet = useCase((s) => s.sheet)
  const go = useCase((s) => s.go)
  const [expanded, expand] = useState(false)
  const tool = toolFrom(q)
  const locale = localeFrom(q)
  const labels = tabLabels(locale)
  const t = translate(locale)
  // The map and its tools share a single return path. Keep the initiating
  // control for keyboard users even though the scroll pane is remounted.
  const previous = useRef(tool)
  const returnTo = useRef<string | null>(null)
  const caseId = data?.entry.id
  useEffect(() => { returnTo.current = null; expand(false) }, [caseId])
  useEffect(() => {
    if (previous.current === tool) return
    const last = previous.current
    previous.current = tool
    const target = tool
      ? '.fa-tool-bar .back'
      : returnTo.current==='dates' ? '.fa-shelf [data-dates]' : '.fa-shelf [data-id="' + (returnTo.current || last) + '"]'
    document.querySelector<HTMLElement>(target)?.focus()
    if (!tool) returnTo.current = null
  }, [tool])
  const choose = useCallback((next?:ToolId,dates=false) => {
    if (next && !tool) returnTo.current = dates?'dates':next
    expand(false)
    if (layout === 'phone') set({sheet:next ? null : tab})
    go?.({tool:next,...(dates?{cv:'swipe',...useCase.getState().savedDates}:{})}, true)
  },[go,layout,tab,tool])
  const close = useCallback(()=>choose(),[choose])
  const dismiss = useCallback(() => {
    go?.({ tool:undefined, tab:undefined },true)
    set({ sheet:null })
    expand(false)
    document.querySelector<HTMLElement>('.fa-ptabs .on,.fa-bottom.single .fa-details')?.focus()
  }, [go])
  useEffect(() => {
    if (!tool && !(layout === 'phone' && sheet)) return
    function key(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented || useCase.getState().flight) return
      if ((e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable],dialog,[role="combobox"]')) return
      if (tool) close()
      else dismiss()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [sheet,layout,tool,close,dismiss])
  const setTab = (t: Tab) => {
    go?.({ tool:undefined, tab: t === 'layers' ? undefined : t }, true)
  }
  // The background source can appear or wrap as imagery loads. It must not
  // move the row a visitor is about to press.
  const bar = data && go && <>
    <ToolBar comparingDates={tool==='twin3d'&&q?.has('cv')} id={data.entry.id} dates={data.dated||!!data.spectral||data.entry.collection==='effis'||(/^\d{4}-\d\d-\d\d/.test(data.entry.start)&&Number(data.entry.start.slice(0,4))>=2016)} {...{go,tool,choose,locale}} />
    {!tool&&<GroundReference engine={engine} locale={locale}/>}
  </>
  const active = data && go && tool && <ActiveTool {...{data,engine,go,tool,locale,close,q}} />
  if (layout === 'phone') {
    if ((!sheet && !tool) || !data) return null
    const heading = labels[sheet ?? '']
    const body =
      sheet === 'charts' ? (
        <div className="sheet-body fa-sheet-charts">
          <CaseCharts data={data} locale={locale} />
        </div>
      ) : sheet === 'events' ? (
        <CaseEvents data={data} locale={locale} flat />
      ) : (
        <TabBody bar={bar} tab={sheet as Tab} data={data} engine={engine} locale={locale} />
      )
    return (
      <div className={'fa-psheet' + (tool ? ' tool-map' + (expanded?' expanded':'') : '')} role="dialog" aria-label={t('Detalles','Details','Detalhes')}>
        <div className="fa-psheet-h">
          <b>{tool ? data.entry.name : heading}</b>
          {tool ? <button className="fa-sheet-text" aria-expanded={expanded} onClick={()=>expand(!expanded)}>{expanded ? '↙' : '↗'} {expanded?t('Mapa','Map','Mapa'):t('Ampliar','Expand','Expandir')}</button> :
            !data.dated && <button className="fa-sheet-text" onClick={()=>{
              const next = sheet==='about'?'layers':'about'
              go?.({tab:next==='layers'?undefined:next},true)
              set({sheet:next})
            }}>{sheet==='about'?labels.layers:labels.about}</button>}
          <button aria-label={t('Cerrar','Close','Fechar')} onClick={dismiss}>
            <Icon name="x" size={13} />
          </button>
        </div>
        {tool && bar}
        <div className="scroll" key={tool ?? sheet}>{active ?? body}{!tool && (sheet==='charts' || sheet==='events') && bar}</div>
      </div>
    )
  }
  const research = hasStudy(data?.entry)
  const tabs: [Tab, string][] = [
    ['layers', labels.layers],
    ['analysis', labels.analysis],
    ['evidence', labels.evidence],
    ['about', labels.about],
  ]
  return (
    <aside className="right fa-right" aria-label={t('Detalles del incendio','Record details','Detalhes do incêndio')}>
      <div className="tabs" role="tablist" aria-label={t('Secciones de la ficha','Record sections','Secções da ficha')} onKeyDown={e=>{
        if (!['ArrowRight','ArrowLeft','Home','End'].includes(e.key)) return
        const items = Array.from(e.currentTarget.querySelectorAll('button'))
        const here = items.indexOf(e.target as HTMLButtonElement)
        if (here < 0) return
        e.preventDefault()
        const i = e.key==='Home' ? 0 : e.key==='End' ? items.length-1 : (here + (e.key==='ArrowRight'?1:-1)+items.length)%items.length
        items[i].focus()
        items[i].click()
      }}>
        {tabs
          .filter(([t]) => research || t === 'layers' || t === 'about')
          .map(([t, label]) => (
            <button key={t} role="tab" aria-selected={!tool && tab === t} className={!tool && tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {label}
            </button>
          ))}
      </div>
      {tool && bar}
      <div className="scroll" key={tool ?? tab}>{active ?? (data ? <TabBody bar={bar} tab={tab} data={data} engine={engine} locale={locale} /> : <div className="fa-skel tall" />)}</div>
    </aside>
  )
}

function TabBody({ tab, data, engine, locale, bar }: { tab: Tab; data: Data; engine: Engine; locale: Locale; bar:ReactNode }) {
  const relief = useCase(s => tab==='about' && s.layers.terrain.on ? s.exaggeration : null)
  if (tab === 'layers') return <LayersTab data={data} locale={locale} bar={bar} />
  const body = tab === 'analysis' ? <AnalysisTab data={data} />
    : tab === 'evidence' ? <EvidenceTab data={data} engine={engine} /> : <AboutTab data={data} exaggeration={relief} />
  return <>{body}{bar}</>
}

/** What the illustrated fire is drawn from, and what it does not show. */
function fireExplanation(data:Data,locale:Locale) {
  const t = translate(locale)
  return (data.dated
    ? t('El brillo resalta el borde nuevo con los mapas disponibles hasta este paso.',
        'The glow highlights the newest edge using maps available up to this step.',
        'O brilho destaca o limite novo com os mapas disponíveis até este passo.')
    : t('La ilustración sigue el único contorno publicado.', 'The illustration follows the only published outline.', 'A ilustração segue o único contorno publicado.'))
    + t(' Las llamas y brasas son ilustrativas. No indican intensidad, humo, hora, velocidad ni dirección del fuego.',
      ' Flames and embers are illustrative. They do not measure intensity, smoke, timing, speed or direction.',
      ' As chamas e brasas são ilustrativas. Não indicam intensidade, fumo, hora, velocidade ou direção do fogo.')
}

function LayerRow({ id, label, swatch, available = true, slider = true, note }: { id: LayerKey; label: ReactNode; swatch: string; available?: boolean; slider?: boolean; note?: string }) {
  const {t}=usePanelText()
  const layer = useCase(s => s.layers[id])
  const finalSurface = useCase(s => s.finalSurface)
  const tint = useCase(s => s.photo ? (s.photoTint ?? 0.05) : null)
  if (finalSurface && (id==='scar' || id==='front' || id==='undated')) return null
  const l = tint != null && id === 'scar' ? { ...layer, opacity:tint } : layer
  const on = l.on && available && !(tint != null && id === 'fx')
  return (
    <>
    <label className={'layer' + (on ? '' : ' off') + (slider ? '' : ' toggle') + (available ? '' : ' na')} title={note}>
      <input type="checkbox" className="cb" checked={on} disabled={!available} onChange={(e) => setLayer(id, { on: e.target.checked })} />
      <span className="sw" style={{ background: swatch }} />
      <span>{label}</span>
      {slider ? (
        <>
          <input type="range" className="rng" min={0} max={1} step={0.05} value={l.opacity} disabled={!on} aria-label={t('Opacidad','Opacity','Opacidade') + (typeof label === 'string'?' · '+label:'')} aria-valuetext={Math.round(l.opacity * 100)+'%'} onChange={(e) => setLayer(id, { opacity: Number(e.target.value) })} />
          <span className="pct">{Math.round(l.opacity * 100)}%</span>
        </>
      ) : (
        <span className="pct">{available ? '' : 'n/a'}</span>
      )}
    </label>
    {on && id === 'land' && <LandKey />}
    {on && note && ['fire', 'dnbr', 'fx', 'undated'].includes(id) && <p className="fa-layer-reading">{note}</p>}
    </>
  )
}

function HeatDays({data}:{data:Data}) {
  const clock=useCase(s=>s.clock)
  return <Detections data={data} clock={clock} />
}

function LayersTab({ data, locale, bar }: { data: Data; locale: Locale; bar: ReactNode }) {
  const t = translate(locale)
  const layersStart = useRef<HTMLButtonElement>(null)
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
  const research = hasStudy(data.entry)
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
        />
      <div className="fa-case-access">
        <button className="btn-sm" onClick={()=>{
          layersStart.current?.closest('section')?.scrollIntoView({block:'start'})
          layersStart.current?.focus({preventScroll:true})
        }}>{t('Ir a las capas','Go to layers','Ir às camadas')} ↓</button>
        {data.entry.incident && <>
          <a className="btn-sm" href={'?incident=' + encodeURIComponent(data.entry.id) + (locale==='en'?'':'&lang='+locale)}>
            {shortSeries(data) ? t('Ver vuelo original','Watch recorded flight','Ver voo original') : t('Reconstrucción detallada','Detailed reconstruction','Reconstrução detalhada')}
          </a>
          <small>{shortSeries(data)
            ? t('Superficie anotada a mano. Georreferenciación aproximada.','Hand-annotated area. Approximate georeferencing.','Área anotada à mão. Georreferenciação aproximada.')
            : t('Perímetros de Copernicus y detecciones FIRMS.','Copernicus perimeters and FIRMS detections.','Perímetros Copernicus e deteções FIRMS.')}</small>
        </>}
      </div>
      {bar}
      {regionalSource(data.entry.id) && <EvidenceComparison key={data.entry.id} entry={data.entry} locale={locale} go={go} />}
      <Section title={t('Capas','Layers','Camadas')} act={
        <span className="seg fa-base" role="group" aria-label={t('Mapa base','Basemap','Mapa base')}>
          <button ref={layersStart} aria-pressed={base==='satellite'} className={base === 'satellite' ? 'on' : ''} onClick={() => setBase?.('satellite')}>{t('Satélite','Satellite','Satélite')}</button>
          <button aria-pressed={base==='map'} className={base === 'map' ? 'on' : ''} onClick={() => {
            choosePhoto()
            for(const id of ['surface','after'] as const)if(useCase.getState().layers[id].on)setLayer(id,{on:false})
            setBase?.('map')
          }}>{t('Mapa','Map','Mapa')}</button>
        </span>
      }>
        {(data.steps.length > 0 || data.hotspots.length > 0 || !!data.profile?.firms?.length) && <div className="fa-layer-help">
          <b>{t('¿Qué se registró?', 'Where was fire recorded?', 'O que se registou?')}</b>
          {data.dated ? t('Mueve la fecha bajo el mapa para ver qué se había registrado hasta entonces.',
             'Move the timeline below the map to see what had been recorded by then.',
             'Mova a data sob o mapa para ver o que já tinha sido registado.')
           : data.steps.length > 0 ? t('Solo hay un contorno. Baja su opacidad para ver el suelo debajo.',
             'There is one outline. Lower its opacity to see the ground beneath it.',
             'Só há um contorno. Reduza a opacidade para ver o terreno por baixo.')
           : t('Cada punto indica dónde detectó calor un satélite.', 'Each point shows where a satellite detected heat.', 'Cada ponto indica onde um satélite detetou calor.')}
          {data.dated && <TimelineKey data={data}/>}
        </div>}
        {data.steps.length > 0 && <LayerRow id="scar" label={data.unit === 'day' ? t('Celdas por día','Burned cells by day','Células por dia') : data.dated ? t('Área quemada','Burned area','Área ardida') : t('Perímetro cartografiado','Mapped perimeter','Perímetro cartografado')} swatch={data.dated ? rampCss : 'linear-gradient(125deg,#453332,#a68968)'} />}
        {data.dated && <LayerRow id="front" label={outlineLabel(data,locale)} swatch="linear-gradient(90deg,#ff6a1a,#ffe7b5,#ff6a1a)" slider={false} />}
        {data.dated && data.unit === 'map' && <LayerRow id="iso" label={t('Contornos anteriores','Earlier map outlines','Contornos anteriores')} swatch="repeating-linear-gradient(0deg,#3b2a20 0 5px,#ffd9a0 5px 6px)" slider={false} />}
        {data.steps.length > 0 && (
          <LayerRow
            id="fx"
            label={t('Fuego ilustrado','Fire illustration','Fogo ilustrado')}
            swatch="radial-gradient(circle at 50% 70%,#fff1c2 0 12%,#ffab3a 30%,#e2481a 55%,#2a1812 75%)"
            note={fireExplanation(data,locale)}
          />
        )}
        {(data.hotspots.length > 0 || data.profile?.firms?.length || research) ? <LayerRow id="fire" label={t('Detecciones satelitales','Satellite detections','Deteções por satélite')}  swatch="radial-gradient(circle,#fff3b0 0 20%,#ffb02e 35%,#e0461c 60%,#2a1a12 62%)" slider={false} available={!!(data.hotspots.length || data.profile?.firms?.length)} note={data.dated ? t('Cada punto aparece cuando pasa el satélite de NASA FIRMS.','NASA FIRMS points appear at the satellite pass time.','Os pontos do NASA FIRMS aparecem à passagem do satélite.') : t('El calor dentro del perímetro puede tener otro origen.','Heat inside the outline may have other sources.','O calor dentro do perímetro pode ter outra origem.')} /> : null}
        {research && <LayerRow id="land" label={t('Cobertura del suelo 2021','Land cover 2021','Ocupação do solo 2021')}  swatch="conic-gradient(#006400 0 30%,#ffbb22 0 55%,#ffff4c 0 75%,#f096ff 0)" available={!!images.land} />}
        {research && <LayerRow id="dnbr" label={t('Cambio dNBR','dNBR change','Variação dNBR')}  swatch={'linear-gradient(90deg,' + DNBR.map((d) => d[1]).join(',') + ')'} available={!!images.dnbr} note={(data.spectral?.source ? data.spectral.source+' · ' : '')+t('El dNBR compara dos imágenes. El amarillo indica un cambio pequeño y el morado uno mayor. El color por sí solo no mide el daño.', 'dNBR compares two images. Yellow shows a small change and purple a larger one. Colour alone cannot establish burn severity.', 'O dNBR compara duas imagens. O amarelo indica uma pequena alteração e o roxo uma maior. A cor por si só não mede os danos.')} />}
        {data.undated && <LayerRow id="undated" label={t('Sin fecha','Unknown timing','Sem data') + ' · ' + haShort(data.undated.ha,locale)} swatch="#62cce4" slider={false} />}
        {data.undatedCells && (
          <LayerRow
            id="undated"
            label={t('Sin fecha de quema','No burn date','Sem data de queima') + ' · ≈' + haShort(data.undatedCells.ha,locale)}
            swatch="#62cce4"
            slider={false}
            note={n(data.undatedCells.unobserved) + t(' sin fecha compatible de MODIS y ', ' cells without a compatible MODIS date and ', ' sem data compatível do MODIS e ') + n(data.undatedCells.conflicting) + t(' con fechas contradictorias. Se excluyen de la cronología.', ' with conflicting dates, outside the timeline.', ' com datas contraditórias. Excluem-se da cronologia.')}
          />
        )}
        {data.steps.some((s) => s.missing?.length) && <LayerRow id="missing" label={t('Fuera de la imagen','Not seen by the image','Fora da imagem')} swatch="repeating-linear-gradient(45deg,#f2eede 0 2px,transparent 2px 6px),#8b8475" slider={false} />}
        <div className="fa-layer-help">
          <b>{t('Fotos del terreno', 'Imagery of the terrain', 'Imagens do terreno')}</b>
          {t('Fíjate en la fecha de cada foto. El fondo puede ser de otro año.',
             'Check the date on each image. The background may be from a different year.',
             'Veja a data de cada imagem. O fundo pode ser de outro ano.')}
          {images.surface && images.after && t(
            ' Activa la primera imagen y alterna la segunda para comparar el mismo lugar. Si se mezclan colores, desactiva las capas de suelo y dNBR.',
            ' Turn on the first image and toggle the second to compare the same spot. If colours blend, switch off land cover and dNBR.',
            ' Ative a primeira imagem e alterne a segunda para comparar o mesmo local. Se as cores se misturarem, desative o uso do solo e o dNBR.',
          )}
        </div>
        {!data.scene && !images.surface && !images.after && <PhotoButtons data={data} locale={locale} />}
        {(research || data.unit === 'hour' || !!data.scene?.before) && (
          <LayerRow
            id="surface"
            label={(scene?.relation === 'reference' && !data.scene?.before ? t('Referencia','Reference','Referência') : t('Antes','Before','Antes')) + imageDate(data.scene?.before?.time,scene?.date)}
            swatch="linear-gradient(135deg,#55613f,#9a906c 60%,#46503a)"
            available={!!images.surface}
            note={images.surface ? ((scene?.source ?? (data.scene?.before?'Sentinel-2':''))+' · '+t('Imagen sobre el relieve','Image on the terrain','Imagem sobre o relevo')) : t('Sin imagen con fecha','No dated image published','Sem imagem datada')}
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
        <div className="fa-layer-help">
          <b>{t('Orientarse en el mapa', 'Find your bearings', 'Orientar-se no mapa')}</b>
          {t('Pon el relieve a 1× para ver las alturas a escala real.', 'Set relief to 1× to see heights at true scale.', 'Ajuste o relevo para 1× para ver as alturas à escala real.')}
        </div>
        <label className={'layer' + (terrainOn ? '' : ' off')}>
          <input type="checkbox" className="cb" checked={terrainOn} onChange={(e) => setLayer('terrain', { on: e.target.checked })} />
          <span className="sw" style={{ background: 'linear-gradient(135deg,#8a7a62,#d9cdb5 60%,#6d604c)' }} />
          <span>{t('Relieve','Terrain relief','Relevo')}</span>
          <input type="range" className="rng" min={1} max={3.5} step={0.1} value={ex} disabled={!terrainOn} aria-label={t('Escala vertical del relieve','Vertical exaggeration','Escala vertical do relevo')} onChange={(e) => set({ exaggeration: Number(e.target.value) })} />
          <span className="pct">{ex.toFixed(1)}×</span>
        </label>
        <LayerRow id="sat" label={t('Mosaico','Mosaic','Mosaico') + ' · 10 m' + (nearDateLineGap(data.entry.lon, data.entry.lat) ? ' · 2016 / 2020' : ' · 2016')} swatch="linear-gradient(135deg,#5d6b4a,#a49a78 55%,#3f4a37)" available={base === 'satellite'} note={t('Fondo de referencia de Sentinel-2 de 2016. En Chukotka se completan los huecos con ESA WorldCover 2020. La fecha es independiente del incendio.',
            'Sentinel-2 reference imagery from EOX 2016. ESA WorldCover 2020 fills gaps near the Chukotka date line. Dates are independent of the fire.',
            'Fundo de referência Sentinel-2 de 2016. Em Chukotka o ESA WorldCover 2020 preenche as lacunas. A data é independente do incêndio.')} />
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
            note={t('Última fotografía aérea del IGN, hasta 15 cm por píxel desde el zoom 11. Su fecha puede ser distinta a la del incendio. Si no carga se mantiene el fondo de 2016.',
              'Latest IGN aerial photo, up to 15 cm per pixel from zoom 11. Its date can differ from the fire. The 2016 mosaic stays if it fails to load.',
              'Última fotografia aérea do IGN, até 15 cm por píxel a partir do zoom 11. Pode ter outra data. Em caso de falha mantém-se o fundo de 2016.')}
          />
        )}
        <RegionalOrthoControl locale={locale} entry={data.entry} />
        <LayerRow id="hills" label={t('Sombreado','Hillshade','Sombreado')} swatch="linear-gradient(135deg,#fff,#8d8578)" />
        <LayerRow id="labels" label={t('Lugares y etiquetas','Labels and places','Lugares e etiquetas')} swatch="linear-gradient(#f4efe6,#f4efe6) padding-box,#3d3832" slider={false} />
      </Section>
      <Overview data={data} />
      {data.entry.collection === 'effis' && <EffisCard data={data} />}
      {data.scene && <SceneCard data={data} scene={data.scene} />}
      {data.entry.collection === 'world' && data.entry.dateQA !== undefined && <DateQuality data={data} qa={data.entry.dateQA} />}
      {!!data.signals?.length && <HeatDays data={data} />}
      {data.entry.collection === 'world' && <DailySeries data={data} />}
      {data.dated && data.context?.weather && <Weather data={data} />}
      {data.dated && !data.order && <Spread data={data} />}
      {data.entry.start
        ? <SceneFinder locale={locale} key={data.entry.id} entry={data.entry} />
        : <p className="fa-muted">{t('Sin un año conocido no se pueden buscar imágenes de este incendio.', 'An image search needs a year. This record is undated.', 'Sem um ano conhecido não é possível procurar imagens deste incêndio.')}</p>}
    </>
  )
}

/** A dated Sentinel-2 pair prepared for this record, with ERA5 on the mapping day. */
function SceneCard({ data, scene }: { data: Data; scene: EffisScene }) {
  const { t, locale, num } = usePanelText()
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
          {s.item} · {Math.round(s.usableShare * 100)}{t('% útil', '% usable', '% útil')}
        </small>
      </button>
    )
  }
  return (
    <Section title={t('Antes y después · Sentinel-2', 'Sentinel-2 before and after', 'Antes e depois · Sentinel-2')} sub={t('(imágenes con fecha)', '(dated scenes)', '(imagens com data)')} badge="EXTERNAL" className="fa-scene">
      <div className="fa-scene-pair">
        {img('before', t('Antes', 'Before', 'Antes'))}
        {img('after', t('Después', 'After', 'Depois'))}
      </div>
      <p className="fa-foot">
        {t('Pulsa una imagen para verla sobre el terreno a 10 m por píxel. Pulsa de nuevo para ocultarla. El fondo de 2016 y la ortofoto PNOA corresponden a otras fechas.', 'Press a scene to drape it on the terrain (10 m), again to hide it. Only these two scenes are dated to this fire. The background mosaic (2016) and the PNOA orthophoto (latest coverage) are not.', 'Selecione uma imagem para a ver no terreno a 10 m por píxel. Volte a selecionar para ocultar. O fundo de 2016 e a ortofoto PNOA têm outras datas.')} {scene.credit}
      </p>
      {w && Number.isFinite(t0) && (
        <>
          <h4 className="fa-h4">
            ERA5 · {when(w.start.slice(0,10),locale)} <small>(UTC, {t('celda','grid','célula')} {w.lat.toFixed(2)}°, {w.lon.toFixed(2)}°)</small>
          </h4>
          <div className="fa-table fa-scene-wx">
            <table>
              <thead>
                <tr>
                  <th>UTC</th>
                  <th title={t('Temperatura del aire a 2 m', 'Air temperature at 2 m', 'Temperatura do ar a 2 m')}>°C</th>
                  <th title={t('Humedad relativa', 'Relative humidity', 'Humidade relativa')}>{t('HR %', 'RH %', 'HR %')}</th>
                  <th title={t('Viento a 10 m', 'Wind speed at 10 m', 'Vento a 10 m')}>km/h</th>
                  <th title={t('Dirección de procedencia del viento', 'Wind direction (from)', 'Direção de origem do vento')}>{t('Desde', 'From', 'De')}</th>
                  <th title={t('Precipitación', 'Precipitation', 'Precipitação')}>mm</th>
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
            {mapped ? t('EFFIS cartografió el área quemada a las', 'EFFIS mapped the scar at', 'O EFFIS mapeou a área ardida às') + ' ' + mapped.slice(11, 16) + ' ' + t('(sin zona horaria publicada).', '(time zone not published).', '(sem fuso horário publicado).') + ' ' : ''}
            <a href={w.url} target="_blank" rel="noreferrer">
              {t('Consultar ERA5 en Open-Meteo ↗', 'Open-Meteo ERA5 request ↗', 'Consultar ERA5 no Open-Meteo ↗')}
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
function Overview({ data }: { data: Data }) {
  const { t, locale, num, n, area } = usePanelText()
  const e = data.entry
  const k = useCase((s) => s.k)
  const step = k >= 0 ? data.steps[k] : undefined
  const a = k >= 0 ? data.analysis?.steps[k] : undefined
  const unknown = data.undated?.ha
  return (
    <Section title={t('Resumen', 'Overview', 'Resumo')} >
      <dl className="kv">
        <dt>{t('Registro', 'Record', 'Registo')}</dt>
        <dd>{e.name}</dd>
        <dt>{t('Ubicación', 'Location', 'Localização')}</dt>
        <dd>
          {e.collection === 'spain' ? t('España ·', 'Spain ·', 'Espanha ·') + ' ' : e.country ? country(e.country,locale) + ' · ' : ''}{e.lat.toFixed(3)}°, {e.lon.toFixed(3)}°
        </dd>
        <dt>{t('Fuente', 'Source', 'Fonte')}</dt>
        <dd>{e.source}</dd>
        {data.dated ? (
          <>
            <dt>{data.unit === 'hour' ? t('Horas', 'Hours', 'Horas') : data.unit === 'day' ? t('Días con quema', 'Burn days', 'Dias com queima') : t('Mapas', 'Maps', 'Mapas')}</dt>
            <dd>
              {data.unit === 'day' ? dayWindow(data.times,locale) : <>{n(data.steps.length)} {data.unit === 'hour' ? t('mapas horarios', 'hourly extents', 'mapas horários') : t('con fecha', 'dated', 'com data')} · {duration((data.times[data.times.length - 1] - data.times[0]) / H,locale)}</>}
            </dd>
            <dt>{t('En la selección', 'At cursor', 'Na seleção')}</dt>
            <dd>{step ? <b>{(data.approx ? '≈ ' : '') + area(step.ha)}</b> : t('Antes del primer mapa','before the first ' + extentWord(data),'Antes do primeiro mapa')}{step && a?.perimeterKm != null ? ' · ' + num(a.perimeterKm, 1) + ' ' + t('km de borde', 'km edge', 'km de contorno') : ''}</dd>
            <dt>{data.unit === 'day' ? t('Registrada', 'Recorded', 'Registada') : t('Último mapa', 'Final ' + (data.unit === 'hour' ? 'extent' : 'map'), 'Último mapa')}</dt>
            <dd>{data.unit === 'day' ? area(e.ha) + ' ' + t('· registro final', '· final event', '· registo final') : area(data.steps[data.steps.length - 1].ha)}</dd>
            {data.undatedCells && (
              <>
                <dt>{t('Sin fecha', 'No burn date', 'Sem data')}</dt>
                <dd>≈ {area(data.undatedCells.ha)} {t('fuera de la cronología', 'outside the chronology', 'fora da cronologia')}</dd>
              </>
            )}
          </>
        ) : (
          <>
            <dt>{t('Superficie', 'Area', 'Área')}</dt>
            <dd>{area(e.ha)}</dd>
            <dt>{t('Fechas', 'Dates', 'Datas')}</dt>
            <dd>{range(e,locale)}</dd>
          </>
        )}
        {e.reportedHa ? (
          <>
            <dt>{t('Declarada', 'Reported', 'Declarada')}</dt>
            <dd>{area(e.reportedHa)}</dd>
          </>
        ) : null}
        {unknown ? (
          <>
            <dt>{t('Sin fecha', 'Unknown timing', 'Sem data')}</dt>
            <dd>{area(unknown)} {t('fuera de la cronología', 'excluded from the timeline', 'fora da cronologia')}</dd>
          </>
        ) : null}
        {e.quality && (
          <>
            <dt>{t('Calidad', 'Quality', 'Qualidade')}</dt>
            <dd>{e.effisLand ? t('Las fechas corresponden a los mapas. El registro puede incluir quemas prescritas.', e.quality, 'As datas referem-se aos mapas. O registo pode incluir queimas prescritas.') : <span title={e.quality}>{qualityLabel(e.quality, locale)}</span>}</dd>
          </>
        )}
        {step?.source && (
          <>
            <dt>{t('Este mapa', 'This map', 'Este mapa')}</dt>
            <dd><span title={step.source}>{step.source.split(', ').map(v=>v==='Fire personnel'?t('Personal de extinción', v, 'Equipa de combate'):v==='Satellite'?t('Satélite',v,'Satélite'):v).join(', ')}</span>{step.seen != null ? ' · ' + Math.round(step.seen * 100) + t('% del área visible', '% of the area seen', '% da área visível') : ''}</dd>
          </>
        )}
        <dt>ID</dt>
        <dd className="mono">{e.id}</dd>
      </dl>
    </Section>
  )
}

function Weather({ data }: { data: Data }) {
  const { t, num } = usePanelText()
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
    <Section title={t('Tiempo atmosférico', 'Weather', 'Condições meteorológicas')} sub={w ? '(ERA5 · ' + hm(w.time) + ' UTC)' : '(ERA5)'} badge="EXTERNAL">
      {w ? (
        <div className="metrics">
          {m('smoke', t('Viento', 'Wind', 'Vento'), num(w.wind, 1), 'km/h')}
          {m('target', t('Desde', 'From', 'De'), w.dir != null ? compass(w.dir) + ' ' + Math.round(w.dir) + '°' : '—', '')}
          {m('flame', t('Temperatura', 'Temp', 'Temperatura'), num(w.temp, 1), '°C')}
          {m('tri', t('Humedad', 'Humidity', 'Humidade'), num(w.rh), '%')}
          {m('chart', t('Lluvia', 'Rain', 'Chuva'), num(w.rain, 1), 'mm')}
          {m('pin', t('Centro de celda', 'Grid cell', 'Centro da célula'), data.context.weather.lat.toFixed(1) + ', ' + data.context.weather.lon.toFixed(1), '')}
        </div>
      ) : (
        <p className="fa-muted">{t('No hay datos de ERA5 para esta hora.', 'No hourly reanalysis at this time.', 'Sem dados do ERA5 para esta hora.')}</p>
      )}
    </Section>
  )
}

function Spread({ data }: { data: Data }) {
  const { t, locale } = usePanelText()
  const k = useCase((s) => s.k)
  const delivery = useCase((s) => s.delivery)
  if (k < 1) return (
    <Section title={t('Cambio de área y viento', 'Growth vs wind', 'Variação da área e vento')} sub={t('(en este paso)', '(at cursor)', '(neste passo)')} badge="DERIVED">
      <p className="fa-muted">{t('Desde el segundo mapa podrás comparar la dirección del cambio con el viento de ERA5.','From the second map you can compare the direction of new mapped area with the ERA5 wind.','A partir do segundo mapa pode comparar a direção da nova área com o vento do ERA5.')}</p>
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
    <Section title={t('Cambio de área y viento', 'Growth vs wind', 'Variação da área e vento')} sub={t('(en este paso)', '(at cursor)', '(neste passo)')} badge="DERIVED" className="spread-card">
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
            <span className="sw-key fire" /> {t('Área nueva hacia', 'New area toward', 'Nova área para')} <b>{g != null ? compass(g) + ' ' + Math.round(g) + '°' : '—'}</b>
          </div>
          <div className="sw-line">
            <span className="sw-key wind" /> {t('Viento hacia', 'Wind toward', 'Vento para')} <b>{to != null ? compass(to) + ' ' + Math.round(to) + '°' : '—'}</b>
          </div>
          <div className="sw-verdict">
            {off != null ? (off < 45 ? t('A favor del viento', 'Growth roughly downwind', 'A favor do vento') : off > 135 ? t('En contra del viento', 'Growth against the wind', 'Contra o vento') : t('Transversal al viento', 'Growth across the wind', 'Transversal ao vento')) + ' (' + off + t('° de diferencia). ', '° apart). ', '° de diferença). ') : ''}
            {t('Entre', 'Between', 'Entre')} {when2(data, times[k - 1],locale)} {t('y', 'and', 'e')} {when2(data, times[k],locale)}.
          </div>
        </div>
      </div>
    </Section>
  )
}

function AnalysisTab({ data }: { data: Data }) {
  const { t, locale, num } = usePanelText()
  const k = useCase((s) => s.k)
  const delivery = useCase((s) => s.delivery)
  const an = data.analysis
  const times = activeTimes(data, delivery)
  const rows = an?.steps ?? []
  const cover = k >= 0 ? rows[k]?.coverPct : undefined
  const sp = k===data.steps.length-1 ? data.spectral : undefined
  const pair = spectralPair(sp,an,data.context?.bbox)
  const table = useRef<HTMLDivElement>(null)
  useEffect(() => {
    table.current?.querySelector('tr.sel')?.scrollIntoView({ block: 'nearest' })
  }, [k])
  return (
    <>
      {data.dated && (
        <Section
          title={t('Mapa a mapa', 'Map by map', 'Mapa a mapa')}
          sub={an ? t('(mapas y modelo de elevación)', '(measured on the maps and the DEM)', '(mapas e modelo de elevação)') : t('(mapas originales)', '(from the source maps)', '(mapas originais)')}
          act={
            <button
              className="btn-sm"
              onClick={() =>
                downloadCsv(
                  data.entry.id + '-analysis.csv',
                  [...(delivery ? ['delivery_utc', 'capture_utc'] : [data.unit === 'day' ? 'date_utc':'time_utc']), 'mapped_ha', 'net_change_ha', data.unit === 'day' ? 'interval_days':'interval_h', 'perimeter_km', 'mean_slope_deg', 'mean_elevation_m', 'wind_kmh', 'wind_from_deg', 'temp_c', 'rh_pct', 'rain_mm'],
                  data.steps.map((s, i) => {
                    const a = rows[i]
                    const item=interval(data,i)
                    return [...(delivery ? [s.delivered!] : []), data.unit==='day'?s.time.slice(0,10):s.time, s.ha, item?.delta ?? null, item?.gap ?? null, a?.perimeterKm ?? (s.rings.length ? +perimeterKm(s.rings).toFixed(3) : null), a?.meanSlopeDeg ?? null, a?.meanElevationM ?? null, a?.windKmh ?? null, a?.windFromDeg ?? null, a?.tempC ?? null, a?.rhPct ?? null, a?.rainMm ?? null]
                  }),
                )
              }
            >
              <Icon name="download" size={11} /> CSV
            </button>
          }
        >
          <div className="fa-table" tabIndex={0} ref={table}>
            <table>
              <thead>
                <tr>
                  <th>{delivery ? t('Entrega', 'Delivered', 'Entrega') : t('Mapa', 'Map', 'Mapa')}</th>
                  <th>{t('Superficie', 'Area', 'Área')}</th>
                  <th>{t('Cambio', 'Net', 'Variação')}</th>
                  {delivery ? <th>{t('Lapso (h)', 'Gap (h)', 'Intervalo (h)')}</th> : <th title={t('Cambio neto de área respecto al mapa anterior', 'Net mapped change since the previous map', 'Variação líquida da área desde o mapa anterior')}>{data.unit==='day'?'ha/day':'ha/h'}</th>}
                  <th title={t('Viento de ERA5 en la captura', 'ERA5 wind at the map time', 'Vento do ERA5 na captura')}>{t('Viento', 'Wind', 'Vento')}</th>
                </tr>
              </thead>
              <tbody>
                {data.steps.map((s, i) => {
                  const a = rows[i]
                  const item=interval(data,i)
                  const d=item?.delta
                  const value=delivery?item?.gap:item?.rate
                  return (
                    <tr key={i} className={(i === k ? 'sel' : '') + (i > k ? ' future' : '')} onClick={() => seek(times[i])}>
                      <td><button onClick={e=>{e.stopPropagation();seek(times[i])}}>{when2(data,times[i],locale)}</button></td>
                      <td>{haShort(s.ha,locale).replace(' ha', '')}</td>
                      <td className={d != null && d < 0 ? 'neg' : ''}>{d == null ? '—' : (d >= 0 ? '+' : '') + num(d, Math.abs(d) < 10 ? 1 : 0)}</td>
                      <td>{value==null?'—':num(value,delivery?2:Math.abs(value)<10?1:0)}</td>
                      <td>{a?.windKmh != null ? num(a.windKmh, 0) + (a.windFromDeg != null ? ' ' + compass(a.windFromDeg) : '') : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="fa-foot">{delivery ? t('Las revisiones pueden llegar en otro orden. El cambio se calcula entre entregas. El tiempo atmosférico corresponde a la captura.', 'Revisions can arrive out of capture order. Changes reflect published maps. Weather refers to capture time.', 'As revisões podem chegar por outra ordem. A variação calcula-se entre entregas. A meteorologia refere-se à captura.') : t('Si el mapa siguiente cubre menos superficie, el cambio es negativo. Estas diferencias entre mapas no miden la velocidad de las llamas.', 'Net change can be negative when a later map is smaller. It is never a flame speed.', 'Se o mapa seguinte cobrir menos área, a variação é negativa. As diferenças entre mapas não medem a velocidade das chamas.')}</p>
        </Section>
      )}
      {an?.terrain && (
        <Section title={t('Relieve', 'Terrain', 'Relevo')} sub="(Terrain Tiles DEM)" badge="DERIVED">
          <div className="metrics">
            <Metric ic="tri" lab={t('Altitud máxima', 'Highest', 'Altitude máxima')} val={num(an.terrain.maxM)} unit="m" />
            <Metric ic="area" lab={t('Altitud mínima', 'Lowest', 'Altitude mínima')} val={num(an.terrain.minM)} unit="m" />
            <Metric ic="chart" lab={t('Pendiente media', 'Mean slope', 'Declive médio')} val={num(an.terrain.meanSlopeDeg, 1)} unit="°" />
          </div>
          {k >= 0 && rows[k]?.meanElevationM != null && (
            <p className="fa-foot">
              {t('En el mapa', 'Inside map', 'No mapa')} {(data.order?.[k] ?? k) + 1}{t('· altitud media', ': mean elevation', '· altitude média')} {num(rows[k].meanElevationM)} {t('m, pendiente media', 'm, mean slope', 'm, declive médio')} {num(rows[k].meanSlopeDeg, 1)}°.
            </p>
          )}
        </Section>
      )}
      {cover && Object.keys(cover).length > 0 && (
        <Section title={t('Cobertura del suelo', 'Land cover inside the map', 'Ocupação do solo')} sub={k >= 0 ? '(map ' + ((data.order?.[k] ?? k) + 1) + ')' : ''} badge="EXTERNAL">
          <div className="fa-cover" role="img" aria-label={t('Cobertura del suelo por tipo', 'Land cover composition', 'Ocupação do solo por tipo')}>
            {Object.entries(cover)
              .sort((a, b) => b[1] - a[1])
              .map(([name, pct]) => (
                <i key={name} style={{ width: pct + '%', background: coverColor(name) }} title={landName(name,locale) + ' ' + num(pct,1) + '%'} />
              ))}
          </div>
          <div className="fa-cover-l">
            {Object.entries(cover)
              .sort((a, b) => b[1] - a[1])
              .filter(([, p]) => p >= 0.5)
              .map(([name, pct]) => (
                <span key={name}>
                  <i style={{ background: coverColor(name) }} />
                  {landName(name,locale)} <b>{num(pct,pct < 10 ? 1 : 0)}%</b>
                </span>
              ))}
          </div>
          <p className="fa-foot">{t('ESA WorldCover describe el suelo en 2021, sea cual sea la fecha del fuego.', 'ESA WorldCover 2021, a fixed reference year unrelated to the burning.', 'O ESA WorldCover descreve o solo em 2021 independentemente da data do fogo.')}</p>
        </Section>
      )}
      {sp && sp.medianDNBR != null && (
        <Section title={t('Cambio entre imágenes', 'Spectral change', 'Variação entre imagens')} sub={sp.dates?.length === 2 ? '(' + sp.dates[0] + ' → ' + sp.dates[1] + ')' : ''} badge="DERIVED">
          <div className="metrics">
            <Metric ic="delta" lab={t('dNBR mediano', 'Median dNBR', 'Mediana dNBR')} val={num(sp.medianDNBR, 2)} unit="" />
            <Metric ic="chart" lab="10–90%" val={num(sp.q10, 2) + ' – ' + num(sp.q90, 2)} unit="" />
            <Metric ic="eye" lab={t('Píxeles válidos', 'Valid pixels', 'Píxeis válidos')} val={pair ? num(pair.fraction*100,2) : sp.validFraction==null ? '—' : num(sp.validFraction*100)} unit="%" />
          </div>
          {pair&&<p className="fa-foot">{opticalSummary(pair,locale)}</p>}
          <p className="fa-foot">{sp.source} · {t('dNBR mide el cambio entre imágenes. Hace falta más información para valorar el daño.', 'dNBR measures change between images. Confirming damage requires additional evidence.', 'O dNBR mede a mudança entre imagens. É preciso mais informação para avaliar danos.')}</p>
          {pair&&<button type="button" className="btn-ghost" onClick={()=>useCase.getState().go?.({tool:'twin3d',cv:'swipe',cva:'lab-b',cvb:'lab-a',cvf:'1'})}>
            {t('Comparar estas fotos','Compare these photos','Comparar estas fotos')}
          </button>}
        </Section>
      )}
      {!an && data.dated && (
        <Section title={t('Mediciones', 'Measurements', 'Medições')}>
          <p className="fa-muted">{t('La fuente publica la superficie de cada mapa. Faltan datos por mapa de relieve, suelo y meteorología.', 'Terrain, land cover and weather per map are not published for this record yet. Areas come from the source maps.', 'A fonte publica a área de cada mapa. Faltam dados de relevo, solo e meteorologia por mapa.')}</p>
        </Section>
      )}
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

function EvidenceTab({ data, engine }: { data: Data; engine: Engine }) {
  const { t, locale, num, n } = usePanelText()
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
  const [askedForComparison, requestComparison] = useState(false)
  const comparing = askedForComparison || !!compare
  const [similar, setSimilar] = useState<ReturnType<typeof neighbours> | null>()
  const [attempt,retry]=useState(0)
  useEffect(() => {
    if (!comparing) return
    let alive = true
    corpus.research()
      .then((all) => alive && setSimilar(neighbours(data.entry, all)))
      .catch(() => alive && setSimilar(null))
    return () => {
      alive = false
    }
  }, [data.entry, attempt, comparing])
  const scene = (label: string, s: Analysis['image'], file: string, id: ImageId) =>
    s && (
      <div className="fa-scene-card">
        <button className="thumb" disabled={!images[id]} aria-pressed={visible[id].on && !!images[id]} style={{ backgroundImage: `url(${labUrl(data.entry.id, file)})` }} onClick={() => setLayer(id, { on: !visible[id].on })} aria-label={t('Activar o desactivar', 'Toggle', 'Ativar ou desativar') + ' ' + label}>
          <span>{s.date}</span>
        </button>
        <div>
          <b>{label}</b>
          <div className="rm">
            {s.source} · {s.coverage == null ? '—' : Math.round(s.coverage * 100)}{t('% de cobertura', '% coverage', '% de cobertura')}{s.unclearFraction ? ' · ' + Math.round(s.unclearFraction * 100) + t('% sin visibilidad clara', '% unclear', '% com visibilidade reduzida') : ''}
          </div>
          <div className="rm mono">{s.products?.join(', ')}</div>
          {images[id] && (
            <button className="btn-sm" onClick={() => setLayer(id, { on: !visible[id].on })}>
              {visible[id].on ? t('Ocultar en el mapa', 'Hide on terrain', 'Ocultar no mapa') : t('Ver en el mapa', 'Show on terrain', 'Ver no mapa')}
            </button>
          )}
        </div>
      </div>
    )
  return (
    <>
      {(an?.image || an?.after) && (
        <Section title={t('Imágenes de satélite', 'Satellite scenes', 'Imagens de satélite')} badge="EXTERNAL">
          {scene(an?.image?.relation === 'reference' ? t('Imagen de referencia', 'Reference scene', 'Imagem de referência') : t('Antes del incendio', 'Before the fire', 'Antes do incêndio'), an?.image, 'surface.jpg', 'surface')}
          {scene(t('Después del incendio', 'After the fire', 'Depois do incêndio'), an?.after, 'after.jpg', 'after')}
        </Section>
      )}
      {an?.thermal && (
        <Section title={t('Calor por satélite', 'Satellite detections', 'Calor por satélite')} sub={t('(hasta este momento)', '(to the cursor)', '(até agora)')} badge="EXTERNAL">
          <div className="metrics">
            <Metric ic="flame" lab={t('Visibles', 'Shown', 'Visíveis')} val={n(shown.length)} unit={t('de ', 'of ', 'de ') + n(data.hotspots.length)} />
            <Metric ic="target" lab={t('Máximo hasta ahora', 'Peak so far', 'Máximo até agora')} val={num(peakPower(shown)?.frp)} unit="MW" />
          </div>
          {sensors.length > 0 && <p className="fa-foot">{sensors.map(([s, c]) => s + ' ' + n(c)).join(' · ')}</p>}
          <p className="fa-foot">
            {t('Cada punto aparece cuando pasa el satélite. Son detecciones de calor de NASA FIRMS en la zona durante este periodo. Pueden corresponder a otros fuegos.', 'NASA FIRMS detections inside this view over the record period, not assigned to one fire. Each appears when its overpass time is reached.', 'Cada ponto aparece à passagem do satélite. São deteções de calor do NASA FIRMS nesta zona e período. Podem corresponder a outros fogos.')}{' '}
            {an.thermalSources?.map((s, i) => (
              <a key={s.url} href={s.url} target="_blank" rel="noreferrer">
                [{i + 1}]
              </a>
            ))}
          </p>
        </Section>
      )}
      <Section title={t('Incendios similares', 'Similar records', 'Incêndios semelhantes')} sub={t('(comparación posterior)', '(retrospective)', '(comparação posterior)')} act={compare ? <button className="btn-sm" onClick={() => go?.({ against: undefined }, true)}>{t('Quitar', 'Clear', 'Remover')}</button> : undefined}>
        {!comparing ? <button type="button" className="btn-sm fa-compare-start" onClick={()=>requestComparison(true)}>
          {t('Comparar el tamaño con otros incendios','Compare sizes with other fires','Comparar a dimensão com outros incêndios')}
        </button> : similar === null ? (
          <p className="fa-muted" role="status">
            {t('No se pudieron consultar los registros.', 'Could not load the records.', 'Não foi possível consultar os registos.')}
            {' '}<button className="btn-sm" onClick={()=>{setSimilar(undefined);retry(v=>v+1)}}>{t('Reintentar','Retry','Tentar de novo')}</button>
          </p>
        ) : !similar ? (
          <p className="fa-muted">{t('Buscando incendios similares…', 'Searching the research records…', 'A procurar incêndios semelhantes…')}</p>
        ) : !similar.length ? (
          <p className="fa-muted">{t('No se encontraron registros comparables.', 'No comparable record.', 'Não foram encontrados registos comparáveis.')}</p>
        ) : (
          similar.map(({ row, why }) => (
            <div key={row.id} className={'fa-sim' + (compare?.entry.id === row.id ? ' on' : '')}>
              <div>
                <b>{row.name}</b>
                <div className="rm">
                  {country(row.country,locale)} · {row.start.slice(0, 10)} · {haShort(row.ha,locale)} · {Math.round(km(row, data.entry))} {t('km de distancia', 'km away', 'km de distância')}
                </div>
                {why.length > 0 && <div className="rm">{t('En común', 'Shares:', 'Em comum')} {why.join(', ')}</div>}
              </div>
              <div className="fa-sim-b">
                <button className="btn-sm" onClick={() => go?.({ against: compare?.entry.id === row.id ? undefined : row.id }, true)} title={t('Superponer su último mapa a la misma escala', 'Draw its last map on this terrain at the same scale', 'Sobrepor o último mapa à mesma escala')}>
                  <Icon name="compare" size={11} /> {compare?.entry.id === row.id ? t('Visible', 'Shown', 'Visível') : t('Comparar', 'Compare', 'Comparar')}
                </button>
                <button className="btn-sm" onClick={() => { engine.setCompare(null); go?.({ case: row.id, against: undefined, step: undefined, time: undefined }) }}>
                  {t('Abrir', 'Open', 'Abrir')}
                </button>
              </div>
            </div>
          ))
        )}
        {comparing && <p className="fa-foot">{t('La línea discontinua muestra otro incendio trasladado aquí para comparar tamaños. El primer gráfico compara sus superficies en el tiempo.',
          'The dashed line shows another fire moved here to compare sizes. The first chart compares their areas over time.',
          'A linha tracejada mostra outro incêndio deslocado para aqui para comparar áreas. O primeiro gráfico compara as áreas ao longo do tempo.')}</p>}
      </Section>
      <Section title={t('Fuente', 'Source', 'Fonte')}>
        <dl className="kv">
          <dt>{t('Conjunto de datos', 'Dataset', 'Conjunto de dados')}</dt>
          <dd>
            {data.entry.url ? <a href={data.entry.url} target="_blank" rel="noreferrer">
              {data.entry.source} ↗
            </a> : data.entry.source}
          </dd>
          {data.entry.credit && (
            <>
              <dt>{t('Créditos', 'Credit', 'Créditos')}</dt>
              <dd>{data.entry.credit}</dd>
            </>
          )}
          {data.entry.license && (
            <>
              <dt>{t('Licencia', 'Licence', 'Licença')}</dt>
              <dd>{data.entry.license}</dd>
            </>
          )}
          {data.entry.report && (
            <>
              <dt>{t('Informe', 'Report', 'Relatório')}</dt>
              <dd>
                <a href={data.entry.report} target="_blank" rel="noreferrer">
                  {t('Informe oficial ↗', 'Official report ↗', 'Relatório oficial ↗')}
                </a>
              </dd>
            </>
          )}
          {an?.source && (
            <>
              <dt>{t('Medidas', 'Measures', 'Medições')}</dt>
              <dd>{an.source}</dd>
            </>
          )}
        </dl>
      </Section>
    </>
  )
}
