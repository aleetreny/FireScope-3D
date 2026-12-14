import { portugalCredit, portugalOrtho } from '../lib/portugal'
// High-resolution national/regional orthophoto for cases outside Spain (Spain keeps IGN PNOA, handled elsewhere).
// Two levels of the same product, above the 2016 mosaic and PNOA and below every case layer, so a
// geographic reference never covers evidence of the fire. Sources are public, keyless, CORS * and were
// checked live (see docs/COBERTURA_ORTO.md). An unavailable region leaves the current basemap in place.
import { useEffect, useRef, useSyncExternalStore,useState } from 'react'
import { createPortal } from 'react-dom'
import { nearDateLineGap } from './map/mosaic'
import { centreSampling,stagePhoto, visiblePhoto, type PhotoState } from './map/photo'
import {
  FRANCE_METRO_FOOTPRINT,
  MADEIRA_FOOTPRINT,
  PORTUGAL_CONTINENT_FOOTPRINT,
  SPAIN_FOOTPRINT,
  US_FOOTPRINT,
  footprintInBox,
  pointInFootprint,
  type OrthoFootprint,
} from './map/orthoFootprints'
import { madeiraOrtho } from './map/orthoTile'
import { orthoStore, type Engine } from './map/engine'
import type { Base } from './map/style'
import type { Entry } from './data'
import { translate } from '../i18n/field'
import type { Locale } from '../contracts/atlasV2'
import './regional-ortho.css'

export interface OrthoRegion {
  key: 'madeira' | 'pt' | 'fr' | 'us'
  /** ISO 3166-1 alpha-2 codes used alongside real footprints at national borders. */
  countries: string[]
  /** [W, S, E, N] of the published coverage; nothing is requested outside it. */
  bounds: [number, number, number, number]
  /** Real land/island coverage polygons used for selection and viewport visibility. */
  footprint: OrthoFootprint
  label: string
  provider: string
  product: string
  /** Ground sample distance as published by the provider. */
  gsd: string
  /** Acquisition period of the mosaic. It is never the date of the fire. */
  period: string
  licence: string
  credit: string
  phone: string
  link: string
  tiles: string
  tileSize: number
  maxzoom: number
  swatch: string
}

const retina = typeof devicePixelRatio === 'number' && devicePixelRatio >= 1.5
const ID = 'regional-ortho'
/** Same hand-over zoom as PNOA: below it the 10 m mosaic is the right scale. */
export const ORTHO_MINZOOM = 11
/** Installed right above the PNOA layer of the style, under the land cover, hillshade and all case layers. */
const BEFORE = 'land-grass'

function periodLabel(region: OrthoRegion, locale: Locale) {
  const t = translate(locale)
  if (region.key === 'madeira') return t('jun–oct 2023', region.period, 'jun–out 2023')
  if (region.key === 'fr') return t('según departamento, 2021–2025', region.period, 'por departamento, 2021–2025')
  if (region.key === 'us') return t('último ciclo NAIP (servicio actualizado en 2024)', region.period, 'último ciclo NAIP (serviço atualizado em 2024)')
  return region.period
}

function licenceLabel(region: OrthoRegion, locale: Locale) {
  const t = translate(locale)
  if (region.key === 'madeira') return t('HVD · uso abierto', region.licence, 'HVD · uso aberto')
  if (region.key === 'us') return t('Dominio público', region.licence, 'Domínio público')
  return region.licence
}

export const ORTHO_REGIONS: OrthoRegion[] = [
  {
    key: 'madeira',
    countries: ['PT'],
    // Official DROTe 2023 NdD1 mosaic: Ilha da Madeira, Porto Santo and Desertas (excludes Selvagens).
    bounds: MADEIRA_FOOTPRINT.bounds,
    footprint: MADEIRA_FOOTPRINT,
    label: 'Orthophoto Madeira · 2023',
    provider: 'Direção Regional do Ordenamento do Território (DROTe)',
    product: 'Ortofotomapas 2023 Região Autónoma da Madeira (RGB · NdD1)',
    gsd: '10 cm',
    period: 'Jun–Oct 2023',
    licence: 'HVD · open use',
    credit: 'Ortofotos 2023 © DROTe – Região Autónoma da Madeira · HVD',
    phone: 'Ortos 2023 © DROTe Madeira',
    link: 'https://snig.dgterritorio.gov.pt/rndg/srv/api/records/08c3bd64-ccd2-4bde-a8b2-b915bff64dd9',
    // WMS with transparent PNG: open Atlantic outside the islands stays transparent over EOX.
    tiles: madeiraOrtho(retina ? 1024 : 512),
    tileSize: 512,
    maxzoom: 19,
    swatch: 'linear-gradient(135deg,#4f6b47,#9db086 50%,#36503b)',
  },
  {
    key: 'pt',
    countries: ['PT'],
    // continental Portugal only (Azores are uncovered; Madeira uses DROTe 2023 above)
    bounds: PORTUGAL_CONTINENT_FOOTPRINT.bounds,
    footprint: PORTUGAL_CONTINENT_FOOTPRINT,
    label: 'Orthophoto DGT · 2025',
    provider: 'Direção-Geral do Território',
    product: 'Ortos 2025 Portugal Continente (RGB)',
    gsd: '25 cm',
    period: '2025',
    licence: 'CC BY 4.0',
    credit: portugalCredit,
    phone: 'Ortos 2025 © DGT · CC BY 4.0',
    link: 'https://www.dgterritorio.gov.pt/',
    // WMS with a transparent PNG: outside Portugal the answer is empty, so Spain and the sea stay untouched
    tiles: portugalOrtho(retina ? 1024 : 512),
    tileSize: 512,
    maxzoom: 19,
    swatch: 'linear-gradient(135deg,#6f7448,#c4b993 50%,#4f5a3a)',
  },
  {
    key: 'fr',
    countries: ['FR'],
    // metropolitan France and Corsica
    bounds: FRANCE_METRO_FOOTPRINT.bounds,
    footprint: FRANCE_METRO_FOOTPRINT,
    label: 'Orthophoto IGN-F · latest',
    provider: 'IGN France · Géoplateforme',
    product: 'BD ORTHO® (ORTHOIMAGERY.ORTHOPHOTOS)',
    gsd: '20 cm',
    period: 'latest departmental coverage, 2021–2025',
    licence: 'Licence Ouverte 2.0 (Etalab)',
    credit: 'BD ORTHO® © IGN – Géoplateforme · Licence Ouverte 2.0',
    phone: 'BD ORTHO® © IGN · Licence Ouverte',
    link: 'https://geoservices.ign.fr/bdortho',
    tiles:
      'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILECOL={x}&TILEROW={y}&FORMAT=image/jpeg',
    tileSize: retina ? 128 : 256,
    maxzoom: 19,
    swatch: 'linear-gradient(135deg,#66704a,#bdb58e 50%,#4c5638)',
  },
  {
    key: 'us',
    countries: ['US'],
    bounds: US_FOOTPRINT.bounds,
    footprint: US_FOOTPRINT,
    label: 'Orthophoto USGS · NAIP',
    provider: 'U.S. Geological Survey · The National Map',
    product: 'USGS Imagery Only (NAIP and high-resolution orthoimagery)',
    gsd: '0.3–1 m',
    period: 'latest NAIP cycle (service updated 2024)',
    licence: 'Public domain',
    credit: 'USGS The National Map: Orthoimagery (NAIP / HRO) · public domain',
    phone: 'USGS National Map · public domain',
    link: 'https://www.usgs.gov/programs/national-geospatial-program/national-map',
    tiles: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
    tileSize: retina ? 128 : 256,
    // z17 and deeper answer 404: MapLibre enlarges z16 instead
    maxzoom: 16,
    swatch: 'linear-gradient(135deg,#7a7150,#cdbf98 50%,#5a5236)',
  },
]

/** The region of a record by real geographic footprint, or null where no reliable public orthophoto has been verified. */
export function orthoRegionFor(entry: Pick<Entry, 'country' | 'lon' | 'lat'> | null | undefined): OrthoRegion | null {
  if (!entry || !Number.isFinite(entry.lon) || !Number.isFinite(entry.lat)) return null
  const cc = String(entry.country ?? '').slice(0, 2).toUpperCase()
  for (const r of ORTHO_REGIONS) {
    if (cc) {
      if (r.countries.includes(cc) && pointInFootprint(entry.lon, entry.lat, r.footprint, r.footprint.borderMargin)) {
        return r
      }
      continue
    }
    // Without country metadata (global catalogues or imported polygons), resolve purely by real footprint.
    // Keep Spanish land on IGN PNOA along Iberian/Pyrenean borders.
    if ((r.key === 'pt' || r.key === 'fr') && pointInFootprint(entry.lon, entry.lat, SPAIN_FOOTPRINT)) continue
    if (pointInFootprint(entry.lon, entry.lat, r.footprint)) return r
  }
  return null
}

// ---------- shared state between the map layer and its control ----------

/** Status refers to the current view. The overview is a credited aerial reference too. */
export type OrthoStatus = PhotoState
interface State {
  on: boolean
  opacity: number
  status: OrthoStatus
  region: OrthoRegion | null
  base: Base
}
let state: State = { on: true, opacity: 1, status: 'off', region: null, base: 'satellite' }
const subs = new Set<() => void>()
function patch(p: Partial<State>) {
  const next = { ...state, ...p }
  if ((Object.keys(p) as (keyof State)[]).every((k) => next[k] === state[k])) return
  state = next
  for (const f of subs) f()
}
const store = {
  get: () => state,
  subscribe: (f: () => void) => {
    subs.add(f)
    return () => {
      subs.delete(f)
    }
  },
}
const usePhoto = () => useSyncExternalStore(store.subscribe, store.get)
/** The dated-image fallback in Case needs to react when the first complete
 * photo appears, including a lower level or PNOA on an otherwise offline map. */
export function restoreReferencePhoto(on:boolean,opacity:number){
  patch({on,opacity})
}
export function useRegionalOrtho() {
  const s = usePhoto()
  const pnoa = useSyncExternalStore(orthoStore.subscribe, orthoStore.get)
  if (visiblePhoto(s.status)) return { ...s, status: 'ok' as const }
  if (!s.region && pnoa === 'on') return { ...s, status: 'ok' as const }
  return s
}

// ---------- map layer ----------

export function RegionalOrtho({ engine, entry, base, locale = 'en', underScene }: { engine: Engine; entry: Entry; base: Base; locale?: Locale; underScene?:boolean }) {
  const t=translate(locale)
  const background=underScene?t('Bajo la foto','Under photo','Sob a foto'):t('Fondo','Base','Fundo')
  const region = orthoRegionFor(entry)
  const s = usePhoto()
  const retry = useRef<(() => void) | undefined>(undefined)
  const photos = useSyncExternalStore(engine.photos.subscribe, engine.photos.get)
  useEffect(() => patch({ base }), [base])
  useEffect(() => {
    if (!region) return
    const map = engine.map
    let alive = true
    let photo: ReturnType<typeof stagePhoto> | undefined
    const apply = () => photo?.set(state.on && state.base === 'satellite', state.opacity)
    const install = () => {
      if (!alive || map.getSource(ID)) return
      photo?.destroy()
      map.addSource(ID, {
        type: 'raster',
        tiles: [region.tiles],
        tileSize: region.tileSize,
        minzoom: ORTHO_MINZOOM - 3,
        maxzoom: region.maxzoom,
        bounds: region.bounds,
        attribution: region.credit,
      })
      map.addLayer({
        id: ID, type: 'raster', source: ID, minzoom: ORTHO_MINZOOM - 0.5,
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 0, 'raster-resampling': 'linear' },
      }, BEFORE)
      photo = stagePhoto(map, ID, {
        minZoom: ORTHO_MINZOOM - 0.5,
        inView: () => {
          const b = map.getBounds()
          return footprintInBox([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], region.footprint)
        },
        status: (status) => patch({ status }),
      })
      retry.current = photo.retry
      apply()
    }
    patch({ region, status: 'off' })
    engine.ready.then(() => {
      if (!alive) return
      install()
      map.on('style.load', install)
    })
    const unsub = store.subscribe(apply)
    return () => {
      alive = false
      retry.current = undefined
      unsub()
      photo?.destroy()
      map.off('style.load', install)
      if (map.getLayer(ID)) map.removeLayer(ID)
      if (map.getSource(ID)) map.removeSource(ID)
      patch({ region: null, status: 'off' })
    }
  }, [engine, region, entry.id])

  if (base !== 'satellite') return null
  const current = region && region === s.region ? s.status : 'off'
  const credit = region && visiblePhoto(current)
  const regional = current !== 'off' && current !== 'away' && current !== 'below'
  const spanish = photos.pnoa !== 'off' && photos.pnoa !== 'below' && photos.pnoa !== 'away'
  const status = regional ? current : spanish ? photos.pnoa : photos.sat
  const label = regional ? t('Ortofoto','Orthophoto','Ortofoto') : spanish ? 'PNOA' : t('Mosaico satelital','Satellite mosaic','Mosaico de satélite')
  const fallback = status==='failed'&&visiblePhoto(photos.sat)&&!visiblePhoto(photos.pnoa)?' · EOX 2016':''
  const subject = label === 'PNOA' ? label : label.toLowerCase()
  const message = status === 'loading' ? t('Cargando ','Loading ','A carregar ')+subject+'…'
    : status === 'refining' ? t('Cargando detalle…','Loading finer detail…','A carregar detalhe…')
    : status === 'limited' ? label+t(' · detalle limitado',' · limited detail',' · detalhe limitado')
    : status === 'failed' ? label+t(' sin servicio',' unavailable',' indisponível')+fallback : ''
  const showEOX=!credit && !visiblePhoto(photos.pnoa) && visiblePhoto(photos.sat) &&
    !nearDateLineGap(entry.lon,entry.lat)
  if (!credit && !message && !showEOX) return null
  return createPortal(
    <>
      {message && <span role="status" className="fa-rortho-status" data-status={status}>{message}
        {(status === 'limited' || status === 'failed') && <button type="button" onClick={() => regional ? retry.current?.() : engine.retryPhoto(spanish ? 'pnoa' : 'sat')}>{t('Reintentar','Retry','Tentar novamente')}</button>}
      </span>}
      {showEOX && <span className="fa-background-year">{background} · EOX 2016</span>}
      {credit && (
        <a className="fa-rortho-credit" href={region.link} target="_blank" rel="noreferrer" title={`${region.product} · ${region.gsd} · ${periodLabel(region,locale)}. ${t('Referencia geográfica. La fecha puede ser distinta a la del incendio.','Geographic reference. The date may differ from the fire.','Referência geográfica. A data pode diferir da do incêndio.')}`}>
          <span className="full">{region.credit}{region.key==='madeira'?' · '+periodLabel(region,locale):''}</span>
          <span className="short">{background} · {region.key==='madeira'?periodLabel(region,locale)+' © DROTe Madeira':region.phone}</span>
        </a>
      )}
    </>,
    engine.map.getContainer().closest('.fa-stage') ?? engine.map.getContainer(),
  )
}

export function RegionalCredit({locale}:{locale:Locale}) {
  const {region,base,status}=usePhoto()
  if(base!=='satellite'||!region||!visiblePhoto(status))return null
  const t=translate(locale)
  return <>
    <a className="fa-active-photo" href={region.link} target="_blank" rel="noreferrer">
      {t('Ortofoto de fondo','Background photo','Ortofoto de fundo')} · {periodLabel(region,locale)} · {region.credit}
    </a>
    {t('Mosaico inferior y otras fuentes','Underlying mosaic and other sources','Mosaico de base e outras fontes')} ·{' '}
  </>
}

export function GroundReference({engine,locale}:{engine:Engine;locale:Locale}){
  const t=translate(locale)
  const s=usePhoto()
  const photos=useSyncExternalStore(engine.photos.subscribe,engine.photos.get)
  const source=s.region&&visiblePhoto(s.status)?ID:visiblePhoto(photos.pnoa)?'pnoa':visiblePhoto(photos.sat)?'sat':undefined
  const status=source===ID?s.status:source?photos[source as 'pnoa'|'sat']:undefined
  const [sampling,save]=useState<number>()
  useEffect(()=>{
    const map=engine.map
    const refresh=()=>save(source?centreSampling(map,source,status!=='ok'):undefined)
    refresh()
    map.on('moveend',refresh)
    map.on('idle',refresh)
    return ()=>{map.off('moveend',refresh);map.off('idle',refresh)}
  },[source,status,engine])
  if(!source||s.base!=='satellite')return null
  const name=source==='sat'?'EOX 2016':source==='pnoa'?t('PNOA · última cobertura','PNOA · latest coverage','PNOA · última cobertura'):periodLabel(s.region!,locale)
  const native=source==='sat'?'10 m':source==='pnoa'?t('hasta 25 cm','up to 25 cm','até 25 cm'):s.region!.gsd
  return <details className="fa-ref-note">
    <summary>{t('Fondo de referencia','Reference background','Fundo de referência')} · {name}</summary>
    <p>{t('La fecha del fondo es independiente de la del incendio. El contorno procede de otra fuente.','The background has its own date. The outline comes from a separate source.','O fundo tem data própria. O perímetro vem de outra fonte.')}</p>
    <p>{t('Píxel original','Native pixel','Píxel original')} · {native}
    {sampling!=null&&<> · {t('Tesela central','Centre tile','Mosaico central')} ≈ {sampling.toLocaleString(locale,{maximumSignificantDigits:2})} m/px</>}</p>
    <p>{t('Ampliar la imagen no aumenta su precisión ni la del relieve.','Magnifying the image does not improve its accuracy or terrain accuracy.','Ampliar a imagem não aumenta a precisão da fotografia nem do relevo.')}</p>
    {source===ID&&s.region&&<a href={s.region.link} target="_blank" rel="noreferrer">{s.region.provider} ↗</a>}
  </details>
}

// ---------- control row (sibling of the LayerRow entries) ----------

export function RegionalOrthoControl({ entry,locale='en' }: { entry: Entry;locale?:Locale }) {
  const t=translate(locale)
  const statuses:Record<OrthoStatus,string>={
    off:'',below:t('acerca el mapa','zoom in','aproxime o mapa'),away:t('fuera de vista','out of view','fora da vista'),
    loading:t('cargando','loading','a carregar'),refining:t('cargando detalle','loading detail','a carregar detalhe'),
    limited:t('detalle limitado','limited detail','detalhe limitado'),ok:'',failed:t('no disponible','unavailable','indisponível')
  }
  const region = orthoRegionFor(entry)
  const s = usePhoto()
  if (!region) return null
  const available = s.base === 'satellite'
  const on = s.on && available
  const licence = licenceLabel(region, locale)
  const note = `${region.product}, ${region.provider} · ${region.gsd}/px · ${periodLabel(region,locale)} · ${licence}. ` +
    t('Desde el zoom ', 'From zoom ', 'A partir do zoom ') + ORTHO_MINZOOM +
    t('. La imagen puede tener otra fecha. Si falla, se conserva el mapa base.',
      '. The photo may have a different date. The basemap stays if the photo is unavailable.',
      '. A fotografia pode ser de outra data. Se falhar, mantém-se o mapa base.')
  const hint = available ? statuses[s.status] : t('solo satélite','satellite only','só satélite')
  return (
    <div className="fa-rortho">
      <label className={'layer' + (on ? '' : ' off') + (available ? '' : ' na')} title={note}>
        <input type="checkbox" className="cb" checked={on} disabled={!available} onChange={(e) => patch({ on: e.target.checked })} />
        <span className="sw" style={{ background: region.swatch }} />
        <span>{region.label.replace('Orthophoto',t('Ortofoto','Orthophoto','Ortofoto')).replace('latest',t('reciente','latest','recente'))}</span>
        <input
          type="range"
          className="rng"
          min={0}
          max={1}
          step={0.05}
          value={s.opacity} aria-valuetext={Math.round(s.opacity * 100)+'%'}
          disabled={!on}
          aria-label={t('Opacidad de la ortofoto','Orthophoto opacity','Opacidade da ortofoto')}
          onChange={(e) => patch({ opacity: Number(e.target.value) })}
        />
        <span className="pct">{Math.round(s.opacity * 100)}%</span>
      </label>
      <p className={'fa-rortho-meta' + (s.status === 'failed' && on ? ' bad' : '')}>
        <span className="tag">{t('Referencia','Reference','Referência')}</span>
        <span className="src">
          {region.gsd} · {periodLabel(region,locale)} ·{' '}
          <a href={region.link} target="_blank" rel="noreferrer">
            {licence}
          </a>
        </span>
        {hint && <span className="st">{hint}</span>}
      </p>
    </div>
  )
}
