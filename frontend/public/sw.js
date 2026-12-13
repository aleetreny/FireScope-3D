// Fireline Atlas service worker: reuse the resources visited in this edition when the network fails.
//  · hashed build assets (assets/*)         cache first (their names change when they change)
//  · terrain + imagery tiles                cache first, kept across versions
//  · page and incident data                 network first, cache as fallback
//  · dossier + relief                     exact requested ranges only, network first
//  · video and open GIS files             streamed by the page, never preloaded here
//  · in-browser models and WebAssembly      left to the page (transformers.js keeps its own cache: no second copy)
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const APP = `fireline-atlas-app-${VERSION}`, TILES = 'fireline-atlas-tiles-v1';
const DATA = new URL(self.location.href).searchParams.get('data');
function isAppResource(url) {
  if (url.origin === self.location.origin) return true;
  if (!DATA || !DATA.startsWith('https://')) return false;
  if (url.href.startsWith(DATA)) return true;
  // Verified direct record blocks live in their own immutable edition.
  return url.origin === new URL(DATA).origin && /^\/[a-f0-9]{64}\/atlas\/(?:effis-lookup\/\d+\.json\.gz|globfire-lookup\/\d{4}\/\d+\.bin)$/.test(url.pathname);
}
const TILE_HOSTS = ['s3.amazonaws.com'];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('fireline-atlas-app-') && k !== APP) await caches.delete(k);
    await self.clients.claim();
  })());
});

// Resource Timing keeps URLs but loses request headers. Replaying a Range
// as a plain GET downloads an entire multi-record container.
const blocks = /\/atlas\/v2\/(?:relief\/tiles|dossier\/(?:records|\d{4}))\.bin$/;
function streamed(url) {
  return blocks.test(url.pathname) || url.pathname.includes('/models/') ||
    /\.(?:mp4|wasm(?:-[\w-]+\.bin)?|onnx|pmtiles|parquet|tiff?)$/i.test(url.pathname);
}

async function store(cache, key, response) {
  if (!cache || response.status !== 200) return;
  try { await cache.put(key, response); } catch { /* quota and private mode */ }
}

async function serve(event, req, name, first, range) {
  const cache = await caches.open(name).catch(() => null);
  const lookup = range ? new URL(req.url) : null;
  if (lookup) lookup.searchParams.set('__fireline_range', range);
  const address = lookup ? lookup.href : req;
  const hit = async () => {
    const saved = await cache?.match(address, { ignoreSearch: req.mode === 'navigate' }).catch(() => null);
    return saved && range ? new Response(saved.body, {status:206, headers:saved.headers}) : saved;
  };
  if (first) {
    const saved = await hit();
    if (saved) return saved;
  }
  try {
    const res = await fetch(req);
    // Clients still check response length, digest and content. A 206 cannot
    // be put in CacheStorage directly. Never associate it with the whole URL.
    if (range && res.status === 206 && res.headers.get('content-range')?.startsWith(range.replace('=', ' ') + '/')) {
      const part = new Response(res.clone().body, {headers:res.headers});
      event.waitUntil(store(cache, address, part));
    } else if (!range && res.status === 200) {
      event.waitUntil(store(cache, address, res.clone()));
    }
    return res;
  } catch (err) {
    if (!req.signal.aborted && !first) {
      const saved = await hit();
      if (saved) return saved;
    }
    throw err;
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const tile = TILE_HOSTS.includes(url.hostname);
  if ((!tile && !isAppResource(url)) || url.searchParams.has('__fireline_range')) return;
  const range = req.headers.get('range');
  if (range || streamed(url)) {
    if (blocks.test(url.pathname) && /^bytes=\d+-\d+$/.test(range || '')) e.respondWith(serve(e, req, APP, false, range));
    return;
  }
  e.respondWith(serve(e, req, tile ? TILES : APP, tile || url.pathname.includes('/assets/')));
});

// The first visit is not controlled yet: the page sends what it already loaded so it is cached too.
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'warm') return;
  e.waitUntil(Promise.all([...new Set(e.data.urls || [])].map(async (u) => {
    try {
      const url = new URL(u);
      if (streamed(url) || url.searchParams.has('__fireline_range')) return;
      const tile = TILE_HOSTS.includes(url.hostname);
      if (!tile && !isAppResource(url)) return;
      const cache = await caches.open(tile ? TILES : APP);
      if (await cache.match(u)) return;
      const res = await fetch(u, { mode: 'cors', credentials: 'omit' });
      await store(cache, u, res);
    } catch { /* best effort */ }
  })));
});
