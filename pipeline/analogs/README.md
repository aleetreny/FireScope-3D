# Análogos históricos

El [panel](../../frontend/src/modules/compare/index.tsx) usa `CaseToolsProps` y ejecuta las búsquedas en un Web Worker dedicado. Las fichas con un punto, una huella o una trayectoria sirven como consulta; cuando el caso incluye `analysis`, `profile` o `chronicle`, sus variables o curva diaria se aprovechan automáticamente. Al elegir otro catálogo se usan solo variables compatibles disponibles. Cada búsqueda devuelve hasta `k` candidatos (20 por defecto; configurable a 10, 20 o 50), sin rellenar si los filtros dejan menos. Es un análisis retrospectivo: la superficie final y las fechas finales pueden condicionar la selección.

| Colección | Registros buscables | Observación |
|---|---:|---|
| Estudios | 286 | 155 PT-FireSprd v2, 103 FireSpread_MedEU v2, 28 GOFER-Combined. Hay 266 series con varios mapas. |
| Regional | 1.399 | 302 puntos EGIF y 1.097 registros de Bombers con precisión anual. Se excluyen las 9.557 copias españolas de EFFIS. |
| EFFIS | 109.675 | Huella final y fechas de cartografía. Dos áreas inutilizables quedan ausentes. |
| GlobFire · muestra | 49.102 | Muestra anual rápida ≈1/256 de 2002–2025 (1,8 MB). Incluye 41.489 trayectorias diarias MODIS precalculadas y 69 registros con fechas incompletas. |
| GlobFire · completo | hasta 12.567.011 | Búsqueda bajo demanda por año o rango (2002–2025) sobre los binarios anuales `points/`, `countries/` y `global-atlas/` ya servidos desde `assetUrl('atlas/...')`. |

Las fuentes, créditos y limitaciones de las capas originales se describen en [laboratorio](../../docs/ATLAS_LAB.md), [EFFIS](../../docs/EFFIS_PROFILES.md), [España](../../docs/SPAIN_ATLAS.md) y [GlobFire](../../docs/CHRONICLE.md). La ficha del análogo permite inspeccionar su fuente. Los puntos representan localizaciones de catálogo. No se fusionan incidentes por proximidad.

## Búsqueda en GlobFire completo (12,57 M) bajo demanda

La opción **GlobFire · completo** reutiliza los binarios anuales existentes (`atlas/global-atlas/index.json`, `atlas/geography/countries.json`, `atlas/points/YYYY.bin`, `atlas/countries/YYYY.bin` y `atlas/global-atlas/YYYY.json`) sin duplicar activos ni descargar los 24 años (~148 MB) al abrir el panel:

- **Sin descarga automática masiva:** al seleccionar el catálogo solo se leen los metadatos (~7 KB) para mostrar el recuento exacto de registros y el tamaño estimado (~5–6 MB por año). Por defecto propone el año de la ficha (1 año) y ofrece atajos rápidos (año de ficha, 3 años, 5 años, 2002–2025).
- **Streaming incremental cancelable:** el [motor de flujo](../../frontend/src/modules/compare/globfire.ts) dentro de [compare.worker.ts](../../frontend/src/modules/compare/compare.worker.ts) procesa un año cada vez con `AbortController`, publica resultados parciales en vivo tras cada año y mantiene un caché LRU acotado a 3 años (~30 MB máx.) para re-filtrar rangos cortos sin redescargar. Cancelar detiene la descarga inmediatamente y conserva los resultados ya escaneados etiquetados como parciales. Si algún año falla por red o HTTP, se informa explícitamente sin descartar los años válidos.
- **Metodología comparable y límites explícitos:** solo emplea las 5 variables presentes en el registro puntual (`ha`, `month`, `lat`, `span`, `year`). El filtro *Varios mapas* no está disponible en el escaneo completo porque requeriría descargar los 153 MB de `days/YYYY.bin`; en su lugar, tras encontrar los `k` mejores análogos se ofrece un botón explícito bajo demanda para cargar `days/YYYY.bin` únicamente de los años presentes en los resultados y reconstruir sus curvas MODIS FLC1.
- **Cuantiles y sensibilidad en una sola pasada:** las distribuciones globales usan acumuladores acotados en memoria (< 400 KB) con cuantiles exactos para `ha`, `span`, `month` y `year` (y resolución de 0,01° para `lat`), y la prueba de sensibilidad *leave-one-out* se calcula simultáneamente en la misma pasada sin re-descargar los archivos.

## Exploración multivariable

- **Perfiles y pesos por variable:** cada variable activa admite peso `0,5×`, `1×`, `2×` o `3×` (con perfiles rápidos por catálogo). Con todos los pesos a `1×` la fórmula coincide exactamente con la media simple original.
- **Filtros geográficos y estacionales:** además de país, anteriores al inicio, rango de área y años, permite filtrar por radio geográfico (`≤250`, `500`, `1.000`, `2.500 km`, con poda espacial por celda de 1° en GlobFire completo) y ventana estacional circular (`±1`, `±2`, `±3` meses).
- **Explorador 2D (X × Y):** diagrama interactivo con cualquier par de variables del catálogo, fondo de candidatos (todos si `≤300` o muestra determinista de 300 de `N` etiquetada), análogos clicables, caso de consulta y medianas.
- **Perfil multivariable de análogos:** lista ordenable (`d`, `ha`, `h`, `año`) con barras apiladas de aportación ponderada por variable para identificar qué dimensión explica cada diferencia.

## Reproducción

Ejecutar desde la raíz. `ATLAS_ROOT` señala el árbol con `frontend/public/atlas` ya preparado. El muestreo necesita Modal configurado; la construcción de pools, pruebas Python y pruebas web no llaman a Modal.

```sh
modal run pipeline/analogs/world.py --root "$ATLAS_ROOT"
python3 -m pipeline.analogs.build "$ATLAS_ROOT"
ATLAS_ROOT="$ATLAS_ROOT" python3 -m unittest pipeline.analogs.test_build
cd frontend
node --test src/modules/compare/engine.test.mjs
node src/modules/compare/panels.test.mjs
MOBILE=1 node src/modules/compare/panels.test.mjs
```

El ensayo de paneles monta los componentes con React y MapLibre reales y peticiones interceptadas por Playwright. Comprueba los 4 catálogos rápidos, el modo GlobFire completo bajo demanda (sin descarga automática, escaneo real de `points/`, cancelación a mitad de rango, carga bajo demanda de `days/` FLC1, errores parciales y totales), la exploración multivariable (pesos, dispersión 2D, perfil multivariable, filtros de radio y estación), la restitución del mapa, traducción ES/EN/PT, exportación JSON y anchos de 300, 360 y 430 px, con y sin emulación táctil.

Publicar `data/cache/v2/analogs/` bajo `atlas/v2/analogs/`. Los binarios anuales de GlobFire ya se publican bajo `atlas/points/`, `atlas/countries/`, `atlas/global-atlas/`, `atlas/geography/` y `atlas/days/`. CORS es necesario si se sirven desde otro origen.

## Muestreo y coste (muestra rápida)

El trabajo CPU [fireline-analog-v2](https://modal.com/apps/alejandrotreny100/main/ap-dIjNw3S7D0fyZOtIqRxKCY) lee únicamente copias preparadas de puntos, códigos de país, rejillas y fechas FLC1. Máximo cuatro contenedores, un núcleo y 1 GiB por tarea. El informe horario de Modal para la ejecución del 12 de diciembre de 2026 registró **0,00074208 USD** antes de créditos (13,5143 s internos en 24 tareas).

El trabajo valida que los tamaños de los registros suman 424.565.217 celdas y produce recuentos exhaustivos anuales por superficie con límites inferiores 0, 200, 1.000 y 10.000 ha. La interfaz separa estos totales del análisis muestral. Se eligen sin reemplazo `ceil(n/256)` índices por año en orden del registro mediante `random.Random(20261212 + año)`. La muestra rápida calcula vecinos exactos dentro de esa muestra; para vecinos exactos en el censo completo de un año o rango existe el modo **GlobFire · completo**.

## Distancia y controles

La [función de ordenación](../../frontend/src/modules/compare/engine.ts) excluye la identidad actual, normaliza el prefijo `es-effis-` y conserva el año como parte del identificador global. Los filtros por país, año de inicio, área, radio, ventana estacional y disponibilidad de series se aplican conjuntamente. *Anteriores* exige que el día final sea estrictamente anterior al inicio de la consulta y rechaza registros de precisión anual. No acredita disponibilidad histórica.

La distancia calcula la media ponderada de diferencias absolutas divididas por escalas fijas y limitadas a 1. El mes usa el arco menor sobre 12 meses. El área usa `log₁₀(ha)` y el intervalo `log₁₀(1 + horas)`. Las escalas son 1 (área e intervalo log₁₀), 6 meses, 30° de latitud, 20 años, 20° de pendiente, 1.500 m, 30 km/h, 20 °C, 60 puntos de humedad, 100 puntos de cobertura y 1 de compacidad. Las variables ausentes en la consulta quedan fuera. Se exige al menos la mitad de las restantes en común y cada ausencia en el candidato cuesta 1 (ponderado). El modo completo exige todas. Los empates favorecen más observaciones compartidas y después el identificador.

La descarga JSON contiene criterios, escalas, pesos, cobertura (años escaneados, fallidos, cancelación, bytes), contribuciones, fuentes, coordenadas, series, tamaños de muestra, distribución, datos del explorador 2D y prueba de sensibilidad si se ejecutó.

Los histogramas comparan frecuencias relativas sobre los mismos 12 intervalos, en `log₁₀(1+x)` para área e intervalo. El rango intercuartílico describe dispersión condicionada a filtros y selección; no estima incertidumbre predictiva. Los sensores, la resolución, la definición de fechas y las poblaciones de partida difieren. Pueden existir registros del mismo fuego con otras claves.
