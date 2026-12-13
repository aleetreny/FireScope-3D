import type { Entry } from './data'
import type { Locale, RecordMode, SequenceKind, Resource } from '../contracts/atlasV2'
import { evidence } from '../contracts/atlasV2'
import { translate } from '../i18n/field'

type RecordSummary = Pick<Entry, 'lon' | 'lat' | 'steps' | 'collection' | 'burnDays' | 'videoFrames' | 'issues'>
export function dayCodes(days: Uint8Array) {
  return [...new Set(days)].filter((day) => day < 254).sort((a, b) => a - b)
}
export function capabilities(r: RecordSummary): {
  mode: RecordMode
  sequence?: SequenceKind
  count: number
  incomplete: boolean
} {
  const world = r.collection === 'world'
  const count = world ? (r.burnDays ?? 0) : r.steps
  const incomplete = !!r.issues?.some((k) => k === 'outline' || k === 'days')
  if (!Number.isFinite(r.lon) || !Number.isFinite(r.lat) || Math.abs(r.lon) > 180 || Math.abs(r.lat) > 90)
    return { mode: 'unlocated', count: 0, incomplete }
  if (count > 1)
    return {
      mode: 'sequence',
      count,
      incomplete,
      sequence: world ? 'day' : r.collection === 'gofer' ? 'hour' : r.videoFrames ? 'video' : 'map',
    }
  return { mode: r.steps || world || incomplete ? 'perimeter' : 'point', count, incomplete }
}
export function recordLabel(r: RecordSummary, locale: Locale, compact = false) {
  const { mode, count, sequence, incomplete } = capabilities(r)
  const t = translate(locale)
  if (mode === 'unlocated') return t('Solo expediente', 'Record only', 'Só registo')
  if (mode === 'point') return t('Solo ubicación', 'Location only', 'Só localização')
  if (sequence === 'day') return count + t(' días MODIS', ' MODIS burn days', ' dias MODIS')
  if (sequence === 'hour') return count + t(' mapas horarios', ' hourly maps', ' mapas horários')
  if (sequence === 'video') return count + t(' anotaciones de vídeo', ' video annotations', ' anotações de vídeo')
  if (sequence === 'map') return count + t(' mapas fechados', ' dated maps', ' mapas datados')
  if (incomplete) return t('Cartografía parcial', 'Partial mapping', 'Cartografia parcial')
  if (r.collection === 'world' && r.burnDays === undefined) return t('Evento de satélite', 'Satellite event', 'Evento de satélite')
  return compact ? t('Perímetro', 'Perimeter', 'Perímetro') : t('Perímetro cartografiado', 'Mapped perimeter', 'Perímetro cartografado')
}
export function issueLabel(resource: Resource, locale: Locale) {
  const t = translate(locale)
  const labels: Record<Resource, string> = {
    outline: t('perímetro publicado', 'published perimeter', 'perímetro publicado'),
    days: t('cronología MODIS', 'MODIS chronology', 'cronologia MODIS'),
    signals: t('detecciones FIRMS', 'FIRMS detections', 'deteções FIRMS'),
    quality: t('incertidumbre de fechas', 'date uncertainty', 'incerteza das datas'),
    profile: t('perfil EFFIS y detecciones FIRMS', 'EFFIS profile and FIRMS detections', 'perfil EFFIS e deteções FIRMS'),
    scene: t('imágenes Sentinel-2', 'Sentinel-2 images', 'imagens Sentinel-2'),
    context: t('contexto del estudio', 'study context', 'contexto do estudo'),
    analysis: t('análisis', 'analysis', 'análise'),
    spectral: t('cambio espectral', 'spectral change', 'alteração espectral'),
    land: t('usos del suelo', 'land cover', 'ocupação do solo'),
    terrain: t('cumbres', 'summits', 'cumes'),
    imagery: t('imágenes del estudio', 'study imagery', 'imagens do estudo'),
    thermal: t('observaciones térmicas', 'thermal observations', 'observações térmicas'),
    lab: t('índice científico', 'research index', 'índice científico'),
  }
  return labels[resource]
}

// A dated global raster still opens through the selection card. Its year and
// cell provenance need to be resolved before opening the day painter.
export function opensDirectly(r: RecordSummary) {
  const mode = capabilities(r).mode
  return mode === 'unlocated' || (mode === 'sequence' && r.collection !== 'world')
}
export function firmsEvidence(
  rows: readonly (readonly [string, number, ...unknown[]])[] | null | undefined,
  failed = false,
  visible = false,
) {
  if (rows === null) return evidence('absent', 'idle')
  if (!rows) return evidence('unknown', failed ? 'error' : 'pending')
  return evidence(rows.some((row) => row[1] > 0) ? 'available' : 'zero', 'available', visible)
}
