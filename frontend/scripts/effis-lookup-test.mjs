// Reconstruct all blocks offline, then exercise direct links through the real
// worker protocol without a globe, browser, network or separate distribution.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '..', '..')
execFileSync('python3', ['-m','distribution.effis_lookup','--check'], {cwd:root,stdio:'inherit'})
const pin = JSON.parse(readFileSync(resolve(root,'frontend/src/atlas/effisLookup.json')))
const base = 'https://data.example/' + pin.parent + '/atlas/'
const fast = 'https://data.example/' + pin.edition + '/atlas/effis-lookup/'
const block = n => readFileSync(resolve(root,'data/cache/effis-lookup/test',n+'.json.gz'))
const bundle = await build({
  entryPoints:[resolve(root,'frontend/src/atlas/corpus.worker.ts')],
  define:{'import.meta.env':JSON.stringify({BASE_URL:'./',VITE_DATA_BASE:base})},
  bundle:true, format:'esm', write:false,
})
let reply
const requests = []
globalThis.self = {
  location:{href:'https://site.example/app/assets/corpus.worker.js'},
  postMessage(message) { if (message.type==='reply') reply=message },
}
let serial=0
async function worker(mode='valid') {
  requests.length=0
  globalThis.fetch = async (input,options) => {
    const url=String(input)
    requests.push(url)
    if (url.startsWith(fast)) {
      const n=parseInt(url.slice(fast.length),10)
      if (mode==='503') return new Response(null,{status:503})
      if (mode==='timeout') return new Promise((_,reject)=>{
        options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true})
      })
      return new Response(block(mode==='mismatch' ? (n+1)%pin.hashes.length : n))
    }
    for (const name of ['effis/index.json','euro-atlas/index.json']) {
      if (url===base+name) return new Response(readFileSync(resolve(root,'frontend/public/atlas',name)))
    }
    throw Error('Unexpected URL '+url)
  }
  await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64')+'#'+serial++)
  return async key=>{
    reply=undefined
    await self.onmessage({data:{type:'record',id:1,base,key:'effis-'+key}})
    assert.ok(reply)
    assert.ifError(reply.error)
    return reply.value
  }
}
const read=await worker()
const samples=new Map()
for (let i=0; i<pin.hashes.length; i++) {
  const rows=JSON.parse(gunzipSync(block(i)))
  for (const [[key],link] of rows.filter(([,seq],j)=>seq||j===0)) {
    const entry=await read(key)
    assert.equal(entry.id,'effis-'+key)
    assert.equal(entry.sequence,link??undefined)
    samples.set(key,entry)
  }
}
for (const key of ['14935','209585','281119','227378','558947']) samples.set(key,await read(key))
assert.equal(samples.get('14935').name,'Losse')
assert.equal(samples.get('227378').steps,0)
assert.equal(await read('9999999999'),null)
assert.equal(await read('14935x'),null)
assert.ok(requests.every(url=>url.startsWith(fast)))
for (const mode of ['mismatch','503','timeout']) {
  const fallback=await worker(mode)
  assert.deepEqual(await fallback('14935'),samples.get('14935'))
  assert.equal(requests.filter(url=>url.startsWith(fast)).length,1)
  assert.equal(requests.filter(url=>url===base+'effis/index.json').length,1)
  for (const [key,entry] of samples) assert.deepEqual(await fallback(key),entry)
  assert.equal(requests.length,3,'The full index already in memory must be reused')
}
console.log(samples.size,'records identical, including all linked series. Hash mismatch, 503, timeout and loaded index passed.')
