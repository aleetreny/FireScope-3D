// Exercise the production DEM protocol with controlled time, no network or GPU.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const bundle = await build({
  entryPoints: [resolve(import.meta.dirname, '../src/atlas/map/elevation.ts')],
  bundle: true, format: 'iife', write: false,
  plugins: [{
    name: 'terrain-fixtures',
    setup(b) {
      b.onResolve({ filter: /^(maplibre-gl|\.\/terrarium|\.\/reliefArchive)$/ }, args => ({ path: args.path, namespace: 'mock' }))
      b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: `
        export const addProtocol = (_, handler) => { globalThis.read = handler }
        export const terrainWindow = async img => ({name: img.name, close() {}})
        export const archived = globalThis.archive
      ` }))
    },
  }],
})

function fixture() {
  const network = [], timers = new Set()
  const ctx = {
    AbortController,
    setTimeout(fn, delay) {
      const timer = {fn, delay}
      timers.add(timer)
      return timer
    },
    clearTimeout(timer) { timers.delete(timer) },
    fetch(url, { signal }) {
      return new Promise((resolve, reject) => {
        const name = url.includes('amazonaws') ? 'secondary' : 'primary'
        network.push({
          name, signal, url,
          send(status = 200, size = name === 'primary' ? 512 : 256) {
            resolve({ ok: status === 200, status, blob: async () => ({ size, type: 'image/png', name }) })
          },
        })
        signal.addEventListener('abort', () => reject(signal.reason), {once:true})
      })
    },
    createImageBitmap: async blob => ({ width: blob.size, height: blob.size, name: blob.name, close() {} }),
    archive: async () => {
      network.push({name: 'archive'})
      return {name: 'archive', close() {}}
    },
  }
  runInNewContext(bundle.outputFiles[0].text, ctx)
  return {
    network, timers,
    read: (c = new AbortController()) => ctx.read({ url: 'fireline-dem://11/1023/742' }, c).then(r => r.data.name),
    advance() {
      const timer = [...timers].find(t => t.delay === 1600)
      assert.ok(timer)
      timers.delete(timer)
      timer.fn()
    },
  }
}

test('healthy terrain and hillshade readers share one download and release all timers', async () => {
  const f = fixture(), c = new AbortController()
  const first = f.read(c), second = f.read()
  c.abort()
  await assert.rejects(first, {name:'AbortError'})
  assert.equal(f.network[0].signal.aborted, false)
  f.network[0].send()
  assert.equal(await second, 'primary')
  assert.equal(await f.read(), 'primary')
  assert.equal(f.network.length, 1)
  assert.equal(f.timers.size, 0)
})

test('a stalled provider releases the network after a decoded backup arrives', async () => {
  const f = fixture(), result = f.read()
  f.advance()
  assert.equal(f.network[0].signal.aborted, false)
  f.network[1].send()
  assert.equal(await result, 'secondary')
  assert.equal(f.network[0].signal.aborted, true)
  await flush()
  assert.equal(f.timers.size, 0)
})

test('a late primary can still win, a second timer cannot start the archive afterwards', async () => {
  const f = fixture(), result = f.read()
  f.advance()
  f.network[0].send()
  assert.equal(await result, 'primary')
  assert.equal(f.network[1].signal.aborted, true)
  await flush()
  assert.equal(f.network.length, 2)
  assert.equal(f.timers.size, 0)
})

test('two stalls start the pinned archive after two head starts', async () => {
  const f = fixture(), result = f.read()
  f.advance()
  f.advance()
  assert.equal(await result, 'archive')
  assert.deepEqual(f.network.map(x=>x.name), ['primary','secondary','archive'])
  assert.ok(f.network.slice(0,2).every(r=>r.signal.aborted))
})

test('a broken image and missing coverage skip delays without caching the broken response', async () => {
  const f = fixture(), result = f.read()
  f.network[0].send(200, 31)
  await flush()
  f.network[1].send(404)
  assert.equal(await result, 'archive')
  const retry = f.read()
  assert.equal(f.network[3]?.name, 'primary')
  f.network[3].send()
  assert.equal(await retry, 'primary')
})

test('replacing an abandoned request does not cancel or orphan its replacement', async () => {
  const f = fixture(), c = new AbortController()
  const old = f.read(c)
  c.abort()
  const fresh = f.read()
  await assert.rejects(old, {name:'AbortError'})
  const concurrent = f.read()
  assert.equal(f.network.length, 2)
  assert.equal(f.network[0].signal.aborted, true)
  f.network[1].send()
  assert.deepEqual(await Promise.all([fresh, concurrent]), ['primary','primary'])
  assert.equal(f.timers.size, 0)
})
