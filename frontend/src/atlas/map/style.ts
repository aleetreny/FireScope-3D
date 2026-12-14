// One MapLibre style holds both basemaps (satellite and cartographic) so switching never reloads
// sources. Public, keyless services only; each one is credited in ATTRIBUTION.
import type { StyleSpecification, LayerSpecification, ExpressionSpecification } from 'maplibre-gl'

import { elevation } from './elevation'
import { mosaicTemplate } from './mosaic'

export type Base = 'satellite' | 'map'
const OFM = 'https://tiles.openfreemap.org'
export const TILE_HOSTS = ['tiles.mapterhorn.com', 'tiles.openfreemap.org', 'tiles.maps.eox.at', 's3.amazonaws.com', 'www.ign.es']
/** Spanish national orthophoto (PNOA, latest coverage), IGN WMS in Web Mercator. Only over Spain. */
// The WMS answers transparent PNG outside Spain; the WMTS returns opaque olive tiles there that would cover Portugal
// and France. A 512 CSS pixel tile covers four of the original requests at the same ground resolution.
const px = typeof devicePixelRatio === 'number' && devicePixelRatio >= 1.5 ? 1024 : 512
export const PNOA_URL =
  'https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=' +
  px +
  '&HEIGHT=' +
  px +
  '&FORMAT=image/png&TRANSPARENT=TRUE'
/** The WMTS of the same coverage (opaque JPEG), kept for reference. */
export const PNOA_WMTS =
  'https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=OI.OrthoimageCoverage&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILECOL={x}&TILEROW={y}&FORMAT=image/jpeg'
/** Peninsula, Balearic and Canary Islands, Ceuta and Melilla. */
export const PNOA_BOUNDS: [number, number, number, number] = [-18.3, 27.5, 4.5, 43.9]
/** The orthophoto takes over from the 10 m mosaic from this zoom. */
export const PNOA_MINZOOM = 11
export const PNOA_CREDIT = 'Ortofoto PNOA máxima actualidad © Instituto Geográfico Nacional de España · CC BY 4.0'
export const PNOA_LINK = 'https://pnoa.ign.es/'
/** Retina screens ask for tiles one zoom deeper so 256 px tiles are not stretched to 512 device pixels. */
const sharp = typeof devicePixelRatio === 'number' && devicePixelRatio >= 1.5
/** [short label, link, full credit] */
export const ATTRIBUTION = [
  ['© EOX Sentinel-2 cloudless 2016', 'https://s2maps.eu', 'Sentinel-2 cloudless 2016 by EOX IT Services GmbH (CC BY 4.0), contains modified Copernicus Sentinel data 2016'],
  ['© ESA WorldCover 2020', 'https://esa-worldcover.org/en/data-access', '© ESA WorldCover project 2020 / Contains modified Copernicus Sentinel data (2020) processed by ESA WorldCover consortium'],
  ['© OpenStreetMap', 'https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors (ODbL)'],
  ['OpenMapTiles', 'https://openmaptiles.org/', 'Vector schema © OpenMapTiles'],
  ['OpenFreeMap', 'https://openfreemap.org/', 'Vector tiles served by OpenFreeMap'],
  ['© Mapterhorn', 'https://mapterhorn.com/attribution', '© Mapterhorn and the original national and global terrain data providers'],
  ['Terrain Tiles', 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md', 'AWS Terrain Tiles (Mapzen): EU-DEM, SRTM, ETOPO1, GMTED2010 and other sources'],
  ['Natural Earth', 'https://www.naturalearthdata.com/', 'Natural Earth (public domain)'],
] as const

const name: ExpressionSpecification = ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']]
const SAT_ONLY = new Set(['sat', 'pnoa'])
const MAP_ONLY = new Set(['land-wood', 'land-grass', 'land-ice', 'water', 'waterway', 'road-casing'])
export const isBaseLayer = (id: string, base: Base) => (base === 'satellite' ? !MAP_ONLY.has(id) : !SAT_ONLY.has(id))
export const modeLayers = [...SAT_ONLY, ...MAP_ONLY]

/** Paint values that differ between the two basemaps. */
export function basePaint(base: Base): [string, string, unknown][] {
  const sat = base === 'satellite'
  const ink = sat ? '#f6f1e7' : '#3b342c'
  const halo = sat ? 'rgba(18,14,10,0.82)' : 'rgba(246,242,234,0.92)'
  const out: [string, string, unknown][] = []
  for (const id of ['place-country', 'place-state', 'place-city', 'place-town', 'place-village', 'peak', 'water-name', 'place-local', 'road-name', 'lake-name']) {
    out.push([id, 'text-color', id === 'water-name' ? (sat ? '#bcd3e0' : '#5f7d8c') : id === 'place-state' ? (sat ? 'rgba(246,241,231,0.72)' : '#7b7166') : ink])
    out.push([id, 'text-halo-color', halo])
  }
  out.push(['background', 'background-color', sat ? '#0c1418' : '#ece6da'])
  out.push(['boundary-country', 'line-color', sat ? 'rgba(255,248,236,0.5)' : '#9a8f82'])
  out.push(['boundary-state', 'line-color', sat ? 'rgba(255,248,236,0.22)' : '#c4b9aa'])
  out.push(['road', 'line-color', sat ? 'rgba(255,240,214,0.32)' : '#fffdf8'])
  // over the orthophoto the photo carries its own shading: the model relief fades so it does not soften it
  out.push(['hills', 'hillshade-exaggeration', sat ? ['interpolate', ['linear'], ['zoom'], 0, 0.12, 8, 0.28, 12, 0.34, 15, 0.16, 17, 0.08] : ['interpolate', ['linear'], ['zoom'], 0, 0.3, 8, 0.5, 13, 0.45]])
  out.push(['hills', 'hillshade-shadow-color', sat ? '#0d0a06' : '#5e5040'])
  out.push(['hills', 'hillshade-highlight-color', sat ? 'rgba(255,248,230,0.35)' : '#fffaf0'])
  return out
}

export function buildStyle(base: Base): StyleSpecification {
  const sat = base === 'satellite'
  const vis = (id: string) => (isBaseLayer(id, base) ? 'visible' : 'none') as 'visible' | 'none'
  const layers: LayerSpecification[] = [
    { id: 'background', type: 'background', paint: { 'background-color': sat ? '#0c1418' : '#ece6da' } },
    {
      id: 'sat',
      type: 'raster',
      source: 'sat',
      layout: { visibility: 'none' },
      paint: { 'raster-saturation': -0.08, 'raster-contrast': 0.06, 'raster-opacity': 0, 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 0, 'raster-resampling': 'linear' },
    },
    // high-definition orthophoto over Spain, above the mosaic and under every burn layer; when IGN does not answer
    // its tiles are simply missing and the mosaic below stays visible
    {
      id: 'pnoa',
      type: 'raster',
      source: 'pnoa',
      minzoom: PNOA_MINZOOM - 0.5,
      layout: { visibility: 'none' },
      paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 0, 'raster-resampling': 'linear' },
    },
    { id: 'land-grass', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['grass', 'farmland']]], layout: { visibility: vis('land-grass') }, paint: { 'fill-color': '#e2e0c6', 'fill-opacity': 0.5, 'fill-antialias': false } },
    { id: 'land-wood', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'wood'], layout: { visibility: vis('land-wood') }, paint: { 'fill-color': '#c9d4b4', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.35, 10, 0.6], 'fill-antialias': false } },
    { id: 'land-ice', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'ice'], layout: { visibility: vis('land-ice') }, paint: { 'fill-color': '#f7f6f1', 'fill-opacity': 0.8 } },
    {
      id: 'hills',
      type: 'hillshade',
      source: 'hs',
      paint: {
        'hillshade-exaggeration': 0.3,
        'hillshade-shadow-color': sat ? '#0d0a06' : '#5e5040',
        'hillshade-highlight-color': sat ? 'rgba(255,248,230,0.35)' : '#fffaf0',
        'hillshade-accent-color': sat ? 'rgba(40,30,20,0.25)' : '#8c7a64',
        'hillshade-illumination-anchor': 'map',
      },
    },
    { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'], layout: { visibility: vis('water') }, paint: { 'fill-color': '#b6cad2' } },
    { id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', minzoom: 8, filter: ['in', ['get', 'class'], ['literal', ['river', 'canal', 'stream']]], layout: { visibility: vis('waterway') }, paint: { 'line-color': '#9db6c0', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.4, 14, 2] } },
    { id: 'boundary-state', type: 'line', source: 'omt', 'source-layer': 'boundary', minzoom: 4, filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': 'rgba(255,248,236,0.22)', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.4, 10, 1], 'line-dasharray': [3, 2] } },
    { id: 'boundary-country', type: 'line', source: 'omt', 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': 'rgba(255,248,236,0.5)', 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 5, 0.9, 10, 1.6] } },
    { id: 'road-casing', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 9, filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]], layout: { visibility: vis('road-casing'), 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#d6ccbc', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.2, 14, 4.5] } },
    { id: 'road', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 8, filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': 'rgba(255,240,214,0.32)', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 14, 2.6] } },
    // fallback when the vector service is unreachable (Natural Earth countries shipped with the atlas)
    { id: 'ne-countries', type: 'line', source: 'ne', layout: { visibility: 'none' }, paint: { 'line-color': 'rgba(255,248,236,0.55)', 'line-width': 0.8 } },
    {
      id: 'water-name',
      type: 'symbol',
      source: 'omt',
      'source-layer': 'water_name',
      filter: ['in', ['get', 'class'], ['literal', ['ocean', 'sea']]],
      layout: { 'text-field': name, 'text-font': ['Noto Sans Italic'], 'text-size': ['interpolate', ['linear'], ['zoom'], 1, 10, 6, 13], 'text-letter-spacing': 0.15, 'text-max-width': 6 },
      paint: { 'text-color': '#bcd3e0', 'text-halo-color': 'rgba(18,14,10,0.6)', 'text-halo-width': 1 },
    },
    ...(['road-name','lake-name','place-local'] as const).map((id):LayerSpecification=>({
      id, type:'symbol', source:'omt',
      'source-layer':id==='road-name'?'transportation_name':id==='lake-name'?'water_name':'place',
      minzoom:id==='road-name'?14:13,
      filter:id==='place-local'?['in',['get','class'],['literal',['neighbourhood','suburb','locality','quarter']]]:['has','name'],
      layout:{
        'text-field':['coalesce',['get','name'], name], 'text-font':['Noto Sans Regular'],'text-size':11,
        'text-padding':5,'symbol-placement':id==='road-name'?'line':'point','symbol-spacing':300,
        'text-rotation-alignment':id==='road-name'?'map':'viewport','text-pitch-alignment':'viewport',
      },
      paint:{'text-color':'#f6f1e7','text-halo-color':'rgba(18,14,10,0.82)','text-halo-width':1.3},
    })),
    {
      id: 'peak',
      type: 'symbol',
      source: 'omt',
      'source-layer': 'mountain_peak',
      minzoom: 10.5,
      filter: ['all', ['has', 'ele'], ['<=', ['get', 'rank'], 4]],
      layout: { 'text-field': ['concat', '▲ ', name, '\n', ['to-string', ['get', 'ele']], ' m'], 'text-font': ['Noto Sans Regular'], 'text-size': 10.5, 'text-anchor': 'top', 'text-offset': [0, 0.3], 'text-line-height': 1.15, 'text-optional': true },
      paint: { 'text-color': '#f6f1e7', 'text-halo-color': 'rgba(18,14,10,0.82)', 'text-halo-width': 1.2 },
    },
    {
      id: 'place-village',
      type: 'symbol',
      source: 'omt',
      'source-layer': 'place',
      minzoom: 11.5,
      filter: ['in', ['get', 'class'], ['literal', ['village', 'hamlet']]],
      layout: { 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10, 14, 12], 'text-max-width': 7, 'text-padding': 8, 'symbol-sort-key': ['get', 'rank'] },
      paint: { 'text-color': '#f6f1e7', 'text-halo-color': 'rgba(18,14,10,0.82)', 'text-halo-width': 1.2 },
    },
    {
      id: 'place-town',
      type: 'symbol',
      source: 'omt',
      'source-layer': 'place',
      minzoom: 7,
      filter: ['==', ['get', 'class'], 'town'],
      layout: { 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 7, 10.5, 12, 13.5], 'text-max-width': 7, 'text-padding': 6, 'symbol-sort-key': ['get', 'rank'] },
      paint: { 'text-color': '#f6f1e7', 'text-halo-color': 'rgba(18,14,10,0.82)', 'text-halo-width': 1.2 },
    },
    {
      id: 'place-city',
      type: 'symbol',
      source: 'omt',
      'source-layer': 'place',
      minzoom: 4,
      filter: ['==', ['get', 'class'], 'city'],
      layout: { 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 4, 11, 8, 14, 12, 17], 'text-max-width': 7, 'symbol-sort-key': ['get', 'rank'] },
      paint: { 'text-color': '#f6f1e7', 'text-halo-color': 'rgba(18,14,10,0.82)', 'text-halo-width': 1.3 },
    },
    {
      id: 'place-state',
      type: 'symbol',
      source: 'omt',
      'source-layer': 'place',
      minzoom: 5,
      maxzoom: 8,
      filter: ['==', ['get', 'class'], 'state'],
      layout: { 'text-field': name, 'text-font': ['Noto Sans Italic'], 'text-size': 11, 'text-transform': 'uppercase', 'text-letter-spacing': 0.12, 'text-max-width': 8 },
      paint: { 'text-color': 'rgba(246,241,231,0.72)', 'text-halo-color': 'rgba(18,14,10,0.6)', 'text-halo-width': 1 },
    },
    {
      id: 'place-country',
      type: 'symbol',
      source: 'omt',
      'source-layer': 'place',
      maxzoom: 8,
      filter: ['==', ['get', 'class'], 'country'],
      layout: { 'text-field': name, 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 1, 9.5, 4, 13, 7, 16], 'text-transform': 'uppercase', 'text-letter-spacing': 0.08, 'text-max-width': 7, 'symbol-sort-key': ['get', 'rank'] },
      paint: { 'text-color': '#f6f1e7', 'text-halo-color': 'rgba(18,14,10,0.82)', 'text-halo-width': 1.2 },
    },
  ]
  return {
    version: 8,
    projection: { type: 'globe' },
    glyphs: OFM + '/fonts/{fontstack}/{range}.pbf',
    sky: {
      'sky-color': '#0b1a2a',
      'horizon-color': '#9fb7c6',
      'fog-color': '#c7d3d8',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.8,
      'fog-ground-blend': 0.85,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 8, 0],
    },
    sources: {
      sat: {
        type: 'raster',
        tiles: [mosaicTemplate],
        tileSize: sharp ? 128 : 256,
        // the cloudless mosaic is 10 m: deeper tiles only enlarge the same pixels
        maxzoom: 14,
      },
      pnoa: {
        type: 'raster',
        tiles: [PNOA_URL],
        tileSize: 512,
        minzoom: PNOA_MINZOOM - 3,
        maxzoom: 19,
        bounds: PNOA_BOUNDS,
      },
      omt: { type: 'vector', url: OFM + '/planet' },
      dem: elevation(18),
      hs: elevation(12),
      ne: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    },
    layers,
  }
}
