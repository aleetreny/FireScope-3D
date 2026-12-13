# Fireline Atlas · mapa del sistema

## De la observación al navegador

| Tramo | Decisión y responsable | Qué debe conservar |
|---|---|---|
| Fuentes y normalización | `pipeline/{global_atlas,chronicle,atlas,euro_atlas,spain_atlas,lab,sources_v2}` leen entregas y extractos. `larouco` y `pinhao` preparan relieve, imágenes y observaciones de las dos reproducciones especializadas | Identidad del registro, coordenadas válidas o cuarentena, fecha original y precisión, licencia, resolución, versión y distinción observado, estimado o simulado |
| Índices | `atlas/points.py`, `expanded`, índices EFFIS, España y Europa, registros GOFER, puntos, cadenas de perímetro, fechas de celda, incertidumbre y señales anuales | Claves canónicas, alias y año. Las celdas y señales se asocian por posición en el registro anual. Filtrar un índice nunca reordena el almacén científico |
| Derivados | `dossier` cruza entidades y crea 14 apartados. `two_clocks`, `analogs`, `prediction_lab`, `vision_v2` y `atlas` producen comparaciones, evaluaciones y controles geográficos y ópticos | Un candidato de solapamiento no fusiona eventos. Cortes de entrega y captura son distintos. Evidencia térmica y cambios espectrales no dan el instante de paso de un frente |
| Distribución | `infra/release.py` inventaría el árbol inmutable. `infra/data-base.json` fija la edición y el hash. `frontend/scripts/build-pages.mjs` incorpora índices, correcciones y evidencia al cliente | Datos pesados por Worker y rangos, archivos de consulta EFFIS y GlobFire ligados a la edición padre y comprobados por hash. Correcciones en Pages ligadas al manifiesto regional |
| Apertura | `main.tsx` distingue `case` de `incident`. `atlas/Atlas.tsx` migra enlaces, mantiene URL, cámara y un único motor. `atlas/corpus.ts` gestiona peticiones al worker y reutiliza una selección | Un acceso directo no requiere poblar el globo. Volver y cambiar de año no debe entregar una petición obsoleta. Los parámetros de comparación y reloj pertenecen a la ficha |
| Búsqueda y vista | `atlas/corpus.worker.ts`, `expanded.ts`, `globfireLookup.ts` y `World.tsx` gestionan capas, búsqueda, filtros, clústeres, lista y selección. `atlas/data.ts` comparte estudios y perfiles | Un punto en un índice no describe por sí solo la evidencia de la ficha. La búsqueda ligera no necesita el expediente. Una corrección conocida sustituye la forma descartada |
| Terreno | `atlas/map/engine.ts` encuadra, sincroniza capas y controla servicios. `photo.ts`, `mosaic.ts`, `RegionalOrtho.tsx` coordinan coberturas. `elevation.ts`, `terrarium.ts`, `reliefArchive.ts` leen terreno y respaldo firmado | Una foto moderna es referencia. Un DEM menos detallado se indica al usuario. Distinguir que una fuente existe, que llegó y que se ve. `mask.ts` pinta celdas u horas, `firefx.ts` solo ilustra |
| Ficha | `Case.tsx` coordina carga, estado Zustand, mapa, reloj, panel y controles móviles. `brief.ts` calcula el resumen. `GroundStrip` muestra observaciones térmicas. `Tools.tsx` conecta cada herramienta | Separar estado del recurso y del control. Una serie horaria, los días con fecha MODIS, mapas fechados y anotaciones de vídeo requieren ejes distintos. Los cambios de ficha desmontan reproductores, imágenes y vuelos |
| Expediente y herramientas | `modules/dossier` une procedencias y hechos. `twoClocks` respeta entregas. `compare` y su worker calculan análogos. `lab` muestra evaluación retrospectiva. `vision` procesa vídeo local. `analyst` calcula y cita. `twin3d` muestra perfiles. `proTools` exporta con `records.ts`, `gis.worker.ts`, `report.worker.ts` y `tiff.ts` | Mantener denominadores, unidades, credenciales fuera del cliente, evidencia de cada afirmación y límites del producto. No exportar una pérdida de red como cero |
| Reproductores | `App.tsx`, `state/{load,store,url}`, `scene/{SceneView,FireScene}`, paneles, `PhoneShell` y workers de IA | Larouco aporta malla y escenario. Pinhão aporta vídeo y anotaciones. Se conservan sus enlaces y la navegación común. El material local no se publica |
| Caché y publicación | `lib/edition.ts`, `dataLoader/index.ts`, `public/sw.js`, `infra/{cloudflare-pages,check-mirror}.mjs` | Misma edición en página y worker. No guardar una descarga parcial como objeto completo. Un fallo temporal no debe quedar memorizado. Cliente verificado y reversible con publicación directa |

## Localizar una decisión sin recorrer toda la pantalla

Los nombres de la siguiente tabla son relativos a frontend/src. La página se compone en atlas/Case.tsx y la representación cartográfica se controla en atlas/map/engine.ts. Ninguno de los dos decide qué significa una ausencia en origen.

| Pregunta | Cambiar aquí | Comprobar con |
|---|---|---|
| ¿Qué se sabe de este registro antes de abrir el expediente? | atlas/capabilities.ts y contracts/atlasV2.ts. Mantener la paridad con pipeline/contracts_v2.py | parity, recovery, survey |
| ¿Falló la consulta o falta en origen? | Adaptador de atlas/data.ts, atlas/expanded.ts o atlas/globfireArchive.ts. La lista de recursos llega a atlas/LoadNotice.tsx. En los expedientes se verifica cada bloque en modules/dossier/storage.ts | interrupt, catalogue-failures, dossier |
| ¿Qué geometría, día y fuente de medida corresponden al corte? | atlas/caseData.ts, atlas/map/geo.ts, atlas/map/useFootprintLocator.ts y el control de los dos relojes. El índice de captura identifica el mapa aunque se ordene por entrega | anchors, atlas-test, archive-flows-test |
| ¿Cómo se calcula y se presenta el cambio? | atlas/caseFormat.ts, atlas/caseSeries.tsx y components/MiniChart.tsx. Una corrección puede reducir el área. Un hueco de energía radiativa separa tramos. Un día de calendario es distinto de un periodo de 24 h | signed-change, calendar, thermal |
| ¿El fondo tiene cobertura en este encuadre? | atlas/map/photo.ts coordina niveles, atlas/map/relief.ts sirve el relieve empaquetado, el motor gestiona el estado. Los reproductores especializados usan scene/tiles.ts y scene/FireScene.ts | offline-cover, context, ortho-loading, specialist |
| ¿Se conserva el resultado en cada producto? | atlas/Tools.tsx, modules/dossier/record.ts y modules/proTools. Mantener las fuentes, las limitaciones del reloj y la separación de notas privadas | field, exports, evidence-browser-test |
| ¿Cómo se cambia una etiqueta común o la lámina? | i18n/field.ts, paper.css y atlas/plate.css | access, interaction, layout |

## Excepciones que deben seguir siendo explícitas

- En GlobFire el año identifica el archivo. Abrir una ficha regional de otro año no cambia ese archivo. Si falla el índice rápido se reconstruye desde el anual y se valida cada recurso por separado. Los casos del antimeridiano usan el archivo de excepciones de la edición.
- Las correcciones regionales dependen de la edición de sus geometrías. Una ubicación representativa para rotular se calcula dentro de la huella, sin reemplazar la observación original en las descargas. Una microhuella no se agranda para hacerla visible.
- En EFFIS las hectáreas redondeadas de la agencia no sustituyen el área calculada. Conservar la ausencia de zona horaria. La cronología FIRMS usa UTC y distingue los siete días anteriores. Una detección en la huella no establece causalidad.
- En GOFER se acumulan cambios horarios. Un mapa de Copernicus se conoce según su entrega. Una anotación de vídeo depende de su fotograma. Mantener esas reglas al reutilizar componentes.
- Larouco y Pinhão conservan el acceso directo a sus reproductores por los recursos de escena y vídeo ya publicados. El atlas abre sus registros mediante el marco común. Un simulador no prueba un despliegue real de medios.
