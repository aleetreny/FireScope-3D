// Reproducible Chrome WebGL performance baseline & comparison runner for Fireline Atlas.
// Reuses frontend/scripts/qa/mirror.mjs with pinned data (no live external HTTP).
//
// Usage:
//   ATLAS_DIST=/path/to/dist QA_OUT=data/cache/producto/perf-inicial \
//     node frontend/scripts/qa/chrome-run.mjs frontend/scripts/qa/product-perf.mjs
//
// Compare a new build against a saved baseline:
//   ATLAS_DIST=/path/to/new/dist QA_OUT=data/cache/producto/perf-nuevo \
//     PERF_COMPARE=data/cache/producto/perf-inicial/baseline.json \
//     node frontend/scripts/qa/chrome-run.mjs frontend/scripts/qa/product-perf.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  DEFAULT_CASES,
  DEVICES,
  breakdownRequests,
  compareAgainstBaseline,
  deriveBudgets,
  detectInactiveToolLoads,
  fmtKB,
  fmtMB,
  fmtMs,
  formatComparisonMd,
  hostInfo,
  inspectDist,
  linearSlope,
  loadMirror,
  quantile,
  round,
  summarizeSeries,
} from './product-perf-lib.mjs'

const { launch, session, site, link, move, pin, dist, staged, out } = await loadMirror()
mkdirSync(out, { recursive: true })

const LATENCY_MS = +(process.env.PERF_LATENCY || 40)
const LOAD_RUNS = +(process.env.QA_RUNS || 5)
const PROFILE_RUNS = +(process.env.QA_PROFILE_RUNS || 3)
const MOTION_RUNS = +(process.env.QA_MOTION_RUNS || 2)
const COMPARE_PATH = process.env.PERF_COMPARE || argValue('--compare')
const BUDGETS_PATH = process.env.PERF_BUDGETS || argValue('--budgets')
const STRICT_COMPARE = process.env.PERF_STRICT !== '0'

function argValue(flag) {
  const idx = process.argv.indexOf(flag)
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : null
}

// In-page init script that tracks first useful view, geometry, final stable detail,
// requestAnimationFrame deltas, and Long Tasks during case load.
function installLoadWatcher() {
  const frames = []
  const longTasks = []
  const state = (window.__perfLoad = { frames, longTasks })
  try {
    const obs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        longTasks.push({ start: Math.round(entry.startTime), duration: Math.round(entry.duration * 10) / 10 })
      }
    })
    obs.observe({ type: 'longtask', buffered: true })
  } catch {
    // longtask observer unavailable
  }

  let last = 0
  function tick(t) {
    if (last > 0 && t > last) frames.push(t - last)
    last = t
    const m = window.__atlas?.map
    const now = Math.round(performance.now())
    if (m && !document.querySelector('.fa-opening') && document.querySelector('.fa-banner')) {
      state.useful ??= now
      if (!state.geometry && m.getPitch() > 10) {
        const vecLayers = ['case-scar', 'case-front', 'case-iso'].filter((l) => m.getLayer(l))
        const features = vecLayers.length ? m.queryRenderedFeatures({ layers: vecLayers }) : []
        const mask =
          m.getLayer('case-mask') &&
          m.getLayoutProperty('case-mask', 'visibility') !== 'none' &&
          m.getSource('case-mask') &&
          m.isSourceLoaded('case-mask')
        if (features.length || mask) state.geometry = now
      }
      if (
        state.geometry &&
        !m.isMoving() &&
        window.__atlas.status.terrain === 'ok' &&
        m.isSourceLoaded('dem') &&
        window.__atlas.status.imagery === 'ok' &&
        !document.querySelector('.fa-rortho-status:is([data-status=loading],[data-status=refining])')
      ) {
        state.stable ??= now
        if (now - state.stable >= 300) state.detail = state.stable
      } else {
        state.stable = undefined
      }
    }
    if (!state.detail) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

async function waitForDetail(page, timeout = 25000) {
  await page.waitForFunction(
    () => {
      const m = window.__atlas?.map
      if (!m || document.querySelector('.fa-opening') || !document.querySelector('.fa-banner')) return false
      if (m.isMoving() || window.__atlas.status.terrain !== 'ok' || !m.isSourceLoaded('dem')) return false
      if (window.__atlas.status.imagery !== 'ok') return false
      if (document.querySelector('.fa-rortho-status:is([data-status=loading],[data-status=refining])')) return false
      const vecLayers = ['case-scar', 'case-front', 'case-iso'].filter((l) => m.getLayer(l))
      const hasVec = vecLayers.length ? m.queryRenderedFeatures({ layers: vecLayers }).length > 0 : false
      const hasMask = Boolean(
        m.getLayer('case-mask') &&
          m.getLayoutProperty('case-mask', 'visibility') !== 'none' &&
          m.getSource('case-mask') &&
          m.isSourceLoaded('case-mask'),
      )
      return hasVec || hasMask
    },
    { timeout },
  )
}

function summarizeLoadRows(rows) {
  const metrics = ['useful', 'geometry', 'detail', 'heap', 'frameP50', 'frameP95', 'maxFrame', 'tbtMs', 'requests', 'calls', 'bytes', 'totalLogicalBytes']
  const outSummary = {}
  for (const k of metrics) {
    outSummary[k] = summarizeSeries(
      rows.map((r) => r[k]),
      k === 'frameP50' || k === 'frameP95' || k === 'maxFrame' ? 1 : 0,
    )
  }
  return outSummary
}

function averageCategories(rows) {
  const sums = {}
  const n = rows.length || 1
  for (const r of rows) {
    for (const [cat, v] of Object.entries(r.categories || {})) {
      const acc = (sums[cat] ??= { calls: 0, misses: 0, missBytes: 0, totalBytes: 0 })
      acc.calls += v.calls
      acc.misses += v.misses
      acc.missBytes += v.missBytes
      acc.totalBytes += v.totalBytes
    }
  }
  const avg = {}
  for (const [cat, v] of Object.entries(sums)) {
    avg[cat] = {
      calls: round(v.calls / n, 1),
      misses: round(v.misses / n, 1),
      missBytes: Math.round(v.missBytes / n),
      totalBytes: Math.round(v.totalBytes / n),
    }
  }
  return avg
}

// =========================================================================
// SUITE A: Cold & warm loads across desktop & mobile
// =========================================================================
async function runLoadSuite(browser, device) {
  const rows = []
  const inactiveToolLeaks = []

  for (let run = 0; run < LOAD_RUNS; run++) {
    for (const item of DEFAULT_CASES) {
      const env = await session(browser, {
        width: device.width,
        height: device.height,
        tiles: true,
        latency: LATENCY_MS,
      })
      const { page } = env
      await page.addInitScript(installLoadWatcher)

      for (const warm of [false, true]) {
        env.warm = warm
        env.requests.length = 0
        await page.goto(site + link(item.id, item.year, 'es'), { waitUntil: 'domcontentloaded' })
        try {
          await page.waitForFunction(() => Boolean(window.__perfLoad?.detail), { timeout: 25000 })
        } catch (err) {
          const diag = await page.evaluate(() => ({
            ...window.__perfLoad,
            frames: window.__perfLoad?.frames?.length,
            status: window.__atlas?.status,
            banner: document.querySelector('.fa-banner')?.textContent?.trim(),
          }))
          console.error('Load timeout:', device.key, item.id, warm ? 'warm' : 'cold', diag, env.errors)
          throw err
        }

        const data = await page.evaluate(() => ({
          useful: window.__perfLoad.useful,
          geometry: window.__perfLoad.geometry,
          detail: window.__perfLoad.detail,
          frames: window.__perfLoad.frames,
          longTasks: window.__perfLoad.longTasks,
          heap: performance.memory?.usedJSHeapSize ?? 0,
          zoom: Math.round((window.__atlas?.map?.getZoom() ?? 0) * 100) / 100,
          pitch: Math.round(window.__atlas?.map?.getPitch() ?? 0),
          orthoCredit: document.querySelector('.fa-rortho-credit')?.textContent?.trim() || null,
        }))

        assert.deepEqual(env.errors, [], `Page errors on ${device.key} ${item.id} (${warm ? 'warm' : 'cold'})`)
        const bad = env.requests.filter((r) => r.status >= 400)
        assert.equal(bad.length, 0, `HTTP >=400 on ${device.key} ${item.id}: ${JSON.stringify(bad.slice(0, 3))}`)

        const misses = env.requests.filter((r) => r.status && !r.hit)
        const categories = breakdownRequests(env.requests)
        const tbtMs = round(
          data.longTasks.reduce((sum, lt) => sum + Math.max(0, lt.duration - 50), 0),
          1,
        )
        const row = {
          device: device.key,
          id: item.id,
          year: item.year ?? null,
          run,
          warm,
          useful: data.useful,
          geometry: data.geometry,
          detail: data.detail,
          heap: data.heap,
          frameP50: round(quantile(data.frames, 0.5), 1),
          frameP95: round(quantile(data.frames, 0.95), 1),
          maxFrame: round(Math.max(0, ...data.frames), 1),
          longTaskCount: data.longTasks.length,
          tbtMs,
          requests: misses.length,
          calls: env.requests.length,
          bytes: misses.reduce((n, r) => n + (r.bytes || 0), 0),
          totalLogicalBytes: env.requests.reduce((n, r) => n + (r.bytes || 0), 0),
          zoom: data.zoom,
          pitch: data.pitch,
          orthoCredit: data.orthoCredit,
          categories,
        }
        rows.push(row)

        if (!warm && run === 0) {
          const leaks = detectInactiveToolLoads(env.requests)
          for (const lk of leaks) inactiveToolLeaks.push({ id: item.id, ...lk })
          await page.screenshot({ path: resolve(out, `${device.key}-${item.id}.jpg`), quality: 86 })
        }
        console.log(
          `[load][${device.key}] r${run} ${item.id.padEnd(12)} ${warm ? 'warm' : 'cold'} useful=${row.useful}ms geo=${row.geometry}ms detail=${row.detail}ms req=${row.requests} bytes=${fmtKB(row.bytes)}`,
        )
      }
      await page.close()
    }
  }

  const summary = {}
  const categoryAvg = {}
  for (const mode of ['cold', 'warm']) {
    const sub = rows.filter((r) => r.warm === (mode === 'warm'))
    summary[mode] = summarizeLoadRows(sub)
    categoryAvg[mode] = averageCategories(sub)
  }

  const byCase = {}
  for (const item of DEFAULT_CASES) {
    byCase[item.id] = {}
    for (const mode of ['cold', 'warm']) {
      const sub = rows.filter((r) => r.id === item.id && r.warm === (mode === 'warm'))
      byCase[item.id][mode] = summarizeLoadRows(sub)
    }
  }

  return { rows, summary, byCase, categoryAvg, inactiveToolLeaks }
}

// =========================================================================
// SUITE B: Elevation profile tool open + drawing + scrubbing latency
// =========================================================================
async function findSafeCanvasPoints(page, count = 4) {
  return page.evaluate((n) => {
    const canvas = document.querySelector('.fa-map canvas.maplibregl-canvas')
    if (!canvas) return []
    const rect = canvas.getBoundingClientRect()
    // Find visible vertical band unobstructed by sheet, banner, legend, or credits
    const candidates = []
    const yFracs = [0.46, 0.38, 0.54, 0.30, 0.62, 0.24]
    const xFracs = [0.22, 0.38, 0.56, 0.72, 0.28, 0.46, 0.64, 0.78]
    for (const yf of yFracs) {
      const rowPts = []
      const y = Math.round(rect.top + rect.height * yf)
      for (const xf of xFracs) {
        const x = Math.round(rect.left + rect.width * xf)
        const hit = document.elementFromPoint(x, y)
        if (hit === canvas) rowPts.push({ x, y })
      }
      if (rowPts.length >= n) {
        // Pick evenly spread points across the unobstructed row, adding slight vertical slope
        const picked = []
        for (let i = 0; i < n; i++) {
          const idx = Math.round((i * (rowPts.length - 1)) / Math.max(1, n - 1))
          const base = rowPts[idx]
          // Try a tiny vertical offset so the transect cuts diagonally across terrain
          const dy = (i % 2 === 0 ? -1 : 1) * 18
          const yAlt = base.y + dy
          const useY = document.elementFromPoint(base.x, yAlt) === canvas ? yAlt : base.y
          picked.push({ x: base.x, y: useY })
        }
        return picked
      }
      candidates.push(...rowPts)
    }
    return candidates.slice(0, n)
  }, count)
}

async function runProfileDrawSuite(browser, device) {
  const profileCases = DEFAULT_CASES.filter((c) => c.profileTest)
  const runs = []

  for (const item of profileCases) {
    for (let rep = 0; rep < PROFILE_RUNS; rep++) {
      const env = await session(browser, {
        width: device.width,
        height: device.height,
        tiles: true,
        latency: LATENCY_MS,
      })
      const { page } = env
      await page.goto(site + link(item.id, item.year, 'es'), { waitUntil: 'domcontentloaded' })
      await waitForDetail(page)
      // Let initial idle tasks settle before opening profile tool
      await page.waitForTimeout(200)

      const isPhone = device.width < 600
      if (isPhone) {
        const openSheetBtn = page.locator('.fa-details, .fa-ptabs button:nth-child(3)').first()
        await openSheetBtn.waitFor({ state: 'visible', timeout: 10000 })
        await openSheetBtn.click()
      }
      const toolBtn = page.locator('.fa-shelf button[data-id="twin3d"]')
      await toolBtn.waitFor({ state: 'visible', timeout: 10000 })

      const reqBeforeTool = env.requests.length
      const openStart = await page.evaluate(() => performance.now())
      await toolBtn.click()

      const drawBtn = page.locator('.fa-tool-body[data-tool="twin3d"] .ft-main')
      await drawBtn.waitFor({ state: 'visible', timeout: 15000 })
      await page.waitForFunction(() => Boolean(window.__atlas?.map?.getSource('twin-section') || window.__atlas?.map?.getSource('first-sector')), { timeout: 10000 })
      const openMs = round((await page.evaluate(() => performance.now())) - openStart, 1)

      // Allow any async DEM grid or dossier retrieval to settle so drawing is measured cleanly
      await page.waitForTimeout(350)
      const toolReqs = env.requests.slice(reqBeforeTool).filter((r) => r.status && !r.hit)
      const extraRequests = toolReqs.length
      const extraBytes = toolReqs.reduce((n, r) => n + (r.bytes || 0), 0)
      const extraTopPaths = toolReqs
        .filter((r) => (r.bytes || 0) >= 20_000)
        .sort((a, b) => (b.bytes || 0) - (a.bytes || 0))
        .slice(0, 4)
        .map((r) => ({ path: r.path, bytes: r.bytes }))

      // Enter drawing mode
      await drawBtn.click()
      await page.waitForFunction(
        () => document.querySelector('.fa-tool-body[data-tool="twin3d"] .ft-main')?.getAttribute('aria-pressed') === 'true' || Boolean(document.querySelector('.ft .fa-vx-actions')),
      )

      const points = await findSafeCanvasPoints(page, 4)
      assert.equal(points.length, 4, `Could not find 4 unobstructed canvas points on ${device.key} ${item.id}`)

      const vertexLatencies = []
      let firstChartMs = null

      for (let k = 0; k < points.length; k++) {
        const expectedCount = k + 1
        // Arm in-page INP-style timer: pointer release -> React DOM + SVG + MapLibre update -> 2x rAF paint.
        await page.evaluate((targetCount) => {
          window.vertexPaint = new Promise((resolveDone, rejectDone) => {
            let t0 = 0
            const onClick = () => {
              if (!t0) t0 = performance.now()
            }
            window.addEventListener('pointerup', onClick, { capture: true, once: true })

            const deadline = performance.now() + 8000
            function check() {
              const small = document.querySelector('.fa-tool-body[data-tool="twin3d"] .ft h3 small')?.textContent?.trim() || ''
              const hasCount = small.startsWith(targetCount + '/64') || Number(document.querySelector('[data-vertices]')?.dataset.vertices)===targetCount
              const chartPath = document.querySelector('.fa-tool-body[data-tool="twin3d"] .ft-chart path[stroke="#176361"]')
              const hasChart = targetCount < 2 || Boolean(chartPath && (chartPath.getAttribute('d') || '').trim().length > 0)
              if (hasCount && hasChart) {
                requestAnimationFrame(() => {
                  requestAnimationFrame(() => {
                    const end = performance.now()
                    if (!t0) return rejectDone(new Error('No pointer release for the measured vertex'))
                    resolveDone(end - t0)
                  })
                })
                return
              }
              if (performance.now() > deadline) {
                window.removeEventListener('pointerup', onClick, { capture: true })
                rejectDone(new Error(`Timeout waiting for vertex ${targetCount} (small="${small}")`))
                return
              }
              requestAnimationFrame(check)
            }
            requestAnimationFrame(check)
          })
        }, expectedCount)

        if (isPhone) {
          await page.touchscreen.tap(points[k].x, points[k].y)
        } else {
          await page.mouse.click(points[k].x, points[k].y)
        }
        const paintMs = round(await page.evaluate(() => window.vertexPaint), 1)
        assert.ok(paintMs > 0, `Invalid zero vertex latency on ${device.key} ${item.id} vertex ${expectedCount}`)
        vertexLatencies.push(paintMs)
        if (expectedCount === 2) firstChartMs = paintMs
      }

      // Finish drawing
      await page.locator('.fa-vx-actions button.primary, .ft-main[aria-pressed="true"]').first().click()
      const profileCheck = await page.evaluate(() => {
        const metrics = [...document.querySelectorAll('.fa-tool-body[data-tool="twin3d"] .ft-metrics b')].map((el) =>
          el.textContent?.trim(),
        )
        const slider = document.querySelector('.fa-tool-body[data-tool="twin3d"] .ft-slider')
        const chartPath = document.querySelector('.fa-tool-body[data-tool="twin3d"] .ft-chart path[stroke="#176361"]')?.getAttribute('d') || ''
        const meta = document.querySelector('.fa-tool-body[data-tool="twin3d"] .ft-block > small')?.textContent?.trim() || ''
        return {
          metrics,
          sliderMax: slider ? Number(slider.max) : 0,
          chartPathLen: chartPath.length,
          meta,
        }
      })
      assert.ok(profileCheck.sliderMax > 0, `Empty profile slider on ${device.key} ${item.id}`)
      assert.ok(profileCheck.chartPathLen > 5, `Empty profile SVG path on ${device.key} ${item.id}`)

      // Measure slider scrubbing latency across 5 positions along the profile
      const scrubLatencies = await page.evaluate(async () => {
        const slider = document.querySelector('.fa-tool-body[data-tool="twin3d"] .ft-slider')
        const max = Number(slider.max)
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        const positions = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f))
        const deltas = []
        for (const v of positions) {
          const t0 = performance.now()
          setter.call(slider, String(v))
          slider.dispatchEvent(new Event('input', { bubbles: true }))
          slider.dispatchEvent(new Event('change', { bubbles: true }))
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
          deltas.push(Math.round((performance.now() - t0) * 10) / 10)
        }
        return deltas
      })

      assert.deepEqual(env.errors, [], `Page errors during profile draw on ${device.key} ${item.id}`)

      runs.push({
        device: device.key,
        id: item.id,
        rep,
        openMs,
        extraRequests,
        extraBytes,
        extraTopPaths,
        vertexLatencies,
        firstChartMs,
        scrubLatencies,
        sliderSamples: profileCheck.sliderMax + 1,
        distanceLabel: profileCheck.metrics[0] ?? null,
        demMeta: profileCheck.meta,
      })
      console.log(
        `[profile][${device.key}] r${rep} ${item.id.padEnd(12)} open=${openMs}ms verts=[${vertexLatencies.join(',')}]ms scrubP95=${round(quantile(scrubLatencies, 0.95), 1)}ms extra=${extraRequests}req/${fmtKB(extraBytes)}`,
      )
      await page.close()
    }
  }

  const allVerts = runs.flatMap((r) => r.vertexLatencies)
  const allScrubs = runs.flatMap((r) => r.scrubLatencies)
  const summary = {
    openMs: summarizeSeries(runs.map((r) => r.openMs)),
    vertexPaintMs: summarizeSeries(allVerts),
    firstChartMs: summarizeSeries(runs.map((r) => r.firstChartMs)),
    scrubPaintMs: summarizeSeries(allScrubs),
    extraRequests: summarizeSeries(runs.map((r) => r.extraRequests), 0),
    extraBytes: summarizeSeries(runs.map((r) => r.extraBytes), 0),
  }
  const byCase = {}
  for (const item of profileCases) {
    const sub = runs.filter((r) => r.id === item.id)
    byCase[item.id] = {
      openMs: summarizeSeries(sub.map((r) => r.openMs)),
      vertexPaintMs: summarizeSeries(sub.flatMap((r) => r.vertexLatencies)),
      firstChartMs: summarizeSeries(sub.map((r) => r.firstChartMs)),
      scrubPaintMs: summarizeSeries(sub.flatMap((r) => r.scrubLatencies)),
      extraRequests: summarizeSeries(sub.map((r) => r.extraRequests), 0),
      extraBytes: summarizeSeries(sub.map((r) => r.extraBytes), 0),
    }
  }
  return { runs, summary, byCase }
}

// =========================================================================
// SUITE C: Frames in motion (pan / zoom / pitch / orbit with motion enabled)
// =========================================================================
async function runMotionSuite(browser, device) {
  const motionCases = DEFAULT_CASES.filter((c) => c.motionTest)
  const runs = []

  for (const item of motionCases) {
    for (let rep = 0; rep < MOTION_RUNS; rep++) {
      const env = await session(browser, {
        width: device.width,
        height: device.height,
        tiles: true,
        latency: LATENCY_MS,
        motion: true,
      })
      const { page } = env
      await page.goto(site + link(item.id, item.year, 'es'), { waitUntil: 'domcontentloaded' })
      await waitForDetail(page)
      await page.waitForTimeout(250)

      const reqBefore = env.requests.length
      const motionData = await page.evaluate(async () => {
        const m = window.__atlas.map
        const frames = []
        const longTasks = []
        let obs = null
        try {
          obs = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              longTasks.push(Math.round(entry.duration * 10) / 10)
            }
          })
          obs.observe({ type: 'longtask', buffered: false })
        } catch {
          // ignore
        }

        let active = true
        let last = 0
        function loop(t) {
          if (!active) return
          if (last > 0 && t > last) frames.push(t - last)
          last = t
          requestAnimationFrame(loop)
        }
        const tStart = performance.now()
        requestAnimationFrame(loop)

        const ease = (opts) =>
          new Promise((resolveMove) => {
            let done = false
            const finish = () => {
              if (done) return
              done = true
              m.off('moveend', finish)
              resolveMove()
            }
            // Stop any lingering auto-fit before starting; attach moveend AFTER easeTo
            // so synchronous cancellation of a previous move cannot resolve immediately.
            m.stop()
            m.easeTo({ ...opts, animate: true, essential: true })
            if (!m.isMoving()) {
              setTimeout(finish, opts.duration || 1150)
            } else {
              m.once('moveend', finish)
              setTimeout(finish, (opts.duration || 1150) + 900)
            }
          })

        const c0 = m.getCenter()
        const z0 = m.getZoom()
        const b0 = m.getBearing()
        // Phase 1: zoom in + pitch (pushes wide cases like Covilha/Ourense across z11 ortho handover)
        await ease({ zoom: Math.min(16.2, z0 + 1.8), pitch: 62, bearing: b0 + 45, duration: 1150 })
        // Phase 2: continuous 3D orbit
        await ease({ bearing: b0 + 135, pitch: 55, duration: 1150 })
        // Phase 3: pan + zoom out
        const spanDeg = Math.max(0.004, 0.16 / 2 ** Math.max(0, z0 - 8))
        await ease({
          center: [c0.lng + spanDeg, c0.lat + spanDeg * 0.5],
          zoom: Math.max(8, z0 + 0.5),
          bearing: b0 + 80,
          pitch: 50,
          duration: 1150,
        })

        active = false
        obs?.disconnect()
        const durationMs = Math.round(performance.now() - tStart)
        return { frames, longTasks, durationMs, startZoom: Math.round(z0 * 100) / 100, endZoom: Math.round(m.getZoom() * 100) / 100 }
      })

      assert.deepEqual(env.errors, [], `Page errors during motion on ${device.key} ${item.id}`)
      assert.ok(motionData.frames.length >= 60, `Too few motion frames (${motionData.frames.length}) on ${device.key} ${item.id}`)
      const motionReqs = env.requests.slice(reqBefore).filter((r) => r.status && !r.hit)
      const motionBytes = motionReqs.reduce((n, r) => n + (r.bytes || 0), 0)
      const frames = motionData.frames
      const n = frames.length || 1
      const over20 = frames.filter((dt) => dt > 20).length
      const over33 = frames.filter((dt) => dt > 33.4).length
      const over50 = frames.filter((dt) => dt > 50).length
      const tbtMs = round(
        motionData.longTasks.reduce((sum, d) => sum + Math.max(0, d - 50), 0),
        1,
      )
      const fps = round((frames.length * 1000) / Math.max(1, motionData.durationMs), 1)
      const row = {
        device: device.key,
        id: item.id,
        rep,
        frameCount: frames.length,
        durationMs: motionData.durationMs,
        fps,
        frameP50: round(quantile(frames, 0.5), 1),
        frameP95: round(quantile(frames, 0.95), 1),
        frameP99: round(quantile(frames, 0.99), 1),
        frameMax: round(Math.max(0, ...frames), 1),
        pctOver20ms: round((over20 / n) * 100, 1),
        pctOver33ms: round((over33 / n) * 100, 1),
        pctOver50ms: round((over50 / n) * 100, 1),
        longTaskCount: motionData.longTasks.length,
        tbtMs,
        motionRequests: motionReqs.length,
        motionBytes,
        frames,
      }
      runs.push(row)
      console.log(
        `[motion][${device.key}] r${rep} ${item.id.padEnd(12)} fps=${row.fps} p50=${row.frameP50}ms p95=${row.frameP95}ms p99=${row.frameP99}ms >33ms=${row.pctOver33ms}% tbt=${row.tbtMs}ms req=${row.motionRequests}`,
      )
      await page.close()
    }
  }

  const allFrames = runs.flatMap((r) => r.frames)
  const summary = {
    frameMs: summarizeSeries(allFrames, 1),
    fps: summarizeSeries(runs.map((r) => r.fps), 1),
    pctOver20ms: summarizeSeries(runs.map((r) => r.pctOver20ms), 1),
    pctOver33ms: summarizeSeries(runs.map((r) => r.pctOver33ms), 1),
    pctOver50ms: summarizeSeries(runs.map((r) => r.pctOver50ms), 1),
    tbtMs: summarizeSeries(runs.map((r) => r.tbtMs), 1),
    motionRequests: summarizeSeries(runs.map((r) => r.motionRequests), 0),
    motionBytes: summarizeSeries(runs.map((r) => r.motionBytes), 0),
  }
  const byCase = {}
  for (const item of motionCases) {
    const sub = runs.filter((r) => r.id === item.id)
    byCase[item.id] = {
      frameMs: summarizeSeries(sub.flatMap((r) => r.frames), 1),
      fps: summarizeSeries(sub.map((r) => r.fps), 1),
      pctOver33ms: summarizeSeries(sub.map((r) => r.pctOver33ms), 1),
      pctOver50ms: summarizeSeries(sub.map((r) => r.pctOver50ms), 1),
      tbtMs: summarizeSeries(sub.map((r) => r.tbtMs), 1),
      motionRequests: summarizeSeries(sub.map((r) => r.motionRequests), 0),
    }
  }
  // Strip bulky raw per-frame arrays from saved JSON runs while keeping exact run aggregates
  const compactRuns = runs.map(({ frames: _frames, ...rest }) => rest)
  return { runs: compactRuns, summary, byCase }
}

// =========================================================================
// SUITE D: Memory & resource retention across repeated SPA case switches
// =========================================================================
async function runMemorySwitchSuite(browser, device) {
  const env = await session(browser, {
    width: device.width,
    height: device.height,
    tiles: true,
    latency: LATENCY_MS,
  })
  const { page } = env
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')

  const sequence = []
  for (let cycle = 1; cycle <= 3; cycle++) {
    for (const item of DEFAULT_CASES) {
      sequence.push({ cycle, kind: 'case', id: item.id, year: item.year, path: link(item.id, item.year, 'es') })
    }
  }
  sequence.push({ cycle: 4, kind: 'world', id: 'world', year: null, path: '?lang=es' })

  const samples = []
  let sameMapInstance = true

  for (let idx = 0; idx < sequence.length; idx++) {
    const step = sequence[idx]
    const reqBefore = env.requests.length
    const t0 = Date.now()
    if (idx === 0) {
      await page.goto(site + step.path, { waitUntil: 'domcontentloaded' })
      await waitForDetail(page)
      await page.evaluate(() => {
        window.originalMap = window.__atlas.map
      })
    } else {
      await move(page, step.path)
      if (step.kind === 'case') {
        await page.waitForFunction((expectedId) => document.querySelector('.fa-banner')?.dataset?.record === expectedId, step.id, {
          timeout: 20000,
        })
        await waitForDetail(page)
      } else {
        await page.locator('.fa-row').first().waitFor({ timeout: 15000 })
        await page.waitForFunction(() => window.__atlas?.map && !window.__atlas.map.isMoving(), { timeout: 15000 })
      }
    }
    const switchMs = Date.now() - t0
    // Settle briefly before measuring raw & post-GC memory
    await page.waitForTimeout(200)

    const rawHeapBytes = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0)
    await cdp.send('HeapProfiler.collectGarbage')
    await page.waitForTimeout(60)
    await cdp.send('HeapProfiler.collectGarbage')

    const { metrics } = await cdp.send('Performance.getMetrics')
    const metricMap = Object.fromEntries(metrics.map((m) => [m.name, m.value]))
    const mapStats = await page.evaluate(() => {
      const m = window.__atlas?.map
      const style = m?.getStyle?.()
      let loadedTiles = 0
      const managers = m?.style?.tileManagers || {}
      for (const mgr of Object.values(managers)) {
        const ids = mgr?.getIds?.() || []
        loadedTiles += ids.length
      }
      return {
        sameMap: window.originalMap === m,
        gcHeapBytes: performance.memory?.usedJSHeapSize ?? 0,
        sources: style?.sources ? Object.keys(style.sources).length : 0,
        layers: style?.layers ? style.layers.length : 0,
        loadedTiles,
      }
    })
    if (!mapStats.sameMap) sameMapInstance = false

    const newReqs = env.requests.slice(reqBefore).filter((r) => r.status && !r.hit)
    const sample = {
      step: idx,
      cycle: step.cycle,
      id: step.id,
      switchMs,
      rawHeapBytes,
      gcHeapBytes: mapStats.gcHeapBytes || Math.round(metricMap.JSHeapUsedSize || 0),
      cdpHeapBytes: Math.round(metricMap.JSHeapUsedSize || 0),
      nodes: Math.round(metricMap.Nodes || 0),
      listeners: Math.round(metricMap.JSEventListeners || 0),
      documents: Math.round(metricMap.Documents || 0),
      sources: mapStats.sources,
      layers: mapStats.layers,
      loadedTiles: mapStats.loadedTiles,
      sameMap: mapStats.sameMap,
      requests: newReqs.length,
      bytes: newReqs.reduce((n, r) => n + (r.bytes || 0), 0),
    }
    samples.push(sample)
    console.log(
      `[memory][${device.key}] #${String(idx).padStart(2, '0')} c${step.cycle} ${step.id.padEnd(12)} switch=${switchMs}ms raw=${fmtMB(sample.rawHeapBytes)} gc=${fmtMB(sample.gcHeapBytes)} nodes=${sample.nodes} listeners=${sample.listeners} src=${sample.sources} lyr=${sample.layers}`,
    )
  }

  assert.deepEqual(env.errors, [], `Page errors during memory switch suite on ${device.key}`)
  await cdp.detach()
  await page.close()

  const caseSamples = samples.filter((s) => s.cycle <= 3)
  const cycleEnd = (c) => caseSamples.filter((s) => s.cycle === c).at(-1)
  const c1 = cycleEnd(1)
  const c2 = cycleEnd(2)
  const c3 = cycleEnd(3)
  const postWarmup = caseSamples.filter((s) => s.cycle >= 2)
  const cycleAvgGc = [1, 2, 3].map((c) => {
    const arr = caseSamples.filter((s) => s.cycle === c).map((s) => s.gcHeapBytes)
    return Math.round(arr.reduce((a, b) => a + b, 0) / arr.length)
  })
  const worldSample = samples.at(-1)

  const summary = {
    transitions: samples.length,
    sameMapInstance,
    peakRawHeapBytes: Math.max(...samples.map((s) => s.rawHeapBytes)),
    peakGcHeapBytes: Math.max(...samples.map((s) => s.gcHeapBytes)),
    cycleEndGcHeapBytes: [c1.gcHeapBytes, c2.gcHeapBytes, c3.gcHeapBytes],
    cycleAvgGcHeapBytes: cycleAvgGc,
    netCycleGrowthBytes: c3.gcHeapBytes - c1.gcHeapBytes,
    postCacheGrowthBytes: c3.gcHeapBytes - c2.gcHeapBytes,
    avgCycleGrowthBytes: cycleAvgGc[2] - cycleAvgGc[0],
    slopeBytesPerSwitch: Math.round(linearSlope(postWarmup.map((s) => s.gcHeapBytes))),
    netNodeGrowth: c3.nodes - c1.nodes,
    netListenerGrowth: c3.listeners - c1.listeners,
    netSourceGrowth: c3.sources - c1.sources,
    netLayerGrowth: c3.layers - c1.layers,
    worldReturnGcHeapBytes: worldSample.gcHeapBytes,
    switchMs: summarizeSeries(caseSamples.slice(1).map((s) => s.switchMs), 0),
  }

  return { samples, summary }
}

// =========================================================================
// Report formatting
// =========================================================================
function analyzeFindings(result) {
  const findings = []
  for (const dev of DEVICES) {
    const d = result.devices[dev.key]
    if (!d) continue
    if (d.load.inactiveToolLeaks.length) {
      findings.push(
        `[${dev.key}] Carga anticipada de herramientas inactivas: ${d.load.inactiveToolLeaks.length} recursos (${d.load.inactiveToolLeaks.map((x) => x.path).join(', ')}).`,
      )
    }
    // Check heaviest cold case by bytes and by detail latency
    const coldCases = DEFAULT_CASES.map((c) => ({
      id: c.id,
      detail: d.load.byCase[c.id].cold.detail.p50,
      bytes: d.load.byCase[c.id].cold.bytes.p50,
      reqs: d.load.byCase[c.id].cold.requests.p50,
    }))
    const slowest = [...coldCases].sort((a, b) => b.detail - a.detail)[0]
    const heaviest = [...coldCases].sort((a, b) => b.bytes - a.bytes)[0]
    findings.push(
      `[${dev.key}] Caso más lento en frío: \`${slowest.id}\` (detalle p50 ${fmtMs(slowest.detail)}, ${slowest.reqs} solicitudes, ${fmtMB(slowest.bytes)}). Mayor transferencia: \`${heaviest.id}\` (${fmtMB(heaviest.bytes)}, ${heaviest.reqs} solicitudes).`,
    )
    const mem = d.memorySwitch.summary
    if (mem.postCacheGrowthBytes > 8_000_000) {
      findings.push(
        `[${dev.key}] Posible fuga de memoria entre ciclos calientes (C2→C3 = +${fmtMB(mem.postCacheGrowthBytes)}, C1→C3 = +${fmtMB(mem.netCycleGrowthBytes)}, nodos ${mem.netNodeGrowth >= 0 ? '+' : ''}${mem.netNodeGrowth}, listeners ${mem.netListenerGrowth >= 0 ? '+' : ''}${mem.netListenerGrowth}).`,
      )
    } else if (mem.netCycleGrowthBytes > 10_000_000) {
      findings.push(
        `[${dev.key}] Retención acotada en memoria tras 15 cambios de caso: el heap post-GC sube al cachear los 5 casos en C1→C2 (${fmtMB(mem.cycleEndGcHeapBytes[0])} → ${fmtMB(mem.cycleEndGcHeapBytes[1])}), pero se estabiliza en C2→C3 (${fmtMB(mem.postCacheGrowthBytes)}, pico ${fmtMB(mem.peakGcHeapBytes)}, vuelta al mundo ${fmtMB(mem.worldReturnGcHeapBytes)}). Sin fuga ilimitada; retención permanente atribuible a cachés en memoria de expedientes/perfiles y teselas MapLibre.`,
      )
    } else {
      findings.push(
        `[${dev.key}] Memoria estable tras 15 cambios de caso + vuelta al mundo: crecimiento neto C1→C3 = ${fmtMB(mem.netCycleGrowthBytes)} (C2→C3 = ${fmtMB(mem.postCacheGrowthBytes)}), pico post-GC = ${fmtMB(mem.peakGcHeapBytes)}, instancia WebGL única conservada.`,
      )
    }
    const profExtra = d.profileDraw.runs.find((r) => r.extraTopPaths?.some((p) => p.path.includes('records.bin')))
    if (profExtra) {
      findings.push(
        `[${dev.key}] Al abrir la herramienta Perfil (\`twin3d\`) en casos EFFIS (\`${profExtra.id}\`), se descargan ${fmtKB(profExtra.extraBytes)} extra porque \`ToolBody\` invoca \`useDossier\` (cargando \`atlas/v2/dossier/records.bin\`) aunque \`twin3d\` solo necesita el relieve.`,
      )
    }
    const mot = d.motion.summary
    if (mot.pctOver33ms.p95 > 5 || mot.frameMs.p95 > 33.4) {
      const worstMotion = Object.entries(d.motion.byCase).sort((a, b) => b[1].frameMs.p95 - a[1].frameMs.p95)[0]
      findings.push(
        `[${dev.key}] Picos de fotograma en movimiento: p95=${fmtMs(mot.frameMs.p95)}, >33ms p95=${mot.pctOver33ms.p95}%. Peor caso en movimiento: \`${worstMotion[0]}\` (p95=${fmtMs(worstMotion[1].frameMs.p95)}, TBT p95=${fmtMs(worstMotion[1].tbtMs.p95)}).`,
      )
    }
  }
  return findings
}

function formatSummaryMd(result, budgets, comparison) {
  const rev = result.meta.dist.verification?.revision ?? result.meta.dist.distRepoGitShort ?? 'c26eb36f'
  const lines = [
    '# Referencia reproducible de fluidez · Fireline Atlas',
    '',
    `- **Cliente medido (\`ATLAS_DIST\`)**: \`${result.meta.dist.path}\` (revisión \`${rev}\`, ${result.meta.dist.fileCount} archivos, ${fmtMB(result.meta.dist.totalBytes)}, mayor archivo \`${result.meta.dist.largestFile.path}\` = ${fmtMB(result.meta.dist.largestFile.bytes)})`,
    `- **Edición de datos fijada**: \`${result.meta.pin.base}\` (SHA-256 manifiesto \`${result.meta.pin.manifestSha256}\`)`,
    `- **Entorno**: Chrome \`${result.meta.host.chrome}\` WebGL (${result.meta.host.platform}/${result.meta.host.arch}, ${result.meta.host.cpus} vCPU, ${result.meta.host.totalMemGiB} GiB RAM, Node ${result.meta.host.node})`,
    `- **Transporte sintético**: espejo local vía \`mirror.mjs\`, latencia frío = ${result.meta.transport.latencyMs} ms, caché = 0 ms, teselas raster sintéticas activas (\`tiles: true\`), repeticiones carga = ${result.meta.config.loadRuns}, perfil = ${result.meta.config.profileRuns}, movimiento = ${result.meta.config.motionRuns}.`,
    `- **Límites de paquete (GOAL.md)**: cliente < 50 MB (${result.meta.dist.withinClientCap50MB ? 'OK' : 'EXCEDE'}), archivo máx. ≤ 25 MiB (${result.meta.dist.withinPagesFileCap25MiB ? 'OK' : 'EXCEDE'}).`,
    '',
    '## 1. Resumen global por dispositivo (p50 / p95)',
    '',
  ]

  for (const dev of DEVICES) {
    const d = result.devices[dev.key]
    const b = budgets.devices[dev.key]
    const cold = d.load.summary.cold
    const warm = d.load.summary.warm
    const prof = d.profileDraw.summary
    const mot = d.motion.summary
    const mem = d.memorySwitch.summary
    lines.push(
      `### ${dev.label}`,
      '',
      '| Métrica | Frío p50 | Frío p95 | Caché p50 | Caché p95 | Presupuesto frío p95 | Presupuesto caché p95 |',
      '|---|---:|---:|---:|---:|---:|---:|',
      `| Primera vista útil | ${fmtMs(cold.useful.p50)} | ${fmtMs(cold.useful.p95)} | ${fmtMs(warm.useful.p50)} | ${fmtMs(warm.useful.p95)} | ${fmtMs(b.load.cold.usefulP95Ms)} | ${fmtMs(b.load.warm.usefulP95Ms)} |`,
      `| Geometría visible | ${fmtMs(cold.geometry.p50)} | ${fmtMs(cold.geometry.p95)} | ${fmtMs(warm.geometry.p50)} | ${fmtMs(warm.geometry.p95)} | ${fmtMs(b.load.cold.geometryP95Ms)} | ${fmtMs(b.load.warm.geometryP95Ms)} |`,
      `| Detalle final estable | ${fmtMs(cold.detail.p50)} | ${fmtMs(cold.detail.p95)} | ${fmtMs(warm.detail.p50)} | ${fmtMs(warm.detail.p95)} | ${fmtMs(b.load.cold.detailP95Ms)} | ${fmtMs(b.load.warm.detailP95Ms)} |`,
      `| Solicitudes (misses) | ${cold.requests.p50} | ${cold.requests.p95} | ${warm.requests.p50} | ${warm.requests.p95} | ≤ ${b.load.cold.requestsP95} | ≤ ${b.load.warm.requestsP95} |`,
      `| Transferencia (misses) | ${fmtMB(cold.bytes.p50)} | ${fmtMB(cold.bytes.p95)} | ${fmtKB(warm.bytes.p50)} | ${fmtKB(warm.bytes.p95)} | ≤ ${fmtMB(b.load.cold.bytesP95)} | ≤ ${fmtKB(b.load.warm.bytesP95)} |`,
      `| Bloqueo TBT (>50 ms) | ${fmtMs(cold.tbtMs.p50)} | ${fmtMs(cold.tbtMs.p95)} | ${fmtMs(warm.tbtMs.p50)} | ${fmtMs(warm.tbtMs.p95)} | ≤ ${fmtMs(b.load.cold.tbtP95Ms)} | — |`,
      `| Heap JS en carga | ${fmtMB(cold.heap.p50)} | ${fmtMB(cold.heap.p95)} | ${fmtMB(warm.heap.p50)} | ${fmtMB(warm.heap.p95)} | ≤ ${fmtMB(b.load.cold.heapP95Bytes)} | — |`,
      '',
      '| Interacción / Fluidez / Memoria | p50 | p95 | Detalle / p99 | Presupuesto |',
      '|---|---:|---:|---:|---:|',
      `| Abrir herramienta Perfil (\`twin3d\`) | ${fmtMs(prof.openMs.p50)} | ${fmtMs(prof.openMs.p95)} | red extra p95: ${prof.extraRequests.p95} req / ${fmtKB(prof.extraBytes.p95)} | open p95 ≤ ${fmtMs(b.profileDraw.openP95Ms)} |`,
      `| Dibujo de vértice del perfil (input→paint) | ${fmtMs(prof.vertexPaintMs.p50)} | ${fmtMs(prof.vertexPaintMs.p95)} | 1.ª gráfica p95: ${fmtMs(prof.firstChartMs.p95)} | vértice p95 ≤ ${fmtMs(b.profileDraw.vertexPaintP95Ms)} |`,
      `| Recorrido del deslizador del perfil | ${fmtMs(prof.scrubPaintMs.p50)} | ${fmtMs(prof.scrubPaintMs.p95)} | max: ${fmtMs(prof.scrubPaintMs.max)} | p95 ≤ ${fmtMs(b.profileDraw.scrubPaintP95Ms)} |`,
      `| Fotogramas en movimiento (zoom+órbita+pan) | ${fmtMs(mot.frameMs.p50)} | ${fmtMs(mot.frameMs.p95)} | p99: ${fmtMs(mot.frameMs.p99)} · FPS p50: ${mot.fps.p50} · >33ms p95: ${mot.pctOver33ms.p95}% | p95 ≤ ${fmtMs(b.motion.frameP95Ms)}, >33ms ≤ ${b.motion.pctOver33msMax}% |`,
      `| Memoria tras 15 cambios de caso (+ vuelta) | pico GC: ${fmtMB(mem.peakGcHeapBytes)} | neto C1→C3: ${fmtMB(mem.netCycleGrowthBytes)} | pendiente: ${fmtKB(mem.slopeBytesPerSwitch)}/cambio · nodos ${mem.netNodeGrowth >= 0 ? '+' : ''}${mem.netNodeGrowth} · listeners ${mem.netListenerGrowth >= 0 ? '+' : ''}${mem.netListenerGrowth} | pico ≤ ${fmtMB(b.memorySwitch.peakGcHeapBytes)}, neto ≤ ${fmtMB(b.memorySwitch.netCycleGrowthBytes)} |`,
      '',
    )
  }

  lines.push('## 2. Desglose por caso (carga frío p50 / p95, perfil y movimiento)', '')
  for (const dev of DEVICES) {
    const d = result.devices[dev.key]
    lines.push(
      `### ${dev.label}`,
      '',
      '| Caso | Útil frío (p50/p95) | Geometría frío (p50/p95) | Detalle frío (p50/p95) | Detalle caché (p50/p95) | Reqs frío (p50) | Transfer. frío (p50) | Perfil vértice (p50/p95) | Movim. frame (p50/p95) |',
      '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    )
    for (const c of DEFAULT_CASES) {
      const lc = d.load.byCase[c.id].cold
      const lw = d.load.byCase[c.id].warm
      const pc = d.profileDraw.byCase[c.id]
      const mc = d.motion.byCase[c.id]
      lines.push(
        `| \`${c.id}\` (${c.label.split(' (')[0]}) | ${lc.useful.p50}/${lc.useful.p95} ms | ${lc.geometry.p50}/${lc.geometry.p95} ms | ${lc.detail.p50}/${lc.detail.p95} ms | ${lw.detail.p50}/${lw.detail.p95} ms | ${lc.requests.p50} | ${fmtMB(lc.bytes.p50)} | ${pc ? `${pc.vertexPaintMs.p50}/${pc.vertexPaintMs.p95} ms` : '—'} | ${mc ? `${mc.frameMs.p50}/${mc.frameMs.p95} ms` : '—'} |`,
      )
    }
    lines.push('')
  }

  lines.push('## 3. Hallazgos y diagnóstico inicial', '')
  for (const f of result.findings) lines.push(`- ${f}`)
  lines.push(
    '',
    '## 4. Limitaciones documentadas',
    '',
    '- **Transporte sintético determinista**: `mirror.mjs` intercepta todas las solicitudes con Playwright (`page.context().route`). Las teselas externas de satélite, ortofoto y DEM son PNG sintéticos (256/512 px) con latencia fija de 40 ms en frío y 0 ms en caché emulada (porque el routing de Playwright desactiva la caché HTTP nativa). Los tiempos reflejan el cliente, el archivo local fijado y WebGL/MapLibre, **no** la variabilidad de red ni el tamaño real en bytes de servidores WMS/WMTS en producción.',
    '- **Emulación de móvil sobre hardware macOS**: el perfil móvil (`390×844`, `isMobile: true`, `hasTouch: true`) ejecuta Chrome WebGL/ANGLE Metal en la CPU/GPU del equipo anfitrión. Detecta con fiabilidad regresiones de layout, solicitudes, transferencia, memoria y trabajo en el hilo principal, pero los tiempos absolutos en teléfonos de gama media serán mayores.',
    '- **Camacha (`effis-216098`) sin ortofoto regional en `c26eb36f`**: Madeira queda fuera del cuadro continental de DGT Ortos 2025, por lo que en esta referencia carga solo mosaico global EOX + DEM. Cuando se integre la ortofoto regional de Madeira en Fase 1, el modo comparación destacará el cambio en solicitudes/bytes/detalle de `effis-216098`.',
    '- **Encuadre inicial de Covilhã (`pt-081`) y Ourense (`ourense`)**: ambos casos son extensos y abren por debajo de `z=11` (umbral de ortofoto regional/PNOA); la transición de ortofoto al acercar se ejercita en la suite de movimiento (`zoom +1.8`).',
    '- **Medición de memoria**: `performance.memory` y `HeapProfiler.collectGarbage` vía CDP miden el heap de JS de V8 y métricas del DOM/listeners, no la VRAM GPU asignada internamente por WebGL/Metal.',
    '',
    '## 5. Cómo repetir sobre una nueva compilación y comparar',
    '',
    '```sh',
    '# Medir una nueva compilación y comparar automáticamente contra esta referencia:',
    'ATLAS_DIST="/ruta/a/tu/nuevo/dist" \\',
    '  QA_OUT="data/cache/producto/perf-candidata" \\',
    '  PERF_COMPARE="data/cache/producto/perf-inicial/baseline.json" \\',
    '  node frontend/scripts/qa/chrome-run.mjs frontend/scripts/qa/product-perf.mjs',
    '',
    '# O comparar offline dos informes ya generados:',
    'node frontend/scripts/qa/product-perf-compare.mjs \\',
    '  data/cache/producto/perf-inicial/baseline.json \\',
    '  data/cache/producto/perf-candidata/baseline.json',
    '```',
    '',
  )

  if (comparison) {
    lines.push('---', '', formatComparisonMd(JSON.parse(readFileSync(COMPARE_PATH, 'utf8')), result, comparison))
  }
  return lines.join('\n')
}

// =========================================================================
// Main execution
// =========================================================================
const browser = await launch()
const devicesResult = {}

try {
  const chromeVersion = browser.version()
  console.log('=== Fireline Atlas · Referencia de fluidez WebGL ===')
  console.log('ATLAS_DIST :', dist)
  console.log('ATLAS_DATA :', staged)
  console.log('QA_OUT     :', out)
  console.log('Chrome     :', chromeVersion)
  console.log('Edition    :', pin.base)

  for (const device of DEVICES) {
    console.log(`\n--- Dispositivo: ${device.label} ---`)
    const load = await runLoadSuite(browser, device)
    const profileDraw = await runProfileDrawSuite(browser, device)
    const motion = await runMotionSuite(browser, device)
    const memorySwitch = await runMemorySwitchSuite(browser, device)
    devicesResult[device.key] = { spec: device, load, profileDraw, motion, memorySwitch }
  }

  const result = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    meta: {
      dist: inspectDist(dist),
      pin,
      staged,
      host: hostInfo(chromeVersion),
      transport: { synthetic: true, tiles: true, latencyMs: LATENCY_MS, warmCacheLatencyMs: 0 },
      config: { loadRuns: LOAD_RUNS, profileRuns: PROFILE_RUNS, motionRuns: MOTION_RUNS },
      cases: DEFAULT_CASES,
    },
    devices: devicesResult,
    findings: [],
  }
  result.findings = analyzeFindings(result)
  const budgets = deriveBudgets(result)
  result.budgets = budgets

  let comparison = null
  if (COMPARE_PATH) {
    const baseline = JSON.parse(readFileSync(resolve(COMPARE_PATH), 'utf8'))
    const budgetsObj = BUDGETS_PATH ? JSON.parse(readFileSync(resolve(BUDGETS_PATH), 'utf8')) : baseline.budgets
    comparison = compareAgainstBaseline(baseline, result, budgetsObj)
    writeFileSync(resolve(out, 'comparison.json'), JSON.stringify(comparison, null, 2))
    writeFileSync(resolve(out, 'comparison.md'), formatComparisonMd(baseline, result, comparison))
    console.log(
      `\n=== Comparación vs referencia: ${comparison.passed ? 'OK (0 regresiones)' : `REGRESIÓN (${comparison.regressionCount})`} ===`,
    )
    for (const c of comparison.causes) console.log('CAUSA:', c)
  }

  writeFileSync(resolve(out, 'baseline.json'), JSON.stringify(result, null, 2))
  writeFileSync(resolve(out, 'budgets.json'), JSON.stringify(budgets, null, 2))
  writeFileSync(resolve(out, 'summary.md'), formatSummaryMd(result, budgets, comparison))

  console.log('\nArchivos escritos en:', out)
  if (comparison && !comparison.passed && STRICT_COMPARE) {
    process.exitCode = 1
  }
} finally {
  await browser.close()
}
