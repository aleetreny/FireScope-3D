import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { answer } from './engine.ts'

const steps = ['2024-07-03T10:00Z', '2024-07-03T11:00Z', '2024-07-03T16:00Z'].map((time, i) => ({ time, ha: [20, 40, 70][i] }))
const record = { locale: 'es', entry: { collection: 'europe', id: 'check', source: 'test', url: '', ha: 70 }, steps, step: 1 }
const ask = (q, patch = {}) => answer({ ...record, ...patch }, q)
test('peak rate differs from largest increment, total change and current step', () => {
  for (const q of ['¿Cuándo creció más rápido?', 'When did it grow fastest?', 'Quando cresceu mais rápido?']) {
    const a = ask(q)
    assert.equal(a.index, 1)
    assert.equal(a.href, '?case=check&step=2')
    assert.deepEqual(
      a.points.map((p) => p.value),
      [null, 20, 6],
    )
  }
  assert.match(ask('largest jump').text, /30 ha/)
  assert.match(ask('How much did this fire grow?').text, /50 ha/)
  assert.match(ask('¿Qué cambió en este paso?').text, /20 ha/)
  assert.match(ask('Mudou neste passo?').text, /20 ha/)
  assert.match(ask('Cambio del paso 1 al paso 3').text, /50 ha/)
  assert.match(ask('change on 2024-07-03T16:00Z').text, /30 ha/)
  assert.equal(ask('area on 2024-07-03'), null)
  assert.equal(ask('area on 2024-07-04'), null)
  assert.equal(ask('rate at step 1'), null)
  assert.equal(ask('tasa', { steps: steps.slice(0, 1) }), null)
  assert.equal(ask('area now', { step: -1 }), null)
})
test('unsupported, ambiguous and missing values fail closed', () => {
  for (const q of [
    'why did wind cause this?',
    'quanta chuva?',
    'wind and humidity',
    '¿Cuánto se quemará mañana?',
    '¿Velocidad del frente?',
    'What area of houses burned?',
    '¿Cuál es la causa?',
    'area at step 4',
    'frp',
    'delivery',
    'natura 2000',
    'temperature',
    'dNBR',
    'ha in 2030',
    'area change %',
  ])
    assert.equal(ask(q), null, q)
  assert.equal(ask('area', { steps: [], entry: { ...record.entry, ha: 0 } }), null)
  assert.equal(ask('rate', { steps: [steps[0], steps[0]] }), null)
  assert.equal(ask('change', { steps: [steps[0], { time: steps[1].time, ha: null }] }), null)
  assert.equal(ask('peak FRP', { analysis: { thermal: [[steps[0].time, 0, 0, null]] } }), null)
  assert.equal(ask('wind', { context: { weather: { start: steps[0].time, rows: [[0, 0, null]] } } }), null)
  assert.match(ask('wind', { context: { weather: { start: steps[0].time, rows: [[0, 0, 0]] } } }).text, /0 km/)
})
test('date precision, record area and thermal day stay distinct on GlobFire', () => {
  const entry = {
    ...record.entry,
    collection: 'world',
    year: 2024,
    start: '2024-01-01',
    end: '2024-01-03',
    ha: 100,
    signals: [[1, 1, 30, 110, 5, 22]],
  }
  const world = { entry, steps: steps.map((s, i) => ({ ...s, time: '2024-01-0' + (i + 1) + 'T00:00:00Z' })) }
  const cut = { ...world, knownSteps:[0,1], clockMs: Date.parse('2024-01-02T01:49:59Z') }
  assert.equal(ask('FRP',cut),null)
  assert.equal(ask('detecciones',cut),null)
  assert.match(ask('detecciones',{...cut,clockMs:cut.clockMs+1000}).text,/5/)
  assert.equal(ask('FRP', world).time, '2024-01-02')
  assert.match(ask('area', world).text, /100 ha/)
  assert.equal(ask('área ahora', world).href, '?case=check&gy=2024&step=2')
  assert.match(ask('detecciones', world).text, /5/)
  assert.equal(ask('viento', world), null)
  assert.match(ask('area', { steps: [], entry }).text, /100 ha/)
})
const dist = process.env.FIRELINE_DIST
function read(path) {
  const bytes = readFileSync(dist + '/atlas/' + path)
  return JSON.parse(bytes[0] === 31 ? gunzipSync(bytes) : bytes)
}
test('published PT-FireSprd, GOFER, EMSR837 and EFFIS values', { skip: !dist }, () => {
  const entry = read('euro-atlas/index.json').find((e) => e.id === 'pt-002')
  const pt = {
    entry,
    steps: read('euro-atlas/' + entry.file).steps,
    analysis: read('lab/pt-002/analysis.json'),
    spectral: read('lab/pt-002/spectral.json'),
  }
  assert.match(ask('crecimiento', pt).text, /45,3751/)
  assert.match(ask('wind', pt).text, /8,2 km/)
  assert.match(ask('dNBR', pt).text, /0,6377/)
  assert.equal(ask('FRP', pt).time, pt.analysis.thermal.reduce((a, b) => (a[3] > b[3] ? a : b))[0])
  const gofer = {
    entry: read('lab/gofer/index.json').records.find((r) => r.id === 'gofer-2019-kincade'),
    steps: read('lab/gofer/gofer-2019-kincade/steps.json'),
    context: read('lab/gofer/gofer-2019-kincade/weather.json'),
  }
  gofer.entry.collection = 'gofer'
  gofer.context = { weather: gofer.context }
  assert.equal(ask('wind step 1', gofer).points[0].value, gofer.context.weather.rows[5][2])
  assert.match(ask('rate step 2', gofer).text, /2325,9/)
  const ems = read('context/ourense-maps.json')
  const lag = ask('retraso de entrega', ems)
  const delays = ems.steps.map((s) => (Date.parse(s.delivered) - Date.parse(s.time)) / 3600000)
  assert.equal(lag.index, delays.indexOf(Math.max(...delays)))
  assert.match(ask('Cambio en el paso 2', ems).uncertainty, /96,89% → 74,94%/)
  const profile = Object.values(read('effis-profiles/0.json')).find((p) => p.naturaPct > 0)
  const effis = { profile, steps: [], entry: { collection: 'effis', id: 'effis-' + profile.id, source: 'EFFIS', url: '' } }
  assert.equal(ask('Natura 2000', effis).points[0].value, (profile.areaHa * profile.naturaPct) / 100)
  assert.equal(ask('perimeter', effis).points[0].value, profile.perimeterM / 1000)
})

test('spread is answered from maps, a single outline or detections, never as front speed', () => {
  for (const q of ['¿Cómo avanzó el incendio?', '¿Cómo se propagó?', 'Como avançou o incêndio?', 'Como evoluiu o fogo?', 'How did the fire spread?', 'How did it progress?']) {
    const a = ask(q)
    assert.match(a.text, /3 (mapas|maps) · 20 → 70 ha/, q)
    assert.equal(a.index, 0)
    assert.equal(a.href, '?case=check&step=1')
    assert.deepEqual(a.points.map((p) => p.value), [20, 40, 70])
  }
  assert.match(ask('¿Cómo avanzó?').formula, /A\[1\] = 20 ha → A\[3\] = 70 ha\n3 mapas · 6 h/)
  assert.match(ask('¿Cómo avanzó?').uncertainty, /no se observa el recorrido ni la velocidad del frente/)
  assert.match(ask('¿Cómo avanzó entre el paso 1 y el paso 3?').text, /Cambio neto · 50 ha/)
  assert.match(ask('¿Cuándo avanzó más rápido?').text, /Cambio por hora · 20 ha\/h/)
  for (const q of ['¿A qué velocidad avanzó el frente?', '¿Velocidad de propagación?', 'spread speed', '¿En qué dirección avanzó?', '¿Cómo avanzará mañana?'])
    assert.equal(ask(q), null, q)
  // Only the maps delivered by the cutoff, with capture indices.
  const cut = ask('¿Cómo avanzó?', { knownSteps: [0, 2], step: 2, clockMs: Date.parse(steps[2].time) })
  assert.deepEqual(cut.points.map((p) => p.value), [20, 70])
  assert.match(cut.formula, /A\[1\] = 20 ha → A\[3\] = 70 ha\n2 mapas/)
  assert.match(cut.uncertainty, /^Solo mapas disponibles/)
  const early = ask('¿Cómo avanzó?', { knownSteps: [0], step: 0, clockMs: Date.parse(steps[0].time) })
  assert.match(early.text, /^Un mapa hasta ahora · 20 ha/)
  assert.match(early.uncertainty, /Por ahora solo hay un mapa/)

  const entry = { collection: 'effis', id: 'effis-1', source: 'EFFIS', url: 'https://effis.invalid/', ha: 3, start: '2023-04-01', end: '2023-04-01' }
  const outline = { entry, steps: [{ time: '2023-04-01', ha: 3 }], locale: 'es' }
  const heat = ask('¿Cómo avanzó el incendio?', { ...outline, profile: { firms: [['2023-03-30', 0, 0, 0, '', null], ['2023-04-01', 2, 240, 300, '1', 9.8]] } })
  assert.equal(heat.text, 'Un solo contorno · 2 focos de calor')
  assert.match(heat.uncertainty, /^Hay un solo contorno: muestra el área final, no cómo avanzó el fuego\./)
  assert.match(heat.uncertainty, /La hora de la ignición no consta.*Primer día con detecciones en este registro, 2023-04-01\./)
  assert.equal(heat.time, '2023-04-01')
  assert.deepEqual(heat.sources.map((s) => s.title), ['EFFIS', 'NASA FIRMS'])
  const none = ask('Como avançou?', { ...outline, locale: 'pt', profile: { firms: [] } })
  assert.match(none.text, /^Um só contorno · 3 ha/)
  assert.match(none.uncertainty, /O satélite não registou focos/)
  const unknown = ask('How did it spread?', { ...outline, locale: 'en', profile: { firms: null } })
  assert.match(unknown.uncertainty, /There are no satellite heat data/)
  assert.match(ask('¿Cómo avanzó?', { ...outline, steps: [] }).text, /^Sin contorno con fecha · 3 ha/)
  assert.equal(ask('¿Cómo avanzó?', { ...outline, steps: [], entry: { ...entry, ha: 0 } }), null)
})

test('Camacha, a published single EFFIS outline, explains its spread evidence', { skip: !dist }, () => {
  const profile = read('effis-profiles/233.json')['216098']
  const entry = { collection: 'effis', id: 'effis-216098', name: 'Camacha', source: 'EFFIS · European Commission JRC', url: '', ha: 3, start: profile.first.slice(0, 10), end: profile.last.slice(0, 10) }
  const a = ask('¿Cómo avanzó el incendio?', { entry, profile, steps: [{ time: entry.start, ha: 3, rings: read('effis/233.json')['216098'] }] })
  assert.equal(a.text, 'Un solo contorno · 1 foco de calor')
  assert.match(a.uncertainty, /Hay un solo contorno/)
  assert.match(a.uncertainty, /Primer día con detecciones en este registro, 2023-04-01/)
  const entry2 = read('euro-atlas/index.json').find((e) => e.id === 'pt-002')
  const pt = ask('Como avançou o incêndio?', { locale: 'pt', entry: entry2, steps: read('euro-atlas/' + entry2.file).steps })
  assert.match(pt.text, new RegExp('^Avanço cartografado · ' + pt.points.filter((p) => p.value != null).length + ' mapas'))
  const ems = read('context/ourense-maps.json')
  assert.equal(ask('How did the fire spread?', { ...ems, locale: 'en' }).points.length, ems.steps.length)
})

test('A late first delivery and an unavailable capture stay out of answers, series and links',()=>{
 const cut={knownSteps:[0,2],clockBasis:'delivery',step:2,clockMs:Date.parse(steps[2].time)}
 const reading=ask('area now',cut)
 assert.equal(reading.index,2)
 assert.deepEqual(reading.points.map(p=>p.value),[20,70])
 assert.equal(new URLSearchParams(reading.href).get('step'),'3')
 assert.equal(new URLSearchParams(reading.href).get('clock'),'delivery')
 assert.equal(ask('area now',{...cut,knownSteps:[]}),null)
 assert.equal(ask('area now',{...cut,knownSteps:[0]}),null)
})
