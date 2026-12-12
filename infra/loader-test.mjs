import assert from 'node:assert/strict'
import { build } from 'esbuild'
import vm from 'node:vm'

async function loader(remote, base = './') {
  const bundle = await build({
    entryPoints: ['frontend/src/dataLoader/index.ts'],
    bundle: true, write: false, format: 'iife', globalName: 'loader',
    define: {
      'import.meta.env.BASE_URL': JSON.stringify(base),
      'import.meta.env.VITE_DATA_BASE': JSON.stringify(remote) ?? 'undefined'
    },
  })
  // No location/window/document globals, as in a worker.
  return vm.runInNewContext(bundle.outputFiles[0].text + '\nloader.assetUrl', { URL })
}
for (const [remote, base, expected] of [
  [undefined, './', './'], ['', '/project/', '/project/'],
  ['https://cdn.example/abc/', './', 'https://cdn.example/abc/'],
  ['https://cdn.example/abc', '/local/', 'https://cdn.example/abc/'],
]) {
  const assetUrl = await loader(remote, base)
  for (const path of ['atlas/lab/index.json', 'incidents/a/image.png', 'models/', 'media/file.mp4']) {
    assert.equal(assetUrl(path), expected + path)
  }
  for (const path of ['', '/a', '../x', 'a/%2e%2e/x', 'https://other.test/x', 'a?b', 'a\\b']) {
    assert.throws(() => assetUrl(path))
  }
}
for (const remote of ['relative', 'https://user:pass@example.com/', 'https://example.com/?signed=1', 'http://example.com']) {
  await assert.rejects(loader(remote))
}
