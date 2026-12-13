import { translate } from '../i18n/field'
import type { Go } from './Atlas'
import type { LayerId } from './corpus'
import { DATED, HEAT, HOURLY, IMAGES, LINKED, OPTICAL, PRIORITY, REPORT, RECURRENT, REVISIT, COVERED, UNRESOLVED, COMPOSITE, regionalModes, evidenceParam } from './evidence'
import './evidence.css'

export function EvidenceFilters({ mask, layers, go, lang, toggle }: {
  mask: number; layers: LayerId[]; go: Go; lang: string | null; toggle: (layer: LayerId) => void
}) {
  const t = translate(lang === 'es' || lang === 'pt' ? lang : 'en')
  const mode = mask & ~(HEAT | IMAGES)
  const linked = !!(mode & regionalModes)
  const choose = (next: number) => go({
    evidence: evidenceParam(next), pick: undefined,
    ...((next & (REPORT | RECURRENT | REVISIT | COVERED | UNRESOLVED | COMPOSITE)) && !layers.includes('expanded') ? {layers: [...layers,'expanded'].join(',')} : {}),
  })
  const optional = (bit: number, label: string, hint: string) => (
    <label title={hint}>
      <input type="checkbox" checked={!!(mask & bit)} onChange={() => choose(mask ^ bit)} />
      {label}
    </label>
  )
  const shortcut = (layer: LayerId, label: string) => !layers.includes(layer) && (
    <button onClick={() => toggle(layer)}>+ {label}</button>
  )
  return (
    <section className="ev-filter" aria-label={t('Evidencia del mapa','Map evidence','Evidência do mapa')}>
      <div className="ev-row">
        <select value={mode} aria-label={t('Evidencia disponible','Available evidence','Evidência disponível')}
          onChange={e => {
            const value = Number(e.target.value)
            choose(value === REPORT ? REPORT : value | (mask & HEAT) | (value === DATED || !value ? mask & IMAGES : 0))
          }}>
          <option value={0}>{t('Datos disponibles · cualquiera','Available data · any','Dados disponíveis · todos')}</option>
          <optgroup label={t('Para todos','General','Para todos')}>
           <option value={DATED}>{t('Con mapas sucesivos','With successive maps','Com mapas sucessivos')}</option>
           <option value={HOURLY}>{t('Avance por hora (California)','Hourly spread (California)','Avanço horário (Califórnia)')}</option>
           <option value={RECURRENT}>{t('Zona que volvió a arder','Repeated footprint','Área que voltou a arder')}</option>
           <option value={REPORT}>{t('Con ubicación oficial','Reported location','Com localização oficial')}</option>
          </optgroup>
          <optgroup label={t('Para investigación','For research','Para investigação')}>
           <option value={LINKED}>{t('Coincidencia con GlobFire','GlobFire links','Coincidência com GlobFire')}</option>
           <option value={PRIORITY}>{t('Coincidencia estricta con GlobFire','Strict GlobFire match','Coincidência estrita com GlobFire')}</option>
           <option value={COVERED}>{t('Con cambio espectral medido','Measured spectral change','Com alteração espectral medida')}</option>
           <option value={UNRESOLVED}>{t('Sin medición fiable','Without reliable measurement','Sem medição fiável')}</option>
           <option value={COMPOSITE}>{t('Medición recuperada','Recovered measurement','Medição recuperada')}</option>
           <option value={OPTICAL}>{t('Cambio visto por Landsat','Change seen by Landsat','Alteração vista pelo Landsat')}</option>
           <option value={REVISIT}>{t('Revisión con otras imágenes','Other image pairs','Revisão com outras imagens')}</option>
          </optgroup>
        </select>
        {mode!==REPORT && optional(HEAT,t('Con focos de calor por satélite','With satellite heat detections','Com focos de calor por satélite'),'NASA FIRMS')}
        {!linked && mode !== HOURLY && optional(IMAGES, t('Con imágenes de antes y después','With before and after images','Com imagens de antes e depois'), t('Par de imágenes en la ficha','Paired images in the record','Par de imagens na ficha'))}
        {!!mask && <button className="ev-reset" aria-label={t('Quitar filtro de evidencia','Clear evidence filter','Limpar filtro de evidência')} onClick={() => choose(0)}>×</button>}
      </div>
      {!!mask && <div className="ev-note">
        {linked ? <>
          {mode===REPORT ? t('Un punto enlazado por código en EE. UU. o Canadá. Puede quedar fuera del perímetro.','One US or Canadian location linked by ID. It may fall outside the perimeter.','Um ponto ligado por código nos EUA ou Canadá. Pode ficar fora do perímetro.') :
            mode===COVERED ? t('Cruces estrictos con dNBR válido en la huella común y su entorno.','Strict pairs with valid dNBR on both shared and nearby land.','Pares estritos com dNBR válido na área comum e na envolvente.') :
            mode===UNRESOLVED ? t('Cruces estrictos sin medición fiable. Consulta el motivo en cada ficha.','Strict pairs without reliable measurements. See each record for the reason.','Pares estritos sem medição fiável. Consulte o motivo em cada ficha.') :
            mode===COMPOSITE ? t('Mediciones recuperadas al combinar escenas o ampliar la cuadrícula.','Measurements recovered by combining scenes or enlarging the grid.','Medições recuperadas ao combinar cenas ou ampliar a grelha.') :
            mode===REVISIT ? t('Otra medición válida con Sentinel-2 o con fechas distintas de Landsat.','Valid new measurement using Sentinel-2 or other Landsat dates.','Nova medição válida com Sentinel-2 ou outras datas Landsat.') :
            mode===RECURRENT ? t('Otra fecha separada al menos un año con ≥70 % de solapamiento.','A second footprint at least a year apart overlaps by ≥70%.','Outro perímetro separado por pelo menos um ano com sobreposição ≥70%.') :
            mode === OPTICAL ? t('Cambio espectral con control local.','Spectral change with local control.','Alteração espectral com controlo local.') : mode === PRIORITY ? t('Un solo cruce por fuente, solapamiento ≥70 %, inicio compatible y ≥2 días FIRMS en GlobFire.','One pair per source, ≥70% overlap, compatible start and ≥2 FIRMS days on GlobFire.','Um par por fonte, ≥70% de sobreposição, início compatível e ≥2 dias FIRMS em GlobFire.') :
            t('Perímetros con una posible serie diaria de GlobFire.','Perimeters with a possible GlobFire daily series.','Perímetros com uma possível série diária de GlobFire.')}
          {mask & HEAT ? t(' FIRMS filtra la ficha EFFIS.',' FIRMS filters the EFFIS record.',' FIRMS filtra a ficha EFFIS.') : null}
          {' '}{mode!==REPORT && shortcut('scar','EFFIS')}
          {' '}{!(mask & HEAT) && shortcut('expanded', t('Archivos regionales','Regional archives','Arquivos regionais'))}
        </> : <>
          {t('Mapa y buscador · todas las condiciones.','Map and search · all selected conditions.','Mapa e pesquisa · todas as condições.')}
          {!!(mask & IMAGES) && t(' Pares ya archivados.',' Archived image pairs.',' Pares arquivados.')}
          {shortcut('replay', t('Secuencias','Replays','Sequências'))}
          {!(mask & (HOURLY | IMAGES)) && shortcut('event','GlobFire')}
        </>}
      </div>}
    </section>
  )
}
