// Display language and units for the record panel. Never used to build exports.
import { createContext, useContext } from 'react'
import type { Locale } from '../contracts/atlasV2'
import { translate } from '../i18n/field'
import { area } from './data'
import { num } from './caseFormat'

export const PanelLanguage = createContext<Locale>('en')
export function usePanelText() {
  const locale = useContext(PanelLanguage)
  return {
    locale,
    t: translate(locale),
    num: (value: number | null | undefined, digits = 0) => num(value, digits, locale),
    n: (value: number) => num(value, 0, locale),
    area: (value: number) => area(value, locale),
  }
}
