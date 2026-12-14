// Polygon imports can have 100,000 vertices. Sweep only overlapping edge
// boxes, then check the shells. No re-projection, repair or silent dropping.
import type { Point } from '../../atlas/data'
import {inside} from '../../atlas/map/geo.ts'
import {cross, overlaps} from '../survey/geometry.ts'

export function checkPolygon(rings: Point[][]) {
  type Edge={a:Point;b:Point;ring:number;i:number;left:number;right:number}
  const edges:Edge[]=[]
  let budget=8_000_000
  for(const [ring,path] of rings.entries()){
    for(let i=0;i<path.length-1;i++){
      const a=path[i], b=path[i+1], c=path[(i+2)%(path.length-1)]
      if(a[0]===b[0]&&a[1]===b[1]) throw Error('Duplicate point')
      if(cross(a,b,c)===0 && (a[0]-b[0])*(c[0]-b[0])+(a[1]-b[1])*(c[1]-b[1])>0)
        throw Error('Backtracking')
      edges.push({a,b,ring,i,left:Math.min(a[0],b[0]),right:Math.max(a[0],b[0])})
    }
  }
  edges.sort((a,b)=>a.left-b.left)
  const active=new Set<Edge>()
  for(const edge of edges){
    for(const other of active){
      if(--budget<0)throw Error('Too complex')
      if(other.right<edge.left){active.delete(other);continue}
      const delta=Math.abs(edge.i-other.i)
      if(edge.ring===other.ring&&(delta===1||delta===rings[edge.ring].length-2)) continue
      if(overlaps(edge.a,edge.b,other.a,other.b))throw Error('Crossing or touching rings')
    }
    active.add(edge)
  }
  const single=rings.map(r=>[r])
  for(let i=1;i<rings.length;i++){
    if(!inside(rings[i][0],single[0]))throw Error('Outside hole')
    for(let j=1;j<i;j++){
      if(--budget<0)throw Error('Too complex')
      if(inside(rings[i][0],single[j])||inside(rings[j][0],single[i]))throw Error('Nested holes')
    }
  }
}
