# Leer un incendio y volver al mismo punto

> Este documento registra una versión anterior. Para distinguir la ficha de incendio de las herramientas generales, sigue la [guía actual de lectura](LEER_UN_INCENDIO.md).

Entrega comprobada el 13 de diciembre de 2026 en [Fireline Atlas](https://fireline-atlas.pages.dev/?lang=es). [Dirección fija de esta entrega](https://0c3ec41f.fireline-atlas.pages.dev) y [versión anterior para reversión](https://69cabfc7.fireline-atlas.pages.dev).

Al abrir un incendio se presenta primero qué se ha observado y qué significa la fecha. El acceso a las ocho herramientas viene después. Los enlaces conservan el idioma y el punto de lectura. No se cambió la edición científica.

## Para quién se ha diseñado la ficha

Una persona que llega desde un buscador puede desconocer el área o el sensor. Al entrar ve qué se ha observado, cuándo y con qué límites. Quien necesita citar una cifra puede seguir desde el resumen hasta la fuente. Quien compara incendios o prepara una clase puede abrir las herramientas y regresar al punto de partida.

| Pregunta | Dónde mirar | Precaución |
| --- | --- | --- |
| ¿Qué pasó aquí? | Resumen y cronología | La fecha de una imagen describe una observación. El incendio pudo empezar antes. |
| ¿Cómo cambió la superficie? | Cronología y expediente | Los contornos dependen de la cobertura disponible. Una revisión puede reducir la superficie publicada. |
| ¿Los puntos de calor indican por dónde avanzó el fuego? | Detecciones y calidad | Un punto representa una detección del satélite. Puede proceder de otra fuente de calor. |
| ¿El mapa que estoy viendo pertenece a esta ficha? | Secuencia Copernicus | La interfaz distingue una serie asociada del catálogo ordenado por distancia, que incluye otros incendios. |
| ¿Cómo puedo comprobar un valor? | Fuente original, expediente y Métodos | Se conservan los nombres del producto y las claves en datos descargables. Las notas con redacción propia de una fuente pueden aparecer en el idioma original. |
| ¿Cómo vuelvo a donde estaba? | Volver a la ficha, botón Atlas y navegación del navegador | La ficha conserva la herramienta y el idioma en el enlace. Al salir hacia el globo se restaura la vista de exploración. |

## Criterios de implementación

- Mantener las cuatro formas de ficha. Con varios mapas, distinguir captura y entrega. Con un contorno, evitar sugerir un avance en el tiempo. Con solo un punto, dejar claro que no se conoce el límite. Cuando faltan coordenadas, abrir el expediente sin dibujar un punto arbitrario.
- Mantener el resumen por encima del índice de herramientas. Las capas, la guía y el expediente siguen disponibles con teclado y en pantallas estrechas. Al cerrar una herramienta el foco vuelve al control que la abrió.
- Conservar tres situaciones distintas en las observaciones de calor. Un registro completo puede tener detecciones o tener cero. Una cobertura incompleta no permite sacar esa conclusión. Un error de descarga se comunica por separado.
- El cuaderno y las exportaciones deben respetar una referencia anual, diaria o sin fecha. La posición interna del reloj no justifica añadir el 1 de enero o las 00:00. En las secuencias se conserva el instante real, incluida la medianoche.
- Para localizar una advertencia del archivo se traducen las frases conocidas en la presentación. Las cifras científicas, los campos de descarga, los códigos y los textos libres se mantienen. Las frases desconocidas se dejan visibles. Una futura fuente debe aportar campos estructurados.
- Larouco y Pinhão conservan los reproductores especializados. Distinguir reconstrucción, grabación y simulación antes de interpretar una escena. En el teléfono se puede abrir la lista completa de créditos. Las capas y los datos no se han unificado a costa de perder sus diferencias.
- El estilo sigue la lámina del atlas. El mapa conserva su espacio, los controles se agrupan con filetes y el texto tiene sitio para crecer al cambiar de idioma. Los colores de las variables científicas conservan su significado.

## Qué comprobar al modificar la interfaz

Las reglas de prueba y repetición están en [Validación del atlas](VALIDACION_ATLAS.md). No confundir los registros reconciliados en disco con las fichas abiertas en navegador. Una comprobación automática de desbordamiento tampoco detecta por sí sola un nombre de cumbre cortado dentro del mapa, un término oscuro o una leyenda ambigua. Conviene revisar capturas y hacer los recorridos con enlaces reales, teclado y tacto.


## Incidencias de navegación y lectura

| Síntoma y ejemplo | Causa y corrección general | Repetición de la prueba |
| --- | --- | --- |
| Tras visitar Larouco, Atrás dejaba el mundo inclinado sobre el incendio. | Al desmontar la ficha, el mapa escribía su última cámara en el historial. Un mismo flujo restaura la vista y evita escribir mientras cambia. | `navigation` comprueba Atrás, Adelante, la marca, la base cartográfica y la orientación. |
| La búsqueda perdía texto, ocultaba el cuadro al cambiar de ancho o invadía la pantalla a 320 px. | El cambio de filtros desmontaba el buscador. Se conserva el control, se sincronizan el tamaño y la consulta, y se devuelve el foco al cerrar. | `navigation` comprueba filtros, teclado, anchura y paso de móvil a escritorio. |
| Pulsar un grupo durante un filtrado podía bloquear el zoom. | El identificador pertenecía al índice anterior. La navegación admite que el grupo haya dejado de existir y ofrece un acercamiento. | `navigation` comprueba el cambio de nivel y las excepciones de página. |
| Un enlace compartido perdía el idioma o al volver de Métodos se perdía el instante. | Las rutas preservan el contexto de la ficha y el idioma al pasar entre el atlas, la explicación y las reconstrucciones. | `clarity` y `replay-language` recorren enlaces y comprueban parámetros, atajos y errores de carga. |
| Una ficha sin serie propia podía parecer vinculada a mapas de otro incendio. | La entrada a Copernicus identifica cuándo se está explorando el catálogo por proximidad. | `tool-language` contrasta el archivo general y la secuencia asociada, además de comprobar el foco. |
| Una fecha sin hora se mostraba con una precisión injustificada. | Se distingue entre la precisión publicada y la fecha interna que necesita el reloj. Las notas y exportaciones usan la primera. | Casos de año, fecha, ausencia de fecha y medianoche en las pruebas de perfil, ficha y cuaderno. |
| El ensayo de Tineo informó de un punto ausente pese a verse en pantalla. | La consulta de símbolos y la lectura del lienzo correspondían a instantes distintos. La altura de la hoja móvil y el relieve aún podían modificar la posición. La prueba vuelve a proyectar las coordenadas en cada fotograma, comprueba el símbolo correcto y verifica sus colores en la misma zona. | `survey` y `reserved` requieren dos fotogramas consecutivos válidos. El control complementario recorrió 120 visitas a fichas puntuales y otras 30 a fichas sin posición, con repeticiones. Al ocultar el símbolo deliberadamente en una copia de la prueba, el caso falló como se esperaba. |
| La prueba del símbolo de Tineo clasificó tres perímetros diminutos como ausentes. | La primera versión del verificador separó por completo los puntos de los perímetros. El visor ya mostraba un localizador cuando el contorno no llegaba a ocho píxeles. Ahora el ensayo exige que la ficha lo indique, que se conserve el polígono real, que su proyección sea menor de ocho píxeles y que el símbolo se dibuje en el lugar correcto. | Aparecieron siete localizadores en las dos muestras. El control negativo empleó los tres que habían dado el aviso inicial, un caso NFDB y dos NIFC. Al vaciar la capa del polígono en una copia de la prueba, los tres fallaron aunque el símbolo seguía en pantalla. |

## Comprobación en la web pública

Se visitaron nueve casos en la dirección pública. En [Losse](https://fireline-atlas.pages.dev/?case=effis-14935&lang=es) la foto pasó a detalle y el regreso al globo restauró la vista sin inclinación. En [Covilhã](https://fireline-atlas.pages.dev/?case=pt-081&lang=pt&tool=dossier&step=39), el paso a Métodos y la vuelta conservaron el mapa 39, el expediente y el portugués. En Slater and Devil la hora 20 avanzó a la 21 y el enlace cambió con ella. Se comprobaron también una secuencia de GlobFire de 2006, el punto de Tineo, el perímetro diminuto de Mouth of Willow River y el expediente sin posición de SHIRTTAIL. Los reproductores de Larouco y Pinhão cargaron las escenas y devolvieron a sus respectivas fichas en español y portugués.

La compilación independiente y la normal coincidieron byte a byte. El paquete contiene 3.211 archivos y pesa 49.991.288 bytes. Quedan 8.712 bytes de margen frente al límite interno. El archivo mayor pesa 6.596.786 bytes. Se conservaron idénticos 3.126 archivos protegidos, entre ellos los índices de edición, las correcciones y las evidencias. Se contrastaron la versión de prueba, la inmutable y la pública. En cada una pasaron las comprobaciones de huella de cliente, lectura de recursos y ocho respuestas de rango 206.

## Cómo se leyó el resultado

El [registro de verificación](VERIFICACION_NAVEGACION.json) conserva la huella del paquete, las muestras y los recuentos. La revisión del código de la aplicación es `bd036e63`. Los cambios posteriores del informe y de los selectores de la prueba independiente del comparador no forman parte del cliente publicado.

El primer recorrido de la batería de la versión publicada se detuvo en los tres casos de localizador. Se conservó ese resultado. Tras ajustar solo el verificador se repitieron las dos muestras completas y se ejecutó el perfil de recorridos restante sobre el mismo paquete. El registro separa los 37 controles que habían pasado en la primera ejecución, las dos muestras verificadas con la regla corregida y los 13 recorridos restantes. La revisión del verificador es `24e5036a`. La verificación incluye además los proveedores reales, la recuperación al perder un índice y las pruebas independientes del comparador.

Las 13.372.796 claves validadas en disco incluyen 9.557 alias. Los registros procedentes de distintas fuentes pueden corresponder al mismo incendio. En Chrome se comprobaron dos muestras separadas, con 1.237 y 253 fichas distintas. De las 1.490, 972 tenían un perímetro, 375 una secuencia, 124 solo un punto y 19 carecían de coordenadas. Los 436 cruces de GlobFire entre consulta directa y archivo anual pertenecen a esas muestras y no se suman otra vez. Las pruebas de dibujo emplearon geometrías de la edición y fondos controlados. La revisión con proveedores reales se hizo aparte.

Para interpretar las mediciones locales se usaron Losse, el registro global 21391187, el australiano au-v4-20253 y el portugués pt-081. Se alternaron dos compilaciones de la misma edición en orden anterior, nueva, nueva, anterior. Hay 24 observaciones por versión y condición de caché, con 40 ms de latencia simulada por solicitud sin caché. La primera lectura útil requiere una ficha abierta con su encabezado. La segunda requiere geometría o máscara, y la tercera requiere el terreno y el fondo estables durante 300 ms.

| Estado | Antes, mediana / p95 en ms | Ahora, mediana / p95 en ms |
| --- | ---: | ---: |
| Ficha en frío | 490 / 616 | 498 / 621 |
| Geometría en frío | 544 / 742 | 558 / 742 |
| Detalle en frío | 761 / 972 | 776 / 969 |
| Ficha con caché | 364 / 448 | 376 / 473 |
| Geometría con caché | 408 / 556 | 418 / 580 |
| Detalle con caché | 496 / 713 | 502 / 765 |

Las medianas subieron entre 6 y 15 ms. Hubo otras pruebas en paralelo. Son mediciones locales y la muestra es insuficiente para atribuir una diferencia pequeña a un cambio concreto. Con la red real, en Portugal se midieron 5,47 s hasta la primera cobertura completa y 11,65 s hasta el detalle en escritorio. Las mediciones de los cinco países están en el archivo de verificación. Un fotograma de transición puede seguir mostrando una tesela de menor resolución mientras se descarga su reemplazo.

### Alcance de la revisión

Se probaron las ocho herramientas en español, portugués e inglés a 320, 390, 768 y 1.440 px. En 18 vistas, axe no notificó infracciones automáticas. Conservamos también sus avisos para revisión manual, entre ellos el contraste del texto sobre cartografía variable, los nombres accesibles y la distinción de enlaces. Las capturas y los ensayos de teclado y móvil emulado no sustituyen una prueba con personas usuarias ni una certificación de accesibilidad.

Quedan textos técnicos en inglés, sobre todo en gráficos y paneles internos de los dos reproductores, notas originales, identificadores de escena y campos de reserva cuando falta el expediente remoto. La navegación principal explica las acciones sin exigir que se conozcan las siglas de las fuentes. Los límites de cobertura, las fechas y la procedencia de cada observación siguen disponibles.
