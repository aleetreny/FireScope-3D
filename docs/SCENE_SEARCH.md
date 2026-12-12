# Búsqueda bajo demanda de escenas satelitales históricas (antes / después)

Módulo de datos: `frontend/src/atlas/sceneSearch.ts` (TypeScript autocontenido, sin React, sin UI, sin dependencias externas ni secretos).
Pruebas reproducibles: `frontend/scripts/scene-search-test.mjs`.
Informe generado de verificación en vivo: `data/cache/scene-search/REPORT.md` y `data/cache/scene-search/report.json`.

## Qué resuelve

El atlas muestra una ortofoto nacional o el mosaico Sentinel-2 2016 como referencia geográfica de fondo y solo dispone de pares procesados antes/después para una fracción de los incendios. Para los millones de registros restantes, `sceneSearch.ts` permite que el navegador consulte **bajo demanda** (solo cuando el usuario lo solicita) archivos STAC públicos y sin clave, devolviendo hasta **3 escenas anteriores** y **3 escenas posteriores** a las fechas del incendio para cualquier coordenada `(lon, lat)` del planeta desde el **25 de julio de 1972** hasta hoy.

## Ver una escena en el terreno

El control **Antes / Después** es independiente del buscador de miniaturas. Para fichas fechadas desde 2016, `sceneLayer.ts` solicita bajo demanda un recorte georreferenciado de Sentinel-2 L2A. Las ortofotos de referencia pueden corresponder a otro año. El visor identifica cada adquisición histórica por plataforma, fecha y enlace al producto.

1. `sentinelCandidates` busca en el catálogo de Planetary Computer durante los 45 días anteriores al inicio o posteriores al final del intervalo documentado. Excluye los días del propio intervalo. Prueba hasta ocho candidatos por lado. El buscador independiente conserva la posibilidad de consultar Landsat y Earth Search.
2. La vista usa un recorte cuadrado en EPSG:3857 de unos 2 a 112 km de lado, con un máximo de 1.280 píxeles. Las dos fechas comparten encuadre. Si el recorte cruza el antimeridiano, queda fuera de Mercator o excede el tamaño máximo, el usuario puede consultar las escenas por separado.
3. El navegador pide la clasificación SCL y después, si alcanza el umbral, la imagen RGB del mismo producto. Acepta píxeles opacos con SCL 4, 5 o 6. Hace falta al menos un 80 % útil sobre **todo el recorte**. Un incendio pequeño puede quedar cubierto por nubes aunque el recorte pase la prueba. No se combinan fechas para rellenar huecos.
4. La primera escena válida se coloca sobre el relieve. Las zonas excluidas se marcan en gris. El fundido del 10 % exterior queda fuera del encuadre del incendio. El porcentaje se calcula antes del fundido. El aviso de servicio inaccesible se distingue de la ausencia de un candidato válido. Los cambios de color por sí solos no acreditan severidad.

En Losse (`effis-14935`) la consulta de control encontró una adquisición posterior del 15 de marzo de 2018 con 97 % útil. Ninguna de las ocho candidatas anteriores alcanzó el umbral. La disponibilidad y el orden pueden variar si el proveedor reprocesa su archivo.

Las pruebas de recorte, máscara y bordes se ejecutan desde `frontend/` con `node --experimental-strip-types --test src/atlas/sceneLayer.test.mjs`.

## Contrato fijo para la integración en el dashboard

```ts
export type Scene = {
  id: string
  time: string
  platform: string
  cloudPct: number | null
  url: string
  viewer?: string
  thumbnail?: string
}

export async function searchScenes(
  query: { lon: number; lat: number; start: string; end: string },
  signal?: AbortSignal,
): Promise<{ before: Scene[]; after: Scene[] }>
```

Exportaciones auxiliares sin coste para la UI y pruebas:
- `SceneQuery`, `SceneSearchResult`: alias de tipos del contrato.
- `CLOUD_PCT_SCOPE = 'tile'`: marca explícita de que `cloudPct` corresponde a la tesela/escena completa.
- `SCENE_CLOUD_NOTE`: nota lista para tooltips/leyendas aclarando que `cloudPct` es `eo:cloud_cover` de tesela y no nubosidad local sobre el foco.
- `clearSceneSearchCache()` y `sceneSearchCacheSize()`: limpieza e inspección de caché en memoria.

### Recomendaciones de integración en `Case.tsx`

- **Disparo bajo demanda**: no llamar en el montaje automático del caso; invocar al abrir la sección o pulsar el control de escenas históricas y pasar un `AbortController.signal` que se aborte al cambiar de caso o desmontar.
- **Etiquetado honesto de nubes**: mostrar `cloudPct` siempre como **nubosidad de tesela** (p. ej. `3.4 % tesela` / `3.4% tile cloud`), nunca como nubes locales sobre el perímetro.
- **Miniaturas (`<img>`)**: usar `<img src={scene.thumbnail} loading="lazy" />` **sin** `crossOrigin="anonymous"`. Los recortes de Planetary Computer y las vistas previas Sentinel-2 de Earth Search devuelven `Access-Control-Allow-Origin: *`, pero los enlaces de miniatura Landsat de Earth Search redirigen (HTTP 302) a S3 prefirmado de USGS sin cabecera `ACAO` (cargan correctamente en `<img>` normal, pero fallarían con `crossOrigin="anonymous"`).
- **Gestión de errores y modo sin red**:
  - Cancelación por `AbortSignal`: rechaza con `err.name === 'AbortError'` (ignorar en la UI).
  - Sin red o caída simultánea de ambos catálogos STAC: rechaza con `Error` y **no** se cachea el fallo, permitiendo reintento y distinguiendo claramente un error de red de una ausencia real de escenas.
  - Ausencia real de cobertura (p. ej. fechas anteriores a 1972 o mar abierto): resuelve `{ before: [], after: [] }`.

## Catálogos, sensores y visores verificados en vivo (2026-12-12)

Todas las consultas STAC son peticiones `GET` simples (sin *preflight* CORS `OPTIONS`), sin claves ni tokens en cliente.

| Servicio / Rol | Endpoint | Colecciones / Cobertura | CORS (`ACAO`) | Observaciones verificadas en vivo |
|---|---|---|---|---|
| **Microsoft Planetary Computer STAC** (primario para `\|lon\| < 177°` y pre-1982) | `planetarycomputer.microsoft.com/api/stac/v1/search` | `sentinel-2-l2a` (2015-06-27–hoy), `landsat-c2-l2` (1982-08-22–hoy), `landsat-c2-l1` (1972-07-25–2013-01-07) | `*` | 55–250 ms; soporta `fields` (~18–35 KB por respuesta) y `sortby=±properties.datetime`. **Falló en el antimeridiano** (`\|lon\| >= 177°`): su índice espacial omite teselas `MultiPolygon` que cruzan `±180°` (como `T01WCP`, `T01KAB` y `LC08 090014`). |
| **Element 84 Earth Search v1** (primario en `\|lon\| >= 177°` y respaldo automático global) | `earth-search.aws.element84.com/v1/search` | `sentinel-2-c1-l2a` (2015-06-27–hoy), `landsat-c2-l2` (1982-08-22–hoy) | `*` | 200–800 ms; soporta `fields` (~10–25 KB) y `sortby=±properties.datetime`. Divide e indexa correctamente geometrías `MultiPolygon` sobre `±180°`. |
| **Planetary Computer Data API · recorte local** (`thumbnail`, y `viewer` 1024 px para Landsat 1–7) | `planetarycomputer.microsoft.com/api/data/v1/item/crop/{w},{s},{e},{n}.jpg` | Sentinel-2 L2A, Landsat C2 L2 (L4–9) y Landsat C2 L1 (L1–3 MSS) | `*` | HTTP 200 `image/jpg` (20–68 KB a 384 px; 146–236 KB a 1024 px), recortado alrededor de `(lon, lat)` usando los parámetros de bandas y color del propio `rendered_preview` del ítem. |
| **Copernicus Browser** (`viewer` para Sentinel-2 L2A y Landsat 8/9 C2 L2) | `browser.dataspace.copernicus.eu/?zoom=...&lat=...&lng=...&datasetId=S2_L2A_CDAS\|LOTL2&fromTime=...&toTime=...` | Sentinel-2 L2A (`S2_L2A_CDAS`) y Landsat 8/9 L2 (`LOTL2`) global | N/A (navegación) | Verificado en Chrome real sin inicio de sesión (botón *Use anonymously*): carga teselas satelitales reales de esa fecha y zona en España, Australia y Chukotka (`179.96°E`). |

### Servicios descartados tras verificación en vivo

- **USGS LandsatLook STAC (`landsatlook.usgs.gov/stac-server`)**: devuelve `Access-Control-Allow-Origin: https://landsatlook.usgs.gov/stac-server`, por lo que los navegadores bloquean las peticiones `fetch` desde otro origen.
- **Planetary Computer `/api/data/v1/item/map`** (enlace `rel="preview"` de los ítems STAC): responde HTTP **501** (`"This Data API operation is not supported."`).
- **Copernicus Browser para Landsat 4–5 / 7 (`LTML2` / `LETML2`)**: no renderiza teselas de archivo TM/ETM+ (`0` respuestas del motor de proceso). Para Landsat 1–7 (1972–2013), `viewer` enlaza al recorte local de alta resolución (`1024×1024` JPEG) en Planetary Computer.
- **Copernicus Browser `explore` de Planetary Computer (`planetarycomputer.microsoft.com/explore`)**: requiere `searchId` registrados por `POST` en servidor para filtros de fecha exacta (`m=cql:<searchId>`); sin registro previo descarta el filtro de fecha.

## Arquitectura, límites de red y algoritmo de selección

### 1. Fechas de entrada (ISO con o sin hora)
- **Fecha de calendario (`YYYY-MM-DD`)**: `before` exige `time < YYYY-MM-DDT00:00:00Z` y `after` exige `time > YYYY-MM-DDT23:59:59.999Z`, evitando mezclar pasadas del propio día del incendio cuando se desconoce la hora.
- **Fecha y hora ISO (`YYYY-MM-DDTHH:MM[...][Z|±HH:MM]`)**: se respetan las horas exactas y husos horarios (por ejemplo `2015-08-04T02:00Z` en `euro-atlas` o `-08:00` en California), de modo que una pasada matinal anterior a la ignición cuenta válidamente como `before`.
- **Año (`YYYY`) o mes (`YYYY-MM`)**: los registros históricos solo por año (como los 2.194 valores `YYYY` de `spain-atlas`) acotan `before < YYYY-01-01T00:00:00Z` y `after > YYYY-12-31T23:59:59.999Z` sin inventar mes ni día.
- Si `start > end`, los límites se normalizan automáticamente; si el periodo termina en el futuro, `after` se recorta a la fecha actual.

### 2. Selección automática de sensores, ventanas y respaldo
- **Anterior a `1972-07-25`**: retorno inmediato `{ before: [], after: [] }` con **0 peticiones HTTP**.
- **`1972-07-25` a `1982-08-21`**: `landsat-c2-l1` (Landsat 1–3 MSS, 60 m, ventana inicial de 120 días, ampliación única a 180 días si está vacía).
- **`1982-08-22` a `2015-06-26`**: `landsat-c2-l2` (Landsat 4–8 TM/ETM+/OLI, 30 m, ventana inicial de 75 días, ampliación única a 180 días).
- **Desde `2015-06-27`**: consulta combinada `sentinel-2-l2a,landsat-c2-l2` (o `sentinel-2-c1-l2a,landsat-c2-l2` en Earth Search) en una única petición por lado (ventana inicial de 45 días, ampliación única a 120 días).
- **Ordenación por cercanía**: `before` envía `sortby=-properties.datetime` y `after` envía `sortby=+properties.datetime` con `limit=80`, evitando que el truncado en latitudes altas corte los días inmediatamente posteriores al incendio.
- **Enrutado por antimeridiano y tolerancia a fallos**: para `|lon| >= 177°` (y fechas `>= 1982-08-22`), se consulta Earth Search primero y Planetary Computer como respaldo; en el resto del mundo, Planetary Computer primero y Earth Search ante cualquier error HTTP/red/timeout o hueco de catálogo.

### 3. Control de peticiones, cancelación y caché en memoria
- **Caso habitual**: exactamente **2 peticiones GET en paralelo** (1 `before` + 1 `after`).
- **Tope estricto por llamada**: máximo **3 peticiones por lado** (6 en el peor caso, p. ej. mar abierto sin datos).
- **Concurrencia global**: semáforo FIFO de máximo **4 peticiones simultáneas** en vuelo en todo el módulo, con cancelación en cola por `AbortSignal` y *timeout* individual de **12 s**.
- **Caché LRU en memoria**: hasta **128 consultas** con TTL de **30 minutos**, clave por coordenada redondeada a 4 decimales (~11 m) y límites temporales normalizados. Devuelve clones defensivos para que la mutación externa no corrompa la caché.
- **Deduplicación en vuelo**: dos llamadas simultáneas con la misma clave comparten las mismas peticiones HTTP pero mantienen independencia total de sus respectivos `AbortSignal` (abortar un consumidor no cancela a los demás; si abortan todos, se cancela el `fetch` subyacente). Los errores y abortos nunca se cachean.

### 4. Filtrado, deduplicación y ranking
1. **Validación estricta**: descarta ítems fuera de límite temporal, pasadas nocturnas (`view:sun_elevation <= 0`), teselas Sentinel-2 casi vacías (`s2:nodata_pixel_percentage >= 98`) y cualquier geometría (`Polygon` / `MultiPolygon`, con desenrollado seguro sobre `±180°`) que no cubra `(lon, lat)`. Valores inválidos de `eo:cloud_cover` (p. ej. `-1`) pasan a `cloudPct: null`.
2. **Deduplicación por día**: colapsa teselas solapadas del mismo día UTC y constelación (p. ej. solape de filas WRS-2), priorizando Tier 1 (`T1`) sobre Tier 2 (`T2`), sensores sin fallo SLC-off, menor `nodata` y menor nubosidad de tesela; después conserva el mejor sensor por día UTC para ofrecer hasta 3 fechas distintas por lado.
3. **Puntuación (menor es mejor)**:
   `score = (cloudPct ?? 45) * 0.85 + daysGap * 1.15 + sensorPenalty + tierPenalty + nodataPct * 0.15`
   - `sensorPenalty`: Sentinel-2 L2A (10 m) = `0`; Landsat 4/5/8/9 y L7 pre-2003-05-31 (30 m) = `+10`; Landsat 1–3 MSS (60 m) = `+15`; Landsat 7 SLC-off (desde 2003-05-31) = `+28`.
   - `tierPenalty`: `+12` para Landsat C2 L2 Tier 2.
   - No se aplica un corte duro por nubes de tesela (p. ej. `< 20 %`), porque una tesela parcialmente nubosa puede estar completamente despejada sobre el foco del incendio.

## Caso de referencia: La Carolina (`2025-09-10`, `-3.618921, 38.280544`)

Resultado real verificado en vivo (`2` peticiones GET, `~200 ms`; segunda llamada desde caché: `0` peticiones):
- **Antes (`before`)**:
  1. `2025-08-30T10:56:19.024Z` · **Sentinel-2B** · `3.4 %` tesela (`30SVH`) · ficha STAC + Copernicus Browser + recorte local `384×384` JPEG (`68 KB`, `ACAO: *`)
  2. `2025-09-05T10:50:23.641Z` · **Landsat 9** · `5.2 %` escena (`200/034`, `T1`) · ficha STAC + Copernicus Browser `LOTL2` + recorte local JPEG
  3. `2025-09-04T10:56:05.765Z` · **Landsat 8** · `6 %` escena (`201/033`, `T1`) · ficha STAC + Copernicus Browser `LOTL2` + recorte local JPEG
- **Después (`after`)**:
  1. `2025-09-14T10:57:01.024Z` · **Sentinel-2C** · `0 %` tesela (`30SVH`) · ficha STAC + Copernicus Browser + recorte local JPEG
  2. `2025-09-16T10:57:21.024Z` · **Sentinel-2A** · `0 %` tesela (`30SVH`) · ficha STAC + Copernicus Browser + recorte local JPEG
  3. `2025-09-12T10:56:12.005Z` · **Landsat 9** · `0 %` escena (`201/033`, `T1`) · ficha STAC + Copernicus Browser `LOTL2` + recorte local JPEG

## Reproducción de pruebas

Desde `frontend/`:

```sh
# 1. Solo pruebas unitarias deterministas sin red (CI / entorno offline)
SCENE_SEARCH_OFFLINE=1 node scripts/scene-search-test.mjs

# 2. Suite completa: 11 unitarias + 17 casos reales globales + 18 verificaciones HTTP/CORS + Chrome real
node scripts/scene-search-test.mjs
# (Si el shell usa HTTPS_PROXY local, prefijar con NODE_USE_ENV_PROXY=1)

# 3. Verificación estática de TypeScript y ESLint
npx tsc -p tsconfig.app.json --noEmit
npx eslint src/atlas/sceneSearch.ts
```

Última ejecución verificada (`2026-12-12`): **11/11** pruebas unitarias (offline, cancelación, caché, deduplicación, failover 503, límites de concurrencia/peticiones, horas/husos, `sortby`, filtrado), **17/17** casos reales (España, Portugal, Australia, Bolivia, Botsuana, EE. UU., Siberia 68°N, 1994 Landsat 5, 2012 Landsat 7 SLC-off, 1979/1981 Landsat MSS, 1968 vacío sin peticiones, Chukotka/Fiji en antimeridiano `±180°`, coordenada `180.008°`, océano Pacífico vacío), **18/18** enlaces HTTP/CORS verificados en vivo y **Chrome real** (`0` errores CORS, `4/4` `<img>` decodificados y rechazo correcto en modo offline).

## Límites conocidos (transparencia técnica)

1. **Nubosidad de tesela ≠ nubes locales**: `cloudPct` refleja siempre el porcentaje `eo:cloud_cover` de toda la tesela Sentinel-2 (110×110 km) o escena Landsat (~185×185 km). No calcula cobertura nubosa local por píxel (`SCL` / `qa_pixel`) para mantener el presupuesto en 2 peticiones rápidas por incendio; la comprobación visual local se ofrece mediante el recorte `thumbnail` y el enlace `viewer`.
2. **Consulta por punto representativo en megaincendios**: el contrato recibe un único par `(lon, lat)`. En incendios de millones de hectáreas (como los de Australia o Sudamérica que abarcan varias teselas MGRS/WRS-2), las escenas devueltas cubren el punto representativo, no un mosaico de todo el perímetro.
3. **Antimeridiano y miniaturas de Earth Search**: para `|lon| >= 177°` (y cuando falla Planetary Computer), las escenas proceden de Earth Search, cuyas miniaturas son vistas generales de la tesela completa (`L2A_PVI.jpg` o miniatura USGS) en lugar del recorte local centrado en `(lon, lat)`. Además, si un incendio antiguo (Landsat 4–7) cae en Earth Search, `viewer` se omite (`undefined`) para no enlazar a un visor que no soporta ese sensor; siempre permanece el enlace estable `url` a la ficha STAC completa.
4. **Cobertura histórica anterior a Sentinel-2 y a Landsat**:
   - Antes de **1972-07-25** no existe archivo óptico orbital equivalente (devuelve listas vacías sin hacer peticiones).
   - Entre **1972 y 1982** (`landsat-c2-l1`, MSS 60 m), la resolución es menor, la imagen es falso color infrarrojo (MSS no tenía banda azul) y la densidad de archivo fuera de Europa/Norteamérica es más irregular.
   - Entre **noviembre de 2011 y abril de 2013** (entre el fin de Landsat 5 y el inicio de Landsat 8), el único sensor Landsat disponible es **Landsat 7 (SLC-off)**, que presenta franjas diagonales sin datos (~22 % de la escena); el módulo lo indica explícitamente en `platform` y lo penaliza frente a sensores limpios cuando coinciden.
   - Registros solo por año (`YYYY`): al desconocerse el mes exacto del fuego, las escenas `before`/`after` acotan el final del año anterior y el principio del año siguiente; no reflejan el día exacto del evento.
5. **Dependencia de servicios públicos de terceros**: la disponibilidad, latencia y políticas de cuota de Planetary Computer, Earth Search y Copernicus Browser son externas al atlas. La arquitectura mitiga cortes individuales con respaldo automático entre los dos catálogos STAC, caché en memoria y límites estrictos de peticiones, pero un corte simultáneo o un entorno sin conexión producirá un error controlado que la UI debe mostrar con opción de reintento.
6. **Sin capas raster descargadas en el mapa 3D**: este módulo entrega metadatos verificados, enlaces estables a fichas originales, miniaturas y enlaces de visor externo; no descarga ni reproyecta GeoTIFF/COG de múltiples bandas en cliente.
