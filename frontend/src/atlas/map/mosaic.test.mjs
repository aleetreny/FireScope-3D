import test from 'node:test'
import assert from 'node:assert/strict'
import { mosaicRequest, mosaicTemplate, emptyMosaic, readMosaic } from './mosaic.ts'

const tile = (x,y,z=14) => mosaicTemplate.replace('{x}',x).replace('{y}',y).replace('{z}',z)
test('only EOX in the affected date-line band uses the supplement', () => {
  for (const x of [4,16368]) assert.equal(mosaicRequest(tile(x,4010)).url, 'fireline-mosaic://14/'+x+'/4010')
  for (const u of [tile(7784,6111),tile(4,8192),tile(4,4010,7),tile(4,4010).replace('eox.at','other.invalid')]) {
    assert.equal(mosaicRequest(u), undefined)
  }
})
test('preserve even faint detail in bright or dark tiles', () => {
  assert.equal(emptyMosaic(Uint8ClampedArray.of(255,255,255,255,0,0,0,0)),true)
  assert.equal(emptyMosaic(Uint8ClampedArray.of(255,255,255,255,254,255,255,255)),false)
  assert.equal(emptyMosaic(Uint8ClampedArray.of(0,0,0,255)),false)
})
test('keep valid primary, request identical WMTS coordinates on white and handle cancellation', async t => {
  const calls=[]
  let white=false, down=false, abort=false
  const controller=new AbortController()
  const address=mosaicRequest(tile(4,4010)).url
  const get=async()=>new Uint8Array((await readMosaic(address,controller.signal)).data)[0]
  t.mock.method(globalThis,'fetch',async u=>{
    calls.push(u)
    if (u===tile(4,4010)) return new Response(Uint8Array.of(1))
    const params=new URL(u).searchParams
    assert.equal(params.get('tilematrix'),'14')
    assert.equal(params.get('tilecol'),'4')
    assert.equal(params.get('tilerow'),'4010')
    if (abort) controller.abort()
    controller.signal.throwIfAborted()
    return down ? new Response(null,{status:503}) : new Response(Uint8Array.of(2),{headers:{'content-type':'image/png'}})
  })
  globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}})
  globalThis.document={createElement:()=>({getContext:()=>({drawImage(){},getImageData:()=>({data:Uint8ClampedArray.of(white?255:230,255,255,255)})})})}
  t.after(()=>{delete globalThis.createImageBitmap; delete globalThis.document})
  assert.equal(await get(),1)
  assert.equal(calls.length,1)
  white=true
  assert.equal(await get(),2)
  assert.equal(calls.length,3)
  down=true
  assert.equal(await get(),1)
  abort=true
  await assert.rejects(get,{name:'AbortError'})
})

test('reject HTTP 200 empty body or XML/HTML error payloads in readMosaic', async t => {
  const address = mosaicRequest(tile(4, 4010)).url
  let mode = 'empty'
  t.mock.method(globalThis, 'fetch', async () => {
    if (mode === 'empty') return new Response(new Uint8Array(0), { status: 200, headers: { 'content-type': 'image/jpeg' } })
    return new Response('<Exception>error</Exception>', { status: 200, headers: { 'content-type': 'text/xml' } })
  })
  await assert.rejects(readMosaic(address, new AbortController().signal), /Empty satellite tile/)
  mode = 'xml'
  await assert.rejects(readMosaic(address, new AbortController().signal), /Satellite tile unavailable/)
})
