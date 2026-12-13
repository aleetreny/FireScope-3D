import { number, translate } from '../../i18n/field'
import type { Dossier, Locale, SectionId } from '../../contracts/atlasV2'
import { findFact, landSample, numeric, type AreaGroup } from './reading'
import { effisNames, coverName as effisCoverName } from '../../atlas/coverLabels'

const effisKeys=['broadlea','conifer','mixed','scleroph','transit','othernatlc','agriareas','artifsurf','otherlc']
/** The name of an EFFIS land-cover class, from its archive key or its English label. */
export function effisCover(key:string,l:Locale):string|undefined {
  const i=effisKeys.indexOf(key)
  return i<0 ? effisCoverName(key,l) : effisNames(l)[i]
}

const amount=(value:number,l:Locale)=>value.toLocaleString(l,{maximumSignificantDigits:4})
export function AreaReference({g,locale:l}:{g:AreaGroup;locale:Locale}){
  const t=translate(l)
  const {ha,quartiles:q}=g
  const labels:Record<string,string>={ca:'CNFDB',au:'Australia',pt:'PT-FireSprd',globfire:'GlobFire',bombers:'Bombers',medeu:'MedEU',ics209:'ICS-209'}
  const name=labels[g.source]??g.source.toUpperCase()
  const group=<div className="fd-origin">{name} · {g.country} · {g.year} · {number(l,g.count)} {t('registros','records','registos')}</div>
  if(!q)return <section className="fd-reading">{group}
    <p>{t('Menos de 30 registros con superficie: son pocos para comparar tamaños.',
      'Fewer than 30 records with an area: too few to compare sizes.',
      'Menos de 30 registos com área: são poucos para comparar dimensões.')}</p>
  </section>
  const lo=Math.min(q.q1,ha),hi=Math.max(q.q3,ha)
  const pos=(x:number)=>hi===lo?50:6+88*Math.log(x/lo)/Math.log(hi/lo)
  const ratio=ha/q.median
  const title=ha<q.q1?t('Entre la cuarta parte más pequeña de su archivo','Among the smallest quarter in its archive','Entre a quarta parte mais pequena do arquivo'):
    ha>q.q3?t('Entre la cuarta parte más grande de su archivo','Among the largest quarter in its archive','Entre a quarta parte maior do arquivo'):
    t('De tamaño intermedio en su archivo','Mid-sized for its archive','De dimensão intermédia no arquivo')
  return <section className="fd-reading fd-area" data-reference={g.source}>
    {group}
    <h3>{title}</h3>
    <div className="fd-readout"><span><i className="heat"/>{t('Ficha','Record','Ficha')} <b>{amount(ha,l)} ha</b></span>
      <span>{t('Mediana','Median','Mediana')} <b>{amount(q.median,l)} ha</b></span></div>
    <svg viewBox="0 0 300 29" aria-hidden>
      <path d="M1 15H299" stroke="var(--line)"/>
      <path d={'M'+3*pos(q.q1)+' 15H'+3*pos(q.q3)} stroke="var(--fd-mineral)" strokeWidth="9" opacity=".45"/>
      <path d={'M'+3*pos(q.median)+' 4v22'} stroke="var(--ink)" strokeWidth="2"/>
      <circle cx={3*pos(ha)} cy={15} r="5" fill="var(--fd-ember)" stroke="var(--card)" strokeWidth="2"/>
    </svg>
    <p>{t('La mitad de los registros quemó entre','Half of the records burned between','Metade dos registos ardeu entre')} {amount(q.q1,l)} – {amount(q.q3,l)} ha</p>
    <small>{amount(ratio,l)} × {t('la mediana (la mitad de los registros quemó menos). Escala logarítmica. Solo registros con superficie del mismo archivo, país y año.',
      'the median (half of the records burned less). Log scale. Only records with an area in the same archive, country and year.',
      'a mediana (metade dos registos ardeu menos). Escala logarítmica. Só registos com área do mesmo arquivo, país e ano.')}</small>
  </section>
}

type Props={d:Dossier; locale:Locale}
export function Landscape({d,locale:l}:Props) {
  const t=translate(l)
  const value=(s:SectionId,k:string)=>numeric(d,s,k)
  const fwi=value('weather','fwiStart')
  const fwiPeak=findFact(d,'weather','fwiMax')
  const humidity=value('weather','min_relative_humidity_2m')
  const fwiDate=findFact(d,'weather','fwiStart')?.time
  const sm=value('weather','sm_surface'), root=value('weather','sm_rootzone')
  const temp=value('weather','max_temperature_2m'), wind=value('weather','max_wind_speed_10m')
  const low=value('terrain','footprintMin')??value('terrain','minM')
  const high=value('terrain','footprintMax')??value('terrain','maxM')
  const coverNames=effisNames(l)
  const cover=effisKeys
    .map((k,i)=>({name:coverNames[i],v:value('vegetation',k)})).filter((o):o is {name:string;v:number}=>o.v!=null && o.v>=0 && o.v<=100)
    .sort((a,b)=>b.v-a.v)
  const terrain=low!=null&&high!=null&&low<=high
  const weather=fwi!=null || (sm!=null&&root!=null) || temp!=null || wind!=null || humidity!=null
  if(!terrain && !weather && !cover[0]?.v)return null
  const row=(name:string,v:string)=><div className="fd-measure"><span>{name}</span><b>{v}</b></div>
  return <section className="fd-reading">
    <h3>{t('¿Cómo era el lugar?','What was the place like?','Como era o local?')}</h3>
    {terrain && row(t('Altitud del terreno','Ground elevation','Altitude do terreno'),number(l,low)+' – '+number(l,high)+' m')}
    {!!cover[0]?.v && row(t('Cubierta principal','Main cover','Cobertura principal')+' · '+cover[0].name+' · EFFIS',number(l,cover[0].v,1)+' %')}
    {fwi!=null && <>
      {row(t('Peligro meteorológico (FWI), primer día','Fire weather index (FWI), first day','Perigo meteorológico (FWI), primeiro dia')+(fwiDate?' · '+fwiDate.slice(0,10):''),number(l,fwi,1))}
      {fwiPeak?.time && typeof fwiPeak.value==='number' && fwiPeak.value>fwi &&
        row(t('FWI máximo','Peak FWI','FWI máximo')+' · '+fwiPeak.time.slice(0,10),number(l,fwiPeak.value,1))}
      <small>{t('Cuanto más alto, más favorece el tiempo que un fuego prenda y avance. Valor de la celda CEMS. No mide la intensidad del fuego.',
        'The higher it is, the more the weather favours a fire starting and spreading. CEMS grid cell value. It does not measure fire intensity.',
        'Quanto mais alto, mais o tempo favorece que um fogo comece e avance. Valor da célula CEMS. Não mede a intensidade do fogo.')}</small>
    </>}
    {temp!=null && row(t('Temperatura máxima','Highest temperature','Temperatura máxima')+' · ERA5',number(l,temp,1)+' °C')}
    {wind!=null && row(t('Viento máximo a 10 m','Strongest wind at 10 m','Vento máximo a 10 m')+' · ERA5',number(l,wind,1)+' km/h')}
    {humidity!=null && row(t('Humedad relativa mínima','Lowest relative humidity','Humidade relativa mínima')+' · ERA5',number(l,humidity,1)+' %')}
    {(temp!=null||wind!=null||humidity!=null)&&<small>{t('Valores de un modelo (reanálisis), no de una estación. Pueden ser de horas distintas.',
      'Model values (reanalysis), not a station. They can occur at different hours.',
      'Valores de um modelo (reanálise), não de uma estação. Podem ser de horas diferentes.')}</small>}
    {sm!=null && root!=null && <>
      {row(t('Humedad del suelo en superficie','Soil moisture at the surface','Humidade do solo à superfície'),number(l,sm,3)+' m³/m³')}
      {row(t('Humedad del suelo en las raíces','Soil moisture in the root zone','Humidade do solo na zona radicular'),number(l,root,3)+' m³/m³')}
      <small>SMAP L4 · {findFact(d,'weather','sm_surface')?.time?.slice(0,10)} · {t('Estimación por celdas, no medida en el lugar','Grid estimate, not measured on site','Estimativa por células, não medida no local')}</small>
    </>}
  </section>
}

export function FollowUp({d,locale:l}:Props){
  const t=translate(l)
  const keys=['beforeMedianNBR','afterMedianNBR','followUpMedianNBR']
  const series=keys.map(k=>findFact(d,'recovery',k))
  const common=numeric(d,'recovery','commonPixels')
  const radar=numeric(d,'quality','rtcCommon')
  const pair=['rtcVVBefore','rtcVVAfter'].map(k=>findFact(d,'recovery',k))
  const optical=!!common && series.every(f=>f?.time && typeof f.value==='number' && Number.isFinite(f.value))
  const rtc=!!radar && pair.every(f=>f?.time && typeof f.value==='number' && Number.isFinite(f.value))
  if(!optical && !rtc)return null
  const names=[t('Antes','Before','Antes'),t('Después','After','Depois'),t('Seguimiento','Follow-up','Seguimento')]
  return <section className="fd-reading">
    <h3>{t('¿Qué vio el satélite antes y después?','What did satellites see before and after?','O que viu o satélite antes e depois?')}</h3>
    {optical && <>
      <div className="fd-origin">Sentinel-2 · NBR · {number(l,common)} {t('píxeles comunes','shared pixels','píxeis comuns')}</div>
      {series.map((f,i)=><div key={i} className="fd-measure">
        <span>{names[i]} · {f!.time!.slice(0,10)}</span><b>{number(l,Number(f!.value),4)}</b>
      </div>)}
      <small>{t('El índice NBR baja cuando se pierde vegetación. Mediana de los mismos píxeles despejados de 20 m. Las estaciones también lo cambian.',
        'The NBR index drops when vegetation is lost. Median for the same clear 20 m pixels. Seasons also change it.',
        'O índice NBR desce quando se perde vegetação. Mediana dos mesmos píxeis limpos de 20 m. As estações também o alteram.')}</small>
    </>}
    {rtc && <>
      <div className="fd-origin">Sentinel-1 · VV · {number(l,radar)} {t('muestras','samples','amostras')}</div>
      {pair.map((f,i)=><div key={i} className="fd-measure"><span>{names[i]} · {f!.time!.slice(0,10)}</span><b>{number(l,Number(f!.value),5)}</b></div>)}
      <small>{t('Eco de radar del terreno (mediana de retrodispersión, escala lineal). También cambia con la humedad y la rugosidad.',
        'Radar echo from the ground (median backscatter, linear scale). Moisture and roughness also change it.',
        'Eco de radar do terreno (mediana de retrodispersão, escala linear). Também muda com a humidade e a rugosidade.')}</small>
    </>}
    <small>{t('Zona de estudio de 2 km. Estos valores no demuestran que la vegetación se haya recuperado.',
      'A 2 km study area. These values cannot show that vegetation has recovered.',
      'Zona de estudo de 2 km. Estes valores não demonstram que a vegetação recuperou.')}</small>
  </section>
}

const coverLabel:Record<string,[string,string]>={
  Trees:['Arbolado','Arvoredo'],Shrubland:['Matorral','Matos'],Grassland:['Herbazal','Herbáceas'],
  Cropland:['Cultivos','Culturas'],'Built-up':['Construcciones','Edificado'],
  'Bare or sparse':['Suelo desnudo o vegetación escasa','Solo nu ou vegetação esparsa'],
  'Snow and ice':['Nieve y hielo','Neve e gelo'],Water:['Agua','Água'],Wetland:['Humedal','Zona húmida'],
  Mangroves:['Manglar','Mangais'],'Moss and lichen':['Musgo y líquenes','Musgo e líquenes'],
}
export function coverName(name:string,l:Locale){
  const item=coverLabel[name]
  return !item || l==='en'?name:item[l==='es'?0:1]
}

export function LandCover({d,locale:l}:Props){
  const t=translate(l)
  const outline=landSample(d,'footprint'), local=landSample(d,'window')
  const shots=numeric(d,'quality','gediShots')
  const rh98=numeric(d,'vegetation','rh98Median')
  const lidar=shots!=null && shots>0 && rh98!=null
  if(!outline&&!local&&!lidar)return null
  const labels=[...new Set([...(outline?.shares.keys()??[]),...(local?.shares.keys()??[])])]
  const rank=(k:string)=>Math.max(outline?.shares.get(k)??0,local?.shares.get(k)??0)
  const share=(n?:number)=>n==null?'—':n>0&&n<.1?'<'+number(l,.1,1)+' %':number(l,n,1)+' %'
  return <section className="fd-reading">
    <h3>{t('¿Qué cubría el suelo?','What covered the land?','O que cobria o solo?')}</h3>
    {(outline||local) && <>
      <div className="fd-origin">ESA WorldCover · 2021</div>
      <table className="fd-land">
        <thead><tr>
          <th scope="col">{t('Cubierta','Cover','Cobertura')}</th>
          {outline && <th scope="col">{t('Contorno','Outline','Contorno')}</th>}
          {local && <th scope="col">{t('Recorte','Crop','Recorte')}</th>}
        </tr></thead>
        <tbody>
          {labels.sort((a,b)=>rank(b)-rank(a)).map(name=><tr key={name}>
            <th scope="row">{coverName(name,l)}</th>
            {outline && <td>{share(outline.shares.get(name))}</td>}
            {local && <td>{share(local.shares.get(name))}</td>}
          </tr>)}
          <tr><th scope="row">{t('Píxeles contados','Pixels counted','Píxeis contados')}</th>
            {outline && <td>{number(l,outline.n)}</td>}{local && <td>{number(l,local.n)}</td>}
          </tr>
        </tbody>
      </table>
      <small>
        {outline && t('«Contorno» cuenta los píxeles clasificados dentro del último mapa con fecha. ','“Outline” counts classified pixels inside the last dated map. ','«Contorno» conta os píxeis classificados dentro do último mapa datado. ')}
        {local && t('«Recorte» cuenta solo las celdas interiores de un recorte de 256 × 256. ','“Crop” counts only interior cells within a 256 × 256 crop. ','«Recorte» conta só as células interiores de um recorte de 256 × 256. ')}
        {outline&&local?t('Las dos columnas son de 2021: solo cambia la zona medida.','Both columns are for 2021: only the measured area differs.','As duas colunas são de 2021: só muda a zona medida.'):
          t('Es el suelo de 2021, no el del año del incendio.','This is the 2021 land cover, not the fire year.','É o solo de 2021, não o do ano do incêndio.')}
      </small>
    </>}
    {lidar && <>
      <div className="fd-measure"><span>{t('Altura del arbolado','Canopy height','Altura do arvoredo')} · GEDI RH98</span><b>{number(l,rh98,2)} m</b></div>
      <small>{t('Mediana de','Median of','Mediana de')} {number(l,shots)} {t('pulsos láser válidos. Solo describe los puntos muestreados.',
        'valid laser shots. Only sampled points are represented.',
        'pulsos laser válidos. Só descreve os pontos amostrados.')}</small>
    </>}
  </section>
}
