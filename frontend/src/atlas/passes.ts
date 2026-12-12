// EFFIS association keys are record IDs, not fire identities. One minute can
// contain several observations. Never order pixels within that minute as a front.
import type { Hotspot } from './map/engine'
import type { EffisProfile } from './data'

export const PASS_EDITION = '003107ed6e0b59d941564890e8ec6b1dc7e1c7165003fb394c09c4a8e1ae30fe'
const platforms = { N: 'VIIRS S-NPP', N20: 'VIIRS NOAA-20', Aqua: 'MODIS Aqua', Terra: 'MODIS Terra' }
export type ThermalMinute = {
  utc: string
  pixels: Hotspot[]
  low: number
  shared: number
  prior: boolean
  maxMW: number
}
type Pixel = [number, number, number, number, keyof typeof platforms, number]

export function thermalMinutes(raw: unknown, profile: EffisProfile): ThermalMinute[] {
  if (!Array.isArray(raw) || !raw.length || !profile.firms?.length) throw Error('Missing satellite observations')
  const remaining = new Map(profile.firms.map(r => [r[0], r[1]]))
  const result: ThermalMinute[] = []
  let last = -1
  for (const item of raw) {
    if (!Array.isArray(item) || item.length !== 6) throw Error('Invalid pixel record')
    const [minute, lon, lat, frp, platform, flags] = item as Pixel
    if (!Number.isSafeInteger(minute) || minute < last || !Number.isFinite(lon) || Math.abs(lon) > 180 ||
        !Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(frp) || frp < 0 ||
        !Object.prototype.hasOwnProperty.call(platforms, platform) || !Number.isInteger(flags) || flags < 0 || flags > 7)
      throw Error('Invalid satellite observation')
    const time = new Date(minute * 60000).toISOString()
    const day = time.slice(0, 10)
    const left = remaining.get(day)
    if (!left) throw Error('Unexpected acquisition date or count')
    remaining.set(day, left - 1)
    const prior = !!(flags & 4)
    if (minute !== last) result.push({ utc: time, pixels: [], low: 0, shared: 0, prior, maxMW: 0 })
    const group = result[result.length - 1]
    if (prior !== group.prior) throw Error('Mixed phases within one UTC minute')
    const low = !!(flags & 1), shared = !!(flags & 2)
    if (low) group.low++
    if (shared) group.shared++
    group.maxMW = Math.max(group.maxMW, frp)
    group.pixels.push({ time, lon, lat, frp, h: 0,
      sensor: platforms[platform] + (low ? ' · low confidence' : '') + (shared ? ' · shared' : '') })
    last = minute
  }
  if ([...remaining.values()].some(n => n !== 0)) throw Error('Incomplete observation times')
  return result
}
