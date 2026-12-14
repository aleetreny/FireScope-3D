import type {Spectral} from './data'
import {translate} from '../i18n/field.ts'
import type {Locale} from '../contracts/atlasV2'

// The denominator in spectral.py is the last mapped outline. Image footprint
// coverage and the colour composite's cloud estimate use other masks.
export function spectralPair(sp?:Spectral) {
  if(!sp?.dates || sp.dates.length!==2 || !sp.mappedPixels || sp.validPixels==null ||
    !Number.isInteger(sp.validPixels)||!Number.isInteger(sp.mappedPixels) ||
    sp.validPixels<0 || sp.mappedPixels<sp.validPixels)return
  const valid=sp.validPixels, total=sp.mappedPixels
  return {source:sp.source??null,before:sp.dates[0],after:sp.dates[1],valid_pixels:valid,mapped_pixels:total,
    fraction:valid/total, median_dnbr:valid?sp.medianDNBR??null:null,q10:valid?sp.q10??null:null,q90:valid?sp.q90??null:null,
    mask:/sentinel/i.test(sp.source??'')?'SCL 4,5':/landsat/i.test(sp.source??'')?'QA_PIXEL & 191 = 0':null}
}
export function opticalSummary(sp:NonNullable<ReturnType<typeof spectralPair>>,locale:Locale){
  const t=translate(locale)
  const n=(x:number)=>x.toLocaleString(locale,{maximumFractionDigits:2})
  return n(sp.valid_pixels)+' / '+n(sp.mapped_pixels)+t(' píxeles del contorno final son comparables',' pixels in the final outline are comparable',' píxeis do perímetro final são comparáveis')+' ('+n(sp.fraction*100)+' %). '+
    t('La foto puede cubrir todo el mapa. El cálculo exige señal válida en las dos fechas.','A photo can cover the entire map. The calculation requires valid readings on both dates.','A foto pode cobrir todo o mapa. O cálculo exige leituras válidas nas duas datas.')+
    (sp.mask ? ' '+sp.mask+' · NIR, SWIR > 0.' : '')
}
