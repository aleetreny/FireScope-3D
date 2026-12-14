import type { Locale } from '../../contracts/atlasV2'

// Fixed English sentences written by the dossier pipeline (pipeline/dossier/model.py)
// and by this module. Spanish, then Portuguese. The exports keep the original text.
const sentences: Record<string, [string, string]> = {
  'No dated observations in this record.': ['Este registro no tiene observaciones con fecha.', 'Este registo não tem observações com data.'],
  'No usable footprint or location.': ['No hay contorno ni ubicación utilizables.', 'Não há contorno nem localização utilizáveis.'],
  'No terrain statistics for this record.': ['La ficha no trae un resumen del relieve.', 'A ficha não traz um resumo do relevo.'],
  'No matched reanalysis series.': ['No hay una serie meteorológica de reanálisis asociada.', 'Não há uma série meteorológica de reanálise associada.'],
  'No usable land-cover samples.': ['No hay muestras utilizables de cubierta del suelo.', 'Não há amostras utilizáveis de ocupação do solo.'],
  'A perimeter alone cannot establish spread.': ['Un contorno por sí solo no muestra cómo avanzó el fuego.', 'Um contorno, por si só, não mostra como o fogo avançou.'],
  'No aligned thermal series supplied.': ['No hay una serie de focos de calor asociada a este incendio.', 'Não há uma série de focos de calor associada a este incêndio.'],
  'No attributable impact measurements.': ['No hay mediciones de daños atribuibles a este incendio.', 'Não há medições de danos atribuíveis a este incêndio.'],
  'No valid reference population cell.': ['No hay una celda de población de referencia válida.', 'Não há uma célula de população de referência válida.'],
  'No attributed response records.': ['No hay registros de medios de extinción asociados.', 'Não há registos de meios de combate associados.'],
  'No longitudinal recovery observations.': ['No hay observaciones repetidas de la recuperación.', 'Não há observações repetidas da recuperação.'],
  'No source documents linked.': ['No hay documentos de la fuente enlazados.', 'Não há documentos da fonte ligados.'],
  'EFFIS mapping timestamps have no published time zone.': ['EFFIS publica las horas de cartografía sin zona horaria.', 'A EFFIS publica as horas de cartografia sem fuso horário.'],
  'Excluded source values are listed under Data quality.': ['Los valores excluidos de la fuente figuran en Calidad de los datos.', 'Os valores excluídos da fonte constam em Qualidade dos dados.'],
  'Source retrieval in progress.': ['Consultando las fuentes.', 'A consultar as fontes.'],
  'Supplementary source unavailable.': ['Falta una fuente complementaria.', 'Falta uma fonte complementar.'],
  'Full case file unavailable.': ['El expediente completo no está disponible.', 'O dossiê completo não está disponível.'],
  'Local observations only.': ['Solo hay observaciones locales.', 'Só há observações locais.'],
  'Reference location, not ignition.': ['Punto de referencia, no el lugar de inicio.', 'Ponto de referência, não o local de início.'],
  '2020 population estimate for the representative point cell, independent of event date.': [
    'Estimación de población de 2020 en la celda del punto de referencia, sin relación con la fecha del incendio.',
    'Estimativa de população de 2020 na célula do ponto de referência, sem relação com a data do incêndio.',
  ],
  'Not people affected.': ['No son personas afectadas.', 'Não são pessoas afetadas.'],
  'Do not add grids.': ['No se suman las rejillas.', 'Não se somam as grelhas.'],
  'Burn date uncertainty across uniquely dated cells.': ['Incertidumbre de la fecha de quema en las celdas con una sola fecha.', 'Incerteza da data de queima nas células com uma só data.'],
  'Retrospective pixel dates, no subdaily progression.': ['Fechas de píxel reconstruidas a posteriori, sin avance dentro del día.', 'Datas de píxel reconstruídas a posteriori, sem progressão dentro do dia.'],
  'Inside the final outline and recorded interval, including low confidence.': [
    'Dentro del contorno final y del intervalo registrado, incluidas las de baja confianza.',
    'Dentro do contorno final e do intervalo registado, incluindo as de baixa confiança.',
  ],
  'Rounded maximum of individual detections.': ['Máximo redondeado de las detecciones individuales.', 'Máximo arredondado das deteções individuais.'],
  'Mapped overlap, not ecological damage.': ['Solape cartografiado, no daño ecológico.', 'Sobreposição cartografada, não dano ecológico.'],
  'Positive areaHa in the same register, country and year, including this record.': [
    'Registros del mismo archivo, país y año con superficie positiva, incluido este.',
    'Registos do mesmo arquivo, país e ano com área positiva, incluindo este.',
  ],
  'Observed quartiles for n ≥ 30.': ['Cuartiles observados si hay al menos 30.', 'Quartis observados se houver pelo menos 30.'],
  'Records can refer to the same event.': ['Varios registros pueden ser el mismo incendio.', 'Vários registos podem ser o mesmo incêndio.'],
  'NASA FIRMS centres within the EFFIS perimeter.': ['Focos de calor de NASA FIRMS dentro del contorno de EFFIS.', 'Focos de calor da NASA FIRMS dentro do contorno da EFFIS.'],
  'Seven preceding calendar days through the last mapping date.': ['Desde siete días antes hasta la fecha del último mapa.', 'Desde sete dias antes até à data do último mapa.'],
  'Fire danger index, not observed behaviour.': ['Índice de peligro, no comportamiento observado del fuego.', 'Índice de perigo, não comportamento observado do fogo.'],
  'EFFIS has no published time zone.': ['EFFIS no publica la zona horaria.', 'A EFFIS não publica o fuso horário.'],
}

/** The text in the reader's language and, when it differs, the source sentence(s) in English. */
export function localize(text: string, locale: Locale): { text: string; original?: string } {
  if (locale === 'en') return { text }
  const parts = text.trim().split(/(?<=\.)\s+/)
  const known = parts.map((s) => sentences[s]?.[locale === 'es' ? 0 : 1])
  if (!known.some(Boolean)) return { text }
  return { text: parts.map((s, i) => known[i] ?? s).join(' '), original: text }
}
