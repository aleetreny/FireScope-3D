import {useEvidence} from '../../citation/context'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ATLAS_VERSION, CHANGE_CLASSES, type CaseToolsProps, type Clock } from '../../contracts/atlasV2'
import { colors, isoInstant, parseInstant, stamp, timeline, type Area } from './clock'
import { isolate, show, showIndex } from './overlay'
import { linkedArea as areaFor } from '../../atlas/toolScope'
import './style.css'

const path = 'atlas/v2/two-clocks/'
const fmt = (s: string) =>
  s
    .replace('Z', '')
    .replace(/\.000$/, '')
    .replace('T', ' ')
const iso = (t: number) => new Date(t).toISOString()

type ClockProps = Pick<CaseToolsProps,'engine'|'go'|'assetUrl'|'locale'> & Partial<Pick<CaseToolsProps,'entry'|'clockMs'|'steps'>>
export default function TwoClocks(props: ClockProps) {
  return <Viewer key={props.entry?.id} {...props} />
}
function Viewer({ entry, steps, locale, engine, clockMs, assetUrl, go: navigate }: ClockProps) {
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
        if (!ctrl.signal.aborted) setAreas((data.areas as Area[]).slice().sort((a,b)=>a.name.localeCompare(b.name,'en')))
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFail(true)
      })
    return () => ctrl.abort()
  }, [url, retry])

  const linkedArea = entry && areaFor(entry.id)
  const area = entry
    ? areas.find(a=>a.id===linkedArea && (!entry.id.startsWith('EMSR') || a.products.some(p=>p.product===entry.id)))
    : areas.find(a=>a.id===selected)
  const zonePicker = useRef<HTMLSelectElement>(null)
  const zoneChanged = useRef(false)
  useLayoutEffect(() => {
    if (!zoneChanged.current) return
    zoneChanged.current = false
    // A list button may have been several screens down and no longer exists.
    const picker = zonePicker.current
    picker?.focus({ preventScroll: true })
    picker?.closest('.library-panel')?.scrollTo(0, 0)
  }, [selected])
  const selectZone = useCallback((id:string)=>{
    zoneChanged.current = true
    setManual(null)
    setFocus(null)
    setSelected(id)
  },[])
  useLayoutEffect(()=>{
    if (entry || selected || !areas.length) return
    engine.map.jumpTo({center:[16,34],zoom:1.4,pitch:0,bearing:0})
    return showIndex(engine,areas,selectZone)
  },[entry,selected,areas,engine,selectZone])
  const product = area?.products.find(p=>p.product===entry?.id)
  const follow = product ? stamp(product,mode)
    : clockMs != null && Number.isFinite(clockMs) ? clockMs
    : area ? Math.max(...area.products.map(p=>stamp(p,mode))) : 0
  const at = manual ?? follow
  const { current, prior, seen, next, back } = timeline(area ?? { id: '', name: '', lat: 0, lon: 0, products: [] }, mode, at)
  useEffect(()=>{
    if (!selected && !entry && navigate) navigate({aoi:undefined,axis:undefined,cutoff:undefined},true)
    else if (area && navigate) navigate({aoi:area.id,axis:mode,cutoff:manual==null?undefined:isoInstant(manual)},true)
  },[area,mode,manual,navigate,entry,selected])
  const regional = current && steps?.find(s=>s.source===current.product)
  useEvidence(()=>current ? {lines:[
    'Copernicus EMS · '+current.product+' · '+current.sensors.join(', '),
    current.acquiredStart+' – '+current.acquiredEnd+' · Delivery '+current.delivered,
    'AOI · 120 m · '+number(current.burned)+' '+unit,current.source,
    ...(prior?['Δ · '+prior.product+' → '+current.product]:[]),
  ]} : undefined)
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
    if (current) engine.flyToBox(current.box, { duration: 0, extra: 16, pitch: 0, bearing: 0 })
  }, [engine, current])
  const retryButton = <button onClick={() => setRetry((i) => i + 1)}>{t('Reintentar', 'Retry', 'Tentar novamente')}</button>
  const countMaps=(n:number)=>n+' '+(n===1 ? t('mapa','map','mapa') : t('mapas','maps','mapas'))
  const picker = <label>
    {t('Elige una zona', 'Choose a zone', 'Escolha uma zona')} · Copernicus EMS · {areas.length}
    <select ref={zonePicker} value={selected} onChange={e=>selectZone(e.target.value)}>
      <option value="">{t('Todas las zonas','All zones','Todas as zonas')}</option>
      {areas.map(a=><option key={a.id} value={a.id}>{a.name} · {a.products[0].acquiredEnd.slice(0,4)} · {countMaps(a.products.length)} · {a.id}</option>)}
    </select>
  </label>
  if (!entry && !selected && areas.length) return <section className="tc-v2" lang={locale}>
    <p data-coverage="catalogue"><b>{t('¿Qué cambió entre dos mapas?', 'What changed between maps?', 'O que mudou entre dois mapas?')}</b>{' '}
      {t('Pulsa un punto o elige una zona en la lista. Si tiene varios mapas, verás qué áreas se marcaron como quemadas y cuáles se estudiaron por primera vez.',
         'Click a point or choose a zone below. If it has several maps, you can see what was marked as burned and what was surveyed for the first time.',
         'Selecione um ponto ou uma zona na lista. Se houver vários mapas, pode ver as áreas marcadas como ardidas e as estudadas pela primeira vez.')}</p>
    {picker}
    <p>{t('También puedes medir cuánto tardó en llegar cada mapa tras el paso del satélite.',
           'You can also check how long each map took to arrive after the satellite pass.',
           'Também pode ver quanto tempo demorou a chegar cada mapa após a passagem do satélite.')}</p>
    <div className="tc-zones">{areas.map(a=><button key={a.id} onClick={()=>selectZone(a.id)}>
      <span>{a.name} · {a.products[0].acquiredEnd.slice(0,4)}<small>{a.id}</small></span>
      <span>{countMaps(a.products.length)}</span>
    </button>)}</div>
  </section>
  if (!area)
    return (
      <div className="tc-v2" role="status">
        {areas.length > 0 ? <>
          {t('No hay un mapa vinculado a esta referencia.', 'No map matches this reference.', 'Não há um mapa associado a esta referência.')}
          {!entry && <button onClick={()=>selectZone('')}>{t('Abrir el archivo','Open archive','Abrir arquivo')}</button>}
        </> : fail ? (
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
  const capture = t('Hora de la foto', 'Image time', 'Hora da imagem')
  const delivery = t('Hora de entrega', 'Delivery time', 'Hora de entrega')
  const go = (v: number | null) => {
    setManual(v)
    setFocus(null)
  }
  const forward = () => {
    if (next) go(stamp(next, mode))
  }
  const last = Math.max(...area.products.map((p) => stamp(p, mode)))
  const first = Math.min(...area.products.map((p) => stamp(p, mode)))
  const minutes = current ? Math.floor((stamp(current,'delivery')-stamp(current,'capture'))/60000) : 0
  const waiting = t('Aún sin mapa para esta hora.', 'No map yet at this time.', 'Ainda sem mapa nesta hora.')
  return (
    <section className="tc-v2" lang={locale} aria-label={t('Comparar mapas de Copernicus', 'Compare Copernicus maps', 'Comparar mapas do Copernicus')}>
      <p data-coverage={entry ? 'linked' : 'catalogue'}>
        <b>{t('¿Qué se sabía a cada hora?', 'What was known at the time?', 'O que se sabia a cada hora?')}</b>{' '}
        {t('Copernicus traza el área quemada a partir de imágenes de satélite. Entre la foto y la entrega del mapa pueden pasar horas.',
           'Copernicus maps the burned area from satellite images. It can take hours to deliver the map after the image is taken.',
           'O Copernicus traça a área ardida a partir de imagens de satélite. Podem passar horas entre a imagem e a entrega do mapa.')}
      </p>
      {entry ? <p><b>{area.name}</b> · {area.id} · {countMaps(area.products.length)}</p> : picker}
      {entry && <p>{t('Estos mapas cubren toda la zona. Se comparan solo las entregas de Copernicus preparadas para esta vista.',
        'These maps cover the whole zone. Only Copernicus deliveries prepared for this view are compared.',
        'Estes mapas cobrem toda a zona. Comparam-se apenas as entregas do Copernicus preparadas para esta vista.')}</p>}
      {delta && <p className="tc-reading">
        <b>{t('En rojo', 'In red', 'A vermelho')} · {number(values[5])} {unit}</b>{' '}
        {t('de terreno que antes figuraba sin quemar y ahora figura quemado.',
           'now mapped as burned where the previous map showed unburned ground.',
           'agora assinalados como ardidos onde o mapa anterior indicava terreno sem arder.')}
        <br/><b>{t('En amarillo', 'In yellow', 'A amarelo')} · {number(values[2])} {unit}</b>{' '}
        {t('de terreno ya quemado al ampliar la zona estudiada. No sabemos cuándo ardió.',
           'already burned when the survey expanded. The maps cannot tell us when.',
           'já aparecem ardidos ao ampliar a área estudada. Não sabemos quando arderam.')}
      </p>}
      <p>{area.products.length>1 ? t('Pulsa «Primero» y avanza con ›. Alterna entre la hora de la foto y la de entrega para ver qué mapa estaba disponible.',
         'Choose First, then step forward with ›. Switch between image and delivery time to see which map was available.',
         'Escolha «Primeiro» e avance com ›. Alterne entre a hora da imagem e a de entrega para ver qual o mapa disponível.')
        : t('Solo hay un mapa. Compara la hora de la foto con la de entrega.', 'One map only. Compare the image and delivery times.', 'Só há um mapa. Compare as horas da imagem e da entrega.')}</p>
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
              if (manual === null && (!entry || product)) setManual(at)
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
              'Ves el último mapa entregado hasta esa hora. Pudo publicarse más tarde.',
              'You see the latest map delivered by that time. It may have been published later.',
              'Vê o último mapa entregue até essa hora. A publicação pode ter ocorrido mais tarde.',
            )
          : t(
              'Ves el mapa de la última imagen que el satélite terminó de tomar hasta esa hora. Su entrega pudo ser posterior.',
              'This uses the last image the satellite finished taking by that time. The map may have arrived later.',
              'Vê o mapa da última imagem que o satélite terminou de captar até essa hora. A entrega pode ter sido posterior.',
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
        {entry && <button aria-pressed={manual === null} onClick={() => go(null)}>
          {product ? t('Volver al mapa de la ficha','Return to record map','Voltar ao mapa da ficha') : t('Seguir la línea de tiempo', 'Follow the timeline', 'Seguir a linha do tempo')}
        </button>}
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
                {new Date(stamp(p,mode)).toLocaleString(locale,{timeZone:'UTC',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})} · {p.product.split('_').slice(2).join('_')}
              </option>
            ))}
          </select>
          {!entry && <a href={'?case='+encodeURIComponent(current.product)+'&lang='+locale}>
            {t('Abrir la ficha de este mapa', 'Open this map’s record', 'Abrir a ficha deste mapa')} →</a>}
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
              {minutes<1 ? '< 1 min' : (minutes>=60 ? Math.floor(minutes/60)+' h ' : '')+(minutes%60)+' min'}{' '}
              {t('después', 'later', 'depois')}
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
          {regional && steps && steps.length>1 && <p className="tc-scope">
            {t('Aquí se cuenta toda la zona de Copernicus en celdas de 120 m. La cronología recorta otra ventana con varios incendios. Para esta misma entrega registra ',
              'This total covers the Copernicus area at 120 m. The timeline uses a different window containing several fires. Its figure for this delivery is ',
              'Aqui conta-se toda a zona Copernicus em células de 120 m. A cronologia recorta uma janela diferente com vários incêndios. Nesta entrega regista ')}
            <b>{regional.ha.toLocaleString(locale,{maximumFractionDigits:2})} ha</b>.
            {' '}{t('Los archivos no incluyen necesariamente las mismas versiones.','The archives may include different versions.','Os arquivos podem incluir versões diferentes.')}
          </p>}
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
          <p>{t('Pulsa un color para aislarlo en el mapa. Vuelve a pulsar para verlos todos.',
            'Select a colour to show only that area. Select it again to see all colours.',
            'Selecione uma cor para isolar essa área. Selecione novamente para ver todas as cores.')}</p>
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
              '«Sin quemar» es terreno evaluado sin área quemada cartografiada.',
              '“Not burned” is assessed ground with no mapped burn.',
              '«Sem ardido» é terreno avaliado sem área ardida cartografada.',
            )}
          </p>
          <div className="tc-head">
            <button onClick={() => engine.flyToBox(current.box, { duration: 0, extra: 16, pitch: 0, bearing: 0 })}>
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
          'Las cifras cubren toda la zona estudiada y pueden incluir varios focos. Las revisiones y los cambios de cobertura impiden deducir la velocidad del incendio.',
          'Totals cover the whole surveyed zone and can include several fires. Revisions and coverage changes prevent inferring the speed of spread.',
          'Os valores abrangem toda a zona estudada e podem incluir vários focos. As revisões e a cobertura variável impedem estimar a velocidade do incêndio.',
        )}
      </p>
      <small>
        Contains modified Copernicus EMS information (2023–2026). © European Union, 2012–2026.{' '}
        <a href="https://mapping.emergency.copernicus.eu/terms-and-conditions/">Copernicus EMS ↗</a>
      </small>
    </section>
  )
}
