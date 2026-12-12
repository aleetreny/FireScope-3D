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
  const area =
    areas.find((a) => a.id === selected) ??
    (((entry.id === 'ourense' || entry.id === 'larouco-2025-08') && areas.find((a) => a.id === 'EMSR837-AOI01')) || sorted[0])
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
            {t('No se pudo abrir el archivo.', 'Archive unavailable.', 'Arquivo indisponível.')} {retryButton}
          </>
        ) : (
          'Copernicus EMS …'
        )}
      </div>
    )
  const labels = [
    t('Sin evaluar en ambos', 'Neither assessed', 'Sem avaliação em ambos'),
    t('Cobertura nueva · fuera', 'New coverage · outside', 'Nova cobertura · fora'),
    t('Quemado recién observado', 'Burn on new coverage', 'Ardido em nova cobertura'),
    t('Cobertura perdida · fuera', 'Lost coverage · outside', 'Cobertura perdida · fora'),
    t('Fuera en ambos', 'Outside in both', 'Fora em ambos'),
    t('Nuevo en zona común', 'New burn on common ground', 'Novo na área comum'),
    t('Cobertura perdida · quemado', 'Burn lost to coverage', 'Cobertura perdida · ardido'),
    t('Quemado retirado', 'Burn reclassified', 'Ardido reclassificado'),
    t('Quemado en ambos', 'Burn in both', 'Ardido em ambos'),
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
      <label>
        Copernicus EMS · {areas.length} AOI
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
      <p>
        {t(
          'Áreas por proximidad. Pueden incluir varios incendios.',
          'Areas by proximity. Each can include several fires.',
          'Áreas por proximidade. Podem incluir vários incêndios.',
        )}
      </p>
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
              'Solo entregas registradas hasta el corte. La publicación pudo ser posterior.',
              'Recorded deliveries up to the cutoff. Public access may have come later.',
              'Só entregas registadas até ao corte. O acesso público pode ter sido posterior.',
            )
          : t(
              'Vista retrospectiva por fin de captura. El mapa pudo llegar después.',
              'Retrospective by capture end. The map may have arrived later.',
              'Vista retrospetiva pelo fim da captura. O mapa pode ter chegado mais tarde.',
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
          aria-label={t('Corte UTC', 'UTC cutoff', 'Corte UTC')}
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
          {t('Seguir reloj de ficha', 'Follow case clock', 'Seguir relógio da ficha')}
        </button>
      </div>
      {!current ? (
        <div role="status">
          <p>{waiting}</p>
          {next && <button onClick={forward}>{t('Ir al primer mapa', 'Go to first map', 'Ir ao primeiro mapa')}</button>}
        </div>
      ) : (
        <>
          <select
            aria-label={t('Mapas hasta el corte', 'Maps up to cutoff', 'Mapas até ao corte')}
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
              h
            </strong>
            <div>
              {delivery} <b>{fmt(current.delivered)}</b>
            </div>
          </div>
          {error ? (
            <p role="alert">
              {t('Capa no disponible', 'Layer unavailable', 'Camada indisponível')} {retryButton}
            </p>
          ) : (
            !raster && <p role="status">…</p>
          )}
          <div className="tc-head">
            <b>
              {t('Quemado', 'Burned', 'Ardido')} · {number(current.burned)} {unit}
            </b>
            <button onClick={() => setCells(!cells)}>{cells ? 'ha' : t('Celdas', 'Cells', 'Células')}</button>
          </div>
          {delta ? (
            <p>
              {t('Respecto a', 'Compared with', 'Face a')} {fmt(prior.delivered)} UTC
              <br />
              {t('Cobertura común', 'Shared coverage', 'Cobertura comum')} ·{' '}
              {number(values[4] + values[5] + values[7] + values[8])} {unit}
            </p>
          ) : (
            <p>
              {t(
                'Mapa sin comparación disponible al corte.',
                'No comparison available at cutoff.',
                'Mapa sem comparação disponível até ao corte.',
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
                  : t('Fuera de la huella', 'Outside scar', 'Fora da área ardida')}{' '}
              <b>{number(values[i])}</b>
            </button>
          ))}
          <p>
            {t(
              'Pulsa una clase para aislarla. Fuera indica terreno evaluado sin quemado cartografiado.',
              'Select a class to isolate it. Outside means assessed with no mapped burn.',
              'Escolha uma classe para a isolar. Fora indica terreno avaliado sem área ardida cartografada.',
            )}
          </p>
          <div className="tc-head">
            <button onClick={() => engine.flyToBox(current.box, { duration: 0, extra: 16 })}>
              {t('Centrar', 'Recenter', 'Centrar')}
            </button>
            <a href={current.source}>{t('Producto original', 'Source product', 'Produto original')} ↗</a>
          </div>
          <details>
            <summary>{t('Fuentes y rejilla', 'Sources and grid', 'Fontes e grelha')}</summary>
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
          'El perímetro final de la ficha queda oculto. Cambios de cobertura, bordes y revisiones impiden deducir propagación.',
          'The case’s final perimeter is hidden. Coverage, edges and revisions prevent inferring spread.',
          'O perímetro final da ficha fica oculto. Cobertura, limites e revisões impedem inferir propagação.',
        )}
      </p>
      <small>
        Contains modified Copernicus EMS information (2023–2026). © European Union, 2012–2026.{' '}
        <a href="https://mapping.emergency.copernicus.eu/terms-and-conditions/">Copernicus EMS ↗</a>
      </small>
    </section>
  )
}
