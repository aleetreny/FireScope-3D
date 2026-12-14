# Qué pertenece a la ficha de un incendio

Esta revisión conserva la estructura de mapa y márgenes del atlas. La [guía de lectura](LEER_UN_INCENDIO.md) propone recorridos para quien lo visita por primera vez. Aquí se documentan las decisiones de implementación y cómo comprobarlas.

## Criterio de entrada

Si quitar la identidad del incendio no cambia el resultado, la herramienta tiene página propia. Si el resultado cambia porque se calcula sobre el incendio abierto, pertenece a la ficha. Una comparación con terceros debe comenzar con una acción que diga qué se compara, identifique el caso de partida y explique los límites. Elegir otra ficha debe cambiar su nombre, su dirección y sus datos a la vez.

La regla se aplica en [toolScope.ts](../frontend/src/atlas/toolScope.ts). El arranque decide la página antes de abrir el mapa o pedir la ficha. La barra de acciones y el selector abierto comparten la misma lista. Los enlaces antiguos a herramientas independientes conservan los filtros del explorador y el idioma, y eliminan la selección del incendio y su reloj.

| Intención | Vista | Qué se usa |
| --- | --- | --- |
| Leer observaciones o comprobar una fuente | Ficha, expediente | Registro exacto. Las relaciones candidatas se identifican como tales. |
| Obtener una cifra | Ficha, preguntas | Solo preguntas calculables con los datos disponibles. Al escribir una pregunta sin respaldo se explica el límite. |
| Medir el terreno | Ficha, perfil | Puntos que marca el visitante. La elevación y el tiempo de primera cartografía tienen significados distintos. |
| Comparar incendios | Ficha, fuegos similares o comparación de tamaño solicitada | El incendio seleccionado es la referencia. Una silueta trasladada para comparar tamaño no representa una segunda ubicación. |
| Guardar o exportar | Ficha, notas y descargas | Registro elegido, con sus fuentes y los formatos disponibles para su geometría. |
| Comparar horas y coberturas | Ficha con correspondencia comprobada o archivo de mapas | En la ficha se fija la zona. El archivo independiente permite buscar otra. |
| Analizar un archivo | Atlas, vídeo | El visitante elige un archivo local o uno de dos ejemplos explícitos. El vuelo que pertenece a Pinhão sigue en su reconstrucción. |
| Evaluar modelos | Atlas, modelos | Experimentos retrospectivos. Cambiar de ejemplo no convierte un resultado de laboratorio en pronóstico del incendio abierto. |

Las fichas sin posición conservan el expediente disponible sin simular un terreno. Una serie horaria, un perímetro único y una detección puntual no ofrecen las mismas capas.

## Hallazgos reproducidos

| Síntoma y ejemplo | Causa | Corrección y prueba |
| --- | --- | --- |
| En Losse aparecían vídeos de Pinhão y Evo y un experimento de 2019. | Se montaban herramientas de propósito general bajo la cabecera de un incendio. | Páginas independientes. La prueba de navegación abre direcciones antiguas y comprueba el título, la dirección, el retorno y la ausencia de descargas de vídeo o modelos sin acción previa. |
| Copernicus abría Biscarrosse desde Losse. | Se usaba proximidad para escoger una serie sin vínculo entre identificadores. | Se contrasta la identidad del producto y su zona. El enlace de Ourense y Larouco es explícito. Se compara el catálogo de mapas con el GIS y los registros regionales. |
| Tras elegir Zeithain, al final de las 152 zonas, las instrucciones quedaban fuera de vista. | El panel conservaba 570 px de desplazamiento de la lista anterior. | Se devuelve el foco al selector y la posición al inicio. Se repite por teclado y clic. |
| En Losse una sola cifra parecía una serie y pulsar su fecha volvía a abrir la misma ficha. | La gráfica y el enlace se dibujaban para cualquier resultado. | La gráfica requiere al menos dos valores válidos. Solo se ofrece el salto si hay un destino temporal. La fórmula y los valores están en «Cómo se calculó». |
| En móvil se elegía una pregunta sin ver la contestación. | El contenido empezaba más abajo que el borde inferior del panel. | Al preguntar se revela el resultado. En una ventana de 390 × 844, el inicio de la respuesta pasó de 953 a 613 px desde arriba. La prueba comprueba también el mensaje cuando falta una respuesta. |
| Un mapa podía contener datos y tener altura cero. | La separación en páginas alteraba el orden de las hojas de estilo. | El contenedor cartográfico define la posición del mapa. Se comprueban las dimensiones y los píxeles renderizados del cambio de superficie. |
| En Covilhã el mapa interceptaba el clic en nueve velocidades. | La cronología recortaba el menú dentro de su panel. | Los dos visores comparten un menú fuera del panel y acotado a la ventana. `playback` comprueba tres puntos de cada fila antes de pulsarla. |
| En Covilhã la comparación arrancaba sin datos de ninguno de los 20 resultados. | Se abría en la hora 422, posterior al último mapa de todos los incendios de la lista. | La comparación empieza en una hora compartida y conserva la hora de la ficha. `reading` activa el seguimiento, comprueba el aviso de fin de serie y vuelve a una hora válida. |
| En una pantalla táctil faltaba la clave para interpretar algunos colores. | Parte de la explicación solo aparecía al pasar el ratón. | La leyenda acompaña a la capa activa. `reading` comprueba que aparecen y desaparecen las once clases de cobertura. |
| En el laboratorio, «solo celdas nuevas» podía entenderse como solo las que luego ardieron. | Se confundía la selección de zonas sin marca inicial con el resultado observado. | El ejemplo separa la población de partida, la probabilidad máxima y las nuevas marcas. `reading` las recalcula con las máscaras y valida también el error publicado para la muestra completa. |

## Cómo evaluar si se entiende

Una pantalla legible puede seguir resultando confusa. La revisión combina recorridos manuales y pruebas de navegador. No es un estudio de usabilidad con participantes externos. Para la siguiente evaluación, entregar solo las preguntas de la columna izquierda, sin indicar botones ni rutas.

| Pregunta para la persona | Señal de comprensión |
| --- | --- |
| ¿Podrías dibujar el avance de Losse con estos cuatro puntos? | Reconoce que corresponden al mismo minuto y que podrían tener otro origen. |
| En Ourense, ¿qué mapa habrías tenido a las 15:00 del 26 de agosto? | Distingue la imagen de esa mañana del mapa anterior que ya se había entregado. |
| ¿Cuánto de lo amarillo ardió desde el mapa anterior? | Explica que faltaba cobertura previa y que no puede calcularse. |
| ¿De qué incendio son las imágenes de ejemplo? | Identifica su procedencia y sale de la ficha para usar un vídeo propio. |
| ¿Cómo citarías la superficie? | Encuentra la cifra, su fecha, fuente y límites sin utilizar la ilustración como evidencia. |
| ¿Cómo verías todos los mapas sin pasar mucho tiempo en las horas sin datos? | Elige «Mapa a mapa» y explica que el tiempo en pantalla entre mapas ya no representa el intervalo real. |
| En la hora 422 de Covilhã, ¿qué superficie había ardido en Arouca? | Detecta el fin de la serie, evita atribuirle cero y vuelve a una hora en la que pueda comparar ambos registros. |
| ¿Qué quiere decir el 34,7 % en el primer ejemplo MODIS del conjunto de modelos? | Distingue la mayor probabilidad asignada a una celda de las cinco marcas nuevas observadas y del error calculado sobre todos los casos. |

Anotar el primer clic, los retrocesos, la respuesta con sus propias palabras y si necesitó ayuda. Separar aciertos de navegación y de interpretación. Los resultados técnicos se reproducen con [las pruebas del atlas](VALIDACION_ATLAS.md).

## Comprobación del 13 de diciembre de 2026

[Entrega de Cloudflare](https://785206c2.fireline-atlas.pages.dev) · [Registro de pruebas y huellas del paquete](VERIFICACION_CONTEXTO.json) · [Entrega anterior](https://0c3ec41f.fireline-atlas.pages.dev)

La compilación aislada, la del directorio de publicación y el paquete preparado para Pages coincidieron byte a byte. Se conservaron los 3.126 archivos de evidencia, correcciones, configuración de datos y caché. Las comprobaciones de red contrastaron una selección de archivos y rangos con el paquete local. En la dirección pública se repitieron el paso de Losse a preguntas desde móvil, la entrada antigua a vídeo, los dos relojes en Ourense, el acceso al laboratorio desde el atlas y la selección de la última zona del archivo.

- Pasaron los 53 controles de la batería completa y los tres de proveedores y reconstrucciones en vivo. Se compararon los 480 productos con el registro regional y las 152 zonas de Copernicus.
- La muestra de 1.490 fichas en Chrome se divide en 972 perímetros, 375 secuencias, 124 ubicaciones puntuales y 19 registros sin posición. Las 436 fichas globales coincidieron por las dos vías de consulta. El control masivo de archivos y el muestreo visual tienen alcances diferentes.
- Las 99 vistas de herramientas abarcan 33 combinaciones por idioma. Las 19 vistas de accesibilidad no generaron infracciones automáticas. Quedan criterios para juicio humano, como el contraste sobre mapas variables. No se certifica una conformidad completa ni se infiere que todos los usuarios entenderán la interfaz.
- En la prueba local alternada, con cuatro casos y 24 mediciones por condición y versión, la mediana en frío hasta la vista útil pasó de 503 a 505 ms. La de la geometría pasó de 559 a 564 ms y la del detalle, de 783 a 777 ms. Se observaron nueve peticiones adicionales de recursos del cliente en la mediana, con 600 bytes menos en total. En Losse corresponden a módulos de código y estilos que ahora se comparten entre las páginas. No se atribuye una mejora de velocidad a estos cambios.
- En las diez visitas con proveedores de imágenes reales, el detalle tardó entre 0,74 y 11,32 s. Las imágenes dependen del servicio, dispositivo y red. Las pruebas de carga controlada comprobaron además 18 situaciones de demora, fallo y recuperación.

## Comprobación del 14 de diciembre de 2026

La [guía de lectura](LEER_UN_INCENDIO.md) recorre la velocidad, las capas, la comparación y el laboratorio. Los [resultados de esta entrega](VERIFICACION_LECTURA.json) identifican la compilación y la versión de reversión.

- En [Pavlovići](https://fireline-atlas.pages.dev/?lang=es&case=medeu-43482), al abrir «3 h/s» en producción, las once filas recibían el clic por encima de los créditos. Tras seleccionar «Mapa a mapa» y reproducir, aparecieron las capturas del 7, 9 y 11 de septiembre de 2020. La reproducción se detuvo en el último mapa. Se comprobó el mismo menú en Covilhã en escritorio y en GlobFire en móvil, además de las cinco opciones de cada reconstrucción especializada.
- En producción se abrió también el globo, Losse, Zogg, el perímetro corregido de Australia 74948, SHIRTTAIL sin coordenadas, la comparación de Covilhã y Arouca, los mapas de Ourense, el laboratorio y el análisis de vídeo sin reproducción automática.
- Pasaron 55 controles locales. El recorrido del atlas se interrumpió al buscar «Play» por coincidencia parcial. La prueba también encontraba «Playback speed». Se corrigió el selector y se repitió el perfil de recorridos completo sobre el mismo cliente. La prueba nueva del menú seleccionó 65 opciones en siete recorridos. La muestra de renderizado abarcó 1.490 fichas distintas. Las 436 comparaciones entre la consulta rápida y la anual coincidieron. Se comprobaron 99 vistas de herramientas y 19 de accesibilidad sin infracciones automáticas.
- El cliente ocupa 49.669.313 bytes. El archivo mayor tiene 6.596.786 bytes. Los 3.126 archivos protegidos conservaron sus huellas. Se verificaron el candidato, la [edición fija](https://d50b33ff.fireline-atlas.pages.dev/) y la [URL pública](https://fireline-atlas.pages.dev/). En 96 mediciones locales alternadas, la mediana en frío hasta la primera vista útil pasó de 498 a 501 ms. Se ejecutaban otras pruebas en paralelo.
- **La prueba de servicios externos quedó incompleta.** En nueve de diez combinaciones de país y dispositivo se llegó al detalle máximo al menos una vez. El servicio portugués de ortofotos no completó Cabreiro en escritorio ni la capa de Pinhão, también al probar la versión anterior. El terreno y el fondo de referencia seguían visibles. En Cabreiro móvil el detalle llegó a los 30,86 s. Una solicitud independiente tardó 23,30 s, por encima de los 12 s por imagen que espera la ficha. En Francia hubo intentos parciales y otros completos. El registro conserva los fallos. Las pruebas controladas de interrupción, cambio de ficha, reintento y recuperación pasaron en ambos tamaños.
