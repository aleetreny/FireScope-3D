import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base ('./'): the site works under any path, e.g. GitHub Pages /<repo>/. VITE_BASE overrides it.
export default defineConfig({
  base: process.env.VITE_BASE ?? './',
  define: { __BUILD__: JSON.stringify(process.env.GITHUB_SHA || Date.now().toString(36)) },   // versions the service-worker cache
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      // two pages: the app and the methods-and-sources page
      input: { main: 'index.html', methods: 'methods.html' },
      output: {
        // the in-browser AI libraries stay in their own chunks, fetched only when a visitor turns them on
        // the map library and the corpus clustering load only with the atlas, never with the original replays
        manualChunks: (id) => (id.includes('node_modules/three') ? 'three'
          : /node_modules\/(@huggingface|onnxruntime)/.test(id) ? undefined
          : /node_modules\/(maplibre-gl|@maplibre|@mapbox|earcut|gl-matrix|pbf|kdbush|supercluster|potpack|quickselect|tinyqueue|murmurhash-js|bidi-js)/.test(id) ? 'maplibre'
          : id.includes('node_modules') ? 'vendor' : undefined),
      },
    },
  },
});
