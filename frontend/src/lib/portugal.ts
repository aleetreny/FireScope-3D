/** Same reference orthophoto in the atlas and in the local video scene. */
export const portugalCredit = 'Ortofotos 2025 © Direção-Geral do Território · CC BY 4.0'
export function portugalOrtho(size: number) {
  return (
    'https://cartografia.dgterritorio.gov.pt/wms/ortos2025?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=Ortos2025-RGB&STYLES=&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&FORMAT=image/png&TRANSPARENT=TRUE' +
    '&WIDTH=' +
    size +
    '&HEIGHT=' +
    size
  )
}

export function portugalTile(z: number, x: number, y: number) {
  const edge = 20037508.342789244
  const step = (edge * 2) / 2 ** z
  const w = x * step - edge,
    n = edge - y * step
  return portugalOrtho(1024).replace('{bbox-epsg-3857}', [w, n - step, w + step, n].join(','))
}

/** The metadata of the frozen edition describes the former imagery service. */
export function sceneCredits(source: string[] = [], ortho: boolean, archive: boolean) {
  if (!source.some((s) => s.includes('Esri World Imagery'))) return source
  return [
    ...source.filter((s) => !s.includes('Esri World Imagery')),
    'Sentinel-2 cloudless 2016 © EOX · CC BY 4.0',
    ...(ortho ? [portugalCredit] : []),
    ...(archive ? ['Archived elevation · coarser terrain'] : []),
  ]
}
