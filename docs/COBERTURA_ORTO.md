# Cobertura de ortofotos oficiales, validación de teselas y matriz de proveedores

Documento técnico de la Fase 1 de Fireline Atlas (base `c26eb36f`, auditoría empírica realizada el **2026-12-14**).

## 1. Política común de cobertura y lectura

Todas las ortofotos regionales y nacionales se rigen por las mismas reglas geográficas, **sin excepciones por identificador de incendio**:

1. **Separación de magnitudes.** El visor separa explícitamente la resolución nativa del producto (GSD publicado), el tamaño de píxel servido en la petición WMS/WMTS/XYZ, el nivel de zoom de cámara, la malla de elevaciones (`Mapterhorn` / `AWS Terrain Tiles`) y la fecha de adquisición del vuelo. La ortofoto se presenta siempre como **referencia geográfica**, nunca como escena del día del incendio.
2. **Selección y visibilidad por huella real.** En lugar de usar únicamente cajas rectangulares que invaden océano o países vecinos, [`orthoFootprints.ts`](../frontend/src/atlas/map/orthoFootprints.ts) define polígonos simplificados de tierra real para Madeira (Madeira, Porto Santo y Desertas), Portugal continental, Francia metropolitana y Córcega, EE. UU. (CONUS, Alaska y Hawái) y España:
   - `orthoRegionFor(entry)` en [`RegionalOrtho.tsx`](../frontend/src/atlas/RegionalOrtho.tsx) valida país + huella real con margen costero/fronterizo acotado; si un registro carece de código ISO de país (p. ej. catálogos globales o geometrías importadas), resuelve únicamente por huella real respetando PNOA en la frontera española.
   - `inView()` evalúa la intersección real entre el encuadre de cámara y la huella (`footprintInBox`). Si el usuario desplaza la cámara hacia mar abierto entre Madeira y Porto Santo o cruza la frontera hacia España desde Portugal, la capa pasa limpiamente a `away` y deja de solicitar teselas vacías.
3. **Orden de capas y transición.** La ortofoto regional se instala sobre `pnoa` y `sat` y por debajo de `land-grass`, `hills`, etiquetas y todas las capas del incendio (`case-*`), entrando de forma continua a partir de `ORTHO_MINZOOM = 11` (solo sobre mapa base satélite).

---

## 2. Verificación oficial de Madeira (DROTe 2023 · NdD1)

Auditoria realizada sobre las muestras de referencia (`data/cache/camacha-check/`), capacidades WMS (`service.xml`), registro ISO 19115/INSPIRE en SNIG (`metadata.xml`, UUID `08c3bd64-ccd2-4bde-a8b2-b915bff64dd9`) y peticiones reales al servicio oficial.

| Campo | Valor verificado |
|---|---|
| **Producto oficial** | *Ortofotomapas da Região Autónoma da Madeira – 2023* (NdD1, escala 1:2000, EMQ planimétrico < 0,20 m) |
| **Productor / Titular** | Direção Regional do Ordenamento do Território (`DROTe` · Governo Regional da Madeira) |
| **Servicio OGC** | WMS 1.3.0 `https://irig-sig.madeira.gov.pt/ows/pg/qwc_config/DIR_orto_mosaico` (sin WMTS: `SERVICE=WMTS` devuelve `ServiceException` de 170 B) |
| **Capa utilizada** | `LAYERS=Ortos` (grupo oficial compuesto por `madeira_p1`, `madeira_p2`, `madeira_p3`, `madeira_p4`, `portosanto` y `desertas`) |
| **Formato servido** | `FORMAT=image/png&TRANSPARENT=TRUE`, `tileSize: 512`, petición `512×512` (1×) / `1024×1024` (HiDPI), vista previa automática `384×384` (`tileSize: 2048`), `maxzoom: 19` |
| **GSD nativo vs servido** | **10 cm** nativo (cámara Vexcel UltraCam Eagle 4.1). A latitud 32,7° y `z=19`, `512 px` entrega ~12,6 cm/px y `1024 px` ~6,3 cm/px |
| **Fechas de vuelo** | **2023-06-20 a 2023-10-05** (creación `2023-10-25`, revisión/publicación `2024-08-19`). Nota en Camacha (`effis-216098`, incendio del `2023-04-01`): el vuelo es posterior al incendio y la UI muestra `jun–oct 2023` / `Jun–Oct 2023` / `jun–out 2023` |
| **Proyección / CRS** | Nativo `PTRA08-UTM/ITRF93 (EPSG:5016)`. El WMS sirve directamente `EPSG:3857` (usado por el cliente), `EPSG:4326`, `CRS:84` y `EPSG:5016` |
| **Licencia y acceso** | Conjunto de Datos de Elevado Valor (**HVD**, Reglamento de Ejecución (UE) 2023/138). Metadatos ISO 19115 SNIG: `No conditions apply` (`Acesso e uso sem condições`) y `noLimitations` (`Acesso público sem restrições`). *Nota*: el XML de `GetCapabilities` conserva el valor por defecto de QGIS `<Fees>conditions unknown</Fees>` con `<AccessConstraints>None</AccessConstraints>` |
| **Atribución** | Escritorio: `Ortofotos 2023 © DROTe – Região Autónoma da Madeira · HVD` · Móvil: `Ortos 2023 © DROTe Madeira` · Enlace: [registro oficial SNIG](https://snig.dgterritorio.gov.pt/rndg/srv/api/records/08c3bd64-ccd2-4bde-a8b2-b915bff64dd9) |
| **CORS y transporte** | `Access-Control-Allow-Origin: *`, HTTP/2, sin API key. Latencia medida en Camacha (z16/z19): `384 px` 165 KB / 474 ms, `512 px` 361–434 KB / 515–580 ms, `1024 px` 906 KB–1,43 MB / 783–1.035 ms; ráfaga de 8 peticiones paralelas 8/8 HTTP 200 en 125–590 ms |
| **Huella real verificada** | Cubre **Ilha da Madeira** (74.182 ha, 39/39 registros EFFIS de Madeira incluidos Camacha `effis-216098`, Serra de Água `effis-238789`, Ponta do Pargo `effis-222534` y Porto Moniz `effis-223661`), **Porto Santo** (4.270 ha) e **Ilhas Desertas** (1.378 ha). **Excluye Ilhas Selvagens** (presentes en `Concelhos` hasta 30,01°N pero vacías en `Ortos`: PNG 100 % transparente de 1.117 B) y mar abierto interinsular |

### Por qué `image/png&TRANSPARENT=TRUE` y no `image/jpeg`

Las sondas en vivo sobre `LAYERS=Ortos` demostraron que:
- Con `FORMAT=image/jpeg`, las teselas fuera de las islas (mar abierto entre Madeira y Porto Santo, oeste de Madeira, Selvagens) devuelven **HTTP 200 `image/jpeg` de 4.723 B completamente blanco opaco**, que pintaría rectángulos blancos sobre el Atlántico y las costas.
- Con `FORMAT=image/png&TRANSPARENT=TRUE`, el borde costero (p. ej. costa de Porto Santo: 64,9 % transparente, 0 % blanco) se funde limpiamente sobre el mosaico EOX y las teselas puramente oceánicas devuelven PNG RGBA 100 % transparente (1.117 B a 512 px).

### Observaciones operativas verificadas (TLS y WAF)

1. **Cadena TLS**: `irig-sig.madeira.gov.pt` sirve certificado Let's Encrypt `YR1 -> ISRG Root YR -> ISRG Root X1` (válido con código 0 en Chrome, Safari, Firefox y OpenSSL de macOS; entornos Node con almacén CA embebido antiguo pueden rechazarlo si no confían en `ISRG Root YR`).
2. **Filtro WAF para `HeadlessChrome`**: El servidor de Madeira antepone un WAF (`Set-Cookie: cookiesession1=...`) que responde `HTTP 500 text/html` (35.683 B, sin cabecera CORS) cuando `User-Agent` contiene literalmente `HeadlessChrome`, mientras que **Chrome estándar** (tanto versión 131 como 158), `curl` y `Python` reciben `HTTP 200 image/png` con `Access-Control-Allow-Origin: *`. En caso de bloqueo o caída, el cliente mantiene el fondo EOX 2016 y ofrece el botón `Reintentar` sin errores de consola no controlados.

---

## 3. Matriz territorial de proveedores

| Territorio | Proveedor y producto | Estado | Protocolo y URL | GSD / Fechas | Max zoom | CORS / Clave | Licencia | Comportamiento fuera de huella y límites |
|---|---|---|---|---|---|---|---|---|
| **Madeira (PT-30)** (Madeira, Porto Santo, Desertas) | **DROTe Madeira** · Ortofotomapas 2023 NdD1 (`Ortos`) | **Integrado** | WMS 1.3.0 PNG transp. `irig-sig.madeira.gov.pt/ows/pg/qwc_config/DIR_orto_mosaico` | 10 cm · jun–oct 2023 | 19 | `*` / Sin clave | HVD (UE 2023/138) · sin condiciones (SNIG) | PNG 100 % transp. (1.117 B) en mar/Selvagens; WAF rechaza `HeadlessChrome` |
| **Portugal Continental** | **DGT** · Ortos 2025 Portugal Continente (`Ortos2025-RGB`) | **Integrado** | WMS 1.3.0 PNG transp. `cartografia.dgterritorio.gov.pt/wms/ortos2025` | 25 cm · 2025 | 19 | `*` / Sin clave | CC BY 4.0 | PNG 100 % transp. fuera; latencia variable observada (>12–25 s en picos), protegida por timeout + fallback |
| **España** (Península, Baleares, Canarias, Ceuta, Melilla) | **IGN España** · PNOA Máxima Actualidad (`OI.OrthoimageCoverage`) | **Integrado** (`style.ts`) | WMS 1.3.0 PNG transp. `www.ign.es/wms-inspire/pnoa-ma` | 15–25 cm · 2022–2025 | 19 | `*` / Sin clave | CC BY 4.0 | PNG 100 % transp. fuera (1.096 B en Cabreiro PT); requiere UA navegador estándar (403 a `Python-urllib`) |
| **Francia Metropolitana y Córcega** | **IGN France** · Géoplateforme `BD ORTHO®` | **Integrado** | WMTS JPEG `data.geopf.fr/wmts` (`PM`) | 20 cm · 2021–2025 | 19 | `*` / Sin clave | Licence Ouverte 2.0 (Etalab) | HTTP 404 fuera de cobertura; verificado en vivo en Losse (`effis-14935`: 40 teselas 200, 213 ms de media) |
| **Estados Unidos** (CONUS, Alaska, Hawái) | **USGS** · The National Map `USGSImageryOnly` (NAIP/HRO) | **Integrado** | ArcGIS XYZ JPEG `basemap.nationalmap.gov/.../MapServer/tile/{z}/{y}/{x}` | 0,3–1 m · ciclo NAIP 2024 | 16 (z17+=404) | `*` / Sin clave | Dominio público | HTTP 404 en `z >= 17` y fuera de EE. UU.; verificado en vivo en Antelope (`gofer-2021-antelope`: 53 teselas 200, 132 ms) |
| **Global (base)** | **EOX** · Sentinel-2 cloudless 2016 + **ESA WorldCover 2020** (Chukotka) | **Integrado** | WMTS JPEG `tiles.maps.eox.at` + WMTS PNG `wmts.terrascope.be` | 10 m · 2016 / 2020 | 14 | Refleja `Origin` / Sin clave | CC BY 4.0 | Techo físico de 10 m; teselas blancas en Chukotka sustituidas en `mosaic.ts`; nieve/océano uniformes conservados |
| **Azores (PT-20)** | `sig.azores.gov.pt`, `ide.azores.gov.pt`, `sig-ot.azores.gov.pt` | **Pendiente / inaccesible** | WMS candidatos | — | — | Error 502 | — | Los 3 endpoints públicos devolvieron `HTTP 502 Bad Gateway` el 2026-12-14. Los 5 incendios EFFIS de Azores conservan EOX 10 m sin control de ortofoto ni peticiones fallidas |
| **Ilhas Selvagens (PT-30)** | DROTe Madeira `Ortos` | **Sin cobertura** | — | — | — | — | — | Excluidas explícitamente de `MADEIRA_FOOTPRINT`; la capa `Ortos` devuelve vacío 100 % transparente |
| **Italia** | Geoportale Nazionale PCN `ortofoto_colore_12` | **Descartado** | WMS solo HTTP (`http://wms.pcn.minambiente.it`) | 50 cm · 2012 | — | Solo HTTP | Nacional | Bloqueado por contenido mixto en cliente HTTPS (`fireline-atlas.pages.dev`) y cobertura antigua (2012) |
| **Grecia** | Ktimatologio `wmsopen` | **Descartado** | WMS solo HTTP (`http://gis.ktimanet.gr`) | — | — | Timeout / solo HTTP | Nacional | Sin HTTPS y sin respuesta en sonda (timeout) |
| **Global (propietario)** | **Esri** · World Imagery | **Descartado** | ArcGIS XYZ `server.arcgisonline.com` | 0,3–1 m | 17 | Requiere suscripción/clave | ToS Esri (prohíbe uso sin clave y caché offline) | Inviable en política de coste cero y licencia abierta; además sirve placeholders grises HTTP 200 de 2.521 B en `z >= 18` |
| **Global (no comercial)** | **EOX** · Sentinel-2 cloudless 2025 | **Descartado** | WMTS `s2cloudless-2025_3857` | 10 m · 2025 | 14 | Refleja `Origin` | CC BY-NC-SA 4.0 | Restricción no comercial (NC) frente a CC BY 4.0 del mosaico 2016 |

---

## 4. Control de teselas vacías HTTP 200, mosaicos parciales, errores y demoras

Implementado en [`orthoTile.ts`](../frontend/src/atlas/map/orthoTile.ts), [`photo.ts`](../frontend/src/atlas/map/photo.ts) y [`mosaic.ts`](../frontend/src/atlas/map/mosaic.ts):

1. **Detección de respuestas HTTP 200 inválidas o vacías:**
   - **Cuerpo vacío (`0 B`) o MIME no imagen** (`text/xml`, `application/vnd.ogc.se_xml`, `text/html`): rechazado de inmediato.
   - **Estructura corrupta o truncada**: verificación en O(1) de bytes mágicos y marcadores de cierre (`IEND` en PNG, `FF D9` en JPEG, tamaño `RIFF/WEBP` en WebP) sobre todas las teselas independientemente de su tamaño; permite 1 reintento acotado ante cortes transitorios.
   - **Inspección de píxeles (`<= 32 KiB`)**: las ortofotos reales (50 KiB – 1,4 MiB) pasan por vía rápida con 0 ms de decodificación. Toda respuesta `<= 32 KiB` se decodifica (`createImageBitmap` + `OffscreenCanvas`/`canvas`) y clasifica:
     - `blank-white` (blanco sólido), `blank-black` (negro nodata) y `blank-gray` (gris neutro plano): rechazados siempre en proveedores de ortofoto (`retry = false`, sin tormenta de reintentos). En EOX se preserva nieve blanca (Groenlandia) y océano, rechazando negro nodata y transparencia total.
     - `transparent` (100 % `alpha === 0`): se calcula la caja WGS84 de la tesela a partir del `BBOX` `EPSG:3857`. Si la tesela cae **íntegramente dentro del núcleo terrestre** (`tileCoreInsideFootprint`), se rechaza como fallo HTTP 200 vacío. Si cae en borde costero o fronterizo fuera del núcleo terrestre, se acepta como transparencia legítima y se registra en `tileContent` para que un encuadre donde **todas** las teselas resulten 100 % transparentes (`content === 0`) sea rechazado por `coverage()` como `empty` → `failed` sin emitir crédito.
2. **Supresión de mosaicos parciales (cero dameros):**
   - `stagePhoto` mantiene dos niveles independientes del mismo producto (`overview` y detalle).
   - El nivel de detalle solo se muestra si alcanza cobertura `full` (100 % de las teselas requeridas cargadas con contenido real).
   - Si el detalle falla parcialmente o queda cubierto solo de forma heterogénea por padres mientras la vista previa está completa (`backing`), se mantiene visible únicamente la vista previa continua con estado `limited` y botón `Reintentar`.
   - Si ambos niveles fallan o quedan parciales, ambos se ocultan (`opacity 0`), no se muestra el chip de crédito y el mosaico satelital EOX inferior permanece intacto (`failed` + `Reintentar`).
3. **Demoras, cancelación y recuperación:**
   - Timeouts acotados por tipo de servicio: 9 s para vista previa WMS (`WIDTH=384`), 12 s para detalle WMS, 1 s / 1,8 s / 5 s para WMTS, 1,8 s / 5 s para XYZ, y 8 s / 5 s en `readMosaic`.
   - Cancelación inmediata mediante `AbortSignal` al cambiar de incendio, base o encuadre: las peticiones obsoletas abortan sin contaminar el contador de fallos (`outages`).
   - Circuit-breaker por host: pausa de 30 s ante HTTP 429 y de 8 s tras 5 fallos transitorios consecutivos; el botón `Reintentar` limpia la pausa y la caché de teselas transparentes del host y refresca ambos niveles.

---

## 5. Validación reproducible y evidencias

### Pruebas unitarias (Node)

```sh
node --test frontend/src/atlas/map/mosaic.test.mjs frontend/src/atlas/map/ortho.test.mjs
```

Resultado: **10/10 superadas** (~114 ms):
- Huellas reales de Madeira (Camacha, Serra de Água, Ponta do Pargo, Porto Moniz, Ponta de São Lourenço, Funchal, Porto Santo, Desertas vs mar abierto, Selvagens y Azores) y fronteras PT/ES/FR/US.
- Parseo canónico de coordenadas WMS/WMTS/XYZ y correspondencia de claves `readPhoto` ↔ `stagePhoto`.
- Clasificador estructural y de píxeles (PNG/JPEG truncados, XML disfrazado, transparente, blanco, negro, gris neutro, tesela costera mixta, nieve real).
- `readPhoto`, `readMosaic` y máquina de estados `stagePhoto` (rechazo de vistas 100 % transparentes, supresión de mosaicos parciales, recuperación con `retry()`).

### Compilación aislada y validación en Chrome WebGL con errores simulados

```sh
# 1. Compilación aislada en caché local (sin escribir en frontend/dist ni alterar datos compartidos)
mkdir -p data/cache/ortho-qa/build-run
(cd frontend && QA_ISOLATED=1 QA_OUT="../data/cache/ortho-qa/build-run" node scripts/build-pages.mjs)

# 2. Batería determinista con errores simulados (17 comprobaciones, escritorio 1440px y móvil 390px)
(cd frontend && \
  ATLAS_DIST="../data/cache/ortho-qa/build-run/client" \
  ATLAS_DATA="/ruta/solo-lectura/data/cache/staged" \
  QA_OUT="../data/cache/ortho-qa/sim" \
  node scripts/qa/chrome-run.mjs scripts/qa/ortho-verify.mjs)

# 3. Comprobación opcional contra proveedores en vivo
(cd frontend && \
  LIVE=1 \
  ATLAS_DIST="../data/cache/ortho-qa/build-run/client" \
  ATLAS_DATA="/ruta/solo-lectura/data/cache/staged" \
  QA_OUT="../data/cache/ortho-qa/live" \
  node scripts/qa/chrome-run.mjs scripts/qa/ortho-verify.mjs)
```

Evidencias registradas el **2026-12-14** sobre compilación aislada (`49.688.494` bytes, 3.224 archivos, `tsc --noEmit` y `eslint` con 0 errores):
- **Simulada (`ortho-verify.mjs`)**: **17/17 superadas** en 18 s:
  - Camacha (`effis-216098`) escritorio ES/EN y móvil PT (390×844), cambio Satélite ↔ Mapa, fechas de vuelo (`jun–oct 2023` / `Jun–Oct 2023` / `jun–out 2023`), GSD `10 cm`, desaparición del aviso de 10 m.
  - 6 fallos inyectados + recuperación por `Reintentar`: PNG 100 % transparente HTTP 200, JPEG blanco sólido HTTP 200, PNG negro sólido HTTP 200, XML `ServiceExceptionReport` HTTP 200, PNG truncado HTTP 200 y HTTP 503.
  - Supresión de mosaico parcial: detalle parcial sobre vista previa completa muestra solo la vista previa continua (`limited`); fallo espacial parcial en ambos niveles oculta ambos (`failed`) conservando EOX.
  - Costa de Madeira (`effis-223661`) con mar transparente en borde + desplazamiento a mar abierto entre Madeira y Porto Santo (`away`, crédito oculto).
  - Demora de 6 s en Madeira cancelada al cambiar rápidamente a Cabreiro (`effis-288054`), cargando DGT sin errores de página.
  - Contrastes regionales: DGT continental (`effis-288054`), IGN Francia Losse móvil (`effis-14935`), USGS NAIP Antelope (`gofer-2021-antelope`), Azores sin cobertura (`effis-272215`) e Italia sin cobertura (`effis-286236`).
- **En vivo (`LIVE=1`)**:
  - `live-losse-fr`: PASS (40 teselas HTTP 200, media 213 ms, detalle activo, crédito IGN).
  - `live-antelope-us`: PASS (53 teselas HTTP 200, media 132 ms, detalle activo, crédito USGS).
  - `live-azores-uncovered`: PASS (sin control regional, EOX 10 m activo, 0 peticiones a Madeira/DGT).
  - `irig-sig.madeira.gov.pt`: HTTP 200 `image/png` `ACAO: *` verificado por sonda directa con UA de navegador estándar (y ráfaga paralela 8/8 en 125–590 ms); en `HeadlessChrome` el WAF remoto responde HTTP 500 `text/html` y el visor degrada limpiamente a EOX.
  - `cartografia.dgterritorio.gov.pt`: respuesta HTTP 200 `image/png` `ACAO: *` verificada, con picos de latencia >12–25 s durante la ventana de prueba que disparan correctamente el timeout/fallback.

---

## 6. Integración y resolución comprobada

La edición `07a2e0b3` tiene 39 centros de EFFIS en Madeira. Los 39 entran en la huella regional y ninguno en la continental. Los cinco de Azores quedan fuera de ambas. Se contrastaron 47 teselas de la fuente real, con CORS, incluyendo mar, Madeira, Porto Santo, Desertas, Selvagens y la aproximación a Camacha hasta z19. El contenido de las 47 coincidió con el esperado. Este muestreo verifica centros y bordes concretos. La respuesta de una tesela en otro momento puede cambiar.

Con el centro, la inclinación de 45°, la orientación y el zoom 15 fijos en Camacha se midió lo siguiente. La separación se refiere a la tesela central que llegó al cliente. Las dos últimas columnas corresponden a esa sesión de red y están sujetas a la carga del proveedor.

| Pantalla | Antes, EOX 2016 | Después, DROTe 2023 | Transferencia de ortofoto | Tiempo hasta detalle |
|---|---:|---:|---:|---:|
| 1440 × 900, 1× | 8,04 m/px | 2,01 m/px | 9,18 MB | 3,30 s |
| 390 × 844, 2× | 8,04 m/px | 1,01 m/px | 15,28 MB | 3,52 s |

La cámara del usuario no cambia para mejorar la cifra. La fotografía original tiene píxeles de 10 cm. En los dos dispositivos se muestreó el relieve de Camacha en una malla de 167 × 167 a unos 8 m. La exactitud vertical local y la incertidumbre del contorno siguen siendo independientes. La atribución se conserva en el panel, en el mapa y en la ventana móvil de créditos. Ponta do Pargo también se revisó a 390 y 1440 px, con el relieve, los 176 focos repartidos por minutos y los topónimos sobre la costa.

### Otras elevaciones consideradas

- El [modelo fotogramétrico de 5 m de DROTe](https://dados.gov.pt/en/datasets/modelo-digital-do-terreno-mdt-do-arquipelago-da-madeira-5-m) incluye todo el archipiélago. El catálogo consultado indicaba licencia sin especificar. Hacen falta condiciones de reutilización claras, una distribución numérica con referencia vertical comprobada y una verificación de bordes antes de mezclar alturas.
- El [modelo de 10 m de la isla](https://dados.gov.pt/pt/datasets/modelo-digital-do-terreno-mdt-da-ilha-da-madeira) tiene una malla más espaciada que las muestras servidas en Camacha. Eso por sí mismo no decide su exactitud.
- La [cartografía LiDAR de la DGT](https://smos.dgterritorio.gov.pt/cartografia-de-base) ofrece modelos de terreno y superficie para Portugal continental. No se extrapola a Madeira. Un modelo de superficie que incluye árboles y edificios tampoco se intercambia automáticamente con uno de suelo.
- [Mapterhorn](https://mapterhorn.com/attribution/) agrega fuentes distintas. El formato [Terrarium](https://mapterhorn.com/data-access/) codifica alturas. Por sí solo no garantiza un datum vertical uniforme ni permite deducir un error de levantamiento en la parcela. Se comparan desniveles de una misma malla y se indica el proveedor efectivo. No se ajustan cotas a un geoide supuesto.

El catálogo de fuentes de la aplicación, el espejo de pruebas y la tabla de [ortofotos regionales](REGIONAL_ORTHO.md) incluyen Madeira. Las pruebas próximas al límite de cobertura, con fallos del WMS y con recuperación del satélite, están descritas en [Validación](VALIDACION_ATLAS.md). Los informes locales de territorio están en `data/cache/producto/verify-region`. Las sesiones de red se guardan por separado de los ensayos con teselas controladas.
