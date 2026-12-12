# Dos relojes de Copernicus EMS

El visor lee 480 delineaciones v1 de 152 áreas en 94 activaciones. Las primeras 152 vistas muestran el estado cartografiado. Las 328 comparaciones se refieren a entregas consecutivas del mismo AOI. Una sola área puede incluir varios incendios. El orden inicial aproxima la proximidad espacial a la ficha y no establece identidad. Ourense y Larouco abren el AOI regional EMSR837-AOI01.

## Reproducir y montar

Desde la raíz del checkout, con Python 3.12, NumPy, Rasterio y Pillow, apunta ATLAS_ROOT al árbol que contiene la caché original. El constructor solo lee ese árbol. La copia del CSV y los hashes de referencia salen de este checkout.

```sh
python -m pipeline.two_clocks.build "$ATLAS_ROOT"
python -m unittest pipeline.two_clocks.test_build
cd frontend
node --test src/modules/twoClocks/clock.test.mjs
```

La entrada es [la auditoría CEMS](../../docs/CEMS_CHANGES.md), con `data/cache/lab/lab.zip` y `data/cache/lab/delivery-audit/changes/*.tif`. Publicar el contenido de `data/cache/v2/two-clocks/` bajo `atlas/v2/two-clocks/` con CORS para las imágenes si se usa otro origen. Son un índice JSON y 480 PNG. El componente predeterminado de [index.tsx](../../frontend/src/modules/twoClocks/index.tsx) recibe CaseToolsProps. El anfitrión conserva la responsabilidad sobre el título, cierre y desplazamiento del panel. Para la prueba conjunta con MapLibre seguir [las instrucciones de análogos](../analogs/README.md).

## Lectura y verificaciones

- Entregado usa solo productos con entrega registrada hasta el corte. Captado ordena retrospectivamente por el fin de la ventana de adquisición y puede mostrar un mapa antes de la entrega. Los tiempos sin zona siguen el convenio UTC del laboratorio. Se conserva la precisión fuente y se redondea el umbral hacia arriba al milisegundo para evitar adelantar una entrega. La entrega no prueba cuándo se publicó el archivo.
- El selector de fechas solo contiene productos alcanzados. Primero, último y las flechas mueven el corte local. Seguir reloj de ficha vuelve a usar clockMs. Un cambio de AOI también vuelve al reloj de ficha. El módulo oculta las capas del caso, la ilustración, las fotos modernas y las selecciones del atlas mientras está abierto. Restaura visibilidad y cámara al salir. La cabecera, cronología y demás datos fuera del panel los controla el anfitrión. Para una prueba ciega debe ocultarlos también. El índice público contiene el archivo histórico completo, de modo que este control visual no es control de acceso.
- La matriz de cambios siempre se construye por orden de entrega. En EMSR888-AOI01 el segundo producto entregado usa una imagen más antigua. Al mostrarla antes de la otra captura se reduce cada código a su estado actual y se omite la comparación. En modo entrega se muestra la inversión y se mantiene la referencia correcta.
- El constructor verifica la versión y el SHA-256 del archivo, los PNG originales y cada TIFF, geometría de rejilla, tiempos, producto previo, estados y totales. En 108 casos la auditoría original rasterizó de nuevo los vectores previos en la rejilla actual. Las nueve clases usan 3 × previo + actual con 0 sin evaluación, 1 fuera de la huella evaluada como quemada y 2 quemado cartografiado. La cobertura común suma 4, 5, 7 y 8. El estado actual suma 2, 5 y 8 para quemado. El código 0 es transparente salvo al aislarlo. En el primer mapa solo existen estados, sin cambios.
- Los cálculos usan centros de celda del rectángulo actual, 120 m y 1,44 ha por celda en proyección equivalente. Los PNG de pantalla guardan el código multiplicado por 30 tras reproyección al Mercator del mapa por vecino más próximo. El recuento nunca procede del PNG de pantalla. El hash mostrado corresponde al TIFF analítico o al PNG fuente en el primer mapa.
- El 21 de agosto de 2025 en Ourense se observan 7.757 celdas nuevas en cobertura común, 14.746 quemadas en terreno antes sin evaluar y 2.494 reclasificadas fuera de la huella. Los cambios de cobertura, sensores y bordes impiden inferir velocidad de propagación o momento de ignición.

Contains modified Copernicus Emergency Management Service information (2023–2026). © European Union, 2012–2026. [Terms and attribution](https://mapping.emergency.copernicus.eu/terms-and-conditions/). The European Union does not endorse this analysis.
