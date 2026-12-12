import assert from 'node:assert/strict'
import {test} from 'node:test'
import {crop, maskPhoto, fadeMargin} from './sceneLayer.ts'
import {sentinelCandidates} from './sceneSearch.ts'

test('Both dates share a square Web Mercator grid enclosing the full frame', () => {
  const project = lat => Math.asinh(Math.tan(lat * Math.PI / 180)) * 180 / Math.PI
  for (const frame of [[-0.02,44.05,0,44.07], [-7,42,-6.55,42.04],[24,72,24.1,72.17]]) {
    const area = crop(frame)
    const [w,s,e,n] = area.box
    assert.deepEqual(area,crop(frame))
    assert.ok(w < frame[0] && s < frame[1] && e > frame[2] && n > frame[3])
    assert.ok(Math.abs(e - w - (project(n) - project(s))) < 1e-10)
    assert.ok(area.size <= 1280 && area.size >= 200)
  }
  for (const box of [[179.99,5,180,6],[0,85,1,86],[15,20,25,30],[NaN,0,1,1]]) assert.equal(crop(box), undefined)
})

test('SCL exclusions, partial alpha and missing RGB cannot mix dates on the map', () => {
  const mask = Uint8ClampedArray.from([4,5,6,0,1,2,3,7,8,9,10,11,4,4].flatMap(v=>[v,v,v,255]))
  const rgb = new Uint8ClampedArray(mask.length).fill(255)
  mask[mask.length - 1] = 0
  rgb[rgb.length - 5] = 32
  assert.equal(maskPhoto(mask,rgb),3/14)
  for (let i=0;i<14;i++)
    assert.deepEqual([...rgb.slice(i*4,i*4+4)],i<3 ? [255,255,255,255] : [56,59,62,255])
  assert.throws(()=>maskPhoto(mask, rgb.slice(4)))
})

test('The optical layer excludes the fire day and never substitutes another sensor', async t => {
  const query = {lon:0,lat:44,start:'2018-02-26',end:'2018-02-26'}
  const scene = (day, collection='sentinel-2-l2a') => ({
    collection, id:'S2B_'+day, properties:{ datetime:day+'T11:30:00Z',platform:'sentinel-2b' },
    geometry:{type:'Polygon',coordinates:[[[-1,43],[1,43],[1,45],[-1,45],[-1,43]]]},
  })
  const features = [scene('2018-02-25'),scene('2018-02-26'),scene('2018-02-27'),scene('2018-03-02','landsat-c2-l2'),scene('2017-07-05')]
  const spy = t.mock.method(globalThis,'fetch',async () => Response.json({features}))
  const signal = new AbortController().signal
  assert.deepEqual(await sentinelCandidates({...query,start:'2014',end:'2014'},'before',signal),[])
  assert.equal(spy.mock.callCount(),0)
  for (const [side,day] of [['before','2018-02-25'],['after','2018-02-27']]) {
    const result = await sentinelCandidates(query,side,signal)
    assert.deepEqual(result.map(item=>item.time.slice(0,10)),[day])
  }
})

test('Feathering affects only the margin outside the perimeter, including on polar frames', () => {
  const size = 200
  const rgb = new Uint8ClampedArray(size * size * 4).fill(255)
  fadeMargin(size, rgb)
  const alpha = (x, y) => rgb[4 * (y * size + x) + 3]
  assert.equal(alpha(0,90),0)
  assert.equal(alpha(189,90),128)
  assert.equal(alpha(90,10),128)
  for (let y=20; y<180; y++) for (let x=20;x<180;x++) assert.equal(alpha(x,y),255)
})
