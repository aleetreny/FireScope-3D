import {strict as assert} from 'node:assert'
import test from 'node:test'
import {projectSchema, encodeProject,decodeProject,attach} from './project.ts'
import {draft,readSaved} from '../survey/measurements.ts'
import {key,readLibrary} from './records.ts'
const stamp='2025-01-01T00:00:00.000Z'
const id='effis//effis-216098'
const file=()=>({
 schema:projectSchema,id,name:'Camacha',created:stamp,source:'EFFIS',edition:'A',collections:['Islands'],
 notes:[{id:'local',body:'Site',at:'2023-04-01',point:[-16.855,32.69],created:stamp}],
 measurements:[{...draft('point'),uid:'point1',name:'P',created:stamp,points:[[0,0]],result:{h:0}}],
 view:{camera:{lon:-16.85,lat:32.69,zoom:13.2,bearing:-12,pitch:45},exaggeration:1.6,base:'map',basis:'capture',time:null,timestamp:'2023-04-01',step:0,layers:{scar:{on:false,opacity:0}},dateView:{cv:'side',cvd:'2d'}}
})
function storage(){
 const values=new Map()
 globalThis.localStorage={setItem:(k,v)=>values.set(k,v),getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k)}
 return values
}
test('portable project round trip incl zero, schema, truncation, invalid view, coordinates, safe query',async()=>{
 const raw=await encodeProject(file())
 assert.deepEqual(await decodeProject(raw),file())
 for(const body of [raw.slice(1),raw.replace('Camacha','Other'),raw.replace('/2','/3')])await assert.rejects(decodeProject(body))
 for(const change of [p=>p.view.camera.lat=100,p=>p.view.layers.scar.opacity=1.01,p=>p.notes[0].point[0]=999,p=>p.measurements[0].mode='__proto__',p=>p.view.dateView={case:'alien'},p=>p.view.time=Infinity,p=>p.schema='3']){
   const p=file();change(p);await assert.rejects(encodeProject(p))
 }
})
test('migration of legacy notebook, merge without overwrites and idempotent reopen',()=>{
 storage()
 const p=file(),old={...p.notes[0],body:'Earlier'}
 localStorage.setItem(key,JSON.stringify({notes:{[id]:[old]},books:[]}))
 assert.throws(()=>attach(p,'other','?'))
 for(let i=0;i<2;i++)attach(p,id,'?case=effis-216098')
 assert.deepEqual(readLibrary().notes[id].map(n=>n.body),['Earlier','Site'])
 assert.equal(readLibrary().books[0].items.length,1)
 assert.deepEqual(readSaved(id),p.measurements)
})
test('quota failure reverts notebook changes and preserves pre-existing work',()=>{
 const values=storage()
 const old='{"books":[],"notes":{}}'
 values.set(key,old)
 const save=localStorage.setItem
 localStorage.setItem=(k,v)=>{if(k!==key)throw Error('Quota');save(k,v)}
 assert.throws(()=>attach(file(),id,'?case=effis-216098'),/Quota/)
 assert.equal(localStorage.getItem(key),old)
 assert.equal(values.size,1)
})

test('Namespaced selection, cross-record measurements and damaged polygon imports', async()=>{
 const {importAreas}=await import('./records.ts')
 const {selection}=await import('../survey/session.ts')
 const ring=[[0,0],[8,0],[8,8],[0,8],[0,0]]
 const hole=[[1,1],[2,1],[2,2],[1,1]]
 const parse=coordinates=>importAreas('test',JSON.stringify({type:'Polygon',coordinates}))
 assert.equal(parse([ring,hole]).areas.length,1)
 for(const invalid of [[[[0,0],[5,3],[0,2],[2,0],[0,0]]],[hole,ring],[ring,hole,hole],[ring,[[1,1],[1,9],[2,2],[1,1]]]]){
  assert.throws(()=>parse(invalid))
 }
 storage()
 const p=file()
 p.selection={...draft('point'),points:[[0,0]]}
 const result=await decodeProject(await encodeProject(p))
 attach(result,id,'?case=effis-216098')
 assert.deepEqual(selection(id),p.selection)
 assert.equal(selection('other'),undefined)
 p.measurements[0].result={collection:'effis',caseId:'other'}
 await assert.rejects(encodeProject(p))
})
