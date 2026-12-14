# Cómo comprobar Fireline Atlas

La prueba se ejecuta desde la raíz física del proyecto. No requiere GitHub. La compilación lleva la revisión Git y el hash de la edición. No ejecutar dos compilaciones al mismo tiempo. Para conservación, utilizar una salida diferente por revisión y evitar reutilizar la de la referencia.

## Entorno de la entrega

Se emplearon Node 26.13.1, Python 3.12.14, DuckDB 2.0.1, Playwright 1.49.1, Chrome instalado con WebGL y Metal, axe-core 4.14.1 y pdftotext. Las dependencias del cliente están fijadas en frontend/package-lock.json. En un checkout nuevo se instalan con `npm --prefix frontend ci`. La muestra ordena mediante el hash de DuckDB. Si se cambia su versión hay que conservar las listas de identificadores del ensayo original para repetir exactamente el muestreo.

El entorno científico del proyecto incluye NumPy, DuckDB, PyArrow, pyogrio, Shapely, GeoPandas, PyProj, SciPy, rasterio, Pillow, OpenCV, pytest y Ruff. Para la lectura rápida se usó orjson 3.13.0 instalado en la carpeta vendor de la caché. Si falta, se puede preparar sin modificar el entorno compartido con `uv pip install --python data/cache/context/env/bin/python --target data/cache/consolidacion/vendor orjson==3.13.0`.

Se requieren archivos de la misma edición. No se incluyen en el repositorio los datos pesados.

- Conservar los originales de data/raw, los estudios de data/processed y los recursos generados de frontend/public. Los árboles atlas, incidents y models del espejo están en data/cache/staged. La ruta se puede sustituir con ATLAS_DATA.
- Los GeoParquet de comparación y los expedientes antes de empaquetar están en data/cache/v2/gis y data/cache/v2/web. ATLAS_GIS permite elegir el directorio GIS. Se usa además data/cache/chronicle/grid y data/cache/effis-profiles/profiles.jsonl.
- El espejo de los servicios de consulta se resuelve en frontend/scripts/qa/mirror.mjs. Las rutas habituales bajo data/cache son effis-lookup seguido del identificador de edición padre, globfire-fast/test y losse/passes. Se pueden indicar EFFIS_MIRROR, GLOBFIRE_MIRROR y PASS_MIRROR. El prefijo de datos de producción se comprueba contra infra/data-base.json. Los índices rápidos se vinculan al mismo padre.
- Conservar los activos de los ensayos de cada familia. Un entorno sin los archivos no reproduce la edición completa. Un fallo de preparación debe corregirse antes de interpretar las cifras.

## Ejecución

Una vez en la raíz, preparar la sesión de terminal.

```sh
export PYTHONPATH="$PWD/data/cache/consolidacion/vendor${PYTHONPATH:+:$PYTHONPATH}"
python_atlas="$PWD/data/cache/context/env/bin/python"
salida="$PWD/data/cache/consolidacion/$(git rev-parse --short HEAD)"
```

Para trabajar durante el desarrollo, la verificación rápida compila el cliente, comprueba estilo, tipos, runtime de inferencia, caché, paridad, posición, transporte de terreno y recuperación.

```sh
QA_OUT="$salida/quick" "$python_atlas" -m pipeline.validation quick
```

Para validar una edición, ejecutar el conjunto completo, la comprobación independiente de ambas rutas de GlobFire y la prueba de transición al aumentar la escala. Las tres operaciones se realizan localmente. La validación completa incluye la rápida. El segundo comando necesita las dos selecciones de la primera ejecución.

```sh
set -e
export QA_OUT="$salida/full"
"$python_atlas" -m pipeline.validation full
"$python_atlas" -m pipeline.validation.confirm
(
  cd frontend
  PHONE=1 REGION=US MODE=handover ORTHO_DIST="$PWD/dist" \
    ATLAS_DATA="${ATLAS_DATA:-$PWD/../data/cache/staged}" \
    ORTHO_OUT="$QA_OUT/handover" node scripts/qa/chrome-run.mjs scripts/ortho-loading.mjs
)
```

La prueba con proveedores reales es una operación distinta. Ejecutarla con moderación y guardar el resultado aunque un servicio no responda.

```sh
QA_OUT="$salida/live" "$python_atlas" -m pipeline.validation live
```

## Preparar una entrega sin sustituir otra compilación

En el entorno de la edición se puede ejecutar la misma batería en una carpeta nueva de `data/cache`. Al activar `QA_ISOLATED=1`, el empaquetador exige que la carpeta de resultados esté dentro de la caché local y crea un subdirectorio `client` nuevo. Si ya existe, interrumpe la compilación. Es una protección contra la mezcla de dos candidatos. Un perfil que solo lee el cliente puede volver a usar esa misma ruta. Ejecutar los pasos de una entrega con el mismo código y sin editarlo entre pruebas.

```sh
set -eu
export PYTHONPATH="$PWD/data/cache/consolidacion/vendor${PYTHONPATH:+:$PYTHONPATH}"
python_atlas="$PWD/data/cache/context/env/bin/python"
export QA_ISOLATED=1
export QA_OUT="$PWD/data/cache/verificacion/$(git rev-parse HEAD)-$(date -u +%Y%m%dT%H%M%SZ)"
"$python_atlas" -m pipeline.validation full
"$python_atlas" -m pipeline.validation.confirm
"$python_atlas" -m pipeline.validation live
paquete="$QA_OUT/client"
(
  cd frontend
  PHONE=1 REGION=US MODE=handover ORTHO_DIST="$paquete" \
    ATLAS_DATA="${ATLAS_DATA:-$PWD/../data/cache/staged}" \
    ORTHO_OUT="$QA_OUT/handover" node scripts/qa/chrome-run.mjs scripts/ortho-loading.mjs
)
```

Para repetir únicamente los recorridos de comprensión sobre un cliente ya empaquetado, indicar su ruta absoluta y guardar los resultados en una carpeta distinta. Estas comprobaciones también están dentro de `full`.

```sh
export ATLAS_DIST="$paquete"
export QA_OUT="$PWD/data/cache/verificacion/recorridos-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$QA_OUT"
for caso in navigation playback reading clarity tool-language replay-language; do
  node frontend/scripts/qa/chrome-run.mjs "frontend/scripts/qa/$caso.mjs"
done
node frontend/scripts/qa/chrome-run.mjs frontend/src/modules/vision/verify-ui.mjs
```

| Recorrido | Qué invalida la entrega |
| --- | --- |
| `navigation` | Cámara del incendio al regresar al mundo, filtros o idioma perdidos, búsqueda sin foco, etiquetas fuera de la cartografía, solapamiento al cambiar de tamaño. |
| `playback` | Una velocidad queda detrás del mapa, créditos u otro control, recibe el clic una fila distinta, o se pierde el acceso al cambiar el tamaño de la ventana o usar el teclado. Comprueba cada opción en las dos familias de visores. |
| `reading` | La leyenda de color no corresponde a la capa activa, un reloj arrastra al otro sin permiso, se muestra una evolución sin observaciones o las cifras del ejemplo y los resultados de la muestra no coinciden con los datos publicados. |
| `clarity` | Ficha sin contexto antes de las herramientas, idioma incorrecto, avisos de catálogo mal interpretados o pérdida del incendio o del instante al visitar Métodos. |
| `tool-language` | Cambio de incendio al traducir, respuestas fuera de pantalla, confusión entre herramientas de la ficha y del atlas, portada sin mapa, pérdida de foco al elegir una zona lejana en la lista o reproducción de un ejemplo sin haberlo pedido. |
| `vision-ui` | Reproducción, 15 comparaciones de máscaras de humo, archivo local sin envío, cambio de modelo, vista en directo y salto de pregunta a mapa. |
| `replay-language` | Enlace que pierde el idioma, simulación sin aviso, controles cortados, créditos inaccesibles o ausencia de salida ante un fallo de carga. |

En fichas puntuales, la prueba WebGL lee el símbolo, su proyección y el color de sus píxeles en el mismo fotograma. Espera dos coincidencias consecutivas con un máximo de dos segundos. En un perímetro que declara un localizador por escala se comprueba además el polígono de origen y su tamaño proyectado. Para repetir las dos muestras en el mismo paquete, conservar `survey.json` y `reserved.json` en la carpeta original de la entrega, asignar `QA_OUT` a esa carpeta y ejecutar desde la raíz.

```sh
for muestra in survey reserved; do
  QA_SET="$muestra" QA_TAG="$muestra-verified" QA_JOBS=3 ATLAS_DIST="$QA_OUT/client" \
    ATLAS_OFFLINE=1 ATLAS_REDUCED_MOTION=1 node frontend/scripts/qa/chrome-run.mjs frontend/scripts/qa/survey.mjs
done
"$python_atlas" -m pipeline.validation journeys
```

La etiqueta distinta evita sustituir los resultados de la primera ejecución. Usar el perfil de recorridos si la batería se interrumpió antes de llegar a ese paso. Si cambia un archivo del cliente, volver a empezar la verificación completa con otra carpeta.

Para comprobar la entrega, conservar el cliente ya probado, publicar primero en un entorno de prueba y verificar esa URL. Después de promover la misma carpeta, repetir las lecturas contra la URL inmutable y la pública. Guardar los resultados sin datos de sesión. Para revertir, usar la entrega anterior verificada, con su propia referencia a los datos.

## Cómo interpretar los resultados

- Revisar el código de salida y `<perfil>-checks.json`. Exigir `complete=true`, la revisión prevista, la edición correcta y cero en todos los estados. En checks se guarda la salida por control. Existen perfiles parciales edition, units, browser y journeys para localizar fallos. Los que no compilan requieren un cliente y los artefactos previos correspondientes. No son un certificado de entrega.
- La verificación de edición incluye integridad de los recursos locales a partir del manifiesto, registro a registro, geometría y métricas frente a los archivos científicos. global.json, regional-final.json y catalogue.json contienen los denominadores. Las relaciones candidatas no son incendios únicos adicionales. No sustituye una revisión independiente de la metodología de cada agencia.
- Las selecciones survey y reserved usan semillas 3857461 y 7324673. La segunda excluye los identificadores de la primera. Los listados JSON y result.jsonl permiten revisar la ficha, el dispositivo, el modo, los límites proyectados, los píxeles, el terreno y cualquier carga auxiliar fallida. En el espejo reducido puede faltar una partición rápida y funcionar la ruta anual. El control confirm regenera los grupos necesarios, comprueba las raíces publicadas y repite los mismos casos mundiales con y sin el acceso rápido. Se conserva el almacén original.
- La relación entre teselas solicitadas y dibujadas no basta para decidir si hay un hueco. El ensayo handover bloquea temporalmente el detalle y exige que toda hija pendiente tenga una tesela antecesora en el conjunto renderizado. El muestreo de colores distingue el fondo de la ortofoto. Las transiciones del proveedor real se examinan con el inventario de teselas y capturas. Los colores sintéticos no se emplean para clasificar fotos reales.
- El control de accesibilidad combina axe-core y capturas con teclado y tacto. Sus comprobaciones inconclusas requieren inspección. El control de exportación emplea lectores independientes para PDF, CSV, GeoJSON, GeoPackage, GeoParquet, GeoTIFF y vídeo. En el catálogo de componentes de SISTEMA_VISUAL.md se indica qué recorrido reúne cada grupo de controles.
- Los perfiles de rendimiento se encuentran en perf.json y percentiles.json. El banco usa transporte simulado, cinco repeticiones por ficha y cuatro fichas. No extrapolar sus milisegundos al tiempo de un proveedor. La prueba del trabajador de caché con interrupción de red se realiza por separado.

## Comprobación de una entrega directa

A partir del dist ya validado, usar `node infra/cloudflare-pages.mjs "$paquete"` con un directorio nuevo de la caché. Registrar la revisión exacta del cliente. Verificar el directorio local con `node infra/check-mirror.mjs "$paquete"` y comprobar su correspondencia con dist. Una revisión posterior exclusivamente de documentación no debe cambiar la revisión del paquete.

Publicar primero en una rama de previsualización de Pages. Para la URL de prueba y después para la URL de producción, ejecutar las mismas órdenes y verificar la navegación real.

```sh
node infra/check-mirror.mjs "$paquete" "$sitio"
node infra/verify-pages.mjs "$paquete" "$sitio"
```

Esta prueba registra el tamaño del paquete local y la huella de la página de entrada. También contrasta una selección de recursos descargados, las reglas de caché, el manifiesto y lecturas parciales con los bytes archivados. No descarga todos los objetos del almacén remoto. Abrir además el globo, una secuencia diaria, un caso corregido, Losse, una ficha sin ubicación y los dos reproductores. Verificar recarga, URL, paneles y vuelta. Ante una regresión grave, restaurar la publicación anterior desde Cloudflare Pages, con su propio pin de datos, y repetir las comprobaciones contra el paquete anterior antes de reabrir la promoción.


En VERIFICACION_ATLAS.json, contentListSha256 es el SHA-256 de la lista de archivos ordenada por ruta relativa, con una línea UTF-8 por archivo. La línea contiene la ruta, el tamaño decimal y el SHA-256 hexadecimal del archivo separados por tabuladores y termina en LF. El digest de cada selección usa los identificadores únicos ordenados como texto, uno por línea terminada en LF.

## Comprobaciones de la aplicación cartográfica

Los recorridos siguientes se ejecutan con el cliente aislado y una sola edición. En una repetición, crear una salida nueva y ejecutar `full` como se indica arriba. Conservar los fallos de cada intento y resolver su causa antes de reemplazar una versión.

| Prueba de Chrome incluida en full | Condición de fallo |
|---|---|
| first-paint | La ficha espera al primer fotograma para empezar a pedir los datos. |
| ortho-verify | Selección por territorio, mosaicos parciales, un error 200 silencioso, una carga obsoleta o una recuperación incorrecta. |
| phone-tools | Una foto tardía cambia la acción bajo el dedo, los eventos se solapan, el panel intercepta la cámara, no se puede desplazar, se confunde la foto visible con la inferior o un respaldo queda activo tras la recuperación. Verifica también un enlace del portapapeles en un segundo perfil. |
| product-terrain | No se identifica la malla de medidas o el relieve no se puede leer. |
| product-survey | Falla una medición, su edición, un resultado en ausencia de datos o el contraste de la pantalla con el archivo guardado. |
| product-workspace | Cambian cámara, edición, reloj o mediciones al reabrir, se pierde el nombre al descargar, un archivo inválido sustituye el trabajo o sale información privada. |
| product-reading | Cambian el soporte óptico, el sensor, el conjunto de mapas entregados o la hora seleccionada al descargar o recargar. |
| product-trace | La cifra de un tramo en la ficha, el expediente y su descarga no coincide o difiere del control geodésico. |

Para comprobar las dos rutas de lectura de GlobFire y el cambio de escala de ortofoto se conservan `confirm` y `handover` del protocolo anterior. El contraste de rendimiento requiere el mismo equipo y navegador que la referencia. No ejecutar otra carga importante al mismo tiempo. La referencia se fijó en c26eb36f antes de integrar estos cambios.

```sh
export ATLAS_DIST="$QA_OUT/client"
referencia="$PWD/data/cache/producto/perf-inicial"
PERF_COMPARE="$referencia/baseline.json" PERF_BUDGETS="$referencia/budgets.json" \
  QA_OUT="$QA_OUT/product-perf" node frontend/scripts/qa/chrome-run.mjs frontend/scripts/qa/product-perf.mjs
```

El teléfono se emula con Chrome. La red de la prueba de rendimiento usa datos de la edición y teselas externas sintéticas, con 40 ms de demora y caché reproducible. El heap de V8 no incluye la memoria de la GPU. Guardar el informe de cada repetición. Para comprobar tiempos de proveedores, usar exclusivamente las pruebas de red. Reutilizar el paquete validado, enlazándolo desde una carpeta de resultados independiente.

```sh
red="$QA_OUT/externos"
mkdir -p "$red"
ln -s "$ATLAS_DIST" "$red/client"
QA_ISOLATED=1 QA_OUT="$red" "$python_atlas" -m pipeline.validation live
SURVEY_LIVE=1 QA_OUT="$red/terrain" node frontend/scripts/qa/chrome-run.mjs frontend/scripts/qa/product-terrain.mjs
(cd frontend && node src/modules/chronoview/chronoview.browser.mjs "$red/fechas")
```

La evaluación de primer uso es otra prueba. Antes de abrir la web, fijar las respuestas y los límites de interpretación para cinco fichas inéditas. Proponer las necesidades a cinco visitantes independientes, sin nombrar controles. Exigir que naveguen, citen la fuente y expliquen el límite correcto. Si son agentes, registrar explícitamente la simulación. Repetir con casos y participantes distintos tras las correcciones. Los tiempos de un agente no se consideran tiempos humanos.
