// Draw a printable atlas plate from the repository's own geographic data.
// Run node frontend/scripts/social-card.mjs after npm ci --prefix frontend.
// Chrome, Georgia and the bundled Inter. No network requests or external tiles.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const root = resolve(import.meta.dirname, '../..')
const out = resolve(process.argv[2] || root + '/data/cache/social')
const read = file => JSON.parse(readFileSync(resolve(root, 'data/processed',file)))
const { countries } = read('geography/map.json')
const atlas = read('global-atlas/index.json')
const density = new Map()
for (const { file, count } of atlas.years) {
  let total = 0
  for (const [x,y,n] of read('global-atlas/'+file).grid) {
    const key = x+','+y
    density.set(key, (density.get(key) ?? 0) + n)
    total += n
  }
  if (total !== count) throw Error('Check the event grid in '+file)
}
const grid = Array.from(density, ([xy,n]) => [...xy.split(',').map(Number),n])
const font = readFileSync(root + '/frontend/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2').toString('base64')
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  const render = await page.evaluate(async ({ countries, grid, font }) => {
    const face = new FontFace('Inter', 'url(data:font/woff2;base64,' + font + ')', { weight: '100 900' })
    document.fonts.add(await face.load())
    const W = 1280, H = 640
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const c = canvas.getContext('2d')
    const ink = '#252a26', rust = '#b13720', ocean = '#b7c9c4', paper = '#f1ecdf'
    const rad = Math.PI/180
    const {sin,cos} = Math
    function line(x,y,x2,y2,style=ink,width=1) {
      c.strokeStyle=style; c.lineWidth=width
      c.beginPath(); c.moveTo(x,y); c.lineTo(x2,y2); c.stroke()
    }
    function ring(x,y,r,style,width,fill) {
      c.beginPath(); c.arc(x,y,r,0,Math.PI*2)
      if (fill) { c.fillStyle=fill; c.fill() }
      if (style) { c.strokeStyle=style; c.lineWidth=width; c.stroke() }
    }
    function type(text,x,y,style,colour=ink,spacing=0,align='left') {
      c.font=style; c.textAlign=align; c.letterSpacing=spacing+'px'
      c.fillStyle=colour; c.fillText(text,x,y)
    }
    c.fillStyle=paper; c.fillRect(0,0,W,H)
    // Double rules and marginal register of a bound atlas.
    for (const [inset,weight] of [[20,1.5],[25,.65]]) {
      c.lineWidth=weight; c.strokeStyle=ink
      c.strokeRect(inset,inset,W-inset*2,H-inset*2)
    }
    const cx=924,cy=320,R=248
    const tilt=20*rad
    const project = (lng,lat) => {
      const a=(lng+25)*rad,b=lat*rad
      const x=cos(b)*sin(a),y=sin(b)*cos(tilt)-cos(b)*cos(a)*sin(tilt)
      return [R*x,-R*y,sin(b)*sin(tilt)+cos(b)*cos(a)*cos(tilt)]
    }
    c.save()
    c.translate(cx,cy)
    ring(0,0,R+23,ink,1.2)
    ring(0,0,R+20,ink,.6)
    ring(0,0,R+10,ink,1)
    ring(0,0,R+4,ink,.65)
    for (let i=0;i<360;i++) {
      c.save(); c.rotate(i*rad)
      line(0,-R-10,0,-R-(i%5 ? 13 : 20),ink,i%5 ? .75 : 1.1)
      if (i%10===0) {
        c.beginPath(); c.arc(0,0,R+7,-Math.PI/2,-Math.PI/2+5*rad)
        c.lineWidth=5.5; c.strokeStyle=ink; c.stroke()
      }
      c.restore()
    }
    ring(0,0,R,null,0,ocean)
    c.save(); c.clip()
    c.rotate(-16*rad)
    for(let y=-R;y<R;y+=3) line(-R,y,R,y,'#42635d65',.65)
    // Rasterize the Natural Earth rings as a geographic mask, then project
    // the front hemisphere. Cut coastlines at the limb instead of joining
    // distant points with straight lines across the sea.
    const mask = new OffscreenCanvas(3600,1800).getContext('2d')
    mask.lineWidth=2.6; mask.strokeStyle='#555'; mask.fillStyle='#fff'
    for(const [,,,,rings] of countries) for(const ring of rings) {
      mask.beginPath()
      for(const [lng,lat] of ring) mask.lineTo((lng+180)*10,(90-lat)*10)
      mask.closePath(); mask.fill(); mask.stroke()
    }
    const land=mask.getImageData(0,0,3600,1800).data
    const S=3, size=R*2*S
    const sheet=new OffscreenCanvas(size,size)
    const sc=sheet.getContext('2d'), pixels=sc.createImageData(size,size)
    for(let j=0;j<size;j++) for(let i=0;i<size;i++) {
      const x=(i+.5)/(R*S)-1, y=1-(j+.5)/(R*S)
      if(x*x+y*y>=1) continue
      const z=Math.sqrt(1-x*x-y*y)
      const a=Math.atan2(x,z*cos(tilt)-y*sin(tilt))/rad-25
      const b=Math.asin(y*cos(tilt)+z*sin(tilt))/rad
      const offset=4*(Math.floor((90-b)*10)*3600+Math.floor((a+180)*10))
      const v=land[offset]
      if(!v) continue
      pixels.data.set(v>175 ? [235,223,190,255] : [65,70,56,255],4*(j*size+i))
    }
    sc.putImageData(pixels,0,0)
    c.imageSmoothingQuality='high'
    c.drawImage(sheet,-R,-R,2*R,2*R)
    function graticule(meridian,value) {
      c.beginPath()
      let visible=false
      for(let k=-180;k<=180;k+=.5) {
        if (meridian && Math.abs(k)>90) continue
        const [x,y,z]=meridian ? project(value,k) : project(k,value)
        if(z>=0) {
          if (visible) c.lineTo(x,y)
          else c.moveTo(x,y)
        }
        visible=z>=0
      }
      c.strokeStyle=value ? '#303c3699' : ink
      c.lineWidth=value ? .65 : 1.15
      c.stroke()
    }
    for(let i=-180;i<180;i+=15) graticule(true,i)
    for(let i=-75;i<=75;i+=15) graticule(false,i)
    // One symbol per occupied 1-degree cell. Area classes use the combined
    // annual counts, with a smaller footprint approaching the horizon.
    for (const [lng,lat,n] of grid) {
      const [x,y,z]=project(lng,lat)
      if (z<=0) continue
      const r = (n<10 ? .66 : n<100 ? 1.14 : n<1000 ? 1.72 : 2.3) * Math.sqrt(z*cos(lat*rad))
      ring(x,y,r,null,0,n<100?'#b73e21de':n<1000?'#cf3918':'#9d2515')
    }
    c.restore()
    ring(0,0,R,ink,1.8)
    c.restore()
    // Atlas mark from components/Icon.tsx.
    c.save(); c.translate(76,61); c.scale(2.8,2.8)
    for(const [path,colour] of [['M1 15L9 4l4 5 3-4 9 10z','#d2402a'],['M9 4l4 5-2.5 6H1z','#ea7a2c'],['M16 5l9 10h-7.5L14 8z','#f2b33d']]) {
      c.fillStyle=colour; c.fill(new Path2D(path))
    }
    c.restore()
    line(167,88,570,88,ink,1.5)
    line(167,93,570,93,ink,.65)
    type('Fireline',75,255,'bold 126px Georgia',ink,-2.5)
    type('Atlas',78,388,'bold 137px Georgia',rust,-3)
    type('Wildfire history in 3D',82,460,'italic 43px Georgia',ink,-.7)
    line(82,510,570,510,ink,1.2)
    for(let i=0;i<4;i++) ring(154+i*17,551,2+i*1.6,null,0,rust)
    type('Fewer',82,557,'italic 21px Georgia',ink)
    type('More records',224,557,'italic 21px Georgia',ink)
    type('JRC / GWIS  ·  GlobFire',570,557,'500 16px Inter',ink,0,'right')
    let jpg
    for(let quality=.94;quality>=.5;quality-=.02) {
      jpg=canvas.toDataURL('image/jpeg',quality).split(',')[1]
      if(jpg.length*3/4<99000) break
    }
    return {png:canvas.toDataURL().split(',')[1],jpg}
  },{ countries, grid, font })
  mkdirSync(out,{recursive:true})
  for(const [ext,raw] of Object.entries(render)) {
    const bytes=Buffer.from(raw,'base64')
    writeFileSync(resolve(out,'fireline-atlas.'+ext),bytes)
    console.log(ext,bytes.length)
  }
} finally { await browser.close() }
