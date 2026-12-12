import { api } from '../api/client';
import { useStore, type EventReviewStatus } from './store';
import { startUrlSync } from './url';
import { defaultSpeed, isRegional } from '../lib/incident';
import { setMultiDay } from '../lib/format';

function readReviews(incidentId: string): Record<string, EventReviewStatus> {
  try {
    const raw = JSON.parse(localStorage.getItem(`fs-review-${incidentId}`) ?? '{}');
    if (!raw || typeof raw !== 'object') return {};
    const out: Record<string, EventReviewStatus> = {};
    for (const [k, v] of Object.entries(raw)) if (v === 'confirmed' || v === 'dismissed') out[k] = v;
    return out;
  } catch {
    return {};
  }
}

export async function loadAll() {
  const set = useStore.getState().set;
  try {
    set({ loadMsg: 'Fetching incident' });
    const [incident, sources, timeline, obs] = await Promise.all([api.incident(), api.sources(), api.timeline(), api.observations()]);
    const events = sources[0] ? (await api.events().catch(() => ({ events: timeline.events }))).events : timeline.events;
    const t0 = Date.parse(timeline.start), t1 = Date.parse(timeline.end);
    // open on an instant where the front is clearly active
    // (a regional fire opens on its most intense satellite pass, mid-growth, when the whole front is alight)
    const first = (isRegional(incident) ? events.find((e) => e.event_type === 'intensity_change' && e.severity === 'alert') : undefined)
      ?? events.find((e) => e.event_type === 'visible_fire_expansion' && e.severity === 'alert') ?? events.find((e) => e.severity === 'alert') ?? events[0];
    const regional = isRegional(incident);
    setMultiDay(t1 - t0 > 36 * 3600000);
    set({
      incident, sources, timeline, features: obs.features, hotspots: obs.hotspots ?? [], speed: defaultSpeed(incident),
      // a regional fire has no drone footprint, event track, trees or ground-truth masks to show
      ...(regional ? { layers: { ...useStore.getState().layers, imagery: 0.6, path: false, footprint: false, groundTruth: false } } : {}),
      events: [...events].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)),
      eventReviews: readReviews(incident.id),
      t0, t1, time: first ? Math.min(t1, Date.parse(first.timestamp) + (regional ? 3600000 : 20000)) : t0 + (t1 - t0) * 0.35,
      selectedSourceId: sources[0]?.id ?? null, loaded: true, loadMsg: 'Loading terrain',
    });
    startUrlSync();   // ?t=&mode=&cam=… → view, and keep the address bar in sync from now on
  } catch (e) {
    set({ loadError: e instanceof Error ? e.message : String(e) });
  }
  api.weather().then((weather) => set({ weather })).catch(() => set({ weather: null }));
  api.manifest().then((manifest) => set({ manifest })).catch(() => set({ manifest: null }));
  api.incidents().then((incidents) => set({ incidents })).catch(() => set({ incidents: [] }));
}
