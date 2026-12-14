import {strict as assert} from 'node:assert'
import test from 'node:test'
import {area, geodesic, invalid, traversal, gradient} from './geometry.ts'
import {inspect, zone, nearest, viewshed} from './analysis.ts'
import {measurementNumber} from '../../i18n/field.ts'
test('A small nonzero sector mean is distinct from zero and absent data',()=>{
  for(const locale of ['pt','en','es']){
    assert.equal(measurementNumber(locale,null,2),'—')
    for(const v of [-0,0])assert.equal(measurementNumber(locale,v,2),'0')
    for(const v of [-0.0049,0.0049])assert.equal(measurementNumber(locale,v,2),'≈0')
    assert.equal(measurementNumber(locale,-0.005,2),locale==='en'?'-0.01':'-0,01')
  }
})
const square=(x=0,y=0,w=.01,h=w)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]
const grid={values:Float32Array.from({length:121},(_,i)=>i%11*10),width:11,height:11,box:[0,0,.01,.01]}
const near=(actual,expected,epsilon)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<=epsilon,actual+' vs '+expected)
test('WGS84 pyproj.Geod reference, local rectangles including ±180, 1 mm distance, 1 m² area',()=>{
  for(const [x,y,length,a,perimeter] of [[-16.846,32.698,937.70290818,1039846.90354,4093.284949],[179.995,0,1113.19490793,1230907.20499,4437.87531568]]){
    const path=square(x,y).map(([x,y])=>[x>180?x-360:x,y])
    assert.equal(invalid(path,true),null)
    near(geodesic(path[0],path[1]),length,.001)
    near(area(path),a,1)
    near(area(path.toReversed()),a,1)
    near(zone(path,{}).perimeter,perimeter,.001)
  }
})
test('Reject bowties, spikes, repeated and absent points',()=>{
  const [a,b,c,d]=square()
  for(const path of [[a,b,d,c],[a,b,b,c],[a,b,a,d],[],[a,b,[NaN,0]]])assert.ok(invalid(path,true))
})
test('One in 11.12 eastward gradient, terrain and horizontal length, partial data',()=>{
  const p=traversal([[0,0],[.01,0]],grid)
  near(p.up,100,.0001)
  near(p.surface,Math.hypot(p.plan,100),.001)
  assert.equal(traversal([[0,0],[.02,0]],grid).surface,null)
  near(gradient(grid,[.005,.005]).aspect,270,.001)
  near(zone(square(),{grid}).surface/area(square()),Math.hypot(1,10/111.19508),.00001)
  assert.equal(zone(square(),{}).surface,null)
  assert.equal(gradient({...grid,values:new Float32Array(121)},[0,0]).aspect,null)
})
test('Sector statistics, unobserved area, paired change, new coverage, holes and multiple pieces',()=>{
  const field={box:grid.box,cols:2,rows:1,data:Uint8Array.of(128,0)}
  const first={rings:[square(0,0,.0025,.01)],missing:[square(.0075,0,.0025,.01)]}
  const last={rings:[square()],missing:[square(0,0,.00125,.01)]}
  const z=zone(square(),{first,last,grid,spectral:field,detections:[]})
  near(z.comparison.common/z.planar,.625,.0001)
  near(z.comparison.gain/z.planar,.5,.0001)
  near(z.comparison.newView/z.planar,.25,.0001)
  assert.equal(z.pixels,0)
  assert.equal(zone(square(),{}).pixels,null)
  near(z.spectralFraction,.5,.0001)
  assert.equal(z.dnbr,0)
  assert.equal(inspect([.002,.003],{grid}).height,20)
  const rings=[square(),square(.003,.003,.004),square(.02,.02)]
  for (const [p,q] of [[[.005,.005],false],[[.025,.025],true],[[.002,.002],true]])assert.equal(inspect(p,{last:{rings}}).after,q)
})
test('Closest point is on the edge, missing feature remains absent',()=>{
  near(nearest([0,0],[[[.01,-.01],[.01,.01]]]).metres,1113.1949,.001)
  assert.equal(nearest([0,0],[]),null)
})
test('Viewshed on a flat plane and behind a north-south ridge, unknown beyond grid',()=>{
  const values=new Float32Array(121)
  const g={...grid,values}
  assert.equal(viewshed(g,[.005,.005],1.7,0,360).hidden.length,0)
  for(let i=0;i<11;i++)values[11*i+6]=60
  const v=viewshed(g,[.005,.005],1.7,0,850)
  assert.ok(v.hidden.some(([x])=>x>.008))
  assert.ok(v.missing>0)
  assert.equal(viewshed(g,[.02,0],2,2,200),null)
})

import { canonical, draft, validDrawing } from './measurements.ts'
import { reliefLight } from '../twin3d/terrain.ts'
import { completeSequence } from './support.ts'
import { fieldTime } from '../proTools/records.ts'
import { parseInstant } from '../twoClocks/clock.ts'

test('Storage wraps longitude without changing the editor or its measured length',()=>{
 const input={...draft(),points:[[179.999,5],[180.001,5]]}
 const result=canonical(input)
 assert.equal(validDrawing(result),true)
 assert.ok(result.points[1][0]<0&&input.points[1][0]>180)
 near(traversal(input.points).plan,traversal(result.points).plan,.000001)
})
test('A horizontal plane reflects cos(45°), a slope normal to NW light is white',()=>{
 assert.equal(reliefLight(0,0),180)
 assert.equal(reliefLight(Math.SQRT1_2,Math.SQRT1_2),255)
 assert.equal(reliefLight(-1,-1),0)
})
test('No retrospective layers before all delivered maps, no rounding on export',()=>{
 const id='2025-08-21T03:38:39.755218Z'
 const p={clockMs:parseInstant(id),steps:[{},{},{}],knownSteps:[0,2],step:2}
 assert.equal(completeSequence(p),false)
 assert.equal(completeSequence({...p,knownSteps:[0,2,1],step:1}),true)
 assert.equal(fieldTime(p),id)
})

test('A missing terrain corner is not a zero or a known slope',()=>{
 const values=grid.values.slice()
 values[0]=NaN
 const g={...grid,values}
 const p=inspect([.0005,.0095],{grid:g})
 assert.equal(p.height,null)
 assert.equal(p.slope,null)
 const z=zone(square(),{grid:g})
 assert.ok(z.terrainFraction<1&&z.terrainFraction>.98)
 assert.equal(z.surface,null)
})
