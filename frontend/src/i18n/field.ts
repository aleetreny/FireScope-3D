import type { Locale } from '../contracts/atlasV2'

export const translate = (locale: Locale) => (es: string, en: string, pt: string) =>
  locale === 'es' ? es : locale === 'pt' ? pt : en
export const utc = (time: number | string) => {
  if (typeof time === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(time)) return time
  const date = new Date(time)
  return Number.isFinite(+date) ? date.toISOString().slice(0, 16).replace('T', ' ') + 'Z' : '—'
}
export const number = (locale: Locale, value?: number | null, digits = 0) =>
  value == null ? '—' : value.toLocaleString(locale, { maximumFractionDigits: digits })
