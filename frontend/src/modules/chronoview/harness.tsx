// Test bench only (not part of the build inputs): the real map engine, the real record loaders and
// the real case layers, with the comparison mounted in a 300 px panel (a docked sheet on phones).
// Open /src/modules/chronoview/harness.html?case=ourense&lang=es on the Vite dev server.
import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../index.css'
import '../../atlas/atlas.css'
import '../../atlas/tools.css'
import { Engine } from '../../atlas/map/engine'
import { corpus } from '../../atlas/corpus'
import { assemble, loadGeometry, stepAt, type Data } from '../../atlas/caseData'
import { caseExtras, effisScene, effisSceneUrl, goferUrl, labUrl } from '../../atlas/data'
import { feather } from '../../atlas/map/raster'
import { parseInstant } from '../twoClocks/clock'
import type { CaseToolsProps, Locale } from '../../contracts/atlasV2'
import Chronoview from './index'

const q0 = new URLSearchParams(location.search)
const phone = innerWidth < 640
const layers = { scar: { on: true, opacity: 0.45 }, front: { on: true, opacity: 1 }, fire: { on: true, opacity: 1 } }

function App() {
  const [engine, setEngine] = useState<Engine>()
  const [data, setData] = useState<Data>()
  const [images, setImages] = useState<CaseToolsProps['images']>({})
  const [clock, setClock] = useState(0)
  const [error, setError] = useState<string>()
  const [mounted, setMounted] = useState(q0.get('mounted') !== '0')
  const [, refresh] = useState(0)
  const locale = (q0.get('lang') ?? 'es') as Locale
  const go = useCallback<CaseToolsProps['go']>((changes) => {
    const q = new URLSearchParams(location.search)
    for (const [k, v] of Object.entries(changes)) if (v == null) q.delete(k); else q.set(k, v)
    history.replaceState(null, '', '?' + q.toString().replace(/%3A/g, ':'))
    refresh(n => n + 1)
  }, [])
  useEffect(() => {
    const el = document.getElementById('map')!
    const e = new Engine(el, 'satellite', undefined, true)
    setEngine(e)
    Object.assign(window, { __cv: { engine: e } })
    return () => e.destroy()
  }, [])
  useEffect(() => {
    if (!engine) return
    const c = new AbortController()
    ;(async () => {
      await engine.ready
      const id = q0.get('case') ?? 'ourense'
      const gy = q0.get('gy')
      const entry = await corpus.record(id, gy ? Number(gy) : undefined)
      if (!entry) throw Error('Record not found: ' + id)
      const primary = await loadGeometry(entry, c.signal)
      const extra = entry.collection === 'gofer' ? undefined : await caseExtras(entry, c.signal).catch(() => undefined)
      const d = assemble(entry, primary, extra)
      engine.setInsets({ top: 40, right: 0, bottom: phone ? 84 : 48, left: 0 })
      engine.setCase(d.steps, primary.study?.undated?.rings, d.delivered)
      const time = parseInstant(q0.get('time') ?? '')
      const step = Number(q0.get('step'))
      const t = Number.isFinite(time) ? time : Number.isInteger(step) && step >= 1 ? d.times[step - 1] : d.end
      const k = d.steps.length ? (d.dated ? stepAt(d.times, t) : d.steps.length - 1) : -1
      if (d.painter) {
        d.painter.draw(k, { edge: true, flare: false })
        engine.setMask(d.painter.canvas, d.painter.box)
      } else engine.setStep(k, undefined, false)
      engine.setThermal(d.hotspots)
      engine.setThermalClock((t - d.origin) / 3_600_000)
      engine.setExaggeration(1.6)
      engine.setCaseVisible('scar', true)
      engine.setCaseOpacity('scar', 0.45)
      engine.flyToBox(d.frame, { focus: true, pitch: 60, bearing: -12, duration: 0, maxZoom: 15.2, extra: 36 })
      setClock(t)
      setData(d)
      Object.assign((window as unknown as { __cv: object }).__cv, { data: d, k })
      const box = d.context?.bbox
      const urls: Record<string, string> = {}
      if (box && primary.rec && d.flags.imagery) urls.surface = await feather(goferUrl(primary.rec.id, 'surface.jpg'), c.signal)
      else if (box) {
        if (d.flags.imagery) urls.surface = await feather(labUrl(entry.id, 'surface.jpg'), c.signal)
        if (d.flags.after) urls.after = await feather(labUrl(entry.id, 'after.jpg'), c.signal)
      }
      if (entry.collection === 'effis' && entry.effisId != null) {
        const scene = await effisScene(entry.effisId, c.signal).catch(() => undefined)
        if (scene?.before) urls.surface = effisSceneUrl(entry.effisId, scene.before.image)
        if (scene?.after) urls.after = effisSceneUrl(entry.effisId, scene.after.image)
        if (scene) setData({ ...d, context: { ...d.context, bbox: scene.bbox } })
      }
      if (!c.signal.aborted) setImages(urls)
    })().catch(e => !c.signal.aborted && setError(String(e?.message ?? e)))
    return () => c.abort()
  }, [engine])
  const k = data ? (data.dated ? stepAt(data.times, clock) : data.steps.length - 1) : -1
  useEffect(() => {
    if (!data || !engine) return
    if (data.painter) {
      data.painter.draw(k, { edge: true, flare: false })
      engine.refreshMask()
    } else engine.setStep(k, undefined, false)
    engine.setThermalClock((clock - data.origin) / 3_600_000)
    Object.assign((window as unknown as { __cv: object }).__cv, { k, clock })
  }, [data, engine, k, clock])
  const seekBy = (d: number) => data && setClock(data.times[Math.max(0, Math.min(data.times.length - 1, k + d))])
  const props: CaseToolsProps | undefined = data && engine ? {
    entry: data.entry, steps: data.steps, step: k, clockMs: clock, frame: data.frame, engine, hotspots: data.hotspots,
    context: data.context, analysis: data.analysis, profile: data.profile, spectral: data.spectral, locale,
    setLocale: () => {}, images, layers, setLayer: () => {}, seek: () => {}, go, assetUrl: p => p, close: () => setMounted(false),
  } : undefined
  return <div className={'cvh' + (phone ? ' phone' : '')}>
    <div className="cvh-stage"><div id="map" /></div>
    <aside className={phone ? 'fa-psheet cvh-panel' : 'cvh-panel'} role="dialog" aria-label="Herramienta">
      <div className="cvh-host">
        <b>{data?.entry.name ?? '…'}</b>
        <span data-testid="host-step">{k + 1}/{data?.steps.length ?? 0}</span>
        <button type="button" onClick={() => seekBy(-1)} aria-label="Host previous">‹</button>
        <button type="button" onClick={() => seekBy(1)} aria-label="Host next">›</button>
        <button type="button" data-testid="toggle-tool" onClick={() => setMounted(m => !m)}>{mounted ? 'Cerrar' : 'Abrir'}</button>
      </div>
      <div className="scroll fa-tool-body">
        {error ? <p role="alert">{error}</p> : props && mounted ? <Chronoview {...props} layout={(q0.get('layout') as 'table' | 'stacked') ?? undefined} axis={(q0.get('axis') as 'x' | 'y') ?? undefined} /> : <p>…</p>}
      </div>
    </aside>
    <style>{`
      html, body, #root { margin: 0; height: 100%; background: var(--bg); }
      .cvh { position: fixed; inset: 0; display: grid; grid-template-columns: minmax(0,1fr) 300px; }
      .cvh-stage { position: relative; min-width: 0; }
      #map { position: absolute; inset: 0; }
      .cvh-panel { display: flex; flex-direction: column; min-height: 0; background: var(--panel); border-left: 1px solid var(--ink); }
      .cvh-panel .scroll { overflow: auto; min-height: 0; flex: 1; }
      .cvh-host { display: flex; gap: 6px; align-items: center; padding: 6px 10px; border-bottom: 1px solid var(--line); font: 12px Inter, sans-serif; }
      .cvh-host b { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .cvh.phone { grid-template-columns: 1fr; }
      .cvh.phone .cvh-stage { position: absolute; inset: 0; }
      .cvh.phone .cvh-panel { position: absolute; left: 0; right: 0; bottom: 0; top: auto; height: 45%; border-left: 0; border-top: 1px solid var(--ink); z-index: 5; animation: none; }
    `}</style>
  </div>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
