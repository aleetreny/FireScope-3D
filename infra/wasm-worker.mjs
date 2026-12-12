// Cloudflare Pages invokes this only for the large ONNX Runtime WASM.
// Serve the precompressed bytes to browsers, with an identity fallback.
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (!/^\/assets\/ort-wasm-[\w.-]+\.wasm$/.test(url.pathname)) return env.ASSETS.fetch(request)
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 })
    url.pathname += '.bin'
    const asset = await env.ASSETS.fetch(url.href)
    if (!asset.ok || asset.headers.get('content-type')?.includes('text/html')) {
      return new Response(null, { status: 404 })
    }
    const gzip = request.headers.get('accept-encoding')?.split(',').some(s => s.trim() === 'gzip')
    const headers = new Headers({
      'Content-Type': 'application/wasm',
      'Cache-Control': 'public, max-age=31536000, immutable',
      Vary: 'Accept-Encoding',
    })
    if (gzip) headers.set('Content-Encoding', 'gzip')
    const body = request.method === 'HEAD' ? null : gzip ? asset.body : asset.body.pipeThrough(new DecompressionStream('gzip'))
    return new Response(body, { headers, encodeBody: 'manual' })
  },
}
