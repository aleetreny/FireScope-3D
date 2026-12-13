import { createRequire } from 'node:module'
import { readFileSync as read, writeFileSync as write, appendFileSync as append } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const fe = resolve(import.meta.dirname, '../..')
const { build } = createRequire(fe + '/package.json')('esbuild')
import { out as folder, staged, cache } from './mirror.mjs'
const root = staged + '/atlas'
const origin = 'https://example.invalid/atlas/'
const src = read(fe + '/src/atlas/corpus.worker.ts', 'utf8')
const bundle = await build({
  stdin: {
    contents:
      src +
      `
base=${JSON.stringify(origin)}
setBase(base)
export {loadWorld}
export {loadShapes,readAnnual as loadAnnual,loadQuality,qualityAt,shapeAt,scanCells,seamCells} from './globfireArchive'
export {capabilities} from './capabilities'
`,
    loader: 'ts',
    resolveDir: fe + '/src/atlas',
  },
  define: { 'import.meta.env': JSON.stringify({ BASE_URL: './', VITE_DATA_BASE: origin }) },
  bundle: true,
  format: 'esm',
  write: false,
})
globalThis.self = { location: { href: origin }, postMessage() {} }
globalThis.fetch = async (url) => {
  assert.ok(url.startsWith(origin))
  return new Response(read(root + '/' + url.slice(origin.length)))
}
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const idx = JSON.parse(read(root + '/days/index.json'))
const buf = (name, y) => read(cache + '/chronicle/grid/' + y + '.' + name)
const words = (buffer) => new Uint32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4)
const out = folder + '/globfire-24.csv'
write(
  out,
  'year,records,cells,cells_dated,conflicts,events_two_or_more_days,events_with_qa,thermal_rows,antimeridian_wkb,reference_grid_sha256\n',
)
async function test(year, c) {
  const start = performance.now()
  const [a, s, days, signals, q] = await Promise.all([
    api.loadWorld(year),
    api.loadShapes(year),
    api.loadAnnual('days', year),
    api.loadAnnual('signals', year),
    api.loadQuality(year),
  ])
  const keys = buf('keys', year),
    reference = words(keys),
    counts = words(buf('counts', year))
  const n = a.ids.length
  assert.deepEqual([counts.length, s.offsets.length, days.offsets.length, signals.offsets.length, q.n], [n, n, n + 1, n + 1, n])
  const facts = new Uint32Array(n * 9)
  const seenDays = new Uint32Array(254)
  let pos = 0,
    dated = 0,
    conflicts = 0,
    multi = 0,
    withQA = 0,
    thermal = 0,
    exception = 0
  for (let i = 0; i < n; i++) {
    const rows = new Map(),
      rings = api.shapeAt(s.bytes.subarray(s.offsets[i], s.offsets[i + 1]), rows)
    const id = a.ids[i],
      xy = rings ? api.scanCells(rows) : api.seamCells(a.outlines.get(id).rings, a.lon[i])
    if (!rings) exception++
    const lo = days.offsets[i],
      hi = days.offsets[i + 1],
      num = hi - lo
    if (!num || num !== counts[i] || xy.length !== num * 2) throw Error('wrong size ' + year + '/' + id)
    let first = 255,
      last = -1,
      unique = 0,
      ambiguous = 0
    for (let j = 0; j < num; j++) {
      const key = (xy[2 * j + 1] + 21600) * 86400 + xy[2 * j] + 43200
      if (key !== reference[pos++]) throw Error('displaced cell ' + year + '/' + id + ' ' + j)
      const day = days.bytes[lo + j]
      if (day === 254) {
        conflicts++
        ambiguous++
        continue
      }
      if (day === 255) throw Error('missing date ' + year + '/' + id)
      if (day > a.end[i] - a.start[i]) throw Error('future date ' + year + '/' + id)
      if (seenDays[day] !== i + 1) {
        seenDays[day] = i + 1
        unique++
      }
      dated++
      first = Math.min(day, first)
      last = Math.max(day, last)
    }
    if (last > first) multi++
    const qa = api.qualityAt(q.v, q.n, i)
    if (Boolean(qa) !== last >= 0 || (qa && !(qa.median <= qa.p95 && qa.p95 <= qa.max))) throw Error('quality ' + year + '/' + id)
    if (qa) withQA++
    const m = signals.offsets[i],
      end = signals.offsets[i + 1]
    let prev = -1,
      detections = 0
    for (let at = m; at < end; at += 10) {
      const day = signals.bytes[at]
      if (day <= prev || day > a.end[i] - a.start[i]) throw Error('thermal dates ' + year + '/' + id)
      detections += signals.bytes[at + 6] + 256 * signals.bytes[at + 7]
      prev = day
      thermal++
    }
    const cap = api.capabilities({ collection: 'world', burnDays: unique, lat: a.lat[i], lon: a.lon[i], steps: 1 })
    if (cap.mode !== (last > first ? 'sequence' : 'perimeter')) throw Error('Bad mode ' + year + '/' + id)
    facts.set([id, a.start[i], a.end[i], a.ha[i], num, unique, ambiguous, (end - m) / 10, detections], 9 * i)
  }
  write(folder + '/' + year + '.facts', Buffer.from(facts.buffer))
  assert.deepEqual(
    [pos, n, dated, conflicts, multi, withQA, thermal],
    [reference.length, c.events, c.datedCells, c.ambiguousCells, c.multipleDates, c.anyDate, c.thermalDays],
  )
  append(
    out,
    [year, n, pos, dated, conflicts, multi, withQA, thermal, exception, createHash('sha256').update(keys).digest('hex')].join(',') +
      '\n',
  )
  console.log(year, n, pos, exception, Math.round(performance.now() - start) + 'ms')
}
try {
  for (const row of idx.years) await test(row.year, row.coverage)
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
