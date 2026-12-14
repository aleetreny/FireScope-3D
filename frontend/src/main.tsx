import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import { createRoot } from 'react-dom/client';
import { preconnect } from 'react-dom';
import './index.css';
import { lazy, Suspense } from 'react';
import { corpus, primeCase } from './atlas/corpus';

import { atlasTool, atlasQuery } from './atlas/toolScope'

const params = new URLSearchParams(location.search);
if (params.get('case') === 'larouco-2025-08' && params.get('tool') === 'twoClocks' && !params.has('incident')) {
  params.set('case', 'ourense')
  history.replaceState(null, '', '?' + params.toString() + location.hash)
}
const alias = params.get('case')
// A case always opens in the atlas. Explicit replay links retain the full
// camera, playback and video controls, including existing bookmarks.
const replay = params.has('incident') || (!alias && ['nointro','tour','mode','t','sat','view','cam','panel','unit','scn','ev','gt'].some(k=>params.has(k)));
// Let the record, the case controls and WebGL start in parallel on a deep link.
// The globe and the standalone replays don't fetch any case assets here.
const App = lazy(async () => {
  const global = !params.has('incident') && atlasTool(params)
  if (global) {
    const clean = atlasQuery(global, params)
    if (params.toString() !== clean.toString()) history.replaceState(null, '', '?' + clean + location.hash)
    const {default: Library} = await import('./atlas/Library')
    return {default: () => <Library tool={global} />}
  }
  if (replay) return import('./App')
  if (!alias) return import('./atlas/Atlas')
  const year = params.get('atlas') === 'world' && Number(params.get('year')) || Number(params.get('gy')) || undefined
  const opening = primeCase(alias, year)
  preconnect('https://tiles.mapterhorn.com', { crossOrigin: 'anonymous' })
  if (params.get('base') !== 'map') preconnect('https://tiles.maps.eox.at', { crossOrigin: 'anonymous' })
  const reference = params.get('reference')
  if (reference && /^\d+$/.test(alias)) {
    // The comparison still checks the number of dated steps before drawing.
    // Don't let an unverified URL request an unrelated second record.
    const pairs = import('./atlas/evidence').then(m => m.candidates(reference))
    void Promise.all([opening, pairs]).then(([entry, rows]) => {
      const current = new URLSearchParams(location.search)
      if (current.get('case') !== alias || current.get('reference') !== reference) return
      if (entry?.collection === 'world' && rows.some(([y,id]) => y === entry.year && String(id) === entry.id))
        return corpus.record(reference)
    }).catch(() => { /* The comparison handles its own retry. */ })
  }
  // Resolve both modules in the initial boundary. A second lazy boundary
  // would hold back the camera even when its data were already available.
  const [{default: Atlas}, {default: CaseView}] = await Promise.all([import('./atlas/Atlas'), import('./atlas/Case')])
  return {default: () => <Atlas directCase={CaseView} />}
})

createRoot(document.getElementById('root')!).render(<Suspense fallback={<div role="status" style={{padding:24}}>Loading Fireline Atlas…</div>}><App /></Suspense>);

// Offline support after the first visit (production builds only).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`./sw.js?v=${__BUILD__}&data=${encodeURIComponent(import.meta.env.VITE_DATA_BASE || '')}`).catch(() => { /* optional */ });
    // once the scene is up, hand the worker everything this first visit downloaded (page, data, tiles)
    const warm = () => navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: 'warm', urls: [location.href, ...performance.getEntriesByType('resource').map((e) => e.name)] }));
    setTimeout(warm, 8000);
    setTimeout(warm, 30000);   // outer terrain rings arrive later
  });
}
