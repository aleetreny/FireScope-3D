# Explorar una huella de EFFIS

[Abrir La Carolina](https://aleetreny.github.io/fireline-atlas/?layers=replay,scar,event&at=-3.6207,38.2780,13.32&case=effis-281119) · [Descargar las fichas](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-records-v1) · [Recuento reproducible](../data/processed/effis-profiles/summary.json)

La pregunta que resuelve esta capa es qué puede decirse sobre un perímetro publicado aunque solo exista un mapa fechado. La primera y la última fecha son las del registro de cartografía. Una misma fecha en ambas columnas no permite deducir duración, hora de ignición ni hora de control.

## Leer un caso pequeño

El registro 281119 de La Carolina (Jaén) figura el 10 de septiembre de 2025 a las 12:27, sin zona horaria explícita en la tabla original. EFFIS publica 2 ha. La geometría completa en EPSG:3035 ocupa 1,5127 ha y su perímetro geodésico mide 606,9 m. La diferencia es compatible con redondeo. El registro no contiene una serie de frentes.

- La ortofoto de referencia del [IGN](https://pnoa.ign.es/) sirve para identificar caminos, edificios y el entorno. El año de la fotografía puede diferir del del incidente.
- La [pareja Sentinel-2 L2A](../data/processed/effis-scenes/281119/index.json) muestra las tomas del 6 y del 14 de septiembre a unos 10 m. La toma del día 9 no aporta píxeles clasificados como utilizables sobre el polígono. Se rechazó pese a su mayor proximidad. El cambio visible entre los dos días no permite datar el avance dentro de ese intervalo.
- Los 24 registros meteorológicos proceden de ERA5 mediante [Open-Meteo Historical Weather](https://open-meteo.com/en/docs/historical-weather-api). En este caso la rejilla de referencia está en 38,25° N, 3,50° O. Una estimación horaria regional no sustituye las medidas de una estación local.
- No hay centros de detecciones térmicas FIRMS en el interior de esa pequeña geometría durante el día de cartografía ni los siete días previos. La cobertura horaria y el tamaño de los píxeles limitan esta prueba. La ausencia de detecciones no descarta un incendio.

## Los nueve registros de La Carolina

La tabla reúne todas las huellas con municipio «Carolina, La» y provincia «Jaén» en la instantánea. Cada enlace abre el terreno con sus dos imágenes Sentinel-2 y la serie horaria de ERA5 del primer día de cartografía. Las fechas de las imágenes son UTC. La superficie corresponde a la geometría en EPSG:3035.

| Abrir en 3D | Cartografía EFFIS | Geometría (ha) | Antes | Después | Centros FIRMS en la ventana |
|---|---|---:|---|---|---|
| [274979](https://aleetreny.github.io/fireline-atlas/?case=effis-274979) | 2025-07-03 a 2025-07-04 | 214,96 | 2025-07-01 | 2025-07-06 | 0 |
| [281119](https://aleetreny.github.io/fireline-atlas/?case=effis-281119) | 2025-09-10 | 1,51 | 2025-09-06 | 2025-09-14 | 0 |
| [501137](https://aleetreny.github.io/fireline-atlas/?case=effis-501137) | 2026-05-29 | 23,75 | 2026-05-27 | 2026-06-01 | Fuera de cobertura |
| [502480](https://aleetreny.github.io/fireline-atlas/?case=effis-502480) | 2026-05-29 | 2,90 | 2026-05-27 | 2026-06-13 | Fuera de cobertura |
| [527100](https://aleetreny.github.io/fireline-atlas/?case=effis-527100) | 2026-06-20 | 16,26 | 2026-06-16 | 2026-06-21 | Fuera de cobertura |
| [527103](https://aleetreny.github.io/fireline-atlas/?case=effis-527103) | 2026-06-20 | 12,99 | 2026-06-16 | 2026-06-21 | Fuera de cobertura |
| [549556](https://aleetreny.github.io/fireline-atlas/?case=effis-549556) | 2026-06-30 | 24,68 | 2026-06-26 | 2026-07-03 | Fuera de cobertura |
| [555529](https://aleetreny.github.io/fireline-atlas/?case=effis-555529) | 2026-07-01 | 5,48 | 2026-06-26 | 2026-07-03 | Fuera de cobertura |
| [555530](https://aleetreny.github.io/fireline-atlas/?case=effis-555530) | 2026-07-02 | 6,24 | 2026-06-26 | 2026-07-03 | Fuera de cobertura |

La ventana incluye la semana anterior a la primera cartografía. Los registros de 2026 quedan fuera del archivo térmico incluido en esta edición. Varias huellas aprovechan el mismo paso de satélite. Se cuenta cada recorte sobre su propio perímetro.

[Descargar el ejemplo 281119 para GIS](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-effis-export-v1/effis-281119.zip) · [Extraer otros expedientes](EFFIS_EXPORT.md)

## Cobertura de los 109.675 registros

El índice incluye los registros completos de la instantánea, con fecha de actualización, clase, superficie publicada y calculada, perímetro, componentes, nueve clases de cobertura del suelo y solapamiento con Natura 2000. El desglose de cobertura está ausente en 1.881 registros y se conserva como nulo. Dos geometrías por debajo de 1 m² no admiten medición útil. Se conservan observaciones originales fuera del rango esperado, entre ellas un porcentaje de Natura 2000 superior a 100.

| Ventana | Perímetros con alguna asociación | Asociaciones FIRMS |
|---|---:|---:|
| Primera a última fecha de cartografía, ambas incluidas | 47.703 | 631.365 |
| Siete días anteriores a la primera fecha | 5.271 | 25.448 |

Se utilizaron los centros de detecciones de tipo 0 del archivo FIRMS de [Chronicle](CHRONICLE.md). Se prueba la intersección con la geometría final completa, incluido su borde y excluidos los huecos. La ventana se expresa en días UTC de calendario. No se filtra por confianza. El archivo disponible acaba el 31 de diciembre de 2025. **89.485 registros** permiten consultar la ventana completa. De ellos, 40.171 carecen de detecciones en ambas ventanas. Hay 20.190 con fechas fuera del archivo o geometría inutilizable.

Un mismo píxel puede corresponder a varios perímetros y el mapa final se conoce retrospectivamente. Los recuentos no atribuyen el foco al incendio. El máximo diario se refiere a una detección individual y no a la potencia total.

## Distribución y reproducción

El paquete `effis-profiles.zip` contiene 366 lotes JSON comprimidos individualmente con gzip. Cada archivo usa el identificador del lote de geometrías del atlas. Las claves interiores son los identificadores EFFIS. En `firms`, `null` significa ventana no consultable, `[]` indica que se consultó sin encontrar centros y cada fila con resultado contiene día UTC, número de detecciones, primera y última hora HHMM en formato entero, códigos de plataformas y máximo de potencia radiativa en MW. Los códigos son T para Terra, A para Aqua, N para Suomi NPP y 1 para NOAA-20. Los nombres de las nueve categorías figuran en el índice.

Con la instantánea de [EFFIS](https://forest-fire.emergency.copernicus.eu/applications/data-and-services) del 12 de diciembre de 2026, la tabla de lotes y los originales de FIRMS de [Chronicle](CHRONICLE.md), ejecutar en la raíz del proyecto

```sh
python -m pipeline.atlas.effis_profiles
python -m pipeline.atlas.effis_scenes
python -m pipeline.atlas.validate_profiles
```

El segundo comando prepara las parejas de La Carolina, o acepta identificadores concretos. Se buscan escenas en [Earth Search](https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a) hasta 22 días antes y después de los extremos de cartografía. Se elige primero la más cercana que alcance el 95 % de píxeles utilizables sobre la huella y el 80 % sobre el recorte. El criterio SCL admite clases 4, 5, 6 y 7, incluida la categoría sin clasificar. El indicador no certifica ausencia de humo ni visibilidad perfecta. El último comando comprueba los datos ya preparados por el prebuild del sitio.

**Atribución**. EFFIS/WILDFIRE Database © European Union, 1995–2026, European Commission JRC, [condiciones de reutilización](https://forest-fire.emergency.copernicus.eu/about-effis/data-license). NASA FIRMS, LANCE, EOSDIS. Contiene datos Sentinel de Copernicus modificados. ERA5, Copernicus Climate Change Service, distribuido por Open-Meteo. Las inferencias y las transformaciones son responsabilidad del proyecto.
