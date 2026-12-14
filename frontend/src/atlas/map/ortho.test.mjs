import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FRANCE_METRO_FOOTPRINT,
  MADEIRA_FOOTPRINT,
  PORTUGAL_CONTINENT_FOOTPRINT,
  SPAIN_FOOTPRINT,
  US_FOOTPRINT,
  footprintInBox,
  pointInFootprint,
  tileCoreInsideFootprint,
} from './orthoFootprints.ts'
import {
  classifyTilePixels,
  evaluatePhotoTile,
  isValidImageStructure,
  madeiraOrtho,
  tileCoordsFromUrl,
  tileKeyFromCanonical,
  tileKeyFromUrl,
} from './orthoTile.ts'
import { photoRequest, readPhoto, resetPhotoState, stagePhoto } from './photo.ts'

const MERCATOR_EDGE = 20037508.342789244

function wmsTileUrl(template, z, x, y) {
  const step = (MERCATOR_EDGE * 2) / 2 ** z
  const w = x * step - MERCATOR_EDGE
  const n = MERCATOR_EDGE - y * step
  return template.replace('{bbox-epsg-3857}', `${w},${n - step},${w + step},${n}`)
}

function lonLatToTile(lon, lat, z) {
  const n = 2 ** z
  const x = Math.floor(((lon + 180) / 360) * n)
  const r = (lat * Math.PI) / 180
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)
  return [x, y]
}

// Minimal valid structural PNG (magic + IEND) and JPEG (SOI + EOI) buffers for unit tests.
const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
])
const TRUNCATED_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
const VALID_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9])
const TRUNCATED_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])

function installPixelDecoder(t, rgbaFn) {
  globalThis.createImageBitmap = async (blob) => ({ width: 2, height: 2, blob, close() {} })
  globalThis.OffscreenCanvas = class {
    constructor(w, h) {
      this.width = w
      this.height = h
      this.bitmap = null
    }
    getContext() {
      return {
        drawImage: (bmp) => {
          this.bitmap = bmp
        },
        getImageData: () => ({ data: rgbaFn(this.bitmap) }),
      }
    }
  }
  t.after(() => {
    delete globalThis.createImageBitmap
    delete globalThis.OffscreenCanvas
  })
}

test('Madeira real footprint covers Camacha, Madeira extremes, Porto Santo and Desertas while excluding ocean, Selvagens and Azores', () => {
  // Inside real DROTe 2023 Ortos coverage
  const inside = [
    ['Camacha effis-216098', -16.846443, 32.698446],
    ['Serra de Água effis-238789', -16.998263, 32.726074],
    ['Ponta do Pargo effis-222534', -17.215111, 32.810593],
    ['Porto Moniz effis-223661', -17.182415, 32.849326],
    ['Ponta de São Lourenço', -16.665, 32.742],
    ['Funchal coast', -16.909, 32.648],
    ['Porto Santo', -16.34, 33.065],
    ['Desertas (Deserta Grande)', -16.506, 32.515],
  ]
  for (const [name, lon, lat] of inside) {
    assert.equal(pointInFootprint(lon, lat, MADEIRA_FOOTPRINT, MADEIRA_FOOTPRINT.borderMargin), true, `${name} should be inside Madeira`)
  }

  // Outside real coverage (ocean channels, Selvagens, Azores, continental PT)
  const outside = [
    ['Ocean between Madeira & Porto Santo', -16.55, 32.9],
    ['Ocean between Madeira & Desertas', -16.62, 32.6],
    ['Ocean west of Madeira', -17.35, 32.78],
    ['Ilhas Selvagens', -15.867, 30.145],
    ['Azores Pico effis-272215', -28.339287, 38.511316],
    ['Cabreiro continental PT', -8.411266, 41.955678],
  ]
  for (const [name, lon, lat] of outside) {
    assert.equal(pointInFootprint(lon, lat, MADEIRA_FOOTPRINT, MADEIRA_FOOTPRINT.borderMargin), false, `${name} should be outside Madeira`)
  }

  // Viewport visibility stops requesting tiles in open sea between islands
  assert.equal(footprintInBox([-16.86, 32.69, -16.83, 32.71], MADEIRA_FOOTPRINT), true)
  assert.equal(footprintInBox([-16.6, 32.86, -16.48, 32.95], MADEIRA_FOOTPRINT), false)
  assert.equal(footprintInBox([-15.95, 30.05, -15.75, 30.25], MADEIRA_FOOTPRINT), false)
})

test('Continental Portugal, France, Spain and US footprints separate border cases accurately', () => {
  // Cabreiro (PT) vs Ourense/Laza (ES)
  assert.equal(pointInFootprint(-8.411266, 41.955678, PORTUGAL_CONTINENT_FOOTPRINT, PORTUGAL_CONTINENT_FOOTPRINT.borderMargin), true)
  assert.equal(pointInFootprint(-7.46, 42.06, PORTUGAL_CONTINENT_FOOTPRINT), false)
  assert.equal(pointInFootprint(-7.46, 42.06, SPAIN_FOOTPRINT), true)
  // Madeira and Azores are outside Continental PT
  assert.equal(pointInFootprint(-16.846443, 32.698446, PORTUGAL_CONTINENT_FOOTPRINT, 0.08), false)
  assert.equal(pointInFootprint(-28.339, 38.511, PORTUGAL_CONTINENT_FOOTPRINT, 0.08), false)
  // Losse (FR), Corsica, Belle-Île vs Spain/Italy
  assert.equal(pointInFootprint(-0.009813, 44.058995, FRANCE_METRO_FOOTPRINT), true)
  assert.equal(pointInFootprint(9.1, 42.1, FRANCE_METRO_FOOTPRINT), true)
  assert.equal(pointInFootprint(-3.15, 47.31, FRANCE_METRO_FOOTPRINT), true)
  assert.equal(pointInFootprint(8.875, 39.22, FRANCE_METRO_FOOTPRINT, 0.12), false)
  // US Antelope CA + Hawaii vs Canada/Mexico
  assert.equal(pointInFootprint(-121.770454, 41.605025, US_FOOTPRINT), true)
  assert.equal(pointInFootprint(-155.5, 19.6, US_FOOTPRINT), true)
  assert.equal(pointInFootprint(-121.5, 51.0, US_FOOTPRINT), false)
  assert.equal(pointInFootprint(-105.0, 24.0, US_FOOTPRINT), false)
})

test('tileCoordsFromUrl and canonical keys align for WMS, WMTS and XYZ providers', () => {
  const tpl = madeiraOrtho(512)
  const [x, y] = lonLatToTile(-16.846443, 32.698446, 16)
  const url = wmsTileUrl(tpl, 16, x, y)
  const parsed = tileCoordsFromUrl(url)
  assert.equal(parsed.z, 16)
  assert.equal(parsed.x, x)
  assert.equal(parsed.y, y)
  assert.equal(tileKeyFromUrl(url), tileKeyFromCanonical(tpl, 16, x, y))
  assert.equal(tileCoreInsideFootprint(parsed.box, MADEIRA_FOOTPRINT), true)

  // Open ocean tile between Madeira and Porto Santo is outside core land
  const [ox, oy] = lonLatToTile(-16.55, 32.9, 14)
  const oceanParsed = tileCoordsFromUrl(wmsTileUrl(tpl, 14, ox, oy))
  assert.equal(tileCoreInsideFootprint(oceanParsed.box, MADEIRA_FOOTPRINT), false)

  // WMTS (IGN-F) and XYZ (USGS)
  const frTpl = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILECOL={x}&TILEROW={y}&FORMAT=image/jpeg'
  const frUrl = frTpl.replace('{z}', '15').replace('{x}', '16383').replace('{y}', '11895')
  assert.equal(tileKeyFromUrl(frUrl), tileKeyFromCanonical(frTpl, 15, 16383, 11895))

  const usTpl = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'
  const usUrl = usTpl.replace('{z}', '15').replace('{y}', '12169').replace('{x}', '5299')
  assert.equal(tileKeyFromUrl(usUrl), tileKeyFromCanonical(usTpl, 15, 5299, 12169))
})

test('structural and pixel classifiers detect corrupt, transparent, white, black, gray and real tiles', () => {
  assert.equal(isValidImageStructure(VALID_PNG, 'image/png'), true)
  assert.equal(isValidImageStructure(TRUNCATED_PNG, 'image/png'), false)
  assert.equal(isValidImageStructure(VALID_JPEG, 'image/jpeg'), true)
  assert.equal(isValidImageStructure(TRUNCATED_JPEG, 'image/jpeg'), false)
  assert.equal(isValidImageStructure(new TextEncoder().encode('<ServiceException/>'), 'image/png'), false)

  assert.equal(classifyTilePixels(Uint8ClampedArray.of(0, 0, 0, 0, 255, 255, 255, 0)), 'transparent')
  assert.equal(classifyTilePixels(Uint8ClampedArray.of(255, 255, 255, 255, 254, 255, 254, 255)), 'blank-white')
  assert.equal(classifyTilePixels(Uint8ClampedArray.of(0, 0, 0, 255, 1, 0, 1, 255)), 'blank-black')
  assert.equal(classifyTilePixels(Uint8ClampedArray.of(128, 128, 128, 255, 128, 128, 128, 255)), 'blank-gray')
  // Synthetic flat chromatic QA tile (#819f63) is not treated as an achromatic blank error
  assert.equal(classifyTilePixels(Uint8ClampedArray.of(129, 159, 99, 255, 129, 159, 99, 255)), 'uniform-fill')
  // Partial coastal tile with transparent sea + textured land is real content
  assert.equal(classifyTilePixels(Uint8ClampedArray.of(0, 0, 0, 0, 48, 86, 42, 255, 72, 104, 60, 255)), 'content')
  // Real snow with subtle contrast is preserved
  assert.equal(classifyTilePixels(Uint8ClampedArray.of(255, 255, 255, 255, 240, 244, 248, 255)), 'content')
})

test('readPhoto intercepts Madeira WMS, rejects HTTP 200 empty/blank/corrupt tiles inside coverage and allows edge ocean transparency', async (t) => {
  resetPhotoState()
  const tpl = madeiraOrtho(512)
  const [cx, cy] = lonLatToTile(-16.846443, 32.698446, 16)
  const camachaUrl = wmsTileUrl(tpl, 16, cx, cy)
  const [ox, oy] = lonLatToTile(-16.55, 32.9, 14)
  const oceanUrl = wmsTileUrl(tpl, 14, ox, oy)

  assert.equal(photoRequest(camachaUrl)?.url, 'fireline-photo://' + camachaUrl)

  let pixelMode = 'content'
  installPixelDecoder(t, () => {
    if (pixelMode === 'transparent') return Uint8ClampedArray.of(0, 0, 0, 0, 0, 0, 0, 0)
    if (pixelMode === 'white') return Uint8ClampedArray.of(255, 255, 255, 255, 255, 255, 255, 255)
    if (pixelMode === 'black') return Uint8ClampedArray.of(0, 0, 0, 255, 0, 0, 0, 255)
    return Uint8ClampedArray.of(42, 85, 39, 255, 90, 118, 70, 255)
  })

  let responseFactory = () => new Response(VALID_PNG, { status: 200, headers: { 'content-type': 'image/png' } })
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return responseFactory()
  })

  // 1. Valid Madeira land tile passes
  const ok = await readPhoto(photoRequest(camachaUrl).url, new AbortController().signal)
  assert.equal(ok.data.byteLength, VALID_PNG.byteLength)

  // 2. HTTP 200 100% transparent PNG over Camacha (inside core land) is rejected without retry storm
  pixelMode = 'transparent'
  calls = 0
  await assert.rejects(readPhoto(photoRequest(camachaUrl).url, new AbortController().signal), /transparent-in-coverage/)
  assert.equal(calls, 1)

  // 3. HTTP 200 100% transparent PNG over open Atlantic (outside core land) is accepted as valid edge transparency
  const edge = await readPhoto(photoRequest(oceanUrl).url, new AbortController().signal)
  assert.equal(edge.data.byteLength, VALID_PNG.byteLength)

  // 4. HTTP 200 solid-white JPEG and solid-black PNG over Madeira are rejected
  pixelMode = 'white'
  responseFactory = () => new Response(VALID_JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } })
  await assert.rejects(readPhoto(photoRequest(camachaUrl).url, new AbortController().signal), /blank-white/)

  pixelMode = 'black'
  responseFactory = () => new Response(VALID_PNG, { status: 200, headers: { 'content-type': 'image/png' } })
  await assert.rejects(readPhoto(photoRequest(camachaUrl).url, new AbortController().signal), /blank-black/)

  // 5. HTTP 200 XML ServiceException and truncated PNG are rejected
  pixelMode = 'content'
  responseFactory = () => new Response('<ServiceExceptionReport/>', { status: 200, headers: { 'content-type': 'text/xml' } })
  await assert.rejects(readPhoto(photoRequest(camachaUrl).url, new AbortController().signal), /Imagery unavailable/)

  calls = 0
  responseFactory = () => new Response(TRUNCATED_PNG, { status: 200, headers: { 'content-type': 'image/png' } })
  await assert.rejects(readPhoto(photoRequest(camachaUrl).url, new AbortController().signal), /corrupt-image/)
  assert.equal(calls, 2, 'corrupt HTTP 200 gets one bounded retry before failing')

  // 6. EOX snow white tile is preserved while EOX black nodata is rejected
  const eoxUrl = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/14/3386/6280.jpg'
  pixelMode = 'white'
  assert.equal((await evaluatePhotoTile(eoxUrl, VALID_JPEG.buffer, 'image/jpeg')).ok, true)
  pixelMode = 'black'
  assert.equal((await evaluatePhotoTile(eoxUrl, VALID_JPEG.buffer, 'image/jpeg')).ok, false)

  // 7. Cancellation aborts cleanly without tripping provider outage circuit breaker
  resetPhotoState()
  const ac = new AbortController()
  ac.abort()
  await assert.rejects(readPhoto(photoRequest(camachaUrl).url, ac.signal), { name: 'AbortError' })
})

test('stagePhoto suppresses partial mosaics, rejects all-transparent viewports, keeps coastal views and recovers on retry', async (t) => {
  resetPhotoState()
  const prevWindow = globalThis.window
  globalThis.window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener() {},
    removeEventListener() {},
  }
  t.after(() => {
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
  })

  const tpl = madeiraOrtho(512)
  const overviewTpl = tpl.replace(/(WIDTH|HEIGHT)=\d+/g, '$1=384')
  const [cx, cy] = lonLatToTile(-16.846443, 32.698446, 16)
  const [ox, oy] = lonLatToTile(-16.55, 32.9, 14)

  // Prime tileContent via readPhoto so stagePhoto sees real content vs edge transparency.
  let nextPixel = 'content'
  installPixelDecoder(t, () =>
    nextPixel === 'transparent'
      ? Uint8ClampedArray.of(0, 0, 0, 0, 0, 0, 0, 0)
      : Uint8ClampedArray.of(48, 92, 44, 255, 84, 114, 68, 255),
  )
  t.mock.method(globalThis, 'fetch', async () => new Response(VALID_PNG, { status: 200, headers: { 'content-type': 'image/png' } }))

  // Record 2 ocean transparent tiles and 2 land content tiles.
  nextPixel = 'transparent'
  await readPhoto(photoRequest(wmsTileUrl(overviewTpl, 14, ox, oy)).url, new AbortController().signal)
  await readPhoto(photoRequest(wmsTileUrl(tpl, 14, ox, oy)).url, new AbortController().signal)
  nextPixel = 'content'
  await readPhoto(photoRequest(wmsTileUrl(overviewTpl, 14, cx >> 2, cy >> 2)).url, new AbortController().signal)
  await readPhoto(photoRequest(wmsTileUrl(tpl, 16, cx, cy)).url, new AbortController().signal)

  function makeTile(z, x, y, loaded) {
    return {
      tileID: {
        canonical: { z, x, y },
        overscaledZ: z,
        scaledTo: (pz) => ({ canonical: { z: pz, x: x >> (z - pz), y: y >> (z - pz) } }),
      },
      hasData: () => loaded,
    }
  }

  function makeManager(tiles, sourceLoaded = true) {
    return {
      loaded: sourceLoaded,
      tiles,
      getIds: () => Object.keys(tiles),
      getTileByID: (k) => tiles[k],
      getLoadedTile: () => undefined,
    }
  }

  const listeners = new Map()
  const paint = new Map()
  const visibility = new Map()
  const sources = new Map([
    ['regional-ortho', { serialize: () => ({ type: 'raster', tiles: [tpl], tileSize: 512, maxzoom: 19 }), loaded: () => managers['regional-ortho'].loaded }],
  ])
  const managers = {
    'regional-ortho': makeManager({}),
    'regional-ortho-overview': makeManager({}),
  }
  const refreshed = []
  const map = {
    terrain: null,
    style: { tileManagers: managers },
    getSource: (id) => sources.get(id),
    addSource: (id, spec) => {
      sources.set(id, { serialize: () => spec, loaded: () => managers[id].loaded })
    },
    removeSource: (id) => sources.delete(id),
    getLayer: (id) => (visibility.has(id) || id === 'regional-ortho' ? { id } : undefined),
    addLayer: (spec) => visibility.set(spec.id, spec.layout?.visibility ?? 'visible'),
    removeLayer: (id) => visibility.delete(id),
    setSourceTileLodParams() {},
    setPaintProperty: (layer, prop, value) => paint.set(`${layer}:${prop}`, value),
    getLayoutProperty: (layer) => visibility.get(layer),
    setLayoutProperty: (layer, _prop, value) => visibility.set(layer, value),
    getZoom: () => 15,
    getCenter: () => ({ toArray: () => [-16.846, 32.698] }),
    project: () => ({ x: 400, y: 300 }),
    getCanvas: () => ({ clientWidth: 1000, clientHeight: 800 }),
    isMoving: () => false,
    isSourceLoaded: (id) => managers[id]?.loaded ?? false,
    triggerRepaint() {},
    refreshTiles: (id) => refreshed.push(id),
    on: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, new Set())
      listeners.get(ev).add(fn)
    },
    off: (ev, fn) => listeners.get(ev)?.delete(fn),
    emit: (ev, payload = {}) => {
      for (const fn of listeners.get(ev) ?? []) fn(payload)
    },
  }

  const states = []
  const photo = stagePhoto(map, 'regional-ortho', {
    minZoom: 10.5,
    inView: () => true,
    status: (st) => states.push(st),
  })
  const shown = (layer) => {
    const val = paint.get(`${layer}:raster-opacity`)
    return Array.isArray(val) && val[0] === 'interpolate'
  }

  // Case A: All-transparent viewport -> never shown, reports failed
  managers['regional-ortho-overview'] = makeManager({ a: makeTile(14, ox, oy, true) }, true)
  managers['regional-ortho'] = makeManager({ a: makeTile(14, ox, oy, true) }, true)
  photo.set(true, 1)
  map.emit('render')
  map.emit('render')
  assert.equal(shown('regional-ortho-overview'), false, 'all-transparent overview must stay hidden')
  assert.equal(shown('regional-ortho'), false, 'all-transparent detail must stay hidden')
  assert.equal(states.at(-1), 'failed')

  // Case B: Retry refreshes tiles; partial detail over complete overview shows ONLY overview (no checkerboard)
  managers['regional-ortho-overview'] = makeManager({
    land: makeTile(14, cx >> 2, cy >> 2, true),
    sea: makeTile(14, ox, oy, true),
  }, true)
  managers['regional-ortho'] = makeManager({
    good: makeTile(16, cx, cy, true),
    bad: makeTile(16, cx + 1, cy, false),
  }, true)
  photo.retry()
  assert.ok(refreshed.includes('regional-ortho-overview'))
  map.emit('render')
  assert.equal(shown('regional-ortho-overview'), true, 'complete coastal overview (land + edge transparent sea) reveals')
  assert.equal(shown('regional-ortho'), false, 'partial detail must stay hidden to avoid checkerboard mosaic')
  assert.equal(states.at(-1), 'limited')

  // Case C: Partial overview + partial detail -> BOTH stay hidden, status failed (fallback preserved)
  managers['regional-ortho-overview'] = makeManager({
    land: makeTile(14, cx >> 2, cy >> 2, true),
    bad: makeTile(14, (cx >> 2) + 1, cy >> 2, false),
  }, true)
  map.emit('sourcedata', { sourceId: 'regional-ortho-overview' })
  map.emit('render')
  assert.equal(shown('regional-ortho-overview'), false, 'partial overview must stay hidden')
  assert.equal(shown('regional-ortho'), false, 'partial detail must stay hidden')
  assert.equal(states.at(-1), 'failed')

  // Case D: Full coastal detail (land + transparent ocean edge) -> reveals cleanly as ok
  managers['regional-ortho-overview'] = makeManager({
    land: makeTile(14, cx >> 2, cy >> 2, true),
    sea: makeTile(14, ox, oy, true),
  }, true)
  managers['regional-ortho'] = makeManager({
    land: makeTile(16, cx, cy, true),
    sea: makeTile(14, ox, oy, true),
  }, true)
  photo.retry()
  map.emit('render')
  assert.equal(shown('regional-ortho'), true, 'complete coastal detail reveals cleanly')
  assert.equal(states.at(-1), 'ok')

  photo.destroy()
})

test('the decoded image is transferred once and blank-looking centres never hide coastal edges',async t=>{
  let reads=0, closes=0, land=true, owned
  const image={width:64,height:64,close(){closes++}}
  globalThis.createImageBitmap=async()=>image
  globalThis.OffscreenCanvas=class{
    getContext(){
      return {drawImage(){},getImageData(x,y,w,h){
        reads++
        const data=new Uint8ClampedArray(w*h*4)
        if(!x&&!y&&land)data.set([87,32,9,255])
        return {data}
      }}
    }
  }
  t.after(()=>{delete globalThis.createImageBitmap;delete globalThis.OffscreenCanvas})
  const testTile=()=>evaluatePhotoTile('https://tiles.maps.eox.at/12/1/2.jpg', VALID_PNG.buffer,'image/png',{take:i=>{owned=i}})
  assert.deepEqual(await testTile(),{ok:true,kind:'content'})
  assert.equal(owned,image)
  assert.equal(reads,2)
  assert.equal(closes,0)
  land=false
  assert.equal((await testTile()).ok,false)
  assert.equal(closes,1)
})
