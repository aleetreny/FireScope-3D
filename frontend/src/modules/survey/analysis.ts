import type { Point, Step, Box } from '../../atlas/data'
import { inside } from '../../atlas/map/geo.ts'
import { elevation, gridSpacing, rad, type Grid } from '../twin3d/terrain.ts'
import { area, bounds, geodesic, gradient, local, unwrap } from './geometry.ts'

export interface Pixels {box: Box; cols: number; rows: number; data: Uint8Array}
export interface Reading {
  grid?: Grid | null
  cover?: Pixels
  spectral?: Pixels
  detections?: {lon:number;lat:number;time:string;sensor?:string;frp?:number|null}[]
  first?: Step
  last?: Step
}

export function pixel(pt:Point, field?:Pixels) {
  if(!field)return null
  const {box:[w,s,e,n],cols,rows,data}=field
  const [x,y]=unwrap(pt,(w+e)/2)
  if(x<w||x>=e||y<=s||y>n)return null
  return data[Math.floor((n-y)*rows/(n-s))*cols+Math.floor((x-w)*cols/(e-w))] || null
}
function seen(pt:Point,s?: Step){
  if(!s || (s.missing?.length && inside(pt,s.missing)))return null
  return s.rings.length ? inside(pt,s.rings) : null
}
export function inspect(point:Point, r:Reading){
  const v=pixel(point,r.spectral)
  return {height:r.grid?elevation(r.grid,point):null, slope:r.grid?gradient(r.grid,point):null,
    cover:pixel(point,r.cover),dnbr:v===null?null:(v-128)/63.5, before:seen(point,r.first),after:seen(point,r.last)}
}

// Equal angular sampling with latitude weights. Compare membership only on
// paired samples. Unknown support is kept separate from excluded coverage.
export function zone(vertices:Point[],r:Reading) {
  const path=local(vertices), rings=[path]
  const [w,s,e,n]=bounds(path)
  const planar=area(path)
  const hits = r.detections?.filter(p=>inside(unwrap([p.lon,p.lat],w),rings))
  const columns=128,rows=128
  const cover:Record<number,number>={}
  let all=0,known=0,height=0,slope=0,surface=0,spectral=0,dnbr=0,classified=0
  let common=0,gain=0,loss=0,newView=0,unknown=0,last=0,usable=0,samples=0
  for(let j=0;j<rows;j++){
    const y=s+(n-s)*(j+.5)/rows
    const weight=Math.cos(y*rad)
    for(let i=0;i<columns;i++){
      const p:Point=[w+(e-w)*(i+.5)/columns,y]
      if(!inside(p,rings))continue
      samples++
      all+=weight
      const v=inspect(p,r)
      if(v.height!=null&&v.slope){
        known+=weight
        height+=v.height*weight
        slope+=v.slope.degrees*weight
        surface+=v.slope.factor*weight
      }
      if(v.cover!==null){
        classified+=weight
        cover[v.cover]=(cover[v.cover]??0)+weight
      }
      if(v.dnbr!==null){
        spectral+=weight
        dnbr+=v.dnbr*weight
      }
      if(v.after!==null){usable+=weight;if(v.after)last+=weight}
      if(v.after!==null&&v.before!==null){
        common+=weight
        if(v.after&&!v.before)gain+=weight
        if(v.before&&!v.after)loss+=weight
      }else if(v.after&&v.before===null&&r.first?.missing?.length&&inside(p,r.first.missing))newView+=weight
      else unknown+=weight
    }
  }
  const unit=all?planar/all:0
  const dominant=Object.entries(cover).sort((a,b)=>b[1]-a[1])[0]
  return {planar,perimeter:traversalLength(path),samples,terrainFraction:all?known/all:null,
    height:known?height/known:null, slope:known?slope/known:null,
    surface:known&&known===all?surface*unit:null,
    pixels:hits?.length??null,shared:hits?.filter(h=>h.sensor?.includes(' · shared')).length??null,
    lowConfidence:hits?.filter(h=>h.sensor?.includes(' · low confidence')).length??null,
     coverFraction:all?classified/all:null,
    dominant:dominant?Number(dominant[0]):null, dominantPct:dominant?100*dominant[1]/classified:null,
    dnbr:spectral?dnbr/spectral:null, spectralFraction:all?spectral/all:null,
    inside:usable?last*unit:null, mappedFraction:all?usable/all:null,
    comparison:r.first&&r.last&&all?{common:common*unit,gain:common?gain*unit:null,
      loss:common?loss*unit:null,newView:r.first.missing?.length?newView*unit:null,
      unknown:unknown*unit,explicitMask:Boolean(r.first.missing?.length&&r.last.missing?.length)}:null}
}
function traversalLength(path:Point[]){
  return path.reduce((sum,p,i)=>sum+geodesic(p,path[(i+1)%path.length]),0)
}

// Curvature of a sphere, no atmospheric refraction. Vertical angles measured
// relative to the observer's horizontal tangent; unknown rays stay unknown.
export function viewshed(g:Grid,origin:Point,eye:number,target:number,radius:number){
  const h=elevation(g,origin)
  if(h===null || ![eye,target,radius].every(Number.isFinite)||Math.min(eye,target)<0||radius<=0)return null
  const spacing=gridSpacing(g)
  if(radius<spacing)return null
  const rays=180,steps=Math.min(240,Math.ceil(radius/spacing)),step=radius/steps
  const visible:Point[]=[], hidden:Point[]=[]
  let missing=0
  for(let i=0;i<rays;i++){
    const x=Math.sin(2*Math.PI*i/rays)/Math.cos(origin[1]*rad),y=Math.cos(2*Math.PI*i/rays)
    let horizon=-Infinity
    for(let j=1;j<=steps;j++){
      const d=step*j, offset=d/6371008.8/rad
      const p:Point=[origin[0]+x*offset,origin[1]+y*offset]
      const z=elevation(g,p)
      if(z===null){missing+=steps+1-j;break}
      const grade=(z-h-eye)/d-d/(2*6371008.8)
      ;(grade+target/d>=horizon?visible:hidden).push(p)
      horizon=Math.max(horizon,grade)
    }
  }
  return {visible,hidden,missing,step,rays,steps}
}

// Closest point on each local segment in the tangent plane, final ellipsoidal
// distance in metres. Scope is limited to features from loaded map tiles.
export function nearest(origin: Point, lines:Point[][]) {
  const c=Math.cos(origin[1]*rad)
  let point: Point | null=null, min=Infinity
  for(const vertices of lines){
    for(let i=0;i<vertices.length;i++){
      const [a,b]=unwrap(vertices[i],origin[0])
      const [x,y]=unwrap(vertices[i+1]??vertices[i],a)
      const dx=(x-a)*c,dy=y-b
      const t=Math.max(0,Math.min(1,((origin[0]-a)*c*dx+(origin[1]-b)*dy)/(dx*dx+dy*dy||1)))
      const q:Point=[a+t*(x-a),b+t*(y-b)]
      const d=((q[0]-origin[0])*c)**2+(q[1]-origin[1])**2
      if(d<min){min=d;point=q}
    }
  }
  return point?{point,metres:geodesic(origin,point)}:null
}
