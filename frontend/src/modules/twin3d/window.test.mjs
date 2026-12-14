import test from 'node:test'
import assert from 'node:assert/strict'
import {tilePlan,studyWindow,reconstruct} from './window.ts'
import {elevation,gridSpacing} from './terrain.ts'
import {terrainTiff} from '../proTools/tiff.ts'

test('Terrain projection, limits, seam continuity, no overzoom',async()=>{
  const frame=studyWindow([-.001,-.001,.001,.001])
  const plan=tilePlan(frame,256,14)
  assert.equal(plan.zoom,14)
  assert.equal(plan.tiles.length,4)
  const image=async(x,y,z)=>{
    const buf=new Uint8ClampedArray(256*256*4)
    for(let j=0;j<256;j++)for(let i=0;i<256;i++){
      const h=300.5+((x+y-2**z)*256+i+j+1)/4
      buf.set([(h+32768)>>8,Math.floor(h)%256,(h%1)*256,255],(j*256+i)*4)
    }
    return buf
  }
  const g=await reconstruct(plan,'test',image)
  assert.ok(gridSpacing(g)>9 && gridSpacing(g)<10)
  assert.ok(Math.abs(elevation(g,[0,0])-300.5)<.0001)
  assert.ok(Math.abs(elevation(g,[.001,0])-300.5-.001/360*plan.scale/4)<.0001)
  await assert.rejects(reconstruct(plan,'test',async()=>new Uint8ClampedArray(256*256*4)))
  assert.throws(()=>studyWindow([-180,-1,180,1]))
  const view=new DataView(terrainTiff(g))
  assert.equal(view.getFloat32(512,true),g.values[0])
  assert.equal(view.byteLength,512+g.values.byteLength)
})
test('Antimeridian windows wrap tile requests, without clamping longitude',async()=>{
  const p=tilePlan(studyWindow([179.999,2,180.001,2.001]),512,12)
  const g=await reconstruct(p,'test',async(x)=>{
    assert.ok([4095,0].includes(x))
    const img=new Uint8ClampedArray(512*512*4)
    for(let i=0;i<img.length;i+=4)img.set([128,0,0,255],i)
    return img
  })
  assert.equal(elevation(g,[-179.999,2]),0)
})
