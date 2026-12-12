// Cross-origin integration test. The fixture origin accepts only the four expected objects.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const here = dirname(fileURLToPath(import.meta.url))
const root = process.argv[2]
const remote = root?.startsWith('https://')
if (!root) throw Error('Pass a staging directory or pinned HTTPS base')
const bundle = await build({ entryPoints: [join(here, 'readers.js')], bundle: true, write: false })
const servers = []
async function serve(handler) {
  const server = createServer(handler)
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port + '/'
}

const browser = await chromium.launch({ channel: process.env.CHANNEL || 'chrome' })
try {
  const app = await serve((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, {'Content-Type':'text/html'})
      return res.end('<link rel="icon" href="data:,"><script src="/readers.js"></script>')
    }
    res.setHeader('Content-Type', req.url.endsWith('.wasm') ? 'application/wasm' : 'application/javascript')
    if (req.url === '/readers.js') return res.end(bundle.outputFiles[0].contents)
    if (['/duckdb-browser-eh.worker.js', '/duckdb-eh.wasm'].includes(req.url)) {
      return res.end(readFileSync(join(here,'node_modules/@duckdb/duckdb-wasm/dist',req.url)))
    }
    res.writeHead(404).end()
  })
  const base = remote ? root : await serve((req,res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'Range, If-Match, If-None-Match')
    res.setHeader('Access-Control-Allow-Methods','HEAD, GET, OPTIONS')
    res.setHeader('Access-Control-Expose-Headers','Content-Range, Accept-Ranges, ETag')
    if (req.method === 'OPTIONS') return res.writeHead(204).end()
    if (!/^\/atlas\/open\/(cases\.pmtiles|cases\.parquet|larouco\.tif|coverage\.json)$/.test(req.url)) return res.writeHead(404).end()
    let b
    try { b = readFileSync(join(root,req.url)) } catch { return res.writeHead(404).end() }
    res.setHeader('Accept-Ranges','bytes')
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
    if (range) {
      const start = Number(range[1])
      const end = Math.min(b.length-1, Number(range[2] || b.length-1))
      if (start > end) return res.writeHead(416).end()
      res.statusCode = 206
      res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + b.length)
      b = b.subarray(start,end+1)
    }
    res.setHeader('Content-Length',b.length)
    res.end(b)
  })
  const page = await browser.newPage()
  const reads = {}
  page.context().on('response', r => {
    if (r.url().startsWith(base) && r.request().method() === 'GET' && r.status() === 206) {
      const name = r.url().split('/').at(-1)
      reads[name] = (reads[name] || 0) + 1
    }
  })
  page.on('pageerror', e => console.error(String(e)))
  page.on('console', m => { if (['error','warning'].includes(m.type())) console.error(m.text()) })
  await page.goto(app)
  const result = await page.evaluate(u => window.probe(u),base)
  console.log(JSON.stringify({ result, partialReads:reads }))
  for (const name of ['cases.pmtiles','cases.parquet','larouco.tif']) assert(reads[name] > 0, 'No HTTP 206 for '+name)
} finally {
  await browser.close()
  for (const server of servers) server.close()
}
