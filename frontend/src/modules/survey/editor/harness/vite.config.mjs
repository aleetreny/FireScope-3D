// Local test bench for the vertex editor on the real map engine and case data.
// npx vite --config src/modules/survey/editor/harness/vite.config.mjs  (from frontend/)
// then open http://localhost:5199/src/modules/survey/editor/harness/
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, mergeConfig } from 'vite'
import app from '../../../../../vite.config.ts'

const frontend = fileURLToPath(new URL('../../../../../', import.meta.url))

export default mergeConfig(
  app,
  defineConfig({
    root: frontend,
    base: '/',
    // keep the dependency cache out of a shared node_modules
    cacheDir: join(tmpdir(), 'fireline-editor-harness'),
    server: { port: 5199, strictPort: true, fs: { allow: [frontend, realpathSync(frontend + 'node_modules'), realpathSync(frontend + 'public')] } },
  }),
)
