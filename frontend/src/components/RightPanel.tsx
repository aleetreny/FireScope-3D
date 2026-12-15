import {useEvidence} from '../citation/context'
import Cite from '../citation'
import { methodsLink } from '../lib/methods';
import { sceneCredits } from '../lib/portugal';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SpreadWindCard } from './SpreadWindCard';
import { useShallow } from 'zustand/react/shallow';
import { useStore, type PanelTab, qt } from '../state/store';
import type { SceneLayers } from '../scene/FireScene';
import { fmtArea, fmtClock, fmtDay, fmtDayClock, fmtNum, fmtWhen } from '../lib/format';
import { Icon } from './Icon';
import { AgentPanel, EvidencePanel } from './AgentPanels';
import { DronePanel } from './DronePanel';
import { ResourcesPanel } from './ResourcesPanel';
import { fmtDate } from '../lib/format';
import { L, T, tr, LANG } from './replayText';

type LayerRow = { id: keyof SceneLayers; label: string; sw: string; kind: 'toggle' | 'opacity'; prov?: string; def?: number };
const LAYERS: LayerRow[] = [
  { id: 'terrain', label: L('Terrain (3D DEM)', 'Relieve 3D (DEM)', 'Relevo 3D (DEM)'), sw: 'linear-gradient(135deg,#7d8a5c,#c8a777 60%,#e6d2ad)', kind: 'toggle', prov: 'external' },
  { id: 'imagery', label: L('Aerial imagery', 'Foto aérea', 'Foto aérea'), sw: 'linear-gradient(135deg,#6f7a62,#a59c84 50%,#5b6650)', kind: 'opacity', prov: 'external', def: 0.18 },
  { id: 'burned', label: L('Burned area', 'Área quemada', 'Área ardida'), sw: 'linear-gradient(135deg,#2a1e1c,#5a3a34 60%,#a24a35)', kind: 'opacity', prov: 'model', def: 0.95 },
  { id: 'active', label: L('Flames now', 'Llamas en el vídeo', 'Chamas no vídeo'), sw: 'radial-gradient(circle at 40% 40%,#ffe08a,#ff7a1a 45%,#c0290f)', kind: 'opacity', prov: 'model', def: 1 },
  { id: 'change', label: L('Newly burned', 'Área quemada nueva', 'Nova área ardida'), sw: 'linear-gradient(135deg,#f0a35a,#d9542a)', kind: 'opacity', prov: 'derived', def: 0.6 },
  { id: 'hotspots', label: L('Flame spots in the video', 'Focos en el vídeo', 'Focos no vídeo'), sw: 'radial-gradient(circle,#ffd27a 25%,#ff7a2a 45%,#f3ece2 50%)', kind: 'toggle', prov: 'model' },
  { id: 'smoke', label: L('Smoke (drawn)', 'Humo ilustrado', 'Fumo ilustrado'), sw: 'linear-gradient(135deg,#b7b2ac,#7d7873)', kind: 'toggle' },
  { id: 'footprint', label: L("Drone camera's view", 'Campo de visión del dron', 'Campo de visão do drone'), sw: 'linear-gradient(135deg,#efeae2,#c9c1b4)', kind: 'toggle', prov: 'derived' },
  { id: 'path', label: L('Event track', 'Recorrido de los eventos', 'Percurso dos eventos'), sw: 'linear-gradient(90deg,#f2b33d 0 45%,#fff 45% 55%,#f2b33d 55%)', kind: 'toggle', prov: 'model' },
  { id: 'perimeter', label: L('Planned burn area (KML)', 'Quema prevista (KML)', 'Queima prevista (KML)'), sw: 'repeating-linear-gradient(90deg,#fff 0 4px,#8b8379 4px 7px)', kind: 'toggle', prov: 'external' },
  { id: 'groundTruth', label: L('Ground truth (hand-drawn)', 'Referencia manual', 'Referência manual'), sw: 'linear-gradient(135deg,#bfe6fb,#40c8ff)', kind: 'toggle', prov: 'ground_truth' },
  { id: 'trees', label: L('Vegetation (drawn)', 'Vegetación ilustrada', 'Vegetação ilustrada'), sw: 'radial-gradient(circle,#2f4a2a 35%,#e6d8bd 40%)', kind: 'toggle', prov: 'derived' },
  { id: 'projection', label: L('Large-fire simulation', 'Simular un gran incendio', 'Simular um grande incêndio'), sw: 'repeating-linear-gradient(45deg,#c7a7f7 0 3px,#f3ecfd 3px 6px)', kind: 'toggle', prov: 'demo_parameter' },
];

/** A days-long wildfire reconstructed from satellites: no drone, no burn cell, no ground-truth masks. */
const REGIONAL_LAYERS: LayerRow[] = [
  { id: 'terrain', label: L('Terrain (3D DEM)', 'Relieve 3D (DEM)', 'Relevo 3D (DEM)'), sw: 'linear-gradient(135deg,#7d8a5c,#c8a777 60%,#e6d2ad)', kind: 'toggle', prov: 'external' },
  { id: 'imagery', label: L('Aerial imagery', 'Foto aérea', 'Foto aérea'), sw: 'linear-gradient(135deg,#6f7a62,#a59c84 50%,#5b6650)', kind: 'opacity', prov: 'external', def: 0.6 },
  { id: 'satellite', label: L('Satellite photo (Sentinel-2)', 'Imagen de Sentinel-2', 'Imagem Sentinel-2'), sw: 'linear-gradient(135deg,#d9dde2,#8a8f7a 45%,#3b2f2a)', kind: 'toggle', prov: 'external' },
  { id: 'burned', label: L('Burned area', 'Área quemada', 'Área ardida'), sw: 'linear-gradient(135deg,#2a1e1c,#5a3a34 60%,#a24a35)', kind: 'opacity', prov: 'derived', def: 0.95 },
  { id: 'active', label: L('Burning (last 3 h)', 'Actividad estimada (3 h)', 'Atividade estimada (3 h)'), sw: 'radial-gradient(circle at 40% 40%,#ffe08a,#ff7a1a 45%,#c0290f)', kind: 'opacity', prov: 'derived', def: 1 },
  { id: 'severity', label: L('Burn severity (dNBR)', 'Severidad (dNBR)', 'Severidade (dNBR)'), sw: 'linear-gradient(90deg,#f5db6b,#f39a38 35%,#d13d1f 65%,#6b0d1f)', kind: 'opacity', prov: 'derived', def: 0.85 },
  { id: 'hotspots', label: L('Heat seen by satellite (FIRMS)', 'Calor por satélite (FIRMS)', 'Calor por satélite (FIRMS)'), sw: 'radial-gradient(circle,#ffd27a 25%,#ff7a2a 45%,#f3ece2 50%)', kind: 'toggle', prov: 'external' },
  { id: 'ems', label: L('Mapped outline by date (EMS)', 'Perímetro por fecha (EMS)', 'Perímetro por data (EMS)'), sw: 'linear-gradient(135deg,#d9f3ff,#78dcff)', kind: 'toggle', prov: 'external' },
  { id: 'perimeter', label: L('Final burned outline', 'Perímetro final', 'Perímetro final'), sw: 'repeating-linear-gradient(90deg,#fff 0 4px,#8b8379 4px 7px)', kind: 'toggle', prov: 'external' },
  { id: 'isochrones', label: L('Fire line at end of each day', 'Límite al final de cada día', 'Limite no fim de cada dia'), sw: 'repeating-linear-gradient(90deg,#3a2a24 0 5px,#ff9a5a 5px 7px)', kind: 'toggle', prov: 'derived' },
  { id: 'change', label: L('Change vs Before', 'Cambio entre fechas', 'Variação entre datas'), sw: 'linear-gradient(135deg,#f0a35a,#d9542a)', kind: 'opacity', prov: 'derived', def: 0.6 },
  { id: 'trees', label: L('Vegetation (drawn)', 'Vegetación ilustrada', 'Vegetação ilustrada'), sw: 'radial-gradient(circle,#2f4a2a 35%,#e6d8bd 40%)', kind: 'toggle', prov: 'external' },
  { id: 'projection', label: L('Spread simulation (not real)', 'Simulación del avance', 'Simulação do avanço'), sw: 'repeating-linear-gradient(45deg,#a78bfa 0 3px,#f3ecfd 3px 6px)', kind: 'toggle', prov: 'model' },
  { id: 'smoke', label: L('Smoke (drawn)', 'Humo ilustrado', 'Fumo ilustrado'), sw: 'linear-gradient(135deg,#b7b2ac,#7d7873)', kind: 'toggle' },
];

export function RightPanel() {
  const { mode, panel, set } = useStore(useShallow((s) => ({ mode: s.mode, panel: s.panel, set: s.set })));
  if (mode === 'drones') return <aside className="right"><DronePanel /></aside>;
  if (mode === 'resources') return <aside className="right"><ResourcesPanel /></aside>;
  const tab = (id: PanelTab, label: string) => <button className={panel === id ? 'on' : ''} aria-pressed={panel === id} onClick={() => set({ panel: id })}>{label}</button>;
  return (
    <aside className="right">
      <div className="tabs" {...tr}>{tab('layers', L('Layers', 'Capas', 'Camadas'))}{tab('analysis', L('Analysis', 'Análisis', 'Análise'))}{tab('evidence', L('Evidence', 'Evidencia', 'Evidência'))}{tab('notes', L('About', 'Guía', 'Guia'))}</div>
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
    <div className="section" {...tr} style={{ paddingTop: 8 }}>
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
            ? 'Highlights ground burned since the Before time (turns on Compare with an earlier moment)'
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
            <input type="checkbox" className="cb" aria-label={`${L('Show','Mostrar','Mostrar')} ${l.label}`} checked={on} disabled={unavailable} onChange={(e) => toggleLayer(e.target.checked)} />
            <div className="sw" style={{ background: l.sw }} />
            <span>{l.label}</span>
            {l.kind === 'opacity'
              ? <input type="range" className="rng" aria-label={`${l.label} · ${L('opacity','opacidad','opacidade')}`} aria-valuetext={needsCompare ? 'off' : `${Math.round(displayVal * 100)}%`} min={0} max={1} step={0.01} value={displayVal} onChange={(e) => slideLayer(+e.target.value)} />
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
  const regional = incident?.scale === 'regional';
  return (
    <div className="section" {...tr}>
      <div className="section-h">{L('What happened', 'Qué ocurrió', 'O que aconteceu')}</div>
      {incident && t0 ? <p className="ov-lead">{regional
        ? <>{L('Wildfire in','Incendio en','Incêndio em')} {incident.location}, {fmtDay(t0)} – {fmtDate(t1)}{sum ? ` · ${fmtNum(sum.burned_ha)} ${L('ha burned','ha quemadas','ha ardidos')}` : ''}. {L('Rebuilt hour by hour from satellite data.','Reconstrucción por horas a partir de datos de satélite.','Reconstrução por hora a partir de dados de satélite.')}</>
        : <>{L('Planned burn in','Quema prescrita en','Fogo controlado em')} {incident.location} · {fmtDate(t0)} · {Math.round((t1 - t0) / 60000)} min. {L('Areas cover only what the drone saw.','Las áreas se limitan a lo que captó el dron.','As áreas limitam-se ao que o drone registou.')}</>}</p> : null}
      <dl className="kv">
        <dt className="opt">{L('Record ID','Identificador','Identificador')}</dt><dd className="mono opt" style={{ fontSize: 11.5 }}>{incident?.id}</dd>
        {sum ? (
          <>
            <dt>{L('First detected', 'Primera detección', 'Primeira deteção')}</dt><dd>{fmtWhen(Date.parse(sum.first_detection))} UTC</dd>
            <dt>{L('First day below 50 ha of growth','Primer día con menos de 50 ha de avance','Primeiro dia com menos de 50 ha de avanço')}</dt><dd>{fmtWhen(Date.parse(sum.growth_below_50ha_day))} UTC</dd>
            <dt>{L('Burned', 'Área quemada', 'Área ardida')}</dt><dd>{fmtNum(sum.burned_ha)} ha<span className="prov external">EMS</span></dd>
            <dt>{L('High severity', 'Severidad alta', 'Severidade alta')}</dt><dd>{Math.round(sum.high_severity_share * 100)}% {L('of the area','del área','da área')}<span className="prov derived">dNBR</span></dd>
          </>
        ) : (
          <>
            <dt>{L('First image', 'Primera imagen', 'Primeira imagem')}</dt><dd>{t0 ? fmtDayClock(t0) : '—'} UTC</dd>
            <dt>{L('Last image', 'Última imagen', 'Última imagem')}</dt><dd>{t1 ? fmtDayClock(t1) : '—'} UTC</dd>
            <dt>{L('Burned in view', 'Área quemada visible', 'Área ardida visível')}</dt><dd>{total.v} {total.u}{last && <span className={'prov ' + last.burned_area_m2.provenance}>{last.burned_area_m2.provenance}</span>}</dd>
          </>
        )}
        <dt>{L('Events', 'Eventos', 'Eventos')}</dt><dd title="Found automatically in the data. A person has to confirm each one in the Evidence tab">{events.length} {L('found','detectados','detetados')} · {pending} {L('to review','sin revisar','por rever')}</dd>
      </dl>
    </div>
  );
}

const GLOSS: [string, string][] = [
  ['UTC', L('Universal time, used for every clock here.', 'Hora universal de referencia para todos los datos.', 'Hora universal de referência para todos os dados.')],
  ['DEM', L('Digital elevation model: the relief of the ground.', 'Modelo digital que representa la altura del terreno.', 'Modelo digital que representa a altitude do terreno.')],
  ['ERA5', L('European weather reanalysis: hourly values on a ~25 km grid, not a station.', 'Reconstrucción meteorológica por horas en una cuadrícula de unos 25 km.', 'Reconstrução meteorológica por hora numa grelha de cerca de 25 km.')],
  ['IoU', L('Overlap of two areas, from 0 (none) to 1 (identical).', 'Solapamiento de dos áreas, de 0 (ninguno) a 1 (idénticas).', 'Sobreposição de duas áreas, de 0 (nenhuma) a 1 (idênticas).')],
];
const GLOSS_REGIONAL: [string, string][] = [...GLOSS,
  ['EMS', L('Copernicus Emergency Management Service, the EU service that mapped the fire outlines.', 'Servicio de Copernicus que trazó los perímetros del incendio.', 'Serviço Copernicus que cartografou os perímetros do incêndio.')],
  ['FIRMS', L('NASA fire detections from the VIIRS and MODIS sensors.', 'Sistema de la NASA que reúne detecciones de calor de los sensores VIIRS y MODIS.', 'Sistema da NASA que reúne deteções de calor dos sensores VIIRS e MODIS.')],
  ['dNBR', L('Spectral change between two Sentinel-2 images, used to estimate burn severity.', 'Cambio espectral entre dos imágenes de Sentinel-2 que permite estimar la severidad.', 'Variação espectral entre duas imagens Sentinel-2 para estimar a severidade.')],
  ['FRP', L('Fire radiative power: the heat the fire gives off, in megawatts (MW).', 'Potencia radiativa del fuego, medida en megavatios (MW).', 'Potência radiativa do fogo, medida em megawatts (MW).')],
  ['IGN · PNOA', L("Spain's mapping agency and its aerial photos.", 'Instituto Geográfico Nacional y su programa de fotografía aérea.', 'Instituto Geográfico Nacional de Espanha e o programa de fotografia aérea.')],
];
const GLOSS_SITE: [string, string][] = [...GLOSS,
  ['RGB', L('Ordinary colour camera, without thermal sensing.', 'Cámara de color sin sensor térmico.', 'Câmara a cores sem sensor térmico.')],
  ['KML', L('Map file with the planned burn area.', 'Archivo que delimita la quema prevista.', 'Ficheiro com os limites da queima prevista.')],
  ['AGL', L('Height above the ground.', 'Altura sobre el terreno.', 'Altura acima do terreno.')],
  ['DGT', L("Portugal's mapping agency (aerial photos).", 'Dirección General del Territorio de Portugal, fuente de las fotos aéreas.', 'Direção-Geral do Território, fonte das fotos aéreas.')],
];
const PROV_LABEL: Record<string, string> = { real: 'real', model: 'model', derived: 'derived', external: 'external', simulated: 'sim' };
export function NotesSection() {
  const {ortho,archive}=useStore(s=>s.mapStatus);
  const { manifest, incident, exaggeration, terrain } = useStore(useShallow((s) => ({ manifest: s.manifest, incident: s.incident, exaggeration: s.exaggeration, terrain: s.layers.terrain })));
  useEvidence(()=>incident ? {lines:[incident.name,incident.start+' – '+incident.end,...incident.attribution]} : undefined)
  const [note, setNote] = useState(() => { try { return localStorage.getItem('fs-notes') ?? ''; } catch { return ''; } });
  const regional = incident?.scale === 'regional';
  return (
    <>
      <div className="section guide" {...tr}>
        {T.enOnly && <p className="ov-lead" {...tr}>{T.enOnly}</p>}
        <div className="section-h">{L('How to use this replay', 'Cómo seguir la reproducción', 'Como acompanhar a reprodução')}</div>
        <ul>
          <li>{L('Press ▶ or Space to play. Drag the timeline or use ← →. Hold Shift for bigger steps.', 'Pulsa ▶ o la barra espaciadora. Arrastra la cronología o usa ← →. Mantén Mayús para saltos mayores.', 'Prima ▶ ou a barra de espaços. Arraste a cronologia ou use ← →. Mantenha Shift para saltos maiores.')}</li>
          <li>{regional ? L('For local time in Galicia in August, add two hours to UTC.', 'Para obtener la hora de Galicia en agosto suma dos horas a UTC.', 'Para saber as horas na Galiza em agosto, some duas horas a UTC.') : L('UTC matched the local time on the day of the burn.', 'Ese día, la hora UTC coincidía con la hora local.', 'Nesse dia, a hora UTC coincidia com a hora local.')}</li>
          <li>{L('Select an event or a mark on the timeline to move the camera to that moment.', 'Elige un evento o una marca en la cronología para ver ese momento en el mapa.', 'Escolha um evento ou uma marca na cronologia para ver esse instante no mapa.')}</li>
          <li>{L('Drag to move. Turn and tilt with two fingers or the right mouse button. Press H to reset the view.', 'Arrastra para desplazarte. Gira e inclina con dos dedos o el botón derecho. Pulsa H para recuperar la vista inicial.', 'Arraste para deslocar o mapa. Rode e incline com dois dedos ou o botão direito. Prima H para repor a vista inicial.')}</li>
          <li>{L('Select a layer to show it and use the slider to adjust its opacity.', 'Marca una capa para verla y ajusta la opacidad con su deslizador.', 'Selecione uma camada para a ver e ajuste a opacidade com o cursor.')}</li>
          <li>{L('The name opens the fire record. Atlas returns to the globe.', 'El nombre abre la ficha del incendio. Atlas te devuelve al globo.', 'O nome abre a ficha do incêndio. Atlas leva de volta ao globo.')}</li>
        </ul>
        <div className="section-h">{L('Where to start','Por dónde empezar','Por onde começar')}</div>
        <ul>
          <li>{L('For a quick overview, start the guided tour. Share copies the link to your view.', 'Usa la visita guiada para entender la secuencia. Compartir copia el enlace a tu vista.', 'Use a visita guiada para acompanhar a sequência. Partilhar copia a ligação para a sua vista.')}</li>
          <li>{L('To check the figures, use the CSV downloads on the charts and the methods below.', 'Para verificar las cifras descarga el CSV de cada gráfico y consulta los métodos más abajo.', 'Para verificar os valores, descarregue o CSV de cada gráfico e consulte os métodos abaixo.')}</li>
          <li>{L('To inspect the underlying observations, open Analysis and Evidence.', 'Para estudiar las observaciones abre Análisis y Evidencia.', 'Para estudar as observações abra Análise e Evidência.')}</li>
        </ul>
        <div className="section-h">{L('Real or simulated','Qué indica cada etiqueta','O que indica cada etiqueta')}</div>
        <dl className="kv tags">
          <dt><span className="prov real">real</span></dt><dd>{L('Recorded or measured on the images.', 'Registrado o medido en las imágenes.', 'Registado ou medido nas imagens.')}</dd>
          <dt><span className="prov external">external</span></dt><dd>{L('Published by an agency (Copernicus, NASA, ERA5…).', 'Fuente externa, como Copernicus o NASA.', 'Fonte externa, como Copernicus ou NASA.')}</dd>
          <dt><span className="prov derived">derived</span></dt><dd>{L('Computed here from those data.', 'Calculado en el atlas a partir de esos datos.', 'Calculado no atlas a partir desses dados.')}</dd>
          <dt><span className="prov model">model</span></dt><dd>{L('Estimated by a model, with a known error.', 'Estimación de un modelo, sujeta a error.', 'Estimativa de um modelo, sujeita a erro.')}</dd>
          <dt><span className="sim-tag">SIM</span></dt><dd>{L('Simulated exercise or scenario. Not what happened, not a forecast.', 'Ejercicio simulado. No describe lo ocurrido ni predice el futuro.', 'Exercício simulado. Não descreve o que aconteceu nem prevê o futuro.')}</dd>
        </dl>
        <div className="section-h">{L('Abbreviations', 'Siglas', 'Siglas')}</div>
        <dl className="kv">
          {(regional ? GLOSS_REGIONAL : GLOSS_SITE).flatMap(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={k + '_'}>{v}</dd>])}
        </dl>
      </div>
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
        <Cite locale={LANG} className="methods-link"/>
        <a className="methods-link" {...methodsLink()} target="_blank" rel="noopener">{L('User guide and sources →', 'Guía de uso y fuentes →', 'Guia de utilização e fontes →')}</a>
        <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>{`Everything runs in your browser from a precomputed data package${manifest ? ` (packaged ${manifest.packaged.slice(0, 10)})` : ''}. No server, no keys.`}</div>
      </div>
      <div className="section">
        <div className="section-h">Limits</div>
        <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--ink-2)' }}>
          {incident?.scale === 'regional' ? <>
            <p style={{ margin: '0 0 6px' }}><b>Interpolated timing:</b> satellites pass about six times a day; the hours in between are filled in, and the first detection is not the ignition.</p>
            <p style={{ margin: '0 0 6px' }}><b>In-sample reconstruction:</b> the method was tuned on the same EMS perimeters it is scored against.</p>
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
        <textarea aria-label="Analyst notes" value={note} onChange={(e) => { setNote(e.target.value); try { localStorage.setItem('fs-notes', e.target.value); } catch { /* ignore */ } }} placeholder="Notes stay in this browser…" style={{ width: '100%', minHeight: 90, border: '1px solid var(--line)', padding: 8, background: '#fff', resize: 'vertical', fontSize: 12.5 }} />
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
    <div className="section" {...tr}>
      <div className="section-h"><span>{L('Weather','Meteorología','Meteorologia')} <small>(ERA5 · {at ? fmtClock(Date.parse(at.timestamp), false) + ' UTC' : 'n/a'})</small></span><span className="prov external">external</span></div>
      <div className="metrics">
        <div className="metric"><span className="ic"><Icon name="smoke" /></span><span className="lab">{L('Wind', 'Viento', 'Vento')}</span><span className="val">{fmtNum(at?.wind_kmh, 1)} <small>km/h</small></span><span className="sub" title="Direction the wind blows from">{dir ? `${L('from','de','de')} ${dir} ${Math.round(at!.wind_dir_deg!)}°` : '—'}</span></div>
        <div className="metric"><span className="ic"><Icon name="flame" color="#d2402a" /></span><span className="lab">Temp</span><span className="val">{fmtNum(at?.temp_c, 1)} <small>°C</small></span></div>
        <div className="metric"><span className="ic"><Icon name="target" /></span><span className="lab">{L('Humidity', 'Humedad', 'Humidade')}</span><span className="val">{fmtNum(at?.rh_pct)} <small>%</small></span></div>
        <div className="metric"><span className="ic"><Icon name="delta" /></span><span className="lab">{L('Gusts', 'Rachas', 'Rajadas')}</span><span className="val">{fmtNum(at?.gust_kmh, 1)} <small>km/h</small></span></div>
        <div className="metric"><span className="ic"><Icon name="db" /></span><span className="lab">{L('Soil moist.', 'Humedad suelo', 'Humidade solo')}</span><span className="val">{at?.soil_moisture_m3m3 != null ? fmtNum(at.soil_moisture_m3m3 * 100) : '—'} <small>%vol</small></span><span className="sub">0–7 cm</span></div>
        <div className="metric"><span className="ic"><Icon name="area" /></span><span className="lab" title="Vapour-pressure deficit: how strongly the air dries the vegetation">{L('Air dryness', 'Sequedad', 'Secura')}</span><span className="val">{fmtNum(at?.vpd_kpa, 2)} <small>kPa</small></span><span className="sub">VPD</span></div>
      </div>
      <div className="muted wx-note" style={{ fontSize: 10.5, marginTop: 8 }}>{weather?.source ? `${weather.source} · ${weather.grid}. Reanalysis, not an on-site sensor.` : 'No weather source connected.'}</div>
    </div>
  );
}
