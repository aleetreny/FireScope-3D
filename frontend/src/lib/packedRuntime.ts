export async function unpackRuntime(packed: string, digest: string) {
  const response = await fetch(new URL(packed, self.location.href))
  if (!response.ok || !response.body) throw Error('Runtime HTTP ' + response.status)
  const raw = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw))
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== digest) {
    throw Error('Runtime integrity check failed')
  }
  return raw
}
