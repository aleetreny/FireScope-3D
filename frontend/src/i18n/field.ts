import type { Locale } from '../contracts/atlasV2'

export const translate = (locale: Locale) => (es: string, en: string, pt: string) =>
  locale === 'es' ? es : locale === 'pt' ? pt : en
export const utc = (time: number | string) => {
  if (typeof time === 'string' && /^\d{4}(-\d{2}-\d{2})?$/.test(time)) return time
  const date = new Date(time)
  return Number.isFinite(+date) ? date.toISOString().slice(0, 16).replace('T', ' ') + 'Z' : '—'
}
export const number = (locale: Locale, value?: number | null, digits = 0) =>
  value == null ? '—' : value.toLocaleString(locale, { maximumFractionDigits: digits, useGrouping: true })

export function measurementNumber(locale: Locale, value?: number | null, digits = 0) {
  if (value === 0) return '0'
  const displayed = number(locale, value, digits)
  // Preserve a distinction between a measured zero and a value below display precision.
  return displayed === '-0' || displayed === '0' ? '≈0' : displayed
}

export const hectares = (ha:number,locale:Locale) =>
  ha>0 ? (ha<0.01 ? '<'+number(locale,0.01,2):number(locale,ha,ha<10?2:0))+' ha':'—'
