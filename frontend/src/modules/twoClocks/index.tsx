import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { ATLAS_VERSION, CHANGE_CLASSES, type CaseToolsProps, type Clock } from '../../contracts/atlasV2'
import { colors, isoInstant, parseInstant, stamp, timeline, type Area } from './clock'
import { isolate, show } from './overlay'
import './style.css'

const path = 'atlas/v2/two-clocks/'
const fmt = (s: string) =>
  s
    .replace('Z', '')
    .replace(/\.000$/, '')
    .replace('T', ' ')
const iso = (t: number) => new Date(t).toISOString()

export default function TwoClocks(props: CaseToolsProps) {
  return <Viewer key={props.entry.id} {...props} />
}
function Viewer({ entry, locale, engine, clockMs, assetUrl, go: navigate }: CaseToolsProps) {
  const t = (es: string, en: string, pt: string) => ({ es, en, pt })[locale]
  const [areas, setAreas] = useState<Area[]>([])
  const [retry, setRetry] = useState(0)
  const [fail, setFail] = useState(false)
  const [params] = useState(()=>new URLSearchParams(globalThis.location?.search))
  const [selected, setSelected] = useState(params.get('aoi') ?? '')
  const [mode, setMode] = useState<Clock>(params.get('axis')==='capture'?'capture':'delivery')
  const [manual, setManual] = useState<number | null>(()=>{const at=parseInstant(params.get('cutoff')??'');return Number.isFinite(at)?at:null})
  const [focus, setFocus] = useState<number | null>(null)
  const [raster, setRaster] = useState<HTMLImageElement>()
  const [error, setError] = useState(false)
  const [cells, setCells] = useState(false)
  const url = assetUrl(path + 'index.json')
  const caseTime = Number.isFinite(clockMs) ? clockMs : Date.parse(entry.end)
  const at = manual ?? (Number.isFinite(caseTime) ? caseTime : 0)
  useLayoutEffect(() => isolate(engine), [engine])
  useLayoutEffect(() => {
    const m = engine.map
    const view = { center: m.getCenter(), zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing() }
    return () => {
      m.stop()
      m.jumpTo(view)
    }
  }, [engine])
  useEffect(() => {
    const ctrl = new AbortController()
    setFail(false)
    fetch(url, { signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw Error()
        return r.json()
      })
      .then((data) => {
        if (data.schema !== ATLAS_VERSION || !data.areas?.length) throw Error()
        if (!ctrl.signal.aborted) setAreas(data.areas)
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFail(true)
      })
    return () => ctrl.abort()
  }, [url, retry])

  const sorted = useMemo(() => {
    const rad = Math.PI / 180
    const distance = (a: Area) =>
      Math.sin(((a.lat - entry.lat) * rad) / 2) ** 2 +
      Math.cos(entry.lat * rad) * Math.cos(a.lat * rad) * Math.sin(((a.lon - entry.lon) * rad) / 2) ** 2
    return [...areas].sort((a, b) => distance(a) - distance(b))
  }, [entry.lat, entry.lon, areas])
  const linkedArea = entry.id === 'ourense' || entry.id === 'larouco-2025-08' ? 'EMSR837-AOI01' : undefined
  const area =
    areas.find((a) => a.id === selected) ??
    areas.find((a) => a.id === linkedArea) ?? sorted[0]
  const { current, prior, seen, next, back } = timeline(area ?? { id: '', name: '', lat: 0, lon: 0, products: [] }, mode, at)
  useEffect(()=>{
    if (area && navigate) navigate({aoi:area.id,axis:mode,cutoff:manual==null?undefined:isoInstant(manual)},true)
  },[area,mode,manual,navigate])
  const delta = !!prior && !!current?.changes
  const imageUrl = current ? assetUrl(path + current.raster) : ''
  const activeFocus = delta || focus === 1 || focus === 2 ? focus : null
  useLayoutEffect(() => {
    setRaster(undefined)
    setError(false)
    if (!imageUrl) return
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => setRaster(image)
    image.onerror = () => setError(true)
    image.src = imageUrl
    return () => {
      image.onload = image.onerror = null
    }
  }, [imageUrl, retry])
  useLayoutEffect(() => {
    if (!raster || !current || raster.src !== new URL(imageUrl, document.baseURI).href) return
    try {
      return show(engine, raster, current, delta, activeFocus)
    } catch {
      setError(true)
    }
  }, [engine, raster, imageUrl, current, delta, activeFocus])
  useEffect(() => {
    if (current) engine.flyToBox(current.box, { duration: 0, extra: 16 })
  }, [engine, current])
  const retryButton = <button onClick={() => setRetry((i) => i + 1)}>{t('Reintentar', 'Retry', 'Tentar novamente')}</button>
  if (!area)
    return (
      <div className="tc-v2" role="status">
        {fail ? (
          <>
            {t('No se pudieron cargar los mapas de Copernicus.', 'The Copernicus maps could not be loaded.', 'Não foi possível carregar os mapas do Copernicus.')} {retryButton}
          </>
        ) : (
          t('Cargando mapas de Copernicus…', 'Loading Copernicus maps…', 'A carregar mapas do Copernicus…')
        )}
      </div>
    )
  const labels = [
    t('Sin evaluar en ninguno de los dos', 'Not assessed in either map', 'Sem avaliação em nenhum dos dois'),
    t('Zona nueva, sin quemar', 'Newly assessed, not burned', 'Zona nova, sem ardido'),
    t('Zona nueva, quemada', 'Newly assessed, burned', 'Zona nova, ardida'),
    t('Ya no se evalúa · estaba sin quemar', 'No longer assessed · was not burned', 'Já não avaliada · estava sem ardido'),
    t('Sin quemar en los dos mapas', 'Not burned in either map', 'Sem ardido nos dois mapas'),
    t('Quemado nuevo', 'Newly burned', 'Ardido novo'),
    t('Ya no se evalúa · estaba quemado', 'No longer assessed · was burned', 'Já não avaliada · estava ardida'),
    t('Antes quemado, ahora no', 'Burned before, not now', 'Antes ardido, agora não'),
    t('Quemado en los dos mapas', 'Burned in both maps', 'Ardido nos dois mapas'),
  ]
  const values = delta
    ? CHANGE_CLASSES.map((k) => current!.changes![k])
    : [0, (current?.analysed ?? 0) - (current?.burned ?? 0), current?.burned ?? 0]
  const number = (n: number) => (cells ? n : n * 1.44).toLocaleString(locale, { maximumFractionDigits: 2 })
  const unit = cells ? t('celdas', 'cells', 'células') : 'ha'
  const capture = t('Captado', 'Captured', 'Captado')
  const delivery = t('Entregado', 'Delivered', 'Entregue')
  const go = (v: number | null) => {
    setManual(v)
    setFocus(null)
  }
  const forward = () => {
    if (next) go(stamp(next, mode))
  }
  const last = Math.max(...area.products.map((p) => stamp(p, mode)))
  const first = Math.min(...area.products.map((p) => stamp(p, mode)))
  const waiting = t('Aún sin mapa para esta hora.', 'No map yet at this time.', 'Ainda sem mapa nesta hora.')
  return (
    <section className="tc-v2" lang={locale} aria-label={t('Dos relojes', 'Two clocks', 'Dois relógios')}>
      <p data-coverage={area.id === linkedArea ? 'linked' : 'catalogue'}>
        {area.id === linkedArea
          ? t('Compara cuándo se captó cada imagen de este incendio y cuándo se entregó el mapa.',
              'Compare when each image of this fire was captured with when the map was delivered.',
              'Compare a hora da imagem deste incêndio com a hora de entrega do mapa.')
          : t('Estás viendo el archivo de Copernicus. Las zonas se ordenan por cercanía y pueden corresponder a otros incendios.',
              'You are browsing the Copernicus archive. Zones are listed by distance and can show other fires.',
              'Está a consultar o arquivo Copernicus. As zonas estão ordenadas por proximidade e podem mostrar outros incêndios.')}
      </p>
      <label>
        {t('Zona cartografiada', 'Mapped zone', 'Zona cartografada')} · Copernicus EMS · {areas.length}
        <select
          value={area.id}
          onChange={(e) => {
            setSelected(e.target.value)
            go(null)
          }}
        >
          {sorted.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.id}
            </option>
          ))}
        </select>
      </label>
      {!current && next && <div role="status">
        <p>{waiting} {t('Primer mapa', 'First map', 'Primeiro mapa')} · {fmt(mode === 'delivery' ? next.delivered : next.acquiredEnd)} UTC</p>
        <button onClick={forward}>{t('Ir al primer mapa', 'Go to first map', 'Ir ao primeiro mapa')}</button>
      </div>}
      <div className="tc-switch">
        {(['delivery', 'capture'] as const).map((k) => (
          <button
            key={k}
            aria-pressed={mode === k}
            onClick={() => {
              setMode(k)
              setFocus(null)
            }}
          >
            {k === 'delivery' ? delivery : capture}
          </button>
        ))}
      </div>
      <p>
        {mode === 'delivery'
          ? t(
              'Entregado: solo los mapas ya entregados a la hora elegida. Pudieron hacerse públicos más tarde.',
              'Delivered: only maps already delivered at the chosen time. Public access may have come later.',
              'Entregue: só os mapas já entregues à hora escolhida. O acesso público pode ter sido posterior.',
            )
          : t(
              'Captado: ordena por la hora en que terminó la imagen de satélite. El mapa pudo llegar después.',
              'Captured: orders maps by when the satellite image ended. The map may have arrived later.',
              'Captado: ordena pela hora em que terminou a imagem de satélite. O mapa pode ter chegado depois.',
            )}
      </p>
      <div className="tc-date">
        <button
          disabled={!current}
          aria-label={t('Anterior', 'Previous', 'Anterior')}
          onClick={() => go(back ? stamp(back, mode) : stamp(current!, mode) - 1)}
        >
          ‹
        </button>
        <input
          aria-label={t('Hora elegida (UTC)', 'Chosen time (UTC)', 'Hora escolhida (UTC)')}
          type="datetime-local"
          step="any"
          title={isoInstant(at)}
          value={iso(at).slice(0, -1)}
          onChange={(e) => {
            const d = Date.parse(e.target.value + 'Z')
            if (Number.isFinite(d)) go(d)
          }}
        />
        <button disabled={!next} aria-label={t('Siguiente', 'Next', 'Seguinte')} onClick={forward}>
          ›
        </button>
      </div>
      <div className="tc-head">
        <span>UTC</span>
        <button disabled={at === first} onClick={() => go(first)}>
          {t('Primero', 'First', 'Primeiro')}
        </button>
        <button disabled={at === last} onClick={() => go(last)}>
          {t('Último', 'Last', 'Último')}
        </button>
        <button aria-pressed={manual === null} onClick={() => go(null)}>
          {t('Seguir la línea de tiempo', 'Follow the timeline', 'Seguir a linha do tempo')}
        </button>
      </div>
      {!current ? (
        !next && <p role="status">{waiting}</p>
      ) : (
        <>
          <select
            aria-label={t('Mapas disponibles a esta hora', 'Maps available at this time', 'Mapas disponíveis a esta hora')}
            title={current.product}
            value={current.product}
            onChange={(e) => go(stamp(seen.find((p) => p.product === e.target.value)!, mode))}
          >
            {seen.map((p) => (
              <option key={p.product} value={p.product}>
                {fmt(mode === 'delivery' ? p.delivered : p.acquiredEnd)} · {p.product.split('_').slice(2).join('_')}
              </option>
            ))}
          </select>
          <div className="tc-lag" aria-live="polite">
            <div>
              {capture}{' '}
              <b>
                {current.acquiredStart !== current.acquiredEnd && (
                  <>
                    {fmt(current.acquiredStart)} – <br />
                  </>
                )}
                {fmt(current.acquiredEnd)}
              </b>
            </div>
            <strong>
              +{' '}
              {((Date.parse(current.delivered) - Date.parse(current.acquiredEnd)) / 3600000).toLocaleString(locale, {
                maximumFractionDigits: 2,
              })}{' '}
              h {t('después', 'later', 'depois')}
            </strong>
            <div>
              {delivery} <b>{fmt(current.delivered)}</b>
            </div>
          </div>
          {error ? (
            <p role="alert">
              {t('No se pudo cargar este mapa.', 'This map could not be loaded.', 'Não foi possível carregar este mapa.')} {retryButton}
            </p>
          ) : (
            !raster && <p role="status">…</p>
          )}
          <div className="tc-head">
            <b>
              {t('Quemado', 'Burned', 'Ardido')} · {number(current.burned)} {unit}
            </b>
            <button onClick={() => setCells(!cells)}>
              {cells ? t('Ver en ha', 'Show ha', 'Ver em ha') : t('Ver en celdas', 'Show cells', 'Ver em células')}
            </button>
          </div>
          {delta ? (
            <p>
              {t('Comparado con el mapa entregado el', 'Compared with the map delivered', 'Comparado com o mapa entregue em')}{' '}
              {fmt(prior.delivered)} UTC
              <br />
              {t('Zona evaluada en los dos mapas', 'Area assessed in both maps', 'Zona avaliada nos dois mapas')} ·{' '}
              {number(values[4] + values[5] + values[7] + values[8])} {unit}
            </p>
          ) : (
            <p>
              {t(
                'A esta hora no hay un mapa anterior con el que compararlo.',
                'No earlier map to compare with at this time.',
                'A esta hora não há um mapa anterior com que o comparar.',
              )}
            </p>
          )}
          {prior && Date.parse(prior.acquiredEnd) > Date.parse(current.acquiredEnd) && (
            <p>
              <b>
                {t(
                  'La imagen es más antigua que la del mapa anterior.',
                  'Image predates the previous map’s image.',
                  'Imagem mais antiga que a do mapa anterior.',
                )}
              </b>
            </p>
          )}
          {(delta ? [5, 2, 7, 6, 8, 1, 3, 4, 0] : [2, 1]).map((i) => (
            <button
              className="tc-key"
              key={i}
              aria-pressed={activeFocus === i}
              onClick={() => setFocus(activeFocus === i ? null : i)}
            >
              <i style={{ background: colors[i] }} />
              {delta
                ? labels[i]
                : i === 2
                  ? t('Quemado', 'Burned', 'Ardido')
                  : t('Evaluado, sin quemar', 'Assessed, not burned', 'Avaliado, sem ardido')}{' '}
              <b>{number(values[i])}</b>
            </button>
          ))}
          <p>
            {t(
              'Pulsa una fila para ver solo esa clase en el mapa. «Sin quemar» es terreno evaluado sin área quemada cartografiada.',
              'Select a row to show only that class on the map. “Not burned” is assessed ground with no mapped burn.',
              'Selecione uma linha para ver só essa classe no mapa. «Sem ardido» é terreno avaliado sem área ardida cartografada.',
            )}
          </p>
          <div className="tc-head">
            <button onClick={() => engine.flyToBox(current.box, { duration: 0, extra: 16 })}>
              {t('Centrar el mapa', 'Recenter the map', 'Centrar o mapa')}
            </button>
            <a href={current.source}>{t('Datos de origen', 'Source data', 'Dados de origem')} ↗</a>
          </div>
          <details>
            <summary>{t('Fuentes y detalles técnicos', 'Sources and technical details', 'Fontes e detalhes técnicos')}</summary>
            {current.product} · {current.sensors.join(', ')}
            <br />
            {prior && <a href={prior.source}>{prior.product} ↗</a>}
            {delta && current.regridded && (
              <p>
                {t(
                  'Vectores previos remuestreados.',
                  'Previous vectors rasterised again.',
                  'Vetores anteriores rasterizados de novo.',
                )}
              </p>
            )}
            <p>
              {t(
                'Los totales usan celdas de 120 m en el rectángulo actual. La vista se reproyecta.',
                'Totals use 120 m cells in the current rectangle. Display is reprojected.',
                'Totais em células de 120 m no retângulo atual. Vista reprojetada.',
              )}
            </p>
            {(delta || !current.previous) && <code>SHA-256 {current.gridSHA256}</code>}
          </details>
        </>
      )}
      <p>
        {t(
          'Aquí se oculta el contorno final del incendio. La diferencia entre dos mapas no mide el avance del fuego: también cambian la zona evaluada, los bordes y las revisiones.',
          'The fire’s final outline is hidden here. The difference between two maps does not measure spread: the assessed area, edges and revisions change too.',
          'Aqui oculta-se o contorno final do incêndio. A diferença entre dois mapas não mede o avanço do fogo: também mudam a zona avaliada, os limites e as revisões.',
        )}
      </p>
      <small>
        Contains modified Copernicus EMS information (2023–2026). © European Union, 2012–2026.{' '}
        <a href="https://mapping.emergency.copernicus.eu/terms-and-conditions/">Copernicus EMS ↗</a>
      </small>
    </section>
  )
}
