// Quantitative WebGL smoke test. Decisions expected from native GIS metadata,
// independent of UI routing. No contact with tile providers in this suite.
import { readFileSync, appendFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { launch, session, site, link, move, out } from './mirror.mjs'
const name = process.env.QA_SET || 'survey'
const ids = new Set(process.env.QA_IDS?.split(',') ?? [])
const selected = JSON.parse(readFileSync(out + '/' + name + '.json')).filter((r) => !ids.size || ids.has(r.id))
const rows = selected.slice(0, +(process.env.QA_LIMIT || selected.length))
if (!rows.length) throw Error('Empty sample')
const dir = out + '/' + (process.env.QA_TAG || name)
mkdirSync(dir, { recursive: true })
const log = dir + '/result.jsonl'
writeFileSync(log, '')
const widths = [320, 390, 768, 1024, 1440]
const browser = await launch()
let cursor = 0,
  failures = 0,
  done = 0

async function inspect() {
  const el = document.querySelector('[data-record]')
  const m = window.__atlas?.map
  const meta = {
    id: el?.dataset.record,
    mode: el?.dataset.mode,
    overflow: document.documentElement.scrollWidth - innerWidth,
    gap: document.querySelector('[data-load-issue]')?.dataset.loadIssue,
  }
  if (!m || !el || meta.mode === 'unlocated') return meta
  const canvas = m.getCanvas()
  let width, height
  const masked = m.getLayer('case-mask') && m.getLayoutProperty('case-mask', 'visibility') !== 'none'
  const isPoint = meta.mode === 'point'
  const features = (await m.getSource(isPoint ? 'sel' : 'case').getData()).features
  // A single subpixel perimeter keeps its polygon in 'case' and gets a
  // labelled locator in 'sel'. Never accept a point in lieu of an outline.
  const locator = meta.mode === 'perimeter' && !!el.querySelector('[data-locator="scale"]')
  const requireMarker = isPoint || locator
  const marker = locator ? (await m.getSource('sel').getData()).features[0] : features[0]
  const point = requireMarker && marker?.geometry.type === 'Point' && marker.geometry.coordinates
  const bounds = [Infinity, Infinity, -Infinity, -Infinity]
  const project = (pts) => {
    if (Array.isArray(pts[0])) {
      for (const p of pts) project(p)
      return
    }
    if (!pts.length) return
    const { x, y } = m.project(pts)
    bounds[0] = Math.min(bounds[0], x)
    bounds[1] = Math.min(bounds[1], y)
    bounds[2] = Math.max(bounds[2], x)
    bounds[3] = Math.max(bounds[3], y)
  }
  const crop = document.createElement('canvas')
  crop.width = crop.height = 48
  const ctx = crop.getContext('2d', { willReadFrequently: true })
  function markerAt({ x, y }) {
    const sx = canvas.width / width, sy = canvas.height / height
    ctx.clearRect(0, 0, 48, 48)
    ctx.drawImage(canvas, (x - 24) * sx, (y - 24) * sy, 48 * sx, 48 * sy, 0, 0, 48, 48)
    const d = ctx.getImageData(0, 0, 48, 48).data
    let amber = 0, white = 0
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] > 190 && d[i + 1] > 105 && d[i + 1] < 220 && d[i + 2] < 136) amber++
      if (d[i] > 215 && d[i + 1] > 215 && d[i + 2] > 215) white++
    }
    return amber > 0 && white > 0
  }
  // Symbol placement can briefly retain the previous record or lag the pixels.
  // Read both in the same render and require two frames at the current point.
  const started = performance.now()
  let consecutive = 0, frames = 0
  const { hits, pixels } = await new Promise((resolve) => {
    function sample() {
      frames++
      // Terrain and the phone sheet can still move the point after camera stop.
      width = canvas.clientWidth
      height = canvas.clientHeight
      const target = point && m.project(point)
      const visible = m.queryRenderedFeatures({ layers: requireMarker ? ['sel-point'] : ['case-scar', 'case-front', 'case-iso'] })
      const hits = requireMarker
        ? visible.filter(f => target && f.geometry.type === 'Point' && target.dist(m.project(f.geometry.coordinates)) < 2).length
        : visible.length
      consecutive = hits && target && markerAt(target) ? consecutive + 1 : 0
      if (requireMarker && consecutive < 2 && performance.now() - started < 2000) {
        m.once('render', sample)
        m.triggerRepaint()
        return
      }
      for (const f of features) project(f.geometry.coordinates)
      if (masked) project(m.getSource('case-mask').coordinates)
      if (locator) {
        const [left, top, right, bottom] = bounds
        meta.locator = !!target && features.some(f => f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon') &&
          Math.max(right - left, bottom - top) < 8 &&
          target.x >= left - 1 && target.x <= right + 1 && target.y >= top - 1 && target.y <= bottom + 1
      }
      const c = document.createElement('canvas')
      c.width = Math.min(384, width)
      c.height = Math.min(320, height)
      const g = c.getContext('2d')
      g.drawImage(canvas, 0, 0, c.width, c.height)
      const data = g.getImageData(0, 0, c.width, c.height).data
      let count = 0,
        burnt = 0,
        green = 0,
        min = 255,
        max = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 200) continue
        count++
        if (data[i] >= data[i + 1] - 5) burnt++
        if (data[i + 1] > data[i] + 6) green++
        min = Math.min(min, data[i])
        max = Math.max(max, data[i])
      }
      resolve({ hits: requireMarker && consecutive < 2 ? 0 : hits, pixels: { count, burnt, green, range: max - min } })
    }
    m.once('render', sample)
    m.triggerRepaint()
  })
  return {
    ...meta,
    width,
    height,
    bounds: bounds.map(Math.round),
    hits,
    frames,
    masked: !!masked,
    features: features.length,
    pixels,
    z: +m.getZoom().toFixed(2),
    pitch: m.getPitch(),
    dem: m.isSourceLoaded('dem'),
    services: window.__atlas.status,
  }
}

async function visit(env, row, i) {
  const { page, requests, errors } = env
  const path = link(row.id, row.year, ['es', 'en', 'pt'][i % 3]) + '&render=measured'
  requests.length = errors.length = 0
  const start = Date.now()
  let data, reason
  try {
    if (page.url() === 'about:blank') await page.goto(site + path, { waitUntil: 'domcontentloaded' })
    else await move(page, path)
    await page.waitForFunction((id) => document.querySelector('[data-record]')?.dataset.record === id, row.id)
    if (row.mode !== 'unlocated') {
      await page.waitForFunction(() => {
        const { map: m, status } = window.__atlas
        return (
          !m.isMoving() &&
          m.getPitch() > 5 &&
          status.terrain === 'ok' &&
          m.isSourceLoaded('dem') &&
          m.isSourceLoaded('case') &&
          m.isSourceLoaded('sel')
        )
      })
    }
    if (row.mode !== 'point') await page.waitForTimeout(95)
    data = await page.evaluate(inspect)
    if (data.id !== row.id || data.mode !== row.mode) reason = 'wrong record or mode'
    else if (data.gap || errors.length || data.overflow > 1) reason = 'load or layout'
    else if (row.mode !== 'unlocated') {
      const {
        width: w,
        height: h,
        bounds: [l, t, r, b],
        hits,
        masked,
        pixels,
      } = data
      if (data.locator === false) reason = 'locator without matching tiny perimeter'
      else if (!hits && (!masked || row.mode === 'point' || data.locator)) reason = 'missing map layer'
      else if (r < 0 || b < 0 || l > w || t > h || l === null) reason = 'off screen'
      else if (!pixels.count || pixels.range < 3 || !pixels.green) reason = 'empty canvas or background'
      else if (!pixels.burnt) reason = 'no visible foreground'
    }
  } catch (e) {
    reason = e.message.slice(0, 220)
    data = await page.evaluate(() => ({ text: document.body.innerText.slice(0, 140), state: window.__atlas?.status })).catch(() => null)
  }
  if (reason || i % 80 === 0 || row.group === 'known')
    await page.screenshot({ path: dir + '/' + i + '.jpg', quality: 86, timeout: 4000 }).catch(() => {})
  const result = {
    i,
    ...row,
    viewport: page.viewportSize().width,
    ms: Date.now() - start,
    data,
    reason,
    errors: errors.slice(),
    missing: requests.filter((r) => r.status >= 400).map((r) => r.path),
  }
  appendFileSync(log, JSON.stringify(result) + '\n')
  if (reason) {
    console.log(i, row.id, reason)
    failures++
  }
  if (++done % 50 === 0) console.log('checked', done, failures)
}
async function run() {
  while (cursor < rows.length) {
    const batch = cursor
    const n = Math.min(+(process.env.QA_BATCH || 30), rows.length - batch)
    cursor += n
    const env = await session(browser, { width: widths[Math.floor(batch / n) % 5], tiles: true })
    try {
      for (let i = batch; i < batch + n; i++) await visit(env, rows[i], i)
    } finally {
      await env.page.close()
    }
  }
}
try {
  await Promise.all(Array.from({ length: +(process.env.QA_JOBS || 2) }, run))
} finally {
  await browser.close()
}
console.log(name, done, failures)
if (failures || done !== rows.length) process.exitCode = 1
