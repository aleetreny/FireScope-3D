import { createRoot } from 'react-dom/client';
import './index.css';
import { lazy, Suspense } from 'react';

const params = new URLSearchParams(location.search);
const replay = ['incident','nointro','tour','mode','t','sat','view','cam','panel','unit','scn','ev','gt'].some(k=>params.has(k));
const App = lazy(() => replay ? import('./App') : import('./atlas/Atlas'));

createRoot(document.getElementById('root')!).render(<Suspense fallback={<div role="status" style={{padding:24}}>Loading Fireline Atlas…</div>}><App /></Suspense>);

// Offline support after the first visit (production builds only).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`./sw.js?v=${__BUILD__}`).catch(() => { /* optional */ });
    // once the scene is up, hand the worker everything this first visit downloaded (page, data, tiles)
    const warm = () => navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: 'warm', urls: [location.href, ...performance.getEntriesByType('resource').map((e) => e.name)] }));
    setTimeout(warm, 8000);
    setTimeout(warm, 30000);   // outer terrain rings arrive later
  });
}
