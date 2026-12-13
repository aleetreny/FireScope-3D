import { useLayoutEffect, useEffect, useState, useRef } from 'react'
import { translate } from '../i18n/field'
import type { Locale } from '../contracts/atlasV2'
import type { Go } from './Atlas'
import { frameComparison } from './map/comparisonCamera'
import { corpus } from './corpus'
import { type Entry, type Point, type Box, getStudy, range } from './data'
import { ClassReview, CompositeEvidence } from './CompositeEvidence'
import { candidates, type Candidate, type Optical, type Revisit, regionalNames, regionalSource } from './evidence'
import type { Engine } from './map/engine'
import { paintFootprints, paintContrast, ZONES } from './map/footprints'
import { CrossChecks, HeatLabel, OtherDate, ReportLabel, percent } from './CrossChecks'
import './evidence.css'

type Props = { entry: Entry; locale: Locale; go?: Go }
const overlap = (row: Candidate, lang: Locale) => percent(Math.max(1,row[4])/1_000_000,lang)

// The regional record remains a single perimeter. Only GlobFire supplies daily steps.
export function EvidenceComparison({ entry, locale, go }: Props) {
  const t = translate(locale)
  const [rows, setRows] = useState<Candidate[]>()
  const [index, setIndex] = useState(0)
  const [attempt, retry] = useState(0)
  const [error, setError] = useState(false)
  useEffect(() => {
    let live = true
    candidates(entry.id).then(list => {
      if (!live) return
      const evidence=new URLSearchParams(location.search).get('evidence')?.split(',')
      if (evidence?.some(k=>['composite','covered','gaps'].includes(k))) {
        setIndex(Math.max(0,list.findIndex(r=>!!r[5])))
      } else if (evidence?.includes('revisit')) {
        setIndex(Math.max(0,list.findIndex(r=>r[9]?.revisit?.status==='measured')))
      } else if (evidence?.includes('landsat')) {
        setIndex(Math.max(0, list.findIndex(r => r[9]?.status === 'measured')))
      }
      setRows(list)
    }, () => { if (live) setError(true) })
    return () => { live = false }
  }, [entry.id, attempt])
  if (error) return <div className="ev-pair" role="status">
    {t('No se pudo comprobar GlobFire.','Could not check GlobFire.','Não foi possível verificar GlobFire.')}
    <button onClick={() => { setError(false); retry(n => n + 1) }}>{t('Reintentar','Retry','Tentar novamente')}</button>
  </div>
  if (!rows?.length || !go) return null
  const pair = rows[index]
  const [year, event, days, heat, , strict] = pair
  return <section className="ev-pair">
    <div className="ev-heading">
      <b>{t('Serie candidata','Candidate timeline','Série candidata')} · GlobFire</b>
      <span>{overlap(pair, locale)} IoU</span>
    </div>
    {rows.length > 1 && <select aria-label={t('Candidatos GlobFire','GlobFire candidates','Candidatos GlobFire')}
      value={index} onChange={e => setIndex(Number(e.target.value))}>
      {rows.map((r, i) => <option key={r[0] + '/' + r[1]} value={i}>
        {i + 1}/{rows.length} · {r[0]} / {r[1]} · {overlap(r, locale)}{r[9]?.status==='measured' ? ' · Landsat' : ''}
      </option>)}
    </select>}
    <div>{days} {t('días MODIS','MODIS days','dias MODIS')} · {heat} {t('días FIRMS','FIRMS days','dias FIRMS')}</div>
    <Areas pair={pair} name={regionalNames[regionalSource(entry.id)!]} locale={locale} />
    {pair[9]?.composite?.status==='measured' && <button className="ev-composite-open"
      onClick={()=>go({case:String(event),gy:String(year),reference:entry.id,render:'measured',contrast:'composite',pick:undefined})}>
      {t('Ver dNBR en el mapa','Map the dNBR','Ver dNBR no mapa')} ↗
    </button>}
    <OpticalEvidence info={pair[9]} locale={locale}/>
    {pair[9]?.revisit?.status==='measured' && <button className="ev-revisit-open"
      onClick={()=>go({case:String(event),gy:String(year),reference:entry.id,render:'measured',contrast:'revisit',pick:undefined})}>
      {t('Ver revisión en el mapa','Map this revisit','Ver revisão no mapa')} ↗
    </button>}
    <p>{t('El solapamiento de las huellas finales no confirma que sea el mismo incendio.',
      'Overlap of the final footprints does not establish that this is the same fire.',
      'A sobreposição dos perímetros finais não confirma que seja o mesmo incêndio.')}</p>
    <div className="ev-actions">
      <button onClick={() => go({ case: String(event), gy: String(year), reference: entry.id, step: '1', render: 'measured', pick: undefined })}>
        {t('Comparar sobre el mapa','Compare on map','Comparar no mapa')} ↗
      </button>
      <a href="./methods.html#evidence" target="_blank" rel="noreferrer">{strict ? t('Criterio estricto','Strict criteria','Critério estrito') : t('Criterios','Criteria','Critérios')}</a>
    </div>
    <CrossChecks info={pair[9]} locale={locale}/>
  </section>
}

type Overlay = { row: Entry; rings: Point[][]; pair: Candidate }
export function ReferenceOverlay({ entry, reference, engine, locale, go, days, clock, atEnd, view, onSurface, playing, blocked, illustrated, restore, showFinal }: Props & {
  clock: number; atEnd: boolean; view?: string | null; onSurface: (active:boolean)=>void
  playing: boolean; blocked: boolean; illustrated: boolean; restore: (clock: number,fx:boolean)=>void; showFinal: ()=>void
  reference: string; engine: Engine; days: number
}) {
  const t = translate(locale)
  const [overlay, setOverlay] = useState<Overlay>()
  const [hidden, setHidden] = useState(false)
  const [error, setError] = useState(false)
  const [attempt, retry] = useState(0)
  const region = regionalSource(reference)
  const mode = view==='areas' || view==='composite' || view==='optical' || view==='control' || view==='revisit' || view==='other-image' ? view : undefined
  const report = overlay?.pair[9]?.report
  const other = overlay?.pair[9]?.alternate
  const control = other && other.iou>0 && regionalSource(other.record)===region ? other : undefined
  const [surfaceStatus, setStatus] = useState<'loading'|'failed'|'ready'>('loading')
  const prior = useRef<{clock:number; fx:boolean} | undefined>(undefined)
  const details = useRef<HTMLDetailsElement>(null)
  const key = useRef<HTMLDivElement>(null)
  const fitted = useRef<{box:Box;point?:Point;mode:string}|undefined>(undefined)
  const final = atEnd && (!hidden || !!mode) && !playing && !blocked && !illustrated
  const base=overlay?.pair[9]
  const review=base?.revisit
  const optical=mode==='composite' ? base?.composite : mode==='optical' ? base : mode==='revisit' ? review : mode==='other-image' ? control?.revisit : undefined
  const image=optical?.status==='measured' ? optical : undefined
  const invalid=!!overlay && (mode==='control' ? !control : !!mode && mode!=='areas' && !image)
  const active = final && !invalid ? mode : undefined
  const alternate = active==='control' || active==='other-image' ? control : undefined
  const timing=alternate ? alternate.thermalCheck : base?.thermalCheck
  useEffect(() => {
    if (view && (!active || error)) go?.({contrast:undefined}, true)
  }, [active,view,error,go])
  function choose(view?: typeof mode) {
    if (details.current) details.current.open = false
    if (view && active === view) return
    if (view) {
      if (!mode) prior.current = { clock, fx:illustrated }
      setHidden(false)
      setStatus('loading')
      showFinal()
    } else if (prior.current != null) {
      restore(prior.current.clock,prior.current.fx)
    }
    go?.({contrast:view}, true)
  }
  useLayoutEffect(() => {
    const target=fitted.current
    if (!key.current || !target || target.mode!==active || surfaceStatus!=='ready') return
    return frameComparison(engine,key.current,target.box,target.point)
  }, [engine,active,surfaceStatus])
  useEffect(() => {
    if (!active || !overlay || !entry.rings?.length) return
    const c = new AbortController()
    const world = entry.rings
    const draw = async () => {
      setStatus('loading')
      let rings=overlay.rings
      if (alternate) {
        const otherRow=await corpus.record(alternate.record)
        c.signal.throwIfAborted()
        if (!otherRow || otherRow.id!==alternate.record) throw Error('Missing temporal control')
        const outline=(await getStudy(otherRow,c.signal)).steps.at(-1)?.rings
        if (!outline?.length) throw Error('Control has no outline')
        rings=outline
      }
      const surface = image ? await paintContrast(world,rings,image,c.signal)
        : paintFootprints(world,rings)
      if (c.signal.aborted) return
      if (alternate) engine.setReference(rings)
      const point:Point|undefined=!alternate && report?.status==='located' ? [report.lon,report.lat] : undefined
      fitted.current={box:surface.box,point,mode:active}
      engine.setFootprints(surface,world,point)
      onSurface(true)
      setStatus('ready')
    }
    draw().catch(() => {
      if (!c.signal.aborted) {
        engine.setFootprints(null)
        setStatus('failed')
      }
    })
    return () => { c.abort(); engine.setFootprints(null); if (alternate) engine.setReference(null); onSurface(false) }
  }, [active,image,alternate,report,overlay,entry.rings,engine,onSurface])
  useEffect(() => {
    const c = new AbortController()
    const load = async () => {
      const pair = (await candidates(reference)).find(([year, id]) => year === entry.year && String(id) === entry.id)
      if (!pair || days !== pair[2]) throw Error('Unverified reference or incomplete chronology')
      c.signal.throwIfAborted()
      const row = await corpus.record(reference)
      if (!row || row.id !== reference) throw Error('Missing reference')
      const study = await getStudy(row, c.signal)
      const rings = study.steps.at(-1)?.rings
      if (!rings?.length) throw Error('Missing outline')
      if (!c.signal.aborted) setOverlay({ row, rings, pair })
    }
    load().catch(() => { if (!c.signal.aborted) setError(true) })
    return () => c.abort()
  }, [reference, entry.id, entry.year, days, attempt])
  // During a comparison the toggle affects the dashed outline only. Keep the
  // selected year and the raster (including its reference geometry) intact.
  useEffect(() => {
    if (!hidden || !active) return
    const lines=['case-reference','case-reference-edge']
    function visible(show:boolean) {
      for (const id of lines) if(engine.map.getLayer(id)) engine.map.setLayoutProperty(id,'visibility',show?'visible':'none')
    }
    visible(false)
    return ()=>visible(true)
  }, [engine,hidden,active])
  useEffect(() => {
    if (!overlay || hidden || alternate) return
    engine.setReference(overlay.rings)
    return () => engine.setReference(null)
  }, [engine, overlay, hidden, alternate])
  return <div className="ev-reference">
    {overlay && region ? <>
      <button className="ev-toggle" aria-pressed={!hidden} onClick={() => setHidden(v => !v)}
        title={t('Mostrar u ocultar el perímetro final','Toggle final outline','Alternar perímetro final')}>
        <i /> {regionalNames[region]} · {hidden ? t('oculto','hidden','oculto') : alternate ? alternate.start.slice(0,4) : t('final fijo','fixed final','final fixo')}
      </button>
      <details ref={details}>
        <summary>{alternate ? percent(alternate.iou,locale) : overlap(overlay.pair, locale)} IoU</summary>
        <div>
          {alternate ? <>
            <OtherDate other={alternate} locale={locale}/>
            {alternate.revisit && <Review info={alternate.revisit} locale={locale}/>}
            <Export pair={overlay.pair} row={overlay.row} locale={locale} active={active}/>
            <button onClick={()=>choose('areas')}>{t('Volver al cruce original','Restore original pair','Voltar ao par original')}</button>
          </> : <>
          <b>{overlay.row.name} · {range(overlay.row)}</b>
          <p>{t('El contorno final se mantiene fijo en todas las fechas. Solo las celdas MODIS avanzan. El vínculo es provisional.',
            'The final outline stays fixed on every date. Only MODIS cells advance. This link is provisional.',
            'O perímetro final mantém-se fixo em todas as datas. Só as células MODIS avançam. A ligação é provisória.')}</p>
          <Areas pair={overlay.pair} name={regionalNames[region]} locale={locale}/>
          <p>{t('Áreas originales. El visor simplifica los bordes.','Original areas. Displayed outlines are simplified.','Áreas originais. Os contornos são simplificados.')}</p>
          <OpticalEvidence info={overlay.pair[9]} locale={locale}/>
          <Export pair={overlay.pair} row={overlay.row} locale={locale} active={active}/>
          <button onClick={() => go?.({ case: reference, gy: undefined })}>← {t('Volver a la ficha','Return to record','Voltar à ficha')} · {regionalNames[region]}</button>
          <CrossChecks info={overlay.pair[9]} locale={locale}/>
          </>}
        </div>
      </details>
      {!blocked && entry.rings?.length && <>
        <button className="ev-map-mode" aria-pressed={!!active} onClick={() => choose(active ? undefined : 'areas')}>
          {active ? t('Cronología','Timeline','Cronologia') : t('Áreas finales','Final areas','Áreas finais')}
        </button>
        {active && <div className="ev-zones" ref={key}>
          <div className="ev-choices">
            <button aria-pressed={active==='areas'} onClick={()=>choose('areas')}>
              {control ? t('Original','Original','Original') : t('Huellas finales','Final footprints','Perímetros finais')}
            </button>
            {base?.status==='measured' && <button aria-pressed={active==='optical'} onClick={()=>choose('optical')}>{review?.status==='measured'?'Landsat':'Landsat · dNBR'}</button>}
            {review?.status==='measured' && <button aria-pressed={active==='revisit'} onClick={()=>choose('revisit')}>
              {review.collection==='sentinel-2-l2a'?'Sentinel-2':base?.status==='measured'?'Landsat II':'Landsat'}
            </button>}
            {base?.composite?.status==='measured' && <button aria-pressed={active==='composite'} onClick={()=>choose('composite')}>dNBR</button>}
            {control && <button aria-pressed={!!alternate} onClick={()=>choose('control')}>{t('Otro año','Other year','Outro ano')}</button>}
          </div>
          {alternate && <div className="ev-time-test">
            <span>{entry.year} ↔ {alternate.start} · {t('episodios distintos','different events','episódios distintos')}</span>
            {alternate.revisit?.status==='measured' && <button aria-pressed={!!image} onClick={()=>choose(image?'control':'other-image')}>
              {image?t('Huellas','Footprints','Perímetros'):'dNBR'} {alternate.start.slice(0,4)}
            </button>}
          </div>}
          {surfaceStatus==='failed' ? <button role="status" onClick={()=>choose(undefined)}>
            {t('Capa no disponible. Volver.','Layer unavailable. Return.','Camada indisponível. Voltar.')}
          </button> : surfaceStatus==='loading' ? <span role="status">{t('Cargando…','Loading…','A carregar…')}</span>
          : image
            ? 'family' in image ? <CompositeEvidence info={image} locale={locale} legend/> : <Diagnostic info={image} locale={locale} legend/>
            : <Areas pair={overlay.pair} name={regionalNames[region]} locale={locale} alternate={alternate}/>}
          {!image && surfaceStatus==='ready' && timing &&
            <HeatLabel check={timing} locale={locale}/>}
          {image && !alternate && overlay.pair[7]+overlay.pair[8]<0.0001 && <div>{t('Huella regional inferior a 1 m²','Regional outline smaller than 1 m²','Área regional inferior a 1 m²')}</div>}
          {!alternate && report && surfaceStatus==='ready' && <ReportLabel point={report} locale={locale}/>}
        </div>}
      </>}
    </> : error ? <>
      <span role="status">{t('Cruce sin verificar','Unverified link','Ligação por verificar')}</span>
      <button onClick={() => { setError(false); retry(n => n + 1) }}>{t('Reintentar','Retry','Repetir')}</button>
    </> : <span role="status">{t('Comprobando cruce…','Checking overlap…','A verificar ligação…')}</span>}
    <button className="ev-close" aria-label={t('Quitar referencia','Remove reference','Remover referência')} onClick={() => go?.({ reference: undefined, contrast:undefined }, true)}>×</button>
  </div>
}

// Only describe evidence available in this record. A crosswalk never changes this summary.
export function EvidenceSummary({ entry, steps, unit, delivered, firms, paired, locale }: {
  entry: Entry; steps: number; unit: 'day' | 'hour' | 'map'; delivered: boolean
  firms?: import('./data').EffisProfile['firms']; paired: boolean; locale: Locale
}) {
  const t = translate(locale)
  const count = steps.toLocaleString(locale)
  const title = !steps ? t('Solo ubicación','Location only','Apenas localização')
    : steps === 1 ? t('Un perímetro','One perimeter','Um perímetro')
    : unit === 'day' ? count + t(' días MODIS',' MODIS burn days',' dias MODIS')
    : unit === 'hour' ? count + t(' mapas horarios',' hourly maps',' mapas horários')
    : count + t(' mapas fechados',' dated maps',' mapas datados')
  const details: string[] = []
  if (delivered) details.push(t('Compara la hora de captura con la entrega.', 'Compare capture times with delivery times.', 'Compare as horas de captura e entrega.'))
  else if (unit === 'hour') details.push(t('Reconstrucción horaria de GOFER.', 'Hourly GOFER reconstruction.', 'Reconstrução horária GOFER.'))
  else if (entry.collection === 'world' && entry.dateQA) {
    const value = entry.dateQA.median.toLocaleString(locale)
    details.push(t('Incertidumbre mediana de fecha','Median date uncertainty','Incerteza mediana da data') + ' ±' + value + t(' días.', ' days.', ' dias.'))
  } else if (steps === 1) {
    details.push(t('La huella final no indica cómo avanzó el fuego.', 'A final footprint cannot show how the fire spread.', 'O perímetro final não indica como o fogo avançou.'))
  } else if (!steps) details.push(t('Sin contorno utilizable.', 'No usable outline.', 'Sem perímetro utilizável.'))
  if (entry.collection === 'effis' && firms !== undefined) {
    if (firms === null) details.push(t('Sin cobertura FIRMS completa.', 'Incomplete FIRMS coverage.', 'Cobertura FIRMS incompleta.'))
    else if (!firms.length) details.push(t('FIRMS sin detecciones en la ventana.', 'No FIRMS detections in the window.', 'Sem deteções FIRMS na janela.'))
    else {
      const n = firms.reduce((sum, d) => sum + d[1], 0).toLocaleString(locale)
      details.push(n + t(' detecciones FIRMS en la ventana, de atribución incierta.', ' FIRMS detections in the window, attribution uncertain.', ' deteções FIRMS na janela, atribuição incerta.'))
    }
  }
  if (paired) details.push(t('Imágenes antes y después.', 'Before and after imagery.', 'Imagens antes e depois.'))
  return <section className="ev-summary">
    <div className="ev-heading">
      <b>{title}</b>
      {/^https?:\/\//.test(entry.url) && <a href={entry.url} target="_blank" rel="noreferrer" title={entry.source}>
        {t('Fuente original','Original source','Fonte original')} ↗
      </a>}
    </div>
    {details.length > 0 && <div>{details.join(' ')}</div>}
  </section>
}

function OpticalEvidence({info, locale}: {info: Candidate[9]; locale: Locale}) {
  if (!info) return null
  if (info.composite) return <CompositeEvidence info={info.composite} locale={locale}/>
  return <>
    <Observation info={info} locale={locale}/>
    {info.revisit && <Review info={info.revisit} locale={locale} baseline={info.status==='measured'?info.contrast:undefined}/>}
  </>
}

function Review({info,locale,baseline}:{info:Revisit;locale:Locale;baseline?:number}) {
  const t=translate(locale)
  const beyond=info.collection==='sentinel-2-l2a'
  return <div className="ev-check ev-review">
    <b>{beyond?t('Otro sensor','Different sensor','Outro sensor')
      :t('Otras fechas Landsat','Other Landsat dates','Outras datas Landsat')}</b>
    {info.status==='measured' && baseline!=null && baseline*info.contrast<0 &&
      <strong> · {t('Cambia el signo','Sign reversal','Sinal invertido')}</strong>}
    <Observation info={info} locale={locale}/>
    {!!info.failedRequests && <div>{t('Consulta incompleta.','Incomplete scene search.','Consulta incompleta.')}</div>}
  </div>
}

function Observation({info,locale}:{info:NonNullable<Candidate[9]>|Revisit;locale:Locale}) {
  if(info.status==='measured') return <Diagnostic info={info} locale={locale}/>
  const t = translate(locale)
  const reason = {
    before_archive: t('Fecha fuera del periodo estudiado.','Date outside the study period.','Data fora do período estudado.'),
    date_extent: t('Fechas invertidas o intervalo superior a 120 días.', 'Dates reversed or more than 120 days apart.', 'Datas invertidas ou intervalo superior a 120 dias.'),
    grid_extent: t('La zona requeriría píxeles de más de 300 m.', 'Covering this area would require pixels larger than 300 m.', 'A área exigiria píxeis de mais de 300 m.'),
    insufficient_area: t('Menos de 20 píxeles en la zona común o de control.', 'Fewer than 20 pixels in the shared or control area.', 'Menos de 20 píxeis na área comum ou de controlo.'),
    no_scenes: t('Sin par de escenas aptas en los 56 días a cada lado.', 'No suitable scene pair within 56 days on either side.', 'Sem par de cenas adequadas nos 56 dias antes e depois.'),
    poor_coverage: t('Tras el filtrado, la zona común o de control queda con menos de 20 píxeles válidos o del 50 % de cobertura.', 'After filtering, the shared or control area has fewer than 20 usable pixels or less than 50% coverage.', 'Após a filtragem, a área comum ou de controlo tem menos de 20 píxeis válidos ou menos de 50% de cobertura.'),
    request_failed: t('Error al consultar las imágenes.', 'Imagery request failed.', 'Erro na consulta das imagens.'),
  }[info.status]
  return <p>{'collection' in info && info.collection==='sentinel-2-l2a'?'Sentinel-2':'Landsat'} · {reason}</p>
}

function Areas({pair,name,locale,alternate}: {pair:Candidate;name:string;locale:Locale;alternate?:import('./evidence').Alternate}) {
  const t = translate(locale)
  const area = alternate ? [alternate.only_world,alternate.only_regional,alternate.common_ha] : [pair[6],pair[7],pair[8]]
  const total = area[0]+area[1]+area[2]
  const labels = [t('Solo','Only','Só')+' GlobFire', t('Solo','Only','Só')+' '+name, t('Común','Shared','Comum')]
  return <div className="ev-areas">
    {area[1]+area[2]<0.0001 && <div>{t('Huella regional inferior a 1 m²','Regional outline smaller than 1 m²','Área regional inferior a 1 m²')}</div>}
    <div className="ev-area-bar" aria-hidden="true">{[0,2,1].map(i =>
      <span key={i} style={{ width:(100*area[i]/total)+'%',background:ZONES[i] }}/>)}</div>
    <div className="ev-parts">{[0,2,1].map(i => <div key={i}>
      <div><i style={{background:ZONES[i]}}/>{labels[i]}</div>
      <strong>{area[i] > 0 && area[i] < 0.01 ? '<' + (0.01).toLocaleString(locale)
        : area[i].toLocaleString(locale,{maximumFractionDigits:area[i] < 10 ? 2 : 1})} ha</strong>
    </div>)}</div>
  </div>
}

function Diagnostic({info,locale,legend}: {info:Optical;locale:Locale;legend?:boolean}) {
  const t = translate(locale)
  const value = (n:number) => n.toLocaleString(locale,{maximumFractionDigits:3,signDisplay:'exceptZero'})
  const collection=info.collection??'landsat-c2-l2'
  const url='https://planetarycomputer.microsoft.com/api/stac/v1/collections/'+collection+'/items/'
  const share=(z:Optical['common'])=>(z.valid/z.total).toLocaleString(locale,{style:'percent',maximumFractionDigits:0})
  return <div className="ev-optical">
    {legend && <div className="ev-scale"><span>{value(-0.6)}</span><i/><span>{value(0.6)}</span></div>}
    <b>{collection==='sentinel-2-l2a'?(legend?'Sentinel-2':'Copernicus Sentinel-2'):'USGS Landsat'}</b> · {([info.before,info.after] as const).map((item,i)=>
      <span key={item.id}>{i>0 && ' → '}<a href={url+item.id} title={item.id} target="_blank" rel="noreferrer">{item.day} ↗</a></span>)}
    <div>dNBR · {t('común','shared','comum')} {value(info.common.median!)} · {t('entorno','nearby','entorno')} {value(info.control.median!)}{legend && <b className="ev-difference"> · Δ {value(info.contrast)}</b>}</div>
    {!legend && <div>{t('Común − entorno','Shared − nearby','Comum − entorno')} <b>{value(info.contrast)}</b></div>}
    {!legend && <div>{t('Solo GlobFire','GlobFire only','Só GlobFire')} {info.only_world.median==null?'—':value(info.only_world.median)} · {t('solo regional','regional only','só regional')} {info.only_regional.median==null?'—':value(info.only_regional.median)}</div>}
    <div className="ev-valid">{t('Cobertura útil','Clear coverage','Cobertura útil')} {share(info.common)} / {share(info.control)} · {t('Muestreo','Sampling','Amostragem')} ≈{Math.round(info.spacing_m)} m</div>
    {!legend && info.display && (info.display[0]<info.width || info.display[1]<info.height) && <div>{t('Vista reducida','Reduced preview','Vista reduzida')} · {info.display.join(' × ')} px · {t('Análisis','Analysis','Análise')} {info.width} × {info.height}</div>}
    {info.classAudit && <ClassReview audit={info.classAudit} locale={locale} legend={legend}/>}
    {!legend && !info.regional_dated && <div>{t('Solo consta el año regional. Se usan las fechas de GlobFire.','Only the regional year is known. Dates follow GlobFire.','Só consta o ano regional. Usam-se as datas do GlobFire.')}</div>}
    <div>{legend
      ? t('dNBR ≠ severidad · Huecos sin datos','dNBR ≠ severity · Gaps lack data','dNBR ≠ severidade · Lacunas sem dados')
      : t('El cambio espectral no mide severidad.','Spectral change does not measure severity.','A alteração espectral não mede a severidade.')}</div>
  </div>
}

function Export({pair,row,locale,active}:{pair:Candidate;row:Entry;locale:Locale;active?:string}) {
  const [year,id,days,thermal,iou,strict,onlyWorld,onlyRegional,common,diagnostic] = pair
  // Keep the original Landsat fields readable by v1 consumers. Later observations
  // have their own collection and must not be attributed to Landsat.
  const baseline = diagnostic && Object.fromEntries(Object.entries(diagnostic).filter(([k])=>!['revisit','composite','alternate','report','thermalCheck'].includes(k)))
  const file = {schema:'fireline/contrast/2',activeView:active??'record',
    activeReference:active==='other-image'||active==='control'?diagnostic?.alternate?.record:row.id,regional:{id:row.id,name:row.name,url:row.url,start:row.start,end:row.end},
    globfire:{year,id,days,thermalDays:thermal,url:'https://gwis.jrc.ec.europa.eu/apps/country.profile/downloads'},
    identityConfirmed:false,strict:!!strict,finalIoU:common/(onlyWorld+onlyRegional+common),publishedIoU:iou/1e6,
    areasHa:{crs:'EPSG:6933',onlyWorld,onlyRegional,common},landsat:baseline??null,optical:diagnostic??null,
    ...(diagnostic?.thermalCheck ? {timing:{columns:['modis','viirs','lowConfidenceSubset'],offsetsUTC:[-7,7],
      anchor:'regional date',geometry:'shared footprint',method:new URL('methods.html#revisit',document.baseURI).href}} : {}),
    methods:new URL('methods.html#evidence',document.baseURI).href}
  return <a className="ev-export" download={`contrast-${row.id}-${year}-${id}.json`}
    href={'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(file,null,2))}>
    {active==='control' || active==='other-image'
      ? translate(locale)('Descargar ambos años','Download both years','Descarregar ambos os anos')
      : translate(locale)('Descargar comparación','Download comparison','Descarregar comparação')} ↓ JSON
  </a>
}
