# Expediente Fireline v2

El lector necesita Python 3.11+ y el almacén estático. Funciona desde la raíz del repositorio con la biblioteca estándar.

```sh
python -m pipeline.dossier pt-081 --verify
python -m pipeline.dossier effis-281119 --out data/cache/v2/effis.json
python -m pipeline.dossier 21391187 --year 2025
python -m pipeline.dossier ourense --web data/cache/v2/web
python -m pipeline.dossier gofer-2020-august-complex
```

En Python, `from pipeline.dossier import extract` y `extract("21391187", 2025)`. Un ID desconocido da `KeyError`. Omitir el año de un ID numérico da `ValueError`. La opción `--verify` valida el SHA-256 del archivo comprimido frente al manifiesto.

## Edición publicada

Para consultar expedientes de la edición publicada sin reconstruir los fragmentos originales, usar [el lector Python](../../sdk/README.md). El empaquetador [distribution/dossiers.py](../../distribution/dossiers.py) concatena miembros gzip sin modificar sus bytes. El lector usa el directorio por año o por registro, comprueba la respuesta parcial y verifica cada SHA-256. La estructura descrita a continuación corresponde al almacén de producción previo a la concatenación. Los datos calculados al abrir un caso, como las estadísticas del relieve dentro de 5.306 polígonos EFFIS, se añaden por separado en la interfaz y su descarga.

## Carga web

La raíz es `data/cache/v2/web/`. Se necesita una consulta al archivo correspondiente. El JSON de cada archivo es un diccionario `Record<string, Dossier>` según `pipeline/contracts_v2.py` y `frontend/src/contracts/atlasV2.ts`.

* Para GlobFire, `world/{año}/{Math.floor(Number(id) / 256)}.json.gz`. El enlace hacia GlobFire lleva `año/id`. Hay que separar el año y buscar la clave numérica como cadena decimal.
* Para el resto, `records/{prefijo}.json.gz`. El prefijo son los tres primeros dígitos hexadecimales en minúscula de SHA-256 de los bytes UTF-8 del ID exacto. Ejemplo de referencias aceptadas en la CLI más arriba.
* Descomprimir gzip solo si los primeros bytes son `1f 8b`. Un CDN puede haberlo hecho. Buscar la clave exacta del ID. No hace falta descargar el manifiesto de integridad en cada visita.
* `index.json` contiene los recuentos, la versión y las rutas. `shards.json.gz` da para cada ruta la terna [filas, bytes, SHA-256]. `aliases.json.gz` traduce los 9.557 alias `es-effis-*` al ID EFFIS. Hay una entrada directa por alias cuyo hecho de identidad conserva el ID original.
* `sources.json` describe la atribución general. La referencia específica del expediente puede añadir un enlace individual o un hash. `qa.json` procede de una lectura completa de los archivos generados.

El corte incluye **13.363.239 registros** de 19 procedencias, con 12.567.011 filas anuales de GlobFire y 796.228 de otros catálogos. Los alias se cuentan aparte. El almacén contiene 90.027 archivos de datos gzip que suman 1.995.883.821 bytes. El mayor ocupa 52.914 bytes. El recuento incluye perímetros, incidentes, entregas y observaciones sucesivas, por lo que no mide incendios únicos.

## Semántica de los 14 apartados

Cada expediente incluye identidad, cronología, geometría, relieve, meteorología, vegetación, comportamiento, térmico, impacto, exposición, respuesta, seguimiento, documentación y calidad, en el orden del contrato. Los hechos llevan `source` y `kind` y, cuando procede, unidad, instante y limitación. Un apartado vacío indica por qué falta la información. La presencia de un dato no implica una serie completa. Los ceros medidos se conservan y los valores sin soporte se omiten. Las fechas sin hora mantienen la precisión de origen. En los productos de Copernicus se separan captura y entrega.

Un producto mensual puede generar varios hechos con la misma clave y distinto mes en `uncertainty`. La temperatura y el viento corresponden a reanálisis. La potencia térmica máxima es la de una detección. Las variaciones de área entre mapas mezclan cambios de cobertura y revisiones. El cambio espectral y radar por sí solo no acredita daño ni recuperación. Población por celda y edificios cartografiados tampoco acreditan consecuencias humanas.

## Relaciones

`gis/links.parquet` tiene una fila por par sin dirección. Los expedientes muestran ambas direcciones. Hay 2.360 coincidencias de identificador, 86.126 candidatos y 20 relaciones entre partes administrativas de NBAC. Solo el identificador EFFIS publicado por MedEU o el UUID IRWIN compartido entre productos habilitan `same_id` en esta tabla. Los alias de navegación se gestionan aparte. No se calculan sumas entre fuentes, no se propagan propiedades y no se aplican cierres transitivos.

Para polígonos de fuentes distintas se indexan envolventes con STRtree y se intersecan geometrías en EPSG:6933. Se admite una separación de hasta tres días con IoU ≥ 0,05 o cobertura ≥ 50 % del polígono menor. Con precisión anual se exige el mismo año y una IoU ≥ 0,50. Se contemplan intervalos que cruzan a un registro anual adyacente. El índice espacial cubre 2002–2026, con GlobFire hasta 2025. Intervalos sin cierre y duraciones superiores a 366 días se reducen al inicio para esta búsqueda. Los puntos administrativos sueltos quedan fuera. La partición anual de origen puede omitir correspondencias limítrofes largas. El acuerdo geométrico genera exclusivamente candidatos.

También se importan cruces de PT-FireSprd e ICNF en EPSG:3035 y de GOFER e ICS-209-PLUS. El texto `basis` indica el método. Por ejemplo, `pt-081` y `pt-icnf-ardida_2022-63850` tienen una IoU de 0,966019 y la primera intervención se consulta en ICNF. `2025/21391187` y `effis-278475` tienen una IoU de 0,883589. Ourense es un ámbito regional con varios fuegos.

## GIS y reproducción

Los GeoParquet usan geometría WKB en longitud y latitud WGS84. `gis/index.parquet` reúne puntos de referencia, nombres, fechas, procedencia, superficie y los dos indicadores de población. Las geometrías disponibles están en `gis/{atlas,effis,icnf,cems,au,ca,nbac,mtbs,nifc,feds,ics209}.parquet` y los campos de origen en `properties` como JSON. Las tablas anuales `gis/globfire-YYYY.parquet` contienen puntos y resúmenes de cronología, detecciones y calidad. El perímetro mundial de resolución original queda en el GeoPackage de entrada. `gis/earth.parquet` se une por ID y puede tener varias filas por hecho. Los identificadores numéricos de una capa con FID dependen de la edición. Hay que respetar los hashes de la entrega.

La [guía de fuentes y reproducción](../sources_v2/README.md) describe ingesta, límites y verificación. La CLI puede usarse sin los rásteres ni las dependencias GIS.
