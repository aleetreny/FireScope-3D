import type { Answer, CaseToolsProps, Locale, SourceRef } from '../../contracts/atlasV2'

type Input = Partial<Pick<CaseToolsProps,'clockMs'|'clockBasis'|'knownSteps'>> & Pick<CaseToolsProps, 'entry' | 'steps' | 'step' | 'locale' | 'analysis' | 'profile' | 'context' | 'spectral'>
export type Finding = Answer & { index: number; time: string }
type Point = Answer['points'][number]
export const words = (l: Locale) => (es: string, en: string, pt: string) => (l === 'es' ? es : l === 'en' ? en : pt)
export const format = (l: Locale, n: number) => n.toLocaleString(l, { maximumSignificantDigits: 7 })
const hours = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 3600000
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
const dated = (time: string) => /^\d{4}-\d\d-\d\d(?:T|$)/.test(time) && Number.isFinite(Date.parse(time))
const intents = {
  frp: /\b(frp|potencia|radiative power)\b/,
  counts: /\b(hotspots?|focos?|detecc\w*|detecoes|detections?|firms)\b/,
  delay: /\b(retard\w*|demor\w*|retras\w*|delay\w*|latenc\w*|delivery|entrega\w*)\b/,
  humidity: /\b(humedad|humidade|umidade|humidity)\b/,
  wind: /\b(viento|wind|vento)\b/,
  temp: /\b(temperatur\w*|temp)\b/,
  perimeter: /\b(perimetr\w*|perimeter)\b/,
  relief: /\b(relieve|desnivel|relief|elevation range|relevo|desnivelamento)\b/,
  dnbr: /\b(dnbr|severidad|severity|severidade)\b/,
  natura: /\bnatura\b/,
  rate: /\b(ritmo|rate|tasa|taxa|rapido|fastest|speed|velocidad|velocidade|por hora|per hour|ha h)\b/,
  delta:
    /\b(crec\w*|cresc\w*|aument\w*|growth|grew|grow\w*|gano|ganancia|cambio|mudou|change\w*|diferenca|difference|diferencia|salto|jump)\b/,
  span: /\b(intervalo|elapsed|between maps|entre mapas|duracion de la serie|series span|duracao da serie)\b/,
  area: /\b(area|superficie|extension|extent|hect\w*|ha|ardio|ardeu|quemo|quemad\w*|ardieron|burn|burned|burnt)\b/,
}
type Intent = keyof typeof intents
const parse = (q: string) => {
  const s = q
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  if (
    /\b(smoke|humo|fumo|flames?|llamas?|chamas?|why|cause\w*|causa\w*|por que|because|prever|forecast\w*|predict\w*|tomorrow|manana|amanha|will|sera|evacu\w*|muert\w*|death\w*|mortes|destroy\w*|houses|casas|media|mean|average|promedio|minim\w*|lowest|direction|direccion|direcao|gust\w*|racha\w*|contain\w*|extingu\w*|compare|comparar|versus|vs|rain|lluvia|chuva|viento medio|medio|median|mediana|last year|yesterday|ayer|ontem|population|poblacion|populacao|afectad\w*|forestal|acres|km2|percent\w*|porcentaje|porcentagem|house\w*|victim\w*|victima\w*|every|cada|future|futuro)\b/.test(
      s,
    )
  )
    return
  if (/%/.test(q) || /\b(front|frente|avance|avanco|spread)\b/.test(s)) return
  const matches = (Object.keys(intents) as Intent[]).filter((key) => intents[key].test(s))
  const categories = matches.filter((k) => !['area', 'delta', 'rate', 'span'].includes(k))
  if (categories.length > 1 && !categories.every((k) => k === 'counts' || k === 'frp')) return
  if (categories.length && matches.includes('delta')) return
  const intent = matches[0]
  if (!intent || (matches.includes('rate') && categories.length && intent !== 'wind')) return
  if (matches.includes('area') && categories.length && intent !== 'natura') return
  const steps = Array.from(s.matchAll(/\b(?:paso|mapa|step|map|passo) (\d+)\b/g), (m) => Number(m[1]) - 1)
  const dates = q.match(/\d{4}-\d{2}-\d{2}(?:T\d\d:\d\d(?::\d\d)?Z)?/gi) ?? []
  if (
    /\d/.test(
      s
        .replace(/natura 2000/g, '')
        .replace(/(?:paso|mapa|step|map|passo) \d+/g, '')
        .replace(/\d{4} \d\d \d\d(?:t\d\d \d\d(?: \d\d)?z)?/g, ''),
    )
  )
    return
  return {
    intent,
    steps,
    dates,
    peak: /\b(maxim\w*|pico|mayor|maior|mas|mais|peak|highest|biggest|fastest|largest|most|strongest)\b/.test(s),
    here: /\b(ahora|aqui|actual|current|now|this step|this map|este paso|este mapa|agora|neste passo|neste mapa|atual)\b/.test(s),
    first: /\b(first|primer\w*|primeir\w*|inicial|initial)\b/.test(s),
  }
}

export function answer(input: Input, question: string): Finding | null {
  const query = parse(question)
  if (!query) return null
  // Analyse only the delivered subset. Keep capture indices in answers and
  // links, even when the sequence arrived out of order.
  const limited=!!input.knownSteps&&input.steps.length>1&&input.knownSteps.length<input.steps.length
  const indexes=limited?input.knownSteps!.slice().sort((a,b)=>a-b):undefined
  const steps=indexes?indexes.map(i=>input.steps[i]):input.steps
  if(limited&&!steps.length)return null
  const sourceIndex=(i:number)=>indexes?.[i]??i
  const localIndex=(i:number)=>indexes?indexes.indexOf(i):i
  const { entry: e, locale: l, context, analysis, profile, spectral } = input
  const t = words(l),
    f = (n: number) => format(l, n)
  const { intent: k, here, peak, first } = query
  const last = steps.length - 1
  if(limited && (k==='dnbr'||k==='natura'))return null
  const focus = query.steps.map(localIndex)
  if (focus.length && query.dates.length) return null
  for (const iso of query.dates) {
    const rows = steps.flatMap((s, i) =>
      (iso.length === 10 ? s.time.slice(0, 10) === iso : Date.parse(s.time) === Date.parse(iso)) ? [i] : [],
    )
    if (rows.length !== 1) return null
    focus.push(rows[0])
  }
  if (
    focus.length > 2 ||
    focus.some((i) => i < 0 || i > last) ||
    (focus.length === 2 && (!['delta', 'rate', 'span'].includes(k) || focus[0] >= focus[1]))
  )
    return null
  if (peak && (here || first || focus.length > 0)) return null
  if (k === 'span' && peak) return null
  const index = focus[focus.length - 1] ?? (here ? localIndex(input.step) : first ? 0 : last)
  const specific = here || first || focus.length > 0
  if (specific && (!steps[index] || ['counts', 'frp', 'dnbr', 'relief', 'natura'].includes(k))) return null
  const sources: SourceRef[] = [{ id: e.id, title: e.source, url: e.url, license: e.license }]
  const points = steps.map((s) => ({
    time: e.collection === 'world' ? s.time.slice(0, 10) : s.time,
    value: finite(s.ha) && s.ha >= 0 ? s.ha : null,
  }))
  const note =
    e.collection === 'world' && steps.length > 1
      ? t(
          'Estimación por fracción de celdas MODIS con día asignado. Puede quedar área sin fecha.',
          'Estimated from MODIS cells with assigned days. Some area may be undated.',
          'Estimativa por fração de células MODIS com dia atribuído. Pode haver área sem data.',
        )
      : e.collection === 'gofer'
        ? t(
            'Reconstrucción horaria GOFER. La posición del frente es incierta.',
            'Hourly GOFER reconstruction. Front location is uncertain.',
            'Reconstrução horária GOFER. A posição da frente é incerta.',
          )
        : t(
            'La cobertura y las revisiones pueden cambiar la superficie cartografiada.',
            'Coverage and revisions can change mapped area.',
            'A cobertura e as revisões podem alterar a área cartografada.',
          )
  function result(
    title: string,
    n: number,
    unit: string,
    formula: string,
    series: Point[],
    i: number,
    uncertainty: string,
    time = points[i]?.time ?? '',
  ): Finding | null {
    if (!finite(n)) return null
    if (series.length > 1 && !specific && (['wind', 'temp', 'humidity', 'perimeter', 'delay', 'rate', 'frp'].includes(k) || peak)) {
      title = t('Máximo', 'Maximum', 'Máximo') + ' · ' + title
    }
    if (i >= 0 && steps[i]?.source) sources.push({ id: 'map', title: steps[i].source!, url: e.url })
    const params = new URLSearchParams()
    if (e.incident && !limited) {
      params.set('incident', e.incident)
      if (time.includes('T') && dated(time) && dated(e.start) && hours(e.start, time) >= 0)
        params.set('t', String(hours(e.start, time) * 3600))
    } else {
      params.set('case', e.id)
      if (e.year) params.set('gy', String(e.year))
      if (input.clockBasis==='delivery')params.set('clock','delivery')
      if (i >= 0 && input.steps.length>1 && dated(time)) params.set('step', String(sourceIndex(i) + 1))
      else if (
        last > 0 &&
        time.includes('T') &&
        dated(time) &&
        Date.parse(time) >= Date.parse(steps[0].time) &&
        Date.parse(time) <= Date.parse(steps[last].time)
      )
        params.set('time', time)
    }
    return {
      text: title + ' · ' + f(n) + ' ' + unit,
      unit,
      formula,
      points: series,
      sources,
      uncertainty:limited?t('Solo mapas disponibles en este corte. ','Only maps available by this time. ','Apenas mapas disponíveis até esta hora. ')+uncertainty:uncertainty,
      time,
      index: sourceIndex(i),
      href: '?' + params,
    }
  }
  const single = (label: string, n: number, unit: string, formula: string, warning: string, time: string) =>
    result(label, n, unit, formula, [{ time, value: n }], -1, warning, time)
  const highest = (series: Point[]) =>
    series.reduce((best, p, i) => (finite(p.value) && (best < 0 || p.value > series[best].value!) ? i : best), -1)
  if (k === 'area') {
    if (!limited && !specific && !peak && finite(e.ha) && e.ha > 0 && (!steps.length || e.collection === 'world')) {
      const time = e.end || e.start
      return single(
        t('Área registrada', 'Recorded area', 'Área registada'),
        e.ha,
        'ha',
        'A = ' + f(e.ha) + ' ha',
        t(
          'Total del registro. Puede incluir área sin fecha.',
          'Record total. May include undated area.',
          'Total do registo. Pode incluir área sem data.',
        ),
        time,
      )
    }
    const i = peak && !specific ? highest(points) : index
    const n = points[i]?.value
    if (!finite(n) || (!n && last === 0)) return null
    return result(
      t('Área cartografiada', 'Mapped area', 'Área cartografada'),
      n,
      'ha',
      'A[' + (sourceIndex(i) + 1) + '] = ' + f(n) + ' ha',
      points,
      i,
      last === 0 && !limited ? t(
        'Solo hay un mapa. Permite medir la superficie, pero no reconstruir cómo creció el incendio.',
        'There is only one map. It shows the area, but cannot tell us how the fire grew.',
        'Só há um mapa. Permite medir a área, mas não reconstruir como cresceu o incêndio.',
      ) : note,
    )
  }
  if (k === 'rate' || k === 'delta' || k === 'span') {
    const value = (i: number, j: number) => {
      const a = points[i],
        b = points[j]
      if (!a || !b || !dated(a.time) || !dated(b.time) || a.time.includes('T') !== b.time.includes('T')) return null
      const h = hours(a.time, b.time)
      if (h <= 0) return null
      if (k === 'span') return h
      if (!finite(a.value) || !finite(b.value)) return null
      return (b.value - a.value) / (k === 'rate' ? h : 1)
    }
    const adjacent = (peak || k === 'rate' || specific) && focus.length !== 2
    const series = points.map((p, j) => ({ time: p.time, value: value(adjacent ? j - 1 : (focus[0] ?? 0), j) }))
    const j = (peak || k === 'rate') && !specific ? highest(series) : index
    const i = adjacent ? j - 1 : (focus[0] ?? 0),
      n = value(i, j)
    if (n === null || (!specific && (peak || k === 'rate') && n <= 0)) return null
    const a = points[i],
      b = points[j],
      h = hours(a.time, b.time)
    if (focus.length === 2) for (let p = 0; p < series.length; p++) if (p !== j) series[p].value = null
    const range = a.time + ' → ' + b.time
    const formula =
      k === 'span'
        ? range + ' = ' + f(h) + ' h'
        : range + '\n(' + f(b.value!) + ' − ' + f(a.value!) + ') ha' + (k === 'rate' ? ' / ' + f(h) + ' h' : '')
    const seen = [steps[i].seen, steps[j].seen]
    const coverage = seen.every(finite)
      ? ' ' + t('Cobertura', 'Coverage', 'Cobertura') + ' ' + seen.map((v) => f(v * 100) + '%').join(' → ') + '.'
      : ''
    const label =
      k === 'span'
        ? t('Tiempo entre mapas', 'Time between maps', 'Tempo entre mapas')
        : k === 'rate'
          ? t('Cambio por hora', 'Change per hour', 'Variação por hora')
          : t('Cambio neto', 'Net change', 'Variação líquida')
    return result(
      label,
      n,
      k === 'span' ? 'h' : k === 'rate' ? 'ha/h' : 'ha',
      formula,
      series,
      j,
      note +
        coverage +
        ' ' +
        t(
          'El intervalo describe las observaciones, no la duración ni la velocidad del frente.',
          'The interval describes observations. Fire duration and front speed remain unknown.',
          'O intervalo descreve as observações. A duração e a velocidade da frente são desconhecidas.',
        ),
    )
  }
  if (k === 'delay') {
    const series = steps.map((s) => {
      const d = s.delivered && s.time.includes('T') && s.delivered.includes('T') ? hours(s.time, s.delivered) : NaN
      return { time: s.time, value: d >= 0 ? d : null }
    })
    const i = specific ? index : highest(series),
      n = series[i]?.value
    if (!finite(n)) return null
    return result(
      t('Demora de entrega', 'Delivery lag', 'Atraso na entrega'),
      n,
      'h',
      steps[i].delivered + ' − ' + steps[i].time,
      series,
      i,
      t('Esta versión pudo tener entregas previas.', 'Earlier versions may exist.', 'Pode haver versões anteriores.'),
    )
  }
  if (k === 'wind' || k === 'humidity' || k === 'temp' || k === 'perimeter') {
    const w = context?.weather
    const [field, key, unit, title] = (
      {
        wind: ['wind_speed_10m', 'windKmh', 'km/h', t('Viento a 10 m', 'Wind at 10 m', 'Vento a 10 m')],
        temp: ['temperature_2m', 'tempC', '°C', t('Temperatura a 2 m', 'Temperature at 2 m', 'Temperatura a 2 m')],
        humidity: ['relative_humidity_2m', 'rhPct', '%', t('Humedad relativa', 'Relative humidity', 'Humidade relativa')],
        perimeter: ['', 'perimeterKm', 'km', t('Perímetro', 'Perimeter', 'Perímetro')],
      } as const
    )[k]
    const warning =
      k === 'perimeter'
        ? t(
            'Longitud condicionada por la resolución del contorno.',
            'Length depends on outline resolution.',
            'Comprimento dependente da resolução do contorno.',
          )
        : t(
            'Reanálisis horario en los instantes de los mapas. Puede diferir del tiempo local.',
            'Hourly reanalysis sampled at map times. Local conditions may differ.',
            'Reanálise horária nos instantes dos mapas. As condições locais podem variar.',
          )
    if (k === 'perimeter' && finite(profile?.perimeterM) && last <= 0 && !specific)
      return single(title, profile.perimeterM / 1000, unit, f(profile.perimeterM) + ' m / 1000', warning, e.end)
    const column = (w?.fields ?? ['temperature_2m', 'relative_humidity_2m', 'wind_speed_10m']).indexOf(field)
    const byTime = new Map(analysis?.steps.map((s) => [s.time, s[key]]))
    const series = points.map(({ time }) => {
      const val =
        field && !time.includes('T')
          ? null
          : (byTime.get(time) ?? (w && column >= 0 ? w.rows[Math.floor(hours(w.start, time))]?.[column] : null))
      return { time, value: finite(val) ? val : null }
    })
    const i = specific ? index : highest(series),
      n = series[i]?.value
    if (!finite(n)) return null
    if (field)
      sources.push({ id: 'weather', title: 'ERA5 · Open-Meteo', url: w?.url || 'https://open-meteo.com/en/docs/historical-weather-api' })
    return result(title, n, unit, (specific ? '' : 'max ') + key + '[' + (i + 1) + '] = ' + f(n), series, i, warning)
  }
  if (k === 'relief') {
    const terrain = analysis?.terrain ?? context?.terrain
    if (!finite(terrain?.minM) || !finite(terrain?.maxM) || terrain.maxM < terrain.minM) return null
    sources.push({ id: 'terrain', title: analysis?.source || 'Terrain Tiles', url: 'https://registry.opendata.aws/terrain-tiles/' })
    return result(
      t('Desnivel', 'Elevation range', 'Desnível'),
      terrain.maxM - terrain.minM,
      'm',
      f(terrain.maxM) + ' − ' + f(terrain.minM),
      [
        { time: 'Min', value: terrain.minM },
        { time: 'Max', value: terrain.maxM },
      ],
      -1,
      t(
        'Extremos del modelo de terreno en el área de estudio.',
        'Terrain model extremes in the study area.',
        'Extremos do modelo de terreno na área de estudo.',
      ),
    )
  }
  if (
    k === 'natura' &&
    finite(profile?.naturaPct) &&
    profile.naturaPct >= 0 &&
    profile.naturaPct <= 100 &&
    finite(profile.areaHa) &&
    profile.areaHa > 0
  ) {
    const n = (profile.areaHa * profile.naturaPct) / 100
    return single(
      'Natura 2000',
      n,
      'ha',
      f(profile.areaHa) + ' × ' + f(profile.naturaPct) + ' / 100',
      t(
        'Intersección estimada con un porcentaje redondeado.',
        'Overlap estimated from a rounded share.',
        'Sobreposição estimada a partir de uma percentagem arredondada.',
      ),
      e.end,
    )
  }
  if (k === 'dnbr' && finite(spectral?.medianDNBR) && spectral.validPixels && spectral.validPixels > 0) {
    sources.push({
      id: 'spectral',
      title: spectral.source || 'dNBR',
      url: spectral.source?.includes('USGS')
        ? 'https://www.usgs.gov/landsat-missions/landsat-collection-2'
        : 'https://browser.dataspace.copernicus.eu/',
    })
    return single(
      'dNBR · P50',
      spectral.medianDNBR,
      '',
      'P50(NBR₁ − NBR₂) · n = ' + f(spectral.validPixels),
      t(
        'Cambio espectral en píxeles válidos. No mide daños directamente.',
        'Spectral change over valid pixels. It cannot measure damage directly.',
        'Alteração espectral nos píxeis válidos. Não mede danos diretamente.',
      ) +
        ' ' +
        (spectral.dates ?? []).join(' → '),
      '',
    )
  }
  if (k === 'frp' || k === 'counts') {
    const power = k === 'frp'
    const allRows =
      analysis?.thermal?.map((r) => ({ time: r[0], value: power ? r[3] : 1 })) ??
      profile?.firms?.map((r) => ({ time: r[0], value: power ? r[5] : r[1] })) ??
      (dated(e.start)
        ? e.signals?.map((r) => ({
            time: new Date(Date.parse(e.start.slice(0, 10)) + 86400000 * r[0]).toISOString().slice(0, 10),
            value: power ? r[5] : r[4],
          }))
        : undefined)
    const rows=limited ? allRows?.filter(r=>Date.parse(r.time)<=(input.clockMs??-Infinity)):allRows
    if (!rows?.length || rows.some((r) => !dated(r.time) || (!power && !finite(r.value)))) return null
    const groups = new Map<string, number | null>()
    for (const r of rows) {
      const time = power ? r.time : r.time.slice(0, 10),
        old = groups.get(time)
      if (finite(r.value)) groups.set(time, power ? Math.max(old ?? -Infinity, r.value) : (old ?? 0) + r.value)
      else if (old === undefined) groups.set(time, null)
    }
    const series = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([time, value]) => ({ time, value }))
    const i = highest(series)
    if (i < 0) return null
    const n = power || peak ? series[i].value! : series.reduce((s, p) => s + (p.value ?? 0), 0)
    sources.push(
      ...(analysis?.thermalSources?.length
        ? analysis.thermalSources.map((s, j) => ({ ...s, id: 'firms' + j, title: 'NASA FIRMS · ' + (j + 1) }))
        : [{ id: 'firms', title: 'NASA FIRMS', url: 'https://firms.modaps.eosdis.nasa.gov/' }]),
    )
    const time = power || peak ? series[i].time : ''
    return result(
      power ? t('Potencia radiativa observada (FRP)', 'Observed fire radiative power (FRP)', 'Potência radiativa observada (FRP)') : t('Detecciones', 'Detections', 'Deteções'),
      n,
      power ? 'MW' : '',
      (power || peak ? 'max' : 'Σ') + ' (' + series.filter((p) => p.value !== null).length + ' ' + (power ? 't' : 'd') + ') = ' + f(n),
      series,
      points.findIndex((p) => p.time === time),
      power ? t(
        'El valor más alto de un punto observado por satélite. Entre pasadas pudo haber más calor y la señal podría tener otro origen.',
        'The highest reading at a point seen by satellite. Heat may have peaked between passes and the signal could have another source.',
        'O maior valor num ponto observado por satélite. O pico pode ter ocorrido entre passagens e o sinal pode ter outra origem.',
      ) : t(
        'Solo detecciones registradas. Hay huecos entre pasadas y puede haber otros incendios.',
        'Recorded detections only. Overpasses leave gaps and may include other fires.',
        'Apenas deteções registadas. Há intervalos entre passagens e pode haver outros incêndios.',
      ),
      time,
    )
  }
  return null
}
