import type {Spectral, Analysis, Box} from './data'
import {translate} from '../i18n/field.ts'
import type {CaseToolsProps,Locale} from '../contracts/atlasV2'

// The denominator in spectral.py is the last mapped outline. Image footprint
// coverage and the colour composite's cloud estimate use other masks.
export function spectralPair(sp?:Spectral,analysis?:Analysis,box?:Box) {
  if(!sp?.dates || sp.dates.length!==2 || !sp.mappedPixels || sp.validPixels==null ||
    !Number.isInteger(sp.validPixels)||!Number.isInteger(sp.mappedPixels) ||
    sp.validPixels<0 || sp.mappedPixels<sp.validPixels)return
  const valid=sp.validPixels, total=sp.mappedPixels
  return {source:sp.source??null,before:sp.dates[0],after:sp.dates[1],valid_pixels:valid,mapped_pixels:total,
    fraction:valid/total, median_dnbr:valid?sp.medianDNBR??null:null,q10:valid?sp.q10??null:null,q90:valid?sp.q90??null:null,
    mask:/sentinel/i.test(sp.source??'')?'SCL 4,5':/landsat/i.test(sp.source??'')?'QA_PIXEL & 191 = 0':null,
    reflectance:'NIR > 0 AND SWIR > 0 on both dates', grid:'512 x 512, EPSG:4326', bbox:box?JSON.stringify(box):null,
    before_ids:analysis?.image?.date===sp.dates[0]?analysis.image.products?.join(' ')??null:null,
    after_ids:analysis?.after?.date===sp.dates[1]?analysis.after.products?.join(' ')??null:null}
}
// Use the pinned edition, never a private project link or a signed imagery URL.
// PNG code zero is missing. The count can be reproduced without source imagery.
export function opticalRecord(p:CaseToolsProps) {
  const pair=spectralPair(p.spectral,p.analysis,p.context?.bbox)
  if(!pair)return
  return {...pair,case_id:p.entry.id,
    change_png:p.assetUrl('atlas/lab/'+p.entry.id+'/dnbr.png'),
    outline_json:p.entry.file?p.assetUrl('atlas/'+p.entry.file):null,
    rule:'Final outline, cell centres, north up, PNG code > 0 on both-date support',
    png_scale:'Code 0 is missing. Approximate dNBR = (code - 128) / 63.5. Quantiles use original values before rounding.'}
}
export function opticalSummary(sp:NonNullable<ReturnType<typeof spectralPair>>,locale:Locale){
  const t=translate(locale)
  const n=(x:number)=>x.toLocaleString(locale,{maximumFractionDigits:2})
  return n(sp.valid_pixels)+' / '+n(sp.mapped_pixels)+t(' píxeles del contorno final son comparables',' pixels in the final outline are comparable',' píxeis do perímetro final são comparáveis')+' ('+n(sp.fraction*100)+' %). '+
    t('La cobertura se mide por foto. Aquí solo cuentan los píxeles con señal válida en ambas fechas.','Coverage is measured per photo. Only pixels with valid readings on both dates count here.','A cobertura é medida por foto. Aqui só contam píxeis com sinal válido nas duas datas.')+
    (sp.mask ? ' '+sp.mask+' · NIR, SWIR > 0.' : '')+
    ' '+t('Se cuentan celdas de una malla de 512 × 512 ajustada al recorte. El remuestreo no añade detalle.',
       'Counts use a 512 × 512 grid fitted to the crop. Resampling adds no detail.',
       'Contam-se células de uma grelha de 512 × 512 ajustada ao recorte. A reamostragem não aumenta o detalhe.')
}
