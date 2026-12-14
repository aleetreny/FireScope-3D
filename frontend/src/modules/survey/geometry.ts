// Geographic calculations use unwrapped longitudes. Editor coordinates remain canonical.
import type {Point, Box} from '../../atlas/data'
import {distance, elevation, gridSpacing, rad, type Grid} from '../twin3d/terrain.ts'

export function unwrap(point:Point, origin:number):Point {
  return [point[0]+360*Math.round((origin-point[0])/360),point[1]]
}
export function bounds(points:Point[]):Box {
  const x=points.map(p=>p[0]), y=points.map(p=>p[1])
  return [Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)]
}
export function local(points:Point[]) {
  return points.map(p=>unwrap(p, points[0][0]))
}

const major=6378137, f=1/298.257223563, minor=major*(1-f)
// Inverse on the WGS84 ellipsoid (Vincenty). A non-convergent antipodal
// segment has no place in a local survey and must not silently change models.
export function geodesic(a:Point,b:Point) {
  const u=Math.atan((1-f)*Math.tan(a[1]*rad)), v=Math.atan((1-f)*Math.tan(b[1]*rad))
  const su=Math.sin(u),sv=Math.sin(v),cu=Math.cos(u),cv=Math.cos(v)
  const L=(unwrap(b,a[0])[0]-a[0])*rad
  let l=L
  for(let i=0;i<64;i++){
    const sin=Math.hypot(cv*Math.sin(l),cu*sv-su*cv*Math.cos(l))
    const cos=su*sv+cu*cv*Math.cos(l)
    if(sin===0)return cos>0?0:NaN
    const sigma=Math.atan2(sin,cos)
    const alpha=cu*cv*Math.sin(l)/sin
    const k=Math.max(0,1-alpha**2)
    const m=k>1e-15?cos-2*su*sv/k:0
    const C=f/16*k*(4+f*(4-3*k))
    const next=L+(1-C)*f*alpha*(sigma+C*sin*(m+C*cos*(2*m*m-1)))
    if(Math.abs(next-l)<1e-13){
      const q=k*(major**2-minor**2)/minor**2
      const A=1+q/16384*(4096+q*(-768+q*(320-175*q)))
      const B=q/1024*(256+q*(-128+q*(74-47*q)))
      const delta=B*sin*(m+B/4*(cos*(2*m*m-1)-B/6*m*(4*sin*sin-3)*(4*m*m-3)))
      return minor*A*(sigma-delta)
    }
    l=next
  }
  return NaN
}

export function cross(a:Point,b:Point,c:Point){
  return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
}
export function overlaps(a:Point,b:Point,c:Point,d:Point) {
  for(const i of [0,1])
    if(Math.max(a[i],b[i])<Math.min(c[i],d[i]) || Math.min(a[i],b[i])>Math.max(c[i],d[i]))return false
  return cross(a,b,c)*cross(a,b,d)<=0 && cross(c,d,a)*cross(c,d,b)<=0
}
export function invalid(points:Point[], polygon:boolean){
  if(points.length<(polygon?3:2))return 'short'
  if(points.some(([x,y])=>!Number.isFinite(x+y)||Math.abs(y)>90))return 'range'
  const path=local(points),n=path.length
  for(let i=0;i<(polygon?n:n-1);i++){
    const a=path[i],b=path[(i+1)%n]
    if(distance(a,b)<0.01)return 'repeat'
    if(!polygon)continue
    const c=path[(i+2)%n]
    if(cross(a,b,c)===0 && (a[0]-b[0])*(c[0]-b[0])+(a[1]-b[1])*(c[1]-b[1])>0)return 'cross'
    for(let j=i+2;j<n;j++){
      if(i===0&&j===n-1)continue
      if(overlaps(a,b,path[j],path[(j+1)%n]))return 'cross'
    }
  }
  const [w,s,e,north]=bounds(path)
  if(e-w>=180 || north-s>=90)return 'range'
  return polygon && area(path)<.01?'short':null
}
// Integral of the WGS84 surface element from the equator to latitude.
const e2=f*(2-f), eccentricity=Math.sqrt(e2)
function band(lat:number) {
  const u=Math.sin(lat*rad)
  return major**2*(1-e2)/2*(u/(1-e2*u*u)+Math.atanh(eccentricity*u)/eccentricity)
}
export function area(points:Point[]) {
  const path=local(points), base=band(path[0][1])
  let sum=0
  for(let i=0;i<path.length;i++){
    const a=path[i],b=path[(i+1)%path.length]
    sum+=(b[0]-a[0])*rad*((band(a[1])-base)+(band(b[1])-base)+4*(band((a[1]+b[1])/2)-base))/6
  }
  return Math.abs(sum)
}

export function traversal(points:Point[],grid?: Grid|null) {
  let plan=0, surface=0, up=0, down=0, covered=0
  const route=local(points)
  const intervals=route.slice(1).map((point,i)=>geodesic(route[i],point))
  const stride=Math.max(grid?gridSpacing(grid):1,intervals.reduce((a,b)=>a+b,0)/4096)
  const legs=intervals.map((length,i)=>{
    const start=route[i],end=route[i+1]
    plan+=length
    if(!grid)return {length,slope:null,terrain:null}
    const count=Math.ceil(length/stride)
    let prior=elevation(grid,start), along=0, rise=0, valid=true
    for(let j=1;j<=count;j++){
      const z=elevation(grid,[start[0]+(end[0]-start[0])*j/count,start[1]+(end[1]-start[1])*j/count])
      if(prior!==null&&z!==null){
        const dz=z-prior
        covered+=length/count
        along+=Math.hypot(length/count,dz)
        up+=Math.max(0,dz)
        down+=Math.max(0,-dz)
        rise+=dz
      }else valid=false
      prior=z
    }
    surface+=along
    return {length,slope:valid?Math.atan2(rise,length)/rad:null,terrain:valid?along:null}
  })
  const full=covered>0 && Math.abs(plan-covered)<1e-4
  return {plan, covered, surface:full?surface:null, up:full?up:null, down:full?down:null, legs}
}

export function gradient(grid:Grid,pt:Point) {
  const [w,s,e,n]=grid.box
  const [x,y]=unwrap(pt,(w+e)/2)
  const dx=(e-w)/(grid.width-1), dy=(n-s)/(grid.height-1)
  if (x<w||x>e||y<s||y>n)return null
  const i=Math.max(0,Math.min(grid.width-2,Math.floor((x-w)/dx)))
  const j=Math.max(0,Math.min(grid.height-2,Math.floor((n-y)/dy)))
  const k=j*grid.width+i, z=grid.values
  const east=(z[k+1]+z[k+grid.width+1]-z[k]-z[k+grid.width])/(2*distance([x,y],[x+dx,y]))
  const south=(z[k+grid.width]+z[k+grid.width+1]-z[k]-z[k+1])/(2*distance([x,y],[x,y-dy]))
  const magnitude=Math.hypot(east,south)
  if(!Number.isFinite(magnitude))return null
  const degrees=Math.atan(magnitude)/rad
  return {degrees,aspect:degrees<1?null:(360+Math.atan2(-east,south)/rad)%360, factor:Math.hypot(1,magnitude)}
}
