// Compare two moments of the same place: a curtain over the map, two synchronised views, or one
// view at a time. The host map keeps the camera and the replay. Each side only knows what had
// been observed (or delivered) by its own instant. The archive after a replay cut stays closed
// unless it is opened explicitly, and every side states its observation, delivery and coverage.
import {useEvidence} from '../../citation/context'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { csv, download } from '../twin3d/shared'
import { heatDays } from '../../atlas/dailyHeat'
import { opticalSummary, opticalRecord } from '../../atlas/spectralPair'
import { selection, sketch } from '../survey/session'
import { recordKey } from '../survey/measurements'
import { createPortal } from 'react-dom'
import type { CaseToolsProps, Locale } from '../../contracts/atlasV2'
import type { Painter } from '../../atlas/map/mask'
import { capabilities } from '../../atlas/capabilities'
import { weatherAt } from '../../atlas/caseFormat'
import { area, when } from '../../atlas/data'
import { crop } from '../../atlas/sceneLayer'
import { translate } from '../../i18n/field'
import { SideLayers, type SideDraw } from './layers'
import {
  afterCut, caveats, CLEAR, cutFrom, defaults, deliveries, detectionsAt, drawnAt, knownSteps, labPair, moments, onClock,
  readState, shiftYear, stepTimes, toQuery, widestGap, type Caveat, type Clock, type Moment, type Mode, type Prepared, type SideFacts, type State, type Unit, type View,
} from './moments'
import { effisPrepared, painterFactory, sceneLoader, type Loaded, type Scene } from './sources'
import { hideHost, secondView, type Second } from './sync'
import './style.css'

type Side = 'a' | 'b'
type Show = 'replay' | Side
type Layout = 'table' | 'stacked'
type Props = CaseToolsProps & { layout?: Layout; axis?: 'x' | 'y' }
const H = 3_600_000

export default function Chronoview(p: Props) {
  return <Compare key={p.entry.id} {...p} />
}

function useText(locale: Locale) {
  return useMemo(() => translate(locale), [locale])
}
const fmt = (ms: number | undefined, locale: Locale, dayOnly = false) =>
  ms == null || !Number.isFinite(ms) ? '—' : when(dayOnly ? new Date(ms).toISOString().slice(0, 10) : new Date(ms).toISOString(), locale)
function span(ms: number, t: ReturnType<typeof translate>) {
  const h = Math.round(Math.abs(ms) / H)
  if (h < 1) return Math.max(1, Math.round(Math.abs(ms) / 60000)) + ' min'
  if (h < 48) return h + ' h'
  const d = Math.round(h / 24)
  return d + ' ' + t(d === 1 ? 'día' : 'días', d === 1 ? 'day' : 'days', d === 1 ? 'dia' : 'dias')
}

function Compare(p: Props) {
  const { entry, steps, engine, locale, go } = p
  const t = useText(locale)
  const caps = capabilities(entry)
  const unit: Unit = caps.sequence === 'hour' ? 'hour' : caps.sequence === 'day' ? 'day' : 'map'
  const [drawing]=useState(()=>sketch(selection(recordKey(p))))
  const [initial] = useState(() => readState(new URLSearchParams(location.search)))
  const times = useMemo(() => stepTimes(steps), [steps])
  const delivered = useMemo(() => deliveries(steps), [steps])
  const query = new URLSearchParams(location.search)
  const cut = cutFrom(query, p.clockMs)
  const forcedDelivery = cut?.axis === 'delivery' && !!delivered
  const [mode, setMode] = useState<Mode>(initial.mode ?? 'swipe')
  const [show, setShow] = useState<Show>('replay')
  const [clockChoice, setClock] = useState<Clock>(initial.clock ?? (query.get('clock') === 'delivery' ? 'delivery' : 'capture'))
  const clock: Clock = delivered ? (forcedDelivery ? 'delivery' : clockChoice) : 'capture'
  const [open, setOpen] = useState(!!initial.open)
  const [x, setX] = useState(initial.x ?? 50)
  const [view, setView] = useState<View>(initial.view ?? (engine.map.getPitch() < 5 ? '2d' : '3d'))
  const [chosen, choose] = useState<Partial<Record<Side, string>>>({ a: initial.a, b: initial.b })

  // ---------- prepared images and their dates ----------
  const [effis, setEffis] = useState<Prepared[] | undefined>(entry.collection === 'effis' ? undefined : [])
  useEffect(() => {
    if (entry.collection !== 'effis') return
    const c = new AbortController()
    effisPrepared(entry, c.signal).then(list => !c.signal.aborted && setEffis(list), () => !c.signal.aborted && setEffis([]))
    return () => c.abort()
  }, [entry])
  // The host decodes the prepared study images after the record opens. Wait for them briefly
  // before searching an external catalogue for a scene the atlas already has.
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setWaited(true), 6000)
    return () => clearTimeout(id)
  }, [])
  const labPending = (!!p.analysis?.image && !p.images?.surface) || (!!p.analysis?.after && !p.images?.after)
  const prepReady = !!effis && (waited || !labPending)
  const prepared = useMemo(() => [...labPair(p.analysis, p.images, p.context?.bbox), ...effis ?? []], [p.analysis, p.images, p.context?.bbox, effis])
  const located = caps.mode !== 'unlocated'
  const sentinel = located && !!crop(p.frame)
  const [now] = useState(() => Date.now())
  const list = useMemo(() => moments({ entry, steps, prepared, sentinel, now }, clock), [entry, steps, prepared, sentinel, now, clock])
  const allowed = useCallback((m: Moment) => open || !afterCut(m, cut), [open, cut])
  const [defA, defB] = defaults(list, p.step, cut, open)
  const pick = (side: Side) => {
    const id = onClock(chosen[side], clock)
    const m = list.find(m => m.id === id)
    return m && allowed(m) ? m : list.find(m => m.id === (side === 'a' ? defA : defB))
  }
  const ma = pick('a'), mb = pick('b')

  // ---------- scenes and extents, loaded when a side asks ----------
  const loader = useMemo(() => sceneLoader(entry, p.frame), [entry, p.frame])
  useEffect(() => () => loader.dispose(), [loader])
  const [scenes, setScenes] = useState<Record<string, Loaded | 'loading'>>({})
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (!prepReady) return
    for (const m of [ma, mb]) {
      if (m?.kind !== 'scene' || scenes[m.id]) continue
      setScenes(s => ({ ...s, [m.id]: 'loading' }))
      loader.load(m, prepared).then(r => {
        if (!mounted.current) return
        // A cancelled search (the panel remounted) is asked again, never shown as a failure.
        if (r.status === 'cancelled') return setScenes(s => { const next = { ...s }; delete next[m.id]; return next })
        setScenes(s => ({ ...s, [m.id]: r }))
        if (r.status === 'ready') loader.processed(r.scene).then(v => v && mounted.current && setScenes(s => ({ ...s })))
      })
    }
  }, [ma, mb, loader, prepared, scenes, prepReady])
  const [makePainter, setFactory] = useState<(() => Painter) | null | undefined>(unit === 'map' ? null : undefined)
  useEffect(() => {
    if (unit === 'map') return
    const c = new AbortController()
    painterFactory(entry, c.signal).then(f => !c.signal.aborted && setFactory(() => f ?? null), () => !c.signal.aborted && setFactory(null))
    return () => c.abort()
  }, [entry, unit])
  const painters = useMemo(() => makePainter ? { a: makePainter(), b: makePainter() } : undefined, [makePainter])

  // ---------- what each side shows ----------
  const ramp = useMemo(() => {
    const t0 = times[0], t1 = times[times.length - 1]
    return times.map((v, i) => times.length > 1 ? (t1 > t0 ? (v - t0) / (t1 - t0) : i / (times.length - 1)) : 0.85)
  }, [times])
  function sideOf(side: Side, m: Moment | undefined) {
    if (!m) return undefined
    const loaded = m.kind === 'scene' ? scenes[m.id] : undefined
    const scene = loaded && loaded !== 'loading' && loaded.status === 'ready' ? loaded.scene : undefined
    const observed = scene ? Date.parse(scene.observed) : m.kind === 'scene' ? undefined : times[m.step!]
    // A scene found by a search can be later than the cut although its search window was not.
    const late = !!scene && !open && !!cut && Date.parse(scene.observed) > cut.at
    const at = drawnAt(scene && !scene.dayOnly ? { ...m, at: Date.parse(scene.observed), known: Date.parse(scene.observed) } : m, cut, open)
    const known = knownSteps(times, delivered, clock, at)
    const painter = painters?.[side]
    const draw: SideDraw = {
      at, outline: m.kind === 'scene', heat: detectionsAt(p.hotspots, at),
      scene: scene && !late ? { url: scene.url, canvas: scene.canvas, box: scene.box } : undefined,
      extent: unit === 'map' ? { steps, shown: known.shown, front: known.front, ramp } : undefined,
      raster: painter ? { canvas: painter.canvas, box: painter.box } : undefined,
    }
    // A scene side without its image shows only the undated base: it must never read as that date.
    const missing = m.kind === 'scene' && !scene ? (loaded && loaded !== 'loading' ? 'absent' as const : 'pending' as const) : undefined
    return { side, m, loaded, scene, late, at, observed, known, draw, painter, missing }
  }
  const A = sideOf('a', ma), B = sideOf('b', mb)
  // The cut may exclude one or both scenes, even if they were already downloaded.
  const pair=ma?.id==='lab-b'&&mb?.id==='lab-a'&&A?.scene&&B?.scene&&!A.late&&!B.late&&
    !A.scene.dates?.length&&!B.scene.dates?.length ? opticalRecord(p) : undefined
  const matches=pair && A?.scene?.observed.slice(0,10)===pair.before && B?.scene?.observed.slice(0,10)===pair.after
  useEvidence(()=>({lines:[A,B].map((s,i)=>{
    const label=i?'B · ':'A · '
    if(!s || s.late || s.missing) return label+t('Sin imagen','No image','Sem imagem')
    if(s.scene) return label+[s.scene.platform,s.scene.dates?.join(', ') || s.scene.observed,s.scene.item,s.scene.link].filter(Boolean).join(' · ')
    const step=steps[s.m.step!]
    return label+[s.m.id,step?.time,step?.delivered,step?.source].filter(Boolean).join(' · ')
  }).concat(matches && pair ? [pair.valid_pixels+' / '+pair.mapped_pixels+' · '+pair.grid,
    [pair.mask,pair.reflectance].filter(Boolean).join(' · '),pair.change_png,...(pair.outline_json?[pair.outline_json]:[])] : [])}))
  const single = mode === 'single'
  const hostSide = single ? (show === 'replay' ? undefined : show === 'a' ? A : B) : A

  // ---------- host: hide its own clock, draw side A ----------
  const hidden = located && (!single || show !== 'replay')
  useEffect(() => hidden ? hideHost(engine) : undefined, [engine, hidden])
  const [hostLayers, setHostLayers] = useState<SideLayers>()
  useEffect(() => {
    if (!hidden) return
    let layers: SideLayers | undefined, live = true
    engine.ready.then(() => {
      if (!live) return
      layers = new SideLayers(engine.map, 'cv-a',drawing)
      setHostLayers(layers)
    })
    return () => { live = false; layers?.remove(); setHostLayers(undefined) }
  }, [engine, hidden,drawing])
  // Redraw a side only when what it shows changes, not on every frame of the host clock.
  const drawn = useRef(new WeakMap<SideLayers, string>())
  const drawSide = (layers: SideLayers | undefined, s: ReturnType<typeof sideOf>) => {
    if (!layers || !s) return
    const key = [s.m.id, s.at, s.draw.scene ? s.scene!.id + s.scene!.observed : '', s.draw.heat.length, s.known.front, s.known.shown.length, !!s.painter, steps.length, s.side].join('|')
    if (drawn.current.get(layers) === key) return
    drawn.current.set(layers, key)
    if (s.painter) s.painter.draw(s.known.front, { edge: true, flare: false })
    layers.draw(s.draw)
  }
  useEffect(() => drawSide(hostLayers, hostSide))

  // ---------- the second view ----------
  const stage = useRef<HTMLDivElement>(null)
  const holder = useRef<HTMLDivElement>(null)
  const [second, setSecond] = useState<{ view: Second; layers: SideLayers }>()
  const [secondFailed, setSecondFailed] = useState(false)
  useEffect(() => {
    if (single || !holder.current) return
    let view: Second | undefined, layers: SideLayers | undefined, live = true
    const lost = () => {
      if (!live) return
      setSecondFailed(true)
      setShow('a')
      setMode('single')
    }
    try {
      view = secondView(engine, holder.current)
      view.map.on('webglcontextlost', lost)
      view.ready.then(() => {
        if (!live || !view) return
        layers = new SideLayers(view.map, 'cv-b',drawing)
        setSecond({ view, layers })
      })
      setSecondFailed(false)
    } catch {
      lost()
    }
    return () => { live = false; view?.map.off('webglcontextlost', lost); layers?.remove(); view?.destroy(); setSecond(undefined) }
  }, [engine, single,drawing])
  useEffect(() => drawSide(second?.layers, B))
  // In the curtain the host takes every gesture; with two views either one can lead.
  useEffect(() => { second?.view.setInteractive(mode === 'side') }, [second, mode])

  // ---------- geometry of the two views ----------
  const root = useRef<HTMLDivElement>(null)
  const [frame, setFrame] = useState({ w: 0, h: 0, top: 0, bottom: 0 })
  useLayoutEffect(() => {
    const container = engine.map.getContainer()
    const measure = () => {
      const c = container.getBoundingClientRect()
      const sheet = root.current?.closest('.fa-psheet')?.getBoundingClientRect()
      const bottom = sheet && sheet.top < c.bottom && sheet.top > c.top ? sheet.top - c.top : c.height
      setFrame(f => f.w === c.width && f.h === c.height && f.bottom === bottom && f.top === engine.insets.top ? f : { w: c.width, h: c.height, top: engine.insets.top, bottom })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(container)
    const sheet = root.current?.closest('.fa-psheet')
    if (sheet) ro.observe(sheet)
    return () => ro.disconnect()
  }, [engine])
  const axis = p.axis ?? 'x'
  const portrait = frame.w < frame.h * 0.9
  const split = mode === 'side' ? (portrait ? 'y' : 'x') : undefined
  const mid = split === 'y' ? Math.round((frame.top + frame.bottom) / 2) : Math.round(frame.w / 2)
  useLayoutEffect(() => {
    if (mode !== 'side' || !frame.w) return
    const map = engine.map
    const original = map.getPadding()
    const pad = split === 'y'
      ? { top: frame.top, bottom: frame.h - mid, left: 0, right: 0 }
      : { top: original.top, bottom: original.bottom, left: 0, right: frame.w - mid }
    map.setPadding(pad)
    second?.view.setPadding(split === 'y' ? { top: 0, bottom: 0, left: 0, right: 0 } : { top: original.top, bottom: original.bottom, left: 0, right: 0 })
    return () => { map.setPadding(original) }
  }, [engine, mode, split, mid, frame, second])
  useEffect(() => { if (mode === 'swipe') second?.view.setPadding(null) }, [mode, second])

  // ---------- 2D / 3D: the camera is kept, only the tilt changes ----------
  const pitch3d = useRef(engine.map.getPitch() > 5 ? engine.map.getPitch() : 60)
  const [viewChosen, setViewChosen] = useState(!!initial.view)
  const applyView = useCallback((next: View) => {
    const map = engine.map
    if (map.getPitch() > 5) pitch3d.current = map.getPitch()
    setView(next)
    setViewChosen(true)
    map.easeTo({ pitch: next === '2d' ? 0 : pitch3d.current, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500 })
  }, [engine])
  useEffect(() => { if (initial.view === '2d' && engine.map.getPitch() > 5) applyView('2d') }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const map = engine.map
    const sync = () => setView(map.getPitch() < 5 ? '2d' : '3d')
    map.on('pitchend', sync)
    return () => { map.off('pitchend', sync) }
  }, [engine])

  // ---------- link ----------
  const state: State = { mode, a: ma?.id, b: mb?.id, x, view: viewChosen ? view : '3d', clock, open }
  // Absent keys are written as null so that the host removes them from the URL.
  const link = JSON.stringify(toQuery(state), (_, v) => v ?? null)
  useEffect(() => {
    go(Object.fromEntries(Object.entries(JSON.parse(link) as Record<string, string | null>).map(([k, v]) => [k, v ?? undefined])), true)
  }, [link, go])
  useEffect(() => () => go(CLEAR, true), [go])

  // ---------- curtain ----------
  const dragging = useRef(false)
  const toX = (e: PointerEvent) => {
    const r = engine.map.getContainer().getBoundingClientRect()
    const v = axis === 'x' ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / Math.max(1, frame.bottom)
    setX(Math.min(100, Math.max(0, Math.round(v * 1000) / 10)))
  }
  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 2
    const next = { ArrowLeft: x - step, ArrowDown: x - step, ArrowRight: x + step, ArrowUp: x + step, PageDown: x - 10, PageUp: x + 10, Home: 0, End: 100 }[e.key]
    if (next == null) return
    e.preventDefault()
    e.stopPropagation()
    setX(Math.min(100, Math.max(0, next)))
  }
  const clip = axis === 'x' ? `inset(0 0 0 ${x}%)` : `inset(${(x / 100) * frame.bottom}px 0 0 0)`
  // Keep the date strip below the north control (16 px inset, 36 px dial).
  const tagTop = Math.max(frame.top, 52) + 8
  const holderStyle = mode === 'side'
    ? split === 'y'
      ? { left: 0, top: mid, width: frame.w, height: Math.max(0, frame.bottom - mid) }
      : { left: mid, top: 0, width: frame.w - mid, height: frame.h }
    : { left: 0, top: 0, width: frame.w, height: frame.h, clipPath: clip }

  // ---------- text ----------
  const searchAfter = (year: number) => {
    const reference = shiftYear(entry.end || entry.start, year - Number(entry.start.slice(0, 4)))
    return t('Tras el ', 'After ', 'Após ') + fmt(Date.parse(reference), locale, true)
  }
  const labelOf = (m: Moment | undefined, s?: ReturnType<typeof sideOf>): string => {
    if (!m) return t('Sin momento disponible', 'No moment available', 'Sem momento disponível')
    if (m.kind === 'map') {
      const n = (clock === 'delivery' && delivered ? mapsList.findIndex(x => x.id === m.id) : m.step!) + 1
      const name = unit === 'hour' ? t('Hora', 'Hour', 'Hora') : unit === 'day' ? t('Día', 'Day', 'Dia') : clock === 'delivery' ? t('Entrega', 'Delivery', 'Entrega') : t('Mapa', 'Map', 'Mapa')
      return name + ' ' + n + t(' de ', ' of ', ' de ') + steps.length
    }
    const what = m.origin === 'sentinel' ? 'Sentinel-2' : m.origin === 'effis' ? t('Imagen EFFIS', 'EFFIS image', 'Imagem EFFIS') : t('Imagen del estudio', 'Study image', 'Imagem do estudo')
    const when = m.year ? searchAfter(m.year) : m.side === 'before' ? t('antes', 'before', 'antes') : t('después', 'after', 'depois')
    const date = s?.scene ? ' · ' + fmt(Date.parse(s.scene.observed), locale, true) : ''
    return what + ' · ' + when + date
  }
  const tag = (s: ReturnType<typeof sideOf>) => {
    if (!s) return t('sin momento', 'no moment', 'sem momento')
    const date = s.m.kind === 'map' ? fmt(s.m.at, locale, unit === 'day')
      : s.scene && !s.late ? fmt(Date.parse(s.scene.observed), locale, s.scene.dayOnly)
      : s.missing === 'pending' ? t('buscando imagen…', 'looking for an image…', 'a procurar imagem…')
      : t('sin imagen: fondo sin fecha', 'no image: undated background', 'sem imagem: fundo sem data')
    // A December search can return a January or February image. The map dates the acquisition.
    return [s.m.year && s.scene && !s.late ? 'Sentinel-2' : labelOf(s.m), date].join(' · ')
  }

  if (!located) return <div className="cv" lang={locale}>
    <p className="cv-lead">{t('Este registro no tiene ubicación. No hay un lugar que comparar en el mapa.', 'This record has no location. There is no place to compare on the map.', 'Este registo não tem localização. Não há um lugar para comparar no mapa.')}</p>
  </div>

  const mapsList = list.filter(m => m.kind === 'map').sort((a, b) => a.at - b.at || a.step! - b.step!)
  const scenesList = list.filter(m => m.kind === 'scene')
  const facts = (s: ReturnType<typeof sideOf>): SideFacts | undefined => s && {
    kind: s.m.kind, observed: s.observed, sensor: s.scene?.platform, resolutionM: s.scene?.resolutionM, usable: s.scene?.usable, composite: !!s.scene?.dates,
  }
  const gap = A && B && (unit !== 'map' || (A.m.kind === 'map' && B.m.kind === 'map')) && A.m.id !== B.m.id ? widestGap(times, A.at, B.at) : undefined
  const notes = caveats(facts(A), facts(B), { maps: steps.length, unit, gapHours: gap })

  const picker = (side: Side, s: ReturnType<typeof sideOf>) => {
    const m = s?.m
    const value = m?.kind === 'map' ? 'map' : m?.id ?? ''
    const index = m?.kind === 'map' ? mapsList.findIndex(x => x.id === m.id) : -1
    const lastOk = mapsList.reduce((k, x, i) => allowed(x) ? i : k, -1)
    const set = (id?: string) => choose(c => ({ ...c, [side]: id }))
    const name = side === 'a' ? 'A' : 'B'
    return <div className="cv-pick" data-side={side}>
      <label className="cv-pick-h"><i aria-hidden="true" data-side={side} /><b>{name}</b>
        <select aria-label={t('Momento ', 'Moment ', 'Momento ') + name} value={value}
          onChange={e => set(e.target.value === 'map' ? mapsList[Math.min(lastOk, index >= 0 ? index : side === 'a' ? 0 : lastOk)]?.id : e.target.value)}>
          {mapsList.length > 0 && <option value="map">{steps.length > 1
            ? unit === 'hour' ? t('Horas', 'Hours', 'Horas') : unit === 'day' ? t('Días', 'Days', 'Dias') : t('Mapas', 'Maps', 'Mapas')
            : t('Contorno', 'Outline', 'Contorno')}</option>}
          {scenesList.filter(m => !m.year).map(m => <option key={m.id} value={m.id} disabled={!allowed(m)}>
            {labelOf(m, scenes[m.id] && scenes[m.id] !== 'loading' ? sideOf(side, m) : undefined)}{allowed(m) ? '' : t(' · posterior al corte', ' · after the cut', ' · posterior ao corte')}
          </option>)}
          {scenesList.some(m => m.year) && <optgroup label={t('Sentinel-2 · otros años', 'Sentinel-2 · other years', 'Sentinel-2 · outros anos')}>
            {scenesList.filter(m => m.year).map(m => <option key={m.id} value={m.id} disabled={!allowed(m)}>
              {searchAfter(m.year!)}{allowed(m) ? '' : t(' · posterior al corte', ' · after the cut', ' · posterior ao corte')}
            </option>)}
          </optgroup>}
        </select>
      </label>
      {m?.kind === 'map' && mapsList.length > 1 && <div className="cv-step">
        <button type="button" aria-label={t('Anterior', 'Previous', 'Anterior') + ' · ' + name} disabled={index <= 0} onClick={() => set(mapsList[index - 1].id)}>‹</button>
        <input type="range" min={0} max={Math.max(0, lastOk)} value={Math.max(0, index)} aria-label={t('Elegir mapa ', 'Choose map ', 'Escolher mapa ') + name}
          aria-valuetext={labelOf(m) + ' · ' + fmt(m.at, locale, unit === 'day')} onChange={e => set(mapsList[Number(e.target.value)]?.id)} />
        <button type="button" aria-label={t('Siguiente', 'Next', 'Seguinte') + ' · ' + name} disabled={index >= lastOk} onClick={() => set(mapsList[index + 1].id)}>›</button>
      </div>}
      <p className="cv-what">{labelOf(m, s)}</p>
      <Status s={s} t={t} retry={() => setScenes(x => { const y = { ...x }; if (m) delete y[m.id]; return y })} />
    </div>
  }

  const rows = factRows(A, B)
  function factRows(a: typeof A, b: typeof B) {
    const out: [string, ReactNode, ReactNode][] = []
    const both = (f: (s: NonNullable<typeof A>) => ReactNode) => [a ? f(a) : '—', b ? f(b) : '—'] as const
    out.push([t('Observado', 'Observed', 'Observado'), ...both(s => s.m.kind === 'map'
      ? <>{fmt(times[s.m.step!], locale, unit === 'day')}{unit === 'day' && <small> · {t('día MODIS, sin hora', 'MODIS day, no time', 'dia MODIS, sem hora')}</small>}</>
      : s.scene ? <>{fmt(Date.parse(s.scene.observed), locale, s.scene.dayOnly)}{s.scene.dates && <small> · {t('mosaico de ', 'mosaic of ', 'mosaico de ') + s.scene.dates.length + t(' fechas', ' dates', ' datas')}</small>}</> : '—')])
    out.push([t('Entrega', 'Delivery', 'Entrega'), ...both(s => {
      if (s.m.kind === 'map') {
        const d = delivered?.[s.m.step!]
        // Observed before the cut but delivered after it: the replay at the cut had not received it.
        if (d != null) return <>{fmt(d, locale)}<small> · {t('entrega', 'delivery', 'entrega')}</small>
          {cut && d > cut.at && <em className="cv-late"> · {t('después del corte', 'after the cut', 'depois do corte')}</em>}</>
        if (unit === 'hour') return t('Reconstrucción posterior; no existía durante el incendio', 'Later reconstruction; not available during the fire', 'Reconstrução posterior; não existia durante o incêndio')
        if (unit === 'day') return t('Producto anual MODIS, publicado después', 'Annual MODIS product, published later', 'Produto anual MODIS, publicado depois')
        return t('No consta', 'Not recorded', 'Não consta')
      }
      return t('No consta', 'Not recorded', 'Não consta')
    })])
    if (a?.scene?.processed || b?.scene?.processed) out.push([t('Procesado', 'Processed', 'Processado'), ...both(s =>
      s.scene?.processed && (!cut || open || Date.parse(s.scene.processed) <= cut.at) ? fmt(Date.parse(s.scene.processed), locale) : '—')])
    out.push([t('Cobertura', 'Coverage', 'Cobertura'), ...both(s => {
      if (s.m.kind === 'map') {
        const st = steps[s.known.front]
        if (s.known.front < 0) return t('Ningún mapa todavía', 'No map yet', 'Nenhum mapa ainda')
        if (st?.seen != null) return Math.round(st.seen * 100) + t(' % del área visible', '% of the area seen', ' % da área visível')
        return st?.missing?.length ? t('Con zonas sin observar (rayado)', 'With unobserved parts (hatched)', 'Com zonas por observar (tracejado)') : t('No consta', 'Not recorded', 'Não consta')
      }
      if (s.late) return t('Escena posterior al corte: no se muestra', 'Scene after the cut: not shown', 'Cena posterior ao corte: não é mostrada')
      if (s.scene?.usable == null) return '—'
      const usable=s.scene.usable
      const percent=usable>0.99 && usable<1 ? '>99' : usable>0 && usable<0.01 ? '<1' : Math.floor(usable * 100)
      return percent + t(' % útil en esta foto', '% usable in this photo', ' % útil nesta foto') +
        (s.scene.usable < 0.995 ? t('; nubes, sombras y huecos en gris', '; clouds, shadows and gaps in grey', '; nuvens, sombras e falhas a cinzento') : '')
    })])
    if (unit === 'map' && steps.some(s => s.ha)) out.push([t('Superficie del mapa', 'Mapped area', 'Área do mapa'), ...both(s => s.known.front >= 0 ? area(steps[s.known.front].ha, locale) : '—')])
    out.push([t('Detecciones', 'Detections', 'Deteções'), ...both(s => {
      if(p.hotspots.length)return s.draw.heat.length.toLocaleString(locale)+t(' hasta su hora', ' up to its time', ' até à sua hora')
      const days=heatDays(entry,s.at)
      if(!days?.length)return t('Sin datos térmicos', 'No thermal data', 'Sem dados térmicos')
      return days.reduce((n,r)=>n+r[4],0).toLocaleString(locale)+t(' · FIRMS, días completos',' · FIRMS, complete days',' · FIRMS, dias completos')
    })])
    if (p.context?.weather) out.push([t('Tiempo', 'Weather', 'Tempo'), ...both(s => {
      const w = weatherAt(p.context, s.at)
      return w ? `${w.wind == null ? '—' : Math.round(w.wind)} km/h · ${w.temp == null ? '—' : Math.round(w.temp)} °C · ${w.rh == null ? '—' : Math.round(w.rh)} %` : t('Fuera de la serie ERA5', 'Outside the ERA5 series', 'Fora da série ERA5')
    })])
    out.push([t('Fuente', 'Source', 'Fonte'), ...both(s => {
      if (s.scene) return s.scene.link ? <a href={s.scene.link} target="_blank" rel="noreferrer">{s.scene.platform} ↗</a>
        : <>{s.scene.platform}{s.scene.item && <small className="cv-id"> · {s.scene.item}</small>}</>
      const product = s.known.front >= 0 ? steps[s.known.front]?.source : undefined
      return <>{entry.source}{product && product !== entry.source && <small className="cv-id"> · {product}</small>}</>
    })])
    return out
  }

  const change = summary()
  function summary() {
    if (!A || !B) return steps.length === 1 && (A ?? B)?.m.kind === 'map'
      ? t('Solo hay un contorno y ninguna imagen fechada con la que compararlo.', 'There is only one outline and no dated image to compare it with.', 'Há só um contorno e nenhuma imagem datada para comparar.')
      : t('Elige dos momentos.', 'Choose two moments.', 'Escolha dois momentos.')
    if (A.m.id === B.m.id) return t('A y B son el mismo momento.', 'A and B are the same moment.', 'A e B são o mesmo momento.')
    for (const s of [A, B]) if (s.missing || s.late) {
      const name = s.side.toUpperCase()
      return s.missing === 'pending' ? t('Esperando la imagen de ', 'Waiting for the image of ', 'À espera da imagem de ') + name + '.'
        : name + t(' no tiene imagen utilizable: elige otra fecha antes de comparar.', ' has no usable image: choose another date before comparing.', ' não tem imagem utilizável: escolha outra data antes de comparar.')
    }
    const d = B.at - A.at
    const order = d >= 0 ? t('B es ', 'B is ', 'B é ') + span(d, t) + t(' posterior a A.', ' later than A.', ' posterior a A.') : t('B es ', 'B is ', 'B é ') + span(d, t) + t(' anterior a A.', ' earlier than A.', ' anterior a A.')
    if (A.m.kind === 'map' && B.m.kind === 'map') {
      const more = B.known.shown.length - A.known.shown.length, n = Math.abs(more)
      const word = unit === 'hour' ? t(n === 1 ? 'hora' : 'horas', n === 1 ? 'hour' : 'hours', n === 1 ? 'hora' : 'horas')
        : unit === 'day' ? t(n === 1 ? 'día de quema' : 'días de quema', n === 1 ? 'burn day' : 'burn days', n === 1 ? 'dia de queima' : 'dias de queima')
        : t(n === 1 ? 'mapa' : 'mapas', n === 1 ? 'map' : 'maps', n === 1 ? 'mapa' : 'mapas')
      const maps = more === 0 ? t(' Ambos conocen lo mismo.', ' Both know the same.', ' Ambos conhecem o mesmo.')
        : ' ' + (more > 0 ? 'B' : 'A') + t(' conoce ', ' knows ', ' conhece ') + n + ' ' + word + t(' más.', ' more.', ' a mais.')
      return order + maps
    }
    return order
  }

  const caveatText: Record<Caveat, string> = {
    single: t('Hay un solo contorno: muestra el área final, no cómo avanzó. Compara dos imágenes fechadas para ver el lugar antes y después.', 'There is a single outline: it shows the final area, not how the fire advanced. Compare two dated images to see the place before and after.', 'Há um só contorno: mostra a área final, não como avançou. Compare duas imagens datadas para ver o lugar antes e depois.'),
    gap: t('Entre A y B hay un intervalo de ', 'Between A and B there is a gap of ', 'Entre A e B há um intervalo de ') + span((gap ?? 0) * H, t) + t(' sin mapas. No se interpola: lo que pasó dentro no se observó.', ' without maps. Nothing is interpolated: what happened inside was not observed.', ' sem mapas. Nada é interpolado: o que aconteceu não foi observado.'),
    reference: t('Fuera de las imágenes fechadas, el fondo fotográfico es el mismo en ambos lados y no es de ninguno de los dos momentos.', 'Outside the dated images, the background photo is the same on both sides and belongs to neither moment.', 'Fora das imagens datadas, a fotografia de fundo é a mesma nos dois lados e não pertence a nenhum dos momentos.'),
    season: t('Las imágenes son de estaciones distintas: la vegetación y la luz cambian sin fuego.', 'The images are from different seasons: vegetation and light change without fire.', 'As imagens são de estações diferentes: a vegetação e a luz mudam sem fogo.'),
    sensor: t('Sensores distintos: colores y nitidez no son comparables sin calibrar.', 'Different sensors: colour and sharpness are not comparable without calibration.', 'Sensores diferentes: cor e nitidez não são comparáveis sem calibração.'),
    resolution: t('Resoluciones distintas: un borde más nítido no es un cambio.', 'Different resolutions: a sharper edge is not a change.', 'Resoluções diferentes: um contorno mais nítido não é uma mudança.'),
    masked: t('Nubes, sombras y huecos aparecen en gris y no se pueden comparar.', 'Clouds, shadows and gaps are shown grey and cannot be compared.', 'Nuvens, sombras e falhas surgem a cinzento e não são comparáveis.'),
    composite: t('Un mosaico une teselas de fechas distintas.', 'A mosaic joins tiles of different dates.', 'Um mosaico junta mosaicos de datas diferentes.'),
    mixed: t('Un lado es un contorno cartografiado y el otro una imagen: el contorno es una delimitación, la imagen son píxeles con su propia resolución.', 'One side is a mapped outline and the other an image: the outline is a delineation, the image is pixels at its own resolution.', 'Um lado é um contorno cartografado e o outro uma imagem: o contorno é uma delimitação, a imagem são píxeis com a sua resolução.'),
    bitmap: t('Cada día es la fecha MODIS de celdas de 500 m: no es un contorno ni una hora.', 'Each day is the MODIS date of 500 m cells: neither an outline nor a time of day.', 'Cada dia é a data MODIS de células de 500 m: não é contorno nem hora.'),
    retrospective: t('Cada hora es una reconstrucción a partir de satélites geoestacionarios, no un mapa de campo.', 'Each hour is a reconstruction from geostationary satellites, not a field map.', 'Cada hora é uma reconstrução a partir de satélites geoestacionários, não um mapa de campo.'),
  }

  const modes: [Mode, string][] = [['swipe', t('Cortina', 'Curtain', 'Cortina')], ['side', t('Dos vistas', 'Two views', 'Duas vistas')], ['single', t('Una vista', 'One view', 'Uma vista')]]
  const futureCount = list.filter(m => afterCut(m, cut)).length
  const layout: Layout = p.layout ?? 'table'
  const overlay = !single || show !== 'replay'

  return <div className="cv" ref={root} lang={locale} data-layout={layout}>
    <div className="cv-head">
      <span className="cv-kicker">{t('Comparar dos momentos', 'Compare two moments', 'Comparar dois momentos')}</span>
      <p className="cv-lead">{mode === 'swipe'
        ? t('Mismo lugar, dos fechas. Arrastra la línea del mapa o usa sus flechas.', 'Same place, two dates. Drag the line on the map or use its arrow keys.', 'Mesmo lugar, duas datas. Arraste a linha do mapa ou use as setas.')
        : mode === 'side' ? t('Mismo lugar, dos fechas. Las dos vistas se mueven juntas.', 'Same place, two dates. Both views move together.', 'Mesmo lugar, duas datas. As duas vistas movem-se juntas.')
        : t('Una sola vista. Alterna entre A, B y el recorrido sin perder la cámara.', 'A single view. Switch between A, B and the replay without losing the camera.', 'Uma só vista. Alterne entre A, B e o percurso sem perder a câmara.')}</p>
    </div>
    <div className="cv-bar">
      <div className="cv-seg" role="group" aria-label={t('Forma de comparar', 'How to compare', 'Forma de comparar')}>
        {modes.map(([id, label]) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}>{label}</button>)}
      </div>
      <div className="cv-seg" role="group" aria-label={t('Vista', 'View', 'Vista')}>
        {(['2d', '3d'] as const).map(v => <button key={v} type="button" aria-pressed={view === v} onClick={() => applyView(v)}
          title={v === '2d' ? t('Vista cenital', 'Top-down view', 'Vista zenital') : t('Relieve inclinado', 'Tilted relief', 'Relevo inclinado')}>{v.toUpperCase()}</button>)}
      </div>
    </div>
    {single && <div className="cv-seg cv-show" role="group" aria-label={t('Qué muestra el mapa', 'What the map shows', 'O que o mapa mostra')}>
      {(['replay', 'a', 'b'] as const).map(v => <button key={v} type="button" aria-pressed={show === v} onClick={() => setShow(v)}>
        {v === 'replay' ? t('Recorrido', 'Replay', 'Percurso') : v.toUpperCase()}
      </button>)}
    </div>}
    {secondFailed && <p className="cv-note" role="status">{t('No se pudo abrir la segunda vista. Usa «Una vista» y alterna A y B.', 'The second view could not open. Use “One view” and switch A and B.', 'Não foi possível abrir a segunda vista. Use «Uma vista» e alterne A e B.')}</p>}
    {['lab-b','lab-a'].every(id=>list.some(m=>m.id===id&&allowed(m))) &&
      !(ma?.id==='lab-b'&&mb?.id==='lab-a') && <button type="button" className="cv-photos" onClick={()=>{
        choose({a:'lab-b',b:'lab-a'})
        if(single)setShow('a')
      }}>{t('Comparar fotos de antes y después','Compare before and after photos','Comparar fotos de antes e depois')}</button>}
    {layout === 'table' ? <>
      <div className="cv-pair">{picker('a', A)}{picker('b', B)}</div>
      <table className="cv-facts">
        <thead><tr><th scope="col"><span className="sr">{t('Dato', 'Fact', 'Dado')}</span></th><th scope="col"><i data-side="a" aria-hidden="true" />A</th><th scope="col"><i data-side="b" aria-hidden="true" />B</th></tr></thead>
        <tbody>{rows.map(([k, a, b]) => <tr key={k}><th scope="row">{k}</th><td>{a}</td><td>{b}</td></tr>)}</tbody>
      </table>
    </> : <>
      {(['a', 'b'] as const).map((side, i) => <div key={side} className="cv-card">
        {picker(side, side === 'a' ? A : B)}
        <dl>{rows.map(([k, a, b]) => <div key={k}><dt>{k}</dt><dd>{i ? b : a}</dd></div>)}</dl>
      </div>)}
    </>}
    {matches && <div className="cv-support"><strong>{t('En las dos fechas','Across both dates','Nas duas datas')}</strong><br/>{opticalSummary(pair,locale)} {pair.median_dnbr!=null && <>dNBR · {pair.median_dnbr.toLocaleString(locale,{maximumFractionDigits:4})}</>}
      <button type="button" className="cv-photos" onClick={()=>download(entry.id+'-pair.csv',
        csv([Object.keys(pair),Object.values(pair)]),'text/csv;charset=utf-8')}>
        {t('Descargar la comparación · CSV','Download comparison · CSV','Descarregar comparação · CSV')}
      </button></div>}
    {drawing.length>0&&<p className="cv-note">{t('Tu dibujo en turquesa es la misma referencia en ambas vistas.','Your turquoise sketch marks the same location in both views.','O seu desenho a turquesa marca o mesmo local nas duas vistas.')}</p>}
    <p className="cv-change"  role="status" aria-live="polite">{change}</p>
    {mode === 'swipe' && <label className="cv-range">
      <span>{t('Cortina', 'Curtain', 'Cortina')} <b>{Math.round(x)} %</b></span>
      <input type="range" min={0} max={100} value={x} onChange={e => setX(Number(e.target.value))}
        aria-label={t('Posición de la cortina: A a la izquierda, B a la derecha', 'Curtain position: A on the left, B on the right', 'Posição da cortina: A à esquerda, B à direita')} />
    </label>}
    {delivered && <div className="cv-clock">
      <small>{t('La entrega consta en Copernicus. La fecha de publicación pública se desconoce.','Copernicus records delivery. Public release time is unknown.','O Copernicus regista a entrega. Desconhece-se a hora de publicação pública.')}</small>
      <span>{t('Cada lado sabe lo', 'Each side knows what was', 'Cada lado sabe o que foi')}</span>
      <div className="cv-seg" role="group" aria-label={t('Reloj de cada lado', 'Clock of each side', 'Relógio de cada lado')}>
        <button type="button" aria-pressed={clock === 'capture'} disabled={forcedDelivery} onClick={() => setClock('capture')}>{t('observado', 'observed', 'observado')}</button>
        <button type="button" aria-pressed={clock === 'delivery'} onClick={() => setClock('delivery')}>{t('entregado', 'delivered', 'entregue')}</button>
      </div>
      <small>{clock === 'delivery'
        ? t('Solo mapas ya entregados a esa hora, aunque se observaran antes.', 'Only maps already delivered at that time, even if observed earlier.', 'Só mapas já entregues a essa hora, mesmo que observados antes.')
        : t('Mapas por hora de observación. Algunos se entregaron más tarde.', 'Maps by observation time. Some were delivered later.', 'Mapas por hora de observação. Alguns foram entregues mais tarde.')}
        {forcedDelivery && ' ' + t('El recorrido sigue las entregas.', 'The replay follows delivery time.', 'O percurso segue as entregas.')}</small>
    </div>}
    {cut && <div className="cv-cut" role="note">
      <b>{t('Corte del recorrido', 'Replay cut', 'Corte do percurso')} · {fmt(cut.at, locale)}</b>
      <span>{open
        ? t('Muestras también el archivo posterior. Lo marcado no se conocía en el corte.', 'You are also showing the later archive. Marked items were not known at the cut.', 'Está a mostrar também o arquivo posterior. O assinalado não se conhecia no corte.')
        : futureCount ? futureCount + t(' momentos posteriores quedan fuera.', ' later moments are left out.', ' momentos posteriores ficam de fora.') : t('Nada posterior queda fuera.', 'Nothing later is left out.', 'Nada posterior fica de fora.')}</span>
      {futureCount > 0 && <label><input type="checkbox" checked={open} onChange={e => setOpen(e.target.checked)} /> {t('Incluir el archivo posterior al corte', 'Include the archive after the cut', 'Incluir o arquivo posterior ao corte')}</label>}
    </div>}
    {notes.length > 0 && <details className="cv-limits" open={notes.includes('single')}>
      <summary>{t('Lo que no es un cambio', 'What is not a change', 'O que não é uma mudança')} · {notes.length}</summary>
      <ul>{notes.filter(n => caveatText[n]).map(n => <li key={n}>{caveatText[n]}</li>)}</ul>
    </details>}
    {createPortal(<div className="cv-stage" ref={stage} data-mode={mode} data-axis={axis} hidden={!overlay}>
      {!single && <div className="cv-second" ref={holder} style={holderStyle} data-interactive={mode === 'side' || undefined} />}
      {mode === 'swipe' && <div className="cv-divider" data-axis={axis}
        style={axis === 'x' ? { left: x + '%' } : { top: (x / 100) * frame.bottom }}
        onPointerDown={e => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); toX(e) }}
        onPointerMove={e => dragging.current && toX(e)}
        onPointerUp={() => { dragging.current = false }} onPointerCancel={() => { dragging.current = false }}>
        <div className="cv-handle" role="slider" tabIndex={0} aria-orientation={axis === 'x' ? 'horizontal' : 'vertical'}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(x)} aria-valuetext={Math.round(x) + ' %'}
          aria-label={t('Cortina entre A y B', 'Curtain between A and B', 'Cortina entre A e B')} onKeyDown={onKey}
          style={axis === 'y' ? undefined : { top: frame.top + (frame.bottom - frame.top) / 2 }}>
          <span aria-hidden="true">{axis === 'x' ? '‹ ›' : '︿ ﹀'}</span>
        </div>
      </div>}
      {!single && <>
        <MapTag side="a" text={tag(A)} late={!!A && afterCut(A.m, cut)} t={t} style={{ top: tagTop, left: 8 }} />
        <MapTag side="b" text={tag(B)} late={!!B && afterCut(B.m, cut)} t={t} style={mode === 'side'
          ? split === 'y' ? { top: mid + 8, left: 8 } : { top: tagTop, left: mid + 8 }
          : axis === 'x' ? { top: tagTop, right: 8 } : { top: Math.max(frame.top + 40, (x / 100) * frame.bottom + 8), right: 8 }} />
      </>}
      {single && hostSide && <MapTag side={hostSide.side} text={tag(hostSide)} late={afterCut(hostSide.m, cut)} t={t} style={{ top: tagTop, left: 8 }} />}
    </div>, engine.map.getContainer())}
  </div>
}

function MapTag({ side, text, late, t, style }: { side: Side; text: string; late: boolean; t: ReturnType<typeof translate>; style: CSSProperties }) {
  return <div className="cv-tag" data-side={side} style={style}>
    <i aria-hidden="true" data-side={side} /><b>{side.toUpperCase()}</b> {text}
    {late && <em> · {t('posterior al corte', 'after the cut', 'posterior ao corte')}</em>}
  </div>
}

function Status({ s, t, retry }: { s?: { m: Moment; loaded?: Loaded | 'loading'; late: boolean }; t: ReturnType<typeof translate>; retry: () => void }) {
  if (!s || s.m.kind !== 'scene') return null
  const l = s.loaded
  if (!l || l === 'loading') return <p className="cv-status" role="status"><i aria-hidden="true" />{s.m.origin === 'sentinel'
    ? t('Buscando una escena con al menos 80 % de píxeles útiles…', 'Looking for a scene with at least 80% usable pixels…', 'A procurar uma cena com pelo menos 80 % de píxeis úteis…')
    : t('Cargando la imagen…', 'Loading the image…', 'A carregar a imagem…')}</p>
  if (l.status === 'absent') return <p className="cv-status" role="status">{t('Sin escena con 80 % de píxeles útiles en esas fechas. Prueba otro año.', 'No scene with 80% usable pixels on those dates. Try another year.', 'Sem cena com 80 % de píxeis úteis nessas datas. Experimente outro ano.')}</p>
  if (l.status === 'range') return <p className="cv-status" role="status">{t('La zona es demasiado grande para un recorte de 10 m.', 'The area is too large for a 10 m crop.', 'A zona é demasiado grande para um recorte de 10 m.')}</p>
  if (l.status === 'failed') return <p className="cv-status" role="status">{t('El servicio de imágenes no respondió. ', 'The imagery service did not answer. ', 'O serviço de imagens não respondeu. ')}
    <button type="button" onClick={retry}>{t('Reintentar', 'Retry', 'Repetir')}</button></p>
  if (s.late) return <p className="cv-status" role="status">{t('La escena encontrada es posterior al corte. Incluye el archivo posterior para verla.', 'The scene found is later than the cut. Include the later archive to see it.', 'A cena encontrada é posterior ao corte. Inclua o arquivo posterior para a ver.')}</p>
  return null
}

export type { Scene }
