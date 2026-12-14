import {opticalSummary} from '../../atlas/spectralPair'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { sketch } from './sketch'
import type { Snapshot } from './records'
import { translate, utc, number } from '../../i18n/field'

async function report(data: Snapshot) {
  const doc = await PDFDocument.create()
  doc.setTitle('Fireline Atlas · ' + data.title)
  const t = translate(data.locale)
  const face = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const sea = rgb(0.08, 0.34, 0.34),
    ink = rgb(0.17, 0.15, 0.12),
    red = rgb(0.75, 0.24, 0.12)
  const heading = t('Informe de campo', 'Field report', 'Relatório de campo')
  const paper = () => {
    const page = doc.addPage([595, 842])
    page.drawText('FIRELINE ATLAS    /    ' + heading, { x: 40, y: 795, size: 12, font: bold, color: sea })
    page.drawText(data.id + '    /    ' + doc.getPageCount(), { x: 40, y: 30, size: 9, font: face, color: sea })
    page.drawLine({ start: { x: 40, y: 780 }, end: { x: 555, y: 780 }, color: sea, thickness: 1 })
    return page
  }
  let page = paper(),
    y = 753
  const room = (height: number) => {
    if (y - height < 45) {
      page = paper()
      y = 753
    }
  }
  const text = async (value: string, size = 11, strong = false) => {
    const font = strong ? bold : face
    for (const paragraph of value.split(/\r?\n/)) {
      let line = ''
      const flush = async () => {
        room(size + 6)
        try {
          font.encodeText(line)
          page.drawText(line, { x: 40, y, size, font, color: strong ? sea : ink })
        } catch {
          // Preserve local notes and place names outside the standard PDF Latin repertoire.
          const canvas = new OffscreenCanvas(1545, Math.ceil(size * 4.5))
          const g = canvas.getContext('2d')!
          g.font = 3 * size + 'px sans-serif'
          g.fillText(line, 0, 3 * size, 1545)
          const img = await doc.embedPng(await (await canvas.convertToBlob()).arrayBuffer())
          page.drawImage(img, { x: 40, y: y - size / 2, width: 515, height: canvas.height / 3 })
        }
        y -= size + 6
        line = ''
      }
      const fits = (next: string) => {
        try {
          return font.widthOfTextAtSize(next, size) <= 512
        } catch {
          return Array.from(next).length * size <= 512
        }
      }
      // Keep words, decimal numbers and grid dimensions whole. Only split
      // individual characters for a token wider than the printable page.
      for (const token of paragraph.match(/\s*(?:\d+ × \d+|\S+)/gu) ?? []) {
        if (fits(line + token)) {
          line += token
          continue
        }
        if (line) await flush()
        const word = token.trimStart()
        if (fits(word)) line = word
        else for (const char of word) {
          if (!fits(line + char)) await flush()
          line += char
        }
      }
      await flush()
    }
  }
  const { rows, features } = data
  const ref = features[0].geometry as GeoJSON.Point
  const last = rows[rows.length - 1]
  await text(data.title, 21, true)
  await text(
    [data.asOf ? utc(data.asOf) : '—', 'WGS 84', ref.coordinates.map((v) => v.toFixed(5)).join(', ')].join('   /   '),
  )
  await text(data.source, 11, true)
  if (last) {
    await text(
      t('Último mapa', 'Latest map', 'Último mapa') +
        '   ' +
        utc(last.time_utc ?? '') +
        '   /   ' +
        number(data.locale, last.area_ha, 2) +
        ' ha',
      14,
      true,
    )
    await text(t('Fuente del mapa', 'Map source', 'Fonte do mapa') + '   ' + last.source + '   ' + (last.quality ?? ''))
  }
  if(data.pair){
    const pair = data.pair
    room(96)
    await text([pair.source,pair.before,pair.after].join('   /   '),11,true)
    await text(opticalSummary(pair,data.locale),10)
    if(pair.median_dnbr!=null)await text('dNBR P10 / P50 / P90    '+[pair.q10,pair.median_dnbr,pair.q90].map(v=>v==null?'—':number(data.locale,v,4)).join('   /   '),10)
  }
  const map = await sketch(features)
  if (map) {
    room(197)
    await text(
      t('Contorno cartografiado · norte arriba', 'Mapped outline · north up', 'Contorno cartografado · norte para cima') +
        '     WGS 84   ' +
        map.bounds,
      9,
      true,
    )
    page.drawImage(await doc.embedPng(map.bytes), { x: 40, y: y - 165, width: 500, height: 170 })
    y -= 184
  }
  if (rows.length > 1) {
    room(140)
    await text(t('Área por mapa · ha', 'Area per map · ha', 'Área por mapa · ha'), 12, true)
    const max = rows.reduce((m, r) => Math.max(m, r.area_ha), 0)
    const byDelivery = data.clock==='delivery' && rows.every(row=>!!row.delivered_utc)
    const stamp = (row:typeof last) => (byDelivery ? row.delivered_utc : row.time_utc)!
    const left = Date.parse(stamp(rows[0])), span = Date.parse(stamp(last)) - left
    rows.forEach((r, i) => {
      const x = 42 + 509 * (span > 0 ? (Date.parse(stamp(r)) - left) / span : i / (rows.length - 1))
      const high = y - 85 + (80 * r.area_ha) / (max || 1)
      page.drawLine({ start: { x, y: y - 85 }, end: { x, y: high }, thickness: 2, color: sea })
      page.drawCircle({ x, y: high, size: 2, color: red })
    })
    y -= 102
    await text(
      (byDelivery?t('Entrega','Delivery','Entrega'):t('Captura','Capture','Captura'))+'    '+utc(stamp(rows[0])) +
        '       /       ' +
        utc(stamp(last)) +
        '       /       ' +
        number(data.locale, max, 2) +
        ' ha max.',
      9,
    )
  }
  await text(
    t(
      'Los mapas no miden la llegada del fuego. La cobertura y las revisiones pueden cambiar entre pasos.',
      'Maps do not measure fire arrival. Coverage and revisions can vary between steps.',
      'Os mapas não medem a chegada do fogo. A cobertura e as revisões podem variar entre passos.',
    ),
  )
  await text(data.credit ?? '—', 9)
  for (const { geometry, properties: r } of features) {
    if (r.kind === 'note' && geometry.type === 'Point') {
      await text(
        t('Nota', 'Note', 'Nota') +
          '   ' +
          utc(r.time_utc ?? '') +
          '   /   ' +
          geometry.coordinates.map((n) => n.toFixed(5)).join(', '),
        10,
        true,
      )
      await text(r.detail ?? '')
    }
  }
  if (rows.length) {
    y -= 10
    room(35)
    await text(t('Secuencia observada', 'Observed sequence', 'Sequência observada'), 13, true)
    for (const r of rows)
      await text(
        [r.step, utc(r.time_utc ?? ''), number(data.locale, r.area_ha, 2) + ' ha', r.source, r.quality]
          .filter(Boolean)
          .join('    /    '),
        10,
      )
  }
  return (await doc.save()).slice().buffer
}
self.onmessage = async ({ data }: { data: Snapshot }) => {
  try {
    self.postMessage({ bytes: await report(data) })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
