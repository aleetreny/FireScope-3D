// Search an external catalogue for satellite scenes before and after any record, on demand.
// Results are candidates: their date and cloud cover are those of the whole tile, not of this place.
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import { when, type Entry } from './data'
import { translate } from '../i18n/field'
import type { Locale } from '../contracts/atlasV2'
import { searchScenes, type Scene } from './sceneSearch'

type Found = { before: Scene[]; after: Scene[] }
type Phase = { s: 'idle' } | { s: 'loading' } | { s: 'done'; found: Found } | { s: 'error'; message: string } | { s: 'cancelled' }
const PER_SIDE = 3

function SceneItem({ scene, locale }: { scene: Scene; locale: Locale }) {
  const t = translate(locale)
  const date = new Date(scene.time)
  const time = Number.isFinite(+date) ? when(date.toISOString().slice(0,10),locale) + ' · ' + date.toISOString().slice(11,16) + ' UTC' : scene.time
  return (
    <li className="fa-sf-item">
      {scene.thumbnail ? <img src={scene.thumbnail} alt="" loading="lazy" width={56} height={56} /> : <span className="fa-sf-noimg" aria-hidden="true" />}
      <span className="fa-sf-meta">
        <b>{time}</b>
        <span>
          {scene.platform} · {scene.cloudPct == null ? t('Sin dato de nubes','Cloud cover unknown','Sem dados de nuvens') : Math.round(scene.cloudPct) + t('% de nubes (imagen completa)','% cloud (whole image)','% de nuvens (imagem completa)')}
        </span>
        <span className="fa-sf-links">
          <a href={scene.url} target="_blank" rel="noreferrer" aria-label={t('Abrir imagen ','Open scene ','Abrir imagem ') + scene.id}>
            {t('Datos','Scene','Dados')} ↗
          </a>
          {scene.viewer && (
            <a href={scene.viewer} target="_blank" rel="noreferrer" aria-label={t('Ver imagen ','View scene ','Ver imagem ') + scene.id}>
              {t('Visor','Viewer','Visualizador')} ↗
            </a>
          )}
        </span>
      </span>
    </li>
  )
}

/** One button: candidate scenes before and after the record's dates, at its point. Cancelled when the record changes. */
export function SceneFinder({ entry,locale }: { entry: Entry;locale:Locale }) {
  const t=translate(locale)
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
        <ul className="fa-sf-list" aria-label={label}>
          {list.map((s) => (
            <SceneItem locale={locale} key={s.id} scene={s} />
          ))}
        </ul>
      ) : (
        <p className="fa-muted">{t('El catálogo no encontró imágenes para estas fechas.','The catalogue found no images for these dates.','O catálogo não encontrou imagens nestas datas.')}</p>
      )}
    </div>
  )
  return (
    <section className="section fa-sf" aria-busy={phase.s === 'loading'}>
      <div className="section-h">
        <span>
          {t('Imágenes de satélite','Satellite scenes','Imagens de satélite')}<small> · Landsat / Sentinel-2</small>
        </span>
        <span className="prov external">{t('Externo','External','Externo')}</span>
      </div>
      <div className="btnrow">
        {phase.s === 'loading' ? (
          <button className="btn-sm" onClick={cancel}>
            <Icon name="x" size={11} /> {t('Cancelar búsqueda','Cancel search','Cancelar pesquisa')}
          </button>
        ) : (
          <button className="btn-sm" onClick={start}>
            <Icon name="search" size={11} /> {phase.s === 'done' ? t('Buscar de nuevo','Search again','Pesquisar de novo') : t('Buscar imágenes de antes y después','Find scenes before and after','Procurar imagens de antes e depois')}
          </button>
        )}
      </div>
      <p className="fa-sf-status" role="status" aria-live="polite">
        {phase.s === 'loading'
          ? t('Buscando imágenes en ','Searching the catalogue at ','A procurar imagens em ') + entry.lat.toFixed(3) + '°, ' + entry.lon.toFixed(3) + '°…'
          : phase.s === 'error'
            ? t('No se pudo consultar el catálogo. Vuelve a intentarlo.', 'Search failed: ' + phase.message, 'Não foi possível consultar o catálogo. Tente de novo.')
            : phase.s === 'cancelled'
              ? t('Búsqueda cancelada.', 'Search cancelled.', 'Pesquisa cancelada.')
              : phase.s === 'done'
                ? phase.found.before.length + t(' antes y ', ' before and ', ' antes e ') + phase.found.after.length + t(' después.', ' after.', ' depois.')
                : ''}
      </p>
      {phase.s === 'done' && (
        <div className="fa-sf-grid">
          {side(t('Antes','Before','Antes'), phase.found.before)}
          {side(t('Después','After','Depois'), phase.found.after)}
        </div>
      )}
      <p className="fa-foot">
        {t('Se buscan hasta ', 'Search for up to ', 'Procuram-se até ')}{PER_SIDE}
        {t(' imágenes de este punto antes y después de ', ' images of this point on either side of ', ' imagens deste ponto antes e depois de ')}
        {entry.start.slice(0, 10)}{entry.end && entry.end !== entry.start ? '–' + entry.end.slice(0, 10) : ''}.
        {' '}{t('La nubosidad se calcula sobre la imagen completa. Comprueba si se ve el incendio en este punto.',
          'Cloud cover refers to the full image. Check whether the fire is visible at this location.',
          'A nebulosidade é calculada na imagem completa. Verifique se o incêndio é visível neste ponto.')}
      </p>
    </section>
  )
}
