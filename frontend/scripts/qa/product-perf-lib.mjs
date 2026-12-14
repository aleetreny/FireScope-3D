// Shared helpers for Fireline Atlas reproducible WebGL performance benchmarking.
// Supports both the main repository checkout and git worktrees without modifying
// the client bundle, node_modules, or data cache of the main checkout.
import { registerHooks } from 'node:module'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import os from 'node:os'

export const worktreeRoot = resolve(import.meta.dirname, '../../..')

function resolveMainRoot() {
  try {
    const common = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: worktreeRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (common) return dirname(resolve(worktreeRoot, common))
  } catch {
    // Fallback to current checkout when not inside a git worktree.
  }
  return worktreeRoot
}

export const mainRoot = resolveMainRoot()

let bootstrapped = false
export function bootstrapWorktreeDeps() {
  if (bootstrapped) return
  bootstrapped = true
  const localNm = resolve(worktreeRoot, 'frontend/node_modules')
  const mainNm = resolve(mainRoot, 'frontend/node_modules')
  if (!existsSync(localNm) && existsSync(mainNm)) {
    const anchor = pathToFileURL(resolve(mainNm, '_worktree_resolver.js')).href
    registerHooks({
      resolve(specifier, context, nextResolve) {
        try {
          return nextResolve(specifier, context)
        } catch (err) {
          if (
            !specifier.startsWith('.') &&
            !specifier.startsWith('/') &&
            !specifier.startsWith('node:') &&
            !specifier.startsWith('file:')
          ) {
            return nextResolve(specifier, { ...context, parentURL: anchor })
          }
          throw err
        }
      },
    })
  }

  // Only provide read-only fallbacks when env vars are unset and the local worktree lacks them.
  const localCache = resolve(worktreeRoot, 'data/cache')
  const mainCache = resolve(mainRoot, 'data/cache')
  const pickDir = (localRel, mainRel) => {
    const localPath = resolve(worktreeRoot, localRel)
    if (existsSync(localPath)) return localPath
    const mainPath = resolve(mainRoot, mainRel)
    return existsSync(mainPath) ? mainPath : localPath
  }

  if (!process.env.ATLAS_DIST) {
    process.env.ATLAS_DIST = pickDir('frontend/dist', 'frontend/dist')
  }
  if (!process.env.ATLAS_DATA) {
    process.env.ATLAS_DATA = pickDir('data/cache/staged', 'data/cache/staged')
  }
  if (!process.env.EFFIS_MIRROR) {
    const effisSpec = JSON.parse(readFileSync(resolve(worktreeRoot, 'frontend/src/atlas/effisLookup.json'), 'utf8'))
    const rel = `effis-lookup/${effisSpec.parent}`
    const candidate = existsSync(resolve(localCache, rel)) ? resolve(localCache, rel) : resolve(mainCache, rel)
    if (existsSync(candidate)) process.env.EFFIS_MIRROR = candidate
  }
  if (!process.env.GLOBFIRE_MIRROR) {
    const rel = 'globfire-fast/test'
    const candidate = existsSync(resolve(localCache, rel)) ? resolve(localCache, rel) : resolve(mainCache, rel)
    if (existsSync(candidate)) process.env.GLOBFIRE_MIRROR = candidate
  }
  if (!process.env.PASS_MIRROR) {
    const rel = 'losse/passes'
    const candidate = existsSync(resolve(localCache, rel)) ? resolve(localCache, rel) : resolve(mainCache, rel)
    if (existsSync(candidate)) process.env.PASS_MIRROR = candidate
  }
  if (!process.env.QA_OUT) {
    process.env.QA_OUT = resolve(worktreeRoot, 'data/cache/producto/perf-inicial')
  }
}

export async function loadMirror() {
  bootstrapWorktreeDeps()
  return import('./mirror.mjs')
}

export const DEVICES = [
  { key: 'desktop', label: 'Escritorio 1440×900', width: 1440, height: 900 },
  { key: 'mobile', label: 'Móvil 390×844', width: 390, height: 844 },
]

export const DEFAULT_CASES = [
  {
    id: 'effis-216098',
    label: 'Camacha (Madeira · EFFIS)',
    family: 'effis-insular',
    profileTest: true,
    motionTest: true,
  },
  {
    id: 'effis-14935',
    label: 'Losse (Francia · EFFIS + BD ORTHO + FIRMS)',
    family: 'effis-ortho-firms',
    profileTest: true,
    motionTest: true,
  },
  {
    id: 'pt-081',
    label: 'Covilhã (Portugal · 40 mapas + DGT)',
    family: 'research-sequence',
    profileTest: true,
    motionTest: true,
  },
  {
    id: 'ourense',
    label: 'Ourense (Galicia · EMSR837 10 mapas)',
    family: 'ems-heavy-vector',
    profileTest: true,
    motionTest: true,
  },
  {
    id: '21391187',
    year: 2025,
    label: 'GlobFire 21391187 (2025 · máscara diaria)',
    family: 'globfire-mask',
    profileTest: false,
    motionTest: false,
  },
]

export function quantile(values, q) {
  const clean = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  if (!clean.length) return null
  const idx = Math.max(0, Math.min(clean.length - 1, Math.ceil(clean.length * q) - 1))
  return clean[idx]
}

export function round(v, digits = 1) {
  if (v == null || !Number.isFinite(v)) return null
  const m = 10 ** digits
  return Math.round(v * m) / m
}

export function summarizeSeries(values, digits = 1) {
  const clean = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  if (!clean.length) return { n: 0, min: null, p50: null, p95: null, p99: null, max: null, mean: null, iqr: null }
  const mean = clean.reduce((a, b) => a + b, 0) / clean.length
  const p25 = quantile(clean, 0.25)
  const p50 = quantile(clean, 0.5)
  const p75 = quantile(clean, 0.75)
  const p95 = quantile(clean, 0.95)
  const p99 = quantile(clean, 0.99)
  return {
    n: clean.length,
    min: round(clean[0], digits),
    p50: round(p50, digits),
    p95: round(p95, digits),
    p99: round(p99, digits),
    max: round(clean[clean.length - 1], digits),
    mean: round(mean, digits),
    iqr: round(p75 - p25, digits),
  }
}

export function inspectDist(distPath) {
  let fileCount = 0
  let totalBytes = 0
  let largestFile = { path: null, bytes: 0 }
  const stack = [distPath]
  while (stack.length) {
    const dir = stack.pop()
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) {
        const size = statSync(full).size
        fileCount++
        totalBytes += size
        if (size > largestFile.bytes) {
          largestFile = { path: relative(distPath, full), bytes: size }
        }
      }
    }
  }
  let verification = null
  const verPath = resolve(distPath, 'VERIFICACION_ATLAS.json')
  if (existsSync(verPath)) {
    try {
      const v = JSON.parse(readFileSync(verPath, 'utf8'))
      verification = {
        revision: v.revision ?? v.commit ?? null,
        edition: v.edition ?? null,
        contentListSha256: v.contentListSha256 ?? null,
      }
    } catch {
      verification = null
    }
  }
  let gitHead = null
  try {
    gitHead = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: dirname(distPath),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    gitHead = null
  }
  return {
    path: distPath,
    fileCount,
    totalBytes,
    largestFile,
    withinClientCap50MB: totalBytes < 50_000_000,
    withinPagesFileCap25MiB: largestFile.bytes <= 25 * 1024 * 1024,
    verification,
    distRepoGitShort: gitHead,
  }
}

export function hostInfo(chromeVersion) {
  return {
    platform: process.platform,
    arch: process.arch,
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model ?? 'unknown',
    totalMemGiB: round(os.totalmem() / 1024 ** 3, 1),
    node: process.version,
    chrome: chromeVersion,
  }
}

// Categorize intercepted requests so regressions can be traced to a specific layer.
export function categorizeRequest(req) {
  const p = String(req.path || '')
  if (p === 'tiles.maps.eox.at') return 'satBase'
  if (p === 'tiles.mapterhorn.com' || p === 's3.amazonaws.com') return 'dem'
  if (
    p === 'www.ign.es' ||
    p === 'data.geopf.fr' ||
    p === 'cartografia.dgterritorio.gov.pt' ||
    p === 'basemap.nationalmap.gov'
  ) {
    return 'regionalOrtho'
  }
  if (p.startsWith('atlas/passes/')) return 'firmsPasses'
  if (p.startsWith('atlas/v2/dossier/')) return 'toolDossier'
  if (p.startsWith('atlas/')) return 'atlasData'
  if (p === 'index.html' || p.startsWith('assets/') || p === 'data-base.json' || p.endsWith('.js') || p.endsWith('.css')) {
    return 'appBundle'
  }
  return 'other'
}

export function breakdownRequests(requests) {
  const byCategory = {}
  for (const r of requests) {
    if (!r.status) continue
    const cat = categorizeRequest(r)
    const entry = (byCategory[cat] ??= { calls: 0, misses: 0, missBytes: 0, totalBytes: 0 })
    entry.calls++
    entry.totalBytes += r.bytes || 0
    if (!r.hit) {
      entry.misses++
      entry.missBytes += r.bytes || 0
    }
  }
  return byCategory
}

// Detect heavy assets that should NOT be fetched while tools are inactive on initial case load.
const INACTIVE_TOOL_PATTERNS = [
  /atlas\/v2\/dossier\/records\.bin/i,
  /atlas\/case-evidence\/catalogue\.json/i,
  /atlas\/dem\/|terrain\.bin|dem\.png|dem\.webp/i,
  /assets\/(?:twin3d|proTools|analyst|vision|lab|twoClocks|compare)(?:[-.][^/]*)?\.js/i,
]

export function detectInactiveToolLoads(requests) {
  const hits = []
  for (const r of requests) {
    if (!r.status || r.status >= 400) continue
    const p = String(r.path || '')
    if (INACTIVE_TOOL_PATTERNS.some((rx) => rx.test(p))) {
      hits.push({ path: p, bytes: r.bytes || 0, status: r.status })
    }
  }
  return hits
}

export function linearSlope(ys) {
  const n = ys.length
  if (n < 2) return 0
  let sx = 0,
    sy = 0,
    sxy = 0,
    sxx = 0
  for (let i = 0; i < n; i++) {
    sx += i
    sy += ys[i]
    sxy += i * ys[i]
    sxx += i * i
  }
  const denom = n * sxx - sx * sx
  return denom ? (n * sxy - sx * sy) / denom : 0
}

// Derive reproducible budgets from a measured baseline with explicit headroom rules:
// - Time metrics: max(baseline * factor, baseline + floorMs) so small fast timings don't flake
// - Frame metrics: absolute & relative caps anchored to 60 Hz (16.7 ms) / 30 Hz (33.3 ms)
// - Transfer / requests: tight headroom (15% + small floor) to catch accidental payload bloat
// - Memory after case switches: cap peak heap and net leak per switch
export function deriveBudgets(baseline) {
  const timeCap = (val, factor, floorMs) => (val == null ? null : Math.ceil(Math.max(val * factor, val + floorMs)))
  const countCap = (val, factor, floor) => (val == null ? null : Math.ceil(Math.max(val * factor, val + floor)))
  const byteCap = (val, factor, floorBytes) => (val == null ? null : Math.ceil(Math.max(val * factor, val + floorBytes)))

  const devices = {}
  for (const dev of DEVICES) {
    const d = baseline.devices[dev.key]
    if (!d) continue
    const cold = d.load.summary.cold
    const warm = d.load.summary.warm
    const prof = d.profileDraw.summary
    const mot = d.motion.summary
    const mem = d.memorySwitch.summary

    devices[dev.key] = {
      load: {
        cold: {
          usefulP50Ms: timeCap(cold.useful.p50, 1.2, 80),
          usefulP95Ms: timeCap(cold.useful.p95, 1.25, 120),
          geometryP50Ms: timeCap(cold.geometry.p50, 1.2, 90),
          geometryP95Ms: timeCap(cold.geometry.p95, 1.25, 140),
          detailP50Ms: timeCap(cold.detail.p50, 1.2, 120),
          detailP95Ms: timeCap(cold.detail.p95, 1.25, 180),
          requestsP95: countCap(cold.requests.p95, 1.15, 8),
          bytesP95: byteCap(cold.bytes.p95, 1.15, 350_000),
          heapP95Bytes: byteCap(cold.heap.p95, 1.25, 20_000_000),
          tbtP95Ms: timeCap(cold.tbtMs.p95, 1.35, 60),
          inactiveToolLeaksMax: 0,
        },
        warm: {
          usefulP50Ms: timeCap(warm.useful.p50, 1.2, 70),
          usefulP95Ms: timeCap(warm.useful.p95, 1.25, 110),
          geometryP50Ms: timeCap(warm.geometry.p50, 1.2, 80),
          geometryP95Ms: timeCap(warm.geometry.p95, 1.25, 120),
          detailP50Ms: timeCap(warm.detail.p50, 1.2, 100),
          detailP95Ms: timeCap(warm.detail.p95, 1.25, 150),
          requestsP95: countCap(warm.requests.p95, 1.2, 3),
          bytesP95: byteCap(warm.bytes.p95, 1.2, 50_000),
        },
      },
      profileDraw: {
        openP50Ms: timeCap(prof.openMs.p50, 1.25, 60),
        openP95Ms: timeCap(prof.openMs.p95, 1.3, 100),
        vertexPaintP50Ms: timeCap(prof.vertexPaintMs.p50, 1.25, 20),
        vertexPaintP95Ms: timeCap(prof.vertexPaintMs.p95, 1.3, 35),
        firstChartP50Ms: timeCap(prof.firstChartMs.p50, 1.25, 25),
        firstChartP95Ms: timeCap(prof.firstChartMs.p95, 1.3, 45),
        scrubPaintP95Ms: timeCap(prof.scrubPaintMs.p95, 1.3, 25),
        extraBytesP95: byteCap(prof.extraBytes.p95, 1.2, 150_000),
      },
      motion: {
        frameP50Ms: Math.max(20, timeCap(mot.frameMs.p50, 1.2, 3)),
        frameP95Ms: Math.max(33.4, timeCap(mot.frameMs.p95, 1.25, 8)),
        frameP99Ms: Math.max(50, timeCap(mot.frameMs.p99, 1.3, 15)),
        pctOver33msMax: round(Math.max(5, (mot.pctOver33ms.p95 ?? 0) * 1.35 + 2), 1),
        pctOver50msMax: round(Math.max(2, (mot.pctOver50ms.p95 ?? 0) * 1.35 + 1), 1),
        tbtP95Ms: timeCap(mot.tbtMs.p95, 1.35, 50),
      },
      memorySwitch: {
        peakGcHeapBytes: byteCap(mem.peakGcHeapBytes, 1.25, 25_000_000),
        netCycleGrowthBytes: byteCap(Math.max(0, mem.netCycleGrowthBytes), 1.35, 15_000_000),
        postCacheGrowthBytes: byteCap(Math.max(0, mem.postCacheGrowthBytes ?? 0), 1.35, 8_000_000),
        slopeBytesPerSwitch: byteCap(Math.max(0, mem.slopeBytesPerSwitch), 1.35, 2_000_000),
        netNodeGrowthMax: countCap(Math.max(0, mem.netNodeGrowth), 1.35, 500),
        netListenerGrowthMax: countCap(Math.max(0, mem.netListenerGrowth), 1.35, 150),
        sameMapInstance: true,
      },
    }
  }

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    sourceRevision: baseline.meta.dist.verification?.revision ?? baseline.meta.dist.distRepoGitShort ?? 'unknown',
    editionSha256: baseline.meta.pin.manifestSha256,
    policy: {
      timeColdP50: 'max(baseline * 1.20, baseline + 80..120ms)',
      timeColdP95: 'max(baseline * 1.25, baseline + 120..180ms)',
      profileDraw: 'max(baseline * 1.25..1.30, baseline + 20..100ms)',
      motionFrames: 'max(frameFloor, baseline * 1.20..1.30 + 3..15ms)',
      transferAndRequests: 'max(baseline * 1.15, baseline + 350 KB / 8 reqs)',
      memorySwitch: 'max(baseline * 1.25..1.35, baseline + 15..25 MB)',
      hardGates: 'zero page errors, zero 4xx/5xx mirror errors, same MapLibre instance across SPA switches, client < 50 MB, max file <= 25 MiB',
    },
    client: {
      maxTotalBytes: 50_000_000,
      maxSingleFileBytes: 25 * 1024 * 1024,
    },
    devices,
  }
}

export function fmtMs(v) {
  return v == null ? '—' : `${round(v, 1)} ms`
}

export function fmtMB(bytes) {
  return bytes == null ? '—' : `${round(bytes / (1024 * 1024), 2)} MB`
}

export function fmtKB(bytes) {
  return bytes == null ? '—' : `${round(bytes / 1024, 1)} KB`
}

export function compareAgainstBaseline(baseline, candidate, budgetsInput) {
  const budgets = budgetsInput ?? baseline.budgets ?? deriveBudgets(baseline)
  const checks = []
  const causes = []
  const warnings = []

  // Guard compatibility warnings
  if (baseline.meta.pin.manifestSha256 !== candidate.meta.pin.manifestSha256) {
    warnings.push(
      `Edición de datos distinta: referencia=${baseline.meta.pin.manifestSha256.slice(0, 12)} vs candidata=${candidate.meta.pin.manifestSha256.slice(0, 12)}.`,
    )
  }
  if (baseline.meta.transport.latencyMs !== candidate.meta.transport.latencyMs) {
    warnings.push(
      `Latencia sintética distinta: referencia=${baseline.meta.transport.latencyMs}ms vs candidata=${candidate.meta.transport.latencyMs}ms.`,
    )
  }

  // Client bundle size budgets
  const addCheck = (scope, metric, unit, baseVal, candVal, budgetMax, lowerIsBetter = true) => {
    const delta = baseVal != null && candVal != null ? round(candVal - baseVal, 2) : null
    const pct = baseVal && candVal != null ? round(((candVal - baseVal) / Math.abs(baseVal)) * 100, 1) : null
    let status = 'OK'
    if (budgetMax != null && candVal != null) {
      if (lowerIsBetter ? candVal > budgetMax : candVal < budgetMax) {
        status = 'REGRESSION'
      } else if (baseVal != null && lowerIsBetter && candVal > baseVal * 1.1 && candVal > budgetMax * 0.9) {
        status = 'WARN'
      }
    }
    checks.push({ scope, metric, unit, baseVal, candVal, delta, pct, budgetMax, status })
    return status
  }

  addCheck(
    'client',
    'totalBytes',
    'bytes',
    baseline.meta.dist.totalBytes,
    candidate.meta.dist.totalBytes,
    budgets.client.maxTotalBytes,
  )
  addCheck(
    'client',
    'largestFileBytes',
    'bytes',
    baseline.meta.dist.largestFile.bytes,
    candidate.meta.dist.largestFile.bytes,
    budgets.client.maxSingleFileBytes,
  )

  for (const dev of DEVICES) {
    const bd = baseline.devices[dev.key]
    const cd = candidate.devices[dev.key]
    const bg = budgets.devices[dev.key]
    if (!bd || !cd || !bg) continue

    // Load cold & warm
    for (const mode of ['cold', 'warm']) {
      const bm = bd.load.summary[mode]
      const cm = cd.load.summary[mode]
      const bgt = bg.load[mode]
      const scope = `${dev.key}.load.${mode}`

      const stUseful50 = addCheck(scope, 'useful.p50', 'ms', bm.useful.p50, cm.useful.p50, bgt.usefulP50Ms)
      const stUseful95 = addCheck(scope, 'useful.p95', 'ms', bm.useful.p95, cm.useful.p95, bgt.usefulP95Ms)
      const stGeo50 = addCheck(scope, 'geometry.p50', 'ms', bm.geometry.p50, cm.geometry.p50, bgt.geometryP50Ms)
      const stGeo95 = addCheck(scope, 'geometry.p95', 'ms', bm.geometry.p95, cm.geometry.p95, bgt.geometryP95Ms)
      const stDet50 = addCheck(scope, 'detail.p50', 'ms', bm.detail.p50, cm.detail.p50, bgt.detailP50Ms)
      const stDet95 = addCheck(scope, 'detail.p95', 'ms', bm.detail.p95, cm.detail.p95, bgt.detailP95Ms)
      const stReq95 = addCheck(scope, 'requests.p95', 'reqs', bm.requests.p95, cm.requests.p95, bgt.requestsP95)
      const stBytes95 = addCheck(scope, 'bytes.p95', 'bytes', bm.bytes.p95, cm.bytes.p95, bgt.bytesP95)
      if (mode === 'cold') {
        addCheck(scope, 'heap.p95', 'bytes', bm.heap.p95, cm.heap.p95, bgt.heapP95Bytes)
        addCheck(scope, 'tbt.p95', 'ms', bm.tbtMs.p95, cm.tbtMs.p95, bgt.tbtP95Ms)
        const baseLeaks = bd.load.inactiveToolLeaks.length
        const candLeaks = cd.load.inactiveToolLeaks.length
        if (addCheck(scope, 'inactiveToolLeaks', 'count', baseLeaks, candLeaks, bgt.inactiveToolLeaksMax) === 'REGRESSION') {
          causes.push(
            `[${scope}] Instrumentos inactivos cargaron datos al inicio (${candLeaks} recursos): ${cd.load.inactiveToolLeaks
              .slice(0, 4)
              .map((x) => x.path)
              .join(', ')}.`,
          )
        }
      }

      if ([stUseful50, stUseful95, stGeo50, stGeo95, stDet50, stDet95, stReq95, stBytes95].includes('REGRESSION')) {
        // Attribute cause by case and request category
        const worseCases = []
        for (const c of DEFAULT_CASES) {
          const bc = bd.load.byCase[c.id]?.[mode]
          const cc = cd.load.byCase[c.id]?.[mode]
          if (!bc || !cc) continue
          const dDet = (cc.detail.p50 ?? 0) - (bc.detail.p50 ?? 0)
          const dBytes = (cc.bytes.p50 ?? 0) - (bc.bytes.p50 ?? 0)
          const dReq = (cc.requests.p50 ?? 0) - (bc.requests.p50 ?? 0)
          if (dDet > 60 || dBytes > 150_000 || dReq > 5) {
            worseCases.push(`${c.id} (detail ${dDet >= 0 ? '+' : ''}${round(dDet, 0)}ms, reqs ${dReq >= 0 ? '+' : ''}${round(dReq, 0)}, bytes ${dBytes >= 0 ? '+' : ''}${fmtKB(dBytes)})`)
          }
        }
        const catDeltas = []
        const bCat = bd.load.categoryAvg?.[mode] ?? {}
        const cCat = cd.load.categoryAvg?.[mode] ?? {}
        for (const cat of new Set([...Object.keys(bCat), ...Object.keys(cCat)])) {
          const dm = (cCat[cat]?.missBytes ?? 0) - (bCat[cat]?.missBytes ?? 0)
          const dr = (cCat[cat]?.misses ?? 0) - (bCat[cat]?.misses ?? 0)
          if (dm > 50_000 || dr > 3) {
            catDeltas.push(`${cat}: +${round(dr, 1)} reqs / +${fmtKB(dm)}`)
          }
        }
        causes.push(
          `[${scope}] Regresión en carga/transferencia. Casos más afectados: ${worseCases.join('; ') || 'varios'}. Categorías con mayor aumento: ${catDeltas.join('; ') || 'sin cambio de red (posible cuello en CPU/WebGL/hilo principal)'}.`,
        )
      }
    }

    // Profile draw
    const bp = bd.profileDraw.summary
    const cp = cd.profileDraw.summary
    const pg = bg.profileDraw
    const pScope = `${dev.key}.profileDraw`
    const stOpen = addCheck(pScope, 'open.p50', 'ms', bp.openMs.p50, cp.openMs.p50, pg.openP50Ms)
    const stOpen95 = addCheck(pScope, 'open.p95', 'ms', bp.openMs.p95, cp.openMs.p95, pg.openP95Ms)
    const stVert50 = addCheck(pScope, 'vertexPaint.p50', 'ms', bp.vertexPaintMs.p50, cp.vertexPaintMs.p50, pg.vertexPaintP50Ms)
    const stVert95 = addCheck(pScope, 'vertexPaint.p95', 'ms', bp.vertexPaintMs.p95, cp.vertexPaintMs.p95, pg.vertexPaintP95Ms)
    const stChart50 = addCheck(pScope, 'firstChart.p50', 'ms', bp.firstChartMs.p50, cp.firstChartMs.p50, pg.firstChartP50Ms)
    const stChart95 = addCheck(pScope, 'firstChart.p95', 'ms', bp.firstChartMs.p95, cp.firstChartMs.p95, pg.firstChartP95Ms)
    const stScrub95 = addCheck(pScope, 'scrubPaint.p95', 'ms', bp.scrubPaintMs.p95, cp.scrubPaintMs.p95, pg.scrubPaintP95Ms)
    const stPBytes = addCheck(pScope, 'extraBytes.p95', 'bytes', bp.extraBytes.p95, cp.extraBytes.p95, pg.extraBytesP95)
    if ([stOpen, stOpen95, stVert50, stVert95, stChart50, stChart95, stScrub95, stPBytes].includes('REGRESSION')) {
      causes.push(
        `[${pScope}] Regresión al abrir o dibujar el perfil (open p95 ${fmtMs(bp.openMs.p95)} -> ${fmtMs(cp.openMs.p95)}, vértice p95 ${fmtMs(bp.vertexPaintMs.p95)} -> ${fmtMs(cp.vertexPaintMs.p95)}, red extra p95 ${fmtKB(bp.extraBytes.p95)} -> ${fmtKB(cp.extraBytes.p95)}). Revisar muestreo DEM/polígonos en twin3d, carga de malla o re-renders del panel.`,
      )
    }

    // Motion
    const bm = bd.motion.summary
    const cm = cd.motion.summary
    const mg = bg.motion
    const mScope = `${dev.key}.motion`
    const stF50 = addCheck(mScope, 'frame.p50', 'ms', bm.frameMs.p50, cm.frameMs.p50, mg.frameP50Ms)
    const stF95 = addCheck(mScope, 'frame.p95', 'ms', bm.frameMs.p95, cm.frameMs.p95, mg.frameP95Ms)
    const stF99 = addCheck(mScope, 'frame.p99', 'ms', bm.frameMs.p99, cm.frameMs.p99, mg.frameP99Ms)
    const stD33 = addCheck(mScope, 'pctOver33ms.p95', '%', bm.pctOver33ms.p95, cm.pctOver33ms.p95, mg.pctOver33msMax)
    const stD50 = addCheck(mScope, 'pctOver50ms.p95', '%', bm.pctOver50ms.p95, cm.pctOver50ms.p95, mg.pctOver50msMax)
    const stTbt = addCheck(mScope, 'tbt.p95', 'ms', bm.tbtMs.p95, cm.tbtMs.p95, mg.tbtP95Ms)
    if ([stF50, stF95, stF99, stD33, stD50, stTbt].includes('REGRESSION')) {
      causes.push(
        `[${mScope}] Regresión de fluidez en movimiento (frame p95 ${fmtMs(bm.frameMs.p95)} -> ${fmtMs(cm.frameMs.p95)}, >33ms ${bm.pctOver33ms.p95}% -> ${cm.pctOver33ms.p95}%, TBT p95 ${fmtMs(bm.tbtMs.p95)} -> ${fmtMs(cm.tbtMs.p95)}). Revisar recarga de teselas en vuelo/zoom, capas vectoriales densas (Ourense/Covilhã) o trabajo síncrono en eventos render/move.`,
      )
    }

    // Memory switch
    const bmem = bd.memorySwitch.summary
    const cmem = cd.memorySwitch.summary
    const memG = bg.memorySwitch
    const memScope = `${dev.key}.memorySwitch`
    const stPeak = addCheck(memScope, 'peakGcHeap', 'bytes', bmem.peakGcHeapBytes, cmem.peakGcHeapBytes, memG.peakGcHeapBytes)
    const stGrow = addCheck(
      memScope,
      'netCycleGrowth',
      'bytes',
      bmem.netCycleGrowthBytes,
      cmem.netCycleGrowthBytes,
      memG.netCycleGrowthBytes,
    )
    const stPostCache =
      memG.postCacheGrowthBytes != null
        ? addCheck(
            memScope,
            'postCacheGrowth',
            'bytes',
            bmem.postCacheGrowthBytes,
            cmem.postCacheGrowthBytes,
            memG.postCacheGrowthBytes,
          )
        : 'OK'
    const stSlope = addCheck(
      memScope,
      'slopePerSwitch',
      'bytes',
      bmem.slopeBytesPerSwitch,
      cmem.slopeBytesPerSwitch,
      memG.slopeBytesPerSwitch,
    )
    const stNodes = addCheck(memScope, 'netNodeGrowth', 'nodes', bmem.netNodeGrowth, cmem.netNodeGrowth, memG.netNodeGrowthMax)
    const stList = addCheck(
      memScope,
      'netListenerGrowth',
      'listeners',
      bmem.netListenerGrowth,
      cmem.netListenerGrowth,
      memG.netListenerGrowthMax,
    )
    if (!cmem.sameMapInstance) {
      checks.push({
        scope: memScope,
        metric: 'sameMapInstance',
        unit: 'bool',
        baseVal: 1,
        candVal: 0,
        delta: -1,
        pct: -100,
        budgetMax: 1,
        status: 'REGRESSION',
      })
      causes.push(`[${memScope}] Se reconstruyó la instancia WebGL de MapLibre al cambiar de caso (rompe el contrato de mapa único).`)
    }
    if ([stPeak, stGrow, stPostCache, stSlope, stNodes, stList].includes('REGRESSION')) {
      causes.push(
        `[${memScope}] Regresión de memoria tras cambios de caso (pico GC ${fmtMB(bmem.peakGcHeapBytes)} -> ${fmtMB(cmem.peakGcHeapBytes)}, neto C1→C3 ${fmtMB(bmem.netCycleGrowthBytes)} -> ${fmtMB(cmem.netCycleGrowthBytes)}, C2→C3 ${fmtMB(bmem.postCacheGrowthBytes)} -> ${fmtMB(cmem.postCacheGrowthBytes)}, nodos +${cmem.netNodeGrowth}, listeners +${cmem.netListenerGrowth}, fuentes MapLibre +${cmem.netSourceGrowth}). Revisar limpieza de fuentes/capas, caché de perfiles/lotes y listeners al desmontar Case.`,
      )
    }
  }

  const regressions = checks.filter((c) => c.status === 'REGRESSION')
  const warns = checks.filter((c) => c.status === 'WARN')
  return {
    passed: regressions.length === 0,
    regressionCount: regressions.length,
    warnCount: warns.length,
    totalChecks: checks.length,
    warnings,
    causes,
    checks,
  }
}

export function formatComparisonMd(baseline, candidate, comparison) {
  const lines = [
    '# Comparación de rendimiento · Fireline Atlas',
    '',
    `- **Referencia**: \`${baseline.meta.dist.verification?.revision ?? baseline.meta.dist.distRepoGitShort ?? 'unknown'}\` (\`${baseline.meta.dist.path}\`)`,
    `- **Candidata**: \`${candidate.meta.dist.verification?.revision ?? candidate.meta.dist.distRepoGitShort ?? 'unknown'}\` (\`${candidate.meta.dist.path}\`)`,
    `- **Estado global**: **${comparison.passed ? 'APROBADA (0 regresiones)' : `REGRESIÓN (${comparison.regressionCount} incumplimientos)`}** · Avisos: ${comparison.warnCount} · Comprobaciones: ${comparison.totalChecks}`,
    '',
  ]
  if (comparison.warnings.length) {
    lines.push('## Advertencias de comparabilidad', '')
    for (const w of comparison.warnings) lines.push(`- ${w}`)
    lines.push('')
  }
  if (comparison.causes.length) {
    lines.push('## Causas probables de regresiones detectadas', '')
    for (const c of comparison.causes) lines.push(`- ${c}`)
    lines.push('')
  }
  lines.push(
    '## Tabla de comprobaciones',
    '',
    '| Ámbito | Métrica | Referencia | Candidata | Delta | Presupuesto | Estado |',
    '|---|---|---:|---:|---:|---:|---|',
  )
  const fmt = (v, unit) => {
    if (v == null) return '—'
    if (unit === 'bytes') return fmtMB(v)
    if (unit === 'ms') return fmtMs(v)
    if (unit === '%') return `${v}%`
    return String(v)
  }
  for (const c of comparison.checks) {
    const deltaStr =
      c.delta == null
        ? '—'
        : `${c.delta >= 0 ? '+' : ''}${c.unit === 'bytes' ? fmtKB(c.delta) : c.delta}${c.pct != null ? ` (${c.pct >= 0 ? '+' : ''}${c.pct}%)` : ''}`
    lines.push(
      `| ${c.scope} | ${c.metric} | ${fmt(c.baseVal, c.unit)} | ${fmt(c.candVal, c.unit)} | ${deltaStr} | ${fmt(c.budgetMax, c.unit)} | **${c.status}** |`,
    )
  }
  lines.push('')
  return lines.join('\n')
}
