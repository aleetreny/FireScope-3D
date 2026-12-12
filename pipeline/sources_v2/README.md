# Fuentes y verificación de Fireline Atlas v2

Corte de trabajo del 12 de diciembre de 2026. La [guía del expediente](../dossier/README.md) describe la consulta individual y las claves de los índices. La [edición analítica](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-science-v2) publica los índices de puntos, las relaciones entre registros, 398.849 filas de mediciones y control de calidad y el agregado brasileño de MapBiomas. La [edición para el explorador](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-research-v2) contiene los expedientes y la distribución del lector Python. Ninguna exige credenciales para consultar los resultados. Las API de ingesta sí pueden requerirlas.

## Reproducción

Ejecutar desde la raíz con Python 3.12, las dependencias de [requirements.txt](requirements.txt), `curl`, acceso a Modal y un árbol de insumos de Atlas ya preparado. Definir `A` como la raíz de ese árbol, que contiene `data/{cache,raw,processed}` y `frontend/public/atlas`. Se leen los índices, escenas, datos cronológicos, geometrías GWIS, exportaciones EFFIS e ICNF, archivos FIRMS, tablas de correspondencia y estudios del laboratorio. El manifiesto `provenance.json.gz` contiene los nombres relativos y las huellas de la edición usada. Las entradas grandes de Atlas se obtienen mediante sus pipelines previos.

Usar un directorio de salida vacío al cambiar de edición. Los descargadores reutilizan archivos completos al reanudar la misma edición. Los servicios NRT, catálogos STAC y rutas `latest` son mutables. Una nueva consulta puede diferir de este corte. Los hashes permiten detectar el cambio. No mezclar páginas de fechas distintas en un catálogo dinámico.

```sh
python -m pipeline.dossier.scale "$A"
for src in ca.zip au.zip mtbs.zip nbac.zip pop.zip br.zip nifc feds
do
  python -m pipeline.sources_v2.fetch "$src"
done
python -m pipeline.sources_v2.records ca au mtbs nbac nifc feds
python -m pipeline.sources_v2.atlas "$A" atlas cems icnf effis ics209
python -m pipeline.sources_v2.context "$A" br worldpop stac era VNP64A1 SPL3SMP_E GEDI02_A
python -m pipeline.sources_v2.exposure "$A" population
python -m pipeline.sources_v2.exposure "$A" unlabelled
python -m pipeline.sources_v2.exposure "$A" buildings
python -m pipeline.sources_v2.recovery
python -m pipeline.sources_v2.reference "$A"
python -m pipeline.sources_v2.radar
python -m pipeline.sources_v2.geos "$A"
python -m pipeline.sources_v2.cover
python -m pipeline.dossier.resolve "$A"
python -c 'from pipeline.sources_v2.delivery import lookup; lookup()'
python -m pipeline.sources_v2.jobs
python -m pipeline.sources_v2.tiles
python -m pipeline.sources_v2.fireweather
python -m pipeline.sources_v2.soil_jobs
for mode in nasa tiles fwi regional
do
  python -m pipeline.sources_v2.earth "$mode"
done
python -m pipeline.sources_v2.soil
python -m pipeline.sources_v2.measurements
python -m pipeline.dossier.export "$A" all
python -m pipeline.sources_v2.qa
python -m pipeline.dossier.verify
python -m pipeline.sources_v2.delivery "$A"
python -m unittest pipeline.dossier.test_dossier pipeline.sources_v2.test_sources
```

`scale` utiliza hasta seis CPU concurrentes en Modal para los archivos públicos por año. `earth`, `soil`, `geos` y `cover` utilizan hasta dos contenedores CPU por función. El nombre de la aplicación temporal es `fireline-dossier-v2`. Solo `earth` y `soil` necesitan el secreto de Modal `firescope-earth-apis` para archivos protegidos de NASA y solicitudes EWDS. Las funciones limitan el destino a los proveedores oficiales. Los identificadores CMR y los enlaces de catálogo son públicos. Solo se guardan las observaciones seleccionadas, sus metadatos y huellas. Planetary Computer emite un permiso de lectura anónimo temporal que se usa en memoria. Los manifiestos no guardan cabeceras, URLs firmadas ni rutas de usuario. El coste medido por aplicación se puede recuperar el mismo día mediante el comando siguiente.

```sh
modal billing report --for today --resolution h --csv | awk 'NR==1 || /fireline-dossier-v2/' > data/cache/v2/modal-cost.csv
```

La estimación de `world/compute.jsonl` solo cubre el tiempo del cálculo anual. El CSV de facturación incluye los intentos fallidos y los tiempos de espera facturables. El informe horario del corte arroja **0,2569036 USD** para esta aplicación, antes de créditos y sujeto a la consolidación de Modal. No publicar los directorios de trabajo, logs, descargas originales ni entornos.

## Cobertura, procedencia y permisos

[catálogo](catalog.py) contiene enlaces, atribuciones y versiones de cada fuente. [fetch.py](fetch.py) fija las direcciones de descarga y los campos de ArcGIS. El campo de licencia de cada producto se conserva en `web/sources.json`. Cuando una licencia depende de los materiales originales se conserva el aviso del proveedor. El acceso público a un servidor por sí solo no establece permisos de redistribución.

| Producto | Ingesta de este corte y límites | Atribución o condiciones |
|---|---|---|
| GlobFire y Chronicle | 12.567.011 registros de 2002–2025, 424.565.217 celdas. 109.339 tienen fechas en conflicto. 143.384.347 asociaciones FIRMS, incluidas las de baja confianza. Los días MODIS son retrospectivos. | [JRC GWIS](https://gwis.jrc.ec.europa.eu/apps/country.profile/downloads), CC BY 4.0. [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/) y MCD64A1.061, conservar citas. |
| EFFIS, ICNF y Copernicus EMS | 109.675 perímetros, 68.435 registros portugueses y 480 entregas rasterizadas a 120 m. Una entrega puede contener varios fuegos. Se conservan la fecha de captura, la entrega y la cobertura evaluada. | [EFFIS](https://forest-fire.emergency.copernicus.eu/applications/data-and-services), crédito a la UE y al JRC. [ICNF](https://geocatalogo.icnf.pt/dados/condicoes_utilizacao.pdf), condiciones propias. [CEMS](https://mapping.emergency.copernicus.eu/), datos Copernicus modificados. |
| PT-FireSprd, MedEU, GOFER y casos individuales | 155, 103 y 28 estudios, además de Ourense, Larouco y Pinhão. Los productos de visualización tienen generalización y distinta cobertura temporal. Hay 302 registros EGIF y 1.097 de Bombers. | CC BY 4.0 según los registros Zenodo citados en el catálogo. Consultar condiciones de MITECO y Generalitat para sus fichas e informes. |
| Estados Unidos | 31.515 perímetros [MTBS](https://www.mtbs.gov/) desde 1984, 43.665 [NIFC WFIGS](https://www.arcgis.com/home/item.html?id=5e72b1699bf74eefb3f3aff6f4ba5511) y 34.622 resúmenes [ICS-209-PLUS](https://doi.org/10.6084/m9.figshare.19858927.v3). Incluye quemas prescritas. MTBS prioriza grandes incendios. NIFC puede revisar atributos. ICS conserva los máximos publicados. | Citar MTBS de USGS y USDA Forest Service. NIFC advierte que la información cambia y no ofrece garantía. ICS-209-PLUS CC BY 4.0. |
| Canadá | 48.571 polígonos CNFDB de 1972–2024 y 1.955 piezas de NBAC 2025, con 1.935 códigos GID distintos. La fecha de aviso puede diferir de la ignición. | [Natural Resources Canada](https://cwfis.cfs.nrcan.gc.ca/datamart), [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada). |
| Australia | 345.345 registros nacionales v4 de 1898–2025. Se excluye la capa adicional solapada. Hay quemas prescritas y fechas incompletas. | [Geoscience Australia](https://www.arcgis.com/home/item.html?id=524e2962bd8b4968b8df9f9774345926), CC BY 4.0. |
| NASA FEDS | 110.277 observaciones de 12 horas en el servicio NRT consultado, 2025–2026. Los códigos de fuego se repiten. En 2.436 filas RussiaEast la latitud devuelta es negativa y la región está fuera del alcance norteamericano descrito. Se mantienen los ID sin coordenadas, geometría, enlaces ni exposición. Otras 48 carecen de posición. | [NASA Earthdata, Wildfire Tracking Lab, Chen et al.](https://gis.earthdata.nasa.gov/portal/rest/services/FireTracking/Fire_Events_Data_Suite_Fire_Perimeters_nrt/MapServer/0), datos abiertos NASA. |
| MapBiomas Fogo | 4.592 observaciones no vacías por bioma, clase y año, 1985–2025, de la hoja oficial de cobertura 11. Uso contextual en `context/mapbiomas.parquet`. No se imputan superficies a incidentes. Acceso directo al ráster GCS denegado. | [MapBiomas Brasil](https://brasil.mapbiomas.org/estatisticas/), CC BY 4.0. |
| ESA WorldCover y Dynamic World | WorldCover 2021 v200 en las huellas del laboratorio. Se obtuvieron muestras en 767 de las 776 ventanas. En las nueve entregas de la isla de Ámsterdam la tesela S39E075 devuelve 404. Las claves `wcWindow_*` corresponden a códigos de clase sobre centros de celda en una ventana de 256 × 256 del mosaico de anclaje, truncada en el borde. El recuento de soporte es `wcValid`. No representa una fecha histórica específica. Dynamic World requiere acceso a Earth Engine y queda fuera de esta edición. | [ESA WorldCover](https://doi.org/10.5281/zenodo.7254221), CC BY 4.0. [Dynamic World](https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_DYNAMICWORLD_V1) no se sustituye por otra clasificación. |
| GHSL, WorldPop y OSM | Dos muestras separadas por punto de referencia en 2020. Resolución nominal de 1 km. WorldPop usa 235 rásteres nacionales y exige una única tesela válida cuando falta el país. Edificios OSM a 1 km en Ourense, Covilhã y EFFIS 281119. Son 6, 1 y 21 polígonos actuales respectivamente. La completitud varía. | [GHS-POP](https://human-settlement.emergency.copernicus.eu/ghs_pop2023.php) y [WorldPop](https://hub.worldpop.org/rest/data/pop/wpgp), CC BY 4.0. © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0 vía Geofabrik. |
| ERA5-Land y FWI | 296 series horarias de temperatura y humedad 0–7 cm. CEMS histórico consolidado v4.1 en malla de 0,25°, inicio registrado en regiones de Europa, Norteamérica y Australia, 2015 a agosto de 2026. FWI indexa peligro meteorológico. Se obtuvieron 390.545 valores de inicio para 390.659 registros seleccionados. Se omiten las 114 celdas o fechas sin valor. Las series diarias de los tres casos tienen preferencia sobre el valor redondeado regional y se contrastan con tolerancia de 0,01. | [Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api), CC BY 4.0, servicio gratuito para uso no comercial. [Copernicus EWDS](https://ewds.climate.copernicus.eu/datasets/cems-fire-historical-v1), CC BY 4.0. |
| Sentinel-1 y Sentinel-2 | Earth Search aporta 2.335 escenas GRD en 296 casos y 2.760 L2A en 276, con ±7 días. Los recuentos STAC miden huellas. Para 296 casos se leen pares RTC VV reales de la misma plataforma, órbita, dirección, modo y malla, ventana de 2 km y ±30 días. Solo se aceptan ≥60 % de muestras positivas comunes y al menos diez. Tres series ópticas usan B8A, B12 y SCL 4/5 antes, después y cerca de un año. | Datos [Copernicus Sentinel](https://earth-search.aws.element84.com/v1) modificados. [Catalyst y Microsoft Planetary Computer RTC](https://planetarycomputer.microsoft.com/dataset/sentinel-1-rtc), CC BY 4.0. |
| VIIRS VNP64A1, SMAP y GEDI | VIIRS mensual v002, fechas 1–366 con bits QA de tierra y dato válido. Se revisaron 777 expedientes, incluidos los tres casos de referencia y Larouco. Hay 774 con recuento de centros y 767 con soporte válido en al menos un mes. En tres huellas pequeñas la tesela no tiene filas de centros dentro del intervalo de latitudes. Una fecha mensual dentro de la huella no prueba atribución al fuego. SMAP L4 v008 usa el intervalo 09–12 UTC del día de inicio, [EASE-Grid 2.0](https://nsidc.org/data/user-resources/help-center/guide-ease-grids), centro a ≤10 km. La humedad modelada se distingue de los 16 intentos L3 cercanos, ninguno con ambos bits bajos a cero. GEDI02_A v002 conserva alturas relativas RH98 no negativas con calidad 1 y degradación 0. Se eliminan disparos duplicados. Ourense aporta 2.249 disparos válidos y Covilhã 3.288. EFFIS 281119 carece de disparos válidos y de centros de celda VIIRS en el perímetro. SMAP L4 tiene 767 pares de valores en 402 archivos diarios consultados. La celda de la isla de Ámsterdam no ofrece humedad válida. La muestra se limita a las trazas encontradas por CMR en torno al punto. | [NASA VIIRS](https://doi.org/10.5067/VIIRS/VNP64A1.002), [SMAP L3](https://nsidc.org/data/spl3smp_e/versions/6), [SMAP L4](https://nsidc.org/data/spl4smgp/versions/8) y [GEDI](https://doi.org/10.5067/GEDI/GEDI02_A.002), conservar las citas NASA y NSIDC. |
| Geoestacionarios | 335 barridos ABI FDCF de GOES-16/17 durante la hora anterior al mayor cambio cartografiado de cada caso GOFER. 5.685 observaciones con centro dentro de la huella final, máscaras 10/11/30/31 y DQF 0. Hay solapamiento con GOFER. No se suman sensores ni se extrapola la hora elegida. Larouco incluye FRP-PIXEL de Meteosat del archivo de Atlas. | [NOAA GOES](https://registry.opendata.aws/noaa-goes/), atribuir NOAA/NESDIS y las modificaciones. [EUMETSAT LSA SAF](https://lsa-saf.eumetsat.int/en/data/products/fire-products/), atribuir producto y operador. |

## Control de calidad y entrega

* `web/coverage.json` mide la cobertura por catálogo, con denominadores de reanálisis y humedad. Excluye los alias. `web/qa.json` incluye los alias al contar los apartados de los expedientes locales. La comprobación anual usa las cifras de la edición fijada, revisa las cabeceras de los binarios y contrasta los hash de GWIS.
* Los campos de tiempo invertidos se marcan como `invalidEnd`. Se excluyen 443 ubicaciones incompatibles con el ámbito de los informes ICS-209. En 439 la longitud era el negativo exacto de la latitud. No se corrigen posiciones por conjetura.
* Los valores originales resumidos se consultan en `context/earth`, `context/soil`, `context/rtc`, `context/goes`, `context/cover`, `context/recovery`, `context/era` y `context/stac`. Las claves de archivo son el ID de catálogo, el ID del gránulo o el valor `item` de `gis/earth.parquet`. Las filas `multiple` se reconstruyen agrupando por ID y producto. Las celdas sin soporte se distinguen de valores cero.
* `examples/` contiene seis expedientes extraídos y verificados. `provenance.json.gz` incluye huellas de entradas y salidas. `acquiredAt` indica la finalización del fichero local de este corte, independiente de las fechas de captura y publicación.
