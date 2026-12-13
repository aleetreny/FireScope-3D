import { sceneCredits } from '../lib/portugal';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SpreadWindCard } from './SpreadWindCard';
import { useShallow } from 'zustand/react/shallow';
import { useStore, type PanelTab, qt } from '../state/store';
import type { SceneLayers } from '../scene/FireScene';
import { fmtArea, fmtClock, fmtDayClock, fmtNum, fmtWhen } from '../lib/format';
import { Icon } from './Icon';
import { AgentPanel, EvidencePanel } from './AgentPanels';
import { DronePanel } from './DronePanel';
import { ResourcesPanel } from './ResourcesPanel';

type LayerRow = { id: keyof SceneLayers; label: string; sw: string; kind: 'toggle' | 'opacity'; prov?: string; def?: number };
const LAYERS: LayerRow[] = [
  { id: 'terrain', label: 'Terrain (3D DEM)', sw: 'linear-gradient(135deg,#7d8a5c,#c8a777 60%,#e6d2ad)', kind: 'toggle', prov: 'external' },
  { id: 'imagery', label: 'Aerial Imagery', sw: 'linear-gradient(135deg,#6f7a62,#a59c84 50%,#5b6650)', kind: 'opacity', prov: 'external', def: 0.18 },
  { id: 'burned', label: 'Burned Area', sw: 'linear-gradient(135deg,#2a1e1c,#5a3a34 60%,#a24a35)', kind: 'opacity', prov: 'model', def: 0.95 },
  { id: 'active', label: 'Active Fire', sw: 'radial-gradient(circle at 40% 40%,#ffe08a,#ff7a1a 45%,#c0290f)', kind: 'opacity', prov: 'model', def: 1 },
  { id: 'change', label: 'Recent Change', sw: 'linear-gradient(135deg,#f0a35a,#d9542a)', kind: 'opacity', prov: 'derived', def: 0.6 },
  { id: 'hotspots', label: 'Flame Hotspots', sw: 'radial-gradient(circle,#ffd27a 25%,#ff7a2a 45%,#f3ece2 50%)', kind: 'toggle', prov: 'model' },
  { id: 'smoke', label: 'Smoke', sw: 'linear-gradient(135deg,#b7b2ac,#7d7873)', kind: 'toggle' },
  { id: 'footprint', label: 'Drone Footprint', sw: 'linear-gradient(135deg,#efeae2,#c9c1b4)', kind: 'toggle', prov: 'derived' },
  { id: 'path', label: 'Event Track', sw: 'linear-gradient(90deg,#f2b33d 0 45%,#fff 45% 55%,#f2b33d 55%)', kind: 'toggle', prov: 'model' },
  { id: 'perimeter', label: 'Burn Cell (KML)', sw: 'repeating-linear-gradient(90deg,#fff 0 4px,#8b8379 4px 7px)', kind: 'toggle', prov: 'external' },
  { id: 'groundTruth', label: 'Ground Truth', sw: 'linear-gradient(135deg,#bfe6fb,#40c8ff)', kind: 'toggle', prov: 'ground_truth' },
  { id: 'trees', label: 'Vegetation', sw: 'radial-gradient(circle,#2f4a2a 35%,#e6d8bd 40%)', kind: 'toggle', prov: 'derived' },
  { id: 'projection', label: 'Fire Scenario (sim)', sw: 'repeating-linear-gradient(45deg,#c7a7f7 0 3px,#f3ecfd 3px 6px)', kind: 'toggle', prov: 'demo_parameter' },
];

/** A days-long wildfire reconstructed from satellites: no drone, no burn cell, no ground-truth masks. */
const REGIONAL_LAYERS: LayerRow[] = [
  { id: 'terrain', label: 'Terrain (3D DEM)', sw: 'linear-gradient(135deg,#7d8a5c,#c8a777 60%,#e6d2ad)', kind: 'toggle', prov: 'external' },
  { id: 'imagery', label: 'Aerial Imagery', sw: 'linear-gradient(135deg,#6f7a62,#a59c84 50%,#5b6650)', kind: 'opacity', prov: 'external', def: 0.6 },
  { id: 'satellite', label: 'Sentinel-2 on the Day', sw: 'linear-gradient(135deg,#d9dde2,#8a8f7a 45%,#3b2f2a)', kind: 'toggle', prov: 'external' },
  { id: 'burned', label: 'Burned Area', sw: 'linear-gradient(135deg,#2a1e1c,#5a3a34 60%,#a24a35)', kind: 'opacity', prov: 'derived', def: 0.95 },
  { id: 'active', label: 'Active Front (3 h)', sw: 'radial-gradient(circle at 40% 40%,#ffe08a,#ff7a1a 45%,#c0290f)', kind: 'opacity', prov: 'derived', def: 1 },
  { id: 'severity', label: 'Burn Severity', sw: 'linear-gradient(90deg,#f5db6b,#f39a38 35%,#d13d1f 65%,#6b0d1f)', kind: 'opacity', prov: 'derived', def: 0.85 },
  { id: 'hotspots', label: 'Satellite Detections', sw: 'radial-gradient(circle,#ffd27a 25%,#ff7a2a 45%,#f3ece2 50%)', kind: 'toggle', prov: 'external' },
  { id: 'ems', label: 'EMS Perimeter (dated)', sw: 'linear-gradient(135deg,#d9f3ff,#78dcff)', kind: 'toggle', prov: 'external' },
  { id: 'perimeter', label: 'Final Burnt Area', sw: 'repeating-linear-gradient(90deg,#fff 0 4px,#8b8379 4px 7px)', kind: 'toggle', prov: 'external' },
  { id: 'isochrones', label: 'Daily Isochrones', sw: 'repeating-linear-gradient(90deg,#3a2a24 0 5px,#ff9a5a 5px 7px)', kind: 'toggle', prov: 'derived' },
  { id: 'change', label: 'Change vs Before', sw: 'linear-gradient(135deg,#f0a35a,#d9542a)', kind: 'opacity', prov: 'derived', def: 0.6 },
  { id: 'trees', label: 'Vegetation', sw: 'radial-gradient(circle,#2f4a2a 35%,#e6d8bd 40%)', kind: 'toggle', prov: 'external' },
  { id: 'projection', label: 'Spread Scenario (hindcast)', sw: 'repeating-linear-gradient(45deg,#a78bfa 0 3px,#f3ecfd 3px 6px)', kind: 'toggle', prov: 'model' },
  { id: 'smoke', label: 'Smoke', sw: 'linear-gradient(135deg,#b7b2ac,#7d7873)', kind: 'toggle' },
];

export function RightPanel() {
  const { mode, panel, set } = useStore(useShallow((s) => ({ mode: s.mode, panel: s.panel, set: s.set })));
  if (mode === 'drones') return <aside className="right"><DronePanel /></aside>;
  if (mode === 'resources') return <aside className="right"><ResourcesPanel /></aside>;
  const tab = (id: PanelTab, label: string) => <button className={panel === id ? 'on' : ''} onClick={() => set({ panel: id })}>{label}</button>;
  return (
    <aside className="right">
      <div className="tabs">{tab('layers', 'Layers')}{tab('analysis', 'Analysis')}{tab('evidence', 'Evidence')}{tab('notes', 'About')}</div>
      {panel === 'layers' && <LayersTab />}
      {panel === 'analysis' && <AgentPanel />}
      {panel === 'evidence' && <EvidencePanel />}
      {panel === 'notes' && <div className="scroll"><NotesSection /></div>}
    </aside>
  );
}

/** Layers tab: fixed cards, then the spread-vs-wind card in exactly the space that is left (never a scrollbar). */
function LayersTab() {
  const col = useRef<HTMLDivElement>(null);
  const [free, setFree] = useState(0);
  const extra = useRef(0);   // px added to each layer row when the leftover is too small for the card
  useLayoutEffect(() => {
    const el = col.current!;
    const measure = () => {
      const cs = getComputedStyle(el), gap = parseFloat(cs.rowGap) || 0;
      const kids = [...el.children].filter((k) => !k.classList.contains('spread-card')) as HTMLElement[];
      const used = kids.reduce((a, k) => a + k.offsetHeight, 0) + gap * kids.length + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const rows = el.querySelectorAll('.layer').length || 1;
      const f = Math.floor(el.clientHeight - used) + extra.current * rows;   // space as if rows had no extra
      const ex = f >= 56 ? 0 : Math.max(0, Math.min(6, Math.floor(((f + gap) / rows) * 100) / 100));
      if (Math.abs(ex - extra.current) > 0.01) { extra.current = ex; el.style.setProperty('--layer-extra', `${ex}px`); }
      setFree(f >= 56 ? f : 0);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const k of el.children) if (!k.classList.contains('spread-card')) ro.observe(k);
    measure();
    return () => ro.disconnect();
  }, []);
  return <div className="scroll fit" ref={col}><LayersSection /><IncidentOverview /><WeatherCard />{free >= 56 && <SpreadWindCard height={free} />}</div>;
}

export function LayersSection() {
  const { layers, setLayer, set, compare, features, regional } = useStore(useShallow((s) => ({ layers: s.layers, setLayer: s.setLayer, set: s.set, compare: s.compare, features: s.features, regional: s.incident?.scale === 'regional' })));
  const hasGT = features.some((f) => f.properties.classification === 'ground_truth_burned');
  const hasSat = useStore((st) => !!st.incident?.satellite?.passes.length);
  return (
    <div className="section" style={{ paddingTop: 8 }}>
      {(regional ? REGIONAL_LAYERS.filter((l) => l.id !== 'satellite' || hasSat) : LAYERS).map((l) => {
        const v = layers[l.id];
        const rawOn = typeof v === 'boolean' ? v : (v as number) > 0.001;
        const unavailable = l.id === 'groundTruth' && !hasGT;
        const needsCompare = regional && l.id === 'change' && !compare.on;
        const on = rawOn && !unavailable && !needsCompare;
        const displayVal = needsCompare ? 0 : (v as number);
        const tip = unavailable
          ? 'Not provided by the current data source'
          : needsCompare
            ? 'Highlights ground burned since the Before time (turns on Compare before / current)'
            : undefined;
        const toggleLayer = (checked: boolean) => {
          if (unavailable) return;
          if (regional && l.id === 'change') {
            if (checked) {
              const s = useStore.getState();
              const nextVal = (s.layers.change > 0.001 ? s.layers.change : (l.def ?? 0.6));
              set({
                compare: s.compare.on && s.compare.before != null ? s.compare : { on: true, before: Math.max(s.t0, s.time - 86400000) },
                layers: { ...s.layers, change: nextVal },
              });
            } else {
              setLayer('change', 0);
            }
            return;
          }
          setLayer(l.id, (l.kind === 'opacity' ? (checked ? (l.def ?? 1) : 0) : checked) as never);
        };
        const slideLayer = (nv: number) => {
          if (regional && l.id === 'change' && !compare.on && nv > 0) {
            const s = useStore.getState();
            set({
              compare: { on: true, before: Math.max(s.t0, s.time - 86400000) },
              layers: { ...s.layers, change: nv },
            });
            return;
          }
          setLayer(l.id, nv as never);
        };
        return (
          <div key={l.id} className={'layer' + (l.kind === 'toggle' ? ' toggle' : '') + (on ? '' : ' off')} title={tip}>
            <input type="checkbox" className="cb" aria-label={`Show ${l.label}`} checked={on} disabled={unavailable} onChange={(e) => toggleLayer(e.target.checked)} />
            <div className="sw" style={{ background: l.sw }} />
            <span>{l.label}</span>
            {l.kind === 'opacity'
              ? <input type="range" className="rng" aria-label={`${l.label} opacity`} aria-valuetext={needsCompare ? 'off' : `${Math.round(displayVal * 100)}%`} min={0} max={1} step={0.01} value={displayVal} onChange={(e) => slideLayer(+e.target.value)} />
              : null}
            <span className="pct">{l.kind === 'opacity' ? (needsCompare ? 'off' : `${Math.round(displayVal * 100)}%`) : unavailable ? 'n/a' : ''}</span>
          </div>
        );
      })}
    </div>
  );
}

export function IncidentOverview() {
  const { incident, t0, t1, timeline, events, eventReviews } = useStore(useShallow((s) => ({ incident: s.incident, t0: s.t0, t1: s.t1, timeline: s.timeline, events: s.events, eventReviews: s.eventReviews })));
  const last = timeline?.frames[timeline.frames.length - 1];
  const total = fmtArea(last?.burned_area_m2.value);
  const sum = incident?.summary;
  const pending = events.filter((e) => e.review_required && !eventReviews[e.event_id]).length;
  return (
    <div className="section">
      <div className="section-h">Incident Overview</div>
      <dl className="kv">
        <dt>Incident</dt><dd>{incident?.name}</dd>
        <dt className="opt">Incident ID</dt><dd className="mono opt" style={{ fontSize: 11.5 }}>{incident?.id}</dd>
        <dt>Location</dt><dd>{incident?.location}</dd>
        <dt>Type</dt><dd>{incident?.kind === 'prescribed_burn' ? 'Prescribed burn' : 'Wildfire'}</dd>
        {sum ? (
          <>
            <dt>First detection</dt><dd>{fmtWhen(Date.parse(sum.first_detection))} UTC</dd>
            <dt>Growth ended</dt><dd>{fmtWhen(Date.parse(sum.growth_below_50ha_day))} UTC</dd>
            <dt>Burned</dt><dd>{fmtNum(sum.burned_ha)} ha<span className="prov external">EMS</span></dd>
            <dt>High severity</dt><dd>{Math.round(sum.high_severity_share * 100)}% of the scar<span className="prov derived">dNBR</span></dd>
          </>
        ) : (
          <>
            <dt>First obs.</dt><dd>{t0 ? fmtDayClock(t0) : '—'} UTC</dd>
            <dt>Last obs.</dt><dd>{t1 ? fmtDayClock(t1) : '—'} UTC</dd>
            <dt>Burned (view)</dt><dd>{total.v} {total.u}{last && <span className={'prov ' + last.burned_area_m2.provenance}>{last.burned_area_m2.provenance}</span>}</dd>
          </>
        )}
        <dt>Events</dt><dd>{events.length} detected · {pending} to review</dd>
      </dl>
    </div>
  );
}

const PROV_LABEL: Record<string, string> = { real: 'real', model: 'model', derived: 'derived', external: 'external', simulated: 'sim' };
export function NotesSection() {
  const {ortho,archive}=useStore(s=>s.mapStatus);
  const { manifest, incident, exaggeration, terrain } = useStore(useShallow((s) => ({ manifest: s.manifest, incident: s.incident, exaggeration: s.exaggeration, terrain: s.layers.terrain })));
  const [note, setNote] = useState(() => { try { return localStorage.getItem('fs-notes') ?? ''; } catch { return ''; } });
  return (
    <>
      <div className="section">
        <div className="section-h">How this works</div>
        {!manifest && <div className="muted">Loading…</div>}
        {manifest?.methods.map((m) => (
          <div className="integr" key={m.id}>
            <span>{m.name}</span>
            <span className={'prov ' + (m.provenance === 'simulated' ? 'demo_parameter' : m.provenance)}>{PROV_LABEL[m.provenance]}</span>
            <span className="s">{m.detail}</span>
          </div>
        ))}
        <a className="methods-link" href="./methods.html" target="_blank" rel="noopener">Methods and sources, in full →</a>
        <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>{`Everything runs in your browser from a precomputed data package${manifest ? ` (packaged ${manifest.packaged.slice(0, 10)})` : ''}. No server, no keys.`}</div>
      </div>
      <div className="section">
        <div className="section-h">Limits</div>
        <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--ink-2)' }}>
          {incident?.scale === 'regional' ? <>
            <p style={{ margin: '0 0 6px' }}><b>Interpolated timing:</b> satellites pass about six times a day; the hours in between are filled in, and the first detection is not the ignition.</p>
            <p style={{ margin: '0 0 6px' }}><b>In-sample reconstruction.</b> the method was tuned on the same EMS perimeters it is scored against.</p>
            <p style={{ margin: '0 0 6px' }}><b>No people or houses:</b> the app describes the fire, not the emergency; the fleet around it is an exercise.</p>
          </> : <>
            <p style={{ margin: '0 0 6px' }}><b>No temperatures:</b> the camera is RGB only, so hotspots are visible-flame locations and IR* is a false-colour look.</p>
            <p style={{ margin: '0 0 6px' }}><b>Approximate positions:</b> georeferencing uses a pinhole camera and the elevation model; its error in metres could not be measured with this footage.</p>
            <p style={{ margin: '0 0 6px' }}><b>Only the camera's view:</b> burned area is what the drone saw, a small part of the planned burn cell.</p>
          </>}
          <p style={{ margin: 0 }}><b>Stylized:</b> trees and smoke are drawn for readability, and the terrain uses {terrain ? `${exaggeration}× vertical exaggeration` : 'a flat surface (3D DEM off)'}.</p>
        </div>
      </div>
      <div className="section">
        <div className="section-h">History</div>
        <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--ink-2)' }}>Built in a day at the VAST Builders Challenge (17 Oct 2026), where clip descriptions and video search ran live on NVIDIA Cosmos on the event cluster. Those outputs were not kept and are not reproduced here: this public version shows only what can be recomputed from the open data.</div>
      </div>
      <div className="section">
        <div className="section-h">Analyst Notes</div>
        <textarea aria-label="Analyst notes" value={note} onChange={(e) => { setNote(e.target.value); try { localStorage.setItem('fs-notes', e.target.value); } catch { /* ignore */ } }} placeholder="Notes stay in this browser…" style={{ width: '100%', minHeight: 90, border: '1px solid var(--line)', borderRadius: 6, padding: 8, background: '#fff', resize: 'vertical', fontSize: 12.5 }} />
      </div>
      <div className="section"><div className="section-h">Attribution</div>{sceneCredits(manifest?.attribution ?? incident?.attribution,ortho,archive).map((a) => <div key={a} className="muted" style={{ fontSize: 11.5 }}>{a}</div>)}</div>
    </>
  );
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export function WeatherCard() {
  const { weather, time } = useStore(useShallow((s) => ({ weather: s.weather, time: qt(s.time, 10000) })));
  const at = useMemo(() => {
    const h = weather?.hourly ?? [];
    return h.length ? h.reduce((a, b) => (Math.abs(Date.parse(b.timestamp) - time) < Math.abs(Date.parse(a.timestamp) - time) ? b : a)) : null;
  }, [weather, time]);
  const dir = at?.wind_dir_deg != null ? COMPASS[Math.round(at.wind_dir_deg / 22.5) % 16] : null;
  return (
    <div className="section">
      <div className="section-h"><span>Weather <small>(ERA5 · {at ? fmtClock(Date.parse(at.timestamp), false) + ' UTC' : 'n/a'})</small></span><span className="prov external">external</span></div>
      <div className="metrics">
        <div className="metric"><span className="ic"><Icon name="smoke" /></span><span className="lab">Wind</span><span className="val">{fmtNum(at?.wind_kmh, 1)} <small>km/h</small></span><span className="sub" title="Direction the wind blows from">{dir ? `from ${dir} ${Math.round(at!.wind_dir_deg!)}°` : '—'}</span></div>
        <div className="metric"><span className="ic"><Icon name="flame" color="#d2402a" /></span><span className="lab">Temp</span><span className="val">{fmtNum(at?.temp_c, 1)} <small>°C</small></span></div>
        <div className="metric"><span className="ic"><Icon name="target" /></span><span className="lab">RH</span><span className="val">{fmtNum(at?.rh_pct)} <small>%</small></span></div>
        <div className="metric"><span className="ic"><Icon name="delta" /></span><span className="lab">Gusts</span><span className="val">{fmtNum(at?.gust_kmh, 1)} <small>km/h</small></span></div>
        <div className="metric"><span className="ic"><Icon name="db" /></span><span className="lab">Soil moist.</span><span className="val">{at?.soil_moisture_m3m3 != null ? fmtNum(at.soil_moisture_m3m3 * 100) : '—'} <small>%vol</small></span><span className="sub">0–7 cm</span></div>
        <div className="metric"><span className="ic"><Icon name="area" /></span><span className="lab">VPD</span><span className="val">{fmtNum(at?.vpd_kpa, 2)} <small>kPa</small></span></div>
      </div>
      <div className="muted wx-note" style={{ fontSize: 10.5, marginTop: 8 }}>{weather?.source ? `${weather.source} · ${weather.grid}. Reanalysis, not an on-site sensor.` : 'No weather source connected.'}</div>
    </div>
  );
}
