// Full offline build. Staging is swapped in only after every partition is hash-verified.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root=fileURLToPath(new URL('../../',import.meta.url))
const {tag,assets}=JSON.parse(readFileSync(join(root,'infra/research.json'),'utf-8'))
const cache=join(root,'data/cache/research',tag)
const out=join(root,'frontend/public/atlas/v2')
const tmp=out+'.staging'
const valid=async(path,asset)=>{
  if(!existsSync(path)||statSync(path).size!==asset.bytes) return false
  const hash=createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')===asset.sha256
}
if(!/^[a-z0-9.-]+$/.test(tag)||!assets.length) throw Error('Missing research edition')
mkdirSync(cache,{recursive:true})
rmSync(tmp,{recursive:true,force:true})
mkdirSync(tmp,{recursive:true})
for(const asset of assets){
  const {file}=asset
  if(!/^[a-z0-9-]+\.zip$/.test(file)) throw Error('Invalid package name')
  const path=join(cache,file)
  if(!await valid(path,asset)){
    const url='https://github.com/aleetreny/fireline-atlas/releases/download/'+tag+'/'+file
    execFileSync('curl',['-fsSL','--retry','4','-o',path+'.part',url])
    if(!await valid(path+'.part',asset)) throw Error('Published bytes do not match '+file)
    renameSync(path+'.part',path)
  }
  execFileSync('unzip',['-oq',path,'-d',tmp])
  console.log('Verified '+file)
}
rmSync(out,{recursive:true,force:true})
renameSync(tmp,out)
