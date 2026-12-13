import { number, translate } from '../../i18n/field'
import type { Dossier, Locale, SectionId } from '../../contracts/atlasV2'
import { findFact, landSample, numeric, type AreaGroup } from './reading'

const amount=(value:number,l:Locale)=>value.toLocaleString(l,{maximumSignificantDigits:4})
export function AreaReference({g,locale:l}:{g:AreaGroup;locale:Locale}){
  const t=translate(l)
  const {ha,quartiles:q}=g
  const labels:Record<string,string>={ca:'CNFDB',au:'Australia',pt:'PT-FireSprd',globfire:'GlobFire',bombers:'Bombers',medeu:'MedEU',ics209:'ICS-209'}
  const name=labels[g.source]??g.source.toUpperCase()
  const group=<div className="fd-origin">{name} · {g.country} · {g.year} · {number(l,g.count)} {t('registros','records','registos')}</div>
  if(!q)return <section className="fd-reading">{group}
    <p>{t('Menos de 30 registros con superficie positiva. No se calculan cuartiles.',
      'Fewer than 30 records with positive area. Quartiles are unavailable.',
      'Menos de 30 registos com área positiva. Sem quartis.')}</p>
  </section>
  const lo=Math.min(q.q1,ha),hi=Math.max(q.q3,ha)
  const pos=(x:number)=>hi===lo?50:6+88*Math.log(x/lo)/Math.log(hi/lo)
  const ratio=ha/q.median
  const title=ha<q.q1?t('Por debajo del primer cuartil','Below the first quartile','Abaixo do primeiro quartil'):
    ha>q.q3?t('Por encima del tercer cuartil','Above the third quartile','Acima do terceiro quartil'):
    t('Entre el primer y el tercer cuartil','Between the first and third quartiles','Entre o primeiro e o terceiro quartil')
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
    <p>{t('Mitad central','Middle 50%','Metade central')} · {amount(q.q1,l)} – {amount(q.q3,l)} ha</p>
    <small>{amount(ratio,l)} × {t('la mediana. Escala logarítmica. Solo áreas positivas del mismo archivo, país y año.',
      'the median. Log scale. Positive areas in this register, country and year only.',
      'a mediana. Escala logarítmica. Só áreas positivas deste arquivo, país e ano.')}</small>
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
  const coverNames=[
    t('Frondosas','Broadleaf','Folhosas'),t('Coníferas','Conifers','Coníferas'),t('Bosque mixto','Mixed forest','Floresta mista'),
    t('Vegetación esclerófila','Sclerophyll','Vegetação esclerófila'),t('Matorral y transición','Woodland and scrub','Matos e transição'),
    t('Otras cubiertas naturales','Other natural cover','Outras coberturas naturais'),t('Agricultura','Agriculture','Agricultura'),
    t('Superficies artificiales','Artificial surfaces','Superfícies artificiais'),t('Otras cubiertas','Other cover','Outras coberturas')]
  const cover=['broadlea','conifer','mixed','scleroph','transit','othernatlc','agriareas','artifsurf','otherlc']
    .map((k,i)=>({name:coverNames[i],v:value('vegetation',k)})).filter((o):o is {name:string;v:number}=>o.v!=null && o.v>=0 && o.v<=100)
    .sort((a,b)=>b.v-a.v)
  const terrain=low!=null&&high!=null&&low<=high
  const weather=fwi!=null || (sm!=null&&root!=null) || temp!=null || wind!=null || humidity!=null
  if(!terrain && !weather && !cover[0]?.v)return null
  const row=(name:string,v:string)=><div className="fd-measure"><span>{name}</span><b>{v}</b></div>
  return <section className="fd-reading">
    <h3>{t('Condiciones del lugar','Site conditions','Condições do local')}</h3>
    {terrain && row(t('Altitud muestreada','Sampled elevation','Altitude amostrada'),number(l,low)+' – '+number(l,high)+' m')}
    {!!cover[0]?.v && row(cover[0].name+' · EFFIS',number(l,cover[0].v,1)+' %')}
    {fwi!=null && <>
      {row(t('FWI inicial','Start FWI','FWI inicial')+(fwiDate?' · '+fwiDate.slice(0,10):''),number(l,fwi,1))}
      {fwiPeak?.time && typeof fwiPeak.value==='number' && fwiPeak.value>fwi &&
        row(t('FWI máx.','Peak FWI','FWI máx.')+' · '+fwiPeak.time.slice(0,10),number(l,fwiPeak.value,1))}
      <small>{t('Peligro meteorológico de la celda CEMS. No mide la intensidad del fuego.',
        'Fire weather index for the CEMS grid cell. It does not measure fire intensity.',
        'Índice de perigo meteorológico da célula CEMS. Não mede a intensidade do fogo.')}</small>
    </>}
    {temp!=null && row(t('Temperatura máx.','Max temperature','Temperatura máx.')+' · ERA5',number(l,temp,1)+' °C')}
    {wind!=null && row(t('Viento máx. a 10 m','Max wind at 10 m','Vento máx. a 10 m')+' · ERA5',number(l,wind,1)+' km/h')}
    {humidity!=null && row(t('Humedad rel. mín.','Min relative humidity','Humidade rel. mín.')+' · ERA5',number(l,humidity,1)+' %')}
    {(temp!=null||wind!=null||humidity!=null)&&<small>{t('Extremos del reanálisis. Pueden ser de horas distintas.',
      'Reanalysis extremes can occur at different hours.','Extremos da reanálise. Podem ser de horas diferentes.')}</small>}
    {sm!=null && root!=null && <>
      {row(t('Humedad superficial','Surface moisture','Humidade superficial'),number(l,sm,3)+' m³/m³')}
      {row(t('Zona de raíces','Root zone','Zona radicular'),number(l,root,3)+' m³/m³')}
      <small>SMAP L4 · {findFact(d,'weather','sm_surface')?.time?.slice(0,10)} · {t('Estimaciones de rejilla','Grid estimates','Estimativas de grelha')}</small>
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
    <h3>{t('La señal en otras fechas','Signal over time','O sinal noutras datas')}</h3>
    {optical && <>
      <div className="fd-origin">Sentinel-2 · NBR · {number(l,common)} {t('píxeles comunes','shared pixels','píxeis comuns')}</div>
      {series.map((f,i)=><div key={i} className="fd-measure">
        <span>{names[i]} · {f!.time!.slice(0,10)}</span><b>{number(l,Number(f!.value),4)}</b>
      </div>)}
      <small>{t('Medianas de NBR en los mismos píxeles despejados de 20 m. Los cambios estacionales también afectan al índice.',
        'Median NBR for the same clear 20 m pixels. Seasonal changes also affect the index.',
        'Medianas de NBR nos mesmos píxeis limpos de 20 m. A sazonalidade também afeta o índice.')}</small>
    </>}
    {rtc && <>
      <div className="fd-origin">Sentinel-1 · VV · {number(l,radar)} {t('muestras','samples','amostras')}</div>
      {pair.map((f,i)=><div key={i} className="fd-measure"><span>{names[i]} · {f!.time!.slice(0,10)}</span><b>{number(l,Number(f!.value),5)}</b></div>)}
      <small>{t('Mediana de retrodispersión en escala lineal. Influyen la humedad y la rugosidad.',
        'Median backscatter, linear scale. Moisture and roughness affect the signal.',
        'Mediana de retrodispersão na escala linear. A humidade e a rugosidade afetam o sinal.')}</small>
    </>}
    <small>{t('Ventana de estudio de 2 km. Estas lecturas no demuestran recuperación ecológica.',
      'A 2 km study window. These observations cannot establish ecological recovery.',
      'Janela de estudo de 2 km. Os valores não demonstram recuperação ecológica.')}</small>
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
          {outline && <th scope="col">{t('Huella','Outline','Perímetro')}</th>}
          {local && <th scope="col">{t('Ventana','Window','Janela')}</th>}
        </tr></thead>
        <tbody>
          {labels.sort((a,b)=>rank(b)-rank(a)).map(name=><tr key={name}>
            <th scope="row">{coverName(name,l)}</th>
            {outline && <td>{share(outline.shares.get(name))}</td>}
            {local && <td>{share(local.shares.get(name))}</td>}
          </tr>)}
          <tr><th scope="row">{t('Muestras','Samples','Amostras')}</th>
            {outline && <td>{number(l,outline.n)}</td>}{local && <td>{number(l,local.n)}</td>}
          </tr>
        </tbody>
      </table>
      <small>
        {outline && t('La huella usa el último mapa fechado. ','The outline uses the last dated map. ','O perímetro usa o último mapa datado. ')}
        {local && t('La ventana solo incluye celdas interiores de un recorte de 256 × 256. ','The window uses only interior cells within a 256 × 256 crop. ','A janela só inclui células interiores num recorte de 256 × 256. ')}
        {outline&&local?t('Ambas columnas describen 2021. La diferencia es espacial.','Both columns refer to 2021. Differences are spatial.','Ambas as colunas referem-se a 2021. A diferença é espacial.'):
          t('Es una referencia de 2021.','This is a 2021 reference.','É uma referência de 2021.')}
      </small>
    </>}
    {lidar && <>
      <div className="fd-measure"><span>GEDI · RH98</span><b>{number(l,rh98,2)} m</b></div>
      <small>{t('Mediana de','Median of','Mediana de')} {number(l,shots)} {t('pulsos láser válidos. Solo describe los puntos muestreados.',
        'valid laser shots. Only sampled points are represented.',
        'pulsos laser válidos. Só descreve os pontos amostrados.')}</small>
    </>}
  </section>
}
