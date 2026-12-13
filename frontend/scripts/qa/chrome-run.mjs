// macOS Chrome Crashpad and GoogleUpdater can retain stderr after browser.close().
// The gate runs modules using top-level await, including teardown and assertions.
// Join the module before releasing its pipes. Preserve failures and pending writes.
import { pathToFileURL } from 'node:url'

process.argv.splice(1, 1)
try {
  await import(pathToFileURL(process.argv[1]).href)
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
await new Promise((resolve) => setImmediate(resolve))
await Promise.all([process.stdout, process.stderr].map((stream) => new Promise((done) => stream.write('', done))))
process.exit(process.exitCode ?? 0)
