# Comparar dos momentos (`chronoview`)

Fase 4 del objetivo. Compara el mismo lugar en dos momentos sobre el mapa del caso, sin visor paralelo y sin tocar el anfitrión.

## Contrato

- `index.tsx` exporta por defecto un componente que recibe `CaseToolsProps`. Las props `layout` y `axis` son opcionales y solo sirven para comparar alternativas en el banco de pruebas.
- Pensado para el panel de 300 px de la herramienta Comparar y para la hoja móvil acoplada (`.fa-psheet`). En móvil la zona útil del mapa termina donde empieza la hoja.
- Nunca llama a `seek`, `setLayer` ni `close`. No cambia el reloj, las capas ni las opacidades del caso.
- Mientras compara oculta las capas propias del caso en el mapa del anfitrión (`case-*`, `sel-*`, `inspection-*` y el fuego ilustrado). Las vuelve a mostrar al salir. Lo hace igual que `twoClocks/overlay.ts`, pero conserva la foto de fondo y las ortofotos regionales, comunes a los dos lados.
- El lado A se dibuja en el mapa del anfitrión con capas `cv-a-*`. El lado B usa una segunda vista MapLibre que copia el mapa base del anfitrión (foto, relieve, terreno y rótulos), sin ninguna capa del caso, y sigue su cámara en cada fotograma. Sus capas son `cv-b-*`.
- Al salir se eliminan las capas `cv-*` y la segunda vista. También se restablece el `padding` del mapa y se borran de la URL todos los parámetros `cv*`. La cámara queda donde la dejó el usuario.

## Parámetros de URL (prefijo `cv`)

| Clave | Valores | Significado |
|---|---|---|
| `cv` | `swipe`, `side`, `single` | Cortina, dos vistas o una vista |
| `cva`, `cvb` | `s<n>`, `p<n>`, `lab-b`, `lab-a`, `efs-b`, `efs-a`, `s2-b`, `s2-a`, `s2-<año>` | Momento de cada lado. `s` corresponde a la captura del mapa n y `p` a su entrega |
| `cvx` | 0–100 | Posición de la cortina. Se omite en 50 |
| `cvd` | `2d` | Vista cenital elegida por el usuario |
| `cvk` | `delivery` | Cada lado conoce solo lo ya publicado |
| `cvf` | `1` | El usuario abrió el archivo posterior al corte |

Conviene que `go()` del anfitrión borre también estas claves al cambiar de caso o de herramienta. El componente ya las borra al desmontarse.

## Qué muestra cada lado

- **Mapas fechados** (Copernicus, PT-FireSprd, EFFIS…): los contornos conocidos en su instante, con la rampa de tiempo del caso, el último contorno y las zonas no observadas rayadas. Las detecciones aparecen hasta esa hora.
- **Horas GOFER y días GlobFire**: cada lado tiene su propio mapa de bits, generado con `MaskPainter` o `DayPainter`. No se interpola nada.
- **Imágenes**: los pares preparados del laboratorio o de GOFER (`analysis.image` y `analysis.after` con `images`) y de EFFIS (`effis-scenes`), sin red externa. También Sentinel‑2 L2A bajo demanda en Planetary Computer, con máscara SCL y al menos un 80 % de píxeles útiles. Se puede consultar antes y después del incendio y en las mismas fechas de otros años desde 2016. Una imagen está disponible solo si el servicio la devuelve.
- Por cada lado se muestran la fecha de observación, la de publicación (entrega Copernicus, reconstrucción posterior, producto anual o procesado del catálogo; si no consta, se indica), la cobertura (área visible del mapa o píxeles útiles del recorte), la superficie del mapa, las detecciones, el tiempo de ERA5 a esa hora y la fuente.

## Corte del recorrido

Si la URL fija un instante (`time` o `step`), ese instante es el corte. Se aplica sobre su eje: captura, o publicación si `clock=delivery`, que además obliga a usar el reloj de publicación. Los momentos posteriores aparecen desactivados. Si una búsqueda encuentra una escena posterior al corte, no se muestra. Solo la casilla «Incluir el archivo posterior al corte» los habilita, y entonces cada lado posterior lleva la marca «posterior al corte». Un mapa observado antes del corte y entregado después también lleva esa marca en «Publicado».

## Pruebas

```sh
cd frontend
node --test src/modules/chronoview/moments.test.mjs          # lógica pura, incluidas las 10 entregas de Ourense al microsegundo
node src/modules/chronoview/chronoview.browser.mjs [salida]   # Chrome + WebGL, banco real; LIVE=0 omite Sentinel-2 en vivo
```

El banco (`harness.html`) monta el motor real, los cargadores reales y las capas reales del caso, con la herramienta en un panel de 300 px o en una hoja móvil. Necesita `frontend/public/atlas` de la edición; basta un enlace de solo lectura. Los resultados y las capturas se guardan en `data/cache/chronoview/<rev>/`.

Casos: Ourense (cortina, teclado, arrastre, reloj de publicación, entregas fuera de orden, recorrido en ambos sentidos, enlace y recarga, dos vistas con ambas cámaras, 2D/3D, una vista, salida limpia, corte por captura y por publicación, móvil de 390 px), GOFER Bobcat (24 h), GlobFire 21391187 de 2025 (días), EFFIS La Carolina (par preparado) y Losse (Sentinel‑2 en vivo). También compara las alternativas descartadas. axe‑core no encuentra infracciones graves ni críticas en el panel ni sobre el mapa.

## Alternativas

- Panel con **tabla A | B**, la elegida, frente a **dos fichas apiladas** (`layout=stacked`). La tabla permite leer cada dato de A y B en la misma fila y ocupa menos alto: 763 px frente a 887 px en escritorio.
- **Cortina vertical**, la elegida, frente a **cortina horizontal** en móvil (`axis=y`). En vertical, el rótulo de B no tapa el asa y el gesto es el mismo en escritorio y en móvil.
- En **dos vistas**, el escritorio divide izquierda y derecha. En vertical, divide arriba y abajo dentro de la zona visible del mapa.

## Limitaciones

- La segunda vista es otro contexto WebGL. Si no puede crearse, se avisa y queda «Una vista» con alternancia entre A y B. No se recupera sola si el navegador pierde el contexto.
- Sentinel‑2 en vivo depende de Planetary Computer. No se consulta antes de 2016 ni en zonas de más de unos 56 km de lado. Los mosaicos preparados pueden mezclar fechas de varias teselas, y se indica.
- La fecha de publicación de las escenas Sentinel‑2 es la de procesado en el catálogo (`s2:generation_time`), no la de su primera difusión. En las imágenes preparadas no consta.
- Las detecciones se filtran por la hora de observación. No se conoce su latencia de publicación.
- Si el anfitrión cambia la visibilidad de una capa del caso durante la comparación, al salir se restaura la visibilidad que había al entrar.
- No calcula estadísticas zonales ni la diferencia cuantitativa entre lados. Esa parte corresponde al integrador.
