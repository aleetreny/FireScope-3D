# Encontrar y contrastar incendios según la evidencia disponible

## Recorrido de ejemplo

1. En el globo, selecciona **Cruces GlobFire**. Activa **Archivos regionales** para incluir los seis registros adicionales a EFFIS. Elige **Cruces estrictos** para acotar la búsqueda.
2. En la ficha regional, abre **Serie candidata · GlobFire**. Si hay varias alternativas, el selector las ordena por solapamiento. La ficha conserva su fuente y sus fechas.
3. Pulsa **Comparar sobre el mapa**. El contorno discontinuo azul representa la huella final de la fuente regional. Permanece fijo, incluso en días anteriores a su cartografía. Solo cambia la serie diaria de celdas MODIS. Usa el control de comparación para ocultar el contorno, ver los detalles o volver a la ficha.
4. Elige **Áreas finales** para pausar la reproducción y ver las partes exclusivas de GlobFire (ámbar) y del registro regional (azul), y la zona común (amarillo claro). Los contornos del mapa están simplificados. Las superficies de la ficha se calculan con los originales. Volver a **Cronología** recupera el instante desde el que entraste. Mover el reloj a una fecha anterior retira la capa final.
5. Cuando exista el botón **Landsat · dNBR**, úsalo para consultar las escenas originales, la cobertura válida y el cambio observado. Los píxeles descartados se dejan transparentes. El control de solapamiento permite descargar el contraste individual en JSON.
6. En las comparaciones estrictas, comprueba el punto del parte en **Áreas finales** cuando esté disponible. **Otro año** cambia el contorno regional, las hectáreas y la fecha. El punto del parte original se oculta. Al volver a **Original** se recupera la misma comparación.
7. Para ir directamente a una nueva medición, selecciona **Revisión óptica**, abre una ficha y pulsa **Ver revisión en el mapa**. En el desplegable de IoU, desliza el selector de la gráfica FIRMS o usa las flechas con el foco en el gráfico para leer el día UTC, los sensores y las detecciones de confianza baja. El botón **dNBR** de **Otro año** abre las imágenes de ese episodio si hay cobertura suficiente.

En Laza, EFFIS `209585` y GlobFire `2022/18871634` tienen un solapamiento del 68,5 %. GlobFire aporta siete fechas de quemado estimadas y cinco días con detecciones FIRMS. El par aparece en la búsqueda amplia y queda fuera de la selección estricta. La coincidencia espacial y temporal permite contrastar fuentes, pero por sí sola no demuestra que describan el mismo incendio.

Consultas para probar en la raíz de la aplicación compilada

| Objetivo | Consulta |
| --- | --- |
| Secuencias con detecciones, 2025 | `?lang=es&layers=replay,scar,event&evidence=dated,heat&year=2025` |
| Selección estricta de los siete registros | `?lang=es&layers=scar,expanded&evidence=shortlist` |
| Casos con medición Landsat | `?lang=es&layers=scar,expanded&evidence=landsat` |
| Contraste óptico de Laza | `?lang=es&case=18871634&gy=2022&reference=effis-209585&render=measured&contrast=optical` |
| Ubicaciones enlazadas por identificador | `?lang=es&layers=expanded&evidence=reports` |
| Huellas muy parecidas en otro año | `?lang=es&layers=scar,expanded&evidence=repeat` |
| Registros con segunda medición | `?lang=es&layers=scar,expanded&evidence=revisit` |
| Sentinel-2 en Ucrania | `?lang=es&case=18607601&gy=2022&reference=effis-182803&render=measured&contrast=revisit` |
| Control de 2024 en una huella de 2018 | `?lang=es&case=15300143&gy=2018&reference=mtbs-10015897&render=measured&contrast=other-image` |
| Florida, punto del parte en 2017 | `?lang=es&case=14392343&gy=2017&reference=mtbs-10010348&render=measured&contrast=areas` |
| Florida, otra cartografía en 2023 | `?lang=es&case=14392343&gy=2017&reference=mtbs-10010348&render=measured&contrast=control` |
| Abrir Laza desde EFFIS | `?lang=es&case=effis-209585` |
| Recuperar el quinto paso con la referencia regional | `?lang=es&case=18871634&gy=2022&step=5&reference=effis-209585&render=measured` |

## Qué destaca cada ficha

Al abrir **Capas**, el resumen de la ficha selecciona una observación de la serie archivada. Los botones sitúan el mapa en esa observación y en móvil cierran el panel para dejar visible el terreno. El resumen reutiliza los datos de la ficha y queda fuera de la prueba a ciegas de Dos Relojes. Los empates se resuelven eligiendo el primer instante.

| Datos disponibles | Cómo se elige el instante | Límite de interpretación |
| --- | --- | --- |
| Fechas MODIS | Día con más celdas con una fecha única. El porcentaje divide esa cuenta por todas las celdas de la huella final, incluidas las que carecen de fecha única. | Se estima el día. La hora y el momento de máxima intensidad se desconocen. |
| Captura y entrega de Copernicus | Producto con mayor demora entre captura y entrega. Los dos botones abren el mismo producto dentro de cada reloj. | Los productos pueden recibirse en otro orden. |
| GOFER y mapas fechados | Mayor aumento neto de superficie entre mapas consecutivos con áreas válidas. Para GOFER se exige una hora exacta entre ellos. Los botones muestran ambos extremos. | Los cambios de cobertura y delineación pueden influir en el aumento. Es una diferencia de áreas, no una velocidad. |
| EFFIS con observaciones FIRMS | Minuto UTC con más detecciones. Se indican las observaciones previas al primer mapa y los recuentos de confianza baja o compartidos del conjunto de la ventana. | Varias detecciones pueden corresponder a una sola pasada. La pertenencia al incendio es incierta. |
| Solo un perímetro, un punto o un año | Se ofrecen las imágenes preparadas si existen o el acceso al expediente. La ausencia de coordenadas conduce directamente al expediente. | No se deducen etapas intermedias. Un cero observado y una ventana FIRMS incompleta se explican por separado. |

Ejemplo reproducible en `?lang=es&case=21391187&gy=2025&render=measured`. El 17 de agosto reúne 677 de 1.767 celdas (38,3 %). **Ver ese día** abre el quinto paso de los doce días con datos.

## Interpretación de los filtros

Al activar un filtro, el mapa, la lista y la búsqueda exigen todas las condiciones seleccionadas dentro de las capas activas. La lista sigue la zona visible. La búsqueda de texto también encuentra registros cargados fuera del encuadre. GlobFire carga un año a la vez. Las cifras siguientes corresponden al conjunto de la edición.

- **Con secuencia** incluye los casos con varios pasos. En GlobFire exige dos o más fechas de quemado estimadas. De 12.567.011 registros entre 2002 y 2025, 10.607.050 cumplen esa condición.
- **Por hora · GOFER** selecciona las 28 reconstrucciones horarias de California.
- **FIRMS** exige detecciones en la ventana que usa cada fuente. En GlobFire hay 5.876.493 registros con detecciones y 5.559.554 con detecciones y secuencia. En EFFIS hay 49.314 registros con detecciones, incluidos los siete días anteriores a la primera cartografía. Las detecciones no prueban atribución al incendio. Una ventana sin datos y una ventana completa con cero detecciones quedan fuera del filtro y se distinguen en la ficha.
- **Pre/post** selecciona pares de imágenes archivados en la ficha. Una búsqueda externa de nuevas escenas no cambia el índice.
- **Cruces GlobFire** y **Cruces estrictos** seleccionan las fichas regionales de la tabla. En combinación con FIRMS se comprueba la disponibilidad en la propia ficha regional. De estos siete registros solo EFFIS tiene ese índice térmico local. Los días FIRMS que figuran en la serie candidata siempre pertenecen a GlobFire.
- **Landsat inicial** selecciona 2.485 fichas. Incluye 2.357 cruces estrictos con medición, 127 casos adicionales del piloto y Laza. Activa también los archivos regionales para verlos todos. Una ficha sin medición puede tener imágenes disponibles en el buscador de escenas.
- **Revisión óptica** reúne 258 fichas con otra lectura válida en la fecha primaria, 36 de EFFIS y 222 de archivos regionales. Incluye pares en los que faltaba una primera lectura válida.
- **Con punto oficial** reúne 1.315 comparaciones con una ubicación enlazada por código en Estados Unidos o Canadá. Este filtro trabaja sobre los archivos regionales.
- **Huella repetida** reúne los 50 pares cuyo control de otro año alcanza una IoU del 70 % o más con la misma huella de GlobFire. La repetición concierne a la superficie cartografiada. La causa y el tipo de incendio pueden variar.

## Selección de candidatos

Se usa el cruce de [expedientes](../pipeline/dossier/README.md) y se exigen al menos dos fechas MODIS. La intersección sobre unión (IoU) se calcula con las huellas finales en EPSG:6933 antes de simplificar el dibujo. El cruce admite hasta tres días de separación con una IoU mínima del 5 % o al menos la mitad de la huella menor cubierta. Cuando solo consta el año, exige el mismo año y una IoU de al menos el 50 %.

La selección estricta exige simultáneamente una única correspondencia en ambas direcciones dentro de esa fuente antes de filtrar, IoU de al menos el 70 %, fecha regional de inicio dentro del intervalo GlobFire, cierre no anterior al inicio si se conoce y dos o más días con detecciones FIRMS en GlobFire. Los umbrales sirven para priorizar la revisión. Para medir la precisión de la identificación aún hace falta que revisores independientes adjudiquen las correspondencias con documentación externa.

| Registro | Fichas con candidatos | Pares | Pares estrictos |
| --- | ---: | ---: | ---: |
| EFFIS | 8.272 | 8.550 | 523 |
| ICNF | 1.406 | 1.430 | 61 |
| MTBS | 9.851 | 11.075 | 1.136 |
| NFDB | 5.134 | 12.195 | 194 |
| NBAC | 348 | 2.190 | 6 |
| Australia | 10.008 | 17.320 | 632 |
| NIFC | 2.318 | 3.900 | 224 |
| **Total** | **37.337** | **56.660** | **2.776** |

Una ficha puede tener varios candidatos y el mismo episodio puede figurar en varios registros. Ninguna de las columnas mide incendios únicos.

## Piloto de contraste espacial con Landsat

Se recalcularon las tres áreas de los 56.660 pares desde los polígonos originales. Todos reproducen la IoU publicada dentro de la tolerancia de redondeo (0,00000051). Que las cifras concuerden demuestra que el visor utiliza los polígonos esperados. La relación entre los episodios sigue siendo una hipótesis.

El [CSV de auditoría](../frontend/public/evidence/landsat.csv) incluye las 300 parejas elegidas antes de consultar Landsat. Para abrir cada una, añade `viewer_query` a la raíz del atlas de esta edición. Cada fila conserva las fechas, el grupo, los identificadores, las escenas elegidas cuando existen, el recuento de píxeles por zona y la razón para omitir una medición. Los campos vacíos representan ausencia de medición. Laza queda fuera de los denominadores.

Se formaron tres grupos de 100 candidatos de 2014 a 2025. Dentro de cada grupo se alternaron las siete fuentes, con orden fijo por SHA-256 y sin reutilizar la ficha regional ni el identificador anual de GlobFire. Dos organismos pueden documentar el mismo episodio con identificadores diferentes. Las cuotas y la disponibilidad de imágenes limitan la extrapolación a otros incendios.

| Grupo | Con medición sobre 100 | Común > entorno | Común > ambas partes exclusivas | Mediana de la diferencia común − entorno |
| --- | ---: | ---: | ---: | ---: |
| Estricto | 77 | 77/77 | 74/75 | +0,388 |
| Otros con IoU ≥50 % | 73 | 73/73 | 65/72 | +0,409 |
| IoU <50 % | 54 | 53/54 | 32/43 | +0,321 |
| **Total** | **204/300** | **203/204** | **171/190** | **+0,384** |

En `mtbs-10016020` la diferencia fue −0,000362, prácticamente cero. En 14 de las 204 mediciones faltó cobertura para evaluar al menos una parte exclusiva. Las otras 96 parejas de la muestra quedaron fuera por cobertura insuficiente tras el filtrado (64), fechas incompatibles o un intervalo mayor de 120 días (16), extensión excesiva para la rejilla (9), falta de un par de escenas adecuado (5) o menos de 20 centros de píxel en alguna de las dos zonas principales (2).

### Qué mide el contraste

- El catálogo STAC de Microsoft Planetary Computer aporta imágenes Landsat 8 y 9 de USGS, Collection 2 Level-2 Tier 1. Se buscan escenas entre 1 y 56 días antes y después del intervalo combinado de las fichas. Si el registro regional solo indica el año, se usan las fechas de GlobFire. Se descartan fechas regionales invertidas.
- Se exige que la escena cubra al menos la mitad del encuadre. Se ordena por menor puntuación de días de separación + 0,8 × porcentaje de nubes + 120 × fracción sin cubrir. Se prueban hasta dos escenas por lado, deteniéndose si la primera cubre al menos el 85 % de las dos zonas principales con píxeles válidos. Entre los pares ensayados se maximiza la peor cobertura conjunta de esas zonas. El signo y la magnitud del cambio quedan fuera de esa selección.
- Cada recorte tiene hasta 256 × 256 muestras en EPSG:4326 y unos 1.550 m de margen. La separación aproximada varía entre 30 y 300 m. Se usa el vecino más cercano. Se aplica la [escala USGS](https://www.usgs.gov/faqs/how-do-i-use-a-scale-factor-landsat-level-2-science-products) a bandas 5 y 7, con valores digitales entre 7.273 y 43.636. Se excluyen [píxeles de relleno, nubes, cirros, sombras, nieve y agua](https://www.usgs.gov/landsat-missions/landsat-collection-2-quality-assessment-bands) y todo píxel con QA_RADSAT distinto de cero.
- Se calcula [NBR](https://www.usgs.gov/landsat-missions/landsat-normalized-burn-ratio) como (NIR − SWIR2) / (NIR + SWIR2). Para cada centro válido en ambas imágenes, dNBR es NBR anterior menos NBR posterior. Cada zona exige al menos 20 centros válidos y un 50 % de cobertura útil. La paleta del mapa limita los colores a ±0,60 en pasos de 0,01. Las medianas usan los valores originales y se publican con seis decimales.
- El contraste resta a la mediana de la intersección la mediana de un anillo exterior a la unión, entre 300 y 1.500 m. El anillo puede contener otras quemas o vegetación distinta. La estacionalidad y el humo también afectan a la medida. Algunas fuentes regionales ya emplean Landsat. Por eso estas proporciones no estiman la probabilidad de identidad, la causa, la severidad ni la hora de llegada del fuego.

## Evaluación completa de los cruces estrictos

El [CSV completo](../frontend/public/evidence/strict.csv) tiene una fila por par. Conserva las 100 parejas estrictas del piloto una vez y añade 2.676. Los 2.776 cruces representan 2.552 identificadores anuales distintos de GlobFire. Para medir cuánto influye esa repetición, `one_per_world` identifica una sola fila por año e identificador global, elegida por el menor prefijo hexadecimal de 20 caracteres del SHA-256 del identificador regional. No intervienen las imágenes ni la cercanía al parte. El orden es reproducible. Algunos incendios también pueden tener varios identificadores globales.

El periodo 2002–2013 añade 904 pares. Se utilizan las bandas 4 y 7 de Landsat 5 y 7 hasta 2012. En 2013 se mantiene Landsat 7 para las dos fechas, sin mezclar las generaciones de sensores. Las lagunas entre líneas de barrido se conservan como datos ausentes. Desde 2014 se aplican las reglas del piloto. Para los recortes nuevos, el visor promedia por superficie las muestras válidas de la unión y un margen de dos píxeles. La dimensión mayor queda limitada a 160 píxeles y se exige al menos la mitad de superficie válida en cada píxel de pantalla. Las estadísticas se calculan antes de reducir y cuantizar el recorte.

### Cobertura y resultados

| Registro | Cruces | Con medición | Común > entorno | Común − entorno supera la diferencia entre mitades |
| --- | ---: | ---: | ---: | ---: |
| MTBS | 1.136 | 1.016 | 1.015 | 985/987 |
| Australia | 632 | 513 | 512 | 487/489 |
| EFFIS | 523 | 496 | 494 | 471/476 |
| NIFC | 224 | 162 | 162 | 154/156 |
| NFDB | 194 | 107 | 107 | 96/96 |
| ICNF | 61 | 60 | 60 | 60/60 |
| NBAC | 6 | 3 | 3 | 3/3 |
| **Total** | **2.776** | **2.357** | **2.353** | **2.256/2.267** |

Hay 719 mediciones en 2002–2013 y 1.638 en 2014–2025. La mediana del contraste común − entorno fue +0,321637. La mediana de la diferencia absoluta entre mitades del anillo fue 0,007416 en los pares con ambas mitades utilizables. Entre las 2.284 comparaciones con datos en ambas zonas exclusivas, la zona común superó a las dos en 2.229. Al dejar una fila por registro anual de GlobFire, el contraste positivo se mantiene en 2.161 de 2.165 mediciones. Esto describe la muestra seleccionada. La disponibilidad en NFDB y NBAC es bastante menor que en ICNF o EFFIS.

Los cuatro contrastes negativos son `au-v4-63505` (−0,004480), `effis-182803` (−0,131782), `effis-18688` (−0,048841) y `mtbs-21849` (−0,108407). Se conservan para revisión con sus dos escenas. El signo por sí solo no permite invalidar una huella.

Los 419 casos sin contraste se reparten entre cobertura insuficiente (352), límites de fechas (35), tamaño del encuadre (23) y falta de escenas (9). En once pares una petición devolvió HTTP 424 y se probó otra escena. Diez dieron una medición y uno quedó sin cobertura útil. La columna `failed_requests` lo distingue de la ausencia de imágenes en el catálogo. Para los 352 pares con cobertura insuficiente, el CSV indica los identificadores de las escenas y los recuentos de muestras, dejando las medianas en blanco. La huella SHA-256 de `data/cache/evidence-v3/optical.json` es `bb7282115f83bbbf24faf1ad510001194397171a327ad0d4b0fea67183057b3a`.

### Variación local y comparación entre años

Se divide el anillo exterior en mitades de igual número de centros, con diferencia máxima de uno. La dirección se fija a partir de los primeros 32 bits del SHA-256 de `ring-v1/año/evento`, proyectando las filas y columnas en metros antes de excluir las nubes. A cada mitad se le aplica el mismo mínimo de 20 centros válidos y el 50 % de cobertura. Se comprueba si el contraste positivo de la zona común supera el valor absoluto de la diferencia entre las medianas de ambas mitades. Un gradiente local grande exige cautela. Esta prueba descriptiva no proporciona significación estadística.

El control temporal busca en la misma fuente y país un registro con entre la mitad y el doble de la superficie declarada, con un punto representativo a 100 km como máximo y un intervalo separado al menos 365 días de ambas fichas originales. Si falta el cierre, se usa la fecha de inicio. Se elige por distancia geodésica entre los puntos regionales, con desempate por identificador, antes de calcular la IoU con la geometría de GlobFire. Las distancias del CSV se redondean al metro.

Hay 2.647 controles elegibles (2.443 registros distintos) y 129 casos sin alternativa. De los elegibles, 1.142 se cruzan espacialmente, 183 alcanzan el 50 % de IoU y 50 llegan al 70 % (Australia 33, MTBS 15, EFFIS 1, NIFC 1). La columna `alternate_query` permite inspeccionar los que se solapan. En Florida, GlobFire `2017/14392343` coincide al 80,1 % con MTBS `mtbs-10010348` y al 79,3 % con `mtbs-10033190` de 2023. Son fechas incompatibles con un mismo episodio. La selección deliberada de vecinos comparables y el umbral de entrada del grupo estricto impiden interpretar el resultado como tasa de falsos positivos.

### Partes oficiales y correspondencia por código

Se comprueban 1.554 pares norteamericanos sin seleccionar por distancia. Para MTBS se usa el código del incendio en FPA FOD. NIFC requiere un puente IRWIN unívoco con MTBS. El código canadiense se coteja con NFDBFIREID. Un registro sin clave (32), sin correspondencia (162) o con varias (45) queda sin punto. Las otras 1.315 filas contienen 1.148 partes distintos. El cruce se hace al margen del cálculo espacial, pero comparte identificadores con las fuentes regionales y no permite certificar identidades.

La ubicación del parte, transformada de NAD83 a WGS84, cae en ambas huellas originales en 730 pares, solo en la regional en 204, solo en GlobFire en 61 y en ninguna en 320. Se incluye el borde. En 1.176 pares la distancia a cada huella es de 1 km o menos. Se calcula en una proyección acimutal equidistante centrada en el punto. El visor dibuja versiones simplificadas. La fecha de descubrimiento estadounidense o de aviso canadiense cae dentro del intervalo de GlobFire en 1.269 pares. Ningún punto se presenta como lugar de ignición.

- Short, Karen C. 2026. [Spatial wildfire occurrence data for the United States, 1992–2024 (FPA_FOD_20260615)](https://doi.org/10.2737/RDS-2013-0009.7). 7th Edition. Fort Collins, CO. Forest Service Research Data Archive.
- Natural Resources Canada, Canadian Forest Service y organismos colaboradores. [Canadian National Fire Database, puntos del 11 de agosto de 2026](https://cwfis.cfs.nrcan.gc.ca/downloads/nfdb/fire_pnt/current_version/). Los archivos originales se conservan con su atribución. El proceso rechaza descargas cuyo SHA-256 haya cambiado.

## Revisión óptica y térmica

El filtro **Revisión óptica** muestra los cruces de la cohorte con una nueva medición utilizable en la fecha principal. Un registro con medida únicamente en el año alternativo queda fuera de ese filtro. En la ficha, **Comparar sobre el mapa** abre la serie de GlobFire. Desde **Áreas finales** se alternan la huella, la primera lectura Landsat si existe, la revisión y el control temporal si lo hay. Los enlaces de escena abren los metadatos STAC. El selector **Otro año** conserva la huella GlobFire como referencia espacial y cambia el contorno regional. No traslada la cronología, el parte ni la identidad de un incendio al otro.

Fijamos 531 pares de los 2.776, sin duplicar los que cumplen varios criterios. Incluimos los 419 sin resultado Landsat, los cuatro con contraste negativo, los 100 estrictos del piloto original y los 50 con un segundo perímetro de IoU ≥ 0,70 en otro año. Añadimos las 50 fechas alternativas por separado. La selección depende en parte del primer resultado y por ello no estima la concordancia general. El diseño de las 581 evaluaciones tiene SHA-256 `3afdcba08c04d268c3c1ab3a7e35004e0f61e636115ac655e62751c08dcc333f`.

- Desde 2016 se mide [Sentinel-2 L2A de Copernicus](https://sentiwiki.copernicus.eu/web/s2-products). Para cada producto se leen la escala y los desplazamientos de B8A y B12 en el XML SAFE. Se descartan el relleno, valores de reflectancia fuera de [0,1], denominadores nulos y píxeles fuera de las clases 4 y 5 de SCL. Las nubes y las sombras residuales siguen siendo posibles. Antes de 2016 se usa otra pareja de fechas [Landsat](https://www.usgs.gov/landsat-missions/landsat-normalized-burn-ratio), excluyendo los dos días previamente seleccionados si existen. Esta repetición temporal comparte la familia de sensores. Excluimos fechas anteriores a 1984.
- Usamos la fecha conjunta del cruce original y, en los controles de otro año, solo las fechas del registro alternativo. Se consideran hasta 56 días a cada lado, fuera del intervalo. Ordenamos por distancia en días + 0,8 × porcentaje de nubes de la escena + 120 × fracción del recorte sin cubrir. Exigimos que la escena cubra al menos la mitad de la caja. Por lado se leen hasta tres fechas distintas, parando al lograr un 85 % de píxeles útiles en ambas zonas. Entre las parejas leídas elegimos la que maximiza la menor cobertura coincidente de ambas zonas. En empate se respeta el orden previo. El signo del contraste no interviene en esta elección.
- Recalculamos la mediana del dNBR en la intersección y le restamos la del anillo exterior a 300–1.500 m de la unión. Cada zona debe conservar al menos 20 celdas y el 50 % de su superficie muestreada. Se mantienen los límites de 120 días y 300 m por celda. Los mapas reducidos se generan después de medir y conservan huecos sin datos. El contraste es sensible al calendario, a la fenología, a la resolución y a las máscaras. No estima severidad ni demuestra que los dos registros correspondan al mismo fuego.
- En el control térmico se cuenta el centro de cada detección [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/) dentro de la intersección original, incluido el borde, entre siete días antes y siete después del inicio regional, ambos inclusive en UTC. Se suman pasadas MODIS y VIIRS sin convertirlas en focos independientes. La confianza baja es un subconjunto. Contar detecciones alrededor de una fecha de catálogo no fija la ignición. La selección estricta ya exige detecciones FIRMS en GlobFire, por lo que existe dependencia entre las dos pruebas.

Se obtienen 258 mediciones en 531 fechas principales, 188 mediante Sentinel-2 y 70 mediante otras fechas de Landsat. De los 419 pares antes sin lectura, 161 se recuperan (104 y 57 respectivamente). En estos últimos, tres contrastes son negativos y permanecen publicados. Los otros 258 casos sin medición se distribuyen entre cobertura insuficiente (193), fechas (35), escala (23) y ausencia de escenas (7). En conjunto, 2.518 de 2.776 tienen al menos una medición (90,7 %). En 97 hay dos y en 96 de ellos coincide el signo. La elección de casos impide extrapolar esa proporción.

Al contar una vez cada identificador anual de GlobFire, la cobertura pasa de 2.183 a 2.333 de 2.552 identificadores. La diferencia de 150 frente a los 161 pares recuperados se explica por la presencia de un mismo identificador en varios cruces. Ninguna cifra cuenta incendios físicos únicos.

| Fuente regional | Pares | Original con medición | Recuperados | Con alguna medición |
| --- | ---: | ---: | ---: | ---: |
| Australia | 632 | 513 | 39 | 552 |
| NFDB | 194 | 107 | 19 | 126 |
| EFFIS | 523 | 496 | 21 | 517 |
| ICNF | 61 | 60 | 1 | 61 |
| MTBS | 1.136 | 1.016 | 67 | 1.083 |
| NBAC | 6 | 3 | 2 | 5 |
| NIFC | 224 | 162 | 12 | 174 |
| **Total** | **2.776** | **2.357** | **161** | **2.518** |

| Contraste negativo original | Landsat original | Revisión | Interpretación |
| --- | ---: | ---: | --- |
| Australia · `au-v4-63505` | −0,004480 | +0,087337 | Cambia el signo con otras fechas Landsat |
| Oklahoma · `mtbs-21849` | −0,108407 | −0,172218 | Se conserva el signo con otras fechas Landsat |
| Ucrania · `effis-182803` | −0,131782 | −0,160425 | Sentinel-2 también da un valor negativo |
| Argelia · `effis-18688` | −0,048841 | — | Sentinel-2 con cobertura insuficiente |

Hay medición en 26 de los 50 controles de otro año. Entre los 19 con revisión válida en ambos años, el segundo incendio tiene contraste positivo en 17 y supera al primero en tres. En Florida da +0,458831 en 2017 y +0,463038 en 2023. Una respuesta espectral parecida en la misma zona puede corresponder a episodios distintos.

En 2.775 de los 2.776 cruces principales hay al menos un centro en esa ventana. El único cero es `ca-NFDB_poly_1972to2020_20250630-11887`. En los otros años hay 22 ventanas con detecciones, ocho ceros y 20 sin ventana completa en 2002–2025. Florida permite comprobar por qué importa el año. MTBS clasifica el episodio del 18 de marzo de 2017 como incendio forestal (78 detecciones) y el del 1 de febrero de 2023 como quema prescrita (43).

Los archivos [revisit.csv](../frontend/public/evidence/revisit.csv) y [timing.csv](../frontend/public/evidence/timing.csv) se unen por `record` y `reference`. El primero incluye los identificadores STAC, las fechas, las huellas SHA-256 de los recortes y del XML cuando procede y un enlace relativo al visor. El segundo identifica cada fecha regional, el tipo comunicado, las detecciones totales por sensor y las cuentas diarias. Los nulos se conservan como celdas vacías. Las claves no sustituyen las identidades de los catálogos originales.

## Tercer pase sobre las lagunas ópticas

Selecciona **Con medición**, **Sin medición** o **Nuevas medidas** en el globo. Activa las capas EFFIS y de archivos regionales para abarcar las siete fuentes. En la ficha, **Ver dNBR en el mapa** abre la lectura sobre las dos huellas. El porcentaje de solapamiento despliega la ficha de contraste, con los enlaces STAC y los recuentos de píxeles por escena. Se puede volver a la cronología sin atribuir al incendio una fecha de avance derivada de la imagen.

| Fuente | Con medición tras el segundo pase | Recuperados ahora | Medidos | Sin medición |
| --- | ---: | ---: | ---: | ---: |
| Australia | 552 | 56 | 608 | 24 |
| NFDB | 126 | 38 | 164 | 30 |
| EFFIS | 517 | 5 | 522 | 1 |
| ICNF | 61 | 0 | 61 | 0 |
| MTBS | 1.083 | 46 | 1.129 | 7 |
| NBAC | 5 | 1 | 6 | 0 |
| NIFC | 174 | 3 | 177 | 47 |
| **Total** | **2.518** | **149** | **2.667** | **109** |

Los 2.667 cruces medidos corresponden a **2.480 de los 2.552 identificadores anuales distintos** de GlobFire en la selección estricta. Varias fuentes regionales pueden apuntar al mismo registro satelital. El 96,1 % se refiere a cruces de esta selección y no se extrapola al conjunto mundial.

El diseño del tercer pase contiene exactamente los 258 cruces sin medición después de las dos primeras lecturas. El SHA-256 de `data/cache/evidence-v5/design.json` es `1904a7d5be6bdd9ced97794427e96d252b217ba0d1124016fdd7b75030235ec8`. No se altera la selección, el intervalo conjunto, el máximo de 56 días por lado, las máscaras de reflectancia ni el umbral final de 20 celdas y un 50 % en ambas zonas. Se mantienen 35 exclusiones por fechas (34 NIFC y una de Canadá). Sustituir el cierre administrativo por el final de GlobFire cambiaría la pregunta. En otros 74 casos falta cobertura, incluidos dos que caen por debajo del umbral en la repetición de la máscara. Agua, nieve, nubes y huecos del sensor pueden limitar la muestra.

- Se conserva la caja completa de las geometrías originales más 1.550 m de margen. Si hace falta se amplía la cuadrícula, hasta 1.024 por eje, con paso aproximado máximo de 250 m. Se recuperan los 23 cruces grandes, 125 de cobertura insuficiente y uno sin escenas en la primera lectura.
- Se permite que una tesela cubra solo el 2 % de la caja para que varias teselas puedan complementarse. Se aplica el orden por distancia temporal, nubes y fracción exterior ya descrito. Hasta ocho intentos por lado y familia, con parada al cubrir el 95 % tanto de la zona común como del anillo en ese lado. En cada celda se toma la primera lectura válida. La reproducción comprueba el mismo resultado recorriendo la lista en sentido inverso y sobrescribiendo. Se compara el SHA-256 de los dos índices de procedencia.
- Orden prefijado por año de inicio. TM/ETM+ antes de 2013, TM/ETM+ y después OLI en 2013, OLI desde 2014 con MSI como segunda opción desde 2016 y TM/ETM+ como última opción hasta 2023. Sin mezclar familias ni buscar el mayor cambio. Las 149 lecturas retenidas (101 TM/ETM+, 42 OLI, 6 MSI) dan contraste positivo. Esto no demuestra identidad, causa ni severidad.
- En 140 casos se usó más de una escena en al menos un lado. Para cada par de días antes/después, calculamos las fracciones de píxeles válidos de la zona común y del anillo. La suma de los mínimos por par de días es la coincidencia temporal (mediana del conjunto 87,25 %). Mide el solapamiento de las distribuciones de fechas, sin exigir que las celdas tengan la misma posición. Un valor bajo aconseja revisar el posible efecto de la fenología.
- En Sentinel-2 se encontraron clases SCL superiores a 11 en algunos recortes reducidos. Solo se aceptaron 4 y 5. Para comprobar la sensibilidad se extrajo SCL por separado, con paso solicitado inferior a 20 m y factor impar para conservar los centros. Las ventanas se parten antes del límite de 2.048 píxeles. La segunda lectura rechaza códigos fuera de 0–11. Se dejan fijas B8A y B12. De las 210 mediciones de prueba, 206 mantienen la cobertura, sin cambios de signo y con diferencia absoluta mediana de 0,000389. En `effis-11264` y `pt-icnf-ardida_2017-67890` se conserva la primera medición Landsat y se advierte que la revisión de Sentinel-2 depende de la máscara. Se excluyen dos lecturas nuevas de NFDB (13988 y 7722). Solo se auditaron observaciones que inicialmente daban medición, por lo que este control no cuantifica posibles falsos descartes.
- [composite.csv](../frontend/public/evidence/composite.csv) conserva todas las tentativas. [acquisitions.csv](../frontend/public/evidence/acquisitions.csv) contiene 1.280 aportaciones con fecha, posición en la lista, píxeles comunes y exclusivos, recuento en el anillo y hashes de origen. [dates.csv](../frontend/public/evidence/dates.csv) permite repetir la coincidencia de fechas. [masks.csv](../frontend/public/evidence/masks.csv) incluye las cuatro lecturas sensibles. El JSON `fireline/contrast/2` identifica la vista y referencia activas y agrupa las pruebas en `optical`. La clave `landsat` conserva la lectura inicial.
- Los GeoTIFF de `data/cache/evidence-v5/science/` se unen por `record` en `files.csv`. En EPSG:4326, las bandas son dNBR antes menos después (NaN si falta), escena anterior y posterior (posición desde 1, cero sin lectura) y zona (0 exterior, 1 común, 2 anillo, 3 solo GlobFire, 4 solo regional). La cuadrícula corresponde al muestreo del análisis. La vista web reducida no interviene en las mediciones. Se elige la codificación sin pérdida más pequeña tras gzip entre la matriz de colores y tres predictores espaciales. La prueba del visor comprueba la huella conjunta de los 2.769 rásteres anteriores ya decodificados.

El paquete local `data/cache/evidence-v5/fireline-optical-v5.zip` reúne los 149 GeoTIFF aceptados, su índice, las cuatro tablas del tercer pase, instrucciones de lectura y sumas SHA-256. Se genera fuera del cliente web. Para comprobar un archivo ya creado, ejecuta `python -m pipeline.atlas.composite_bundle --verify data/cache/evidence-v5/fireline-optical-v5.zip`. La comprobación lee las bandas del ZIP y contrasta sus medianas con el CSV (tolerancia absoluta de 0,000001 por redondeo y Float32). Verifica los conteos de celdas, los índices de procedencia, la identidad de cada escena y su aportación a cada zona. Para volver a calcular el NBR desde las bandas del satélite hacen falta los recortes de origen.

## Reproducción y pruebas

La compilación normal solo necesita los índices que acompañan al código. Comprueba la edición, los SHA-256 del CSV y de los binarios, el tamaño de cada archivo y el presupuesto total. El navegador descarga los índices y los mapas de contraste bajo demanda.

Para recalcular los datos desde la raíz hacen falta el atlas completo en `frontend/public/atlas`, los GeoParquet de la misma edición en `data/cache/v2/gis`, los 24 ficheros anuales `data/raw/global-atlas/globfire_AAAA.gpkg.gz`, curl y el entorno de `pipeline/chronicle/requirements.txt`. El primer paso comprueba las sumas de los GeoPackage y fija la selección en `data/cache/evidence-v2/design.json`. La primera consulta óptica usa red. Si ya se dispone de los recortes y del registro de fallos, añade `--offline` a `pipeline.atlas.optical` para reproducir la evaluación localmente.

```sh
data/cache/context/env/bin/python -m pipeline.atlas.overlap
data/cache/context/env/bin/python -m pipeline.atlas.optical
data/cache/context/env/bin/python -m pipeline.atlas.strict
data/cache/context/env/bin/python -m pipeline.atlas.report_points
data/cache/context/env/bin/python -m pipeline.atlas.controls
data/cache/context/env/bin/python -m pipeline.atlas.revisit
data/cache/context/env/bin/python -m pipeline.atlas.revisit --offline
data/cache/context/env/bin/python -m pipeline.atlas.revisit_thermal
data/cache/context/env/bin/python -m pipeline.atlas.composite
data/cache/context/env/bin/python -m pipeline.atlas.composite --offline
data/cache/context/env/bin/python -m pipeline.atlas.scene_classes
data/cache/context/env/bin/python -m pipeline.atlas.scene_classes --offline
data/cache/context/env/bin/python -m pipeline.atlas.evidence
data/cache/context/env/bin/python -m pipeline.atlas.composite_bundle
data/cache/context/env/bin/python -m pytest -q pipeline/tests/test_evidence_contrast.py pipeline/tests/test_strict_evidence.py pipeline/tests/test_revisit.py pipeline/tests/test_composite.py
cd frontend
npm run build
npm run lint
node scripts/evidence-test.mjs
node scripts/evidence-browser-test.mjs
node --experimental-strip-types --test src/atlas/map/terrarium.test.mjs src/atlas/brief.test.mjs
```

La revisión requiere las tablas FIRMS en `data/cache/chronicle/tables`. Los recortes de imagen, los metadatos SAFE, los resultados por par y los hashes de los insumos térmicos se guardan en `data/cache/evidence-v4/`. Con `--retry` se reintentan las consultas fallidas y con `--offline` se exige reproducir los resultados guardados.

El diseño estricto queda fijado en `data/cache/evidence-v3/strict.json` con SHA-256 `992e4600762b2c4669403c8270b2e49e9a95b56c490a9a0ba3c4e3127c8371ae`. El proceso admite reanudación por registro. Con `--offline`, `strict` comprueba cada nuevo resultado frente a los recortes locales y `report_points` utiliza los dos ZIP originales. Con `--retry`, `strict` reintenta los registros fallidos. El empaquetado vuelve a rasterizar los polígonos y coteja las cuatro zonas de todos los pares medidos. El resumen por año y fuente y las huellas de los cuatro insumos se guardan en `data/cache/evidence-v3/summary.json`.

Las pruebas de navegador requieren Chrome y los datos locales. Comprueban las siete fuentes, los filtros y resultados, la apertura y el retorno, los errores recuperables, las referencias inválidas y la estabilidad del contorno al mover el reloj. Cubren anchos de 1440, 390 y 320 píxeles.

Para repetir solo los saltos de la ficha, ejecuta `ATLAS_BRIEF_ONLY=1 node scripts/evidence-browser-test.mjs` desde `frontend/`. La prueba incluye una reconstrucción portuguesa, Bobcat, Ourense, GlobFire, La Carolina y un parte de ICS-209 sin contorno.

Con `EVIDENCE_LIVE=1 node scripts/evidence-browser-test.mjs` se prueban la composición australiana, Florida en dos años, Ucrania, Losse, Laza y la comparación de Laza con cartografía y relieve públicos. El archivo de incendios se sigue leyendo en local. Las capturas se guardan en `data/cache/evidence-v1`. Estos tiempos no miden la latencia de producción. El remuestreo del relieve interpola alturas al ampliar una tesela de menor resolución y conserva la resolución nativa de la fuente.


La edición evaluada tiene SHA-256 `0f4f5005fdc2667dba5cafa751e9c9e539c8b862c586b88956a4ed23dee66ff1` para la selección y `d5e98ae9f9cc4106d84c7e2fa7d131954484e558239074460f8d0fe72871349a` para `data/cache/evidence-v2/optical.json`. Este último registra los recortes, las consultas, sus sumas y los intentos fallidos. Una solicitud devolvió HTTP 424 y se usó otra escena. Una descarga nueva puede cambiar si el catálogo o la disponibilidad cambian.
