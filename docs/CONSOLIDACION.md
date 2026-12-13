# Consolidación de Fireline Atlas

La [revisión posterior de claridad y navegación](CLARIDAD_Y_NAVEGACION.md) documenta la versión actual del cliente, los controles que se repitieron y los recorridos públicos. La entrega original se conserva como referencia.

Registro de ejecución local, iniciado el 13 de diciembre de 2026. Ampliación de fuentes y funcionalidades congelada. Las evidencias voluminosas se guardan en `data/cache/consolidacion`, fuera de Git. Publicada y comprobada en Cloudflare. Ver [entrega y resultados](ENTREGA_CONSOLIDACION.md).

| Hito | Condición de salida | Estado |
|---|---|---|
| 1. Referencia | Inventario, versión y edición contrastadas, censo, capturas y mediciones reproducibles | Comprobada |
| 2. Pérdidas silenciosas | Fallos repetidos antes, recuperados después, sin recargar ni contaminar otra ficha | 14 regresiones y 14 interrupciones verificadas |
| 3. Decisiones | Paridad Python y cliente, cuatro modos, ocho estados, procedencia y cobertura de consumidores | Paridad, visor y exportaciones verificados |
| 4. Renderizado | Cámara y capas proyectadas, cobertura, desconexiones, recuperación y limpieza en el mismo lienzo | 1.490 fichas y dos rutas de GlobFire verificadas |
| 5. Sistema visual | Guía aprobada aplicada, catálogo, idiomas, teclado, táctil, contraste y cinco anchos | 25 disposiciones y 18 vistas comprobadas |
| 6. Verificación | Comprobación rápida y completa, edición íntegra, Chrome con 1.000 IDs o más y segunda semilla, comparación y proveedores | Edición, navegador y proveedores comprobados |
| 7. Entrega | Sin incidencias pendientes, presupuestos, reversión, candidato comprobado, promoción y prueba pública | Publicada y comprobada |

## Referencia congelada

- Raíz física del repositorio `fireline-atlas`, rama local `main`, revisión `76bd3ad59c8f55de0d4cccd434bf1fc2dea1015d`. Árbol seguido limpio al inicio. Se conservan aparte los archivos previos de diseño y auditoría. Sus originales permanecen intactos.
- Compilación `data/cache/map-rounds/pages-76bd3ad59c8f55de0d4cccd434bf1fc2dea1015d` idéntica a dist al inicio. En producción, /?case=effis-14935 carga main-DDgT2lIk.js, la edición 07a2e0b3, cuatro detecciones y tres de confianza baja. La vista oculta en la previsualización se estabilizó al mostrarla. Incluir suspensión y reanudación en la matriz.
- El SHA-256 del manifiesto local de datos es `aff568257dcc98566749a6697aa24d80c1c4ceffe800cd427681ec6ab816b8ac`, igual al pin de producción. Referencias en `reference/{revision,design.sha256,censo.csv,reproduce.json}`. El censo recalculado coincide byte por byte con el de diagnóstico.
- 13.363.239 registros canónicos, 9.557 alias excluidos. Una relación entre registros no demuestra identidad física. 3.366 sin ubicación, 34.061 puntos, 2.718.493 perímetros, 10.607.319 secuencias (10.607.050 diarias, 28 horarias y 241 de mapas o anotaciones). 46.242 correcciones regionales, 811 recuperan contornos sin representación previa. Este recuento no valida cada píxel.

## Incidencias iniciales y resultado

| Clave | Síntoma y ejemplo | Causa y alcance a comprobar | Corrección y prueba |
|---|---|---|---|
| R1 | au-v4-20253 se convierte en punto al cortar correcciones | La excepción elimina geometría sin conservar evidencia del contorno esperado. Alcance potencial de 46.242 | Prueba superada, véase el detalle |
| R2 | 21391187 de 2025 aparece como perímetro en la selección y pierde sus 12 días ante un fallo anual | Estado inferido del número de geometrías, lectura conjunta de activos independientes. 10.607.050 con varios días | Prueba superada, véase el detalle |
| R3 | Losse pierde cuatro detecciones sin aviso | El cargador opcional confunde error y ausencia de perfil. 109.675 registros EFFIS | Prueba superada, véase el detalle |
| R4 | Cambio entre effis-288821 y effis-19922, terreno incompleto | Comprobar que el estado de servicio no se hereda entre encuadres | Prueba superada |

## Mediciones iniciales

`frontend/scripts/qa/benchmark.mjs` en Chrome. 5 repeticiones de 4 fichas (Losse, GlobFire 21391187, NSW 20253, pt-081) a 1440 × 900 y movimiento reducido. Cada contexto abre en frío y navega de nuevo con caché de transporte simulada por URL y rango. El interceptor sirve la aplicación y los datos reales, con imágenes y DEM de control y 40 ms de latencia por petición no reutilizada. No mide latencia de proveedores ni caché HTTP nativa. La vista útil requiere la cabecera de evidencia, la geometría requiere un objeto renderizado o máscara activa y el detalle exige cámara quieta, terreno e imágenes listos durante 300 ms. Se registra el comienzo de ese intervalo. El heap es el de JS antes de forzar recogida de basura, no la memoria de GPU. Tráfico medido como cuerpo servido sin cabeceras.

| Medida, mediana / p95 | Frío | Reutilizado |
|---|---|---|
| Ficha, ms | 490 / 617 | 368 / 445 |
| Geometría, ms | 538 / 721 | 416 / 549 |
| Detalle, ms | 755 / 934 | 497 / 697 |
| Solicitudes sin acierto | 84 / 113 | 0 / 1 |
| Bytes | 4252466 / 5521750 | 0 / 2375 |
| Heap, bytes | 50300525 / 95121961 | 92106562 / 157462841 |
| p95 entre fotogramas, ms | 17 / 17 | 17 / 17 |

Datos por visita en `reference/perf.json`, capturas de control en `reference/*.jpg`. Para cartografía con proveedores, conservar también las rondas reales anteriores en `data/cache/map-rounds`. Ver [mapa del sistema](ARQUITECTURA_ATLAS.md).

La primera medición omitía el archivo separado de posiciones de FIRMS. Tras incorporar su espejo se repitió la tanda completa. La tabla corresponde a esa segunda tanda. En la referencia fallan 8 de 14 ensayos de recuperación, incluidos búsqueda y selección. El bloqueo del índice rápido por sí solo sí conserva los doce días. Evidencia en `reference/recovery.json`.

### Primera corrección y contraste de edición

- R1. Los grupos de correcciones se validan por digest. Un fallo retira el contorno descartado, conserva la expectativa y permite reintentar. El reintento se comprueba también desde selección.
- R2. El trabajador consulta por separado malla, fechas, observaciones e incertidumbre. La selección, la búsqueda por identificador y la ficha distinguen días únicos de geometrías. Un contorno generalizado conserva contexto al fallar la malla sin intentar emparejar celdas con él.
- R3. Un perfil incompleto por red es recuperable. La prueba exige las cuatro detecciones, las tres dudosas, cobertura ausente y cero observado en casos independientes.
- Chrome local en la compilación intermedia. Pasan 14/14 en qa/recovery.mjs y 14/14 en qa/interrupt.mjs con peticiones en vuelo, errores y respuestas tardías. Los segundos cubren también imágenes de La Carolina, análisis portugués y observaciones GOFER. Resultados locales en r2 y logs/race3.
- Verificación de datos independiente del navegador. qa/global-edition.mjs y pipeline.validation.world contrastaron los 12.567.011 registros, sus 424.565.217 celdas y totales de 143.384.347 detecciones. pipeline.validation.dossiers leyó los 90.027 grupos completos, 805.785 claves locales contando alias y 88.506 vínculos. Se mantuvieron las 86.126 relaciones candidatas como tales. Los validadores no escriben en la edición.

### Vecinos y ubicación cartográfica

- R4. En escritorio y móvil se pasó desde Losse a effis-288821 sin las dos fuentes de elevación y después a effis-19922 con la red restaurada. Se conservó el mapa y todas las teselas visibles de relieve volvieron a tener datos. Pasaron 18 ejecuciones de ortho-loading, nueve por dispositivo, con movimiento y reintentos. Evidencias en logs/r4-0 y logs/r4-1.
- R5. El centro de una envolvente podía caer en un hueco o entre islas. La primera prueba en qa/anchors.mjs falla en el centro de un hueco. En 744 de 647.742 geometrías regionales, la coordenada de catálogo tampoco está en la geometría representada. El punto de selección y las etiquetas usan ahora el tramo interior de una recta que corta la pieza mayor cuando el punto original resulta inadecuado. No se altera la coordenada publicada. pipeline.validation.regional compara contra GIS y comprueba con GEOS el punto de dibujo y cada polígono. Pasan las 684.865 filas, 46.242 correcciones, 811 contornos recuperados sobre el índice original. Una primera implementación falló en la diagonal de au-v4-20287 por precisión decimal. Se exige margen alrededor del punto.
- R6. En la muestra inicial aparece una clase nueva de mapas vacíos con geometría cargada. El polígono de ca-NFDB_poly_1972to2020_20250630-41036 proyecta menos de un píxel. La fase 4 corrigió la escala. La fase 5 resolvió también la colisión del aviso y la leyenda a 768 px en 21426396.

### Decisiones y recuperación del mapa

- Extracción de la interpretación de geometrías, tiempo, husos y datos auxiliares a caseData. Se elimina la segunda definición de tipo de ficha. La [matriz de decisiones y guía de fuentes](DECISIONES_ATLAS.md) recoge el contrato y sus excepciones. Paridad verificada en 1.792 combinaciones y 50 estados de origen, transporte y visibilidad. La primera suite integrada de Atlas pasó en Chrome en 62,6 segundos.
- R6. Primera muestra automatizada, semilla 3857461, 1.237 identificadores. Tres huellas subpíxel, una canadiense y dos de NIFC. El marcador situado en la geometría se distingue de un contorno si ocupa menos de ocho píxeles de pantalla. Las tres regresiones pasan en full/small. El test inicial para píxeles excesivamente rojos no detectaba el amarillo de 21426396. Se revisó la captura y se compara frente al verde sintético.
- R7. Los clientes de herramientas interpretaban mensajes en inglés como estado de carga. Un fallo del expediente obligaba a salir y volver. Ahora hay estado separado, atribución de resultados parciales y reintento, también sin ubicación. Se verificaron cuatro recuperaciones con datos truncados.
- R8. El ajuste de cámara dejaba de escuchar al cambiar las dimensiones después de estabilizar el terreno. Al pasar de 1440 a 320 px en effis-288821 se cortaban 25 vértices. La prueba de proyección observa ahora cero y no interrumpe la navegación manual.
- R9. Al restablecer WebGL, la reconstrucción del estilo perdía texturas y dejaba un fondo violeta. Ahora se restituye el motor con la cámara exacta y el registro seleccionado. Se verificaron el aviso, la recuperación, la siguiente ficha y la limpieza. Evidencia en full/restored.jpg y logs/context-current.
- Contraste completo de las otras 111.363 fichas locales contra el índice GIS y 9.557 alias. Se verificaron 17.205 objetos de la edición por digest. Las coordenadas de consulta EFFIS se generan sobre el componente mayor simplificado. Las coordenadas GIS proceden de la geometría original. No se impuso una tolerancia arbitraria entre puntos de distinta definición. Se reprodujeron todos los contornos y coordenadas EFFIS desde el archivo original, 109.675 perfiles, 656.813 observaciones y los 1.376.132 cambios horarios GOFER.

### Lámina, ficha y componentes

- R10. Un índice GOFER interrumpido reducía las secuencias del globo de 269 a 241 sin aviso. Separada la recuperación de California de las demás reconstrucciones. 404, 429 y truncamiento se recuperan en el mismo mapa, incluido Antelope. Antes y después en plate0 y full/missing-index.json.
- R11. Dos revisiones de MedEU (12321 y 51464) reducían el área grabada en 14,53 y 49,74 ha. La gráfica las recortaba a cero. El cálculo firmado en caseFormat alimenta ahora tabla, gráfica y descarga según el reloj activo. Las tasas diarias llevan su propia unidad. El test signed-change compara mapas originales, ejes de Chrome y CSV.
- R12. Resueltos solapes de años, leyenda y créditos, reloj sobre la columna de eventos, pérdida de la tercera gráfica en tableta, títulos truncados, foco y contraste. Las cuatro etiquetas de mapas futuros visibles al abrir pt-081 en el paso 3 se han ocultado en el terreno. El listado permite navegar por todos los pasos. QA por teclado y toque a 320, 390, 768 y 1440 px. Se comprobó la propagación y reversión del color en 17 vistas. Cero infracciones automáticas en esas vistas tras la corrección. La [guía y catálogo](SISTEMA_VISUAL.md) identifica las reglas comunes. El ensayo de Atlas terminó en 61,9 s.
- R13. Durante la revisión visual, al cortar todos los proveedores, el relieve de reserva aparecía cargado pero en Losse dejaba 2.139/5.184 muestras de fondo vacío. En La Carolina, 4.991/5.184. Resuelto al teselar localmente la reserva, que antes era una imagen mundial recortada por la cámara. Sin huecos en 12 encuadres hasta zoom 19,5, con 5.184 muestras por vista. Se probaron fallo de lectura y reintento. Evidencia en logs/cover0 y logs/cover2.

### Integridad de la edición y transporte

- R14. El servicio de caché intentaba guardar enteros los binarios de relieve y expedientes tras leer un intervalo. El ensayo de precarga reproducía seis solicitudes de recursos pesados y una repetida. Ahora guarda solo intervalos completos coincidentes, aislados por edición y origen. El cliente sigue validando su contenido. La prueba con el trabajador empaquetado cubre cuota agotada, desconexión, cambios de versión y repetición. Evidencia en logs/cache0 y logs/cache-current.
- Se ejecutaron los seis controles de edición con el espejo completo. Se conciliaron los 12.567.011 eventos mundiales, las 684.865 filas regionales y las 111.363 restantes con el almacén de expedientes. Los 9.557 alias se contabilizan por separado. No se interpreta una asociación entre fuentes como otro incendio. Resultados en verify/edition-checks.json y verify/checks.

### Reproductores y controles en condiciones adversas

- R15. Una imagen Terrarium ausente detenía la malla completa de Pinhão. El reproductor aprovecha ahora las teselas de elevación de la misma edición que el atlas. Una petición del horizonte no bloquea la evidencia local. Las fotografías de referencia usan el servicio portugués DGT 2025 y la base EOX 2016 con procedencia separada del vídeo de 2019. La escena exige cobertura de teselas y separa el fallo del fondo del fallo del relieve. Se verificaron relieves no planos, dos anillos en ambos reproductores y reintentos en Chrome. Evidencia anterior en logs/spec0 y logs/spec1.
- R16. La fecha de Sentinel-2 seguía visible al fallar su descarga en Larouco. La capa se oculta, se indica la situación y se recupera la pasada solicitada. El aviso sigue el instante actual. La misma recuperación por recurso cubre los tiempos de llegada, severidad, escenario y vegetación. La prueba specialist fuerza un 503 en la llegada y un 429 en la imagen. La escena conserva los datos independientes. Los 40 controles originales pasaron en la compilación empaquetada.
- R17. Los avisos de reserva tapaban la elección «Original» a 390 px en la comparación de GlobFire 7880480. Ahora tienen fila propia antes del desplegable. La navegación y descarga funcionan con los avisos presentes a 320, 390 y 1440 px en tres idiomas. Evidencias en plate0/390-stack.jpg y logs/evidence-touch0 y 1.
- El ensayo de la lámina exige recuperar exactamente las dimensiones de la celda central y la resolución del lienzo al volver de una ficha sin ubicación. Se actualizan las expectativas de texto de la leyenda. Los filtros y la navegación por nueve archivos pasaron en 35,8 s.
- Se contrastaron los seis formatos de exportación y el vídeo con lectores independientes. GDAL y PyArrow coinciden en cuatro geometrías y área final. Se comparan todos los píxeles GeoTIFF con el DEM empaquetado. La exportación pública excluye las dos aportaciones privadas. Las series CSV conservan los 40 pasos y los cortes parciales excluyen fechas futuras.

### Cierre de la validación

- Las dos semillas del candidato 14c94d9e pasaron en Chrome. En la primera se abrieron 1.237 casos en 112,1 s y en la segunda 253 adicionales en 25 s. No se promocionó este paquete. Se revisaron también los resultados no concluyentes de accesibilidad.
- R18. Los cuadros de leyenda y la tabla de detecciones tenían nombre accesible sin una función que lo soportara. En varias fichas tampoco era posible saltar al contenido principal por región. Se asigna una región principal al atlas y al expediente sin posición, un grupo a la leyenda y una región a la tabla. Pasan las 18 vistas de access, incluida la ficha sin coordenadas. Se repite toda la puerta de publicación sobre la nueva compilación.
- R19. En macOS, los procesos auxiliares de Chrome podían retener la salida tras cerrar el navegador. El verificador espera el módulo completo y sus aserciones, vacía ambas salidas y respeta los códigos de error. Se probaron una excepción y una salida 3. Se conserva el historial de las ejecuciones interrumpidas en gate y candidate. La ejecución para publicación se guarda aparte.
- R20. En la revisión pública del candidato, el reloj portugués de GlobFire 2025/21391187 resumía la diferencia entre fechas en inglés (13 días transcurridos). La cobertura se cuenta sobre los días de calendario incluidos y la ventana del 13 al 26 de agosto tiene 12 días con cartografía de 14 posibles. El formato compartido distingue cobertura y duración, mantiene los años en intervalos que cruzan diciembre y usa el idioma elegido para las cifras de superficie y potencia. Prueba calendar en tres idiomas con GlobFire y La Carolina. Evidencias logs/calendar0 y logs/calendar-2.
- R21. Al inyectar una detección sin potencia en pt-081, el gráfico y su CSV introducían un cero. La adaptación térmica conserva el nulo, omite su contribución al máximo y deja un hueco en la curva y la celda. Un cero observado permanece visible y se descarga como cero. La misma interrupción visual se aplica a huecos de meteorología. Prueba thermal con ambos valores, logs/thermal0 y logs/thermal-2. La revisión de las series archivadas de los estudios (80.304 detecciones), GOFER (854.441) y Larouco (1.914 de satélite) no encontró esa carencia. Las 1.370 anotaciones de llama RGB de Pinhão carecen de esa medida por definición.


### Entrega

- R22. Al cruzar el nivel de ortofoto durante el zoom en Antelope, el contador de solicitudes de menor resolución confundía hijos pendientes con huecos. La prueba de transición conservó el contador original y comprobó en tres repeticiones la cobertura efectiva de cada tesela pendiente en el conjunto dibujado. Se confirmaron las mismas relaciones en otra prueba con USGS. Evidencia en inspect/advanced1, advanced2, advanced3 y us-live.
- El espejo reducido omitía 419 particiones solicitadas durante el primer recorrido. Se repitieron las dos semillas tras reconstruir las necesarias y se verificaron sin fallos de recursos. La prueba confirm compara de forma explícita los 436 pares de apertura con y sin acceso rápido. Ninguna prueba de recuperación se ha eliminado.
- Las compilaciones intermedias permanecen separadas. El directorio final contiene full-checks.json, los resultados, capturas, mediciones y registros del cliente publicado. final-live conserva los resultados de los servicios externos. Los detalles de aplicación, edición y límites están en la entrega. Ningún defecto reproducido en estos ensayos queda abierto.
