// Offline checks against the actual published worker, with separate app + atlas origins.
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '..')
const base = 'https://data.invalid/edition/atlas/'
const site = 'https://app.invalid/path/'
const edition = JSON.parse(readFileSync(resolve(root, 'src/atlas/evidence-index.json')))
const atlas = resolve(process.env.EVIDENCE_ATLAS ?? resolve(root, 'public/atlas'))
const requests = []
let fail = false, corrupt = false
const replies = new Map()
globalThis.self = {
  location: { href: site + 'assets/corpus.worker.js' },
  postMessage(msg) { if (msg.type === 'reply') replies.set(msg.id, msg) },
}
globalThis.document = { baseURI: site }
globalThis.fetch = async url => {
  requests.push(url)
  assert.ok(url.startsWith(site) || url.startsWith(base), url)
  if (url.startsWith(site + 'evidence/')) {
    if (fail) return new Response(null, { status: 503 })
    if (corrupt) return new Response('wrong release')
  }
  const path = url.startsWith(site) ? resolve(root, 'public', url.slice(site.length)) : resolve(atlas, url.slice(base.length))
  return new Response(readFileSync(path), { headers: { 'content-type': 'application/octet-stream' } })
}
async function moduleFrom(file) {
  const result = await build({
    entryPoints: [resolve(root, 'src/atlas', file)],
    define: { 'import.meta.env': JSON.stringify({ BASE_URL: './', VITE_DATA_BASE: base }) },
    bundle: true, format: 'esm', write: false,
  })
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))
}
await moduleFrom('corpus.worker.ts')
const { DATED, HOURLY, IMAGES, HEAT, LINKED, PRIORITY, OPTICAL, REPORT, RECURRENT, REVISIT, COVERED, UNRESOLVED, COMPOSITE, readRaster, readContrast, prepareEvidence, candidates, evidenceMask, evidenceParam, regionalSource } = await moduleFrom('evidence.ts')
let seq = 0
async function call(type, fields) {
  const id = ++seq
  await self.onmessage({ data: { type, id, ...fields } })
  const answer = replies.get(id)
  replies.delete(id)
  assert.ok(answer, type)
  if (answer.error) throw Error(answer.error)
  return answer.value
}
const filter = (evidence, opt = {}) => call('filter', { filter: { year: null, country: '', minHa: 0, evidence, ...opt } })
async function counts(...layers) {
  const result = await call('view', { bbox: [-180,-85,180,85], zoom: 0, layers, limit: 10 })
  for (const layer of layers) {
    const total = result.clusters[layer].reduce((sum, c) => sum + c[2], 0)
    assert.equal(total, result.counts[layer], layer + ' cluster/list parity')
  }
  return layers.map(l => result.counts[l])
}
await call('init', { base })
for (const name of ['effis', 'expanded', 'spain']) await call('load', { name })
await filter(0)
assert.equal(requests.filter(u => u.includes('/evidence/')).length, 0)
fail = true
await assert.rejects(filter(LINKED), /503/)
assert.deepEqual(await counts('scar', 'expanded'), [0, 0])
fail = false
corrupt = true
await assert.rejects(filter(LINKED), /checksum/)
corrupt = false
await filter(LINKED)
assert.deepEqual(await counts('scar', 'expanded'), [8272, 29065])
const scoped = ['replay','scar','expanded']
const search = (q, layers = scoped) => call('search', {q, layers})
assert.equal((await search('effis-209585'))[0].id, 'effis-209585')
assert.equal((await search('pt-icnf-ardida_2015-66482'))[0].id, 'pt-icnf-ardida_2015-66482')
assert.deepEqual(await search('pt-icnf-ardida_2015-66482', ['scar']), [])
await filter(PRIORITY)
assert.deepEqual(await search('effis-209585'), [])
assert.equal((await search('effis-10165'))[0].id, 'effis-10165')
assert.equal((await call('search', {q:'effis-209585'}))[0].id, 'effis-209585')
assert.deepEqual(await counts('scar', 'expanded'), [523, 2253])
await filter(PRIORITY, { expandedSources: ['icnf'] })
assert.deepEqual(await counts('expanded'), [61])
assert.deepEqual(await search('au-v4-103541'), [])
assert.equal((await search('pt-icnf-ardida_2015-66482'))[0].id, 'pt-icnf-ardida_2015-66482')
await filter(IMAGES)
const images = await counts('replay','scar')
assert.equal(images[0]+images[1], 267)
await filter(HOURLY | HEAT)
assert.deepEqual(await counts('replay', 'scar'), [28, 0])
await filter(HEAT)
const heat = await counts('replay', 'scar')
assert.equal(heat[0]+heat[1], 49314+239+28+1)
await call('load', { name: 'world', year: 2025 })
const { hist } = await filter(DATED, { evidenceYear: 2025 })
assert.deepEqual(await counts('event'), [342203])
assert.equal(Object.values(hist.event).reduce((x,y) => x+y, 0), 10607050)
await filter(HEAT | DATED, { evidenceYear: 2025 })
assert.deepEqual(await counts('event'), [225380])
await filter(DATED, { evidenceYear: 2025, year: 1985 })
assert.deepEqual(await counts('event'), [0])
await filter(DATED, { evidenceYear: 2022 })
assert.deepEqual(await counts('event'), [0])
await call('load', { name: 'world', year: 2022 })
assert.deepEqual(await counts('event'), [hist.event[2022]])
assert.ok(!requests.some(u => /\/(signals|days|shapes)\//.test(u)))
console.log('Worker counts and failures passed, including late annual loads and source subsets')

for (const [year, expected] of Object.entries(edition.annual)) {
  const { world } = await prepareEvidence(site, DATED|HEAT, +year)
  const actual = [0,0,0,0]
  for (const bits of world) actual[bits]++
  assert.deepEqual(actual, expected)
}
for (const mask of [DATED, DATED|HEAT, HOURLY, IMAGES|HEAT, LINKED, PRIORITY, OPTICAL, REPORT, RECURRENT, REVISIT, REVISIT|HEAT]) {
  assert.equal(evidenceMask(new URLSearchParams({evidence:evidenceParam(mask)})), mask)
}
assert.equal(evidenceMask(new URLSearchParams('evidence=__proto__,unknown')), 0)
const [laza] = await candidates('effis-209585')
assert.deepEqual(laza.slice(0,6), [2022,18871634,7,5,685033,0])
assert.equal(laza[9].group, 'example')
assert.equal(laza[9].contrast, 0.611202)
assert.equal(laza[8].toFixed(1), '2841.1')
corrupt = true
await assert.rejects(readContrast(laza), /checksum/)
corrupt = false
let measured=0, audited=0
let checked=0, points=0, other=0, repeats=0, strictMeasured=0
const tiles=new Set()
const originals=new Map()
const cohorts = new Map([[COVERED,[0,0]], [UNRESOLVED,[0,0]], [COMPOSITE,[0,0]]])
const hash = data => createHash('sha256').update(data).digest('hex')
let recovered = 0, missing = 0, contributions = 0
async function verifyComposite(info,src) {
  const part=info.composite, i=Number(src!=='effis')
  const baseline=info.status==='measured' || info.revisit?.status==='measured'
  assert.equal(!!part,!baseline)
  const success=part?.status==='measured'
  cohorts.get(baseline || success ? COVERED : UNRESOLVED)[i]++
  if (!part) return
  if (!success) {
    missing++
    assert.ok(['date_extent','no_scenes','poor_coverage'].includes(part.status))
    assert.ok(!part.tile && part.contrast==null && part.common?.median==null && part.control?.median==null)
    if(part.status==='poor_coverage') assert.ok([part.common,part.control].some(z=>z.valid<20 || 2*z.valid<z.total))
    return
  }
  cohorts.get(COMPOSITE)[i]++
  recovered++
  assert.ok(part.spacing_m<=250 && Math.abs(part.common.median-part.control.median-part.contrast)<0.000001)
  for(const name of ['common','control','only_world','only_regional']) {
    const z=part[name]
    if (['common','control'].includes(name)) assert.ok(z.valid>=20 && 2*z.valid>=z.total)
    for (const side of ['before','after']) assert.equal(part[side].reduce((n,s)=>n+s[name],0),z.valid)
  }
  for(const side of ['before','after']) {
    const shots=part[side]
    assert.ok(shots.length>0 && shots.length<=8 && new Set(shots.map(s=>s.id)).size===shots.length)
    for (const s of shots) {
      const ms=side==='before'?Date.parse(part.first)-Date.parse(s.day):Date.parse(s.day)-Date.parse(part.last)
      assert.ok(ms>=86400000 && ms<=56*86400000)
      assert.match(s.id, {TM:/^L(T05|E07)_/, OLI:/^LC0[89]_/, MSI:/^S2[A-D]_/}[part.family])
      contributions++
    }
  }
  assert.ok(!tiles.has(part.tile))
  tiles.add(part.tile)
  const pixels=await readRaster(part)
  assert.ok(pixels.some(v=>v!==255) && pixels.every(v=>v===255 || v<=120))
  assert.equal(pixels.length,part.display[0]*part.display[1])
}
const measuredReview=[0,0]
let reviewCount=0, otherCount=0, thermalEmpty=0, thermalMissing=0
async function verifyFollowUp(info,other,src) {
  const t=info.thermalCheck
  assert.match(t.date,/^\d{4}-\d{2}-\d{2}$/)
  if(t.counts===null) {
    assert.ok(other)
    thermalMissing++
  } else {
    assert.equal(t.counts.length,15)
    for(const [m,v,low] of t.counts) assert.ok(m>=0 && v>=0 && low>=0 && low<=m+v)
    if(t.counts.every(([m,v])=>m+v===0)) thermalEmpty++
  }
  const r=info.revisit
  if(!r) return
  if(other) otherCount++
  else reviewCount++
  assert.equal(r.flags.includes('other'),other)
  assert.equal(r.collection,Number(r.first.slice(0,4))>=2016?'sentinel-2-l2a':'landsat-c2-l2')
  if(r.status!=='measured') {
    assert.equal(r.tile,undefined)
    assert.equal(r.contrast,undefined)
    return
  }
  if(!other) measuredReview[Number(src!=='effis')]++
  assert.ok(r.before.day<r.first && r.last<r.after.day)
  if(r.collection==='sentinel-2-l2a') {
    for(const scene of [r.before,r.after]) {
      assert.match(scene.metadata_sha256,/^[a-f0-9]{64}$/)
      assert.equal(scene.offsets.length,2)
    }
  } else if(info.status==='measured') {
    assert.notEqual(r.before.day,info.before.day)
    assert.notEqual(r.after.day,info.after.day)
  }
  assert.ok([r.common,r.control].every(z=>z.valid>=20 && 2*z.valid>=z.total))
  assert.ok(Math.abs(r.common.median-r.control.median-r.contrast)<1e-6)
  assert.ok(!tiles.has(r.tile))
  tiles.add(r.tile)
  const pixels=await readRaster(r)
  originals.set(r.tile,hash(pixels))
  assert.ok(pixels.some(n=>n!==255))
}
assert.deepEqual(await candidates('other-1234'), [])
let n = 0, links = 0, strict = 0
for (const src of Object.keys(edition.offsets)) {
  const { gunzipSync } = await import('node:zlib')
  const path = resolve(root, 'public/evidence', src + '-' + edition.files[src].slice(0,16) + '.bin')
  for (const [id, rows] of Object.entries(JSON.parse(gunzipSync(readFileSync(path))))) {
    assert.equal(regionalSource(id), src, id)
    assert.deepEqual(await candidates(id), rows)
    n++
    let previous = Infinity
    for (const pair of rows) {
      const [year,event,days,thermal,iou,priority,left,right,both,diagnostic]=pair
      assert.ok(Math.min(left,right,both)>=0 && both>0)
      assert.ok(Math.abs(both/(left+right+both)-iou/1e6)<0.00000056)
      if (diagnostic && !['example','extension'].includes(diagnostic.group)) audited++
      if (priority) {
        assert.ok(['strict','extension'].includes(diagnostic.group))
        checked++
        await verifyComposite(diagnostic,src)
        await verifyFollowUp(diagnostic,false,src)
        if (diagnostic.report?.status==='located') {
          const r=diagnostic.report
          assert.ok(Number.isFinite(r.lat) && Number.isFinite(r.lon))
          assert.equal(r.count,1)
          assert.equal(r.location,['neither','world','regional','both'][Number(!r.world_m)+2*Number(!r.regional_m)])
          points++
        }
        if (diagnostic.alternate) {
          const a=diagnostic.alternate
          assert.equal(regionalSource(a.record),src)
          assert.notEqual(a.record,id)
          assert.ok(a.distance_m<=100000 && a.choices>=1)
          assert.ok(Math.abs(a.common_ha/(a.only_world+a.only_regional+a.common_ha)-a.iou)<1e-6)
          other++
          if(a.thermalCheck) await verifyFollowUp(a,true,src)
          if (a.iou>=0.70) repeats++
        }
      }
      if (diagnostic?.status==='measured') {
        assert.ok(diagnostic.before.day<diagnostic.first && diagnostic.after.day>diagnostic.last)
        assert.ok(diagnostic.common.valid>=20 && diagnostic.control.valid>=20)
        assert.ok(Math.abs(diagnostic.common.median-diagnostic.control.median-diagnostic.contrast)<0.000001)
        const raster=await readContrast(pair)
        originals.set(diagnostic.tile,hash(raster))
        if (priority) {
          strictMeasured++
          const {a,b}=diagnostic.sectors
          assert.equal(a.valid+b.valid,diagnostic.control.valid)
          assert.equal(a.total+b.total,diagnostic.control.total)
        }
        const [w,h]=diagnostic.display ?? [diagnostic.width,diagnostic.height]
        assert.equal(raster.length,w*h)
        assert.ok(w<=diagnostic.width && h<=diagnostic.height)
        assert.ok(!tiles.has(diagnostic.tile))
        tiles.add(diagnostic.tile)
        assert.ok(raster.some(v=>v!==255))
        assert.ok(raster.every(v=>v===255 || v<=120))
        measured++
      }
      assert.ok(edition.annual[year] && event > 0 && days >= 2 && iou <= previous && iou >= 0 && iou <= 1000000)
      if (priority) assert.ok(thermal >= 2 && iou >= 700000 && rows.length === 1)
      previous = iou
      links++
      strict += priority
    }
  }
}
assert.deepEqual([n,links,strict], [37337,56660,2776])
console.log('24 years, 7 sources and', links, 'candidate pairs passed')

await filter(OPTICAL)
const [opticalEffis, opticalRegional] = await counts('scar','expanded')
assert.equal(audited,300)
assert.deepEqual([checked,points,other,repeats],[2776,1315,2647,50])
assert.equal(edition.strictStats.measured,strictMeasured)
assert.equal(opticalEffis+opticalRegional,measured)
assert.equal((await search('effis-209585'))[0].id,'effis-209585')
await filter(REPORT)
assert.deepEqual(await counts('scar','expanded'),[0,1315])
await filter(RECURRENT)
assert.deepEqual(await counts('scar','expanded'),[1,49])
assert.equal((await search('mtbs-10010348'))[0].id,'mtbs-10010348')
console.log('Verified',measured,'dNBR rasters,',audited,'pilot pairs,',checked,'strict pairs and',points,'points')

assert.deepEqual([reviewCount,otherCount,thermalEmpty,thermalMissing],[531,50,9,20])
await filter(REVISIT)
assert.deepEqual(await counts('scar','expanded'),measuredReview)
assert.equal((await search('effis-12400'))[0].id,'effis-12400')
assert.deepEqual(await search('effis-18688'),[])
console.log('Revisited',reviewCount,'+',otherCount,'records. Filtered by region:',measuredReview)

// The hash covers every decoded V1–V4 pixel, before the compression change.
assert.equal(originals.size,2769)
const baseline=[...originals.keys()].sort().map(k=>k+' '+originals.get(k)+'\n').join('')
assert.equal(hash(baseline),'cc2e2f5732f3188c9ae1c16bb6b4042f16adca4c1b8c42592698b79ee8ff6be9')
assert.equal(recovered+missing,258)
assert.equal(tiles.size,2769+recovered)
for(const [mask,expected] of cohorts) {
  assert.equal(evidenceMask(new URLSearchParams({evidence:evidenceParam(mask)})),mask)
  await filter(mask)
  assert.deepEqual(await counts('scar','expanded'),expected)
}
assert.equal(readFileSync(resolve(root,'public/evidence/acquisitions.csv'),'utf8').trim().split('\n').length,1+contributions)
console.log('Full pixel parity across',originals.size,'rasters. New pairs:',recovered,'unresolved:',missing,'scene contributions:',contributions)
