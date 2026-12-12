// Search an external catalogue for satellite scenes before and after any record, on demand.
// Results are candidates: their date and cloud cover are those of the whole tile, not of this place.
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import type { Entry } from './data'
import { searchScenes, type Scene } from './sceneSearch'

type Found = { before: Scene[]; after: Scene[] }
type Phase = { s: 'idle' } | { s: 'loading' } | { s: 'done'; found: Found } | { s: 'error'; message: string } | { s: 'cancelled' }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const PER_SIDE = 3

/** '2025-09-14T11:10:49Z' → '14 Sep 2025 · 11:10 UTC' */
function when(t: string) {
  const d = new Date(t)
  if (!Number.isFinite(d.getTime())) return t
  const p = (v: number) => String(v).padStart(2, '0')
  return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ' · ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ' UTC'
}

function SceneItem({ scene }: { scene: Scene }) {
  return (
    <li className="fa-sf-item">
      {scene.thumbnail ? <img src={scene.thumbnail} alt="" loading="lazy" width={56} height={56} /> : <span className="fa-sf-noimg" aria-hidden="true" />}
      <span className="fa-sf-meta">
        <b>{when(scene.time)}</b>
        <span>
          {scene.platform} · {scene.cloudPct == null ? 'cloud n/a' : Math.round(scene.cloudPct) + '% cloud (tile)'}
        </span>
        <span className="fa-sf-links">
          <a href={scene.url} target="_blank" rel="noreferrer" aria-label={'Open scene ' + scene.id}>
            Scene ↗
          </a>
          {scene.viewer && (
            <a href={scene.viewer} target="_blank" rel="noreferrer" aria-label={'View scene ' + scene.id}>
              Viewer ↗
            </a>
          )}
        </span>
      </span>
    </li>
  )
}

/** One button: candidate scenes before and after the record's dates, at its point. Cancelled when the record changes. */
export function SceneFinder({ entry }: { entry: Entry }) {
  const [phase, setPhase] = useState<Phase>({ s: 'idle' })
  const job = useRef<AbortController | null>(null)
  useEffect(() => () => job.current?.abort(), [])
  const start = async () => {
    job.current?.abort()
    const c = new AbortController()
    job.current = c
    setPhase({ s: 'loading' })
    try {
      const r = await searchScenes({ lon: entry.lon, lat: entry.lat, start: entry.start.slice(0, 10), end: (entry.end || entry.start).slice(0, 10) }, c.signal)
      if (c.signal.aborted) return
      setPhase({ s: 'done', found: { before: r.before.slice(0, PER_SIDE), after: r.after.slice(0, PER_SIDE) } })
    } catch (e) {
      if (c.signal.aborted) return
      setPhase({ s: 'error', message: e instanceof Error && e.message ? e.message : 'The catalogue did not answer.' })
    }
  }
  const cancel = () => {
    job.current?.abort()
    job.current = null
    setPhase({ s: 'cancelled' })
  }
  const side = (label: string, list: Scene[]) => (
    <div className="fa-sf-side">
      <h4 className="fa-h4">{label}</h4>
      {list.length ? (
        <ul className="fa-sf-list" aria-label={label + ' scenes'}>
          {list.map((s) => (
            <SceneItem key={s.id} scene={s} />
          ))}
        </ul>
      ) : (
        <p className="fa-muted">No candidate scene found.</p>
      )}
    </div>
  )
  return (
    <section className="section fa-sf" aria-busy={phase.s === 'loading'}>
      <div className="section-h">
        <span>
          Satellite scenes<small>(before and after)</small>
        </span>
        <span className="prov external">EXTERNAL</span>
      </div>
      <div className="btnrow">
        {phase.s === 'loading' ? (
          <button className="btn-sm" onClick={cancel}>
            <Icon name="x" size={11} /> Cancel search
          </button>
        ) : (
          <button className="btn-sm" onClick={start}>
            <Icon name="search" size={11} /> {phase.s === 'done' ? 'Search again' : 'Find scenes before and after'}
          </button>
        )}
      </div>
      <p className="fa-sf-status" role="status" aria-live="polite">
        {phase.s === 'loading'
          ? 'Searching the catalogue at ' + entry.lat.toFixed(3) + '°, ' + entry.lon.toFixed(3) + '°…'
          : phase.s === 'error'
            ? 'Search failed: ' + phase.message
            : phase.s === 'cancelled'
              ? 'Search cancelled.'
              : phase.s === 'done'
                ? phase.found.before.length + ' before and ' + phase.found.after.length + ' after.'
                : ''}
      </p>
      {phase.s === 'done' && (
        <div className="fa-sf-grid">
          {side('Before', phase.found.before)}
          {side('After', phase.found.after)}
        </div>
      )}
      <p className="fa-foot">
        Candidates from an external catalogue around this point, up to {PER_SIDE} on each side of {entry.start.slice(0, 10)}
        {entry.end && entry.end !== entry.start ? '–' + entry.end.slice(0, 10) : ''}. Dates and cloud cover are those of the whole tile, not of this place, and nothing confirms
        that a scene shows this fire.
      </p>
    </section>
  )
}
