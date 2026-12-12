import assert from 'node:assert/strict'
import {test} from 'node:test'
import {thermalMinutes} from './passes.ts'

const at = Date.parse('2018-02-26T12:44:00Z')/60000
const pixels = [
  [at, -0.01346, 44.05976, 210.36, 'N', 1],
  [at, -0.01239, 44.05646, 123.55, 'N', 1],
  [at, -0.01133, 44.05316, 123.55, 'N', 1],
  [at, -0.00755, 44.05727, 123.55, 'N', 0],
]
const profile = { firms: [['2018-02-26',4,1244,1244,'N',210.36]] }
test('Losse has four VIIRS pixels in one minute, including three flagged low', () => {
  const minutes = thermalMinutes(pixels,profile)
  assert.equal(minutes.length,1)
  assert.equal(minutes[0].pixels.length,4)
  assert.equal(minutes[0].utc,'2018-02-26T12:44:00.000Z')
  assert.equal(minutes[0].maxMW,210.36)
  assert.equal(minutes[0].low,3)
  assert.match(minutes[0].pixels[1].sensor,/low confidence/)
  assert.doesNotMatch(minutes[0].pixels[3].sensor,/low confidence/)
})
test('Separate minutes and preserve shared, prior, zero and low flags', () => {
  const previous = [at-1440, -0.01, 44, 0, 'Aqua', 7]
  const p = {firms: [['2018-02-25',1,1244,1244,'A',0],...profile.firms]}
  const list = thermalMinutes([previous, ...pixels],p)
  assert.deepEqual(list.map(x=>[x.prior,x.shared,x.maxMW,x.low]),[[true,1,0,1],[false,0,210.36,3]])
  assert.throws(()=>thermalMinutes([...pixels,previous],p))
})
test('A wrong date, missing day, invalid pixel or empty response cannot be displayed as an observation', () => {
  for (const invalid of [null,[],pixels.slice(1),[...pixels,...pixels],
    ...[[1,190],[2,91],[3,-1],[4,'other'],[5,8],[0,at-1440]].map(([k,v])=>[pixels[0].map((u,i)=>i===k?v:u),...pixels.slice(1)])])
    assert.throws(()=>thermalMinutes(invalid,profile))
  assert.throws(()=>thermalMinutes(pixels,{firms:null}))
})
