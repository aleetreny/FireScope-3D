# PT-FireSprd v2 ↔ ICNF Áreas Ardidas: Cruce Reproducible y Conservador (155 reconstrucciones)

**Atribución y procedencia obligatoria.**
- **ICNF:** *ICNF, Áreas ardidas (desde 1975)*, WFS [`https://si.icnf.pt/wfs/areas_ardidas`](https://si.icnf.pt/wfs/areas_ardidas), descargado el **2026-12-12** (capas `BDG:ardida_2015` a `BDG:ardida_2024`; cada fila y `index.json` conservan el nombre exacto de capa y su URL `GetFeature` completa). Condiciones de uso: [`https://geocatalogo.icnf.pt/dados/condicoes_utilizacao.pdf`](https://geocatalogo.icnf.pt/dados/condicoes_utilizacao.pdf).
- **PT-FireSprd v2:** Benali et al. (2025), [`https://zenodo.org/records/16279793`](https://zenodo.org/records/16279793) (licencia **CC BY 4.0**).

> **Transparencia de no identidad (`is_identity_claim = false`):** Este cruce relaciona dos catálogos **estrictamente independientes** con metodologías, sensores, umbrales y definiciones temporales distintos: reconstrucciones de propagación de incendios (*PT-FireSprd v2*, 155 casos, 2015–2024) frente a la cartografía nacional oficial de áreas ardidas (*ICNF*, GeoParquet local `68.435` polígonos, 1975–2025). **Ninguna fila declara identidad de evento ni fusiona o deduplica catálogos**; todas las filas son candidatos conservadores auditables. No se deben sumar superficies ni recuentos entre catálogos.

---

## Metodología y salidas reproducibles

- **CRS de área equivalente:** `EPSG:3035` (*ETRS89-extended / LAEA Europe*). Las huellas completas de PT-FireSprd (polígonos fechados + no fechados de `L2_FireBehavior/PT-FireProg_v2.0_L2.shp`, `EPSG:32629 → EPSG:3035`, con respaldo automático a `data/processed/euro-atlas/cases/pt-*.json`) y los polígonos ICNF (`EPSG:4326 → EPSG:3035`) se sanean mediante `make_valid` restringido a geometrías poligonales antes de calcular intersección, unión, `IoU`, `cov_pt` (fracción de PT cubierta) y `cov_icnf` (fracción de ICNF cubierta).
- **Cruce por identificador:** se contrasta `incidentIds` de PT-FireSprd frente a `cod_anepc` (exacto) y `cod_sgif` (exacto y normalizado sin guiones bajos para 2022, p. ej. `2022_10_0042647` → `2022100042647`) en todo el archivo ICNF, distinguiendo `anepc_and_sgif`, `anepc_only`, `sgif_only`, `sgif_normalized` y `none`.
- **Expedientes divididos y complejos:**
  - *Divididos `1:N`* (`id_and_geometry_split_1toN`): PT declara `≥ 2` IDs o abarca componentes contemporáneos/sin fecha del mismo año con `cov_pt ≥ 0,05` y `cov_icnf ≥ 0,25` (calculando además `id_union_iou_epsg3035` y `combined_union_iou_epsg3035`).
  - *Compartidos `N:1` / `M:N` o divergencia ID–espacio* (`complex_shared_or_conflicting_perimeter`): dos o más reconstrucciones PT comparten un mismo polígono ICNF significativo (`cov_pt ≥ 0,15` o enlace por ID) o el registro enlazado por ID diverge severamente del solapamiento espacial dominante (`id_union_iou < 0,50` y otro polígono supera en `> 0,15` la cobertura de PT).
- **Discrepancias temporales:** las marcas UTC de ICNF (`start_utc`, `end_utc`) se comparan en fecha local `Europe/Lisbon` frente a `catalogueStart/End`, `zoneStart` y `start/end` de PT-FireSprd.
- **Privacidad (cero datos personales):** `PI_Local` queda excluido en origen y ausente en todas las salidas; únicamente se conservan unidades administrativas oficiales (`district`, `municipality`, `parish`) y métricas no personales, con verificación automática (`0` coincidencias de correo, teléfono portugués, NIF o código postal).

### Artefactos incluidos (`data/processed/portugal-links/`, total `278.013` bytes < `3 MB`)

| Archivo | Filas | Tamaño (bytes) | Descripción |
| --- | ---: | ---: | --- |
| [`pt_firesprd_icnf_summary.csv`](../data/processed/portugal-links/pt_firesprd_icnf_summary.csv) | 155 | 116.538 | Resumen 1 fila por reconstrucción PT-FireSprd (`pt-001`..`pt-155`), métricas `EPSG:3035`, clase conservadora, cardinalidad, pares compartidos y desfases de fecha. |
| [`pt_firesprd_icnf_candidates.csv`](../data/processed/portugal-links/pt_firesprd_icnf_candidates.csv) | 253 | 139.158 | Tabla par a par PT-FireSprd ↔ ICNF (`238` registros ICNF distintos) con tipo de enlace ID, métricas `EPSG:3035`, rol del candidato y URL WFS por capa. |
| [`index.json`](../data/processed/portugal-links/index.json) | — | 22.047 | Metadatos completos, atribución por capa (`BDG:ardida_2015`..`BDG:ardida_2024`), declaración de no identidad, cuantiles IoU, excepciones y SHA-256 de entradas y salidas. |
| [`SHA256SUMS`](../data/processed/portugal-links/SHA256SUMS) | 3 | 270 | Manifiesto verificable con `shasum -a 256 -c`. |

---

## Resultados globales (155 reconstrucciones PT-FireSprd)

- **Cobertura de enlace por ID:** **145 / 155** con enlace directo por `cod_anepc` / `cod_sgif` (`144` todos sus IDs enlazados, `1` enlace parcial en `pt-041`), **10 / 155** sin enlace por ID (`7` polígonos ICNF `no_sgif_link`, `2` IDs ausentes en ICNF con otro ID en el polígono dominante, `1` sin `Incident ID` en PT-FireSprd: `pt-145`).
- **Acuerdo geométrico equivalente (`EPSG:3035`):**
  - `id_union_iou_epsg3035` (`n = 145`): mediana **`0,9388`** (`p10 = 0,7596`, `p25 = 0,8773`, `p75 = 0,9885`, `p90 = 0,9998`, `min = 0,0063`, `max = 1,0000`).
  - `combined_union_iou_epsg3035` (`n = 155`): mediana **`0,9366`** (`p10 = 0,7891`, `p90 = 0,9998`, `max = 1,0000`).

### Clasificación conservadora de candidatos

| Clase conservadora (`link_class`) | Casos | % | Descripción |
| --- | ---: | ---: | --- |
| `id_and_geometry_1to1` | **130** | 83,9% | Enlace 1:1 por ID con `IoU ≥ 0,70`, sin componentes divididos ni perímetro compartido con otro caso PT. |
| `id_and_geometry_split_1toN` | **8** | 5,2% | Enlace por ID con expediente dividido `1:N` (múltiples IDs o componente contemporáneo/sin fecha absorbido). |
| `id_and_geometry_partial_1to1` | **2** | 1,3% | Enlace 1:1 por ID con cobertura parcial de extensión (`IoU < 0,70`; huella PT contenida dentro de un polígono ICNF mayor). |
| `complex_shared_or_conflicting_perimeter` | **7** | 4,5% | Complejos `N:1` / `M:N` con polígono ICNF compartido entre varias reconstrucciones PT o divergencia severa entre ID y geometría. |
| `spatial_only_unlinked_icnf` | **7** | 4,5% | Sin enlace por ID porque el polígono ICNF carece de vínculo SGIF (`no_sgif_link`), con `IoU ≥ 0,857`. |
| `spatial_only_id_or_date_conflict` | **1** | 0,6% | Sin enlace por ID; solapamiento espacial alto pero con distinto `cod_anepc` y fecha discrepante (`pt-014`). |
| `unmatched_or_weak_spatial` | **0** | 0,0% | Ninguna reconstrucción carece de candidato espacial en el mismo año. |
| **Total** | **155** | **100,0%** | **0 afirmaciones de identidad (`is_identity_claim = false`)**. |

---

## Excepciones verificadas

### 1. Expedientes divididos (`1:N`, 8 casos + `pt-027` sin ID)
- **Múltiples IDs en PT-FireSprd enlazados a 2 polígonos ICNF:**
  - `pt-155` (*VilaNovaPaiva_16092024*): `93980` + `93659` → `id_union_iou = 0,9999` (frente a `0,599` y `0,401` por separado).
  - `pt-038` (*Alcobaca_15102017*): `69743` + `69742` → `id_union_iou = 0,9147`.
  - `pt-084` (*Leiria_12072022*): `64049` + `64530` (`id_union_iou = 0,9450`) más un 3.º polígono `no_sgif_link` (`60711`, `181,8 ha`) → `combined_union_iou = 0,9949`.
  - `pt-039` (*Arganil_15102017*): `68894` + `67112` (`id_union_iou = 0,5211`) más `67104` (`3.672 ha` intersectadas).
- **Múltiples IDs en PT con solo 1 polígono en ICNF:** `pt-041` (*Alvaiazere_11082017*) declara 2 IDs (`2017100043917` / `2017050025201`); solo el primero existe en ICNF (`69732`), cubriendo el evento con `IoU = 0,9061`.
- **1 ID en PT pero 2+ polígonos ICNF contemporáneos:** `pt-007` (`0,9010 → 0,9534` al sumar `69183`), `pt-016` (`0,4366 → 0,7884` al sumar `71890`) y `pt-048` (`0,6087 → 0,8259` al sumar `69572`). En sin-ID, `pt-027` une `54539` + `54557` (`0,7784 → 0,8573`).

### 2. Complejos compartidos (`N:1` / `M:N`) y cobertura parcial (9 casos)
- **Águeda / Oliveira de Frades (15-oct-2017):** `pt-045` (`cov_pt = 97,9%`) y `pt-046` (ID ausente, `cov_pt = 98,8%`) ocupan dos mitades del mismo polígono ICNF `pt-icnf-ardida_2017-68197` (`21.086 ha`, `cod_anepc = 2017180056272`).
- **Sertã (15-oct-2017):** `pt-031` (`id_iou = 0,3423` con `67904`) solapa en un `55,2%` (`1.276 ha`) con `67901` (polígono primario de `pt-040`).
- **Complejo de Aveiro / Sever do Vouga (14–19-sep-2024):** `pt-140` enlaza por ID a un foco inicial de `36,7 ha` (`93603`, `IoU = 0,0063`) mientras el `98,2%` de su huella coincide con `93605` (`IoU = 0,8715`); `pt-143`, `pt-144` y `pt-145` (sin `Incident ID`, `99,9%` dentro de `93604`) se entrecruzan entre los polígonos `93605`, `93632` y `93604`.
- **Cobertura parcial `1:1`:** `pt-035` (*FigueiradaFoz_15102017*, `IoU = 0,6981`, `cov_pt = 98,6%`, `cov_icnf = 70,5%`) y `pt-044` (*Lousa_15102017*, `IoU = 0,6449`, `cov_pt = 98,6%`, `cov_icnf = 65,1%`).

### 3. Polígonos sin enlace SGIF y conflicto ID/fecha (8 casos)
- **7 `spatial_only_unlinked_icnf`:** `pt-001` (`0,936`), `pt-006` (`0,960`), `pt-008` (`0,911`), `pt-011` (`0,930`), `pt-012` (`0,874`), `pt-013` (`0,879`), `pt-027` (`0,857`) coinciden con cicatrices ICNF de 2015–2017 sin `cod_sgif`/`cod_anepc` ni fechas.
- **1 `spatial_only_id_or_date_conflict`:** `pt-014` (*Moncao_06092016*, ID `2016160025950` ausente en ICNF) solapa `pt-icnf-ardida_2016-71944` con `IoU = 0,8485`, pero dicho polígono porta otro identificador (`cod_anepc = 2016160025043`) y fecha 8 días anterior (`2016-08-29`).

### 4. Fechas discrepantes (`26` casos con señal: `7` ICNF sin fecha + `19` con desfase fechado)
- `pt-127` (*Pinhel_06082024*): ICNF `2024-08-06T14:55Z` coincide al minuto con `catalogueStart` (`0 d`), evidenciando la transposición día/mes (`+59 d`) en los polígonos y `zoneStart` (`2024-06-08`) de PT-FireSprd.
- `pt-118` (*CeloricoBeira_16082024*): ICNF `2024-08-16T09:54Z` contrasta con la errata de año `+2.922 d` en `zoneStart` (`2016-08-16`).
- `pt-082` (*Silves_25072022*): ICNF `2022-07-25` coincide con los pasos (`0 d`), señalando un adelanto de `+3 d` en `catalogueStart` (`2022-07-22`).
- `pt-152` (*Paredes_17092024*): ICNF `2024-09-17..18` (`IoU = 1,0000`) confirma las fechas invertidas en `Metadata.xls` (`2024-09-18..17`) y la recuperación geométrica de `type = 'P'`.
- `pt-151` (*Baiao_16092024*): `end_utc` de ICNF (`2024-11-25`) supera en `+69 d` el último paso activo (`2024-09-17`), reflejando cierre administrativo posterior. Otros desfases de fin `≥ 7 d` aparecen en `pt-081` (`+9 d`) y `pt-005`, `pt-068`, `pt-092` (`+7 d`).

---

## Reproducción y pruebas offline

```sh
# Reconstruir desde el GeoParquet local de ICNF y PT-FireSprd
data/cache/context/env/bin/python -m pipeline.portugal_links

# Verificar checksums SHA-256
(cd data/processed/portugal-links && shasum -a 256 -c SHA256SUMS)

# Ejecutar pruebas offline (sin data/cache/ ni data/raw/, compatible con GitHub Linux)
data/cache/context/env/bin/python -m pytest -p no:cacheprovider -v pipeline/tests/test_portugal_links.py
```

## Qué se sabía en cada mapa

La [tabla de los 1.028 pasos](../data/processed/portugal-evidence/steps.csv) conserva el reloj del polígono en UTC, la superficie cartografiada, la variación desde el paso anterior, la longitud del perímetro, el relieve y ERA5 a la hora entera anterior o coincidente. Son reconstrucciones retrospectivas. El cambio entre dos mapas también puede reflejar diferencias de cobertura. Una fila inicial carece de incremento y duración. Los campos ICNF con una fecha candidata se limitan a los 130 enlaces de código y geometría uno a uno.

El recuento FIRMS se refiere al rectángulo de la reconstrucción. La primera ventana va desde las 00:00 UTC del mismo día hasta el primer mapa, ambos incluidos. Las demás excluyen la hora del mapa anterior e incluyen la del actual. Un cero expresa ausencia de detecciones recuperadas en esa ventana. La disponibilidad y los pasos de los sensores limitan la comparación. Estas observaciones pueden corresponder a otros focos.

En [Pinhel](../data/processed/portugal-evidence/pinhel.json), el primer registro zonal y el inicio de ICNF coinciden a las 14:55 UTC y los perímetros alcanzan una IoU de 0,908. Pero el mapa usa el 8 de junio y tanto ICNF como el catálogo sitúan el inicio el 6 de agosto de 2024. A las 15:00 UTC, ERA5 estima 20,9 °C y 73 % de humedad relativa en junio frente a 31,5 °C y 35 % en agosto. Conservamos ambas consultas, sus fuentes y la cronología original. Se excluye interpretar ese contraste como causa del incendio.

Para reproducir la tabla, preparar los datos del [laboratorio](GIS.md) y el cruce anterior, y ejecutar `python -m pipeline.portugal_links.context`. La exportación del sitio incorpora las [notas de contraste](../data/processed/portugal-evidence/notes.json) en las fichas copiadas sin cambiar los datos de origen. También incluye cautelas sobre las tres comparaciones espectrales de MedEU que requieren contexto estacional.
