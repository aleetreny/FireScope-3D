import { methodsLink } from '../lib/methods'
import type { Locale } from '../contracts/atlasV2'
import { translate } from '../i18n/field'
import type { ClassAudit, Composite, CompositeImage } from './evidence'

export function ClassReview({audit,locale,legend}:{audit:ClassAudit;locale:Locale;legend?:boolean}) {
  const t=translate(locale)
  if(legend && audit.contrast!=null) return null
  return <div className="ev-scl">
    {t('Control con máscara fina','Finer mask check','Controlo com máscara fina')} · {audit.contrast==null
      ? <strong>{t('Cobertura insuficiente','Insufficient coverage','Cobertura insuficiente')}</strong>
      : 'Δ '+audit.contrast.toLocaleString(locale,{maximumFractionDigits:3,signDisplay:'exceptZero'})}
    {!legend && <> · <a href="./evidence/masks.csv" download>SCL ↓</a></>}
    {!legend && audit.invalid>0 && <div>{t('Clases fuera de rango excluidas','Out-of-range classes excluded','Classes fora do intervalo excluídas')} · {audit.invalid.toLocaleString(locale)}</div>}
  </div>
}

function Sources({info,side,locale}: {info:CompositeImage; side:'before'|'after'; locale:Locale}) {
  const t = translate(locale)
  const shots = [...info[side]].sort((a,b)=>a.day.localeCompare(b.day) || a.slot-b.slot)
  const root = 'https://planetarycomputer.microsoft.com/api/stac/v1/collections/' + info.collection + '/items/'
  return <section className="ev-scenes">
    <strong>{side==='before'? t('Antes','Before','Antes') : t('Después','After','Depois')} · {shots.length}</strong>
    <ol>{shots.map(s=>
      <li key={s.id}>
        <a href={root+encodeURIComponent(s.id)} target="_blank" title={s.id} aria-label={s.day+' · '+s.id} rel="noreferrer">{s.day} ↗</a>
        <span className="ev-contribution" aria-hidden="true"><i style={{width:100*s.common/info.common.valid+'%'}}/></span>
        <span>{s.common.toLocaleString(locale)}</span><span>{s.control.toLocaleString(locale)}</span>
      </li>)}
    </ol>
  </section>
}

function range(shots:CompositeImage['before']) {
  const days = shots.map(s=>s.day).sort()
  return days[0]===days.at(-1) ? days[0] : days[0]+' – '+days.at(-1)
}

export function CompositeEvidence({info,locale,legend=false}: {info:Composite;locale:Locale;legend?:boolean}) {
  const t=translate(locale)
  const share=(z:CompositeImage['common'])=>(z.valid/z.total).toLocaleString(locale,{style:'percent',maximumFractionDigits:1})
  const value=(n:number|null)=>n==null?'—':n.toLocaleString(locale,{maximumFractionDigits:3,signDisplay:'exceptZero'})
  const sensor=info.family==='MSI'?'Sentinel-2 MSI':info.family==='OLI'?'Landsat OLI':'Landsat TM / ETM+'
  const coverage=info.common && info.control && <div className="ev-valid">
    {t('Común','Shared','Comum')} {share(info.common)} · {t('Entorno','Nearby','Entorno')} {share(info.control)}
    {info.status==='measured' && <> · ≈{Math.round(info.spacing_m)} m</>}
  </div>
  const method=<div className="ev-provenance">
    <a target="_blank" rel="noreferrer" {...methodsLink('composite')}>{t('Método','Method','Método')} ↗</a>
    <a href="./evidence/composite.csv" download>{t('Resultados','Results','Resultados')} ↓</a>
    {info.status==='measured' && <a href="./evidence/acquisitions.csv" download>{t('Escenas','Scenes','Cenas')} ↓</a>}
  </div>
  if(info.status!=='measured') return <div className="ev-optical ev-gap" data-reason={info.status}>
    <strong>{t('Sin medición','No measurement','Sem medição')}</strong>
    <div>{info.status==='date_extent'
      ? t('El intervalo conjunto supera 120 días o las fechas están invertidas.','The joint interval exceeds 120 days or dates are reversed.','O intervalo conjunto supera 120 dias ou as datas estão invertidas.')
      : info.status==='no_scenes'
      ? t('Faltan escenas compatibles antes o después en la ventana de 56 días.','No compatible pair within 56 days on each side.','Faltam cenas compatíveis antes ou depois na janela de 56 dias.')
      : t('Se requieren al menos 20 píxeles válidos y un 50 % de cobertura en ambas zonas.','Both zones require at least 20 valid pixels and 50% coverage.','Cada zona requer pelo menos 20 píxeis válidos e 50% de cobertura.')}</div>
    {info.status==='poor_coverage' && <>{sensor}{coverage}</>}
    {info.classAudit && <ClassReview audit={info.classAudit} locale={locale}/>}
    {!!info.failedRequests && <div>{t('Consulta incompleta','Incomplete request','Consulta incompleta')}</div>}
    {method}
  </div>
  const multi=info.before.length>1 || info.after.length>1
  return <div className="ev-optical ev-composite">
    {legend && <div className="ev-scale"><span>{value(-0.6)}</span><i/><span>{value(0.6)}</span></div>}
    <strong>{sensor}</strong> · {multi?t('Composición','Composite','Composição'):t('Par de escenas','Scene pair','Par de cenas')}
    {(!legend || !multi) && <div>{range(info.before)} → {range(info.after)}</div>}
    {legend && multi && <div>{t('Escenas antes y después','Scenes before and after','Cenas antes e depois')} · {info.before.length} + {info.after.length}</div>}
    <div>dNBR · {t('común','shared','comum')} {value(info.common.median)} · {t('entorno','nearby','entorno')} {value(info.control.median)}</div>
    <div>{t('Común − entorno','Shared − nearby','Comum − entorno')} <b className="ev-difference">{value(info.contrast)}</b> · dNBR ≠ {t('severidad','severity','severidade')}</div>
    {coverage}
    {info.classAudit && <ClassReview audit={info.classAudit} locale={locale} legend={legend}/>}
    {!legend && <>
      <div>{t('Solo GlobFire','GlobFire only','Só GlobFire')} {value(info.only_world.median)} · {t('solo regional','regional only','só regional')} {value(info.only_regional.median)}</div>
      <div>{t('Análisis','Analysis','Análise')} {info.width} × {info.height} · {t('Mapa','Map','Mapa')} {info.display?.join(' × ')} px</div>
      {multi && <div>{t('Coincidencia de fechas','Date overlap','Coincidência de datas')} · <a href="./evidence/dates.csv" download>{info.dateOverlap.toLocaleString(locale,{style:'percent',maximumFractionDigits:1})} ↓</a></div>}
      <div className="ev-scene-key">{t('Píxeles aportados en la zona común y el entorno.','Pixel counts in shared and nearby areas, respectively.','Píxeis usados na área comum e na envolvente.')}</div>
      <Sources info={info} side="before" locale={locale}/>
      <Sources info={info} side="after" locale={locale}/>
      {method}
    </>}
  </div>
}
