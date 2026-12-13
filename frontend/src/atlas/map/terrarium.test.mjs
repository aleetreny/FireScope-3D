import test from 'node:test'
import assert from 'node:assert/strict'
import { resampleTerrarium } from './terrarium.ts'

const dem = (n, sample) => {
  const source = new Uint8ClampedArray(n*n*4)
  for (let i=0; i<n*n; i++) {
    const h = Math.round((sample(i%n, Math.floor(i/n))+32768)*256)
    source.set([h >> 16, (h >> 8) & 255, h & 255, 255], i*4)
  }
  return source
}
const height = (tile,i) => tile[4*i]*256 + tile[4*i+1] + tile[4*i+2]/256 - 32768
test('pixel-centred native heights round-trip, including negative heights and high-byte carries', () => {
  const source = dem(8,(x,y) => x*100.5 - y*82.125)
  assert.deepEqual(resampleTerrarium(source,8,1,0,0,8),source)
})
test('a planar hillside stays planar across all child seams and never overshoots the archived range', () => {
  const source = dem(16,(x,y) => 248 + 5*x - 3*y)
  for (const scale of [1,2,4,8,16,32]) {
    for (let y=0;y<scale;y++) for (let x=0;x<scale;x++) {
      const tile = resampleTerrarium(source,16,scale,x,y,16)
      const clamp = i => Math.max(0,Math.min(15,(i+0.5)/scale-0.5))
      for (let j=0;j<16;j++) for (let i=0;i<16;i++) {
        assert.equal(height(tile,j*16+i),248+5*clamp(x*16+i)-3*clamp(y*16+j))
      }
    }
  }
})
test('no-data inside the interpolation footprint rejects that child, other children still work', () => {
  const source = dem(8,()=>240)
  source[3] = 0
  assert.equal(resampleTerrarium(source,8,2,0,0,16),undefined)
  assert.equal(height(resampleTerrarium(source,8,2,1,1,16),0),240)
})
