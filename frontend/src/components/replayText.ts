import type { Incident } from '../api/types';

import { L, LANG } from '../lib/replayLocale';
export { L, LANG };

/** `lang` attribute for a translated element (none in English). */
export const tr = LANG === 'en' ? {} : { lang: LANG };
const keep = LANG === 'en' ? '' : 'lang=' + LANG;
export const atlasHref = './' + (keep ? '?' + keep : '');
export const recordHref = (id: string) => '?case=' + encodeURIComponent(id) + (keep ? '&' + keep : '');

/** What the replay is, in a few plain words. */
export const replayKind = (i: Incident | null) =>
  i?.scale === 'regional'
    ? L('Wildfire rebuilt from satellite data', 'Incendio reconstruido con datos de satélite', 'Incêndio reconstruído com dados de satélite')
    : L('Planned burn filmed by a drone', 'Quema prescrita filmada por un dron', 'Fogo controlado filmado por um drone');

/** Labels shared by the desktop bar and the phone menu. */
export const T = {
  view: L('View', 'Vista', 'Vista'),
  analysis: L('Analysis', 'Análisis', 'Análise'),
  share: L('Share', 'Compartir', 'Partilhar'),
  shareView: L('Share this view', 'Compartir esta vista', 'Partilhar esta vista'),
  tour: L('Guided tour', 'Visita guiada', 'Visita guiada'),
  tourHint: L('A step-by-step tour of what this replay shows. → next · ← back · Esc exit', 'Recorrido paso a paso por lo que muestra este reproductor. → siguiente · ← atrás · Esc salir', 'Percurso passo a passo pelo que mostra este reprodutor. → seguinte · ← anterior · Esc sair'),
  about: L('About this replay', 'Acerca de este reproductor', 'Sobre este reprodutor'),
  twoD: L('Top-down 2D map', 'Mapa cenital 2D', 'Mapa vertical 2D'),
  threeD: L('Oblique 3D view', 'Vista oblicua 3D', 'Vista oblíqua 3D'),
  reset: L('Reset camera', 'Recolocar la cámara', 'Repor a câmara'),
  drone: L('Go to the drone', 'Ir al dron', 'Ir ao drone'),
  sun: L('Real sun & night', 'Sol real y noche', 'Sol real e noite'),
  sunHint: L('Light from the real sun at the timeline time, night included', 'Luz del sol real a la hora de la línea de tiempo, noche incluida', 'Luz do sol real à hora da linha temporal, noite incluída'),
  exag: L('Vertical exaggeration', 'Exageración vertical', 'Exagero vertical'),
  exagHint: L('Stretches the relief so slopes are easier to read', 'Estira el relieve para leer mejor las pendientes', 'Estica o relevo para ler melhor os declives'),
  compare: L('Compare with an earlier moment', 'Comparar con un momento anterior', 'Comparar com um momento anterior'),
  severity: L('Burn severity (dNBR)', 'Severidad del fuego (dNBR)', 'Severidade do fogo (dNBR)'),
  severityHint: L('How badly the vegetation burned, from Sentinel-2 images before and after (dNBR)', 'Cuánto se quemó la vegetación, según imágenes Sentinel-2 de antes y después (dNBR)', 'Quanto ardeu a vegetação, segundo imagens Sentinel-2 de antes e depois (dNBR)'),
  iso: L('Fire line at the end of each day', 'Frente al final de cada día', 'Frente no fim de cada dia'),
  hindcast: L('Spread simulation (not what happened)', 'Simulación de propagación (no es lo que pasó)', 'Simulação de propagação (não é o que aconteceu)'),
  gt: L('Ground-truth masks', 'Máscaras de referencia', 'Máscaras de referência'),
  gtHint: L('Burned area drawn by hand in the dataset, to check the automatic measurement', 'Área quemada dibujada a mano en el conjunto de datos, para comprobar la medición automática', 'Área ardida desenhada à mão no conjunto de dados, para verificar a medição automática'),
  gtNone: L('Not provided by the current data source', 'La fuente de datos actual no la incluye', 'A fonte de dados atual não a inclui'),
  scenario: L('Large-fire simulation (not a forecast)', 'Simulación de gran incendio (no es una previsión)', 'Simulação de grande incêndio (não é uma previsão)'),
  ask: L('Ask the incident analyst', 'Preguntar al analista del incendio', 'Perguntar ao analista do incêndio'),
  video: L('Analyse a video from this device…', 'Analizar un vídeo de este dispositivo…', 'Analisar um vídeo deste dispositivo…'),
  videoHint: L('Plays a video file from this device with live analysis. It is not uploaded', 'Reproduce un vídeo de este dispositivo con análisis en directo. No se sube', 'Reproduz um vídeo deste dispositivo com análise em direto. Não é enviado'),
  on: L('on', 'sí', 'ligado'),
  off: L('off', 'no', 'desligado'),
  copied: L('Link copied — it opens this exact view', 'Enlace copiado: abre esta misma vista', 'Ligação copiada: abre esta mesma vista'),
  copyFail: L('Copy failed — copy the address bar instead', 'No se pudo copiar: copia la barra de direcciones', 'Não foi possível copiar: copie a barra de endereços'),
  enOnly: L('', 'Algunas notas técnicas, fuentes y simulaciones están en inglés.', 'Algumas notas técnicas, fontes e simulações estão em inglês.'),
};
