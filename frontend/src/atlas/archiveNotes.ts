import type { Locale } from '../contracts/atlasV2'

// Fixed clauses emitted by the archive writers. Never derive a field, filter
// or scientific decision from prose. Unknown clauses, codes and values pass
// through verbatim. The entry and its exports keep the original strings.
type Pair = readonly [es: string, pt: string]
const clauses = new Map<string, Pair>([
  ['Simplified source perimeter.', ['Contorno simplificado.', 'Contorno simplificado.']],
  ['Small components and holes may be omitted.', ['Pueden faltar zonas pequeñas y huecos.', 'Podem faltar zonas pequenas e lacunas.']],
  ['Each hour is an estimate of the mapped extent, not a ground survey; cells can leave the extent when the reconstruction revises it.', ['La estimación horaria puede excluir zonas de mapas anteriores al revisar los datos. Es una estimación por satélite.', 'A estimativa horária pode excluir zonas dos mapas anteriores após revisão. É uma estimativa por satélite.']],
  ['Full 3D reconstruction from open satellite data: hourly arrival times, satellite detections, fire power and dated EMS perimeters.', ['Reconstrucción 3D con estimaciones horarias, detecciones por satélite, potencia radiativa y perímetros fechados de EMS.', 'Reconstrução 3D com estimativas horárias, deteções por satélite, potência radiativa e perímetros datados do EMS.']],
  ['Prescribed burn filmed by a drone for 15 minutes.', ['Quema controlada grabada por un dron durante 15 minutos.', 'Queima controlada filmada por um drone durante 15 minutos.']],
  ['The replay segments flames and burned ground frame by frame.', ['La reproducción identifica llamas y suelo quemado en cada fotograma.', 'A reprodução identifica chamas e solo ardido em cada fotograma.']],
  ['Position unavailable in source record.', ['La fuente no indica una posición válida.', 'A fonte não indica uma posição válida.']],
  ['Point record without perimeter geometry in source.', ['La fuente indica un punto, sin contorno.', 'A fonte indica um ponto, sem contorno.']],
  ['Perimeter unavailable in this view.', ['Esta vista no tiene contorno.', 'Esta vista não tem contorno.']],
  ['Marker indicates the mapped area, which may include several fires.', ['La zona cartografiada puede incluir varios incendios.', 'A zona cartografada pode incluir vários incêndios.']],
  ['Source end date is later than this edition and remains unconfirmed.', ['La fecha final es posterior a esta edición y está sin confirmar.', 'A data final é posterior a esta edição e aguarda confirmação.']],
  ['Source dates span more than two years and need review.', ['Entre las fechas de la fuente hay más de dos años. Conviene revisarlas.', 'As datas da fonte distam mais de dois anos e precisam de revisão.']],
  ['12-hour VIIRS NRT snapshot (NASA FEDS).', ['Observación de 12 h de VIIRS casi en tiempo real (NASA FEDS).', 'Observação de 12 h do VIIRS quase em tempo real (NASA FEDS).']],
  ['Incident management point record (ICS-209-PLUS; no perimeter geometry in source).', ['Parte de intervención ICS-209-PLUS.', 'Relatório de intervenção ICS-209-PLUS.']],
  ['Satellite-derived event.', ['Incendio identificado por satélite.', 'Incêndio identificado por satélite.']],
  ['Country estimated from a representative point.', ['País estimado a partir de un punto representativo.', 'País estimado a partir de um ponto representativo.']],
  ['Simplified exterior rings may omit islands and holes.', ['El contorno simplificado puede omitir islas y huecos.', 'O contorno simplificado pode omitir ilhas e lacunas.']],
  ['Point only.', ['Solo se muestra un punto.', 'Só se mostra um ponto.']],
  ['The full perimeter is in the annual source file.', ['El contorno completo está en el archivo anual.', 'O contorno completo está no ficheiro anual.']],
  ['Area calculated from geometry (source rounds to 0 ha).', ['Área calculada a partir del contorno. La fuente redondea a 0 ha.', 'Área calculada pelo contorno. A fonte arredonda para 0 ha.']],
  ['Detection to extinction.', ['Desde la detección hasta la extinción.', 'Da deteção à extinção.']],
  ['Rounded to 0.01° for regional context only.', ['Coordenadas redondeadas a 0,01°. Solo permiten situar la zona.', 'Coordenadas arredondadas a 0,01°. Apenas situam a zona.']],
  ['Do not sum areas.', ['No sumes las superficies.', 'Não some as áreas.']],
  ['Only one burned-area map has a known time.', ['Solo se conoce la hora de un mapa de área quemada.', 'Só se conhece a hora de um mapa de área ardida.']],
  ['Mapped area decreases between observations.', ['El área cartografiada disminuye entre observaciones.', 'A área cartografada diminui entre observações.']],
  ['The original outlines are retained.', ['Se conservan los contornos originales.', 'Mantêm-se os contornos originais.']],
  ['Invalid polygon topology was repaired.', ['Se corrigió la geometría del contorno.', 'Corrigiu-se a geometria do contorno.']],
  ['An ICNF perimeter overlaps spatially.', ['Un perímetro del ICNF se solapa con esta zona.', 'Um perímetro do ICNF sobrepõe-se a esta zona.']],
  ['The incident identifier is missing or disagrees.', ['Falta el código del incendio o no coincide.', 'O código do incêndio falta ou não coincide.']],
  ['The records have different incident IDs.', ['Los códigos de incendio son distintos.', 'Os códigos de incêndio são diferentes.']],
  ['Avoid merging the records.', ['Mantén los registros separados.', 'Mantenha os registos separados.']],
  ['Several fires in a fixed study window.', ['Varios incendios en una misma zona de estudio.', 'Vários incêndios na mesma área de estudo.']],
  ['The area varies with image coverage.', ['El área varía según la cobertura de las imágenes.', 'A área varia com a cobertura das imagens.']],
  ['Delivery is the timestamp of this map version.', ['La entrega corresponde a esta versión del mapa.', 'A entrega corresponde a esta versão do mapa.']],
  ['Earlier versions may have existed.', ['Puede haber versiones anteriores.', 'Pode haver versões anteriores.']],
  ['Hourly extent reconstructed from geostationary GOES-16/17 fire detections (GOFER-Combined).', ['GOFER-Combined estima el área por hora a partir de detecciones de GOES-16 y GOES-17.', 'O GOFER-Combined estima a área por hora a partir de deteções de GOES-16 e GOES-17.']],
])

const forms: readonly [RegExp, ...Pair][] = [
  [/^ICNF layer (.+)\.$/, 'Capa del ICNF $1.', 'Camada do ICNF $1.'],
  [/^Mapping method: (.+)\.$/, 'Método de cartografía · $1.', 'Método de cartografia · $1.'],
  [/^Custodian: (.+)\.$/, 'Organismo responsable · $1.', 'Entidade responsável · $1.'],
  [/^(?:Reported cause|Cause): (.+)\.$/, 'Causa indicada · $1.', 'Causa indicada · $1.'],
  [/^Assessment: (.+)\.$/, 'Evaluación · $1.', 'Avaliação · $1.'],
  [/^End basis: (.+)\.$/, 'Criterio de cierre · $1.', 'Critério de encerramento · $1.'],
  [/^Delivered (.+)\.$/, 'Entrega · $1.', 'Entrega · $1.'],
  [/^(\d+) active pixels\.$/, '$1 píxeles activos.', '$1 píxeis ativos.'],
  [/^Mean FRP ([\d.]+) MW\.$/, 'Potencia radiativa media · $1 MW.', 'Potência radiativa média · $1 MW.'],
  [/^(\d+) SIT-209 reports\.$/, '$1 partes SIT-209.', '$1 relatórios SIT-209.'],
  [/^Peak personnel ([\d,]+)\.$/, 'Máximo de efectivos · $1.', 'Máximo de operacionais · $1.'],
  [/^Natura 2000 overlap ([\d.]+)%\.$/, 'Superficie en Natura 2000 · $1%.', 'Área em Natura 2000 · $1%.'],
  [/^Mapped boundary length ([\d,]+) m\.$/, 'Longitud del perímetro · $1 m.', 'Comprimento do perímetro · $1 m.'],
  [/^Part (\d+)\.$/, 'Parte $1.', 'Relatório $1.'],
  [/^Total area includes ([\d,.]+) ha wooded and ([\d,.]+) ha non-forest\.$/, 'Incluye $1 ha arboladas y $2 ha no forestales.', 'Inclui $1 ha arborizadas e $2 ha não florestais.'],
  [/^EGIF cause category (.+)\.$/, 'Causa según EGIF · $1.', 'Causa segundo o EGIF · $1.'],
  [/^The timeline excludes ([\d,.]+) ha with unknown timing\.$/, 'Se excluyen de la cronología $1 ha sin fecha.', 'A cronologia exclui $1 ha sem data.'],
  [/^ICNF candidate (.+) · footprint IoU ([\d.]+)\.$/, 'Posible coincidencia ICNF · $1 · solapamiento (IoU) $2.', 'Possível correspondência ICNF · $1 · sobreposição (IoU) $2.'],
]

export function archiveNote(original: string, locale: Locale, coverName?: (label: string) => string | undefined) {
  if (locale === 'en') return original
  const i = locale === 'es' ? 0 : 1
  return original.split(/(?<=\.) /).map((part) => {
    const exact = clauses.get(part)
    if (exact) return exact[i]
    const land = /^Largest CORINE class is (.+) \(([\d.]+)%\)\.$/.exec(part)
    if (land) return (coverName?.(land[1]) ?? land[1]) + ' · ' + land[2].replace('.', ',') + '% (CORINE).'
    for (const [pattern, es, pt] of forms)
      if (pattern.test(part)) {
        const label = part.replace(pattern, i === 0 ? es : pt)
        // Source lengths and counts use commas for thousands. A comma
        // denotes a decimal in both target languages.
        return label.replace(/\b(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?= (?:m|ha|MW)\b|%|\.$)/g,
          (_, whole: string, dec?: string) => whole.replace(/,/g, ' ') + (dec?.replace('.', ',') ?? ''))
      }
    return part
  }).join(' ')
}
