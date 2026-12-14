// Test bench: the real atlas engine (photo, relief, case layers) with a real
// case outline, and the editor mounted in a 300 px side panel as the parent will.
import '../../../../index.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Engine } from '../../../../atlas/map/engine'
import { incidents } from '../../../../atlas/data'
import { loadGeometry } from '../../../../atlas/caseData'
import Editor from '../index'
import type { LngLat, Locale, Mode } from '../core'
import './harness.css'

const q = new URLSearchParams(location.search)
const caseId = q.get('case') ?? 'pinhao-2019-03-01'
const log = { changes: 0, finish: 0, cancel: 0, points: [] as LngLat[], snap: undefined as LngLat[][] | undefined }
Object.assign(window, { __vx: log })

function Bench() {
  const [engine, setEngine] = useState<Engine | null>(null)
  const [snap, setSnap] = useState<LngLat[][]>()
  const [mode, setMode] = useState<Mode>((q.get('mode') as Mode) || 'polygon')
  const [locale, setLocale] = useState<Locale>((q.get('locale') as Locale) || 'es')
  const [points, setPoints] = useState<LngLat[]>([])
  const [active, setActive] = useState(true)
  const [key, setKey] = useState(0)
  const [status, setStatus] = useState('Cargando el motor y el caso…')

  useEffect(() => {
    const e = new Engine(document.getElementById('vx-map')!, 'satellite', undefined, true)
    const ac = new AbortController()
    Object.assign(log, { engine: e, map: e.map })
    void (async () => {
      await e.ready
      const entry = incidents.find((r) => r.id === caseId)
      if (!entry) return setStatus('Caso no encontrado: ' + caseId)
      const g = await loadGeometry(entry, ac.signal)
      e.startView()
      e.setCase(g.steps)
      e.setStep(g.steps.length - 1, undefined, false)
      e.flyToBox(g.b, { pitch: Number(q.get('pitch') ?? 45), duration: 0 })
      log.snap = g.steps.at(-1)?.rings
      setSnap(log.snap)
      setEngine(e)
      setStatus(`${entry.name} · ${g.steps.length} contorno(s) · referencia de encaje: último contorno`)
    })().catch((err) => setStatus('Error: ' + err))
    return () => {
      ac.abort()
      e.destroy()
    }
  }, [])

  const change = (p: LngLat[]) => {
    log.changes++
    log.points = p
    setPoints(p)
  }
  const restart = (m: Mode) => {
    setMode(m)
    setPoints([])
    log.points = []
    setActive(true)
    setKey((k) => k + 1)
  }

  return (
    <div className="vx-bench">
      <aside className="vx-side">
        <div className="vx-tools">
          <select aria-label="Modo" value={mode} onChange={(e) => restart(e.target.value as Mode)}>
            <option value="point">point</option>
            <option value="line">line</option>
            <option value="polygon">polygon</option>
          </select>
          <select aria-label="Idioma" value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
            <option value="es">es</option>
            <option value="en">en</option>
            <option value="pt">pt</option>
          </select>
          {!active && (
            <button type="button" onClick={() => setActive(true)}>
              Editar de nuevo
            </button>
          )}
        </div>
        {engine && (
          <Editor
            key={key}
            map={engine.map}
            locale={locale}
            mode={mode}
            points={points}
            onChange={change}
            onFinish={() => (log.finish++, setActive(false))}
            onCancel={() => (log.cancel++, restart(mode))}
            snap={snap}
            active={active}
          />
        )}
        <p className="vx-status" data-testid="status">{status}</p>
        <pre className="vx-out" data-testid="out">{JSON.stringify(points.map((p) => p.map((v) => +v.toFixed(6))))}</pre>
      </aside>
      <div id="vx-map" />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Bench />)
