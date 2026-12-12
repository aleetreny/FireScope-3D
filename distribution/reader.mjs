// A request can address only an indexed file in a published snapshot. No uploads or redirects.
const types = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', png: 'image/png',
  mp4: 'video/mp4', txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8',
  json: 'application/json', geojson: 'application/geo+json', gz: 'application/gzip',
  pmtiles: 'application/vnd.pmtiles', parquet: 'application/vnd.apache.parquet',
  tif: 'image/tiff', tiff: 'image/tiff', wasm: 'application/wasm', pdf: 'application/pdf',
}
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, If-Range, If-Match, If-None-Match',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, ETag, Accept-Ranges',
  'Access-Control-Max-Age': '86400',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Content-Type-Options': 'nosniff',
}
const fail = (status, more) => new Response(null, { status, headers: { ...cors, 'Cache-Control': 'no-store', ...more } })
const shards = new Map()
export function byteRange(input, size) {
  const parts = /^bytes=(\d*)-(\d*)$/i.exec(input.trim())
  if (!parts || (!parts[1] && !parts[2])) return null
  const start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]))
  const end = !parts[1] || !parts[2] ? size - 1 : Math.min(size - 1, Number(parts[2]))
  return start <= end && start >= 0 && start < size ? [start, end] : null
}

async function lookup(env, version, path) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path)))
  const key = 'editions/' + version + '/' + (hash[0] >> 4).toString(16)
  let entries = shards.get(key)
  if (!entries) {
    const data = await env.DATA.get(key)
    if (!data) return null
    entries = await data.json()
    if (shards.size >= 32) shards.delete(shards.keys().next().value)
    shards.set(key, entries)
  }
  return Object.hasOwn(entries, path) ? entries[path] : null
}

async function serve(req, env, ctx) {
  if (req.method === 'OPTIONS') return fail(204)
  if (!['HEAD', 'GET'].includes(req.method)) return fail(405, { Allow: 'GET, HEAD, OPTIONS' })
  const url = new URL(req.url)
  url.search = ''
  const [, version, ...parts] = url.pathname.split('/')
  if (!/^[0-9a-f]{64}$/.test(version) || !env.EDITIONS.split(',').includes(version)) return fail(404)
  if (!parts.every(p => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(p))) return fail(404)
  const path = parts.join('/')
  const asset = await lookup(env, version, path)
  if (!asset) return fail(404)
  const [pack, offset, size, sha] = asset
  const etag = '"' + sha + '"'
  const match = req.headers.get('If-Match')
  if (match && match !== '*' && !match.split(',').some(t => t.trim() === etag)) return fail(412, { ETag: etag })
  const none = req.headers.get('If-None-Match')
  const headers = {
    ...cors,
    'Accept-Ranges': 'bytes', ETag: etag,
    'Content-Type': types[path.split('.').pop()] || 'application/octet-stream',
    'Cache-Control': 'public, max-age=31536000, immutable, no-transform',
  }
  if (none && (none === '*' || none.split(',').some(t => t.trim().replace(/^W\//, '') === etag))) {
    return new Response(null, { status: 304, headers })
  }
  const input = req.headers.get('Range')
  const ifRange = req.headers.get('If-Range')
  const partial = input && (!ifRange || ifRange === etag)
  const range = partial ? byteRange(input, size) : [0, size - 1]
  if (!range) return fail(416, { 'Content-Range': 'bytes */' + size })
  const [a, b] = range
  const length = b - a + 1
  headers['Content-Length'] = String(length)
  if (partial) headers['Content-Range'] = 'bytes ' + a + '-' + b + '/' + size
  const init = { headers, status: partial ? 206 : 200 }
  if (req.method === 'HEAD' || !size) return new Response(null, init)
  const cache = !partial && globalThis.caches?.default
  if (cache) {
    const hit = await cache.match(url.href)
    if (hit) return hit
  }
  const object = await env.DATA.get('packs/' + pack, { range: { offset: offset + a, length } })
  if (!object || object.range?.length !== length) return fail(503)
  const response = new Response(object.body, init)
  if (cache) ctx.waitUntil(cache.put(url.href, response.clone()).catch(() => {}))
  return response
}

export default {
  async fetch(req, env, ctx) {
    try { return await serve(req, env, ctx) } catch { return fail(503) }
  },
}
