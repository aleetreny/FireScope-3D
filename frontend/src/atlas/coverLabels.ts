import { translate, number } from '../i18n/field'
import { archiveNote } from './archiveNotes'
import { EFFIS_COVER, type Entry } from './data'
import type { Locale } from '../contracts/atlasV2'

/** EFFIS publishes nine classes in this order. Keep titles identical on the map and in the record. */
export function effisNames(locale: Locale) {
  return locale === 'es'
    ? [
        'Bosque de frondosas',
        'Bosque de coníferas',
        'Bosque mixto',
        'Vegetación esclerófila',
        'Matorral y bosque en transición',
        'Otras áreas naturales',
        'Suelo agrícola',
        'Superficies artificiales',
        'Otros usos',
      ]
    : locale === 'pt'
      ? [
          'Floresta de folhosas',
          'Floresta de coníferas',
          'Floresta mista',
          'Vegetação esclerófila',
          'Matos e floresta de transição',
          'Outras áreas naturais',
          'Terrenos agrícolas',
          'Superfícies artificiais',
          'Outras coberturas',
        ]
      : EFFIS_COVER
}

/** The compact register names the dominant CORINE class in lower case.
 * Never infer a missing class (or clamp a percentage) from the narrative. */
export function coverName(label: string, locale: Locale) {
  const index = EFFIS_COVER.findIndex((c) => c.toLowerCase() === label.toLowerCase())
  return index < 0 ? undefined : effisNames(locale)[index]
}

export function recordNote(entry: Entry, locale: Locale, text = entry.notes) {
  if (!text || locale === 'en') return text
  if (!entry.effisLand || text !== entry.notes) return archiveNote(text, locale, (key) => coverName(key, locale))
  const { cover, pct, natura } = entry.effisLand
  if (!entry.ha)
    return locale === 'es'
      ? 'La geometría de origen no permite calcular el área ni dibujar un contorno.'
      : 'A geometria de origem não permite calcular a área nem traçar um contorno.'
  const t = translate(locale)
  const parts = []
  if (entry.ha < 1)
    parts.push(
      t(
        'Área calculada a partir del contorno. La fuente redondeó a cero.',
        'Area from geometry (source rounded to zero).',
        'Área calculada pelo contorno. A fonte arredondou para zero.',
      ),
    )
  if (cover) parts.push((coverName(cover, locale) ?? cover) + ' · ' + number(locale, pct, 1) + '% (CORINE).')
  parts.push(
    natura < 0 || natura > 100
      ? t(
          'La fuente da un valor de Natura 2000 fuera del intervalo de 0 a 100%.',
          'Natura 2000 value outside 0–100% in source.',
          'A fonte indica um valor de Natura 2000 fora do intervalo de 0 a 100%.',
        )
      : 'Natura 2000 · ' + number(locale, natura, 1) + '%.',
  )
  return parts.join(' ')
}

export function qualityLabel(value: string, locale: Locale) {
  const t = translate(locale)
  switch (value.toLowerCase()) {
    case 'high': return t('Alta', value, 'Alta')
    case 'medium': return t('Media', value, 'Média')
    case 'low': return t('Baja', value, 'Baixa')
    default: return value
  }
}
