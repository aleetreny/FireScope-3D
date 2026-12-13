import { createRoot } from 'react-dom/client';
import './index.css';
import { lazy, Suspense } from 'react';
import { primeCase } from './atlas/corpus';

const params = new URLSearchParams(location.search);
if (params.get('case') === 'larouco-2025-08' && params.get('tool') === 'twoClocks' && !params.has('incident')) {
  params.set('case', 'ourense')
  history.replaceState(null, '', '?' + params.toString() + location.hash)
}
const alias = params.get('case')
if (alias && !params.has('incident') && ['pinhao-2019-03-01', 'larouco-2025-08'].includes(alias)) {
  params.delete('case')
  params.set('incident', alias)
  history.replaceState(null, '', '?' + params.toString() + location.hash)
}
const replay = ['incident','nointro','tour','mode','t','sat','view','cam','panel','unit','scn','ev','gt'].some(k=>params.has(k));
// Let the record, the case controls and WebGL start in parallel on a deep link.
// The globe and the standalone replays don't fetch any case assets here.
if (!replay && alias) {
  const year = params.get('atlas') === 'world' && Number(params.get('year')) || Number(params.get('gy')) || undefined
  primeCase(alias, year)
  void import('./atlas/Case').catch(() => { /* React.lazy handles a failed import. */ })
}
const App = lazy(() => replay ? import('./App') : import('./atlas/Atlas'));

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
