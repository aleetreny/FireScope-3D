// Compare the real worker's one-request and annual paths offline. Rebuild every
// block from the public inputs, including all 13 raw WKB dateline exceptions.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '..', '..')
const read = path => readFileSync(resolve(root, path))
const pin = JSON.parse(read('frontend/src/atlas/globfireLookup.json'))
const seams = JSON.parse(read('data/processed/dateline.json'))
const base = 'https://data.example/' + pin.parent + '/atlas/'
const legacy = 'https://data.example/offline/atlas/'
const fast = 'https://data.example/' + pin.edition + '/atlas/globfire-lookup/'
const fixtures = new Set()
const years = new Map()
for (const year of Object.keys(pin.roots).map(Number)) {
  const points = gunzipSync(read('frontend/public/atlas/points/' + year + '.bin'))
  const ids = new Set((seams[year] ?? []).map(row => Number(row.id)))
  for (let j = 0; j <= 8; j++) ids.add(points.readUInt32LE(16 * Math.floor((points.length / 16 - 1) * j / 8)))
  if (year === 2025) for (const id of [21391187, 21451750, 21567001, 0xffffffff]) ids.add(id)
  years.set(year, ids)
  for (const id of ids) fixtures.add(year + '/' + (id % pin.groups))
}
for (const [year, id] of [[2025,21391188], [2002,1], [2002,960112], [2003,960112], [2010,7880480]]) {
  fixtures.add(year + '/' + (id % pin.groups))
}
execFileSync(process.execPath, ['distribution/globfire_lookup.mjs', '--check'], {
  cwd: root, stdio: 'inherit', env: { ...process.env, GLOBFIRE_FIXTURES: JSON.stringify([...fixtures]) },
})

const { outputFiles } = await build({
  entryPoints: [resolve(root,'frontend/src/atlas/corpus.worker.ts')],
  define: { 'import.meta.env': JSON.stringify({ BASE_URL:'./', VITE_DATA_BASE:base }) },
  bundle:true, format:'esm', write:false,
})
const requests = []
let mode = 'correct', seq = 0
const replies = new Map()
globalThis.self = {
  location:{ href:'https://app.example/assets/corpus.js' },
  postMessage(message) { if (message.type === 'reply') replies.set(message.id, message) },
}
const block = key => read('data/cache/globfire-fast/test/atlas/globfire-lookup/' + key)
globalThis.fetch = async (input, options) => {
  const url = String(input)
  requests.push(url)
  if (url.startsWith(fast)) {
    const key = url.slice(fast.length)
    if (mode === '503') return new Response(null, { status:503 })
    if (mode === 'timeout') return new Promise((_, reject) =>
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once:true }))
    if (mode === 'wrong slot') return new Response(block('2025/' + (21391188 % pin.groups) + '.bin'))
    const payload = gunzipSync(block(key))
    if (mode === 'proof') payload[payload.length - 1] ^= 1
    if (mode === 'edited') payload[17] ^= 1
    return new Response(mode === 'correct' ? block(key) : payload)
  }
  const prefix = [base, legacy].find(p => url.startsWith(p))
  if (!prefix) throw Error('Unexpected origin ' + url)
  return new Response(read('frontend/public/atlas/' + url.slice(prefix.length)))
}
const worker = 'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
await import(worker)
async function request(data) {
  const id = ++seq
  await self.onmessage({ data:{ base, ...data, id } })
  const reply = replies.get(id)
  replies.delete(id)
  assert.ok(reply)
  assert.ifError(reply.error)
  return reply.value
}
const record = (year, id, origin=base) => request({ base:origin, type:'record', key:String(id), year })
let compared=0, zero=0, sample
for (const [year, ids] of years) {
  // The last row of a block uses its tail pointer, not a following row.
  const slot = [...ids][0] % pin.groups
  const part = gunzipSync(block(year + '/' + slot + '.bin'))
  ids.add(part.readUInt32LE(8 + (part.readUInt32LE(4)-1)*40))
  for (const id of ids) {
    requests.length = 0
    const result = await record(year, id)
    assert.deepEqual(requests, [fast + year + '/' + (id % pin.groups) + '.bin'], year + '/' + id)
    if (id === 0xffffffff) {
      assert.equal(result, null)
      continue
    }
    const original = await record(year, id, legacy)
    assert.equal(result.id, String(id))
    assert.deepEqual(result, original, year + '/' + id)
    assert.ok(result.rings.length && result.chronicle.d.length)
    assert.equal(result.chronicle.xy.length, 2 * result.chronicle.d.length)
    if (!result.signals.length) zero++
    if (id === 21391187) sample = result
    compared++
  }
}
assert.ok(zero > 0)
assert.equal(sample.chronicle.d.length,1767)
assert.equal(sample.signals.reduce((sum, day) => sum + day[4],0),4228)
assert.equal(sample.dateQA.median,3)
assert.equal(sample.dateQA.relabeled,13)
for (mode of ['wrong slot','proof','edited','503','timeout']) {
  // Start cold. A warmed annual register would mask the network fallback.
  await import(worker + '#' + encodeURIComponent(mode))
  // A map changing years while an old request fails keeps its selection.
  requests.length = 0
  const pending = record(2025, sample.id)
  if (mode === 'timeout') await request({ type:'cell', year:2018, cell:0 })
  assert.deepEqual(await pending, sample, mode)
  assert.equal(requests.filter(url => url.startsWith(fast)).length, 1, mode)
  assert.ok(requests.includes(base + 'points/2025.bin'), mode)
}
const { totals } = await request({ type:'filter', filter:{ country:'', year:null, minHa:0 } })
assert.equal(totals.worldYear,2018)
mode = 'correct'
requests.length = 0
assert.deepEqual(await record(2025, sample.id),sample)
assert.equal(requests.length,1)
// ID 960112 falls inside two intervals but only exists in 2003.
requests.length = 0
assert.equal((await record(undefined, 960112)).year, 2003)
assert.equal(requests.length, 2)
assert.equal(await record(2002, 960112), null)
for (const [q, key, year] of [['#1', 1, 2002], ['7880480', 7880480, 2010], ['GlobFire #21391187', 21391187, 2025]]) {
  requests.length = 0
  const hits = await request({ type:'search', q })
  assert.equal(hits[0].id, String(key))
  assert.equal(hits[0].year, year)
  assert.equal((await record(year,key)).year, year)
  assert.equal(requests.filter(url => url.startsWith(fast)).length,1,'reuse search for ' + q)
  assert.ok(!requests.some(url => url.includes('/points/')))
}
requests.length = 0
assert.deepEqual(await request({ type:'search', q:'7880480', layers:['scar'] }),[])
assert.equal(requests.length,0)
assert.equal((await request({ type:'filter', filter:{country:'', year:null, minHa:0} })).totals.worldYear,2018)
console.log(compared,'identical records including all dateline exceptions and',zero,'without detections. Fallback and recovery passed.')
