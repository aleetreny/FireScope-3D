// Run a packaged client against its own release. No live HTTP or repository-specific
// build path. The real PNGs/COGs, corrections and application workers stay intact.
import assert from 'node:assert/strict'
import { readFileSync, existsSync, statSync, openSync, readSync, closeSync, mkdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'

export const root = resolve(import.meta.dirname, '../../..')
export const cache = resolve(root, 'data/cache')
export const dist = resolve(process.env.ATLAS_DIST || root + '/frontend/dist')
export const staged = resolve(process.env.ATLAS_DATA || cache + '/staged')
export const out = resolve(process.env.QA_OUT || cache + '/consolidacion/current')
mkdirSync(out, { recursive: true })
export const site = 'https://atlas.invalid/'
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
export const pin = json(dist + '/data-base.json')
assert.deepEqual(pin, json(root + '/infra/data-base.json'))
assert.equal(
  createHash('sha256')
    .update(readFileSync(staged + '/atlas/open/manifest.json.gz'))
    .digest('hex'),
  pin.manifestSha256,
)
const mirrors = [
  [site, dist],
  [pin.base, staged],
]
for (const [name, dir] of [
  ['effis', 'effis-lookup'],
  ['globfire', 'globfire-fast'],
]) {
  const spec = json(root + '/frontend/src/atlas/' + name + 'Lookup.json')
  assert.ok(pin.base.endsWith('/' + spec.parent + '/'))
  const mirror =
    name === 'effis'
      ? process.env.EFFIS_MIRROR || cache + '/' + dir + '/' + spec.parent
      : process.env.GLOBFIRE_MIRROR || cache + '/' + dir + '/test'
  mirrors.push([new URL('../' + spec.edition + '/', pin.base).href, resolve(mirror)])
}

const passEdition = /PASS_EDITION = '(\w+)'/.exec(readFileSync(root + '/frontend/src/atlas/passes.ts', 'utf8'))[1]
mirrors.push([new URL('../' + passEdition + '/', pin.base).href, resolve(process.env.PASS_MIRROR || cache + '/losse/passes')])

export const launch = () =>
  chromium.launch({
    channel: process.env.CHROME_CHANNEL || 'chrome',
    args: [
      '--ignore-gpu-blocklist',
      '--disable-features=BackForwardCache',
      '--enable-precise-memory-info',
      ...(process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
    ],
  })

function bytes(file, range) {
  const size = statSync(file).size
  if (!range) return { path: file, size }
  const parts = range.match(/^bytes=(\d+)-(\d*)$/)
  if (!parts) return { status: 416, size: 0 }
  const start = +parts[1],
    end = Math.min(size - 1, parts[2] ? +parts[2] : size - 1)
  if (start > end) return { status: 416, size: 0 }
  const fd = openSync(file, 'r'),
    body = Buffer.alloc(end - start + 1)
  try {
    assert.equal(readSync(fd, body, 0, body.length, start), body.length)
  } finally {
    closeSync(fd)
  }
  return { status: 206, body, size: body.length, contentRange: 'bytes ' + start + '-' + end + '/' + size }
}

export async function session(
  browser,
  { width = 1440, height = width < 600 ? 844 : 900, latency = 0, tiles = false, motion = false, serviceWorkers = 'block' } = {},
) {
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: width < 600,
    isMobile: width < 600,
    serviceWorkers,
    reducedMotion: motion ? 'no-preference' : 'reduce',
  })
  page.setDefaultTimeout(10000)
  const seen = new Set()
  const env = { page, requests: [], errors: [], warm: false, fault: () => null }
  page.on('pageerror', (e) => env.errors.push(e.message))
  const png = tiles
    ? (
        await page.evaluate(() => {
          const c = document.createElement('canvas'),
            g = c.getContext('2d')
          return ['#739856', '#819f63', '#809400'].map((color, i) => {
            c.width = c.height = i === 0 ? 256 : 512
            g.fillStyle = color
            g.fillRect(0, 0, c.width, c.height)
            return c.toDataURL().split(',')[1]
          })
        })
      ).map((s) => Buffer.from(s, 'base64'))
    : []
  await page.context().route('**/*', async (route) => {
    const req = route.request(),
      url = req.url()
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'Content-Range,Accept-Ranges,Content-Length',
      'accept-ranges': 'bytes',
    }
    const mount = mirrors.find(([origin]) => url.startsWith(origin))
    const { hostname } = new URL(url)
    const path = mount ? decodeURIComponent(url.slice(mount[0].length).split('?')[0]) || 'index.html' : hostname
    const range = req.headers().range,
      key = url + '#' + range
    const hit = env.warm && seen.has(key)
    const event = { path, range, hit, bytes: 0 }
    env.requests.push(event)
    const fault = env.fault(path, req) || {}
    const delay = fault.ms ?? (hit ? 0 : latency)
    if (delay) await wait(delay)
    if (fault.abort) return route.abort()
    let response = {}
    if (fault.status) response.status = fault.status
    else if (mount) {
      const file = resolve(mount[1], path)
      if (!file.startsWith(mount[1] + sep) || !existsSync(file)) response.status = 404
      else {
        const { size, contentRange, ...opts } = bytes(file, range)
        response = opts
        if (contentRange) headers['content-range'] = contentRange
        event.bytes = size
        if (fault.truncate) {
          response = { body: (opts.body || readFileSync(file)).subarray(0, 9) }
          event.bytes = response.body.length
        }
      }
    } else if (tiles && hostname !== 'tiles.openfreemap.org') {
      const i = hostname === 'tiles.maps.eox.at' ? 0 : ['tiles.mapterhorn.com', 's3.amazonaws.com'].includes(hostname) ? 2 : 1
      if (
        ![
          'tiles.maps.eox.at',
          'tiles.mapterhorn.com',
          's3.amazonaws.com',
          'www.ign.es',
          'data.geopf.fr',
          'cartografia.dgterritorio.gov.pt',
          'irig-sig.madeira.gov.pt',
          'basemap.nationalmap.gov',
        ].includes(hostname)
      )
        return route.abort()
      response = { body: png[i], contentType: 'image/png' }
      event.bytes = png[i].length
    } else return route.abort()
    event.status = response.status ?? 200
    if (event.status < 300) seen.add(key)
    await route.fulfill({ ...response, headers })
  })
  return env
}
export const link = (id, year, lang = 'es') => '?case=' + encodeURIComponent(id) + '&lang=' + lang + (year ? '&gy=' + year : '')
export async function move(page, path) {
  return page.evaluate((path) => {
    window.originalMap ??= window.__atlas.map
    history.pushState(null, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}
