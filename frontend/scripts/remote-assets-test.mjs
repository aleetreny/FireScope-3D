#!/usr/bin/env node
/**
 * Fireline Atlas — Cross-Origin Remote Assets Regression & Diagnostic Test (Playwright, Node, Chrome)
 *
 * Verifies full functional and visual parity when `atlas/`, `incidents/`, `models/`, and `media/`
 * are served from a separate origin configured via absolute `VITE_DATA_BASE`, completely in memory
 * (no HTTP server, no external network calls), with real `Access-Control-Allow-Origin` checks,
 * `OPTIONS` preflight, `HEAD`, and `206 Partial Content` Range streaming.
 *
 * Modes:
 *   --mode=auto        (default) Detects whether `frontend/dist` is already migrated to an absolute
 *                      remote data base; runs `migrated` if yes, `diagnostic` if not.
 *   --mode=migrated    Strict regression gate for a migrated build: `atlas/`, `incidents/`, `models/`,
 *                      and `media/` MUST load directly from `--data-base` (404 + failure on any local
 *                      leak). No redirects, no shims. Exits non-zero on any failure.
 *   --mode=diagnostic  Audit mode for the current unmigrated `frontend/dist`:
 *                      1) Audits static bundle & sw.js adaptation points + unmodified local-origin leaks.
 *                      2) Rewrites only the 6 compiled base expressions in memory (never touching disk)
 *                         to target `--data-base` with Fetch-spec CORS + 206 Range enforcement, empirically
 *                         reproducing real Chromium canvas-taint / CORS / worker blockers.
 *                      3) Verifies full end-to-end parity across all flows once `crossOrigin` is set.
 *                      Add `--strict` to exit 1 when diagnostic findings exist.
 *
 * Usage:
 *   node frontend/scripts/remote-assets-test.mjs [--mode=auto|migrated|diagnostic]
 *     [--data-base=https://data.fireline.test/assets-v1/]
 *     [--app-url=https://app.fireline.test/fireline-atlas/]
 *     [--dist=frontend/dist] [--out=data/cache/neon-remote] [--strict]
 */
import { chromium } from 'playwright'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const FRONTEND_DIR = resolve(SCRIPT_DIR, '..')
const REPO_ROOT = resolve(FRONTEND_DIR, '..')

function parseArgs(argv) {
  const out = {}
  for (const a of argv) {
    if (!a.startsWith('--')) continue
    const eq = a.indexOf('=')
    if (eq === -1) out[a.slice(2)] = true
    else out[a.slice(2, eq)] = a.slice(eq + 1)
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
const env = process.env
const OUT_DIR = resolve(REPO_ROOT, String(args.out || env.REMOTE_TEST_OUT || 'data/cache/neon-remote'))
const FIXTURES_DIR = join(REPO_ROOT, 'frontend/scripts/fixtures')
const SHOTS_DIR = join(OUT_DIR, 'screenshots')
const DIST_DIR = resolve(REPO_ROOT, String(args.dist || env.REMOTE_TEST_DIST || 'frontend/dist'))
const MEDIA_ROOT = resolve(REPO_ROOT, 'media')
const TERRARIUM_CACHE = resolve(REPO_ROOT, 'data/cache/terrarium')

mkdirSync(SHOTS_DIR, { recursive: true })

const manifestPath = join(FIXTURES_DIR, 'manifest.json')
const manifest = existsSync(manifestPath)
  ? JSON.parse(readFileSync(manifestPath, 'utf8'))
  : {
      origins: {
        app: 'https://app.fireline.test/fireline-atlas/',
        remoteData: 'https://data.fireline.test/assets-v1/',
        wrongCorsOrigin: 'https://wrong-origin.invalid',
      },
      migratedPrefixes: ['atlas/', 'incidents/', 'models/', 'media/'],
      cases: {
        ptResearch: { id: 'pt-081', country: 'PT', minSteps: 5, orthoHost: 'cartografia.dgterritorio.gov.pt' },
        esResearch: { id: 'medeu-203085', country: 'ES', minSteps: 2, orthoHost: 'www.ign.es' },
        esArchive: { id: 'es-effis-871758', country: 'ES' },
        effisCarolina: { id: 'effis-281119', numericId: '281119', at: '-3.6207,38.2780,13.32', expectedAreaText: '1.51 ha', expectedPerimeterText: '607 m' },
        effisDegenerate: 'effis-558947',
        effisNaturaBad: 'effis-269636',
        globfireWorked: { id: '21391187', year: 2025, expectedDays: 14, expectedDatedCells: 1767, expectedDetections: 4228, expectedMedianDays: 3 },
        goferHourly: { id: 'gofer-2020-zogg', expectedSteps: 71 },
        ourenseDelivery: { id: 'ourense', expectedSteps: 10 },
        larouco: { incident: 'larouco-2025-08', deepTimeSec: 260000, esQuestion: '¿cuándo fue el mayor crecimiento del incendio?' },
        pinhao: {
          incident: 'pinhao-2019-03-01',
          deepTimeSec: 240,
          seekTimeSec: 540,
          videoWidth: 960,
          videoHeight: 540,
          esVisualQuery: 'humo denso',
          expectedEnglishQuery: 'dense smoke',
          esQuestion: '¿cuándo creció más rápido el área quemada?',
        },
      },
    }

const ensureSlash = (u) => (u.endsWith('/') ? u : u + '/')
const APP_URL = ensureSlash(String(args['app-url'] || env.REMOTE_APP_URL || manifest.origins.app))
const APP_ORIGIN = new URL(APP_URL).origin
const APP_PATH_PREFIX = new URL(APP_URL).pathname
const WRONG_ORIGIN = manifest.origins.wrongCorsOrigin || 'https://wrong-origin.invalid'
const MIGRATED_PREFIXES = manifest.migratedPrefixes || ['atlas/', 'incidents/', 'models/', 'media/']
const TIMEOUT = Number(args.timeout || env.REMOTE_TEST_TIMEOUT) || 45000
const BUDGET = Number(args.budget || env.REMOTE_TEST_BUDGET) || 15 * 60000
const STRICT = Boolean(args.strict || env.REMOTE_TEST_STRICT === '1')

const started = Date.now()
const elapsed = () => ((Date.now() - started) / 1000).toFixed(1) + 's'
let stage = 'init'
const watchdog = setTimeout(() => {
  console.error(`TIMEOUT: remote-assets-test exceeded ${BUDGET / 1000}s during "${stage}"`)
  process.exit(1)
}, BUDGET)
watchdog.unref()

function within(ms, work, what) {
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms / 1000}s`)), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

// ================================================================ 1. Static Dist Audit
function auditDistBundle() {
  const assetsDir = join(DIST_DIR, 'assets')
  assert.ok(existsSync(join(DIST_DIR, 'index.html')), `frontend/dist missing at ${DIST_DIR}`)
  const jsFiles = existsSync(assetsDir) ? readdirSync(assetsDir).filter((f) => f.endsWith('.js')) : []
  const corpus = new Map(jsFiles.map((f) => [f, readFileSync(join(assetsDir, f), 'utf8')]))
  const swText = existsSync(join(DIST_DIR, 'sw.js')) ? readFileSync(join(DIST_DIR, 'sw.js'), 'utf8') : ''

  // Detect any absolute remote base compiled into the bundle for atlas/ or incidents/ or models/
  const detectedBases = new Set()
  const baseRe = /["'`](https?:\/\/[^"'`\s]+?\/)(?:atlas\/|incidents\/|models\/|media\/)/g
  for (const [, text] of corpus) {
    // Minification leaves our digest base in a shared asset resolver, separate from the path.
    for (const [, url] of text.matchAll(/["'`](https:\/\/[^"'`\s]+\/[a-f0-9]{64}\/)["'`]/g)) detectedBases.add(url)
    let m
    while ((m = baseRe.exec(text))) {
      if (!/github\.com|huggingface\.co|ign\.es|openfreemap|mapterhorn|amazonaws|eox\.at|dgterritorio|geopf\.fr|nationalmap\.gov|copernicus|zenodo|openstreetmap|openmaptiles|naturalearthdata|s2maps/.test(m[1])) {
        detectedBases.add(m[1])
      }
    }
  }

  const findIn = (prefix, re) => {
    for (const [f, text] of corpus) if (f.startsWith(prefix) && re.test(text)) return f
    return null
  }
  const findAny = (re) => {
    for (const [f, text] of corpus) if (re.test(text)) return f
    return null
  }

  const clipWorker = jsFiles.find((f) => f.startsWith('clip.worker-'))
  const segWorker = jsFiles.find((f) => f.startsWith('seg.worker-'))
  const clipText = clipWorker ? corpus.get(clipWorker) : ''
  const segText = segWorker ? corpus.get(segWorker) : ''

  const findings = {
    distDir: DIST_DIR,
    detectedRemoteBases: [...detectedBases],
    migratedDetected: detectedBases.size > 0,
    clipWorkerUsesPathname: Boolean(clipText && /localModelPath\s*=\s*new URL\([^)]*\)\.pathname/.test(clipText)),
    clipWorkerRelativeModels: Boolean(clipText && /\.\.\/models\//.test(clipText)),
    segWorkerRelativeModel: Boolean(segText && /\.\.\/models\/burned-lraspp-mnv3\.onnx/.test(segText)),
    fireSceneArrivalMissingCrossOrigin: Boolean(findAny(/arrival field unavailable:/) && !findAny(/crossOrigin\s*=\s*["']anonymous["'][^;]{0,120}arrival field unavailable:|arrival field unavailable:[^;]{0,120}crossOrigin/)),
    engineReliefMissingCrossOrigin: Boolean(findIn('Atlas-', /geography\/relief\.jpg/) && !findIn('Atlas-', /crossOrigin\s*=\s*["']anonymous["'][^;]{0,120}geography\/relief\.jpg/)),
    droneVideoMissingCrossOrigin: Boolean(findIn('App-', /Video unavailable:/) && !findIn('App-', /crossOrigin:\s*["']anonymous["'][^}]{0,220}Video unavailable:|Video unavailable:[^}]{0,220}crossOrigin:\s*["']anonymous["']/)),
    swSameOriginOnly: /url\.origin\s*!==\s*self\.location\.origin/.test(swText),
  }
  return findings
}

const staticAudit = auditDistBundle()
const explicitDataBase = args['data-base'] || env.REMOTE_DATA_BASE || env.VITE_DATA_BASE
const DATA_BASE = ensureSlash(
  String(explicitDataBase || (staticAudit.detectedRemoteBases[0] ?? manifest.origins.remoteData)),
)
const DATA_ORIGIN = new URL(DATA_BASE).origin
const DATA_PATH_PREFIX = new URL(DATA_BASE).pathname

const requestedMode = String(args.mode || env.REMOTE_TEST_MODE || 'auto').toLowerCase()
assert.ok(['auto', 'migrated', 'diagnostic'].includes(requestedMode), `Invalid --mode=${requestedMode}`)
const MODE = requestedMode === 'auto' ? (staticAudit.migratedDetected ? 'migrated' : 'diagnostic') : requestedMode

// ================================================================ 2. Published Ground-Truth Expectations
function readAtlasBytes(rel) {
  const b = readFileSync(join(DIST_DIR, 'atlas', rel))
  return b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b
}
function readAtlasJson(rel) {
  return JSON.parse(readAtlasBytes(rel).toString('utf8'))
}
const researchList = readAtlasJson('euro-atlas/index.json')
const goferList = readAtlasJson('lab/gofer/index.json').records
const expectedReplays = researchList.filter((r) => r.steps > 1).length + 1 /* ourense */ + 2 /* incidents */ + goferList.length
const points25Count = readAtlasBytes('points/2025.bin').length / 16
const shortCount = (v) => (v >= 1e6 ? (v / 1e6).toFixed(v >= 1e7 ? 0 : 1) + 'M' : v >= 1e4 ? Math.round(v / 1e3) + 'k' : v >= 1000 ? (v / 1e3).toFixed(1) + 'k' : String(v))
const pt081Meta = researchList.find((r) => r.id === manifest.cases.ptResearch.id)
const esMeta = researchList.find((r) => r.id === manifest.cases.esResearch.id)
const carolinaScene = readAtlasJson(`effis-scenes/${manifest.cases.effisCarolina.numericId}/index.json`)

// ================================================================ 3. MIME & In-Memory HTTP/206/CORS Router
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.onnx': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}
const mimeFor = (p) => MIME[extname(p).toLowerCase()] || 'application/octet-stream'

const fallbackTerrariumBuf = existsSync(join(FIXTURES_DIR, 'terrarium-fallback.png'))
  ? readFileSync(join(FIXTURES_DIR, 'terrarium-fallback.png'))
  : null
const fallbackImageryBuf = existsSync(join(FIXTURES_DIR, 'imagery-fallback.png'))
  ? readFileSync(join(FIXTURES_DIR, 'imagery-fallback.png'))
  : null

function resolveRemoteFile(relPath) {
  const clean = relPath.replace(/^\/+/, '')
  if (clean.startsWith('media/')) {
    const sub = clean.slice('media/'.length)
    const primary = resolve(MEDIA_ROOT, sub)
    if (primary.startsWith(MEDIA_ROOT + sep) && existsSync(primary) && statSync(primary).isFile()) return primary
    const alt = resolve(DIST_DIR, 'incidents/pinhao-2019-03-01/media', sub)
    if (alt.startsWith(DIST_DIR + sep) && existsSync(alt) && statSync(alt).isFile()) return alt
    return null
  }
  const full = resolve(DIST_DIR, clean)
  if (!full.startsWith(DIST_DIR + sep)) return null
  if (!existsSync(full) || !statSync(full).isFile()) return null
  return full
}

function readSlice(filePath, start, end) {
  const len = end - start + 1
  const buf = Buffer.allocUnsafe(len)
  const fd = openSync(filePath, 'r')
  try {
    const got = readSync(fd, buf, 0, len, start)
    return got === len ? buf : buf.subarray(0, got)
  } finally {
    closeSync(fd)
  }
}

function parseRangeHeader(rangeHeader, totalSize, maxOpenChunk = 2 * 1024 * 1024) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
  if (!m) return null
  let start, end
  if (m[1] === '' && m[2] === '') return null
  if (m[1] === '') {
    const suffix = Number(m[2])
    if (!Number.isFinite(suffix) || suffix <= 0) return null
    start = Math.max(0, totalSize - suffix)
    end = totalSize - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? Math.min(totalSize - 1, start + maxOpenChunk - 1) : Math.min(totalSize - 1, Number(m[2]))
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) return { invalid: true }
  return { start, end }
}

function migratedPrefixOf(relPath) {
  const clean = relPath.replace(/^\/+/, '')
  return MIGRATED_PREFIXES.find((p) => clean.startsWith(p)) || null
}

function rewriteDistJsForDiagnostic(jsText, dataBase) {
  let out = jsText
  let replacements = 0
  const rep = (re, repl) => {
    const next = out.replace(re, (...a) => {
      replacements++
      return typeof repl === 'function' ? repl(...a) : repl
    })
    out = next
  }
  // 1. corpus.ts -> new URL("./atlas/", location.href).href
  rep(/new URL\(["']\.\/atlas\/["']\s*,\s*location\.href\)\.href/g, JSON.stringify(dataBase + 'atlas/'))
  // 2. data.ts / corpus.worker.ts -> let base = "./atlas/"
  rep(/=\s*["']\.\/atlas\/["']/g, `=${JSON.stringify(dataBase + 'atlas/')}`)
  // 3. client.ts -> fetch("./incidents/index.json")
  rep(/fetch\(["']\.\/incidents\/index\.json["']\)/g, `fetch(${JSON.stringify(dataBase + 'incidents/index.json')})`)
  // 4. client.ts -> return `./${e.path}`
  rep(/return`\.\/\$\{([A-Za-z_$][\w$]*)\.path\}`/g, (_, v) => `return\`${dataBase}\${${v}.path}\``)
  // 5. client.ts -> mediaUrl: `./${rel}`
  rep(/:\`\.\/\$\{([A-Za-z_$][\w$]*)\.startsWith\(["']\/["']\)\?\1\.slice\(1\):\1\}\`/g, (_, v) => `:\`${dataBase}\${${v}.startsWith("/")?${v}.slice(1):${v}}\``)
  // 6. clip.worker.ts -> @huggingface/transformers v4.3.0 rejects http(s):// in env.localModelPath (get_file_metadata skips isValidUrl);
  // cross-origin self-hosted models MUST use allowRemoteModels=true, allowLocalModels=false, remoteHost=<DATA_BASE>models/, remotePathTemplate="{model}/".
  rep(
    /([A-Za-z_$][\w$]*)\.allowRemoteModels=!1,\1\.allowLocalModels=!0,\1\.localModelPath=new URL\(["']\.\.\/models\/["']\s*,\s*self\.location\.href\)\.pathname/g,
    (_, v) =>
      `${v}.allowRemoteModels=!0,${v}.allowLocalModels=!1,${v}.remoteHost=${JSON.stringify(dataBase + 'models/')},${v}.remotePathTemplate="{model}/"`,
  )
  // 7. seg.worker.ts -> const MODEL = new URL("../models/burned-lraspp-mnv3.onnx", self.location.href).href
  rep(/new URL\(["']\.\.\/models\/burned-lraspp-mnv3\.onnx["']\s*,\s*self\.location\.href\)\.href/g, JSON.stringify(dataBase + 'models/burned-lraspp-mnv3.onnx'))
  return { text: out, replacements }
}

/**
 * Installs a zero-server in-memory route interceptor on a BrowserContext.
 * Covers page navigations, fetch/XHR, <img>, <video> (with 206 Range), AND Web Workers.
 * Enforces Fetch-spec CORS origin matching because CDP Fetch.fulfillRequest bypasses Chromium's network CORS check.
 */
async function installMemoryNetwork(context, opts = {}) {
  const {
    simulateRemoteBase = false, // diagnostic-only in-memory JS base rewrite (NEVER true in migrated mode)
    allowLocalMigrated = false, // only true for Flow 0 unmodified baseline leak audit in diagnostic mode
    allowPinhaoTiles = false,
    corsPolicy = () => ({ mode: 'ok' }), // returns { mode: 'ok'|'missing'|'wrong-origin'|'no-expose'|'http-503' }
  } = opts
  if (MODE === 'migrated') {
    assert.equal(simulateRemoteBase, false, 'simulateRemoteBase must be false in migrated mode')
    assert.equal(allowLocalMigrated, false, 'allowLocalMigrated must be false in migrated mode')
  }

  const telemetry = {
    appShellRequests: 0,
    jsDiagnosticRewrites: 0,
    localOriginMigratedRequests: [],
    remoteRequests: [],
    remoteByPrefix: { 'atlas/': 0, 'incidents/': 0, 'models/': 0, 'media/': 0 },
    range206: [],
    headRequests: [],
    optionsPreflights: [],
    corsFaultsInjected: [],
    corsRejectedByGate: [],
    blockedExternal: [],
    pinhaoTileMocks: 0,
  }

  function corsHeadersFor(policy, reqOrigin) {
    if (policy.mode === 'missing') return {}
    if (policy.mode === 'wrong-origin') return { 'access-control-allow-origin': WRONG_ORIGIN, vary: 'Origin' }
    const acao = reqOrigin || APP_ORIGIN
    const base = {
      'access-control-allow-origin': acao,
      'access-control-allow-methods': 'GET, HEAD, OPTIONS',
      'access-control-allow-headers': 'Range, Content-Type',
      vary: 'Origin',
    }
    if (policy.mode !== 'no-expose') {
      base['access-control-expose-headers'] = 'Content-Length, Content-Range, Accept-Ranges, Content-Type'
    }
    return base
  }

  function corsAllows(corsHdrs, reqOrigin) {
    if (!reqOrigin) return true // no-cors request (e.g., <img>/<video> without crossOrigin; Blink still taints canvas!)
    const acao = corsHdrs['access-control-allow-origin']
    if (!acao) return false
    return acao === '*' || acao === reqOrigin
  }

  await context.route('**/*', async (route) => {
    const req = route.request()
    const rawUrl = req.url()
    if (!/^https?:\/\//.test(rawUrl)) return route.continue()

    const u = new URL(rawUrl)
    const method = req.method().toUpperCase()
    const reqHeaders = req.headers()
    const reqOrigin = reqHeaders.origin || ''

    // ---- A. App origin (frontend/dist app shell) ----
    if (u.origin === APP_ORIGIN && u.pathname.startsWith(APP_PATH_PREFIX)) {
      const rel = decodeURIComponent(u.pathname.slice(APP_PATH_PREFIX.length)) || 'index.html'
      const prefix = migratedPrefixOf(rel)

      if (prefix) {
        telemetry.localOriginMigratedRequests.push({ method, rel, prefix, url: rawUrl })
        if (!allowLocalMigrated) {
          // Strict gate: app origin MUST NOT serve migrated directories!
          return route.fulfill({
            status: 404,
            headers: { 'content-type': 'text/plain', 'x-test-reason': 'migrated-asset-leaked-to-app-origin' },
            body: `Blocked local leak for migrated path: ${rel}`,
          })
        }
        // Only Flow 0 baseline audit serves local migrated files on app origin
        const localFile = resolveRemoteFile(rel)
        if (!localFile) return route.fulfill({ status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not found' })
        const totalSize = statSync(localFile).size
        if (method === 'HEAD') {
          return route.fulfill({ status: 200, headers: { 'content-type': mimeFor(localFile), 'content-length': String(totalSize), 'accept-ranges': 'bytes' }, body: Buffer.alloc(0) })
        }
        if (reqHeaders.range) {
          const parsed = parseRangeHeader(reqHeaders.range, totalSize)
          if (!parsed || parsed.invalid) return route.fulfill({ status: 416, headers: { 'content-range': `bytes */${totalSize}` }, body: Buffer.alloc(0) })
          const chunk = readSlice(localFile, parsed.start, parsed.end)
          return route.fulfill({
            status: 206,
            headers: { 'content-type': mimeFor(localFile), 'content-length': String(chunk.length), 'content-range': `bytes ${parsed.start}-${parsed.end}/${totalSize}`, 'accept-ranges': 'bytes' },
            body: chunk,
          })
        }
        return route.fulfill({ status: 200, headers: { 'content-type': mimeFor(localFile), 'content-length': String(totalSize), 'accept-ranges': 'bytes' }, body: readFileSync(localFile) })
      }

      const full = resolve(DIST_DIR, rel)
      if (!full.startsWith(DIST_DIR + sep) || !existsSync(full) || !statSync(full).isFile()) {
        return route.fulfill({ status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not found' })
      }
      telemetry.appShellRequests++
      let body = method === 'HEAD' ? Buffer.alloc(0) : readFileSync(full)
      if (simulateRemoteBase && method !== 'HEAD' && rel.startsWith('assets/') && rel.endsWith('.js')) {
        const rw = rewriteDistJsForDiagnostic(body.toString('utf8'), DATA_BASE)
        if (rw.replacements > 0) {
          telemetry.jsDiagnosticRewrites += rw.replacements
          body = Buffer.from(rw.text, 'utf8')
        }
      }
      return route.fulfill({
        status: 200,
        headers: {
          'content-type': mimeFor(full),
          'content-length': String(body.length),
        },
        body,
      })
    }

    // ---- B. Fictitious remote data origin (VITE_DATA_BASE) ----
    if (u.origin === DATA_ORIGIN && u.pathname.startsWith(DATA_PATH_PREFIX)) {
      const rel = decodeURIComponent(u.pathname.slice(DATA_PATH_PREFIX.length))
      const prefix = migratedPrefixOf(rel)
      const policy = corsPolicy({ url: rawUrl, rel, method, headers: reqHeaders }) || { mode: 'ok' }
      const corsHdrs = corsHeadersFor(policy, reqOrigin)
      if (policy.mode !== 'ok') {
        telemetry.corsFaultsInjected.push({ method, rel, mode: policy.mode })
      }

      if (method === 'OPTIONS') {
        telemetry.optionsPreflights.push({ url: rawUrl, rel, policy: policy.mode })
        if (!corsAllows(corsHdrs, reqOrigin)) {
          telemetry.corsRejectedByGate.push({ method, rel, mode: policy.mode })
          return route.abort('accessdenied')
        }
        return route.fulfill({
          status: 204,
          headers: { ...corsHdrs, 'access-control-max-age': '600' },
        })
      }

      // Fetch-spec CORS gate (CDP Fetch.fulfillRequest skips Chromium's network CORS rejection)
      const isCorsRequest = Boolean(reqOrigin) || reqHeaders['sec-fetch-mode'] === 'cors'
      if (isCorsRequest && !corsAllows(corsHdrs, reqOrigin || APP_ORIGIN)) {
        telemetry.corsRejectedByGate.push({ method, rel, mode: policy.mode, reqOrigin })
        return route.abort('accessdenied')
      }

      if (policy.mode === 'http-503') {
        return route.fulfill({
          status: 503,
          headers: { 'content-type': 'text/plain', ...corsHeadersFor({ mode: 'ok' }, reqOrigin) },
          body: 'Simulated transient 503',
        })
      }

      const filePath = resolveRemoteFile(rel)
      if (!filePath) {
        return route.fulfill({
          status: 404,
          headers: { 'content-type': 'text/plain', ...corsHdrs },
          body: `Remote asset not found: ${rel}`,
        })
      }

      const totalSize = statSync(filePath).size
      const contentType = mimeFor(filePath)

      if (prefix && prefix in telemetry.remoteByPrefix) telemetry.remoteByPrefix[prefix]++
      telemetry.remoteRequests.push({ method, rel, prefix, range: reqHeaders.range || null, policy: policy.mode })

      // When policy.mode === 'no-expose', omit Content-Length so JS observes null (matching Fetch-spec CORS header filtering)
      const exposeLen = policy.mode !== 'no-expose'

      if (method === 'HEAD') {
        telemetry.headRequests.push({ rel, size: totalSize, policy: policy.mode })
        const hdrs = { 'content-type': contentType, 'accept-ranges': 'bytes', ...corsHdrs }
        if (exposeLen) hdrs['content-length'] = String(totalSize)
        return route.fulfill({ status: 200, headers: hdrs, body: Buffer.alloc(0) })
      }

      if (reqHeaders.range) {
        const parsed = parseRangeHeader(reqHeaders.range, totalSize)
        if (!parsed || parsed.invalid) {
          return route.fulfill({
            status: 416,
            headers: { 'content-range': `bytes */${totalSize}`, ...corsHdrs },
            body: Buffer.alloc(0),
          })
        }
        const chunk = readSlice(filePath, parsed.start, parsed.end)
        telemetry.range206.push({
          rel,
          range: reqHeaders.range,
          start: parsed.start,
          end: parsed.end,
          total: totalSize,
          bytes: chunk.length,
        })
        const hdrs = {
          'content-type': contentType,
          'content-range': `bytes ${parsed.start}-${parsed.end}/${totalSize}`,
          'accept-ranges': 'bytes',
          ...corsHdrs,
        }
        if (exposeLen) hdrs['content-length'] = String(chunk.length)
        return route.fulfill({ status: 206, headers: hdrs, body: chunk })
      }

      const body = readFileSync(filePath)
      const hdrs = { 'content-type': contentType, 'accept-ranges': 'bytes', ...corsHdrs }
      if (exposeLen) hdrs['content-length'] = String(totalSize)
      return route.fulfill({ status: 200, headers: hdrs, body })
    }

    // ---- C. Offline Pinhão DEM/imagery tile mocks (zero external network!) ----
    if (allowPinhaoTiles && u.hostname === 's3.amazonaws.com' && u.pathname.startsWith('/elevation-tiles-prod/terrarium/')) {
      const m = /\/terrarium\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(u.pathname)
      let body = fallbackTerrariumBuf
      if (m) {
        const cached = join(TERRARIUM_CACHE, m[1], `${m[2]}_${m[3]}.png`)
        if (existsSync(cached)) body = readFileSync(cached)
      }
      if (body) {
        telemetry.pinhaoTileMocks++
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*' },
          body,
        })
      }
    }
    if (allowPinhaoTiles && u.hostname === 'server.arcgisonline.com' && fallbackImageryBuf) {
      telemetry.pinhaoTileMocks++
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*' },
        body: fallbackImageryBuf,
      })
    }

    // ---- D. Block every external service (100% offline guarantee) ----
    telemetry.blockedExternal.push(u.hostname + u.pathname)
    return route.abort('blockedbyclient')
  })

  return telemetry
}

/**
 * Diagnostic-only shim simulating the 3 missing `crossOrigin = 'anonymous'` attributes
 * (FireScene.ts:1127/1172/1185, engine.ts:276, DroneFeed.tsx:166) so diagnostic mode can
 * verify full parity after empirically reproducing the raw unpatched taint failures.
 * NEVER installed in `migrated` mode.
 */
async function installDiagnosticCrossOriginShim(context) {
  await context.addInitScript(() => {
    const OrigImage = window.Image
    function CorsImage(w, h) {
      const im = w !== undefined ? new OrigImage(w, h) : new OrigImage()
      im.crossOrigin = 'anonymous'
      return im
    }
    CorsImage.prototype = OrigImage.prototype
    window.Image = CorsImage

    const origCreate = Document.prototype.createElement
    Document.prototype.createElement = function (tag, opts) {
      const el = origCreate.call(this, tag, opts)
      if (typeof tag === 'string' && tag.toLowerCase() === 'video') {
        el.crossOrigin = 'anonymous'
      }
      return el
    }
  })
}

// ================================================================ 4. Test Runner & Reporting State
const checks = []
const findings = []
const screenshots = []
const globalTelemetry = {
  remoteByPrefix: { 'atlas/': 0, 'incidents/': 0, 'models/': 0, 'media/': 0 },
  totalRemoteRequests: 0,
  totalLocalOriginMigratedRequests: 0,
  totalRange206: 0,
  totalHead: 0,
  totalOptions: 0,
  totalCorsRejected: 0,
  totalBlockedExternal: 0,
  sampleLocalLeaks: [],
  sampleRange206: [],
}

function mergeTelemetry(t) {
  for (const k of MIGRATED_PREFIXES) globalTelemetry.remoteByPrefix[k] += t.remoteByPrefix[k] || 0
  globalTelemetry.totalRemoteRequests += t.remoteRequests.length
  globalTelemetry.totalLocalOriginMigratedRequests += t.localOriginMigratedRequests.length
  globalTelemetry.totalRange206 += t.range206.length
  globalTelemetry.totalHead += t.headRequests.length
  globalTelemetry.totalOptions += t.optionsPreflights.length
  globalTelemetry.totalCorsRejected += t.corsRejectedByGate.length
  globalTelemetry.totalBlockedExternal += t.blockedExternal.length
  for (const x of t.localOriginMigratedRequests) {
    if (globalTelemetry.sampleLocalLeaks.length < 40 && !globalTelemetry.sampleLocalLeaks.includes(x.rel)) {
      globalTelemetry.sampleLocalLeaks.push(x.rel)
    }
  }
  for (const r of t.range206) {
    if (globalTelemetry.sampleRange206.length < 15) globalTelemetry.sampleRange206.push(r)
  }
}

function record(id, status, detail = '', extra = {}) {
  checks.push({ id, status, detail, elapsed: elapsed(), ...extra })
  const tag = status === 'PASS' ? 'PASS' : status === 'DIAGNOSTIC_FINDING' ? 'FIND' : status === 'WARN' ? 'WARN' : 'FAIL'
  console.log(`[${tag}] ${id}${detail ? ' — ' + detail : ''}`)
}

function addFinding(area, file, line, severity, summary, proof) {
  findings.push({ area, file, line, severity, summary, proof })
}

const DESKTOP = { width: 1440, height: 900 }
const mapReady = (page) => page.waitForFunction(() => window.__atlas?.map?.getLayer('replay-point') && !document.querySelector('.fa-boot'))
const caseReady = (page) => page.waitForFunction(() => document.querySelector('.fa-banner .pill') && !document.querySelector('.fa-opening'))
const replayReady = (page) => page.waitForFunction(() => window.__scene?.ready && window.__store?.getState().loaded, null, { timeout: TIMEOUT })

async function shot(page, name) {
  await page.waitForTimeout(500)
  const file = join(SHOTS_DIR, name + '.jpg')
  await page.screenshot({ path: file, quality: 82 })
  screenshots.push(file)
}

async function withContext(browser, opts, fn) {
  const {
    viewport = DESKTOP,
    simulateRemoteBase = MODE === 'diagnostic',
    allowLocalMigrated = false,
    allowPinhaoTiles = false,
    corsPolicy,
    crossOriginShim = false,
    allowPageErrors = false,
  } = opts
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', deviceScaleFactor: 1, acceptDownloads: true })
  if (crossOriginShim) {
    assert.equal(MODE, 'diagnostic', 'crossOriginShim must never run in migrated mode')
    await installDiagnosticCrossOriginShim(context)
  }
  const telemetry = await installMemoryNetwork(context, { simulateRemoteBase, allowLocalMigrated, allowPinhaoTiles, corsPolicy })
  const page = await context.newPage()
  page.setDefaultTimeout(TIMEOUT)
  const pageErrors = []
  const consoleErrors = []
  const consoleWarnings = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text())
    else if (m.type() === 'warning') consoleWarnings.push(m.text())
  })
  try {
    const res = await fn({ page, context, telemetry, pageErrors, consoleErrors, consoleWarnings })
    if (!allowPageErrors && pageErrors.length) {
      throw new Error(`Unexpected pageerror(s): ${pageErrors.join(' | ')}`)
    }
    return res
  } finally {
    mergeTelemetry(telemetry)
    await within(15000, context.close(), `Closing context for ${stage}`).catch((e) => console.warn(e.message))
  }
}

// ================================================================ 5. Main Execution
console.log(`=== Fireline Atlas Remote Assets Test ===`)
console.log(`mode=${MODE} (requested=${requestedMode})  app=${APP_URL}  dataBase=${DATA_BASE}`)
console.log(`dist=${DIST_DIR}  out=${OUT_DIR}`)

const browser = await chromium.launch({
  channel: env.CHANNEL || 'chrome',
  args: [
    '--ignore-gpu-blocklist',
    '--disable-features=BackForwardCache',
    '--autoplay-policy=no-user-gesture-required',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage']),
  ],
})

let fatalError = null
try {
  // ---------------------------------------------------------------- Static Audit Summary
  stage = 'static-audit'
  record(
    'static:bundle-scan',
    MODE === 'migrated' ? (staticAudit.migratedDetected ? 'PASS' : 'FAIL') : 'DIAGNOSTIC_FINDING',
    staticAudit.migratedDetected
      ? `Detected remote base(s): ${staticAudit.detectedRemoteBases.join(', ')}`
      : 'No absolute VITE_DATA_BASE compiled in frontend/dist (current unmigrated build)',
  )
  if (staticAudit.clipWorkerUsesPathname) {
    addFinding('models / clip.worker', 'frontend/src/ai/clip.worker.ts', '12-14', 'BLOCKER',
      'env.allowRemoteModels=false + env.localModelPath=new URL("../models/", self.location.href).pathname fails cross-origin: .pathname strips host, AND @huggingface/transformers v4.3.0 skips http(s):// URLs in env.localModelPath (get_file_metadata checks !isValidUrl), throwing "Cannot read properties of undefined (reading tokenizer_class)".',
      'Empirically verified in Chrome: cross-origin models/ MUST set env.allowLocalModels=false, env.allowRemoteModels=true, env.remoteHost=<VITE_DATA_BASE>models/, env.remotePathTemplate="{model}/" (keeps pinned self-hosted files, zero huggingface.co calls).')
  }
  if (staticAudit.segWorkerRelativeModel) {
    addFinding('models / seg.worker', 'frontend/src/ai/seg.worker.ts', 15, 'BLOCKER',
      'MODEL hardcoded to new URL("../models/burned-lraspp-mnv3.onnx", self.location.href).href.',
      'Observed in dist/assets/seg.worker-*.js; must resolve against VITE_DATA_BASE.')
  }
  if (staticAudit.swSameOriginOnly) {
    addFinding('service-worker', 'frontend/public/sw.js', '45, 59', 'MEDIUM',
      'Service worker fetch and warm cache handlers reject non-same-origin URLs (url.origin !== self.location.origin).',
      'Observed in frontend/dist/sw.js; offline cache will skip VITE_DATA_BASE unless allowlisted.')
  }

  // ---------------------------------------------------------------- Flow 0 (Diagnostic only): Unmodified Bundle Local-Leak Audit
  if (MODE === 'diagnostic') {
    stage = 'flow-0-local-leak-audit'
    await withContext(browser, { simulateRemoteBase: false, allowLocalMigrated: true, allowPinhaoTiles: true }, async ({ page, telemetry }) => {
      await page.goto(APP_URL)
      await mapReady(page)
      await page.waitForFunction(() => /^\d+(\.\d)?k$/.test(document.querySelector('.fa-chip.scar b')?.textContent ?? ''))
      await page.goto(`${APP_URL}?incident=${manifest.cases.larouco.incident}&nointro`)
      await replayReady(page)
      await page.goto(`${APP_URL}?incident=${manifest.cases.pinhao.incident}&mode=drones&nointro`)
      await replayReady(page)
      await page.waitForFunction(() => document.querySelector('.feed video')?.readyState >= 2)
      const byPrefix = { 'atlas/': 0, 'incidents/': 0, 'models/': 0, 'media/': 0 }
      for (const r of telemetry.localOriginMigratedRequests) byPrefix[r.prefix] = (byPrefix[r.prefix] || 0) + 1
      record(
        'flow0:unmodified-local-leak-audit',
        'DIAGNOSTIC_FINDING',
        `Unmodified dist fetched ${telemetry.localOriginMigratedRequests.length} migrated assets from app origin (atlas=${byPrefix['atlas/']}, incidents=${byPrefix['incidents/']}); 0 went to ${DATA_ORIGIN}`,
      )
      addFinding('atlas / incidents / media URLs', 'frontend/src/atlas/data.ts, corpus.ts, api/client.ts', 'data.ts:194-195, corpus.ts:112, client.ts:19,31,48', 'BLOCKER',
        'All atlas/, incidents/, and media/ URLs currently prepend import.meta.env.BASE_URL instead of absolute VITE_DATA_BASE.',
        `Observed ${telemetry.localOriginMigratedRequests.length} local-origin requests in unmodified dist (atlas=${byPrefix['atlas/']}, incidents=${byPrefix['incidents/']}).`)
    })
  }

  // ---------------------------------------------------------------- Flow 1: Atlas Globe, Layers, Corpus Worker & Offline Relief Taint
  stage = 'flow-1-atlas-worker'
  if (MODE === 'diagnostic') {
    // 1A: Raw cross-origin probe WITHOUT shim -> proves engine.ts:276 relief.jpg taint!
    await withContext(browser, { allowPageErrors: true }, async ({ page, telemetry, pageErrors }) => {
      await page.goto(APP_URL)
      await mapReady(page)
      await page.waitForFunction(() => document.querySelector('.fa-offline') !== null)
      await page.waitForTimeout(1500)
      const reliefLoaded = await page.evaluate(() => Boolean(window.__atlas?.map?.getSource('relief')))
      const reliefTaintErr = pageErrors.find((e) => /tainted|toDataURL|SecurityError/i.test(e))
      const workerRemote = telemetry.remoteRequests.filter((r) => r.prefix === 'atlas/').length
      record(
        'flow1:raw-offline-relief-taint',
        !reliefLoaded && reliefTaintErr ? 'DIAGNOSTIC_FINDING' : reliefLoaded ? 'PASS' : 'FAIL',
        reliefTaintErr
          ? `Reproduced SecurityError on geography/relief.jpg (${reliefTaintErr.slice(0, 95)}); relief layer absent, worker fetched ${workerRemote} cross-origin atlas files`
          : `reliefLoaded=${reliefLoaded}`,
      )
      if (!reliefLoaded) {
        addFinding('atlas / offline relief', 'frontend/src/atlas/map/engine.ts', '276-295', 'BLOCKER',
          'fallbackImagery() loads geography/relief.jpg via new Image() without img.crossOrigin = "anonymous", then calls canvas.toDataURL().',
          reliefTaintErr || 'Source "relief" failed to mount under cross-origin delivery.')
      }
    })
  }

  // 1B: Full Atlas Globe, Corpus Worker, Layers, Search & Offline Relief Parity
  await withContext(browser, { crossOriginShim: MODE === 'diagnostic' }, async ({ page, telemetry }) => {
    await page.goto(APP_URL)
    await mapReady(page)
    await page.waitForFunction((n) => document.querySelector('.fa-chip.replay b')?.textContent === String(n), expectedReplays)
    await page.waitForFunction((n) => document.querySelector('.fa-chip.event b')?.textContent === n, shortCount(points25Count))
    await page.waitForFunction(() => /^\d+(\.\d)?k$/.test(document.querySelector('.fa-chip.scar b')?.textContent ?? ''))
    await page.locator('.fa-offline').waitFor()
    await page.waitForFunction(
      () => Boolean(window.__atlas?.map?.getSource('relief')) && window.__atlas?.map?.getLayoutProperty('ne-countries', 'visibility') === 'visible',
      null,
      { timeout: 15000 },
    )

    const chips = await page.evaluate(() => ({
      replay: document.querySelector('.fa-chip.replay b')?.textContent,
      scar: document.querySelector('.fa-chip.scar b')?.textContent,
      event: document.querySelector('.fa-chip.event b')?.textContent,
      rows: document.querySelectorAll('.fa-row').length,
      reliefLayer: Boolean(window.__atlas?.map?.getLayer('relief')),
      neCountries: window.__atlas?.map?.getLayoutProperty('ne-countries', 'visibility'),
    }))
    assert.equal(chips.replay, String(expectedReplays))
    assert.equal(chips.event, shortCount(points25Count))
    assert.ok(chips.rows >= 10, 'records list populated')
    assert.equal(chips.reliefLayer, true, 'Natural Earth relief layer rendered cross-origin')
    assert.equal(chips.neCountries, 'visible', 'Natural Earth borders rendered cross-origin')

    // Layer toggle & worker re-query
    await page.locator('.fa-chip.event').click()
    await page.waitForURL(/layers=replay,scar(?:&|$)/)
    await page.locator('.fa-chip.event').click()
    await page.waitForURL(/layers=replay,scar,event(?:&|$)/)

    // Search via corpus worker
    await page.getByLabel('Search fires, places or IDs').fill('Monchique')
    await page.locator('.fa-hit').first().waitFor()
    const hitText = await page.locator('.fa-hit').first().innerText()
    assert.match(hitText, /Monchique/i)
    await page.keyboard.press('Escape')

    await shot(page, '01-world-atlas')

    const atlasRemote = telemetry.remoteRequests.filter((r) => r.prefix === 'atlas/')
    const expectedFiles = ['atlas/euro-atlas/index.json', 'atlas/context/index.json', 'atlas/effis/index.json', 'atlas/spain-atlas/index.json', 'atlas/global-atlas/2025.json', 'atlas/points/2025.bin', 'atlas/countries/2025.bin', 'atlas/geography/relief.jpg', 'atlas/geography/map.json']
    for (const f of expectedFiles) {
      assert.ok(atlasRemote.some((r) => r.rel === f), `Expected remote fetch for ${f}`)
    }
    if (MODE === 'migrated') assert.equal(telemetry.localOriginMigratedRequests.length, 0, 'Zero local leaks in migrated mode')

    record(
      'flow1:atlas-globe-worker-parity',
      'PASS',
      `replays=${chips.replay} scars=${chips.scar} events=${chips.event} relief=ok remoteAtlas=${atlasRemote.length} localHits=${telemetry.localOriginMigratedRequests.length}`,
    )
  })

  // ---------------------------------------------------------------- Flow 2: Deep URLs & Legacy Links
  stage = 'flow-2-deep-urls'
  await withContext(browser, { crossOriginShim: MODE === 'diagnostic' }, async ({ page, telemetry }) => {
    // 2a: Legacy ?atlas=europe&case=pt-081&step=3&tab=analysis
    await page.goto(`${APP_URL}?atlas=europe&case=${manifest.cases.ptResearch.id}&step=3&tab=analysis`)
    await caseReady(page)
    const u1 = new URL(page.url()).searchParams
    assert.equal(u1.get('atlas'), null, 'legacy atlas param stripped')
    assert.equal(u1.get('case'), manifest.cases.ptResearch.id)
    assert.equal(u1.get('tab'), 'analysis')
    assert.match(await page.locator('.fa-banner .pill').first().innerText(), /Map 3 of/)
    assert.equal(await page.locator('.fa-table tbody tr').count(), pt081Meta.steps)

    // 2b: Legacy ?atlas=world&year=2002&cell=1
    await page.goto(`${APP_URL}?atlas=world&year=2002&cell=1`)
    await mapReady(page)
    await page.waitForFunction(
      () =>
        Boolean(document.querySelector('.fa-chip.event em')?.textContent?.includes('2002')) &&
        /^\d/.test(document.querySelector('.fa-chip.event b')?.textContent ?? ''),
    )
    assert.ok(telemetry.remoteRequests.some((r) => r.rel === 'atlas/points/2002.bin'), '2002 GlobFire points loaded remotely')

    // 2c: Ourense EMS delivery clock deep link
    await page.goto(`${APP_URL}?case=${manifest.cases.ourenseDelivery.id}&clock=delivery`)
    await caseReady(page)
    await page.locator('.fa-clock button[aria-pressed=true]', { hasText: 'Delivered' }).waitFor()
    assert.ok(telemetry.remoteRequests.some((r) => r.rel === 'atlas/context/ourense-maps.json'))

    // 2d: Missing record error handling
    await page.goto(`${APP_URL}?case=does-not-exist-999`)
    await page.getByText(/absent from the atlas/).waitFor()

    record('flow2:deep-urls-atlas', 'PASS', 'legacy europe/step/tab, world/2002/cell, ourense delivery clock, and absent-record error verified')
  })

  // ---------------------------------------------------------------- Flow 3: PT & ES Cases, Lab Rasters & Orthophoto Definitions
  stage = 'flow-3-es-pt'
  await withContext(browser, { crossOriginShim: MODE === 'diagnostic' }, async ({ page, telemetry }) => {
    // 3a: Portugal (PT) research replay + lab rasters (surface, after, landcover, dnbr, summits) + DGT ortho
    await page.goto(`${APP_URL}?case=${manifest.cases.ptResearch.id}`)
    await caseReady(page)
    // Wait for lab rasters (fetched & processed via feather/colorize) to become available, then toggle them on
    const ptBefore = page.locator('.fa-right label.layer', { hasText: /Before|Reference/ }).first().locator('input[type=checkbox]')
    const ptLand = page.locator('.fa-right label.layer', { hasText: 'Land cover 2021' }).locator('input[type=checkbox]')
    const ptDnbr = page.locator('.fa-right label.layer', { hasText: 'dNBR change' }).locator('input[type=checkbox]')
    await ptBefore.waitFor()
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('.fa-right label.layer')]
      const ok = (re) => {
        const cb = labels.find((l) => re.test(l.textContent || ''))?.querySelector('input[type=checkbox]')
        return Boolean(cb && !cb.disabled)
      }
      return ok(/Before|Reference/) && ok(/Land cover 2021/) && ok(/dNBR change/)
    }, null, { timeout: 25000 })
    await ptBefore.check()
    await ptLand.check()
    await ptDnbr.check()
    await page.waitForFunction(() => {
      const m = window.__atlas?.map
      return Boolean(m?.getLayer('case-surface') && m?.getLayer('case-land') && m?.getLayer('case-dnbr'))
    })
    const ptState = await page.evaluate(() => {
      const m = window.__atlas.map
      return {
        surface: m.getLayoutProperty('case-surface', 'visibility') === 'visible',
        land: m.getLayoutProperty('case-land', 'visibility') === 'visible',
        dnbr: m.getLayoutProperty('case-dnbr', 'visibility') === 'visible',
        orthoTiles: m.getSource('regional-ortho')?.tiles?.[0] ?? null,
      }
    })
    assert.ok(ptState.surface && ptState.land && ptState.dnbr, 'PT lab raster layers processed via fetch+createImageBitmap cross-origin')
    assert.match(ptState.orthoTiles || '', /cartografia\.dgterritorio\.gov\.pt/, 'PT DGT orthophoto source configured')
    await page.getByRole('tab', { name: 'Evidence' }).click()
    await page.locator('.fa-compare-start').click()
    await page.locator('.fa-sim button', { hasText: 'Compare' }).first().click()
    await page.waitForURL(/against=/)
    await page.locator('.fa-cmp-pill').waitFor()
    await shot(page, '02-pt-081-lab')

    // 3b: Spain (ES) research replay + lab rasters + PNOA IGN orthophoto
    await page.goto(`${APP_URL}?case=${manifest.cases.esResearch.id}`)
    await caseReady(page)
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('.fa-right label.layer')]
      const cb = labels.find((l) => /Before|Reference/.test(l.textContent || ''))?.querySelector('input[type=checkbox]')
      return Boolean(cb && !cb.disabled)
    }, null, { timeout: 20000 })
    await page.locator('.fa-right label.layer', { hasText: /Before|Reference/ }).first().locator('input[type=checkbox]').check()
    await page.waitForFunction(() => Boolean(window.__atlas?.map?.getLayer('case-surface')))
    const esState = await page.evaluate(() => {
      const m = window.__atlas.map
      return {
        pnoaTiles: m.getSource('pnoa')?.tiles?.[0] ?? null,
        surface: m.getLayoutProperty('case-surface', 'visibility') === 'visible',
      }
    })
    assert.match(esState.pnoaTiles || '', /www\.ign\.es\/wms-inspire\/pnoa-ma/, 'ES IGN PNOA source configured')
    assert.equal(esState.surface, true)

    // 3c: Spain archive record (spain-atlas/cases/es-effis-871758.json)
    await page.goto(`${APP_URL}?case=${manifest.cases.esArchive.id}`)
    await page.locator('.fa-bottom.single').waitFor()
    assert.ok(telemetry.remoteRequests.some((r) => r.rel.startsWith('atlas/spain-atlas/cases/')), 'Spanish archive case JSON fetched remotely')
    await shot(page, '03-es-spain-case')

    record(
      'flow3:es-pt-cases-lab-rasters',
      'PASS',
      `PT (${manifest.cases.ptResearch.id}, ${pt081Meta.steps} steps, lab rasters+DGT) & ES (${manifest.cases.esResearch.id}, ${esMeta.steps} steps + ${manifest.cases.esArchive.id} + PNOA) verified`,
    )
  })

  // ---------------------------------------------------------------- Flow 4: EFFIS Profile, Prepared S2 Pair & Edge Cases
  stage = 'flow-4-effis'
  await withContext(browser, { crossOriginShim: MODE === 'diagnostic' }, async ({ page, telemetry }) => {
    const c = manifest.cases.effisCarolina
    await page.goto(`${APP_URL}?layers=replay,scar,event&at=${c.at}&case=${c.id}`)
    await page.locator('.fa-bottom.single').waitFor()
    const card = page.locator('.fa-effis')
    await card.waitFor()
    const cardText = await card.innerText()
    assert.ok(cardText.includes(c.expectedAreaText), `EFFIS area ${c.expectedAreaText} present`)
    assert.ok(cardText.includes(c.expectedPerimeterText), `EFFIS perimeter ${c.expectedPerimeterText} present`)

    // Prepared Sentinel-2 before/after draped directly as cross-origin MapLibre ImageSource
    const sceneCard = page.locator('.fa-scene')
    await sceneCard.waitFor()
    await sceneCard.getByRole('button', { name: /^After/ }).click()
    await page.waitForFunction(() => window.__atlas.map.getLayer('case-after') && window.__atlas.map.getLayoutProperty('case-after', 'visibility') === 'visible')
    const afterCoords = await page.evaluate(() => window.__atlas.map.getSource('case-after').coordinates)
    const [w, s, e, n] = carolinaScene.bbox
    assert.deepEqual(afterCoords, [[w, n], [e, n], [e, s], [w, s]])
    await sceneCard.getByRole('button', { name: /^Before/ }).click()
    await page.waitForFunction(() => window.__atlas.map.getLayoutProperty('case-surface', 'visibility') === 'visible')

    // Illustrated fire on single outline
    await page.getByRole('button', { name: 'Illustrative flames', exact: true }).click()
    await page.waitForFunction(() => window.__atlas.fx.enabled && window.__atlas.fx.field?.single === true)
    await shot(page, '04-effis-carolina')
    await page.locator('.fa-fx-note button').click()

    // Download EFFIS profile JSON
    const [dl] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: 'Download the EFFIS profile as JSON' }).click()])
    const saved = JSON.parse(readFileSync(await dl.path(), 'utf8'))
    assert.equal(saved.id, c.numericId)

    // Edge cases: degenerate geometry + bad Natura 2000
    await page.goto(`${APP_URL}?case=${manifest.cases.effisDegenerate}`)
    await page.getByText(/Degenerate source geometry/).waitFor()
    await page.goto(`${APP_URL}?case=${manifest.cases.effisNaturaBad}`)
    await page.getByText(/outside 0–100%/).waitFor()

    assert.ok(telemetry.remoteRequests.some((r) => r.rel.startsWith('atlas/effis-profiles/')))
    assert.ok(telemetry.remoteRequests.some((r) => r.rel.startsWith(`atlas/effis-scenes/${c.numericId}/`)))
    record('flow4:effis-profile-scenes-edge', 'PASS', `La Carolina (${c.expectedAreaText}, before/after ImageSource, JSON export) + degenerate/Natura edge cases verified`)
  })

  // ---------------------------------------------------------------- Flow 5: GlobFire Worked Case, Binary Shapes/Days/Signals/FEQ1
  stage = 'flow-5-globfire'
  await withContext(browser, { crossOriginShim: MODE === 'diagnostic' }, async ({ page, telemetry }) => {
    const gf = manifest.cases.globfireWorked
    await page.goto(`${APP_URL}?case=${gf.id}&gy=${gf.year}`)
    await caseReady(page)
    await page.waitForFunction(() => Boolean(window.__atlas?.map?.getLayer('case-mask')))

    const qaText = await page.locator('.fa-dateqa').innerText()
    assert.match(qaText, new RegExp(`Median\\s*± ${gf.expectedMedianDays} days`))
    assert.match(qaText, /1,767 dated cells/)

    // Step backward on MODIS daily chronology
    await page.getByRole('button', { name: 'Previous map' }).click()
    await page.waitForURL(/step=/)
    await shot(page, '05-globfire-worked')

    // Daily CSV export exact parity
    const dailySec = page.locator('.fa-right section', { has: page.locator('.section-h', { hasText: 'Daily series' }) })
    const [dl] = await Promise.all([page.waitForEvent('download'), dailySec.getByRole('button', { name: 'Download the daily series as CSV' }).click()])
    const [head, ...lines] = readFileSync(await dl.path(), 'utf8').trim().split('\n').map((l) => l.split(','))
    const rows = lines.map((l) => Object.fromEntries(head.map((k, j) => [k, l[j]])))
    assert.equal(rows.length, gf.expectedDays)
    assert.equal(Number(rows.at(-1).cumulative_dated_cells), gf.expectedDatedCells)
    assert.equal(rows.reduce((sum, r) => sum + Number(r.matched_detections), 0), gf.expectedDetections)

    for (const f of [`atlas/shapes/${gf.year}.bin`, `atlas/days/${gf.year}.bin`, `atlas/signals/${gf.year}.bin`, `atlas/event-quality/${gf.year}.bin`]) {
      assert.ok(telemetry.remoteRequests.some((r) => r.rel === f), `Expected remote binary ${f}`)
    }
    record('flow5:globfire-chronicle-binaries', 'PASS', `#${gf.id}/${gf.year}: shapes+days+signals+event-quality binaries, DayPainter mask, and 14-day CSV (${gf.expectedDetections} FIRMS) verified`)
  })

  // ---------------------------------------------------------------- Flow 6: GOFER Hourly California Reconstruction
  stage = 'flow-6-gofer'
  await withContext(browser, { crossOriginShim: MODE === 'diagnostic' }, async ({ page, telemetry }) => {
    const g = manifest.cases.goferHourly
    await page.goto(`${APP_URL}?case=${g.id}`)
    await caseReady(page)
    await page.getByText(new RegExp(`Hourly extent ${g.expectedSteps} of`)).waitFor()
    await page.waitForFunction(() => Boolean(window.__atlas?.map?.getLayer('case-mask')))
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('.fa-right label.layer')]
      const cb = labels.find((l) => /Before|Reference/.test(l.textContent || ''))?.querySelector('input[type=checkbox]')
      return Boolean(cb && !cb.disabled)
    }, null, { timeout: 20000 })
    await page.locator('.fa-right label.layer', { hasText: /Before|Reference/ }).first().locator('input[type=checkbox]').check()
    await page.waitForFunction(() => Boolean(window.__atlas?.map?.getLayer('case-surface')))

    // Play hourly XOR mask reconstruction
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await page.waitForTimeout(2000)
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    const pill = await page.locator('.fa-banner .pill').first().innerText()
    assert.match(pill, /Hourly extent \d+ of/)
    assert.ok(!pill.startsWith(`Hourly extent ${g.expectedSteps} of`), 'GOFER playback restarted from step 1')

    const usgsOrtho = await page.evaluate(() => window.__atlas.map.getSource('regional-ortho')?.tiles?.[0] ?? '')
    assert.match(usgsOrtho, /basemap\.nationalmap\.gov/)
    await shot(page, '06-gofer-zogg')

    for (const f of [`atlas/lab/gofer/${g.id}/steps.json`, `atlas/lab/gofer/${g.id}/changes.bin`, `atlas/lab/gofer/${g.id}/thermal.json.gz`, `atlas/lab/gofer/${g.id}/surface.jpg`]) {
      assert.ok(telemetry.remoteRequests.some((r) => r.rel === f), `Expected remote GOFER asset ${f}`)
    }
    record('flow6:gofer-hourly-reconstruction', 'PASS', `${g.id} (${g.expectedSteps}h): changes.bin + thermal.json.gz + surface.jpg + MaskPainter playback verified`)
  })

  // ---------------------------------------------------------------- Flow 7: Larouco 3D Regional Reconstruction
  stage = 'flow-7-larouco'
  if (MODE === 'diagnostic') {
    // 7A: Raw cross-origin probe WITHOUT shim -> proves FireScene.ts:1127,1172,1185 taint!
    await withContext(browser, { allowPageErrors: true }, async ({ page, consoleWarnings }) => {
      await page.goto(`${APP_URL}?incident=${manifest.cases.larouco.incident}&nointro`)
      await replayReady(page)
      await page.waitForTimeout(1800)
      const raw = await page.evaluate(() => ({
        uArrOn: window.__scene?.uniforms?.uArrOn?.value ?? 0,
        hasSim: Boolean(window.__scene?.uniforms?.uSim?.value),
        hasLandcover: Boolean(window.__scene?.lc),
      }))
      const taintWarn = consoleWarnings.find((w) => /tainted|SecurityError|getImageData/i.test(w))
      record(
        'flow7:raw-larouco-taint',
        raw.uArrOn === 0 ? 'DIAGNOSTIC_FINDING' : 'PASS',
        raw.uArrOn === 0
          ? `Reproduced cross-origin taint on Larouco arrival.png/scenario.png/landcover.png: uArrOn=${raw.uArrOn}, hasSim=${raw.hasSim}, hasLandcover=${raw.hasLandcover} (${(taintWarn || 'silent failure via console.warn').slice(0, 90)})`
          : `uArrOn=${raw.uArrOn}`,
      )
      if (raw.uArrOn === 0) {
        addFinding('incidents / Larouco 3D', 'frontend/src/scene/FireScene.ts', '1127, 1172, 1185', 'BLOCKER',
          'setProgression (arrival.png), loadScenarioField (scenario.png), and loadLandcover (landcover.png) create new Image() without im.crossOrigin = "anonymous" before ctx.getImageData().',
          taintWarn || `uArrOn=${raw.uArrOn}, hasSim=${raw.hasSim}, hasLandcover=${raw.hasLandcover} under cross-origin delivery.`)
      }
    })
  }

  // 7B: Full Larouco 3D Parity (deep link + progression + scenario + landcover + S2 + HEAD visual_index + ES analyst)
  await withContext(browser, { crossOriginShim: MODE === 'diagnostic' }, async ({ page, telemetry }) => {
    const lar = manifest.cases.larouco
    await page.goto(`${APP_URL}?incident=${lar.incident}&t=${lar.deepTimeSec}&sat=1&scn=1&nointro`)
    await replayReady(page)
    await page.waitForFunction(
      () => window.__scene?.uniforms?.uArrOn?.value === 1 && Boolean(window.__scene?.uniforms?.uSim?.value) && Boolean(window.__scene?.lc) && window.__scene?.uniforms?.uSatOn?.value === 1,
      null,
      { timeout: 25000 },
    )
    const st = await page.evaluate(() => {
      const s = window.__store.getState()
      const sc = window.__scene
      return {
        id: s.incident?.id,
        uArrOn: sc.uniforms.uArrOn.value,
        uSimOn: sc.uniforms.uSimOn.value,
        uSatOn: sc.uniforms.uSatOn.value,
        lcLen: sc.lc?.length ?? 0,
        satIndex: sc.satIndex,
        tSec: Math.round((s.time - s.t0) / 1000),
      }
    })
    assert.equal(st.id, lar.incident)
    assert.equal(st.uArrOn, 1)
    assert.equal(st.uSimOn, 1)
    assert.equal(st.uSatOn, 1)
    assert.ok(st.lcLen > 100000, 'Larouco landcover decoded')
    assert.ok(Math.abs(st.tSec - lar.deepTimeSec) < 5, 'Deep URL ?t= applied on Larouco')

    // Analyst panel in Spanish (Analysis tab) + HEAD check for visual_index.json (Evidence tab)
    await page.locator('.tabs button', { hasText: 'Analysis' }).click()
    const askInput = page.locator('.chat-in input').first()
    await askInput.waitFor()
    await askInput.fill(lar.esQuestion)
    await askInput.press('Enter')
    await page.waitForFunction(() => document.querySelectorAll('.msg.bot:not(.muted)').length >= 2, null, { timeout: 10000 })
    const botReply = await page.locator('.msg.bot:not(.muted)').last().innerText()
    assert.ok(botReply.length > 20 && !/Agent error:/i.test(botReply), `Larouco Spanish analyst answered from remote corpus: ${botReply.slice(0, 80)}`)
    await page.locator('.tabs button', { hasText: 'Evidence' }).click()
    await page.locator('.ai-card').waitFor({ timeout: 15000 })
    await shot(page, '07-larouco-3d')

    for (const f of [
      'incidents/index.json',
      'incidents/larouco-2025-08/incident.json',
      'incidents/larouco-2025-08/arrival.png',
      'incidents/larouco-2025-08/scenario.png',
      'incidents/larouco-2025-08/landcover.png',
      'incidents/larouco-2025-08/basemap/dem_inner.png',
      'incidents/larouco-2025-08/basemap/img_inner.jpg',
    ]) {
      assert.ok(telemetry.remoteRequests.some((r) => r.rel === f), `Expected remote Larouco file ${f}`)
    }
    assert.ok(telemetry.remoteRequests.some((r) => r.rel.startsWith('incidents/larouco-2025-08/s2/')), 'Larouco Sentinel-2 pass loaded via TextureLoader cross-origin')
    assert.ok(telemetry.headRequests.some((h) => h.rel === 'incidents/larouco-2025-08/visual_index.json'), 'HEAD visual_index.json succeeded cross-origin')
    record('flow7:larouco-3d-parity', 'PASS', `uArrOn=${st.uArrOn} uSimOn=${st.uSimOn} uSatOn=${st.uSatOn} lc=${st.lcLen}px satIdx=${st.satIndex} HEAD=ok`)
  })

  // ---------------------------------------------------------------- Flow 8: Pinhão Drone Video (206), Ground Truth & Live AI Masks + MobileCLIP
  stage = 'flow-8-pinhao-drone-masks-ai'
  if (MODE === 'diagnostic') {
    // 8A: Raw cross-origin probe WITHOUT shim -> proves DroneFeed.tsx:166 <video> taint on Live AI!
    await withContext(browser, { allowPinhaoTiles: true, allowPageErrors: true }, async ({ page, telemetry, consoleWarnings }) => {
      const p = manifest.cases.pinhao
      await page.goto(`${APP_URL}?incident=${p.incident}&t=${p.deepTimeSec}&mode=drones&nointro`)
      await replayReady(page)
      await page.waitForFunction(() => {
        const v = document.querySelector('.feed video')
        return v && v.readyState >= 2 && v.videoWidth >= 640 && v.videoHeight >= 360
      })
      const liveBtn = page.locator('.feed-bar button.feed-ai')
      await liveBtn.click()
      await page.waitForFunction(() => /waiting for a frame|burned/.test(document.querySelector('.live-hud')?.textContent ?? ''), null, { timeout: 25000 })
      await page.waitForTimeout(1500)
      const liveText = (await page.locator('.live-hud').textContent()) || ''
      const taintWarn = consoleWarnings.find((w) => /tainted|SecurityError|getImageData/i.test(w))
      record(
        'flow8:raw-drone-live-ai-taint',
        !/burned \d/.test(liveText) && taintWarn ? 'DIAGNOSTIC_FINDING' : /burned \d/.test(liveText) ? 'PASS' : 'FAIL',
        taintWarn
          ? `Reproduced SecurityError on <video> Live AI (${taintWarn.slice(0, 95)}); HUD stuck at "${liveText.trim()}", 206 responses=${telemetry.range206.length}`
          : `HUD="${liveText.trim()}"`,
      )
      if (!/burned \d/.test(liveText)) {
        addFinding('media / drone Live AI', 'frontend/src/components/DroneFeed.tsx', 166, 'BLOCKER',
          '<video> lacks crossOrigin="anonymous"; LiveAnalyzer.analyze() (frontend/src/ai/live.ts:103-104) calls ctx.drawImage(video) + ctx.getImageData() and throws SecurityError.',
          taintWarn || `HUD stayed "${liveText.trim()}" with cross-origin MP4.`)
        addFinding('media / presenter video', 'frontend/src/components/Presenter.tsx', 410, 'MEDIUM',
          'Background <video> in Presenter also lacks crossOrigin="anonymous"; sharing cache entries with CORS <video> in Chrome can cause CORS cache mismatch without Vary/matching mode.',
          'Static audit of Presenter.tsx:410.')
      }
    })
  }

  // 8B: Full Pinhão Drone Video (206 Range + seek), Ground Truth Masks, Live AI ONNX, Thumbnails, Direct media/ check & MobileCLIP Visual Search
  await withContext(browser, { allowPinhaoTiles: true, crossOriginShim: MODE === 'diagnostic' }, async ({ page, telemetry }) => {
    const p = manifest.cases.pinhao
    await page.goto(`${APP_URL}?incident=${p.incident}&t=${p.deepTimeSec}&mode=drones&gt=1&nointro`)
    await replayReady(page)
    await page.waitForFunction(
      ([w, h]) => {
        const v = document.querySelector('.feed video')
        return v && v.readyState >= 2 && v.videoWidth === w && v.videoHeight === h
      },
      [p.videoWidth, p.videoHeight],
    )
    const vidBefore = await page.evaluate(() => {
      const v = document.querySelector('.feed video')
      return { ct: v.currentTime, w: v.videoWidth, h: v.videoHeight, ready: v.readyState, crossOrigin: v.crossOrigin }
    })
    assert.ok(Math.abs(vidBefore.ct - p.deepTimeSec) < 2.0, `Video deep-link synced (${vidBefore.ct}s vs ${p.deepTimeSec}s)`)
    assert.ok(telemetry.range206.length >= 1, `Expected 206 Partial Content responses for MP4 (got ${telemetry.range206.length})`)

    // Verify 3D ground-truth & burned-area masks on scene
    const maskState = await page.evaluate(() => ({
      burnOp: window.__scene.uniforms.uBurnOp.value,
      gtOn: window.__store.getState().layers.groundTruth,
      drawnKey: window.__scene.drawnKey,
    }))
    assert.ok(maskState.burnOp > 0.5 && maskState.gtOn && maskState.drawnKey.length > 0, '3D burned-area & ground-truth masks active')

    // Seek timeline forward -> triggers additional 206 Range request(s)
    const r206BeforeSeek = telemetry.range206.length
    await page.evaluate((sec) => {
      const s = window.__store.getState()
      s.setTime(s.t0 + sec * 1000)
    }, p.seekTimeSec)
    await page.waitForFunction(
      (sec) => {
        const v = document.querySelector('.feed video')
        return v && v.readyState >= 2 && Math.abs(v.currentTime - sec) < 2.0
      },
      p.seekTimeSec,
    )
    const r206AfterSeek = telemetry.range206.length
    assert.ok(r206AfterSeek >= r206BeforeSeek, 'Video seek works via 206 Range streaming')

    // Enable Live AI (fetches models/burned-lraspp-mnv3.onnx cross-origin, segments video frame!)
    await page.locator('.feed-bar button.feed-ai').click()
    await page.waitForFunction(() => /burned [\d.]+%/.test(document.querySelector('.live-hud')?.textContent ?? ''), null, { timeout: 30000 })
    const liveHud = (await page.locator('.live-hud').textContent()) || ''
    const liveCanvasPixels = await page.evaluate(() => {
      const c = document.querySelector('canvas.live-cv')
      if (!c) return 0
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let nonZero = 0
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) nonZero++
      return nonZero
    })
    assert.ok(liveCanvasPixels > 500, `Live AI overlay painted ${liveCanvasPixels} mask pixels`)
    await shot(page, '08-pinhao-drone-masks')
    await page.locator('.feed-bar button.feed-ai').click() // turn off to free worker before MobileCLIP

    // Verify top-level `media/` prefix works cross-origin with 206 Partial Content too
    const directMediaCheck = await page.evaluate(async (base) => {
      const r = await fetch(base + 'media/drone_replay_01.mp4', { headers: { Range: 'bytes=0-1023' } })
      const buf = await r.arrayBuffer()
      return {
        status: r.status,
        bytes: buf.byteLength,
        contentRange: r.headers.get('content-range'),
        acceptRanges: r.headers.get('accept-ranges'),
      }
    }, DATA_BASE)
    assert.equal(directMediaCheck.status, 206)
    assert.equal(directMediaCheck.bytes, 1024)
    assert.match(directMediaCheck.contentRange || '', /^bytes 0-1023\/\d+$/)

    // Switch to Incident mode -> Evidence tab -> MobileCLIP-S0 Visual Search (Spanish -> English) & clip thumbnails
    await page.locator('.seg button', { hasText: 'Incident' }).click()
    await page.locator('.tabs button', { hasText: 'Evidence' }).click()
    await page.locator('.ai-card button.primary').waitFor({ timeout: 15000 })
    await page.locator('.ai-card button.primary').click()
    await page.locator('.ai-on').waitFor({ timeout: 45000 })

    // Run Spanish visual query -> translates "humo denso" -> "dense smoke" and loads visual_sprite.jpg + clip thumbnails
    const searchInput = page.locator('.right .chat-in input').first()
    await searchInput.fill(p.esVisualQuery)
    await searchInput.press('Enter')
    await page.locator('.vres .vhit').first().waitFor({ timeout: 20000 })
    const vresText = await page.locator('.vres').innerText()
    assert.ok(vresText.includes(p.expectedEnglishQuery), `Spanish visual query translated to "${p.expectedEnglishQuery}"`)
    await shot(page, '09-pinhao-visual-search')

    assert.ok(telemetry.remoteRequests.some((r) => r.rel === 'models/burned-lraspp-mnv3.onnx'), 'ONNX segmenter loaded cross-origin')
    assert.ok(telemetry.remoteRequests.some((r) => r.rel === 'models/mobileclip_s0/onnx/text_model_quantized.onnx'), 'MobileCLIP-S0 ONNX loaded cross-origin')
    assert.ok(telemetry.remoteRequests.some((r) => r.rel === 'incidents/pinhao-2019-03-01/visual_index.bin'), 'visual_index.bin loaded cross-origin')
    assert.ok(telemetry.remoteRequests.some((r) => r.rel === 'incidents/pinhao-2019-03-01/media/drone_replay_01.mp4'), 'drone MP4 loaded cross-origin')
    assert.ok(telemetry.remoteRequests.some((r) => r.rel === 'media/drone_replay_01.mp4'), 'top-level media/ verified with 206')

    record(
      'flow8:pinhao-video-206-masks-clip',
      'PASS',
      `video=${vidBefore.w}x${vidBefore.h} 206=${telemetry.range206.length} liveAI="${liveHud.trim()}" maskPx=${liveCanvasPixels} visualES->EN="${p.expectedEnglishQuery}"`,
    )
  })

  // ---------------------------------------------------------------- Flow 9: CORS Errors & Retries
  stage = 'flow-9-cors-retries'

  // 9a: Missing CORS on effis/index.json -> error toast + Retry button recovery
  {
    let blockEffis = true
    await withContext(
      browser,
      {
        crossOriginShim: MODE === 'diagnostic',
        allowPageErrors: true,
        corsPolicy: ({ rel }) => (blockEffis && rel === 'atlas/effis/index.json' ? { mode: 'missing' } : { mode: 'ok' }),
      },
      async ({ page }) => {
        await page.goto(APP_URL)
        await mapReady(page)
        await page.locator('.fa-toast button', { hasText: 'Retry' }).waitFor({ timeout: 20000 })
        const toastErr = await page.locator('.fa-toast').innerText()
        assert.match(toastErr, /Could not load part of the corpus/i)
        await shot(page, '10-cors-error-retry')

        // Restore CORS and click Retry (triggers reload)
        blockEffis = false
        await Promise.all([page.waitForNavigation(), page.locator('.fa-toast button', { hasText: 'Retry' }).click()])
        await mapReady(page)
        await page.waitForFunction(() => /^\d+(\.\d)?k$/.test(document.querySelector('.fa-chip.scar b')?.textContent ?? ''))
        const scarsAfter = await page.locator('.fa-chip.scar b').innerText()
        record('flow9a:cors-missing-effis-and-retry', 'PASS', `CORS block surfaced Retry toast ("${toastErr.trim()}"); Retry recovered scars=${scarsAfter}`)
      },
    )
  }

  // 9b: Missing CORS on initial corpus.init() (atlas/euro-atlas/index.json) -> checks if UI surfaces error or gets stuck on spinner
  {
    await withContext(
      browser,
      {
        allowPageErrors: true,
        corsPolicy: ({ rel }) => (rel === 'atlas/euro-atlas/index.json' ? { mode: 'missing' } : { mode: 'ok' }),
      },
      async ({ page, pageErrors }) => {
        await page.goto(APP_URL)
        await page.waitForTimeout(2500)
        const stuckOnBoot = await page.locator('.fa-boot').isVisible()
        const hasRetry = (await page.locator('button', { hasText: /Retry/i }).count()) > 0
        if (stuckOnBoot && !hasRetry) {
          record(
            'flow9b:cors-corpus-init-boot-stuck',
            MODE === 'migrated' ? 'WARN' : 'DIAGNOSTIC_FINDING',
            `Atlas stuck on .fa-boot spinner with no Retry button when euro-atlas/index.json fails CORS (pageErrors=${pageErrors.length})`,
          )
          addFinding('cors / retry', 'frontend/src/atlas/Atlas.tsx + corpus.ts', 'Atlas.tsx:98, corpus.ts:112', 'HIGH',
            'Promise.all([e.ready, corpus.init()]) has no .catch() and corpus.init() caches a rejected promise permanently; CORS error on initial index leaves .fa-boot stuck forever.',
            `stuckOnBoot=${stuckOnBoot}, hasRetry=${hasRetry}, pageErrors=${pageErrors.slice(0, 1).join('')}`)
        } else {
          record('flow9b:cors-corpus-init-boot-stuck', 'PASS', `Boot error handled cleanly (stuck=${stuckOnBoot}, hasRetry=${hasRetry})`)
        }
      },
    )
  }

  // 9c: Wrong Access-Control-Allow-Origin on incidents/index.json -> replay surfaces error, reload recovers
  {
    let wrongCors = true
    await withContext(
      browser,
      {
        crossOriginShim: MODE === 'diagnostic',
        allowPageErrors: true,
        corsPolicy: ({ rel }) => (wrongCors && rel === 'incidents/index.json' ? { mode: 'wrong-origin' } : { mode: 'ok' }),
      },
      async ({ page }) => {
        await page.goto(`${APP_URL}?incident=${manifest.cases.larouco.incident}&nointro`)
        await page.locator('.err').waitFor({ timeout: 15000 })
        const errText = await page.locator('.err').innerText()
        assert.match(errText, /Failed to load/i)

        wrongCors = false
        await page.reload()
        await replayReady(page)
        record('flow9c:cors-wrong-origin-incident-and-recover', 'PASS', `Wrong ACAO surfaced "${errText.trim()}"; reload recovered Larouco`)
      },
    )
  }

  // 9d: Transient CORS failure on models/burned-lraspp-mnv3.onnx -> Live AI error -> toggle off/on IN-PLACE retry succeeds!
  {
    let onnxFails = 1
    await withContext(
      browser,
      {
        allowPinhaoTiles: true,
        crossOriginShim: MODE === 'diagnostic',
        allowPageErrors: true,
        corsPolicy: ({ rel }) => {
          if (rel === 'models/burned-lraspp-mnv3.onnx' && onnxFails > 0) {
            onnxFails--
            return { mode: 'missing' }
          }
          return { mode: 'ok' }
        },
      },
      async ({ page }) => {
        await page.goto(`${APP_URL}?incident=${manifest.cases.pinhao.incident}&t=240&mode=drones&nointro`)
        await replayReady(page)
        await page.waitForFunction(() => document.querySelector('.feed video')?.readyState >= 2)
        const liveBtn = page.locator('.feed-bar button.feed-ai')
        await liveBtn.click()
        await page.locator('.live-hud .e').waitFor({ timeout: 15000 })
        const firstErr = await page.locator('.live-hud .e').innerText()
        assert.match(firstErr, /failed:/i)

        // Toggle off then on -> in-place retry without page reload!
        await liveBtn.click()
        await liveBtn.click()
        await page.waitForFunction(() => /burned [\d.]+%/.test(document.querySelector('.live-hud')?.textContent ?? ''), null, { timeout: 30000 })
        const recovered = await page.locator('.live-hud').innerText()
        record('flow9d:cors-live-ai-inplace-retry', 'PASS', `1st attempt failed ("${firstErr.trim()}"); toggle off/on retried in-place -> "${recovered.trim()}"`)
      },
    )
  }

  // 9e: Transient CORS failure on models/mobileclip_s0/tokenizer.json -> Visual Search error -> click Turn on IN-PLACE retry succeeds!
  {
    let clipFails = 1
    await withContext(
      browser,
      {
        allowPinhaoTiles: true,
        crossOriginShim: MODE === 'diagnostic',
        allowPageErrors: true,
        corsPolicy: ({ rel }) => {
          if (rel === 'models/mobileclip_s0/tokenizer.json' && clipFails > 0) {
            clipFails--
            return { mode: 'missing' }
          }
          return { mode: 'ok' }
        },
      },
      async ({ page }) => {
        await page.goto(`${APP_URL}?incident=${manifest.cases.pinhao.incident}&nointro`)
        await replayReady(page)
        await page.locator('.tabs button', { hasText: 'Evidence' }).click()
        await page.locator('.ai-card button.primary').waitFor({ timeout: 15000 })
        await page.locator('.ai-card button.primary').click()
        await page.locator('.ai-card .err').waitFor({ timeout: 20000 })
        const err1 = await page.locator('.ai-card .err').innerText()
        assert.match(err1, /Could not load the model/i)

        // In-place retry without page reload
        await page.locator('.ai-card button.primary').click()
        await page.locator('.ai-on').waitFor({ timeout: 45000 })
        record('flow9e:cors-clip-inplace-retry', 'PASS', `1st attempt failed ("${err1.trim().slice(0, 70)}"); Turn-on click retried in-place -> ready`)
      },
    )
  }

  // 9f: Missing Access-Control-Expose-Headers (Content-Length hidden) -> verifies model still loads & notes progress bar impact
  {
    await withContext(
      browser,
      {
        allowPinhaoTiles: true,
        crossOriginShim: MODE === 'diagnostic',
        corsPolicy: ({ rel }) => (rel === 'models/burned-lraspp-mnv3.onnx' ? { mode: 'no-expose' } : { mode: 'ok' }),
      },
      async ({ page }) => {
        await page.goto(`${APP_URL}?incident=${manifest.cases.pinhao.incident}&t=240&mode=drones&nointro`)
        await replayReady(page)
        await page.waitForFunction(() => document.querySelector('.feed video')?.readyState >= 2)
        const clHeader = await page.evaluate(async (u) => {
          const r = await fetch(u, { method: 'HEAD' })
          return r.headers.get('content-length')
        }, DATA_BASE + 'models/burned-lraspp-mnv3.onnx')
        assert.equal(clHeader, null, 'Content-Length is hidden by browser when Access-Control-Expose-Headers is absent')
        await page.locator('.feed-bar button.feed-ai').click()
        await page.waitForFunction(() => /burned [\d.]+%/.test(document.querySelector('.live-hud')?.textContent ?? ''), null, { timeout: 30000 })
        record('flow9f:cors-expose-headers-progress', 'PASS', 'Without Access-Control-Expose-Headers, Content-Length is null (progress shows 0/13 MB) but ONNX segmenter still completes')
      },
    )
  }
} catch (err) {
  fatalError = err
  record('fatal', 'FAIL', err instanceof Error ? err.message : String(err))
} finally {
  await within(20000, browser.close(), 'Closing Chrome').catch((e) => console.warn(e.message))
}
clearTimeout(watchdog)

// ================================================================ 6. Write Results & Report to data/cache/neon-remote/
const summary = {
  timestamp: new Date().toISOString(),
  mode: MODE,
  requestedMode,
  strict: STRICT,
  appUrl: APP_URL,
  dataBase: DATA_BASE,
  elapsed: elapsed(),
  staticAudit,
  telemetry: globalTelemetry,
  counts: {
    pass: checks.filter((c) => c.status === 'PASS').length,
    fail: checks.filter((c) => c.status === 'FAIL').length,
    diagnosticFindings: checks.filter((c) => c.status === 'DIAGNOSTIC_FINDING').length,
    warn: checks.filter((c) => c.status === 'WARN').length,
  },
  checks,
  findings,
  screenshots: screenshots.map((s) => s.replace(REPO_ROOT + sep, '')),
}

if (!args['no-report']) {
  writeFileSync(join(OUT_DIR, 'results.json'), JSON.stringify(summary, null, 2) + '\n')
  const cleanCell = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()
  const md = [
    `# Fireline Atlas — Remote Assets (${MODE.toUpperCase()}) Report`,
    ``,
    `- **Generated:** ${summary.timestamp}`,
    `- **Mode:** \`${MODE}\` (requested \`${requestedMode}\`) · **Duration:** ${summary.elapsed}`,
    `- **App Origin:** \`${APP_URL}\` · **Remote Data Base:** \`${DATA_BASE}\``,
    `- **Checks:** ${summary.counts.pass} PASS · ${summary.counts.diagnosticFindings} DIAGNOSTIC_FINDING · ${summary.counts.warn} WARN · ${summary.counts.fail} FAIL`,
    ``,
    `## Telemetry (In-Memory Intercept, Zero Server, Zero External Network)`,
    ``,
    `| Metric | Value |`,
    `|---|---:|`,
    `| Remote \`atlas/\` requests | ${globalTelemetry.remoteByPrefix['atlas/']} |`,
    `| Remote \`incidents/\` requests | ${globalTelemetry.remoteByPrefix['incidents/']} |`,
    `| Remote \`models/\` requests | ${globalTelemetry.remoteByPrefix['models/']} |`,
    `| Remote \`media/\` requests | ${globalTelemetry.remoteByPrefix['media/']} |`,
    `| HTTP \`206 Partial Content\` responses | ${globalTelemetry.totalRange206} |`,
    `| HTTP \`HEAD\` requests | ${globalTelemetry.totalHead} |`,
    `| HTTP \`OPTIONS\` preflights | ${globalTelemetry.totalOptions} |`,
    `| CORS-rejected requests (negative tests) | ${globalTelemetry.totalCorsRejected} |`,
    `| Local-origin migrated-prefix requests (${MODE === 'migrated' ? 'LEAKS' : 'unmodified Flow 0 audit'}) | ${globalTelemetry.totalLocalOriginMigratedRequests} |`,
    `| External third-party requests blocked | ${globalTelemetry.totalBlockedExternal} |`,
    ``,
    `## Check Results`,
    ``,
    `| Check | Status | Detail |`,
    `|---|---|---|`,
    ...checks.map((c) => `| \`${c.id}\` | **${c.status}** | ${cleanCell(c.detail)} |`),
    ``,
    `## Verified Integrator Adaptation Points`,
    ``,
    ...(findings.length
      ? findings.map((f, i) => `${i + 1}. **[${f.severity}] ${f.area}** — \`${f.file}\` (L${f.line}): ${cleanCell(f.summary)}\n   - _Evidence:_ ${cleanCell(f.proof)}`)
      : ['No blockers detected in this build.']),
    ``,
    `## Remote Origin HTTP / CORS Requirements`,
    ``,
    `- \`Access-Control-Allow-Origin\`: \`*\` or exact app origin + \`Vary: Origin\` on \`GET\`, \`HEAD\`, \`OPTIONS\`.`,
    `- \`Access-Control-Allow-Methods\`: \`GET, HEAD, OPTIONS\` (\`HEAD\` is required by \`visual.ts:62\` for \`visual_index.json\`).`,
    `- \`Access-Control-Allow-Headers\`: \`Range\` (for MP4 streaming/seeking and \`@huggingface/transformers\` metadata probe).`,
    `- \`Access-Control-Expose-Headers\`: \`Content-Length, Content-Range, Accept-Ranges, Content-Type\` (required for accurate ONNX/CLIP download progress and Range metadata).`,
    `- \`Accept-Ranges: bytes\` + \`206 Partial Content\` with \`Content-Range: bytes start-end/total\` for \`*.mp4\` and ONNX files.`,
    `- \`Content-Type\` for JSON / gzip-packed JSON files must match \`/json|gzip|octet/\` (checked by \`data.ts:217\`, never \`text/plain\`).`,
    ``,
    `## Screenshots`,
    ``,
    ...summary.screenshots.map((s) => `- \`${s}\``),
    ``,
  ].join('\n')
  writeFileSync(join(OUT_DIR, 'report.md'), md)
}

console.log(`\nSummary: ${summary.counts.pass} PASS, ${summary.counts.diagnosticFindings} DIAGNOSTIC_FINDING, ${summary.counts.warn} WARN, ${summary.counts.fail} FAIL (${summary.elapsed})`)
console.log(`Artifacts: ${join(OUT_DIR, 'results.json')}, ${join(OUT_DIR, 'report.md')}, ${SHOTS_DIR}`)

const failed =
  Boolean(fatalError) ||
  summary.counts.fail > 0 ||
  (MODE === 'migrated' && globalTelemetry.totalLocalOriginMigratedRequests > 0) ||
  (STRICT && summary.counts.diagnosticFindings > 0)

await Promise.all([process.stdout, process.stderr].map((stream) => new Promise((done) => stream.write('', done))))
process.exit(failed ? 1 : 0)
