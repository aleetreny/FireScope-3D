# Fireline Atlas · Qué debe poder averiguar una persona

**La unidad de lectura es el incendio y la unidad de evidencia es el registro de una fuente.** Una misma huella puede tener varios nombres, fechas o extensiones. La ficha debe explicar qué se observó, cuándo se supo, cómo cambia la interpretación al consultar otra fuente y qué sigue sin conocerse. Debe servir también cuando el archivo solo aporta un punto o un año.

La primera lectura se hace sobre el terreno. La siguiente compara observaciones en el expediente. El último paso permite volver al mapa o descargar las medidas con su procedencia. El mapa conserva la prioridad visual. Reservamos el rojo teja para una observación o una acción relevante, el azul pizarra para el contraste de datos y la tipografía monoespaciada para fechas, escalas y cifras. Las unidades y las etiquetas deben seguir siendo legibles sin el color.

## Cómo probar la entrega del 13 de diciembre

| Pregunta | Ficha | Comprobación |
|---|---|---|
| ¿Cuándo se detectó calor respecto al primer mapa? | [Laza](https://fireline-atlas.pages.dev/?case=effis-209585&lang=es&tool=dossier) | 4 de las 118 detecciones caen en los siete días previos. El sombreado identifica esa semana. EFFIS no declara zona horaria. |
| ¿Coinciden las fechas de los dos sensores? | [GlobFire 21391187](https://fireline-atlas.pages.dev/?case=21391187&gy=2025&lang=es&tool=dossier) | Los 12 días con celdas MODIS fechadas tienen detecciones FIRMS. Otros dos solo tienen detecciones. Elegir la primera barra y llevarla al mapa. |
| ¿Qué extensión representan las cifras? | [Covilhã](https://fireline-atlas.pages.dev/?case=pt-081&lang=es&tool=dossier) | Comparar 40 mapas, consultar las dos muestras de WorldCover 2021 y las tres fechas de Sentinel-2 sobre 8.086 píxeles comunes. Las diferencias entre las columnas de WorldCover son espaciales. |
| ¿Cuántas fechas de quema pertenecen al intervalo? | [Villanueva de Viver](https://fireline-atlas.pages.dev/?case=EMSR656_AOI01_DEL_MONIT02_v1&lang=es&tool=dossier) | De las 198 celdas con fecha de quema en marzo, 193 son anteriores, tres coinciden con el día de la ficha y dos son posteriores. La coincidencia de fecha no establece identidad. |
| ¿Qué ocurre si hay fechas incompatibles? | [Pinhel](https://fireline-atlas.pages.dev/?case=pt-127&lang=es&tool=dossier) | Los mapas sitúan la observación el 8 de junio de 2024 y el catálogo el 6 de agosto. Se conserva el desacuerdo y se explicita qué intervalo se usa. |
| ¿Qué significa un cero? | [La Carolina](https://fireline-atlas.pages.dev/?case=effis-281119&lang=es&tool=dossier) | FIRMS tiene cero detecciones en la ventana. La muestra local de VIIRS carece de centros de celda terrestres válidos. El CSV conserva la diferencia. |
| ¿Era un mes especialmente cálido y seco? | [Covilhã, 30 días previos](https://fireline-atlas.pages.dev/?case=pt-081&lang=es&tool=dossier&climate=before-30-1991) | La celda de NOAA CPC entre el 7 de julio y el 5 de agosto de 2022 registró 34 °C de media de máximas y 0 mm de precipitación. Las medianas de los 29 años completos de referencia son 29,2 °C y 5,5 mm. Cambiar a 90 días, comprobar el detalle anual y descargar la serie diaria. |
| ¿Qué se puede mostrar con pocos datos? | [Losse](https://fireline-atlas.pages.dev/?case=effis-14935&lang=es&tool=dossier) | La referencia EFFIS de Francia en 2018 tiene 23 registros con superficie positiva. La ficha muestra ese tamaño de muestra y omite los cuartiles. |

## Prioridades de producto

Las seis líneas conservan las 18 áreas de evaluación. El orden indica por dónde seguir. Las pruebas de aceptación son objetivos pendientes, salvo las comprobaciones de la tabla anterior.

### 1 · Lectura, descubrimiento y accesibilidad

| Área | Ya disponible | Trabajo pendiente y criterio de aceptación |
|---|---|---|
| Expediente y trazabilidad | Resumen desde el terreno, síntesis con fechas y 14 apartados consultables. | Conectar cada conclusión con su medida, fuente y zona de muestreo. Pedir a diez personas que encuentren la mejor evidencia y una limitación en cinco tipos de ficha. Objetivo de 45 de 50 tareas resueltas en 30 segundos sin ayuda. |
| Globo y búsqueda | Identificadores, archivos regionales, filtros de evidencia y acceso a comparaciones. | Buscar por pregunta, por ejemplo «dos imágenes despejadas y detecciones anteriores». El recuento, la lista, la selección y el enlace compartido deben devolver los mismos identificadores. |
| Accesibilidad, móvil e idiomas | Nuevas lecturas en español, inglés y portugués, navegación temporal por teclado y reducción de movimiento. | Traducir los estados de error y las notas técnicas restantes. Recorrer de búsqueda a descarga en los tres idiomas con teclado, lector de pantalla, 320 px y zoom al 200 %, conservando el foco y las unidades. |

### 2 · Identidad, tiempo y evidencia térmica

| Área | Ya disponible | Trabajo pendiente y criterio de aceptación |
|---|---|---|
| Identidad entre archivos | Identificadores conservados, vínculos candidatos y comparación de huellas. | Revisar una muestra estratificada de 300 pares incluyendo negativos, incendios simultáneos, complejos y divisiones. Publicar desacuerdos y precisión por tipo de vínculo antes de recomendar equivalencias. |
| Cronología y dos relojes | Fechas de captura y entrega Copernicus, secuencias de mapas y avisos de conflicto. | Distinguir observación, entrega y revisión en todas las fuentes que las registren. En vista histórica, comprobar por cada corte que ninguna capa, etiqueta o descarga anticipa una entrega. Mantener el expediente retrospectivo identificado como tal. |
| Detección térmica y propagación | Calendario FIRMS, fechas MODIS, partición mensual VIIRS y navegación de pasadas donde se dispone de ellas. | Extender las pasadas con sensor, tamaño de píxel y confianza al resto de archivos. Validar al cambiar de día los totales, las duplicaciones y los casos sin cobertura. Conservar separados el frente cartografiado y la detección puntual. |

### 3 · Relieve, imágenes y precisión espacial

| Área | Ya disponible | Trabajo pendiente y criterio de aceptación |
|---|---|---|
| Cartografía 3D y geometría | Relieve, vuelos sobre la huella, perfiles y contornos adaptados al visor. | Permitir comparar el original con el contorno de pantalla. Medir error de superficie, desplazamiento del borde y componentes omitidos por escala, con pruebas en islas, huecos y antimeridiano. |
| Ortofotos y observación óptica | Fotografía regional, imágenes fechadas y comparaciones ópticas auditadas en subconjuntos. | Priorizar claridad local y cobertura del perímetro. Mostrar la máscara de nubes y el área común de los pases. Cada comparación debe poder reconstruirse a partir de fechas, sensor, máscaras, bandas y resolución. |

### 4 · Condiciones previas y evolución posterior

| Área | Ya disponible | Trabajo pendiente y criterio de aceptación |
|---|---|---|
| Tiempo, vegetación y suelo | Máximas y precipitación en la misma estación y celda, con dos referencias, años válidos y CSV diario. También hay FWI, reanálisis, SMAP, WorldCover y GEDI según cobertura. | Extender la referencia local a viento, humedad del suelo y FWI. Publicar horas ausentes y sensibilidad a la resolución y a la fecha de anclaje. |
| Impacto, respuesta y recuperación | Exposición potencial, informes de intervención y lecturas ópticas o radar para algunos casos. | Construir series a 30, 180 y 365 días, empezando por los casos con más evidencia. Exigir fechas reales, control estacional externo y máscara común. Separar población de referencia, daños confirmados e incertidumbre. Mantener los huecos visibles. |

### 5 · Comparación y validación científica

| Área | Ya disponible | Trabajo pendiente y criterio de aceptación |
|---|---|---|
| Análogos y estadística | Referencia de superficie por archivo, país y año. Análogos con variables y pesos explícitos. | Añadir combustible, estación y relieve. Publicar la estabilidad de los resultados al retirar una variable y excluir registros que podrían representar el mismo incendio. |
| Predicción retrospectiva | Evaluación histórica frente a persistencia y comparación de retrasos. | Sellar predicciones antes de recibir nuevas observaciones. Separar regiones y años, evaluar calibración, error y abstenciones frente a persistencia con el mismo denominador. |
| Drones y visión artificial | Vídeo local, anotaciones y validación limitada a los vuelos disponibles. | Obtener vuelos independientes con permiso y anotaciones. Separar entrenamiento y prueba por vuelo y cámara. Publicar falsos positivos en escenas sin incendio y errores por condición de luz. |

### 6 · Reproducción, publicación y continuidad

| Área | Ya disponible | Trabajo pendiente y criterio de aceptación |
|---|---|---|
| Catálogo y alcance geográfico | Catálogos separados, periodo e inventarios de cobertura. | Exponer una matriz país × año × sensor con denominadores y fechas de corte. Distinguir dato no consultado, consulta fallida, observación descartada y cero válido. |
| Exportación y reproducibilidad | CSV, JSON, formatos GIS, documentación y tablas vinculadas a la edición. | Crear un paquete de caso con fecha, cámara, capas, fuentes, versiones y sumas de control. Reabrirlo sin red en un segundo equipo y reproducir el mapa y los cálculos. |
| Analista, docencia y comunicación | Respuestas calculadas, gráficos y enlaces temporales. | Preparar un relato de hasta cinco observaciones enlazables. Toda cifra debe abrir su cálculo y conservar el corte temporal al compartirla. |
| Actualización y operación | Ediciones verificadas y capturas prospectivas. | Mostrar por fuente la última observación y recepción, retraso, licencia y fallos. Probar una actualización interrumpida y la restauración de la última edición válida. |
| Rendimiento y continuidad | Carga por bloques, terreno progresivo y reservas cuando un proveedor falla. | Vigilar en segundo plano los percentiles 50 y 95 hasta ficha legible, relieve y fotografía completa. Reabrir esta línea si empeoran, aparecen mosaicos incompletos o se pierde el estado al reintentar. |

## Reproducibilidad de esta edición

Las referencias de superficie describen registros canónicos de la edición de diciembre de 2026. De 13.363.239 registros, 13.146.327 pertenecen a 3.131 grupos con al menos 30 áreas positivas. Un incendio puede aparecer en varios archivos. El umbral es editorial. Un año parcial, diferencias entre fuentes o cambios de captación impiden interpretar la posición como riesgo. La regla incluye el registro seleccionado, conserva empates y emplea cuartiles discretos.

Para VIIRS se comprueba cada uno de los 812 productos mensuales vinculados a 774 expedientes contra los recuentos de origen. En 120 casos todas las fechas de quema caen fuera del intervalo. En 505 hay fechas dentro y fuera y en 44 todas caen dentro. Otros 136 tienen cobertura válida y cero celdas con fecha de quema. En siete falta muestra terrestre válida. Se mantienen separados los meses.

Las cifras de vegetación usan los productos disponibles en las fichas. Se han comprobado 764 muestras locales WorldCover con clases y 258 muestras de la última huella fechada que también tienen muestra local. Las columnas pueden diferir por extensión y resolución. La observación óptica en tres fechas solo está disponible para un subconjunto pequeño.

Con la edición GIS y los extractos archivados bajo `data/cache/v2`, se pueden regenerar las dos tablas desde la raíz.

```sh
python -m pipeline.sources_v2.area_reference
python -m pipeline.sources_v2.burn_window
python -m pytest -q pipeline/tests/test_scientific_record.py
cd frontend
node --experimental-strip-types --test src/modules/dossier/reading.test.mjs
npm run build
```

El empaquetado verifica las dos sumas SHA-256 y la edición de datos. Si cambia el archivo de origen, hay que recalcular las tablas, revisar el cambio de cobertura y actualizar las huellas de verificación en `frontend/scripts/build-pages.mjs`. El [método de lectura del calendario y de las áreas](https://fireline-atlas.pages.dev/methods.html#observation-calendar) detalla los límites científicos.


### Comparación meteorológica por fecha y lugar

Los [archivos y huellas de la edición meteorológica](https://fireline-atlas-data.alejandrotreny100.workers.dev/556c5a538c12588720f3ba91529a0d424dff66eb3bee3ae18bb166ef4f6552db/atlas/seasonal/sources.json) identifican 74 ficheros anuales de [temperatura](https://psl.noaa.gov/data/gridded/data.cpc.globaltemp.html) y [precipitación](https://psl.noaa.gov/data/gridded/data.cpc.globalprecip.html) de NOAA CPC, distribuidos por NOAA PSL en Boulder, Colorado. El corte abarca 13.483 días desde el 1 de enero de 1990 hasta el 30 de noviembre de 2026. Los ficheros del proveedor pueden revisarse. Para reproducir la edición exacta se deben cotejar sus sumas SHA-256.

La auditoría recorre los 13.363.239 registros GIS. Hay 13.359.873 con posición en 44.123 celdas de 0,5°. Con ventanas de 30 días y referencia 1991–2020 se pueden comparar ambas variables antes del inicio en 13.029.415 registros, tras la última fecha en 12.721.793 y en ambos periodos en 12.616.850. Son recuentos por registro de fuente, con posibles coincidencias entre catálogos. Cambiar los plazos o la referencia cambia la cobertura. El cálculo exige todos los días de cada variable y al menos el 80 % de los años posibles tras excluir el año de la fecha base. Una mediana puede faltar incluso si la observación está completa.

El [método](https://fireline-atlas.pages.dev/methods.html#seasonal-weather) explica las fechas de los catálogos, la hora de observación y la resolución. La celda del punto de referencia da contexto regional. Las diferencias con la mediana por sí solas no demuestran la causa ni la intensidad del incendio.

Para regenerar desde la raíz se necesitan los índices GIS de la edición, Python 3.12, NumPy, PyArrow, DuckDB, netCDF4 y curl. El paso de descarga admite reanudación por archivo. Si ya se conservan los originales en `data/cache/clima-ficha/noaa` se puede empezar por `build`.

```sh
python -m pipeline.sources_v2.seasonal fetch
python -m pipeline.sources_v2.seasonal build
python -m pipeline.sources_v2.seasonal_coverage
python -m pytest -q pipeline/tests/test_seasonal.py
node --experimental-strip-types --test frontend/src/modules/dossier/seasonal.test.mjs
node --test distribution/reader.test.mjs
```

El generador crea una edición independiente en `data/cache/clima-ficha`. El fichero `coverage.json` contiene el desglose por fuente. Antes de publicar hay que verificar el identificador de la edición base, la raíz de autenticación de los bloques y las fechas de `seasonal.json`. El código de cliente en `frontend/src/modules/dossier` acepta únicamente bloques que coincidan con la celda solicitada y con la raíz configurada. La distribución por R2 se comprueba con `distribution/check.py`.

Tras compilar el cliente, `node frontend/scripts/seasonal-test.mjs` comprueba en Chrome las descargas, los cambios de intervalo y referencia, los enlaces, las ausencias de fecha o ubicación y el reintento ante una caída del servicio. La prueba local requiere el archivo en `data/cache/staged` y los bloques meteorológicos recién generados. Con `SEASONAL_LIVE=1` usa la versión pública sin simular la caída.
