import { useStore, type ModeTab, type PanelTab } from './store';
import { sceneRef } from '../scene/SceneView';
import type { SceneLayers } from '../scene/FireScene';

/**
 * The view lives in the URL, so a link reopens exactly what you were looking at:
 *   ?incident=<id>&t=<seconds since start>&mode=drones&panel=evidence&view=2d&ev=<event>&unit=<unit>
 *   &cmp=<before s>&sev=0.85&iso=1&ems=0&sun=0&ter=0&exag=1&burn=0.5&img=0.8&act=0.5&chg=0.8&scn=1&gt=1&sat=1&cam=x,y,z,tx,ty,tz
 * Mode/panel changes push a history entry (Back works); everything else replaces the current one.
 */
const MODES: ModeTab[] = ['incident', 'drones', 'resources'];
const PANEL_IN: Record<string, PanelTab> = { layers: 'layers', analysis: 'analysis', evidence: 'evidence', about: 'notes' };
const PANEL_OUT: Record<PanelTab, string> = { layers: 'layers', analysis: 'analysis', evidence: 'evidence', notes: 'about' };
const DEFAULT_EXAG = 1.8;

interface UrlView {
  t?: number; mode?: ModeTab; panel?: PanelTab; view?: '2d' | '3d';
  ev?: string; unit?: string;
  scn?: boolean; gt?: boolean; sat?: boolean;
  cmp?: number; sev?: number; iso?: boolean; ems?: boolean; sun?: boolean; ter?: boolean;
  hs?: boolean; per?: boolean; tr?: boolean; smk?: boolean; fp?: boolean; pth?: boolean;
  exag?: number;
  burn?: number; img?: number; act?: number; chg?: number;
  cam?: number[];
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const numParam = (q: URLSearchParams, k: string, min: number, max: number) => {
  const raw = q.get(k);
  if (raw == null || raw === '') return undefined;
  const n = parseFloat(raw);
  return isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined;
};
const boolParam = (q: URLSearchParams, k: string) => {
  const raw = q.get(k);
  if (raw === '1') return true;
  if (raw === '0') return false;
  return undefined;
};
const fmt2 = (n: number) => String(Math.round(n * 100) / 100);

function defaultLayers(regional: boolean): SceneLayers {
  return {
    terrain: true, imagery: regional ? 0.6 : 0.18, burned: 0.95, active: 1, change: 0.6,
    hotspots: true, groundTruth: false, perimeter: true, footprint: !regional, path: !regional,
    projection: false, trees: true, smoke: true, severity: 0, isochrones: false, ems: true,
    realSun: true, satellite: false,
  };
}

export function readUrl(search = location.search): UrlView {
  const q = new URLSearchParams(search), out: UrlView = {};
  const t = parseFloat(q.get('t') ?? ''); if (isFinite(t)) out.t = t;
  const m = q.get('mode') as ModeTab | null; if (m && MODES.includes(m)) out.mode = m;
  const p = PANEL_IN[q.get('panel') ?? '']; if (p) out.panel = p;
  if (q.get('view') === '2d') out.view = '2d';
  if (q.get('ev')) out.ev = q.get('ev')!;
  if (q.get('unit')) out.unit = q.get('unit')!;
  if (q.get('scn') === '1') out.scn = true;
  if (q.get('gt') === '1') out.gt = true;
  if (q.get('sat') === '1') out.sat = true;
  const cmp = parseFloat(q.get('cmp') ?? ''); if (isFinite(cmp)) out.cmp = cmp;
  out.sev = numParam(q, 'sev', 0, 1);
  if (q.get('iso') === '1') out.iso = true;
  out.ems = boolParam(q, 'ems');
  out.sun = boolParam(q, 'sun');
  out.ter = boolParam(q, 'ter');
  out.hs = boolParam(q, 'hs');
  out.per = boolParam(q, 'per');
  out.tr = boolParam(q, 'tr');
  out.smk = boolParam(q, 'smk');
  out.fp = boolParam(q, 'fp');
  out.pth = boolParam(q, 'pth');
  out.exag = numParam(q, 'exag', 0.5, 5);
  out.burn = numParam(q, 'burn', 0, 1);
  out.img = numParam(q, 'img', 0, 1);
  out.act = numParam(q, 'act', 0, 1);
  out.chg = numParam(q, 'chg', 0, 1);
  const cam = (q.get('cam') ?? '').split(',').map(Number); if (cam.length === 6 && cam.every(isFinite)) out.cam = cam;
  return out;
}

let pendingCam: number[] | null = null;
function apply(v: UrlView, animate = false) {
  const s = useStore.getState();
  const regional = s.incident?.scale === 'regional';
  const hasGT = s.features.some((f) => f.properties.classification === 'ground_truth_burned');
  const hasSat = !!s.incident?.satellite?.passes.length;
  const defs = defaultLayers(regional);
  const layers: SceneLayers = {
    ...defs,
    terrain: v.ter ?? defs.terrain,
    imagery: v.img != null ? clamp01(v.img) : defs.imagery,
    burned: v.burn != null ? clamp01(v.burn) : defs.burned,
    active: v.act != null ? clamp01(v.act) : defs.active,
    change: v.chg != null ? clamp01(v.chg) : defs.change,
    hotspots: v.hs ?? defs.hotspots,
    groundTruth: Boolean(v.gt) && hasGT,
    perimeter: v.per ?? defs.perimeter,
    footprint: v.fp ?? defs.footprint,
    path: v.pth ?? defs.path,
    projection: Boolean(v.scn),
    trees: v.tr ?? defs.trees,
    smoke: v.smk ?? defs.smoke,
    severity: regional && v.sev != null ? clamp01(v.sev) : defs.severity,
    isochrones: regional && Boolean(v.iso),
    ems: v.ems ?? defs.ems,
    realSun: v.sun ?? defs.realSun,
    satellite: regional && Boolean(v.sat) && hasSat,
  };
  const compare = v.cmp != null
    ? { on: true, before: Math.min(s.t1, Math.max(s.t0, s.t0 + v.cmp * 1000)) }
    : { on: false, before: null };
  s.set({
    mode: v.mode ?? 'incident', panel: v.panel ?? 'layers', view: v.view ?? '3d',
    selectedEventId: v.ev && s.events.some((e) => e.event_id === v.ev) ? v.ev : null,
    selectedUnitId: v.unit ?? null, feedOpen: (v.mode ?? 'incident') === 'drones', follow: null,
    layers, compare, exaggeration: v.exag ?? DEFAULT_EXAG,
  });
  if (v.t != null) s.setTime(s.t0 + v.t * 1000);
  if (v.cam) { if (sceneRef.current && !s.loadMsg) sceneRef.current.setCameraState(v.cam, animate ? 900 : 0); else pendingCam = v.cam; }
}

export function buildUrl(): string {
  const s = useStore.getState(), cur = new URLSearchParams(location.search), q = new URLSearchParams();
  const regional = s.incident?.scale === 'regional';
  const defs = defaultLayers(regional);
  for (const k of ['incident', 'nointro', 'lang']) if (cur.has(k)) q.set(k, cur.get(k)!);
  q.set('t', String(Math.round((s.time - s.t0) / 100) / 10));
  if (s.mode !== 'incident') q.set('mode', s.mode);
  if (s.panel !== 'layers' && s.mode === 'incident') q.set('panel', PANEL_OUT[s.panel]);
  if (s.view === '2d') q.set('view', '2d');
  if (s.selectedEventId) q.set('ev', s.selectedEventId);
  if (s.selectedUnitId) q.set('unit', s.selectedUnitId);
  if (s.compare.on && s.compare.before != null) q.set('cmp', String(Math.round((s.compare.before - s.t0) / 100) / 10));
  if (Math.abs(s.exaggeration - DEFAULT_EXAG) > 0.01) q.set('exag', fmt2(s.exaggeration));
  if (s.layers.projection) q.set('scn', '1');
  if (s.layers.groundTruth) q.set('gt', '1');
  if (s.layers.satellite) q.set('sat', '1');
  if (regional && s.layers.severity > 0.005) q.set('sev', fmt2(s.layers.severity));
  if (regional && s.layers.isochrones) q.set('iso', '1');
  if (regional && s.layers.ems !== defs.ems) q.set('ems', s.layers.ems ? '1' : '0');
  if (s.layers.realSun !== defs.realSun) q.set('sun', s.layers.realSun ? '1' : '0');
  if (s.layers.terrain !== defs.terrain) q.set('ter', s.layers.terrain ? '1' : '0');
  if (s.layers.hotspots !== defs.hotspots) q.set('hs', s.layers.hotspots ? '1' : '0');
  if (s.layers.perimeter !== defs.perimeter) q.set('per', s.layers.perimeter ? '1' : '0');
  if (s.layers.trees !== defs.trees) q.set('tr', s.layers.trees ? '1' : '0');
  if (s.layers.smoke !== defs.smoke) q.set('smk', s.layers.smoke ? '1' : '0');
  if (!regional && s.layers.footprint !== defs.footprint) q.set('fp', s.layers.footprint ? '1' : '0');
  if (!regional && s.layers.path !== defs.path) q.set('pth', s.layers.path ? '1' : '0');
  if (Math.abs(s.layers.burned - defs.burned) > 0.005) q.set('burn', fmt2(s.layers.burned));
  if (Math.abs(s.layers.imagery - defs.imagery) > 0.005) q.set('img', fmt2(s.layers.imagery));
  if (Math.abs(s.layers.active - defs.active) > 0.005) q.set('act', fmt2(s.layers.active));
  if (Math.abs(s.layers.change - defs.change) > 0.005) q.set('chg', fmt2(s.layers.change));
  const cam = sceneRef.current && !s.loadMsg ? sceneRef.current.cameraState() : null;
  if (cam) q.set('cam', cam.map((v) => Math.round(v)).join(','));
  return `${location.pathname}?${q.toString().replace(/%2C/g, ',').replace(/(^|&)nointro=(?=&|$)/, '$1nointro')}`;
}

/** Apply the URL once the incident is loaded, then keep it in sync with the view. */
export function startUrlSync() {
  apply(readUrl());
  let timer = 0, lastNav = navKey();
  function navKey() { const s = useStore.getState(); return `${s.mode}|${s.panel}`; }
  const write = () => {
    const s = useStore.getState();
    if (s.presenting) return;
    const url = buildUrl(), nav = navKey();
    if (url === location.pathname + location.search) return;
    if (nav !== lastNav) history.pushState(null, '', url); else history.replaceState(null, '', url);
    lastNav = nav;
  };
  const unsub = useStore.subscribe((st, prev) => {
    if (pendingCam && !st.loadMsg && sceneRef.current) { sceneRef.current.setCameraState(pendingCam, 0); pendingCam = null; }
    if (st.time === prev.time && st.cam === prev.cam && st.mode === prev.mode && st.panel === prev.panel && st.view === prev.view
      && st.selectedEventId === prev.selectedEventId && st.selectedUnitId === prev.selectedUnitId
      && st.layers === prev.layers && st.compare === prev.compare && st.exaggeration === prev.exaggeration
      && st.presenting === prev.presenting) return;
    clearTimeout(timer);
    timer = window.setTimeout(write, st.mode !== prev.mode || st.panel !== prev.panel ? 0 : 400);
  });
  const pop = () => { apply(readUrl(), true); lastNav = navKey(); };
  window.addEventListener('popstate', pop);
  return () => { unsub(); window.removeEventListener('popstate', pop); clearTimeout(timer); };
}
