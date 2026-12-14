# Cómo leer un incendio en Fireline Atlas

Empieza por dos preguntas. **¿Qué hay dibujado? ¿De qué fecha es?** Si solo quieres saber cuánto ardió o de dónde sale la cifra, puedes empezar por el resumen sin activar ninguna capa.

## Un perímetro y cuatro puntos de calor

Abre [Losse, Francia](https://fireline-atlas.pages.dev/?case=effis-14935&lang=es). El contorno indica dónde EFFIS cartografió unas 110 hectáreas. Solo hay un perímetro. Sabemos su extensión, pero con ese dibujo no se puede reconstruir el camino que siguió el fuego.

1. **Para ver qué hay dentro del contorno**, baja la opacidad de «Perímetro cartografiado». Comprueba la fecha de la foto antes de sacar conclusiones. El aspecto actual del terreno puede ser distinto del de 2018.
2. **Para ver qué detectó el satélite**, pulsa «Ver detecciones». Las cuatro observaciones de calor se registraron en el mismo minuto y tres son de confianza baja. El calor pudo tener otro origen. Ordenar los puntos en pantalla no revela una trayectoria.
3. **Para comprobar un dato**, abre «Preguntar por este fuego» y elige una pregunta. «Cómo se calculó» muestra los valores y la fórmula. La potencia más alta que captó el satélite en un punto fue 210,36 MW. Entre pasadas pudo haber un máximo mayor.
4. **Para citar la cifra**, entra en «Consultar el expediente» y busca la observación, su fecha y su fuente. Para conservarla, usa «Anotar o descargar».

## Tres mapas de la misma zona

Abre [Ourense el 26 de agosto de 2025](https://fireline-atlas.pages.dev/?case=ourense&lang=es&tool=twoClocks&clock=delivery&time=2025-08-26T22%3A30%3A00Z). El panel «¿Cuándo llegó el mapa?» explica cuánto tiempo pasó entre la imagen de satélite y la entrega del mapa de Copernicus.

1. Pulsa «Primero». El mapa inicial sirve de referencia. Todavía no hay un mapa anterior con el que comparar.
2. Pulsa «Siguiente» (›). En **rojo** aparecen terrenos que el mapa anterior clasificaba como sin quemar y el nuevo clasifica como quemados. En **amarillo** aparece terreno ya quemado en lugares que antes quedaban fuera de la zona estudiada.
3. Pulsa «Siguiente» otra vez. En la entrega del 26 de agosto se ven 9.440,64 ha en rojo y 19.762,56 ha en amarillo. No sabemos cuándo ardió lo amarillo. También puede haber revisiones de la clasificación anterior. No se puede deducir la velocidad del frente sumando esas superficies.
4. El satélite terminó de tomar la imagen a las 11:21 UTC. El mapa se entregó a las 22:15 UTC. Prueba [las 15:00 UTC de ese día](https://fireline-atlas.pages.dev/?case=ourense&tool=twoClocks&lang=es&clock=delivery&time=2025-08-26T15%3A00%3A00Z) y alterna «Hora de la foto» y «Hora de entrega». La foto ya existía, pero quien esperaba el mapa todavía solo disponía del anterior. La publicación al público pudo ser posterior.

La comparación abarca la zona de trabajo completa de Copernicus, que puede contener varios incendios. Esta selección tiene tres entregas. El resto de la ficha puede utilizar más mapas de otras series.

## Qué elegir según lo que buscas

| Si quieres… | Empieza por… | Qué conviene mirar |
| --- | --- | --- |
| Ver cómo cambió la superficie | El tiempo, bajo el mapa | Avanza una observación. Si solo hay un contorno, falta una segunda medida para comparar. |
| Ver la pendiente por donde pasó | Medir una pendiente | Traza una línea sobre la ladera. El perfil usa alturas del terreno. La primera cartografía indica cuándo se observó una zona quemada. |
| Entender la diferencia entre dos incendios | Buscar fuegos similares | Comprueba qué variables comparten y cuáles faltan antes de interpretar el parecido. |
| Averiguar si hay un parte de recursos | Consultar el expediente | Un parte candidato puede pertenecer a otro suceso. Comprueba la identidad y la procedencia antes de atribuir medios. |
| Mirar fotos de antes y después | Fotos del terreno | Revisa fecha, cobertura y nubes. Una ortofoto de referencia sirve para orientarse. |
| Saber qué significan el borde brillante o las llamas | La leyenda y la capa de ilustración | La ilustración ayuda a leer una huella. No mide la intensidad ni reproduce llamas observadas. |

## Elegir el ritmo de la reproducción

En [Covilhã](https://fireline-atlas.pages.dev/?case=pt-081&lang=es), pulsa la velocidad junto a las flechas de la cronología. La primera columna indica cuánto avanza el reloj del incendio en un segundo de reproducción. La segunda te ayuda a elegir cuánto quieres que dure el recorrido.

- Para examinar cada observación, elige «Mapa a mapa». Cada mapa dura un segundo, aunque entre dos mapas hayan pasado varios días.
- Para conservar los intervalos reales entre observaciones, elige una velocidad como «3 h/s». Cada segundo representa tres horas del registro.
- Abre «Cómo leer el tiempo y las gráficas» para consultar qué mide cada serie. Un aumento brusco de la superficie cartografiada puede deberse a que el siguiente mapa cubre más terreno.

## Comparar dos incendios que duraron tiempos distintos

Abre [Covilhã y sus incendios similares](https://fireline-atlas.pages.dev/?case=pt-081&tool=compare&lang=es). Elige Arouca. El parecido se calcula con los datos que tienen en común. Mira primero las dos columnas para identificar qué se parece y qué cambia.

1. La ficha de Covilhã puede estar al final del incendio, 422 horas después del inicio del registro. La comparación empieza en la última hora que permiten comparar ambas series, 138,5 horas. Cada incendio cuenta desde su propio inicio.
2. A esa hora, el último mapa de Covilhã es el de las 136,5 h. El de Arouca es el de las 138,5 h. La hora entre paréntesis indica cuándo se hizo cada mapa. En este ejemplo, la medida de Covilhã tiene dos horas de antigüedad. Entre mapas se conserva la última observación disponible.
3. Pulsa «Seguir la línea de tiempo» con el reloj de la ficha al final. Una vez terminada la serie de Arouca, verás «Sin mapa a esta hora». Pulsa «Última hora en común» para volver a comparar.

Si solo hay un perímetro, como en [Losse](https://fireline-atlas.pages.dev/?case=effis-14935&tool=compare&lang=es), puedes comparar atributos como la superficie. Haría falta otro mapa con fecha para medir un cambio.

## Para trabajar sin un incendio seleccionado

Desde el [atlas](https://fireline-atlas.pages.dev/?lang=es) puedes abrir tres páginas independientes.

- [Analizar mi vídeo](https://fireline-atlas.pages.dev/?tool=vision&lang=es) procesa un archivo del dispositivo. Si quieres conocer los límites del modelo, elige expresamente un ejemplo de Pinhão o Evo.
- [Comparar mapas de Copernicus](https://fireline-atlas.pages.dev/?tool=twoClocks&lang=es) permite elegir una zona. Abre la ficha del mapa seleccionado si quieres consultar el registro original.
- [Comparar modelos de predicción](https://fireline-atlas.pages.dev/?tool=lab&lang=es) permite ver cómo se comportaron distintos métodos en incendios pasados. Es una evaluación retrospectiva. No ofrece un pronóstico para una emergencia.

### Leer un ejemplo y evaluar el conjunto

En «Comparar modelos de predicción», elige MODIS, el ejemplo de 2019 número 16052060 y «Conjunto de modelos».

1. A la izquierda se ve lo que se conocía el segundo día. Quedaban 98 celdas sin marcar.
2. En el centro, la probabilidad más alta que el modelo asignó a una de esas celdas fue del 34,7 %. A la derecha se ve lo que registró el satélite al día siguiente. Aparecieron cinco marcas nuevas.
3. Cambia de modelo. La estimación del centro cambia. Las observaciones de ambos lados permanecen iguales.
4. Para valorar los modelos usa «Resultados de toda la muestra». En este experimento hay 820.182 casos de prueba. La columna de celdas sin marca previa incluye tanto las que luego recibieron una marca como las que siguieron sin ella. Un error de Brier menor indica que las probabilidades se acercaron más a lo observado.
