# Entender, medir y comprobar un incendio

Entrega del 14 de diciembre de 2026. El código del visor corresponde a `0570551a`. Las cifras de cada prueba se refieren al artefacto y la edición identificados en [el acta de verificación](VERIFICACION_PRODUCTO.json). Las instrucciones para repetir las comprobaciones están en [Validación del atlas](VALIDACION_ATLAS.md).

## Cómo orientarse

En una ficha pequeña como Camacha conviene mirar primero la fecha del contorno y la del fondo. La ortofoto nítida de Madeira se hizo entre junio y octubre de 2023. El incendio está cartografiado en abril. Un contorno y una detección de calor no permiten reconstruir un itinerario ni una hora de ignición. Si la foto tarda, se conserva la mejor cobertura continua disponible y se identifica su procedencia.

Para ver una ladera, abre **Medir en el mapa**, elige el perfil y traza una línea. Puedes mover los extremos o introducir sus coordenadas y volver a calcular sin cambiar de vista. Para contestar cuál de dos laderas es más inclinada, compara dos zonas. La diferencia de altura entre los extremos de una línea podría ocultar una subida y una bajada. Con una cobertura incompleta hay que revisar las zonas antes de concluir.

En **Comparar fechas**, comprueba si has elegido mapas o fotografías. La fecha de una fotografía indica cuándo se tomó. Dos imágenes pueden cubrir toda la vista y tener muy pocos píxeles comparables dentro del contorno. Cuando haya un par del estudio, descarga su CSV para comprobarlo. Para enseñar solo la vista pública, usa **Compartir**. Para conservar trabajo privado fuera de ese navegador, exporta el proyecto.

## Seis fases y ocho frentes

| Fase | Qué cambió para quien la usa | Prueba que puede refutar el resultado |
|---|---|---|
| 1 · Cartografía | De un fondo genérico a una selección por cobertura, con fecha, detalle servido y fuente del relieve | Misma cámara, teselas vacías, cambio de territorio y pérdida de servicio |
| 2 · Medición | Del perfil aislado a diez instrumentos con un editor, corrección, deshacer y recuperación | Referencias geodésicas, planos y obstáculos sintéticos, Camacha con relieve real y descarga |
| 3 · Ciencia | Las cinco preguntas del expediente enlazan lugar, condiciones, evolución, exposición y recuperación con sus datos y límites | Seguir la cifra entre visor, expediente y archivo, incluso en registros mínimos |
| 4 · Tiempo | De buscar un instante con el ratón a elegir fecha y hora y distinguir entrega, captura y cobertura | Versiones de Copernicus fuera de orden, horas GOFER, huecos de GlobFire y fotos de EFFIS |
| 5 · Proyectos | De notas y mediciones locales a un trabajo trasladable y separado de la vista pública | Restaurar en otro perfil, comparar cifras, observar la red y abrir los archivos con lectores independientes |
| 6 · Validación | Dos muestras de navegador, auditoría de la edición y tareas de primera visita en tres idiomas | Perder un trabajo, confundir la fuente o reconstruir un avance sin evidencia impide cerrar |

Los otros tres frentes atraviesan las fases 1 a 6. **Rendimiento** compara carga, dibujo, movimiento y memoria con presupuestos fijados sobre `c26eb36f`. **Diseño accesible** contrasta la retícula y la hoja móvil con mensajes largos, foco, arrastre alternativo y movimiento reducido. **Comprensión** exige que alguien sin instrucciones resuelva una tarea nueva y explique la fuente y el límite. La primera visita real a una ficha sigue siendo la unidad de diseño.

## Cartografía y recuperación

La [matriz territorial](COBERTURA_ORTO.md) registra fuentes, licencias, alternativas y restricciones. En Madeira se verificaron los 39 centros EFFIS y se excluyeron los cinco de Azores. A igual cámara en Camacha (zoom 15, inclinación 45°), el muestreo central pasó de 8,04 m/px a 2,01 en escritorio y a 1,01 en móvil de doble densidad. La ortofoto original declara 10 cm. El relieve utilizado en la medición local ronda 8 m por celda. Aumentar la exageración visual nunca añade detalle a los datos de altura.

En las pruebas con proveedores reales, cada pareja de tiempos en segundos indica vista continua y detalle final. El zoom varía al ajustar la ficha. Los tiempos de Madeira proceden de la comparación a cámara fija y los demás de la pasada de servicio de la compilación final. Son observaciones puntuales.

| Lugar | Fondo o servicio | Zoom escritorio / móvil | Escritorio (s) | Móvil (s) |
|---|---|---|---|---|
| Camacha | DROTe | 15 / 15 | final 3,30 | final 3,52 |
| Losse | IGN Francia | 14,20 / 13,74 | 3,24 → 4,40 | 1,77 → 5,37 |
| España | PNOA | 17 / 16,22 | 0,71 → 1,98 | 0,88 → 1,86 |
| Cabreiro | DGT Portugal | 15,71 / 14,75 | 4,77 → 9,02 | 6,17 → 6,17 |
| Antelope | Encuadre general de EE. UU. | 9,85 / 8,64 | 2,55 | 2,22 |
| Italia | Mosaico global | 14,57 / 14,57 | 0,79 | 0,69 |

En la primera pasada de Cabreiro llegaron 18 de 19 teselas de detalle. Se mantuvo la vista previa completa. En la repetición se completó el detalle. En Losse hubo respuestas 404 en dos intentos, con 42/43 teselas de detalle en móvil y 96/97 en escritorio. El encuadre y el número de teselas cambian ligeramente al asentarse el relieve. La pasada completa de la tabla obtuvo 42/42 y 96/96 respectivamente. En las diez vistas repetidas se registraron cero muestras de huecos, mezcla parcial o damero. Una imagen del estudio que entra temporalmente por fallo del mosaico se retira cuando el mosaico se recupera. Se conserva cualquier elección explícita del visitante.

## Qué comprueba cada instrumento

Los umbrales de las [pruebas numéricas](../frontend/src/modules/survey/analysis.test.mjs) corresponden a comparaciones entre métodos o a rejillas sintéticas exactas. Un milímetro de tolerancia numérica entre algoritmos no implica que el terreno, el contorno o un toque en pantalla se conozcan al milímetro. La malla y la incertidumbre de cada fuente limitan la interpretación.

| Instrumento | Referencia y tolerancia | Qué ocurre en el límite |
|---|---|---|
| Distancia | WGS84 con pyproj.Geod, 937,70290818 m y 1.113,19490793 m al cruzar ±180°, tolerancia 0,001 m | Con cotas ausentes se mantiene la horizontal |
| Polígono | 1.039.846,90354 m² y 4.093,284949 m, 1 m² y 0,001 m, también en orden inverso | Cruces y repeticiones inválidos |
| Perfil | Plano de subida 100 m ±0,0001, orientación 270° ±0,001°, hipotenusa ±0,001 m | Sin orientación en llano, sin inventar cotas en huecos |
| Inspección | Celda a 20 m y pertenencia exacta en polígonos con isla y hueco | Dato ausente y cero observado separados |
| Resumen zonal | Campo óptico válido en 0,5 ±0,0001 de la zona y dNBR mediano cero | No se sustituye una máscara ausente por un valor observado |
| Dos sectores | Dos muestreos independientes y diferencia B menos A sobre medias de pendiente compatibles | El número de muestras depende de la malla de cada zona. Con cotas incompletas se suspende la diferencia |
| Cambio | Soporte común 0,625, ganancia 0,5 y cobertura nueva 0,25 de la zona, tolerancia 0,0001 | Las partes nuevas se separan de los cambios observados en ambos mapas |
| Proximidad | Proyección al borde, 1.113,1949 m ±0,001 m | Distancia directa. Sin rasgos próximos se declara la falta de datos. No se infiere una ruta por carretera |
| Ladera | Razón de superficies √(1 + (10/111,19508)²) ±0,00001 | La integral requiere pendientes válidas, independientes del factor de dibujo |
| Visibilidad | Observador 1,7 m y objetivo al suelo. Ninguna ocultación en 360 m llanos. Una barrera de 60 m oculta el sector posterior | Fuera de malla queda desconocido. Los obstáculos que no describe el modelo pueden alterar la línea visual |

El banco integrado recorre Camacha, Covilhã, Ourense, Zogg y GlobFire 21391187 en escritorio y móvil. Las pruebas de interacción y las pruebas numéricas se complementan. El recorrido independiente de Camacha usó 35 de 35 muestras del perfil descargado. La suma de distancias horizontales WGS84 dio 264,90059 m, frente a 273,86490 m al integrar los desniveles. Ascenso 21,29187 m y descenso 41,13215 m. Coinciden al redondeo visible de una décima. Esta comprobación valida la cuenta sobre las alturas suministradas, sin sustituir un levantamiento topográfico.

Se eligió el toque directo para dibujar porque una zona de cuatro esquinas requiere cinco acciones frente a diez con la marca central. Se conserva la marca y la lista editable para teclado, precisión y cuando el dedo tapa un punto. La comparación de momentos usa una tabla con A y B en la misma fila. En el ensayo ocupó 763 px frente a 887 con bloques apilados. La cortina deja libre más mapa y las dos vistas sincronizadas permiten examinar los dos lados completos.

## Qué significa una cifra del atlas

**Edición completa.** La edición contiene 796.228 identificadores locales canónicos y 12.567.011 eventos de GlobFire, en total 13.363.239 registros. Las 9.557 rutas locales alternativas explican por qué hay 805.785 expedientes locales accesibles. Un registro canónico identifica un elemento de un archivo. Varios archivos pueden documentar el mismo incendio físico. Las posibles correspondencias se mantienen fuera de las sumas de observaciones.

- El subconjunto de archivos regionales tiene 684.865 registros. Hay 647.742 polígonos, 33.757 registros de solo punto y 3.366 sin posición. Quien abre uno de estos últimos puede leer y descargar su expediente sin que se le atribuya un lugar artificial.
- El índice mundial reúne 424.565.217 celdas, 10.607.050 secuencias y 143.384.347 detecciones. El día de una celda MODIS no contiene una hora. En los huecos temporales hay que distinguir la fecha consultada, el último contorno y las detecciones del intervalo.
- Entre los expedientes locales, contando rutas alternativas, 399.972 tienen sección de tiempo meteorológico, 208.493 de calor, 165.226 de vegetación, 802.513 de exposición, 34.879 de impacto y 305 de seguimiento posterior. Tener sección no garantiza que todo su intervalo esté observado. Un resumen de relieve ausente puede complementarse con una medición del modelo disponible.
- No se interpreta el contacto espacial como daño, evacuación o causa confirmados. No se asigna la ignición al primer foco ni la llegada del frente a la primera fotografía. La predicción se presenta como evaluación retrospectiva y las llamas son una ilustración opcional.

**Fotografías y cambio.** Se reconciliaron los 256 pares preparados, 237 de Sentinel-2 y 19 de Landsat 8. El recuento por centro de celda sobre el contorno fechado final dio 6.554.569 válidos en 7.847.366 celdas. Cada par tiene su propia escala. Sumar celdas sirve para comprobar el paquete y carece de interpretación en hectáreas globales. La vista general de una fotografía y la máscara de cambio responden a preguntas distintas. Para el cambio se requieren las clases SCL 4 o 5 de Sentinel-2, o `QA_PIXEL & 191 = 0` en Landsat, y NIR y SWIR positivos en ambas fechas.

En Abrantes, las imágenes del 8 y el 13 de agosto de 2017 permiten contar 15.307 / 35.535 centros (43,08 %). El resto podría diferir sistemáticamente de la muestra útil. Para repetirlo, descargar el CSV, descomprimir el contorno enlazado si llega en gzip, rasterizar la última geometría con huecos en la caja indicada y contar los centros con código mayor que cero en el PNG. La malla es de 512 × 512 en grados, norte arriba. Para los códigos válidos el cambio aproximado es (código − 128) / 63,5. Para rehacer los percentiles sin redondeo o atribuir la exclusión a un filtro concreto se requieren los productos originales identificados en el archivo.

**Tiempo.** Se revisaron 480 primeras versiones elegibles de Copernicus en 152 zonas y 328 pares, de los cuales 108 requirieron volver a rasterizar el vector anterior. Se compararon 1.440 cortes de observación y otros 1.440 de entrega, un microsegundo antes, justo en el instante y uno después. La selección manual del control nativo tiene menos precisión que la lectura de las marcas originales. Las versiones posteriores no permiten reconstruir siempre el instante de entrega anterior. La publicación pública puede ser posterior.

Por ejemplo, a las 22:30 UTC del 26 de agosto de 2025 en Ourense se habían recibido las versiones 1, 2, 3 y 8 de la cronología por orden de captura. La entrega de MONIT07 fue a las 22:15:29,175502. La ventana fija comprende 37.840,5 ha cartografiadas. El recuento sobre la zona completa de Copernicus en celdas de 120 m da 55.248,48 ha. Ambos ámbitos incluyen varios incendios. La comparación restringida a primeras versiones excluye la revisión del mapa 3. Ni una corrección a la baja demuestra que el incendio encogiera ni un área nueva bajo cobertura demuestra que ardiera en el intervalo.

## Conservación y privacidad

El formato `fireline/workspace/2` permite conservar y trasladar el trabajo mediante un archivo. Las pruebas cruzan dos perfiles vacíos, un nombre de prueba, notas, colección, contorno ajeno al catálogo, geometrías y resultado. Se contrastan de nuevo tras guardar y reabrir, junto con las capas, opacidades, instante, cámara y posición del divisor. Se comprueba que el nombre privado no salga por la URL ni en las peticiones. Los archivos y vídeos aportados por quien usa el visor se quedan en su navegador. En modo privado hay que exportar antes de cerrar la sesión. Un enlace de vista pública no incluye el trabajo privado.

Se leen por separado GeoJSON, GeoPackage, GeoParquet, GeoTIFF, CSV y PDF, además de decodificar el vídeo y controlar que los cortes temporales se respeten. El formato de proyecto sirve para retomar el trabajo. Un archivo de una sola capa tiene el alcance de la capa elegida. Los ficheros de imagen y relieve tienen su propia resolución.

## Pruebas de comprensión

Participaron 29 agentes nuevos en visitas simuladas independientes. El diagnóstico inicial y las repeticiones usaron fichas y perfiles lingüísticos distintos. Los cinco últimos recibieron necesidades sin nombres de botones, soluciones ni acceso a código. Los ensayos detectaron, entre otras cosas, una acción que se movía al llegar la ortofoto, una fuente de imagen equivocada, un nombre de medición que se perdía al descargar y un solape de hitos y herramientas en móvil.

| Perfil de confirmación | Primer movimiento y ayuda | Resultado comprobado y límite explicado |
|---|---|---|
| Y · Docencia EN, móvil | Selector horario, segundo intento. Leyó nota, guía y gráficas | Dolan, hora 42 a las 20 UTC, unas 3.600 ha. Compartió sin llamas y lo verificó en otra pestaña. Los contornos son estimaciones GOFER |
| Z · Investigación ES, escritorio | Comparar fechas, fotos, cortina y dos vistas. Consultó evidencia y métodos | Recontó exactamente los 15.307 centros de Abrantes por dos vías. Explicó máscara, escala y exclusión de superficie sin fecha |
| AA · Prensa EN, escritorio | Cronología, segundo intento para elegir la fecha. Contrastó expediente y métodos | A las 19 UTC citó las 356 ha de las 18:30 en pt-055 y descartó las de las 19:30. No hay constancia de publicación al corte |
| AB · Residente ES, móvil | Alejó, orientó al norte y revisó capas, créditos, guía y preguntas | Situó Prazeres, separó la foto de junio–octubre de 2023 del perímetro de diciembre. Un punto FIRMS no prueba el avance |
| AC · Técnica PT, móvil | Análise, medición, texto interno y guía. Corrigió el punto 2 por coordenadas | En Sabugal distinguió 3,3° de 5,6°, advirtió que B estaba fuera del incendio, midió 2.010,4 m horizontales frente a 2.014,8 m de recorrido y recuperó su trabajo local |

Las cinco tareas principales se completaron sin pistas ni errores críticos en la revisión `f878525d`. Luego se aclaró el modo automático al cargar, la fecha del fondo bajo otra imagen, el encabezado de focos y la diferencia entre cero exacto, aproximado y ausente. Se documentó la codificación del PNG. La verificación de esos ajustes corresponde a la revisión técnica final. No se infieren tasa de éxito ni tiempos de personas reales a partir de agentes. El navegador de automatización tiene limitaciones para la rueda, los menús nativos y el arrastre en un lienzo. Se comprobaron también gestos, rueda, selección de puntos por lista, coordenadas y teclado en pruebas independientes.

## Alcance de la verificación técnica

El [acta de verificación](VERIFICACION_PRODUCTO.json) conserva commit, edición, huella del cliente, semillas, recuentos, comprobaciones y presupuestos. La auditoría íntegra de datos se complementa con muestras reproducibles en Chrome y WebGL. Las semillas 3857461 y 7324673 seleccionan 1.237 y 253 fichas sin repetir identificadores. Se combinan casos conocidos, extremos, vecinos, fichas sin posición e incendios aleatorios por estrato. La muestra cubre rutas y comportamientos y no pretende estimar una tasa de fallos de la población.

El control de herramientas utiliza 98 combinaciones aplicables de instrumento, incendio y dispositivo. Las dos combinaciones ausentes son el cambio entre mapas en Camacha, que solo tiene un perímetro. Se midieron y reabrieron tramos en diez fichas de distintas familias. El contraste secundario por distancia esférica admite el desvío del achatamiento terrestre. El contraste de precisión usa una referencia elipsoidal independiente.

Las pruebas de interfaz incluyen las anchuras 320, 390, 768, 1024 y 1440, español, inglés y portugués, y los visores de Larouco y Pinhão. Se verifican los nombres accesibles de las acciones y la lectura de estados. Se ejecutaron axe en 19 vistas, navegación por teclado con extracción del árbol de accesibilidad de Chrome y lectura de los tres pasos de medición con el lector virtual Guidepup en los tres idiomas. La ampliación se contrastó a 2×. Son pruebas en navegador con teléfono emulado. La latencia de un dispositivo físico, la experiencia de una persona y el comportamiento de VoiceOver o TalkBack requieren evaluación directa.

Las pruebas de recuperación separan fallos de transporte, datos truncados, errores HTTP, respuestas de imagen vacías aparentemente correctas, cambios rápidos entre registros, estados sin red y restauración gráfica. La prueba de primer plano oculto detectó una espera de unos 38,5 segundos hasta el primer fotograma de una pestaña en segundo plano. Tras independizar la solicitud de datos de ese fotograma se observó el inicio en 0,37 s en ese ensayo controlado. La cifra mide el comienzo de la solicitud. La descarga completa y la imagen final tienen otros tiempos.

Los recursos externos se verifican por versión, cabeceras, lectura parcial y muestras de contenido. Se reutiliza la edición inmutable existente. El cliente se publica directamente en Pages. No se cambia el almacenamiento de objetos ni el código del servicio de datos. Las ortofotos se solicitan a los productores desde el navegador. Cada proveedor puede interrumpir el servicio, modificar la resolución o retirar un producto. El registro de territorios debe volverse a comprobar al cambiar los catálogos. No se contrató ningún servicio. La ejecución consumió peticiones y cuotas de servicios ya habilitados. No hay un desglose monetario atribuible a esta operación.

## Rendimiento del cliente entregado

Esta tabla compara la referencia `c26eb36f` con `0570551a`. Cada celda muestra mediana / percentil 95 en milisegundos. El ensayo incluye 100 aperturas de cinco registros entre ambas pantallas y estados de caché, 24 perfiles dibujados y tres ciclos de cinco cambios de incendio por pantalla. Se simulan las teselas externas y la latencia, se usan registros de la edición y se conserva la instancia de mapa.

| Medida | Escritorio inicial | Escritorio entregado | Móvil inicial | Móvil entregado |
|---|---:|---:|---:|---:|
| Vista útil en frío | 536 / 920 | 526 / 926 | 530 / 822 | 518 / 824 |
| Geometría en frío | 569 / 1.002 | 561 / 1.010 | 562 / 905 | 554 / 909 |
| Detalle en frío | 892 / 1.885 | 894 / 1.947 | 834 / 1.340 | 847 / 1.363 |
| Vista útil con caché | 401 / 801 | 374 / 804 | 395 / 717 | 370 / 695 |
| Geometría con caché | 471 / 879 | 424 / 883 | 442 / 793 | 430 / 781 |
| Detalle con caché | 531 / 1.725 | 599 / 1.780 | 614 / 1.043 | 614 / 1.031 |
| Bloqueo en frío | 0 / 314 | 0 / 332 | 0 / 208 | 0 / 220 |
| Bloqueo con caché | 0 / 318 | 0 / 352 | 0 / 225 | 0 / 243 |
| Abrir la medición | 110,9 / 216,6 | 104,7 / 113,9 | 137,4 / 217 | 117,1 / 141 |
| Ver un vértice | 45,7 / 49,6 | 46,6 / 49,8 | 48,6 / 49,7 | 48,7 / 54 |
| Recorrer el perfil | 33,3 / 34 | 33 / 34,6 | 33,3 / 33,7 | 32,5 / 34,1 |
| Fotograma en movimiento | 16,7 / 16,8 | 16,7 / 16,7 | 16,7 / 16,7 | 16,7 / 16,7 |

Se respetaron los 80 límites fijados antes de implementar. Hay dos avisos en escritorio. Con caché, la mediana hasta el detalle final aumentó 68 ms hasta 599 ms, frente a un límite de 638 ms. El crecimiento de memoria de JavaScript tras la recogida de basura entre los ciclos segundo y tercero pasó de 3,54 a 10,15 MiB, con un límite de 11,16 MiB. Una versión intermedia excedió ese límite y las repeticiones aisladas del recorrido variaron con el momento de la recogida. Los picos finales medidos fueron 179,02 MiB en escritorio y 119,16 MiB en móvil. Tras los ciclos no se añadieron nodos, capas ni fuentes. La variación de escuchas fue de +84 en escritorio y cero en móvil, igual que en la referencia. Esta medición excluye la memoria gráfica.

La mediana de solicitudes en frío creció de 116 a 123 en escritorio y de 85 a 92 en móvil. La transferencia mediana adicional fue de 46.344 y 65.344 bytes respectivamente. Al abrir un perfil se evitó descargar innecesariamente el bloque de expediente de unos 750 kB en las dos fichas EFFIS de referencia. No se detectaron cargas de instrumentos inactivos. El paquete creció 208.272 bytes hasta 49.877.585 bytes. Quedan 122.415 bytes antes del tope. El mayor archivo ocupa 6.596.786 bytes.

## Publicación y recuperación

El 14 de diciembre de 2026 se promovió directamente en Cloudflare Pages el mismo directorio verificado en la [candidata](https://6a1f1a92.fireline-atlas.pages.dev/), sin recompilar. La [entrega fija](https://482ddf2a.fireline-atlas.pages.dev/) y el [sitio público](https://fireline-atlas.pages.dev/) sirvieron el cliente `0570551a41a42de8bf8269b2d40ffbe784bcf982` con la edición `07a2e0b36f24a956b6e58a72eef3287294033d565e9c47dcc66d268a8caade37`. Se reutilizaron Workers y R2 sin cambios. No hubo publicación en GitHub.

La primera lectura de la candidata registró 17,24 s en la hoja de estilos de ficha. La descarga terminó correctamente. En la entrega fija se midieron 102 ms y en la actualización de la pública 70 ms, con otros accesos ya en caché. Son observaciones individuales en sesiones con distinto estado de caché. Durante la propagación de la publicación, la dirección principal sirvió primero la página de métodos anterior y en la siguiente comprobación respondió con el documento antiguo para el archivo de código nuevo. Se preservaron ambos intentos. Las dos verificaciones completas posteriores pasaron sin cambiar archivos ni limpiar el navegador. Con la ficha de Losse abierta desde la versión anterior se verificó que al recargar, una vez propagada, cambiaron el módulo y el trabajador de servicio manteniendo idioma y ficha.

Se cotejaron los 3.236 archivos de la carpeta local de publicación con el paquete probado. En remoto se verificaron por hash los recursos de entrada y una muestra de datos, además del manifiesto, el entorno de cálculo, permisos de lectura cruzada, rangos y caché. La candidata, la entrega fija y el dominio principal reprodujeron la medición de Camacha en móvil y la comparación de Abrantes en escritorio. Se descargaron seis CSV, se recalcularon las distancias WGS84 y se recontaron los píxeles sobre las geometrías y rásteres de la edición fijada. Se abrió el [enlace compartido de Abrantes](https://fireline-atlas.pages.dev/?case=pt-029&lang=es&fx=1&tool=twin3d&cv=side&cva=lab-b&cvb=lab-a) en otra pestaña. Se recuperaron las fechas, la disposición y el 43,08 %. Se comprobó el área de clic de las ocho velocidades en horas por segundo sobre los créditos del mapa, se eligió 48 h/s y se volvió al atlas en el mismo idioma. Se comprobaron también Dolan sin llamas, el corte de Ourense, la navegación entre la reconstrucción de Larouco y su ficha, el retorno en portugués de Pinhão y el expediente sin posición de SHIRTTAIL.

Para repetir la verificación desde la raíz del proyecto con la edición local preparada se usan estos comandos de solo lectura.

```sh
cliente=data/cache/producto/cierre/client
node infra/check-mirror.mjs "$cliente"
node infra/verify-pages.mjs "$cliente" https://482ddf2a.fireline-atlas.pages.dev
node infra/verify-pages.mjs "$cliente" https://fireline-atlas.pages.dev
```

La [entrega anterior](https://d50b33ff.fireline-atlas.pages.dev/) se comprobó contra el cliente conservado. Las copias de ambas versiones se contrastaron archivo por archivo. Para una reversión se puede restaurar la entrega de producción `d50b33ff-a8c5-47c5-bf45-37949310586f` en Pages. Si hiciera falta volver a cargar la copia local, el siguiente procedimiento requiere Wrangler autenticado. El comando de despliegue cambia producción. Tras propagar, comprobar la dirección principal.

```sh
set -e
destino=$(mktemp -d "$PWD/_local/entregas/restaurar.XXXXXX")
copia=_local/entregas/producto-0570551a/rollback-d50b33ff.tar.gz
printf '%s  %s\n' 232ed4d7b35525e64a948b1cbc2fad15c54d46553cb70f8b66b1463e14c0ee72 "$copia" | shasum -a 256 -c -
tar -xzf "$copia" -C "$destino"
node infra/verify-pages.mjs "$destino" https://d50b33ff.fireline-atlas.pages.dev
wrangler pages deploy "$destino" --project-name fireline-atlas --branch main --commit-hash cf0ce362814fe7281c578fe05da51d18f5c6fe01 --commit-dirty=true
node infra/verify-pages.mjs "$destino" https://fireline-atlas.pages.dev
```

**Aceptación de producto.** Codex, responsable de integración, da por comprobadas las seis fases y los ocho frentes con la evidencia y los límites anteriores. Los resultados describen la edición, las ventanas de prueba y las condiciones ensayadas. La cobertura futura de terceros, la accesibilidad con equipos físicos y la comprensión de usuarios humanos requieren comprobaciones propias.
