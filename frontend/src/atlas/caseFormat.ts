import type { Locale } from '../contracts/atlasV2'
import { translate } from '../i18n/field'
import { area, when, type Context } from './data'
import type { Data } from './caseData'
import { capabilities } from './capabilities'
const H = 3600000

/** Map timing, labels and source measurements common to the case and its charts. */
const weatherFields = ['temperature_2m', 'relative_humidity_2m', 'wind_speed_10m', 'wind_direction_10m', 'precipitation']
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const pad2 = (v: number) => String(v).padStart(2, '0')
const calendarLabels = {
  es: new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
  pt: new Intl.DateTimeFormat('pt', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
}
export const day = (ms: number, locale: Locale = 'en') => {
  if (locale !== 'en') return calendarLabels[locale].format(ms)
  const d = new Date(ms)
  return MON[d.getUTCMonth()] + ' ' + d.getUTCDate()
}
export const hm = (ms: number) => {
  const d = new Date(ms)
  return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
}
export const stamp = (ms: number) => day(ms) + ' ' + hm(ms)
/** A step time as the source states it: burn days have no time of day. */
export const shortSeries = (d: Data) => d.dated && d.end - d.start < H
export const droneFrames = (d: Data) => capabilities(d.entry).sequence === 'video'
export const seconds = (ms: number) => ':' + pad2(new Date(ms).getUTCSeconds())
export const when2 = (d: Data, ms: number, locale: Locale = 'en') =>
  day(ms, locale) + (d.unit === 'day' ? '' : ' ' + hm(ms) + (shortSeries(d) ? seconds(ms) : ''))
export const utc = (d: Data) => (d.unit === 'day' ? '' : ' UTC')
export const unitName = (d: Data, locale: Locale) => {
  const t = translate(locale)
  return { map: t('Mapa', 'Map', 'Mapa'), hour: t('Hora', 'Hour', 'Hora'), day: t('Día', 'Day', 'Dia') }[d.unit]
}
// Capture numbers remain stable when a late product changes its delivery rank.
export const mapNumber = (data: Data, k: number) => (data.order?.[k] ?? k) + 1
export const extentWord = (d: Data) => (d.unit === 'map' ? 'map' : d.unit === 'hour' ? 'extent' : 'burn day')
/** Approximate areas (cell shares of the recorded area) say so. */
export const areaOf = (d: Data, ha: number) => (d.approx ? '≈ ' : '') + area(ha)
/** '2022-08-02' → '2 Aug 2022' */
export const dmy = (d: string) => Number(d.slice(8, 10)) + ' ' + MON[Number(d.slice(5, 7)) - 1] + ' ' + d.slice(0, 4)
export const num = (v: number | null | undefined, digits = 0, locale: Locale = 'en') =>
  v == null || !Number.isFinite(v)
    ? '—'
    : v.toLocaleString(locale, { useGrouping: true, maximumFractionDigits: digits, minimumFractionDigits: digits })
export const tickHours = (h: number) =>
  h <= 8 ? 1 : h <= 30 ? 6 : h <= 24 * 6 ? 24 : h <= 24 * 24 ? 48 : h <= 24 * 60 ? 24 * 7 : 24 * 30
/** Elapsed time between observations is not the number of calendar dates. */
export function duration(h: number, locale: Locale = 'en') {
  if (h < 1 / 60) return Math.round(h * 3600) + ' s'
  if (h < 1) return Math.round(h * 60) + ' min'
  if (h < 48) return num(h, h < 10 ? 1 : 0, locale) + ' h'
  return num(h / 24, 1, locale) + translate(locale)(' días', ' days', ' dias')
}

/** First and last distinct cell dates are inclusive, even across a year boundary. */
export function dayWindow(times: number[], locale: Locale) {
  const count = times.length
  const span = Math.floor(times[count - 1] / (24 * H)) - Math.floor(times[0] / (24 * H)) + 1
  const t = translate(locale)
  return (
    count + t(' de ', ' of ', ' de ') + span + t(' días con celdas fechadas', ' days with dated cells', ' dias com células datadas')
  )
}

export function seriesRange(start: number, end: number, locale: Locale) {
  const first = new Date(start).getUTCFullYear()
  const last = new Date(end).getUTCFullYear()
  return day(start, locale) + (first !== last ? ' ' + first : '') + ' – ' + day(end, locale) + ' ' + last
}

export function weatherAt(ctx: Context | undefined, t: number) {
  const w = ctx?.weather
  if (!w?.rows?.length) return null
  const f = w.fields ?? weatherFields
  const i = Math.floor((t - Date.parse(w.start)) / H)
  if (i < 0 || i >= w.rows.length) return null
  const r = w.rows[i]
  const at = (name: string) => {
    const j = f.indexOf(name)
    return j >= 0 ? (r[j] ?? null) : null
  }
  return {
    time: Date.parse(w.start) + i * H,
    temp: at('temperature_2m'),
    rh: at('relative_humidity_2m'),
    wind: at('wind_speed_10m'),
    dir: at('wind_direction_10m'),
    rain: at('precipitation'),
  }
}
export function weatherSeries(ctx: Context | undefined, field: string) {
  const w = ctx?.weather
  if (!w?.rows?.length) return []
  const f = w.fields ?? weatherFields
  const j = f.indexOf(field)
  if (j < 0) return []
  const t0 = Date.parse(w.start)
  return w.rows.map((r, i) => ({ t: t0 + i * H, v: r[j] ?? null }))
}

/** Signed difference of consecutive published areas on the active axis.
 * A daily cell has no acquisition hour. Coincident maps have a delta but no rate. */
export function interval(data: Data, i: number) {
  if (!i) return null
  const delta = data.steps[i].ha - data.steps[i - 1].ha
  const gap = (data.times[i] - data.times[i - 1]) / (data.unit === 'day' ? H * 24 : H)
  return { delta, gap, rate: gap > 0 ? delta / gap : null }
}

/** '2025-09-10 12:27:00' → '10 Sep 2025 · 12:27' (as published, no time zone) */
// Preserve EFFIS midnight source stamps in the detailed record. They may be date-only.
export const isMidnight = (t: string) => t.length === 10 || /^[T ]00:00(?::00(?:\.0+)?)?Z?$/.test(t.slice(10))
export const published = (t: string | null, brief = false, locale = 'en') => (t ? (locale === 'en' ? dmy(t) : when(t.slice(0,10),locale)) + (t.length > 10 && !(brief && isMidnight(t)) ? ' · ' + t.slice(11, 16) : '') : '—')

export const powerWindow = (hours: number) => hours > 72 ? 6 : hours > 24 ? 3 : 1
