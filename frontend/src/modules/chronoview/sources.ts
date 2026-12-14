// What each side draws, loaded only when a side asks for it. Reuses the atlas loaders:
// the prepared Sentinel-2 and Landsat pairs (lab, GOFER, EFFIS), the on-demand Sentinel-2 L2A crop with its
// scene classification mask, and the hourly and daily extent painters.
import type { Box, Entry } from '../../atlas/data'
import { effisScene, effisSceneUrl, gofer, goferStudy } from '../../atlas/data'
import { dayCodes } from '../../atlas/capabilities'
import { buildMask, DayPainter, MaskPainter, type Painter } from '../../atlas/map/mask'
import { crop, fetchPhoto } from '../../atlas/sceneLayer'
import { shiftYear, type Moment, type Prepared } from './moments'

export interface Scene {
  id: string
  origin: 'lab' | 'effis' | 'sentinel'
  /** acquisition, ISO 8601 UTC as published by the catalogue */
  observed: string
  /** day precision only (prepared lab and GOFER scenes publish a date) */
  dayOnly: boolean
  platform: string
  source: string
  /** share of usable pixels in this crop (0–1); clouds, shadows and gaps are painted grey */
  usable?: number
  box: Box
  url?: string
  canvas?: HTMLCanvasElement
  link?: string
  item?: string
  /** metres per pixel of the delivered image on this box */
  resolutionM?: number
  /** tile dates of a composite */
  dates?: string[]
  /** catalogue processing time when the catalogue publishes it */
  processed?: string
}
export type Loaded = { status: 'ready'; scene: Scene } | { status: 'absent' | 'range' | 'failed' | 'cancelled' }

const metres = (box: Box, pixels: number) => {
  const [w, s, e, n] = box
  const lat = ((s + n) / 2) * Math.PI / 180
  return (e - w) * 111_319.49 * Math.cos(lat) / Math.max(1, pixels)
}
const platformOf = ({source,item}: Prepared) => {
  const ids=item?.split(' · ')??[]
  const platforms=new Set<string>()
  for(const id of ids){
    const landsat=/^L[CETM]0(\d)_/.exec(id)
    const sentinel=/^S2([ABC])_/.exec(id)
    if(landsat)platforms.add('Landsat '+landsat[1])
    if(sentinel)platforms.add('Sentinel-2'+sentinel[1])
  }
  return [...platforms].join(' / ') || source || item || '—'
}

function decode(url: string, signal: AbortSignal) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const abort = () => { img.src = ''; reject(signal.reason) }
    signal.addEventListener('abort', abort, { once: true })
    img.onload = () => { signal.removeEventListener('abort', abort); resolve(img) }
    img.onerror = () => { signal.removeEventListener('abort', abort); reject(Error('Image unavailable')) }
    img.src = url
  })
}

/** The prepared EFFIS pair, with its own dates and crop. Undefined when none was prepared. */
export async function effisPrepared(entry: Pick<Entry, 'collection' | 'effisId'>, signal: AbortSignal): Promise<Prepared[]> {
  if (entry.collection !== 'effis' || entry.effisId == null) return []
  const scene = await effisScene(entry.effisId, signal)
  if (!scene) return []
  return (['before', 'after'] as const).flatMap(side => {
    const s = scene[side]
    return s ? [{ origin: 'effis' as const, side, date: s.time, usable: s.usableShare, url: effisSceneUrl(entry.effisId!, s.image), box: scene.bbox, item: s.item, source: 'Copernicus Sentinel-2 L2A' }] : []
  })
}

async function prepared(m: Moment, p: Prepared, signal: AbortSignal): Promise<Loaded> {
  const img = await decode(p.url, signal)
  return {
    status: 'ready',
    scene: {
      id: m.id, origin: p.origin, observed: p.date, dayOnly: p.date.length <= 10, platform: platformOf(p),
      source: p.source ?? platformOf(p), usable: p.usable, box: p.box, url: p.url, item: p.item,
      resolutionM: metres(p.box, img.naturalWidth), dates: p.dates,
    },
  }
}

async function sentinel(m: Moment, entry: Entry, frame: Box, signal: AbortSignal): Promise<Loaded> {
  if (!crop(frame)) return { status: 'range' }
  const shift = m.year ? m.year - Number(entry.start.slice(0, 4)) : 0
  const query = shift ? { ...entry, start: shiftYear(entry.start, shift), end: shiftYear(entry.end || entry.start, shift) } : entry
  const photo = await fetchPhoto(query, frame, m.side ?? 'after', signal)
  if (!photo) return { status: 'absent' }
  return {
    status: 'ready',
    scene: {
      id: m.id, origin: 'sentinel', observed: photo.scene.time, dayOnly: false, platform: photo.scene.platform,
      source: 'Copernicus Sentinel-2 L2A · Microsoft Planetary Computer', usable: photo.usable, box: photo.box,
      canvas: photo.canvas, link: photo.scene.url, item: photo.scene.id, resolutionM: metres(photo.box, photo.canvas.width),
    },
  }
}

/** One loader per mounted comparison: both sides share a scene, and the service is asked once. */
export function sceneLoader(entry: Entry, frame: Box) {
  const cache = new Map<string, Promise<Loaded>>()
  let lifetime = new AbortController()
  return {
    load(m: Moment, list: Prepared[]) {
      let job = cache.get(m.id)
      if (!job) {
        const p = list.find(x => m.origin === x.origin && m.side === x.side)
        const life = lifetime.signal
        const signal = AbortSignal.any([life, AbortSignal.timeout(30_000)])
        job = (p ? prepared(m, p, signal) : sentinel(m, entry, frame, signal)).catch((): Loaded => ({ status: life.aborted ? 'cancelled' : 'failed' }))
        cache.set(m.id, job)
        job.then(r => { if (r.status !== 'ready' && cache.get(m.id) === job) cache.delete(m.id) })
      }
      return job
    },
    /** Catalogue processing time, read from the STAC item once the scene is shown. */
    async processed(scene: Scene) {
      if (!scene.link || scene.processed) return scene.processed
      try {
        const r = await fetch(scene.link, { signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(12_000)]) })
        if (!r.ok) return undefined
        const p = (await r.json())?.properties ?? {}
        const v = p['s2:generation_time']
        return typeof v === 'string' && Number.isFinite(Date.parse(v)) ? (scene.processed = v) : undefined
      } catch { return undefined }
    },
    /** Cancel pending work. A later load starts again (a remounted panel reuses the loader). */
    dispose() {
      lifetime.abort()
      lifetime = new AbortController()
      cache.clear()
    },
  }
}

/** A bitmap extent per side for hourly reconstructions and daily chronologies. */
export async function painterFactory(entry: Entry, signal: AbortSignal): Promise<(() => Painter) | undefined> {
  if (entry.collection === 'world' && entry.chronicle) {
    const ch = entry.chronicle
    const codes = dayCodes(ch.d)
    return codes.length >= 2 ? () => new DayPainter(ch.xy, ch.d, codes, entry.lon) : undefined
  }
  if (entry.collection === 'gofer') {
    const rec = entry.gofer ?? (await gofer()).find(r => r.id === entry.id)
    if (!rec) return undefined
    const hourly = await goferStudy(rec, signal)
    const mask = buildMask(hourly.steps, hourly.changes, rec.bbox, rec.width)
    return () => new MaskPainter(mask)
  }
  return undefined
}
