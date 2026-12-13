import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { clearLocalVideo, useStore, type ModeTab, type PanelTab } from '../state/store';
import { buildUrl } from '../state/url';
import { sceneRef } from '../scene/SceneView';
import { useDismiss } from '../lib/ui';
import { pickVideoFile } from '../ai/localVideo';
import { Icon, Logo } from './Icon';
import { TimelineBar, ChartsRow, KeyEvents, AirOpsLog } from './Timeline';
import { IncidentOverview, LayersSection, NotesSection, WeatherCard } from './RightPanel';
import { AgentPanel, EvidencePanel } from './AgentPanels';
import { DronePanel } from './DronePanel';
import { ResourcesPanel } from './ResourcesPanel';
import { SpreadWindCard } from './SpreadWindCard';
import { toggleFullscreen } from './MapOverlays';
import { L, T, atlasHref, recordHref, replayKind, tr } from './replayText';

/* -------------------------------------------------------------------------------------------- top bar */

const sheetOpeners = new Set<(tabId: string) => void>();
const openPhoneTab = (tabId: string) => { sheetOpeners.forEach((fn) => fn(tabId)); };

export function PhoneBar() {
  const { mode, set, sources } = useStore(useShallow((s) => ({ mode: s.mode, set: s.set, sources: s.sources })));
  const [open, setOpen] = useState(false);
  const tab = (id: ModeTab, icon: string, label: string, sim?: boolean) => (
    <button className={mode === id ? 'on' : ''} aria-pressed={mode === id} aria-label={label} title={label + (sim ? ' (SIM)' : '')} {...tr}
      onClick={() => { clearLocalVideo(); set({ mode: id, feedOpen: id === 'drones', follow: null, selectedUnitId: null }); }}>
      <Icon name={icon} size={15} /><span className="pl">{label}</span>{sim ? <span className="sim-tag">SIM</span> : null}
    </button>
  );
  return (
    <header className="topbar phone-bar">
      <a href={atlasHref} className="brand" title={L('Back to the atlas', 'Volver al atlas', 'Voltar ao atlas')} {...tr}>← <Logo /><span className="pl">{L('Atlas', 'Atlas', 'Atlas')}</span></a>
      <div className="seg">
        {tab('incident', 'map', L('Incident', 'Incendio', 'Incêndio'))}
        {tab('drones', 'drone', 'Drones', !sources.length)}
        {tab('resources', 'layers', L('Resources', 'Medios', 'Meios'), true)}
      </div>
      <button className="pb-menu" aria-label={L('Menu', 'Menú', 'Menu')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} {...tr}><Icon name="menu" size={18} />{' ' + L('Menu', 'Menú', 'Menu')}</button>
      {open && <PhoneMenu close={() => setOpen(false)} />}
    </header>
  );
}

function PhoneMenu({ close }: { close: () => void }) {
  const { incident, view, layers, compare, exaggeration, set, notify, regional } = useStore(useShallow((s) => ({ incident: s.incident, view: s.view, layers: s.layers, compare: s.compare, exaggeration: s.exaggeration, set: s.set, notify: s.notify, regional: s.incident?.scale === 'regional' })));
  const hasGT = useStore((s) => s.features.some((f) => f.properties.classification === 'ground_truth_burned'));
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(true, close, ref);
  const item = (label: string, on: (() => void), state?: string, opts?: { disabled?: boolean; title?: string }) => (
    <button role="menuitem" disabled={opts?.disabled} title={opts?.title} onClick={() => { if (opts?.disabled) return; on(); close(); }}>{label}{state != null && <span className="muted">{state}</span>}</button>
  );
  const share = async () => {
    const url = new URL(buildUrl(), location.href).href;
    history.replaceState(null, '', url);
    if (navigator.share) {
      try { await navigator.share({ title: 'Fireline Atlas', url }); return; }
      catch (e) { if (e instanceof DOMException && e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); notify(T.copied); }
    catch { notify(T.copyFail); }
  };
  return (
    <div className="phone-menu" role="menu" ref={ref} {...tr}>
      {incident && <div className="pm-case"><b lang="en">{incident.name}</b>{replayKind(incident)} · <span lang="en">{incident.location}</span></div>}
      {incident && item(L('Open the atlas record', 'Abrir la ficha en el atlas', 'Abrir a ficha no atlas'), () => location.assign(recordHref(incident.id)))}
      {item(L('Browse all fires', 'Ver todos los incendios', 'Ver todos os incêndios'), () => location.assign(atlasHref))}
      <div className="pm-h">{T.view}</div>
      {item(view === '3d' ? T.twoD : T.threeD, () => set({ view: view === '3d' ? '2d' : '3d' }))}
      {item(T.reset, () => sceneRef.current?.flyHome())}
      {!regional && item(T.drone, () => sceneRef.current?.flyToDrone())}
      {item(T.sun, () => useStore.getState().setLayer('realSun', !layers.realSun), layers.realSun ? T.on : T.off)}
      {item(T.exag, () => set({ exaggeration: exaggeration === 1 ? 1.8 : 1 }), `${exaggeration}×`)}
      {item(L('Full-screen map', 'Mapa a pantalla completa', 'Mapa em ecrã inteiro'), toggleFullscreen)}
      <div className="pm-h">{T.analysis}</div>
      {item(T.compare, () => {
        const s = useStore.getState();
        if (compare.on) set({ compare: { on: false, before: null } });
        else set({ compare: { on: true, before: Math.max(s.t0, s.time - (regional ? 86400000 : 180000)) }, ...(s.layers.change < 0.001 ? { layers: { ...s.layers, change: 0.6 } } : {}) });
      }, compare.on ? T.on : T.off)}
      {regional ? (
        <>
          {item(T.severity, () => useStore.getState().setLayer('severity', layers.severity > 0 ? 0 : 0.85), layers.severity > 0 ? T.on : T.off)}
          {item(T.iso, () => useStore.getState().setLayer('isochrones', !layers.isochrones), layers.isochrones ? T.on : T.off)}
          {item(T.hindcast, () => useStore.getState().setLayer('projection', !layers.projection), layers.projection ? T.on : T.off)}
        </>
      ) : (
        <>
          {item(T.gt, () => useStore.getState().setLayer('groundTruth', !layers.groundTruth), !hasGT ? 'n/a' : layers.groundTruth ? T.on : T.off, { disabled: !hasGT, title: !hasGT ? T.gtNone : T.gtHint })}
          {item(T.scenario, () => useStore.getState().setLayer('projection', !layers.projection), layers.projection ? T.on : T.off)}
        </>
      )}
      {item(T.video, pickVideoFile)}
      <div className="pm-h">Fireline Atlas</div>
      {item(T.tour, () => set({ presenting: true }))}
      {item(T.shareView, share)}
      {item(L('About this demo', 'Acerca de esta demostración', 'Sobre esta demonstração'), () => { set({ mode: 'incident', panel: 'notes', feedOpen: false }); openPhoneTab('about'); })}
      {T.enOnly && <p className="pm-note">{T.enOnly}</p>}
    </div>
  );
}

/* --------------------------------------------------------------------------------------- bottom sheet */

type Snap = 'peek' | 'half' | 'full';
type SheetTab = { id: string; label: string; body: () => ReactNode; panel?: PanelTab };

const CHARTS = L('Charts', 'Gráficos', 'Gráficos');
const INCIDENT_TABS: SheetTab[] = [
  { id: 'events', label: L('Events', 'Eventos', 'Eventos'), body: () => <KeyEvents /> },
  { id: 'charts', label: CHARTS, body: () => <ChartsRow /> },
  { id: 'layers', label: L('Layers', 'Capas', 'Camadas'), panel: 'layers', body: () => <div className="scroll sheet-cards"><LayersSection /><IncidentOverview /><WeatherCard /><SpreadWindCard height={210} /></div> },
  { id: 'ask', label: L('Ask', 'Preguntar', 'Perguntar'), panel: 'analysis', body: () => <AgentPanel /> },
  { id: 'search', label: L('Search', 'Buscar', 'Pesquisar'), panel: 'evidence', body: () => <EvidencePanel /> },
  { id: 'about', label: L('About', 'Guía', 'Guia'), panel: 'notes', body: () => <div className="scroll sheet-cards"><NotesSection /></div> },
];
const DRONE_TABS: SheetTab[] = [
  { id: 'fleet', label: L('Fleet', 'Flota', 'Frota'), body: () => <DronePanel /> },
  { id: 'detections', label: L('Detections', 'Detecciones', 'Deteções'), body: () => <KeyEvents /> },
  { id: 'charts', label: CHARTS, body: () => <ChartsRow /> },
];
const RESOURCE_TABS: SheetTab[] = [
  { id: 'units', label: L('Units', 'Unidades', 'Unidades'), body: () => <ResourcesPanel /> },
  { id: 'airops', label: L('Air ops', 'Medios aéreos', 'Meios aéreos'), body: () => <AirOpsLog /> },
  { id: 'charts', label: CHARTS, body: () => <ChartsRow /> },
];

/** Bottom sheet over the map: the playback bar is always visible; drag or tap the handle for the panels. */
export function PhoneSheet() {
  const { mode, panel, presenting, loaded, incident } = useStore(useShallow((s) => ({ mode: s.mode, panel: s.panel, presenting: s.presenting, loaded: s.loaded, incident: s.incident })));
  const tabs = mode === 'drones' ? DRONE_TABS : mode === 'resources' ? RESOURCE_TABS : INCIDENT_TABS;
  const [tabId, setTabId] = useState(tabs[0].id);
  const [snap, setSnap] = useState<Snap>('peek');
  const [dragH, setDragH] = useState<number | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const tab = tabs.find((t) => t.id === tabId) ?? tabs[0];

  // follow the app: a new mode opens its first tab, and asking for a panel (menu, tour, citations) shows it
  const prevRef = useRef({ mode, panel });
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { mode, panel };
    const modeChanged = prev.mode !== mode;
    const panelChanged = prev.panel !== panel;
    if (mode !== 'incident') {
      if (modeChanged) setTabId((mode === 'drones' ? DRONE_TABS : RESOURCE_TABS)[0].id);
      return;
    }
    const t = INCIDENT_TABS.find((x) => x.panel === panel);
    if (t && (panelChanged || (modeChanged && t.id !== 'layers'))) {
      setTabId(t.id);
      if (t.id !== 'layers') setSnap((s) => (s === 'peek' ? 'half' : s));
    } else if (modeChanged) {
      setTabId(INCIDENT_TABS[0].id);
    }
  }, [mode, panel]);
  useEffect(() => {
    const open = (id: string) => { setTabId(id); setSnap((s) => (s === 'peek' ? 'half' : s)); };
    sheetOpeners.add(open);
    return () => { sheetOpeners.delete(open); };
  }, []);
  useEffect(() => { if (presenting) setSnap('peek'); }, [presenting]);

  // landscape phones: an open sheet becomes a full-height panel on the left half, the map stays usable on the right
  const [landscape, setLandscape] = useState(() => matchMedia('(orientation: landscape)').matches);
  useEffect(() => {
    const mq = matchMedia('(orientation: landscape)'), on = () => setLandscape(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  // the map keeps its controls and labels above the sheet
  const heights = () => {
    const m = sheet.current?.parentElement?.clientHeight ?? 600, peek = sheet.current?.querySelector<HTMLElement>('.sheet-peek')?.offsetHeight ?? 120;
    return landscape ? { peek, half: m, full: m, map: m } : { peek, half: Math.max(peek + 140, Math.round(m * 0.52)), full: m - 8, map: m };
  };
  const [h, setH] = useState(120);
  useEffect(() => {
    const upd = () => { const H = heights(); setH(dragH ?? H[snap]); };
    upd();
    const ro = new ResizeObserver(upd); if (sheet.current?.parentElement) ro.observe(sheet.current.parentElement);
    const peekEl = sheet.current?.querySelector('.sheet-peek'); if (peekEl) ro.observe(peekEl);
    return () => ro.disconnect();
  }, [snap, dragH, landscape]);   // eslint-disable-line react-hooks/exhaustive-deps
  const open = snap !== 'peek' || dragH != null;
  const side = landscape && open;
  useEffect(() => {
    const map = sheet.current?.parentElement;
    if (!map) return;
    const H = heights(), cap = side ? 0 : Math.round(Math.min(h, H.half));
    map.style.setProperty('--sheet-h', `${cap}px`);
    map.style.setProperty('--map-h', `${H.map}px`);
    map.classList.toggle('sheet-side', side);
    // the 3D focus stays in the visible part of the map (above the sheet, or right of the side panel)
    sceneRef.current?.setViewInset(cap, side ? sheet.current!.offsetWidth : 0);
  }, [h, loaded, side]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { sceneRef.current?.setViewInset(0, 0); sheet.current?.parentElement?.classList.remove('sheet-side'); }, []);

  const startDrag = (e: React.PointerEvent) => {
    const y0 = e.clientY, h0 = h, H = heights(); let moved = false;
    const move = (ev: PointerEvent) => { const d = y0 - ev.clientY; if (Math.abs(d) > 6) moved = true; setDragH(Math.min(H.full, Math.max(H.peek, h0 + d))); };
    const up = (ev: PointerEvent) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      setDragH(null);
      if (!moved) { setSnap(snap === 'peek' ? 'half' : 'peek'); return; }
      const end = h0 + (y0 - ev.clientY), opts: Snap[] = ['peek', 'half', 'full'];
      setSnap(opts.reduce((a, b) => (Math.abs(H[b] - end) < Math.abs(H[a] - end) ? b : a)));
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  return (
    <section className={'sheet' + (open ? ' open' : '') + (side ? ' side' : '') + (dragH != null ? ' dragging' : '')} ref={sheet} style={{ height: h }} aria-label="Incident panels">
      <div className="sheet-peek">
        <button className="sheet-handle" onPointerDown={startDrag} aria-label={`${incident?.name ?? ''} · ${replayKind(incident)}. ${open ? L('Collapse panels', 'Plegar paneles', 'Recolher painéis') : L('Expand panels', 'Desplegar paneles', 'Expandir painéis')}`} aria-expanded={open}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSnap(open ? 'peek' : 'half'); } }}><span /><em><b>{incident?.name}</b> · <i {...tr}>{replayKind(incident)}</i></em></button>
        <TimelineBar compact />
        <div className="sheet-tabs" role="tablist" {...tr}>
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={t.id === tab.id} className={t.id === tab.id && open ? 'on' : ''}
              onClick={() => { if (open && t.id === tab.id) { setSnap('peek'); return; } setTabId(t.id); if (t.panel) useStore.getState().set({ panel: t.panel }); if (!open) setSnap('half'); }}>{t.label}</button>
          ))}
        </div>
      </div>
      <div className={'sheet-body tab-' + tab.id} role="tabpanel" aria-label={tab.label}>{open && tab.body()}</div>
    </section>
  );
}
